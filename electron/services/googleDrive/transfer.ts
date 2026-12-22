import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { google, type Auth, type drive_v3 } from 'googleapis';
import { sleep } from '../../lib/abort';
import { cancelledError, errorMessage, isCancelledMessage } from '../../lib/errors';
import { hashFileMd5 } from '../../lib/hash';
import { createJobPool } from '../../lib/jobSlot';
import { createThrottle } from '../../lib/progress';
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
import { ensureRemoteSubfolder, escapeDriveQueryLiteral, listRemoteFilesInFolder, type RemoteFileMeta } from './folders';
import { readAccountScope, readActiveClient } from './storage';

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const GOOGLE_WORKSPACE_MIME_PREFIX = 'application/vnd.google-apps.';
const MAX_SCAN_FILES = 5000;
const MAX_PREVIEW_FILES = 200;
const MAX_RETRIES = 4;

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

function isRetryableStatus(err: unknown): boolean {
  const status = Number((err as { code?: number | string; response?: { status?: number } })?.response?.status ?? (err as { code?: number | string })?.code ?? 0);
  if ([408, 429, 500, 502, 503, 504].includes(status)) return true;
  const msg = errorMessage(err);
  return status === 403 && /rateLimitExceeded|userRateLimitExceeded|sharingRateLimitExceeded/i.test(msg);
}

function isPermissionError(err: unknown): boolean {
  const status = Number((err as { code?: number | string; response?: { status?: number } })?.response?.status ?? (err as { code?: number | string })?.code ?? 0);
  const msg = errorMessage(err);
  return status === 403 || status === 404 || /not found|insufficient|permission|forbidden/i.test(msg);
}

async function withRetry<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  let attempt = 0;
  for (;;) {
    if (signal?.aborted) throw cancelledError();
    attempt++;
    try {
      return await fn();
    } catch (err) {
      if (signal?.aborted || isCancelledMessage(errorMessage(err))) throw cancelledError();
      if (attempt >= MAX_RETRIES || !isRetryableStatus(err)) throw err;
      const waitMs = Math.min(20_000, 1200 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 400));
      if (signal) await sleep(waitMs, signal); else await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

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
            speedMBs: calcSpeedMBs(bytesDone, (Date.now() - startedAt) / 1000),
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
        speedMBs: calcSpeedMBs(dl.bytesWritten, (Date.now() - startedAt) / 1000),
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

    for (const file of scan.files) {
      if (signal.aborted) throw cancelledError();
      const targetDir = file.relativeSubdir ? path.join(rootOutDir, file.relativeSubdir) : rootOutDir;
      await fsp.mkdir(targetDir, { recursive: true });
      const safeName = sanitizeSegment(file.name);
      const finalPath = path.join(targetDir, safeName);
      const partPath = `${finalPath}.fbpart`;

      // Bỏ qua nếu đã có file giống hệt (size + MD5)
      try {
        const st = await fsp.stat(finalPath);
        if (st.size === file.sizeBytes) {
          if (!file.md5) {
            filesDone++;
            skippedFiles++;
            bytesDone += file.sizeBytes;
            continue;
          }
          const localMd5 = await hashFileMd5(finalPath, signal);
          if (localMd5.toLowerCase() === file.md5.toLowerCase()) {
            filesDone++;
            skippedFiles++;
            bytesDone += file.sizeBytes;
            continue;
          }
        }
      } catch {
        // file chưa tồn tại => tải mới
      }

      emit({
        status: 'running',
        mode: 'download',
        currentFile: file.name,
        filesDone,
        totalFiles,
        bytesDone,
        totalBytes,
        percent: calcPercent(bytesDone, totalBytes),
        speedMBs: calcSpeedMBs(bytesDone, (Date.now() - startedAt) / 1000),
      });

      let fileBytesThisAttempt = 0;
      try {
        let localMd5: string;
        if (reader.auth) {
          const mediaRes = await withRetry(
            () =>
              reader.drive.files.get(
                { fileId: file.id, alt: 'media', supportsAllDrives: true },
                { responseType: 'stream', signal }
              ),
            signal
          );
          const hash = crypto.createHash('md5');
          const ws = fs.createWriteStream(partPath);
          const stream = mediaRes.data as Readable;

          stream.on('data', (chunk: Buffer) => {
            hash.update(chunk);
            fileBytesThisAttempt += chunk.length;
            bytesDone += chunk.length;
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
                speedMBs: calcSpeedMBs(bytesDone, (Date.now() - startedAt) / 1000),
              });
            }
          });

          try {
            await pipeline(stream, ws, { signal });
          } catch (err) {
            await fsp.unlink(partPath).catch(() => {});
            throw err;
          }
          localMd5 = hash.digest('hex');
        } else {
          const dl = await downloadPublicFileHttp(file.id, partPath, signal, (chunk) => {
            fileBytesThisAttempt += chunk;
            bytesDone += chunk;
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
                speedMBs: calcSpeedMBs(bytesDone, (Date.now() - startedAt) / 1000),
              });
            }
          });
          localMd5 = dl.md5;
        }

        if (file.md5 && localMd5.toLowerCase() !== file.md5.toLowerCase()) {
          await fsp.unlink(partPath).catch(() => {});
          throw new Error(`Sai lệch MD5 khi tải "${file.name}" (cần ${file.md5}, nhận ${localMd5}).`);
        }

        await fsp.rename(partPath, finalPath);
        filesDone++;
      } catch (err) {
        if (signal.aborted || isCancelledMessage(errorMessage(err))) throw cancelledError();
        bytesDone = Math.max(0, bytesDone - fileBytesThisAttempt);
        failedFiles++;
        errors.push(`${file.name}: ${errorMessage(err)}`);
      }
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
      speedMBs: calcSpeedMBs(bytesDone, (Date.now() - startedAt) / 1000),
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
    const destLabel = req.destAccountId === 'secondary' ? 'Tài khoản 2' : 'Tài khoản 1';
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
    const srcLabel = req.sourceAccountId === 'secondary' ? 'Tài khoản 2' : 'Tài khoản 1';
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

    const scan = await scanDriveNode(sourceDrive, sourceParsed.id, signal);
    const totalFiles = scan.files.length;
    const totalBytes = scan.files.reduce((sum, f) => sum + Math.max(0, f.sizeBytes), 0);

    const folderCache = new Map<string, string>();
    const existingCache = new Map<string, Map<string, RemoteFileMeta>>();

    let targetRootId = destFolderId;
    if (scan.isFolder && req.createRootSubfolder !== false) {
      targetRootId = await ensureRemoteSubfolder(destAuth, destFolderId, scan.rootName, folderCache);
    }

    const ensureFolderPath = async (relSubdir: string): Promise<string> => {
      if (!relSubdir) return targetRootId;
      let parentId = targetRootId;
      for (const part of relSubdir.split('/').filter(Boolean)) {
        parentId = await ensureRemoteSubfolder(destAuth, parentId, part, folderCache);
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

    for (const file of scan.files) {
      if (signal.aborted) throw cancelledError();
      const parentFolderId = await ensureFolderPath(file.relativeSubdir);
      const existingMap = await getExistingMap(parentFolderId);
      const existing = existingMap.get(file.name);

      // Chống copy trùng file đã có sẵn ở thư mục đích
      if (
        existing &&
        ((file.md5 && existing.md5 && existing.md5.toLowerCase() === file.md5.toLowerCase()) ||
          (existing.sizeBytes >= 0 && existing.sizeBytes === file.sizeBytes))
      ) {
        filesDone++;
        skippedFiles++;
        bytesDone += file.sizeBytes;
        continue;
      }

      emit({
        status: 'running',
        mode: 'drive-copy',
        currentFile: file.name,
        filesDone,
        totalFiles,
        bytesDone,
        totalBytes,
        percent: calcPercent(bytesDone, totalBytes),
        speedMBs: calcSpeedMBs(bytesDone, (Date.now() - startedAt) / 1000),
      });

      try {
        // Bước 1: Ưu tiên Server-side copy (0 byte đi qua máy tính)
        let copied = false;
        try {
          const copyRes = await withRetry(
            () =>
              destDrive.files.copy({
                fileId: file.id,
                supportsAllDrives: true,
                fields: 'id,size,md5Checksum',
                requestBody: {
                  name: file.name,
                  parents: [parentFolderId],
                },
              }),
            signal
          );
          if (copyRes.data.id) {
            existingMap.set(file.name, {
              id: copyRes.data.id,
              sizeBytes: copyRes.data.size ? Number(copyRes.data.size) : file.sizeBytes,
              md5: copyRes.data.md5Checksum ?? file.md5,
            });
            serverCopiedFiles++;
            bytesDone += file.sizeBytes;
            filesDone++;
            copied = true;
          }
        } catch (copyErr) {
          if (signal.aborted || isCancelledMessage(errorMessage(copyErr))) throw cancelledError();
          // Nếu khác tài khoản và lỗi quyền → fallback sang RAM stream pipe (0 byte ghi xuống ổ cứng)
          if (req.sourceAccountId === req.destAccountId || !isPermissionError(copyErr)) {
            throw copyErr;
          }
        }

        // Bước 2: RAM Stream Pipe giữa 2 tài khoản (không ghi bất kỳ file nào lên ổ cứng)
        if (!copied) {
          emit({
            status: 'running',
            mode: 'drive-stream',
            currentFile: `${file.name} (RAM stream)`,
            filesDone,
            totalFiles,
            bytesDone,
            totalBytes,
            percent: calcPercent(bytesDone, totalBytes),
            speedMBs: calcSpeedMBs(bytesDone, (Date.now() - startedAt) / 1000),
          });

          const srcMedia = await withRetry(
            () =>
              sourceDrive.files.get(
                { fileId: file.id, alt: 'media', supportsAllDrives: true },
                { responseType: 'stream', signal }
              ),
            signal
          );

          const stream = srcMedia.data as Readable;
          let streamedThisFile = 0;
          stream.on('data', (chunk: Buffer) => {
            streamedThisFile += chunk.length;
            bytesDone += chunk.length;
            if (throttle()) {
              emit({
                status: 'running',
                mode: 'drive-stream',
                currentFile: `${file.name} (RAM stream)`,
                filesDone,
                totalFiles,
                bytesDone,
                totalBytes,
                percent: calcPercent(bytesDone, totalBytes),
                speedMBs: calcSpeedMBs(bytesDone, (Date.now() - startedAt) / 1000),
              });
            }
          });

          try {
            const createRes = await destDrive.files.create(
              {
                supportsAllDrives: true,
                fields: 'id,size,md5Checksum',
                requestBody: {
                  name: file.name,
                  parents: [parentFolderId],
                },
                media: {
                  mimeType: file.mimeType || 'application/octet-stream',
                  body: stream,
                },
              },
              { signal }
            );
            if (createRes.data.id) {
              existingMap.set(file.name, {
                id: createRes.data.id,
                sizeBytes: createRes.data.size ? Number(createRes.data.size) : file.sizeBytes,
                md5: createRes.data.md5Checksum ?? file.md5,
              });
            }
            streamCopiedFiles++;
            filesDone++;
          } catch (streamErr) {
            bytesDone = Math.max(0, bytesDone - streamedThisFile);
            throw streamErr;
          }
        }
      } catch (err) {
        if (signal.aborted || isCancelledMessage(errorMessage(err))) throw cancelledError();
        failedFiles++;
        errors.push(`${file.name}: ${errorMessage(err)}`);
      }
    }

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
      speedMBs: calcSpeedMBs(bytesDone, (Date.now() - startedAt) / 1000),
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
