import fs from 'node:fs';
import fsp from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { google, type Auth } from 'googleapis';
import { sleep } from '../../lib/abort';
import { cancelledError, errorMessage, isCancelledMessage, CANCELLED } from '../../lib/errors';
import { hashFileMd5 } from '../../lib/hash';
import { createJobPool } from '../../lib/jobSlot';
import { createThrottle } from '../../lib/progress';
import { driveFolderWebLink } from '../../shared/driveLink';
import { calcPercent, calcSpeedMBs } from '../../shared/format';
import type {
  DriveUploadItem,
  DriveUploadProgressEvent,
  DriveUploadRequest,
  DriveUploadSummary,
  PendingUploadCheckpoint,
} from '../../shared/types';
import { getAuthorizedOAuthClient } from './auth';
import {
  addDriveQueueItemBytes,
  finishRemainingJobItems,
  getDriveQueueMaxConcurrency,
  isDriveQueueItemCancelled,
  markDriveQueueItemCompressing,
  markDriveQueueItemFinished,
  markDriveQueueItemRunning,
  registerDriveQueueBatch,
  updateDriveQueueItemCompressed,
  waitIfDriveQueuePaused,
} from './driveQueueTracker';
import { ensureRemoteSubfolder, listRemoteFilesInFolder, type RemoteFileMeta } from './folders';
import {
  createRemoteSubfolderNew,
  listRemoteChildrenInFolder,
  pickUniqueDriveName,
  resolveConflictAction,
} from './conflicts';
import {
  classifyUploadCompressionKind,
  cleanupUploadCompressJobDir,
  compressFileForDriveUpload,
} from './uploadCompressor';
import type { DriveConflictAction } from '../../shared/types';
import { backoffMs, isRetryableDriveStatus } from './retry';
import { getUserDataDir } from './storage';

// Google Resumable Upload requires chunk size to be a multiple of 256 KB.
// 32 MB for normal files and 64 MB for large videos (>= 256 MB) reduces HTTP 308 round-trips on fast fiber.
const CHUNK_SIZE_DEFAULT = 32 * 1024 * 1024;
const CHUNK_SIZE_LARGE = 64 * 1024 * 1024;
const LARGE_FILE_THRESHOLD = 256 * 1024 * 1024;
const CONCURRENT_LARGE_UPLOADS = 4; // 4 luồng song song cho video/ZIP lớn (>= 100 MB)
const SMALL_UPLOAD_THRESHOLD = 100 * 1024 * 1024;
const MAX_CHUNK_RETRIES = 6;
const MAX_INIT_RETRIES = 5;

const uploadJob = createJobPool();

// v1.7: Lưu phiên Resumable Upload xuống ổ cứng để Tạm dừng / Tiếp tục đúng byte đang dở (kể cả sau khi rớt mạng lâu / tắt app)
interface SavedUploadSession {
  uploadUrl: string;
  totalSize: number;
  mtimeMs: number;
  remoteName: string;
  parentFolderId: string;
  updatedAt: number;
}
const SESSION_TTL_MS = 6 * 24 * 60 * 60 * 1000; // Google giữ phiên tối đa ~7 ngày
let sessionsLoaded = false;
let sessionsMap: Record<string, SavedUploadSession> = {};
const pausedJobIds = new Set<string>();
let pauseAllAt = 0;

function getSessionsFilePath(): string {
  const dir = getUserDataDir();
  return dir ? path.join(dir, 'drive-upload-sessions.json') : '';
}

function checkpointsFilePath(): string {
  const dir = getUserDataDir();
  return dir ? path.join(dir, 'upload-sessions.json') : '';
}

async function readCheckpointsFile(): Promise<PendingUploadCheckpoint[]> {
  const p = checkpointsFilePath();
  if (!p) return [];
  try {
    const raw = JSON.parse(await fsp.readFile(p, 'utf8')) as unknown;
    if (!Array.isArray(raw)) return [];
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return (raw as PendingUploadCheckpoint[]).filter((c) => c && typeof c.id === 'string' && c.updatedAt > cutoff && Array.isArray(c.items) && c.items.length > 0);
  } catch {
    return [];
  }
}

async function writeCheckpointsFile(list: PendingUploadCheckpoint[]): Promise<void> {
  const p = checkpointsFilePath();
  if (!p) return;
  try {
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

async function upsertUploadCheckpoint(cp: PendingUploadCheckpoint): Promise<void> {
  const list = await readCheckpointsFile();
  const idx = list.findIndex((c) => c.id === cp.id);
  if (idx >= 0) list[idx] = cp;
  else list.unshift(cp);
  await writeCheckpointsFile(list.slice(0, 10));
}

export async function listPendingUploadCheckpoints(): Promise<PendingUploadCheckpoint[]> {
  return readCheckpointsFile();
}

export async function discardPendingUploadCheckpoint(checkpointId: string): Promise<boolean> {
  const list = await readCheckpointsFile();
  const next = list.filter((c) => c.id !== checkpointId);
  await writeCheckpointsFile(next);
  return true;
}

function sessionKey(parentFolderId: string, localPath: string, totalSize: number, mtimeMs: number): string {
  return `${parentFolderId}::${path.resolve(localPath)}::${totalSize}::${Math.floor(mtimeMs)}`;
}

async function loadUploadSessions(): Promise<void> {
  if (sessionsLoaded) return;
  const p = getSessionsFilePath();
  if (!p) {
    sessionsLoaded = true;
    return;
  }
  try {
    const raw = JSON.parse(await fsp.readFile(p, 'utf8')) as Record<string, SavedUploadSession>;
    const now = Date.now();
    sessionsMap = {};
    for (const [k, v] of Object.entries(raw)) {
      if (v && typeof v.uploadUrl === 'string' && now - (v.updatedAt || 0) < SESSION_TTL_MS) {
        sessionsMap[k] = v;
      }
    }
  } catch {
    sessionsMap = {};
  }
  sessionsLoaded = true;
}

async function saveUploadSessions(): Promise<void> {
  const p = getSessionsFilePath();
  if (!p) return;
  try {
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, JSON.stringify(sessionsMap, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

async function rememberUploadSession(key: string, entry: SavedUploadSession): Promise<void> {
  await loadUploadSessions();
  sessionsMap[key] = entry;
  await saveUploadSessions();
}

async function forgetUploadSession(key: string): Promise<void> {
  await loadUploadSessions();
  if (key in sessionsMap) {
    delete sessionsMap[key];
    await saveUploadSessions();
  }
}

export function pauseDriveUpload(jobId?: string): boolean {
  if (jobId) pausedJobIds.add(jobId);
  else pauseAllAt = Date.now();
  return uploadJob.cancel(jobId);
}

function consumePausedFlag(jobId: string | undefined, jobStartedAt: number): boolean {
  if (pauseAllAt >= jobStartedAt && Date.now() - pauseAllAt < 5_000) {
    return true;
  }
  if (jobId && pausedJobIds.has(jobId)) {
    pausedJobIds.delete(jobId);
    return true;
  }
  return false;
}

function pickChunkSize(totalSize: number): number {
  return totalSize >= LARGE_FILE_THRESHOLD ? CHUNK_SIZE_LARGE : CHUNK_SIZE_DEFAULT;
}

function guessMimeType(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  const map: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.txt': 'text/plain; charset=utf-8',
    '.pdf': 'application/pdf',
    '.zip': 'application/zip',
    '.7z': 'application/x-7z-compressed',
  };
  return map[ext] || 'application/octet-stream';
}

async function queryResumableOffset(
  uploadUrl: string,
  totalSize: number,
  signal: AbortSignal
): Promise<{ offset: number; completed?: { id?: string; md5Checksum?: string } }> {
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Range': `bytes */${totalSize}` },
    signal,
  });
  if (res.status === 200 || res.status === 201) {
    const data = (await res.json().catch(() => ({}))) as { id?: string; md5Checksum?: string };
    return { offset: totalSize, completed: data };
  }
  if (res.status === 308) {
    const range = res.headers.get('range');
    if (range) {
      const m = range.match(/bytes=0-(\d+)/);
      if (m) return { offset: Number(m[1]) + 1 };
    }
    return { offset: 0 };
  }
  throw new Error(`Không thể khôi phục phiên upload (HTTP ${res.status})`);
}

async function uploadSingleFileResumable(
  auth: Auth.OAuth2Client,
  localPath: string,
  remoteName: string,
  parentFolderId: string,
  existingRemote: RemoteFileMeta | null,
  signal: AbortSignal,
  onDeltaBytes: (delta: number) => void,
  conflictAction?: DriveConflictAction
): Promise<{ id: string; deduped: boolean; md5: string | null }> {
  const stat = await fsp.stat(localPath);
  const totalSize = stat.size;
  const mimeType = guessMimeType(remoteName);
  const chunkSize = pickChunkSize(totalSize);

  // Cloud Smart Deduplication: avoid creating duplicate files on Google Drive when re-running a job
  const isReportOrThumb =
    remoteName.startsWith('_00_BACKUP_REPORT') ||
    remoteName.startsWith('_01_FIRST_SHOT_') ||
    remoteName.startsWith('_02_LAST_SHOT_');
  const shouldReplaceInPlace = Boolean(existingRemote && (isReportOrThumb || conflictAction === 'replace'));

  // Khi người dùng chọn "Ghi đè (Replace)" -> luôn cập nhật thẳng lên fileId cũ (PATCH files.update), KHÔNG bỏ qua theo MD5
  if (existingRemote && !shouldReplaceInPlace && existingRemote.sizeBytes === totalSize && existingRemote.md5) {
    const localMd5 = await hashFileMd5(localPath, signal);
    if (localMd5 === existingRemote.md5) {
      onDeltaBytes(totalSize);
      return { id: existingRemote.id, deduped: true, md5: existingRemote.md5 };
    }
  }

  const createSessionUrl = async (): Promise<string> => {
    let attempt = 0;
    while (true) {
      if (signal.aborted) throw cancelledError();
      try {
        const tokenRes = await auth.getAccessToken();
        const accessToken = tokenRes.token;
        if (!accessToken) throw new Error('Không lấy được Google Access Token.');

        const endpoint = shouldReplaceInPlace
          ? `https://www.googleapis.com/upload/drive/v3/files/${existingRemote!.id}?uploadType=resumable&supportsAllDrives=true&fields=id,md5Checksum`
          : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,md5Checksum';
        const method = shouldReplaceInPlace ? 'PATCH' : 'POST';
        const metadataBody =
          method === 'PATCH'
            ? JSON.stringify({ name: remoteName })
            : JSON.stringify({ name: remoteName, parents: [parentFolderId] });

        const initRes = await fetch(endpoint, {
          method,
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Type': mimeType,
            'X-Upload-Content-Length': String(totalSize),
          },
          body: metadataBody,
          signal,
        });

        if (!initRes.ok) {
          const errText = await initRes.text().catch(() => '');
          if (isRetryableDriveStatus(initRes.status, errText) && attempt < MAX_INIT_RETRIES) {
            attempt += 1;
            await sleep(backoffMs(attempt, 1200), signal);
            continue;
          }
          throw new Error(`Không tạo được phiên Resumable Upload (HTTP ${initRes.status}): ${errText.slice(0, 200)}`);
        }

        const loc = initRes.headers.get('location');
        if (!loc) throw new Error('Google Drive không trả về Resumable Upload URL.');
        return loc;
      } catch (err) {
        if (signal.aborted || (err instanceof Error && err.message === CANCELLED)) {
          throw cancelledError();
        }
        // Retry transient network errors when initializing session
        const isHttpErr = err instanceof Error && err.message.startsWith('Không tạo được phiên');
        if (!isHttpErr && attempt < MAX_INIT_RETRIES) {
          attempt += 1;
          await sleep(backoffMs(attempt, 1500), signal);
          continue;
        }
        throw err;
      }
    }
  };

  // MD5 tính dần theo từng chunk đọc lên (không phải đọc file 2 lần). Nếu bị nhảy offset thì tính lại cả file.
  const md5 = crypto.createHash('md5');
  let hashedUpTo = 0;
  let hashGap = false;
  const feedHash = (slice: Buffer, at: number) => {
    if (hashGap) return;
    if (at > hashedUpTo) {
      hashGap = true;
      return;
    }
    const end = at + slice.length;
    if (end > hashedUpTo) {
      md5.update(slice.subarray(hashedUpTo - at));
      hashedUpTo = end;
    }
  };
  const verifyRemote = async (data: { id?: string; md5Checksum?: string }) => {
    if (!data.id) throw new Error(`Google Drive không trả về ID cho file ${remoteName}`);
    if (data.md5Checksum) {
      const localMd5 =
        !hashGap && hashedUpTo === totalSize ? md5.digest('hex') : await hashFileMd5(localPath, signal);
      if (localMd5 !== data.md5Checksum) {
        throw new Error(`Lỗi toàn vẹn khi upload (MD5 trên Drive không khớp): ${remoteName}`);
      }
    }
    return { id: data.id, deduped: false, md5: data.md5Checksum ?? null };
  };

  // v1.7: Thử khôi phục phiên upload cũ đã lưu xuống ổ cứng (Pause/Resume & mất mạng lâu)
  const sKey = sessionKey(parentFolderId, localPath, totalSize, stat.mtimeMs);
  await loadUploadSessions();
  let uploadUrl = '';
  let resumedOffset = 0;
  const saved = !isReportOrThumb ? sessionsMap[sKey] : undefined;
  if (saved?.uploadUrl) {
    try {
      const q = await queryResumableOffset(saved.uploadUrl, totalSize, signal);
      if (q.offset >= totalSize && totalSize > 0) {
        await forgetUploadSession(sKey);
        onDeltaBytes(totalSize);
        return {
          id: q.completed?.id || existingRemote?.id || '',
          deduped: true,
          md5: q.completed?.md5Checksum ?? existingRemote?.md5 ?? null,
        };
      }
      uploadUrl = saved.uploadUrl;
      resumedOffset = q.offset;
      if (resumedOffset > 0) {
        onDeltaBytes(resumedOffset);
      }
    } catch {
      await forgetUploadSession(sKey);
    }
  }
  if (!uploadUrl) {
    uploadUrl = await createSessionUrl();
    if (!isReportOrThumb && totalSize > 0) {
      await rememberUploadSession(sKey, {
        uploadUrl,
        totalSize,
        mtimeMs: Math.floor(stat.mtimeMs),
        remoteName,
        parentFolderId,
        updatedAt: Date.now(),
      });
    }
  }
  let sessionRestarts = 0;

  // Empty 0-byte file edge case
  if (totalSize === 0) {
    const putZero = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Length': '0', 'Content-Type': mimeType },
      signal,
    });
    if (!putZero.ok) throw new Error(`Lỗi upload file rỗng ${remoteName} (HTTP ${putZero.status})`);
    const data = (await putZero.json()) as { id?: string; md5Checksum?: string };
    return verifyRemote(data);
  }

  // 2. Stream file in 32MB/64MB chunks with auto-retry & resume
  const handle = await fsp.open(localPath, 'r');
  try {
    let offset = resumedOffset;
    if (resumedOffset > 0) hashGap = true;
    const chunkBuf = Buffer.allocUnsafe(Math.min(chunkSize, totalSize));

    while (offset < totalSize) {
      if (signal.aborted) throw cancelledError();

      const length = Math.min(chunkSize, totalSize - offset);
      const { bytesRead } = await handle.read(chunkBuf, 0, length, offset);
      if (bytesRead <= 0) break;

      const slice = chunkBuf.subarray(0, bytesRead);
      feedHash(slice, offset);
      const endByte = offset + bytesRead - 1;

      let attempt = 0;
      let chunkDone = false;

      while (!chunkDone) {
        if (signal.aborted) throw cancelledError();
        try {
          const putRes = await fetch(uploadUrl, {
            method: 'PUT',
            headers: {
              'Content-Length': String(bytesRead),
              'Content-Type': mimeType,
              'Content-Range': `bytes ${offset}-${endByte}/${totalSize}`,
            },
            body: slice,
            signal,
          });

          if (putRes.status === 200 || putRes.status === 201) {
            onDeltaBytes(bytesRead);
            const data = (await putRes.json()) as { id?: string; md5Checksum?: string };
            await forgetUploadSession(sKey);
            return verifyRemote(data);
          }

          if (putRes.status === 308) {
            const range = putRes.headers.get('range');
            let nextOffset = offset + bytesRead;
            if (range) {
              const m = range.match(/bytes=0-(\d+)/);
              if (m) nextOffset = Number(m[1]) + 1;
            }
            const advanced = Math.max(0, nextOffset - offset);
            offset = nextOffset;
            onDeltaBytes(advanced);
            chunkDone = true;
            break;
          }

          // Resumable session URI expired (404 / 410 Gone) after prolonged outage -> recreate session cleanly
          if ((putRes.status === 404 || putRes.status === 410) && sessionRestarts < 2) {
            sessionRestarts += 1;
            uploadUrl = await createSessionUrl();
            if (!isReportOrThumb && totalSize > 0) {
              await rememberUploadSession(sKey, {
                uploadUrl,
                totalSize,
                mtimeMs: Math.floor(stat.mtimeMs),
                remoteName,
                parentFolderId,
                updatedAt: Date.now(),
              });
            }
            if (offset > 0) {
              onDeltaBytes(-offset);
              offset = 0;
            }
            chunkDone = true;
            break;
          }

          const errTxt = await putRes.text().catch(() => '');
          if (isRetryableDriveStatus(putRes.status, errTxt) && attempt < MAX_CHUNK_RETRIES) {
            attempt += 1;
            await sleep(backoffMs(attempt, 1500), signal);
            const q = await queryResumableOffset(uploadUrl, totalSize, signal);
            if (q.completed) {
              onDeltaBytes(Math.max(0, totalSize - offset));
              await forgetUploadSession(sKey);
              return verifyRemote(q.completed);
            }
            if (q.offset > offset) {
              onDeltaBytes(q.offset - offset);
              offset = q.offset;
              chunkDone = true;
              break;
            }
            continue;
          }

          throw new Error(`Upload lỗi HTTP ${putRes.status}: ${errTxt.slice(0, 180)}`);
        } catch (err) {
          if (signal.aborted || (err instanceof Error && err.message === CANCELLED)) {
            throw cancelledError();
          }
          if (attempt < MAX_CHUNK_RETRIES) {
            attempt += 1;
            await sleep(backoffMs(attempt, 2000), signal);
            try {
              const q = await queryResumableOffset(uploadUrl, totalSize, signal);
              if (q.completed) {
                onDeltaBytes(Math.max(0, totalSize - offset));
                await forgetUploadSession(sKey);
                return verifyRemote(q.completed);
              }
              if (q.offset > offset) {
                onDeltaBytes(q.offset - offset);
                offset = q.offset;
                chunkDone = true;
                break;
              }
            } catch {
              // Retry same chunk
            }
          } else {
            throw err;
          }
        }
      }
    }
    throw new Error(`Upload kết thúc nhưng Google Drive chưa xác nhận file: ${remoteName}`);
  } finally {
    await handle.close().catch(() => {});
  }
}

export function cancelDriveUpload(jobId?: string): boolean {
  return uploadJob.cancel(jobId);
}

export async function uploadProjectToDrive(
  req: DriveUploadRequest,
  onProgress: (ev: DriveUploadProgressEvent) => void
): Promise<DriveUploadSummary> {
  const jobStartedAt = Date.now();
  const batchJobId = req.jobId || `up_${jobStartedAt}_${Math.random().toString(36).slice(2, 7)}`;
  const jobController = uploadJob.begin(req.jobId);
  const { signal } = jobController;

  try {
    const auth = await getAuthorizedOAuthClient(req.accountId || 'primary');
    if (!auth) {
      throw new Error('Chưa đăng nhập Google Drive. Hãy kết nối tài khoản Google trước.');
    }

    if (req.parentFolderId === 'sharedWithMe' || req.parentFolderId === 'starred') {
      throw new Error('Hãy mở vào một thư mục cụ thể có quyền chỉnh sửa trước khi tải file lên Google Drive.');
    }

    if (req.parentFolderId && req.parentFolderId !== 'root') {
      const driveClient = google.drive({ version: 'v3', auth });
      try {
        const meta = await driveClient.files.get({
          fileId: req.parentFolderId,
          fields: 'id,name,capabilities(canAddChildren)',
          supportsAllDrives: true,
        });
        if (meta.data.capabilities && meta.data.capabilities.canAddChildren === false) {
          throw new Error(
            `Thư mục "${meta.data.name || 'được chọn'}" chỉ có quyền Xem — không thể tải file lên thư mục này.`
          );
        }
      } catch (permCheckErr) {
        if (permCheckErr instanceof Error && permCheckErr.message.includes('chỉ có quyền Xem')) {
          throw permCheckErr;
        }
      }
    }

    onProgress({
      status: 'preparing',
      currentFile: 'Đang chuẩn bị thư mục trên Google Drive...',
      filesUploaded: 0,
      totalFiles: req.items.length,
      bytesUploaded: 0,
      totalBytes: 0,
      percent: 0,
      speedMBs: 0,
    });

    const folderCache = new Map<string, string>();
    const folderPromiseCache = new Map<string, Promise<string>>();
    const ensureSubfolderSafe = (parentId: string, seg: string): Promise<string> => {
      const key = `${parentId}/${seg}`;
      const existing = folderPromiseCache.get(key);
      if (existing) return existing;
      const p = ensureRemoteSubfolder(auth, parentId, seg, folderCache).catch((err) => {
        folderPromiseCache.delete(key);
        throw err;
      });
      folderPromiseCache.set(key, p);
      return p;
    };

    let targetFolderId = req.parentFolderId;
    if (req.createProjectSubfolder) {
      const rootAction = resolveConflictAction(req.conflictResolution, 'root-folder');
      if (rootAction === 'skip') {
        uploadJob.release(req.jobId, jobController);
        return {
          success: true,
          targetFolderId: req.parentFolderId,
          webViewLink: driveFolderWebLink(req.parentFolderId),
          filesUploaded: 0,
          totalFiles: req.items.length,
          totalBytes: 0,
          dedupedFiles: req.items.length,
        };
      }
      if (rootAction === 'keep-both') {
        const rootChildren = await listRemoteChildrenInFolder(auth, req.parentFolderId);
        const uniqueName = pickUniqueDriveName(req.createProjectSubfolder, true, rootChildren.allLowerNames);
        targetFolderId = await createRemoteSubfolderNew(auth, req.parentFolderId, uniqueName);
      } else {
        targetFolderId = await ensureSubfolderSafe(req.parentFolderId, req.createProjectSubfolder);
      }
    }

    // Xử lý trùng tên cho thư mục con cấp 1 (Keep Both -> tạo "TenThuMuc (1)", Skip -> bỏ qua cả nhánh thư mục đó)
    const topSubdirResolvedId = new Map<string, string | 'SKIP'>();
    const topSubdirPromise = new Map<string, Promise<string | 'SKIP'>>();
    const existingNamesByFolder = new Map<string, Promise<Set<string>>>();
    const getExistingLowerNames = (folderId: string): Promise<Set<string>> => {
      const hit = existingNamesByFolder.get(folderId);
      if (hit) return hit;
      const p = listRemoteChildrenInFolder(auth, folderId)
        .then((ch) => ch.allLowerNames)
        .catch(() => new Set<string>());
      existingNamesByFolder.set(folderId, p);
      return p;
    };
    const resolveTopSubdir = (seg: string): Promise<string | 'SKIP'> => {
      const key = seg.toLowerCase();
      const cached = topSubdirResolvedId.get(key);
      if (cached) return Promise.resolve(cached);
      const inflight = topSubdirPromise.get(key);
      if (inflight) return inflight;
      const p = (async (): Promise<string | 'SKIP'> => {
        const action = resolveConflictAction(req.conflictResolution, `folder::${key}`);
        if (action === 'skip') {
          topSubdirResolvedId.set(key, 'SKIP');
          return 'SKIP';
        }
        if (action === 'keep-both') {
          const names = await getExistingLowerNames(targetFolderId);
          const uniqueName = pickUniqueDriveName(seg, true, names);
          const newId = await createRemoteSubfolderNew(auth, targetFolderId, uniqueName);
          topSubdirResolvedId.set(key, newId);
          return newId;
        }
        const mergedId = await ensureSubfolderSafe(targetFolderId, seg);
        topSubdirResolvedId.set(key, mergedId);
        return mergedId;
      })();
      topSubdirPromise.set(key, p);
      return p;
    };

    // Calculate total upload size
    let totalBytes = 0;
    const validItems: DriveUploadItem[] = [];
    const validSizes: number[] = [];
    const missingItems: string[] = [];
    for (const item of req.items) {
      const st = fs.existsSync(item.localPath) ? await fsp.stat(item.localPath) : null;
      if (st && st.isFile()) {
        totalBytes += st.size;
        validItems.push(item);
        validSizes.push(st.size);
      } else {
        missingItems.push(item.remoteName || path.basename(item.localPath));
      }
    }
    // Thiếu file nguồn => dừng hẳn, không báo "Hoàn tất 100%" (trước đây lặng lẽ bỏ qua)
    if (missingItems.length > 0) {
      const preview = missingItems.slice(0, 5).join(', ');
      throw new Error(
        `Không tìm thấy ${missingItems.length} file nguồn để upload: ${preview}${missingItems.length > 5 ? '...' : ''}`
      );
    }

    // Cache danh sách file trên từng thư mục Drive đích (1 request/thư mục thay vì 1 request/file)
    const remoteFilesCache = new Map<string, Promise<Map<string, RemoteFileMeta>>>();
    const getRemoteFilesInFolder = (folderId: string): Promise<Map<string, RemoteFileMeta>> => {
      const existing = remoteFilesCache.get(folderId);
      if (existing) return existing;
      const p = listRemoteFilesInFolder(auth, folderId).catch((err) => {
        remoteFilesCache.delete(folderId);
        throw err;
      });
      remoteFilesCache.set(folderId, p);
      return p;
    };

    const destBaseLabel = [req.folderName || 'Google Drive', req.createProjectSubfolder].filter(Boolean).join('/');
    registerDriveQueueBatch(
      validItems.map((item, idx) => {
        const qId = `${batchJobId}::${idx}`;
        const origSize = validSizes[idx] || 0;
        const destDisplay = [destBaseLabel, item.relativeSubdir, item.remoteName].filter(Boolean).join('/');
        return {
          id: qId,
          jobId: batchJobId,
          direction: 'upload' as const,
          name: item.remoteName,
          sourcePath: item.localPath,
          destPath: destDisplay,
          totalBytes: origSize,
          retryFn: async () => {
            const retryAuth = await getAuthorizedOAuthClient(req.accountId || 'primary');
            if (!retryAuth) throw new Error('Chưa đăng nhập Google Drive.');
            let destParentId = targetFolderId;
            if (item.relativeSubdir) {
              for (const seg of item.relativeSubdir.split(/[\\/]+/).filter(Boolean)) {
                destParentId = await ensureRemoteSubfolder(retryAuth, destParentId, seg, folderCache);
              }
            }
            const itemAc = markDriveQueueItemRunning(qId);
            let uploadPath = item.localPath;
            let uploadRemoteName = item.remoteName;
            let tempCompressedPath = '';
            try {
              if (req.compressConfig?.enabled && classifyUploadCompressionKind(item.localPath, item.remoteName, req.compressConfig) !== 'none') {
                markDriveQueueItemCompressing(qId);
                const comp = await compressFileForDriveUpload({
                  jobId: batchJobId,
                  itemIndex: idx,
                  localPath: item.localPath,
                  remoteName: item.remoteName,
                  origBytes: origSize,
                  cfg: req.compressConfig,
                  signal: itemAc.signal,
                });
                if (comp) {
                  tempCompressedPath = comp.tempPath;
                  uploadPath = comp.tempPath;
                  uploadRemoteName = comp.remoteName;
                  const newDest = [destBaseLabel, item.relativeSubdir, comp.remoteName].filter(Boolean).join('/');
                  updateDriveQueueItemCompressed(qId, {
                    name: comp.remoteName,
                    destPath: newDest,
                    originalBytes: comp.originalBytes,
                    compressedBytes: comp.compressedBytes,
                  });
                }
              }
              await uploadSingleFileResumable(
                retryAuth,
                uploadPath,
                uploadRemoteName,
                destParentId,
                null,
                itemAc.signal,
                (delta) => addDriveQueueItemBytes(qId, delta)
              );
              markDriveQueueItemFinished(qId, 'completed');
            } finally {
              if (tempCompressedPath) {
                await fsp.unlink(tempCompressedPath).catch(() => {});
              }
            }
          },
        };
      })
    );

    let dedupedFiles = 0;
    let bytesUploaded = 0;
    let filesUploaded = 0;
    let cancelledSingleFiles = 0;
    const failedFileErrors: string[] = [];
    const startedAt = Date.now();
    const shouldEmit = createThrottle(150);
    const activeFiles = new Set<string>();

    const formatCurrentFile = (fallback: string): string => {
      if (activeFiles.size === 0) return fallback;
      const first = activeFiles.values().next().value as string;
      return activeFiles.size > 1 ? `${first} (+${activeFiles.size - 1} file khác)` : first;
    };

    const emitProgress = (fallbackName: string, force = false) => {
      const now = Date.now();
      if (!force && !shouldEmit(now)) return;
      onProgress({
        status: 'uploading',
        currentFile: formatCurrentFile(fallbackName),
        filesUploaded,
        totalFiles: validItems.length,
        bytesUploaded,
        totalBytes,
        percent: calcPercent(bytesUploaded, totalBytes),
        speedMBs: calcSpeedMBs(bytesUploaded, startedAt, now),
      });
    };

    const poolAbort = new AbortController();
    const onExternalAbort = () => poolAbort.abort();
    if (signal.aborted) poolAbort.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });

    let nextIndex = 0;
    let activeWorkers = 0;
    const avgFileBytes = validItems.length > 0 ? totalBytes / validItems.length : 0;
    const workerPoolCap = Math.min(10, validItems.length);

    const effectiveMaxConcurrency = () => {
      const userMax = getDriveQueueMaxConcurrency();
      if (avgFileBytes >= SMALL_UPLOAD_THRESHOLD) {
        return Math.min(userMax, Math.max(CONCURRENT_LARGE_UPLOADS, userMax));
      }
      return userMax;
    };

    const runWorker = async () => {
      while (true) {
        if (poolAbort.signal.aborted) return;
        await waitIfDriveQueuePaused(poolAbort.signal);
        while (!poolAbort.signal.aborted && activeWorkers >= effectiveMaxConcurrency()) {
          await sleep(120, poolAbort.signal).catch(() => {});
        }
        if (poolAbort.signal.aborted) return;
        await waitIfDriveQueuePaused(poolAbort.signal);

        const idx = nextIndex++;
        if (idx >= validItems.length) return;
        const item = validItems[idx];
        const qId = `${batchJobId}::${idx}`;

        if (isDriveQueueItemCancelled(qId)) {
          cancelledSingleFiles += 1;
          continue;
        }

        activeWorkers += 1;
        const itemAc = markDriveQueueItemRunning(qId, poolAbort.signal);
        let itemBytesAdded = 0;
        let tempCompressedPath = '';
        let activeDisplayName = item.remoteName;

        try {
          let destParentId = targetFolderId;
          if (item.relativeSubdir) {
            const parts = item.relativeSubdir.split(/[\\/]+/).filter(Boolean);
            for (let pIdx = 0; pIdx < parts.length; pIdx++) {
              const seg = parts[pIdx];
              if (itemAc.signal.aborted) throw cancelledError();
              if (pIdx === 0) {
                const topRes = await resolveTopSubdir(seg);
                if (topRes === 'SKIP') {
                  dedupedFiles += 1;
                  filesUploaded += 1;
                  markDriveQueueItemFinished(qId, 'completed');
                  emitProgress(item.remoteName, true);
                  return;
                }
                destParentId = topRes;
              } else {
                destParentId = await ensureSubfolderSafe(destParentId, seg);
              }
            }
          }

          let uploadLocalPath = item.localPath;
          let uploadRemoteName = item.remoteName;
          const origItemSize = validSizes[idx] || 0;

          // v2.5.10: Nén THẬT sang file tạm trong os.tmpdir()/tahy-upload-compress trước khi đẩy lên Drive (0 đụng file gốc!)
          if (
            req.compressConfig?.enabled &&
            classifyUploadCompressionKind(item.localPath, item.remoteName, req.compressConfig) !== 'none'
          ) {
            markDriveQueueItemCompressing(qId);
            activeFiles.add(`Đang nén ${item.remoteName}`);
            emitProgress(`Đang nén ${item.remoteName}...`, true);
            try {
              const comp = await compressFileForDriveUpload({
                jobId: batchJobId,
                itemIndex: idx,
                localPath: item.localPath,
                remoteName: item.remoteName,
                origBytes: origItemSize,
                cfg: req.compressConfig,
                signal: itemAc.signal,
              });
              if (comp) {
                tempCompressedPath = comp.tempPath;
                uploadLocalPath = comp.tempPath;
                uploadRemoteName = comp.remoteName;
                activeDisplayName = comp.remoteName;
                // Cập nhật lại tổng dung lượng thực tế cần upload sau khi nén
                const savedDiff = origItemSize - comp.compressedBytes;
                if (savedDiff > 0) {
                  totalBytes = Math.max(bytesUploaded, totalBytes - savedDiff);
                }
                const newDest = [destBaseLabel, item.relativeSubdir, comp.remoteName].filter(Boolean).join('/');
                updateDriveQueueItemCompressed(qId, {
                  name: comp.remoteName,
                  destPath: newDest,
                  originalBytes: comp.originalBytes,
                  compressedBytes: comp.compressedBytes,
                });
              }
            } finally {
              activeFiles.delete(`Đang nén ${item.remoteName}`);
            }
          }

          const remoteMap = await getRemoteFilesInFolder(destParentId);
          // Đối chiếu trùng tên không phân biệt hoa thường
          let existingRemote: RemoteFileMeta | null = remoteMap.get(uploadRemoteName) ?? null;
          if (!existingRemote) {
            const lowerTarget = uploadRemoteName.toLowerCase();
            for (const [rName, rMeta] of remoteMap.entries()) {
              if (rName.toLowerCase() === lowerTarget) {
                existingRemote = rMeta;
                break;
              }
            }
          }

          const fileConflictAction = existingRemote
            ? resolveConflictAction(req.conflictResolution, `file::${idx}`)
            : undefined;

          if (existingRemote && fileConflictAction === 'skip') {
            dedupedFiles += 1;
            filesUploaded += 1;
            markDriveQueueItemFinished(qId, 'completed');
            emitProgress(activeDisplayName, true);
            continue;
          }

          if (existingRemote && fileConflictAction === 'keep-both') {
            const names = await getExistingLowerNames(destParentId);
            uploadRemoteName = pickUniqueDriveName(uploadRemoteName, false, names);
            activeDisplayName = uploadRemoteName;
            existingRemote = null;
          }

          activeFiles.add(activeDisplayName);
          emitProgress(activeDisplayName, true);

          const uploaded = await uploadSingleFileResumable(
            auth,
            uploadLocalPath,
            uploadRemoteName,
            destParentId,
            existingRemote,
            itemAc.signal,
            (delta) => {
              itemBytesAdded += delta;
              bytesUploaded += delta;
              addDriveQueueItemBytes(qId, delta);
              emitProgress(activeDisplayName, false);
            },
            fileConflictAction
          );

          if (uploaded.deduped) dedupedFiles += 1;
          else if (!existingRemote) {
            remoteMap.set(uploadRemoteName, { id: uploaded.id, sizeBytes: -1, md5: uploaded.md5 });
          }
          filesUploaded += 1;
          markDriveQueueItemFinished(qId, 'completed');
          emitProgress(activeDisplayName, true);
        } catch (itemErr) {
          if (poolAbort.signal.aborted) {
            markDriveQueueItemFinished(qId, 'cancelled', 'Đã hủy');
            throw cancelledError();
          }
          bytesUploaded = Math.max(0, bytesUploaded - itemBytesAdded);
          if (itemAc.signal.aborted || isDriveQueueItemCancelled(qId)) {
            cancelledSingleFiles += 1;
            markDriveQueueItemFinished(qId, 'cancelled', 'Đã hủy');
          } else {
            const errMsg = errorMessage(itemErr);
            failedFileErrors.push(`${activeDisplayName}: ${errMsg}`);
            markDriveQueueItemFinished(qId, 'error', errMsg);
          }
        } finally {
          if (tempCompressedPath) {
            await fsp.unlink(tempCompressedPath).catch(() => {});
          }
          activeFiles.delete(activeDisplayName);
          activeWorkers = Math.max(0, activeWorkers - 1);
        }
      }
    };

    const cpId = req.checkpointId || `cp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const persistCp = (doneFiles: number, doneBytes: number) =>
      upsertUploadCheckpoint({
        id: cpId,
        accountId: req.accountId || 'primary',
        parentFolderId: req.parentFolderId,
        folderName: req.folderName,
        createProjectSubfolder: req.createProjectSubfolder,
        items: validItems,
        compressConfig: req.compressConfig,
        totalBytes,
        uploadedBytes: doneBytes,
        completedCount: doneFiles,
        totalCount: validItems.length,
        updatedAt: Date.now(),
      });
    await persistCp(0, 0);

    try {
      await Promise.all(Array.from({ length: workerPoolCap }, () => runWorker()));
      if (signal.aborted) throw cancelledError();
    } catch (workerErr) {
      await persistCp(filesUploaded, bytesUploaded).catch(() => {});
      throw workerErr;
    } finally {
      signal.removeEventListener('abort', onExternalAbort);
      if (failedFileErrors.length === 0) {
        await cleanupUploadCompressJobDir(batchJobId).catch(() => {});
      }
    }

    if (failedFileErrors.length > 0) {
      await persistCp(filesUploaded, bytesUploaded).catch(() => {});
      const errSummary = `Đã tải lên ${filesUploaded}/${validItems.length} file (${failedFileErrors.length} file lỗi: ${failedFileErrors[0]})`;
      onProgress({
        status: 'error',
        currentFile: errSummary,
        filesUploaded,
        totalFiles: validItems.length,
        bytesUploaded,
        totalBytes,
        percent: calcPercent(bytesUploaded, totalBytes),
        speedMBs: calcSpeedMBs(bytesUploaded, startedAt),
        error: errSummary,
      });
      uploadJob.release(req.jobId, jobController);
      return {
        success: false,
        targetFolderId,
        webViewLink: driveFolderWebLink(targetFolderId),
        filesUploaded,
        totalFiles: validItems.length,
        totalBytes: bytesUploaded,
        dedupedFiles,
        error: errSummary,
      };
    }

    await discardPendingUploadCheckpoint(cpId).catch(() => {});

    // Optional cleanup of temporary zip/7z staging archives & empty staging folder after 100% upload success
    if (req.cleanupArchivePaths && cancelledSingleFiles === 0) {
      for (const ap of req.cleanupArchivePaths) {
        await fsp.unlink(ap).catch(() => {});
        await fsp.rmdir(path.dirname(ap)).catch(() => {});
      }
    }

    onProgress({
      status: 'completed',
      currentFile: `Upload Google Drive hoàn tất 100% (đã so MD5)${dedupedFiles > 0 ? `, ${dedupedFiles} file đã có sẵn trên Drive` : ''}`,
      filesUploaded,
      totalFiles: validItems.length,
      bytesUploaded: totalBytes,
      totalBytes,
      percent: 100,
      speedMBs: calcSpeedMBs(totalBytes, startedAt),
    });

    uploadJob.release(req.jobId, jobController);
    return {
      success: true,
      targetFolderId,
      webViewLink: driveFolderWebLink(targetFolderId),
      filesUploaded,
      totalFiles: validItems.length,
      totalBytes,
      dedupedFiles,
    };
  } catch (err) {
    const message = errorMessage(err);
    const isPaused = consumePausedFlag(req.jobId, jobStartedAt);
    if (isPaused) {
      finishRemainingJobItems(batchJobId, 'cancelled', 'Đã tạm dừng');
      const pauseMsg = 'Đã tạm dừng — phiên upload đã lưu. Bấm Tiếp tục / Up lại để chạy tiếp đúng đoạn dở.';
      onProgress({
        status: 'paused',
        currentFile: pauseMsg,
        filesUploaded: 0,
        totalFiles: req.items.length,
        bytesUploaded: 0,
        totalBytes: 0,
        percent: 0,
        speedMBs: 0,
      });
      uploadJob.release(req.jobId, jobController);
      return {
        success: false,
        targetFolderId: req.parentFolderId,
        filesUploaded: 0,
        totalFiles: req.items.length,
        totalBytes: 0,
        error: pauseMsg,
      };
    }
    const isCancelled = isCancelledMessage(message);
    finishRemainingJobItems(batchJobId, isCancelled ? 'cancelled' : 'error', isCancelled ? 'Đã hủy' : message);
    onProgress({
      status: isCancelled ? 'cancelled' : 'error',
      currentFile: isCancelled ? 'Đã hủy Upload Drive' : message,
      filesUploaded: 0,
      totalFiles: req.items.length,
      bytesUploaded: 0,
      totalBytes: 0,
      percent: 0,
      speedMBs: 0,
      error: message,
    });
    uploadJob.release(req.jobId, jobController);
    return {
      success: false,
      targetFolderId: req.parentFolderId,
      filesUploaded: 0,
      totalFiles: req.items.length,
      totalBytes: 0,
      error: message,
    };
  }
}
