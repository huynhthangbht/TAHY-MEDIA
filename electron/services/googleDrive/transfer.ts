import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const DL_WRITE_HWM = 4 * 1024 * 1024; // 4 MB write buffer
const RAM_PIPE_HWM = 8 * 1024 * 1024; // 8 MB RAM-piped stream buffer (Drive <-> Drive khác tài khoản)
const MULTI_RANGE_THRESHOLD = 100 * 1024 * 1024; // > 100 MB dùng Multi-Range Parallel Download (5 luồng)
const MULTI_RANGE_PARTS = 5;
const D2D_STREAM_CONCURRENCY = 4; // 4 luồng RAM-pipe song song khi khác tài khoản

/**
 * Multi-Range Parallel Download (5 luồng HTTP Range: bytes=start-end ghi thẳng vào đúng offset file .fbpart)
 * giúp kéo kịch trần băng thông cáp quang cho video / ZIP lớn (> 100 MB).
 */
async function downloadOAuthFileMultiRange(
  auth: Auth.OAuth2Client,
  fileId: string,
  totalSize: number,
  partPath: string,
  signal: AbortSignal,
  onChunk: (bytes: number) => void
): Promise<string> {
  const tokenRes = await auth.getAccessToken();
  const accessToken = tokenRes.token;
  if (!accessToken) throw new Error('Không lấy được OAuth access token để tải Multi-Range.');

  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
  const fh = await fsp.open(partPath, 'w+');
  try {
    await fh.truncate(totalSize);
    const partSize = Math.ceil(totalSize / MULTI_RANGE_PARTS);
    const ranges: Array<{ start: number; end: number }> = [];
    for (let i = 0; i < MULTI_RANGE_PARTS; i++) {
      const start = i * partSize;
      if (start >= totalSize) break;
      const end = Math.min(totalSize - 1, start + partSize - 1);
      ranges.push({ start, end });
    }

    await Promise.all(
      ranges.map(async ({ start, end }) => {
        let attempt = 0;
        while (true) {
          if (signal.aborted) throw cancelledError();
          try {
            const resp = await fetch(url, {
              headers: {
                Authorization: `Bearer ${accessToken}`,
                Range: `bytes=${start}-${end}`,
              },
              signal,
            });
            if (resp.status !== 206 && resp.status !== 200) {
              throw new Error(`HTTP ${resp.status}`);
            }
            if (!resp.body) throw new Error('Empty response body');
            const reader = resp.body.getReader();
            let offset = start;
            while (true) {
              if (signal.aborted) {
                await reader.cancel().catch(() => {});
                throw cancelledError();
              }
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.byteLength > 0) {
                await fh.write(value, 0, value.byteLength, offset);
                offset += value.byteLength;
                onChunk(value.byteLength);
              }
            }
            return;
          } catch (err) {
            if (signal.aborted || isCancelledMessage(errorMessage(err))) throw cancelledError();
            attempt++;
            if (attempt >= 4) throw err;
            await new Promise((r) => setTimeout(r, 400 * attempt));
          }
        }
      })
    );
  } finally {
    await fh.close().catch(() => {});
  }

  return hashFileMd5(partPath, signal);
}
import { google, type Auth, type drive_v3 } from 'googleapis';
import { sleep } from '../../lib/abort';
import { cancelledError, errorMessage, isCancelledMessage } from '../../lib/errors';
import { normalizePathKey } from '../../lib/fsUtils';
import { hashFileMd5 } from '../../lib/hash';
import { createJobPool } from '../../lib/jobSlot';
import { createThrottle } from '../../lib/progress';
import { withCopySuffix } from '../copyPlan';
import { driveFileWebLink, driveFolderWebLink, parseGoogleDriveFolderId, parseGoogleDriveLink } from '../../shared/driveLink';
import { calcPercent, calcSpeedMBs } from '../../shared/format';
import type {
  DriveAccountId,
  DriveDownloadRequest,
  DriveLinkInspectRequest,
  DriveLinkInspectResult,
  DriveRemoteFile,
  DriveToDriveCopyRequest,
  DriveTransferProgressEvent,
  DriveTransferSummary,
} from '../../shared/types';
import { getAuthorizedOAuthClient } from './auth';
import {
  addDriveQueueItemBytes,
  finishRemainingJobItems,
  getDriveQueueMaxConcurrency,
  isDriveQueueItemCancelled,
  markDriveQueueItemFinished,
  markDriveQueueItemRunning,
  registerDriveQueueBatch,
  waitIfDriveQueuePaused,
} from './driveQueueTracker';
import { ensureRemoteSubfolder, escapeDriveQueryLiteral, listRemoteFilesInFolder, type RemoteFileMeta } from './folders';
import {
  createRemoteSubfolderNew,
  listRemoteChildrenInFolder,
  pickUniqueDriveName,
  resolveConflictAction,
} from './conflicts';
import type { DriveConflictAction } from '../../shared/types';
import {
  FOLDER_MIME,
  GOOGLE_WORKSPACE_MIME_PREFIX,
  isDrivePermissionError,
  withDriveRetry,
} from './retry';
import { getAccountLabel, readAccountScope, readActiveClient } from './storage';

const MAX_SCAN_FILES = 10000;
const MAX_PREVIEW_FILES = 500;

const transferJob = createJobPool();

export function cancelDriveTransfer(jobId?: string): boolean {
  return transferJob.cancel(jobId);
}

interface ScannedDriveFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  md5: string | null;
  modifiedTime: string;
  /** Đường dẫn tương đối bên trong thư mục gốc (rỗng nếu nằm ở gốc). */
  relativeSubdir: string;
}

interface ScanResult {
  rootId: string;
  rootName: string;
  isFolder: boolean;
  mimeType: string;
  webViewLink: string;
  files: ScannedDriveFile[];
  googleDocsCount: number;
  truncated: boolean;
  preview: DriveRemoteFile[];
}

function sanitizeSegment(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/[. ]+$/, '').trim();
  return cleaned || 'untitled';
}

const withRetry = <T>(fn: () => Promise<T>, signal?: AbortSignal) => withDriveRetry(fn, { signal });
const isPermissionError = isDrivePermissionError;

async function getDriveClientForRead(
  accountId?: DriveAccountId
): Promise<{ drive: drive_v3.Drive; auth: Auth.OAuth2Client | null; authUsed: 'oauth' | 'api-key' } | null> {
  const target: DriveAccountId = accountId || 'primary';
  const oauth = await getAuthorizedOAuthClient(target);
  if (oauth) {
    return { drive: google.drive({ version: 'v3', auth: oauth }), auth: oauth, authUsed: 'oauth' };
  }
  const active = await readActiveClient();
  const apiKey = active?.client.picker_api_key;
  if (apiKey) {
    return { drive: google.drive({ version: 'v3', auth: apiKey }), auth: null, authUsed: 'api-key' };
  }
  return null;
}

async function scanDriveNode(
  drive: drive_v3.Drive,
  targetId: string,
  signal?: AbortSignal
): Promise<ScanResult> {
  const metaRes = await withRetry(
    () =>
      drive.files.get({
        fileId: targetId,
        fields: 'id,name,mimeType,size,md5Checksum,modifiedTime,webViewLink',
        supportsAllDrives: true,
      }),
    signal
  );

  const meta = metaRes.data;
  const rootId = meta.id || targetId;
  const rootName = meta.name || 'Google_Drive_Item';
  const rootMime = meta.mimeType || 'application/octet-stream';
  const isFolder = rootMime === FOLDER_MIME;
  const webViewLink = meta.webViewLink || (isFolder ? driveFolderWebLink(rootId) : driveFileWebLink(rootId));

  if (!isFolder) {
    const isGoogleDoc = rootMime.startsWith(GOOGLE_WORKSPACE_MIME_PREFIX);
    const sizeBytes = meta.size ? Number(meta.size) : 0;
    const file: ScannedDriveFile = {
      id: rootId,
      name: rootName,
      mimeType: rootMime,
      sizeBytes,
      md5: meta.md5Checksum ?? null,
      modifiedTime: meta.modifiedTime || '',
      relativeSubdir: '',
    };
    return {
      rootId,
      rootName,
      isFolder: false,
      mimeType: rootMime,
      webViewLink,
      files: isGoogleDoc ? [] : [file],
      googleDocsCount: isGoogleDoc ? 1 : 0,
      truncated: false,
      preview: [
        {
          id: rootId,
          name: rootName,
          mimeType: rootMime,
          sizeBytes,
          modifiedTime: meta.modifiedTime || '',
          isFolder: false,
        },
      ],
    };
  }

  const files: ScannedDriveFile[] = [];
  const preview: DriveRemoteFile[] = [];
  let googleDocsCount = 0;
  let truncated = false;

  const queue: Array<{ folderId: string; relPath: string }> = [{ folderId: rootId, relPath: '' }];

  while (queue.length > 0 && !truncated) {
    if (signal?.aborted) throw cancelledError();
    const current = queue.shift()!;
    let pageToken: string | undefined;

    do {
      const res = await withRetry(
        () =>
          drive.files.list({
            q: `'${escapeDriveQueryLiteral(current.folderId)}' in parents and trashed = false`,
            fields: 'nextPageToken,files(id,name,mimeType,size,md5Checksum,modifiedTime)',
            orderBy: 'folder,name',
            pageSize: 1000,
            pageToken,
            supportsAllDrives: true,
            includeItemsFromAllDrives: true,
          }),
        signal
      );

      for (const item of res.data.files || []) {
        if (!item.id || !item.name) continue;
        const mime = item.mimeType || 'application/octet-stream';
        const itemIsFolder = mime === FOLDER_MIME;
        const sizeBytes = item.size ? Number(item.size) : 0;

        if (preview.length < MAX_PREVIEW_FILES && current.relPath === '') {
          preview.push({
            id: item.id,
            name: item.name,
            mimeType: mime,
            sizeBytes,
            modifiedTime: item.modifiedTime || '',
            isFolder: itemIsFolder,
          });
        }

        if (itemIsFolder) {
          const nextRel = current.relPath ? `${current.relPath}/${sanitizeSegment(item.name)}` : sanitizeSegment(item.name);
          queue.push({ folderId: item.id, relPath: nextRel });
        } else if (mime.startsWith(GOOGLE_WORKSPACE_MIME_PREFIX)) {
          googleDocsCount++;
        } else {
          files.push({
            id: item.id,
            name: item.name,
            mimeType: mime,
            sizeBytes,
            md5: item.md5Checksum ?? null,
            modifiedTime: item.modifiedTime || '',
            relativeSubdir: current.relPath,
          });
          if (files.length >= MAX_SCAN_FILES) {
            truncated = true;
            break;
          }
        }
      }

      if (truncated) break;
      pageToken = res.data.nextPageToken || undefined;
    } while (pageToken);
  }

  return {
    rootId,
    rootName,
    isFolder: true,
    mimeType: rootMime,
    webViewLink,
    files,
    googleDocsCount,
    truncated,
    preview,
  };
}

/** Kiểm tra bất kỳ link file hoặc thư mục Google Drive nào (công khai hoặc có quyền xem). */
export async function inspectDriveLink(req: DriveLinkInspectRequest): Promise<DriveLinkInspectResult> {
  const parsed = parseGoogleDriveLink(req.urlOrId);
  if (!parsed) {
    return { ok: false, files: [], error: 'Link hoặc ID Google Drive không hợp lệ.' };
  }

  const reader = await getDriveClientForRead(req.accountId);
  if (!reader) {
    return {
      ok: false,
      id: parsed.id,
      files: [],
      error: 'Hãy đăng nhập ít nhất 1 tài khoản Google Drive (hoặc cấu hình picker_api_key) để kiểm tra link.',
    };
  }

  try {
    const scan = await scanDriveNode(reader.drive, parsed.id);
    const totalBytes = scan.files.reduce((sum, f) => sum + Math.max(0, f.sizeBytes), 0);
    return {
      ok: true,
      id: scan.rootId,
      name: scan.rootName,
      isFolder: scan.isFolder,
      mimeType: scan.mimeType,
      totalFiles: scan.files.length,
      totalBytes,
      googleDocsCount: scan.googleDocsCount,
      files: scan.preview,
      truncated: scan.truncated,
      authUsed: reader.authUsed,
      webViewLink: scan.webViewLink,
    };
  } catch (err) {
    const msg = errorMessage(err);
    const scope = await readAccountScope(req.accountId || 'primary');
    const needsFullScope = reader.authUsed === 'oauth' && scope !== 'drive' && isPermissionError(err);
    return {
      ok: false,
      id: parsed.id,
      files: [],
      needsFullScope,
      error: needsFullScope
        ? 'Tài khoản đang dùng chỉ có quyền cơ bản (drive.file) nên không đọc được link chia sẻ ngoài. Vào "Tài khoản Drive" đăng nhập lại với chế độ "Toàn quyền Google Drive (drive)".'
        : `Không đọc được link Google Drive: ${msg}`,
    };
  }
}

/** Tải 1 file công khai qua HTTP trực tiếp (tự vượt trang xác nhận quét virus của Google cho file lớn). */
async function downloadPublicFileHttp(
  fileId: string,
  partPath: string,
  signal: AbortSignal,
  onChunk: (chunkBytes: number) => void
): Promise<{ bytesWritten: number; md5: string; filename?: string }> {
  const url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
  const res = await fetch(url, { redirect: 'follow', signal });
  if (!res.ok || !res.body) {
    throw new Error(`Không tải được file công khai (HTTP ${res.status}). Có thể file không mở quyền "Bất kỳ ai có liên kết".`);
  }
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new Error('Link yêu cầu đăng nhập hoặc quyền truy cập Google Drive. Hãy đăng nhập với quyền "Toàn quyền Google Drive (drive)".');
  }

  let filename: string | undefined;
  const cd = res.headers.get('content-disposition') || '';
  const utfMatch = cd.match(/filename\*=UTF-8''([^;\r\n]+)/i);
  const stdMatch = cd.match(/filename="?([^";\r\n]+)"?/i);
  if (utfMatch) {
    try {
      filename = decodeURIComponent(utfMatch[1]);
    } catch {
      filename = utfMatch[1];
    }
  } else if (stdMatch) {
    filename = stdMatch[1];
  }

  const hash = crypto.createHash('md5');
  let bytesWritten = 0;
  const ws = fs.createWriteStream(partPath);
  const reader = res.body.getReader();

  try {
    for (;;) {
      if (signal.aborted) throw cancelledError();
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        hash.update(value);
        bytesWritten += value.byteLength;
        onChunk(value.byteLength);
        if (!ws.write(value)) {
          await new Promise<void>((resolve, reject) => {
            ws.once('drain', resolve);
            ws.once('error', reject);
          });
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      ws.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    ws.destroy();
    await fsp.unlink(partPath).catch(() => {});
    throw err;
  }

  return { bytesWritten, md5: hash.digest('hex'), filename };
}

/**
 * Tải file/thư mục từ bất kỳ link Google Drive nào về ổ cứng máy tính — KHÔNG NÉN.
 * Ghi qua file tạm `.fbpart`, kiểm tra MD5 (nếu Drive cung cấp), rồi đổi tên nguyên tử.
 */
export async function downloadDriveToLocal(
  req: DriveDownloadRequest,
  onProgress: (ev: DriveTransferProgressEvent) => void
): Promise<DriveTransferSummary> {
  const parsed = parseGoogleDriveLink(req.urlOrId);
  if (!parsed) {
    return {
      success: false,
      kind: 'download',
      filesDone: 0,
      totalFiles: 0,
      totalBytes: 0,
      skippedFiles: 0,
      failedFiles: 0,
      error: 'Link hoặc ID Google Drive không hợp lệ.',
    };
  }

  const batchJobId = req.jobId || `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const job = transferJob.begin(req.jobId);
  const { signal } = job;
  const throttle = createThrottle(150);

  const emit = (ev: Omit<DriveTransferProgressEvent, 'jobId' | 'kind'>) => {
    onProgress({ ...ev, jobId: req.jobId, kind: 'download' });
  };

  try {
    emit({
      status: 'preparing',
      mode: 'download',
      currentFile: 'Đang kiểm tra link Google Drive...',
      filesDone: 0,
      totalFiles: 0,
      bytesDone: 0,
      totalBytes: 0,
      percent: 0,
      speedMBs: 0,
    });

    await fsp.mkdir(req.destDir, { recursive: true });
    const reader = await getDriveClientForRead(req.accountId);

    // Trường hợp chưa đăng nhập và không có API key: tải thẳng 1 file công khai qua HTTP
    if (!reader) {
      if (parsed.kind === 'folder') {
        throw new Error('Để tải cả thư mục Google Drive, vui lòng đăng nhập tài khoản Google Drive trước.');
      }
      const tempName = `drive_${parsed.id}.fbpart`;
      const tempPath = path.join(req.destDir, tempName);
      const startedAt = Date.now();
      let bytesDone = 0;

      const dl = await downloadPublicFileHttp(parsed.id, tempPath, signal, (chunk) => {
        bytesDone += chunk;
        if (throttle()) {
          emit({
            status: 'running',
            mode: 'download',
            currentFile: tempName,
            filesDone: 0,
            totalFiles: 1,
            bytesDone,
            totalBytes: bytesDone,
            percent: 0,
            speedMBs: calcSpeedMBs(bytesDone, startedAt),
          });
        }
      });

      const finalName = sanitizeSegment(dl.filename || `drive_file_${parsed.id}`);
      const finalPath = path.join(req.destDir, finalName);
      await fsp.rename(tempPath, finalPath);

      emit({
        status: 'completed',
        mode: 'download',
        currentFile: finalName,
        filesDone: 1,
        totalFiles: 1,
        bytesDone: dl.bytesWritten,
        totalBytes: dl.bytesWritten,
        percent: 100,
        speedMBs: calcSpeedMBs(dl.bytesWritten, startedAt),
      });

      return {
        success: true,
        kind: 'download',
        filesDone: 1,
        totalFiles: 1,
        totalBytes: dl.bytesWritten,
        skippedFiles: 0,
        failedFiles: 0,
        destPathOrLink: finalPath,
      };
    }

    const scan = await scanDriveNode(reader.drive, parsed.id, signal);
    const totalFiles = scan.files.length;
    const totalBytes = scan.files.reduce((sum, f) => sum + Math.max(0, f.sizeBytes), 0);
    const rootOutDir =
      scan.isFolder && req.createRootSubfolder !== false
        ? path.join(req.destDir, sanitizeSegment(scan.rootName))
        : req.destDir;
    await fsp.mkdir(rootOutDir, { recursive: true });

    let filesDone = 0;
    let skippedFiles = 0;
    let failedFiles = 0;
    let bytesDone = 0;
    const errors: string[] = [];
    const startedAt = Date.now();
    // Google Drive cho phép nhiều file trùng tên trong cùng 1 thư mục -> tránh đè nhau khi tải về máy
    const claimedLocalPaths = new Set<string>();

    // Chuẩn bị trước toàn bộ đường dẫn đích (chống trùng tên)
    const preparedFiles: Array<{ qId: string; file: ScannedDriveFile; finalPath: string; partPath: string }> = [];
    for (let idx = 0; idx < scan.files.length; idx++) {
      const file = scan.files[idx];
      const targetDir = file.relativeSubdir ? path.join(rootOutDir, file.relativeSubdir) : rootOutDir;
      await fsp.mkdir(targetDir, { recursive: true });
      const safeName = sanitizeSegment(file.name);
      let finalPath = path.join(targetDir, safeName);
      if (claimedLocalPaths.has(normalizePathKey(finalPath))) {
        let n = 2;
        while (claimedLocalPaths.has(normalizePathKey(withCopySuffix(finalPath, n)))) n += 1;
        finalPath = withCopySuffix(finalPath, n);
      }
      claimedLocalPaths.add(normalizePathKey(finalPath));
      preparedFiles.push({ qId: `${batchJobId}::${idx}`, file, finalPath, partPath: `${finalPath}.fbpart` });
    }

    const downloadSingleRaw = async (
      file: ScannedDriveFile,
      finalPath: string,
      partPath: string,
      itemSignal: AbortSignal,
      onDelta: (len: number) => void
    ) => {
      let localMd5: string;
      if (reader.auth && file.sizeBytes > MULTI_RANGE_THRESHOLD) {
        try {
          localMd5 = await downloadOAuthFileMultiRange(
            reader.auth,
            file.id,
            file.sizeBytes,
            partPath,
            itemSignal,
            onDelta
          );
        } catch (rangeErr) {
          if (itemSignal.aborted || isCancelledMessage(errorMessage(rangeErr))) throw cancelledError();
          await fsp.unlink(partPath).catch(() => {});
          const mediaRes = await withRetry(
            () =>
              reader.drive.files.get(
                { fileId: file.id, alt: 'media', supportsAllDrives: true },
                { responseType: 'stream', signal: itemSignal }
              ),
            itemSignal
          );
          const hash = crypto.createHash('md5');
          const ws = fs.createWriteStream(partPath, { highWaterMark: DL_WRITE_HWM });
          const stream = mediaRes.data as Readable;
          stream.on('data', (chunk: Buffer) => {
            hash.update(chunk);
            onDelta(chunk.length);
          });
          await pipeline(stream, ws, { signal: itemSignal });
          localMd5 = hash.digest('hex');
        }
      } else if (reader.auth) {
        const mediaRes = await withRetry(
          () =>
            reader.drive.files.get(
              { fileId: file.id, alt: 'media', supportsAllDrives: true },
              { responseType: 'stream', signal: itemSignal }
            ),
          itemSignal
        );
        const hash = crypto.createHash('md5');
        const ws = fs.createWriteStream(partPath, { highWaterMark: DL_WRITE_HWM });
        const stream = mediaRes.data as Readable;
        stream.on('data', (chunk: Buffer) => {
          hash.update(chunk);
          onDelta(chunk.length);
        });
        try {
          await pipeline(stream, ws, { signal: itemSignal });
        } catch (err) {
          await fsp.unlink(partPath).catch(() => {});
          throw err;
        }
        localMd5 = hash.digest('hex');
      } else {
        const dl = await downloadPublicFileHttp(file.id, partPath, itemSignal, onDelta);
        localMd5 = dl.md5;
      }

      if (file.md5 && localMd5.toLowerCase() !== file.md5.toLowerCase()) {
        await fsp.unlink(partPath).catch(() => {});
        throw new Error(`Sai lệch MD5 khi tải "${file.name}" (cần ${file.md5}, nhận ${localMd5}).`);
      }

      await fsp.rename(partPath, finalPath);
    };

    registerDriveQueueBatch(
      preparedFiles.map(({ qId, file, finalPath, partPath }) => ({
        id: qId,
        jobId: batchJobId,
        direction: 'download' as const,
        name: path.basename(finalPath),
        sourcePath: `Drive:/${[scan.rootName, file.relativeSubdir, file.name].filter(Boolean).join('/')}`,
        destPath: finalPath,
        totalBytes: file.sizeBytes,
        retryFn: async () => {
          await fsp.mkdir(path.dirname(finalPath), { recursive: true });
          const itemAc = markDriveQueueItemRunning(qId);
          await downloadSingleRaw(file, finalPath, partPath, itemAc.signal, (len) => addDriveQueueItemBytes(qId, len));
          markDriveQueueItemFinished(qId, 'completed');
        },
      }))
    );

    const downloadOne = async ({ qId, file, finalPath, partPath }: { qId: string; file: ScannedDriveFile; finalPath: string; partPath: string }) => {
      if (signal.aborted) throw cancelledError();
      await waitIfDriveQueuePaused(signal);
      if (isDriveQueueItemCancelled(qId)) {
        skippedFiles++;
        return;
      }

      const itemAc = markDriveQueueItemRunning(qId, signal);

      // Bỏ qua nếu đã có file giống hệt (size + MD5)
      try {
        const st = await fsp.stat(finalPath);
        if (st.size === file.sizeBytes) {
          if (!file.md5) {
            filesDone++;
            skippedFiles++;
            bytesDone += file.sizeBytes;
            markDriveQueueItemFinished(qId, 'completed');
            return;
          }
          const localMd5 = await hashFileMd5(finalPath, itemAc.signal);
          if (localMd5.toLowerCase() === file.md5.toLowerCase()) {
            filesDone++;
            skippedFiles++;
            bytesDone += file.sizeBytes;
            markDriveQueueItemFinished(qId, 'completed');
            return;
          }
        }
      } catch {
        // file chưa tồn tại => tải mới
      }

      if (throttle()) {
        emit({
          status: 'running',
          mode: 'download',
          currentFile: file.name,
          filesDone,
          totalFiles,
          bytesDone,
          totalBytes,
          percent: calcPercent(bytesDone, totalBytes),
          speedMBs: calcSpeedMBs(bytesDone, startedAt),
        });
      }

      let fileBytesThisAttempt = 0;
      const reportChunk = (len: number) => {
        fileBytesThisAttempt += len;
        bytesDone += len;
        addDriveQueueItemBytes(qId, len);
        if (throttle()) {
          emit({
            status: 'running',
            mode: 'download',
            currentFile: file.name,
            filesDone,
            totalFiles,
            bytesDone,
            totalBytes,
            percent: calcPercent(bytesDone, totalBytes),
            speedMBs: calcSpeedMBs(bytesDone, startedAt),
          });
        }
      };

      try {
        await downloadSingleRaw(file, finalPath, partPath, itemAc.signal, reportChunk);
        filesDone++;
        markDriveQueueItemFinished(qId, 'completed');
      } catch (err) {
        if (signal.aborted) {
          markDriveQueueItemFinished(qId, 'cancelled', 'Đã hủy');
          throw cancelledError();
        }
        bytesDone = Math.max(0, bytesDone - fileBytesThisAttempt);
        if (itemAc.signal.aborted || isDriveQueueItemCancelled(qId)) {
          skippedFiles++;
          markDriveQueueItemFinished(qId, 'cancelled', 'Đã hủy');
          return;
        }
        failedFiles++;
        const em = errorMessage(err);
        errors.push(`${file.name}: ${em}`);
        markDriveQueueItemFinished(qId, 'error', em);
      }
    };

    const smallDownloads = preparedFiles.filter((p) => p.file.sizeBytes <= MULTI_RANGE_THRESHOLD);
    const largeDownloads = preparedFiles.filter((p) => p.file.sizeBytes > MULTI_RANGE_THRESHOLD);

    if (smallDownloads.length > 0) {
      let cursor = 0;
      let activeDlWorkers = 0;
      const worker = async () => {
        while (!signal.aborted) {
          await waitIfDriveQueuePaused(signal);
          while (!signal.aborted && activeDlWorkers >= getDriveQueueMaxConcurrency()) {
            await sleep(120, signal).catch(() => {});
          }
          if (signal.aborted) break;
          const i = cursor++;
          if (i >= smallDownloads.length) break;
          activeDlWorkers++;
          try {
            await downloadOne(smallDownloads[i]);
          } finally {
            activeDlWorkers = Math.max(0, activeDlWorkers - 1);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(10, smallDownloads.length) }, () => worker()));
    }
    for (const item of largeDownloads) {
      if (signal.aborted) throw cancelledError();
      await waitIfDriveQueuePaused(signal);
      await downloadOne(item);
    }

    const success = failedFiles === 0;
    emit({
      status: success ? 'completed' : 'error',
      mode: 'download',
      currentFile: success ? 'Đã tải xong (không nén)!' : `Xong với ${failedFiles} file lỗi`,
      filesDone,
      totalFiles,
      bytesDone,
      totalBytes,
      percent: 100,
      speedMBs: calcSpeedMBs(bytesDone, startedAt),
      error: errors[0],
    });

    return {
      success,
      kind: 'download',
      filesDone,
      totalFiles,
      totalBytes,
      skippedFiles,
      failedFiles,
      skippedGoogleDocs: scan.googleDocsCount,
      destPathOrLink: rootOutDir,
      errors: errors.length > 0 ? errors : undefined,
      error: errors[0],
    };
  } catch (err) {
    const cancelled = signal.aborted || isCancelledMessage(errorMessage(err));
    const msg = cancelled ? 'Đã hủy tải xuống.' : errorMessage(err);
    finishRemainingJobItems(batchJobId, cancelled ? 'cancelled' : 'error', msg);
    emit({
      status: cancelled ? 'cancelled' : 'error',
      mode: 'download',
      currentFile: msg,
      filesDone: 0,
      totalFiles: 0,
      bytesDone: 0,
      totalBytes: 0,
      percent: 0,
      speedMBs: 0,
      error: msg,
    });
    return {
      success: false,
      kind: 'download',
      filesDone: 0,
      totalFiles: 0,
      totalBytes: 0,
      skippedFiles: 0,
      failedFiles: 0,
      error: msg,
    };
  } finally {
    transferJob.release(req.jobId, job);
  }
}

/**
 * Sao lưu trực tiếp từ link Drive bất kỳ hoặc Tài khoản Drive A → Tài khoản Drive B
 * KHÔNG TẢI VỀ Ổ CỨNG MÁY TÍNH & KHÔNG NÉN:
 * 1) Ưu tiên Google Server-side `files.copy` (0 byte đi qua máy tính).
 * 2) Nếu file riêng tư ở Tài khoản A chưa share cho B → tự fallback sang RAM Stream Pipe (0 byte ghi xuống ổ cứng).
 */
export async function copyDriveToDrive(
  req: DriveToDriveCopyRequest,
  onProgress: (ev: DriveTransferProgressEvent) => void
): Promise<DriveTransferSummary> {
  const sourceParsed = parseGoogleDriveLink(req.sourceUrlOrId);
  if (!sourceParsed) {
    return {
      success: false,
      kind: 'drive-to-drive',
      filesDone: 0,
      totalFiles: 0,
      totalBytes: 0,
      skippedFiles: 0,
      failedFiles: 0,
      error: 'Link nguồn Google Drive không hợp lệ.',
    };
  }

  const destFolderId = parseGoogleDriveFolderId(req.destFolderUrlOrId);
  if (!destFolderId) {
    return {
      success: false,
      kind: 'drive-to-drive',
      filesDone: 0,
      totalFiles: 0,
      totalBytes: 0,
      skippedFiles: 0,
      failedFiles: 0,
      error: 'Link thư mục đích Google Drive không hợp lệ.',
    };
  }

  const sourceAuth = await getAuthorizedOAuthClient(req.sourceAccountId);
  const destAuth = await getAuthorizedOAuthClient(req.destAccountId);
  if (!destAuth) {
    const destLabel = await getAccountLabel(req.destAccountId);
    return {
      success: false,
      kind: 'drive-to-drive',
      filesDone: 0,
      totalFiles: 0,
      totalBytes: 0,
      skippedFiles: 0,
      failedFiles: 0,
      error: `${destLabel} chưa đăng nhập Google Drive.`,
    };
  }
  if (!sourceAuth) {
    const srcLabel = await getAccountLabel(req.sourceAccountId);
    return {
      success: false,
      kind: 'drive-to-drive',
      filesDone: 0,
      totalFiles: 0,
      totalBytes: 0,
      skippedFiles: 0,
      failedFiles: 0,
      error: `${srcLabel} chưa đăng nhập Google Drive.`,
    };
  }

  const batchJobId = req.jobId || `d2d_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const job = transferJob.begin(req.jobId);
  const { signal } = job;
  const throttle = createThrottle(150);

  const emit = (ev: Omit<DriveTransferProgressEvent, 'jobId' | 'kind'>) => {
    onProgress({ ...ev, jobId: req.jobId, kind: 'drive-to-drive' });
  };

  try {
    emit({
      status: 'preparing',
      mode: 'drive-copy',
      currentFile: 'Đang quét cấu trúc nguồn Google Drive...',
      filesDone: 0,
      totalFiles: 0,
      bytesDone: 0,
      totalBytes: 0,
      percent: 0,
      speedMBs: 0,
    });

    const sourceDrive = google.drive({ version: 'v3', auth: sourceAuth });
    const destDrive = google.drive({ version: 'v3', auth: destAuth });

    if (destFolderId === 'sharedWithMe' || destFolderId === 'starred') {
      throw new Error('Hãy mở vào một thư mục đích cụ thể có quyền chỉnh sửa trước khi sao lưu Drive → Drive.');
    }
    if (destFolderId !== 'root') {
      try {
        const destMeta = await destDrive.files.get({
          fileId: destFolderId,
          fields: 'id,name,capabilities(canAddChildren)',
          supportsAllDrives: true,
        });
        if (destMeta.data.capabilities && destMeta.data.capabilities.canAddChildren === false) {
          throw new Error(
            `Thư mục đích "${destMeta.data.name || 'được chọn'}" chỉ có quyền Xem — không thể chép file vào thư mục này.`
          );
        }
      } catch (permErr) {
        if (permErr instanceof Error && permErr.message.includes('chỉ có quyền Xem')) {
          throw permErr;
        }
      }
    }

    const scan = await scanDriveNode(sourceDrive, sourceParsed.id, signal);
    const totalFiles = scan.files.length;
    const totalBytes = scan.files.reduce((sum, f) => sum + Math.max(0, f.sizeBytes), 0);

    const folderCache = new Map<string, string>();
    const existingCache = new Map<string, Map<string, RemoteFileMeta>>();

    let targetRootId = destFolderId;
    if (scan.isFolder && req.createRootSubfolder !== false) {
      const rootAction = resolveConflictAction(req.conflictResolution, 'root-folder');
      if (rootAction === 'skip') {
        emit({
          status: 'completed',
          mode: 'drive-copy',
          currentFile: 'Đã bỏ qua thư mục trùng tên.',
          filesDone: 0,
          totalFiles,
          bytesDone: 0,
          totalBytes,
          percent: 100,
          speedMBs: 0,
        });
        return {
          success: true,
          kind: 'drive-to-drive',
          filesDone: 0,
          totalFiles,
          totalBytes: 0,
          skippedFiles: totalFiles,
          failedFiles: 0,
          destPathOrLink: driveFolderWebLink(destFolderId),
        };
      }
      if (rootAction === 'keep-both') {
        const rootChildren = await listRemoteChildrenInFolder(destAuth, destFolderId);
        const uniqueRootName = pickUniqueDriveName(scan.rootName, true, rootChildren.allLowerNames);
        targetRootId = await createRemoteSubfolderNew(destAuth, destFolderId, uniqueRootName);
      } else {
        targetRootId = await ensureRemoteSubfolder(destAuth, destFolderId, scan.rootName, folderCache);
      }
    }

    const existingLowerNamesCache = new Map<string, Set<string>>();
    const getDestLowerNames = async (folderId: string): Promise<Set<string>> => {
      const hit = existingLowerNamesCache.get(folderId);
      if (hit) return hit;
      const ch = await listRemoteChildrenInFolder(destAuth, folderId).catch(() => ({
        allLowerNames: new Set<string>(),
      }));
      existingLowerNamesCache.set(folderId, ch.allLowerNames);
      return ch.allLowerNames;
    };

    const skippedTopSubdirs = new Set<string>();
    const resolvedTopSubdirIds = new Map<string, string>();
    const ensureFolderPath = async (relSubdir: string): Promise<string | 'SKIP'> => {
      if (!relSubdir) return targetRootId;
      let parentId = targetRootId;
      const parts = relSubdir.split('/').filter(Boolean);
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (i === 0) {
          const lower = part.toLowerCase();
          if (skippedTopSubdirs.has(lower)) return 'SKIP';
          const already = resolvedTopSubdirIds.get(lower);
          if (already) {
            parentId = already;
            continue;
          }
          const subAction = resolveConflictAction(req.conflictResolution, `folder::${lower}`);
          if (subAction === 'skip') {
            skippedTopSubdirs.add(lower);
            return 'SKIP';
          }
          if (subAction === 'keep-both') {
            const names = await getDestLowerNames(targetRootId);
            const uniquePart = pickUniqueDriveName(part, true, names);
            parentId = await createRemoteSubfolderNew(destAuth, targetRootId, uniquePart);
            resolvedTopSubdirIds.set(lower, parentId);
            continue;
          }
          parentId = await ensureRemoteSubfolder(destAuth, parentId, part, folderCache);
          resolvedTopSubdirIds.set(lower, parentId);
        } else {
          parentId = await ensureRemoteSubfolder(destAuth, parentId, part, folderCache);
        }
      }
      return parentId;
    };

    const getExistingMap = async (folderId: string): Promise<Map<string, RemoteFileMeta>> => {
      const cached = existingCache.get(folderId);
      if (cached) return cached;
      const map = await listRemoteFilesInFolder(destAuth, folderId);
      existingCache.set(folderId, map);
      return map;
    };

    let filesDone = 0;
    let skippedFiles = 0;
    let failedFiles = 0;
    let serverCopiedFiles = 0;
    let streamCopiedFiles = 0;
    let bytesDone = 0;
    const errors: string[] = [];
    const startedAt = Date.now();

    // Tạo trước toàn bộ thư mục con & nạp existingMap trước khi chạy song song để tránh tạo trùng thư mục
    const uniqueSubdirs = Array.from(new Set(scan.files.map((f) => f.relativeSubdir)));
    const subdirToFolderId = new Map<string, string | 'SKIP'>();
    for (const sub of uniqueSubdirs) {
      if (signal.aborted) throw cancelledError();
      const fid = await ensureFolderPath(sub);
      subdirToFolderId.set(sub, fid);
      if (fid !== 'SKIP') await getExistingMap(fid);
    }

    const copyOneRaw = async (
      file: ScannedDriveFile,
      parentFolderId: string,
      existingMap: Map<string, RemoteFileMeta>,
      itemSignal: AbortSignal,
      onDelta: (bytes: number, isStream: boolean) => void,
      opts?: { targetName?: string; replaceExistingId?: string }
    ): Promise<'server' | 'stream'> => {
      const finalName = opts?.targetName || file.name;
      // Nếu người dùng chọn "Ghi đè (Replace)" lên file đã tồn tại -> cập nhật nội dung trực tiếp vào fileId cũ (files.update)
      if (opts?.replaceExistingId) {
        const srcMedia = await withRetry(
          () =>
            sourceDrive.files.get(
              { fileId: file.id, alt: 'media', supportsAllDrives: true },
              { responseType: 'stream', signal: itemSignal }
            ),
          itemSignal
        );
        const rawStream = srcMedia.data as Readable;
        const ramPipe = new PassThrough({ highWaterMark: RAM_PIPE_HWM });
        rawStream.on('data', (chunk: Buffer) => {
          onDelta(chunk.length, true);
        });
        rawStream.pipe(ramPipe);
        try {
          const updRes = await destDrive.files.update(
            {
              fileId: opts.replaceExistingId,
              supportsAllDrives: true,
              fields: 'id,size,md5Checksum',
              requestBody: { name: finalName },
              media: {
                mimeType: file.mimeType || 'application/octet-stream',
                body: ramPipe,
              },
            },
            { signal: itemSignal }
          );
          if (updRes.data.id) {
            existingMap.set(finalName, {
              id: updRes.data.id,
              sizeBytes: updRes.data.size ? Number(updRes.data.size) : file.sizeBytes,
              md5: updRes.data.md5Checksum ?? file.md5,
            });
          }
          return 'stream';
        } catch (updErr) {
          rawStream.destroy();
          ramPipe.destroy();
          throw updErr;
        }
      }

      try {
        const copyRes = await withRetry(
          () =>
            destDrive.files.copy({
              fileId: file.id,
              supportsAllDrives: true,
              fields: 'id,size,md5Checksum',
              requestBody: {
                name: finalName,
                parents: [parentFolderId],
              },
            }),
          itemSignal
        );
        if (copyRes.data.id) {
          existingMap.set(finalName, {
            id: copyRes.data.id,
            sizeBytes: copyRes.data.size ? Number(copyRes.data.size) : file.sizeBytes,
            md5: copyRes.data.md5Checksum ?? file.md5,
          });
          onDelta(file.sizeBytes, false);
          return 'server';
        }
      } catch (copyErr) {
        if (itemSignal.aborted || isCancelledMessage(errorMessage(copyErr))) throw cancelledError();
        if (req.sourceAccountId === req.destAccountId || !isPermissionError(copyErr)) {
          throw copyErr;
        }
      }

      const srcMedia = await withRetry(
        () =>
          sourceDrive.files.get(
            { fileId: file.id, alt: 'media', supportsAllDrives: true },
            { responseType: 'stream', signal: itemSignal }
          ),
        itemSignal
      );

      const rawStream = srcMedia.data as Readable;
      const ramPipe = new PassThrough({ highWaterMark: RAM_PIPE_HWM });
      rawStream.on('data', (chunk: Buffer) => {
        onDelta(chunk.length, true);
      });
      rawStream.pipe(ramPipe);

      try {
        const createRes = await destDrive.files.create(
          {
            supportsAllDrives: true,
            fields: 'id,size,md5Checksum',
            requestBody: {
              name: finalName,
              parents: [parentFolderId],
            },
            media: {
              mimeType: file.mimeType || 'application/octet-stream',
              body: ramPipe,
            },
          },
          { signal: itemSignal }
        );
        if (createRes.data.id) {
          existingMap.set(finalName, {
            id: createRes.data.id,
            sizeBytes: createRes.data.size ? Number(createRes.data.size) : file.sizeBytes,
            md5: createRes.data.md5Checksum ?? file.md5,
          });
        }
        return 'stream';
      } catch (streamErr) {
        rawStream.destroy();
        ramPipe.destroy();
        throw streamErr;
      }
    };

    registerDriveQueueBatch(
      scan.files.map((file, idx) => {
        const qId = `${batchJobId}::${idx}`;
        const destSub = [scan.isFolder && req.createRootSubfolder !== false ? scan.rootName : '', file.relativeSubdir, file.name]
          .filter(Boolean)
          .join('/');
        return {
          id: qId,
          jobId: batchJobId,
          direction: 'drive-to-drive' as const,
          name: file.name,
          sourcePath: `Drive nguồn:/${[scan.rootName, file.relativeSubdir, file.name].filter(Boolean).join('/')}`,
          destPath: `Drive đích:/${destSub}`,
          totalBytes: file.sizeBytes,
          retryFn: async () => {
            const parentFolderId = subdirToFolderId.get(file.relativeSubdir) || (await ensureFolderPath(file.relativeSubdir));
            if (parentFolderId === 'SKIP') {
              markDriveQueueItemFinished(qId, 'completed');
              return;
            }
            const existingMap = await getExistingMap(parentFolderId);
            const itemAc = markDriveQueueItemRunning(qId);
            await copyOneRaw(file, parentFolderId, existingMap, itemAc.signal, (b) => addDriveQueueItemBytes(qId, b));
            markDriveQueueItemFinished(qId, 'completed');
          },
        };
      })
    );

    let d2dCursor = 0;

    const processDriveToDriveOne = async (file: ScannedDriveFile, idx: number) => {
      if (signal.aborted) throw cancelledError();
      await waitIfDriveQueuePaused(signal);
      const qId = `${batchJobId}::${idx}`;
      if (isDriveQueueItemCancelled(qId)) {
        skippedFiles++;
        return;
      }

      const itemAc = markDriveQueueItemRunning(qId, signal);
      const resolvedFolder = subdirToFolderId.get(file.relativeSubdir) || targetRootId;
      if (resolvedFolder === 'SKIP') {
        skippedFiles++;
        markDriveQueueItemFinished(qId, 'completed');
        return;
      }
      const parentFolderId = resolvedFolder;
      const existingMap = await getExistingMap(parentFolderId);
      let existing: RemoteFileMeta | undefined = existingMap.get(file.name);
      if (!existing) {
        const lowerName = file.name.toLowerCase();
        for (const [eName, eMeta] of existingMap.entries()) {
          if (eName.toLowerCase() === lowerName) {
            existing = eMeta;
            break;
          }
        }
      }

      const fileAction: DriveConflictAction | undefined = existing
        ? resolveConflictAction(req.conflictResolution, `file::${file.name.toLowerCase()}`)
        : undefined;

      if (existing && fileAction === 'skip') {
        filesDone++;
        skippedFiles++;
        bytesDone += file.sizeBytes;
        markDriveQueueItemFinished(qId, 'completed');
        return;
      }

      let targetName = file.name;
      let replaceExistingId: string | undefined;
      if (existing && fileAction === 'replace') {
        replaceExistingId = existing.id;
      } else if (existing && fileAction === 'keep-both') {
        const names = await getDestLowerNames(parentFolderId);
        targetName = pickUniqueDriveName(file.name, false, names);
      } else if (
        existing &&
        ((file.md5 && existing.md5 && existing.md5.toLowerCase() === file.md5.toLowerCase()) ||
          (existing.sizeBytes >= 0 && existing.sizeBytes === file.sizeBytes))
      ) {
        // Không có chỉ thị ghi đè/giữ cả hai -> chống copy trùng file y hệt như cũ
        filesDone++;
        skippedFiles++;
        bytesDone += file.sizeBytes;
        markDriveQueueItemFinished(qId, 'completed');
        return;
      }

      if (throttle()) {
        emit({
          status: 'running',
          mode: 'drive-copy',
          currentFile: targetName,
          filesDone,
          totalFiles,
          bytesDone,
          totalBytes,
          percent: calcPercent(bytesDone, totalBytes),
          speedMBs: calcSpeedMBs(bytesDone, startedAt),
        });
      }

      let bytesThisAttempt = 0;
      try {
        const modeUsed = await copyOneRaw(
          file,
          parentFolderId,
          existingMap,
          itemAc.signal,
          (delta, isStream) => {
            bytesThisAttempt += delta;
            bytesDone += delta;
            addDriveQueueItemBytes(qId, delta);
            if (isStream && throttle()) {
              emit({
                status: 'running',
                mode: 'drive-stream',
                currentFile: `${targetName} (RAM stream)`,
                filesDone,
                totalFiles,
                bytesDone,
                totalBytes,
                percent: calcPercent(bytesDone, totalBytes),
                speedMBs: calcSpeedMBs(bytesDone, startedAt),
              });
            }
          },
          { targetName, replaceExistingId }
        );
        if (modeUsed === 'server') serverCopiedFiles++;
        else streamCopiedFiles++;
        filesDone++;
        markDriveQueueItemFinished(qId, 'completed');
      } catch (err) {
        if (signal.aborted) {
          markDriveQueueItemFinished(qId, 'cancelled', 'Đã hủy');
          throw cancelledError();
        }
        bytesDone = Math.max(0, bytesDone - bytesThisAttempt);
        if (itemAc.signal.aborted || isDriveQueueItemCancelled(qId)) {
          skippedFiles++;
          markDriveQueueItemFinished(qId, 'cancelled', 'Đã hủy');
          return;
        }
        failedFiles++;
        const em = errorMessage(err);
        errors.push(`${file.name}: ${em}`);
        markDriveQueueItemFinished(qId, 'error', em);
      }
    };

    let activeD2dWorkers = 0;
    const d2dWorker = async () => {
      while (!signal.aborted) {
        await waitIfDriveQueuePaused(signal);
        const cap = req.sourceAccountId === req.destAccountId ? getDriveQueueMaxConcurrency() : Math.min(getDriveQueueMaxConcurrency(), D2D_STREAM_CONCURRENCY);
        while (!signal.aborted && activeD2dWorkers >= cap) {
          await sleep(120, signal).catch(() => {});
        }
        if (signal.aborted) break;
        const i = d2dCursor++;
        if (i >= scan.files.length) break;
        activeD2dWorkers++;
        try {
          await processDriveToDriveOne(scan.files[i], i);
        } finally {
          activeD2dWorkers = Math.max(0, activeD2dWorkers - 1);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(10, scan.files.length) }, () => d2dWorker()));

    const success = failedFiles === 0;
    const destLink = driveFolderWebLink(targetRootId);
    emit({
      status: success ? 'completed' : 'error',
      mode: streamCopiedFiles > 0 && serverCopiedFiles === 0 ? 'drive-stream' : 'drive-copy',
      currentFile: success ? 'Hoàn tất sao lưu Drive → Drive!' : `Xong với ${failedFiles} file lỗi`,
      filesDone,
      totalFiles,
      bytesDone,
      totalBytes,
      percent: 100,
      speedMBs: calcSpeedMBs(bytesDone, startedAt),
      error: errors[0],
    });

    return {
      success,
      kind: 'drive-to-drive',
      filesDone,
      totalFiles,
      totalBytes,
      skippedFiles,
      failedFiles,
      serverCopiedFiles,
      streamCopiedFiles,
      skippedGoogleDocs: scan.googleDocsCount,
      destPathOrLink: destLink,
      errors: errors.length > 0 ? errors : undefined,
      error: errors[0],
    };
  } catch (err) {
    const cancelled = signal.aborted || isCancelledMessage(errorMessage(err));
    const msg = cancelled ? 'Đã hủy sao lưu Drive → Drive.' : errorMessage(err);
    finishRemainingJobItems(batchJobId, cancelled ? 'cancelled' : 'error', msg);
    emit({
      status: cancelled ? 'cancelled' : 'error',
      mode: 'drive-copy',
      currentFile: msg,
      filesDone: 0,
      totalFiles: 0,
      bytesDone: 0,
      totalBytes: 0,
      percent: 0,
      speedMBs: 0,
      error: msg,
    });
    return {
      success: false,
      kind: 'drive-to-drive',
      filesDone: 0,
      totalFiles: 0,
      totalBytes: 0,
      skippedFiles: 0,
      failedFiles: 0,
      error: msg,
    };
  } finally {
    transferJob.release(req.jobId, job);
  }
}
