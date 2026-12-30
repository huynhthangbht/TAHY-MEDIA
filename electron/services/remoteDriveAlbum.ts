import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type http from 'node:http';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { google } from 'googleapis';
import { errorMessage } from '../lib/errors';
import { IMAGE_EXT_SET, RAW_EXT_SET } from '../shared/mediaExtensions';
import type { DriveAccountId } from '../shared/types';
import { getAuthorizedOAuthClient } from './googleDrive/auth';
import { ensureRemoteSubfolder } from './googleDrive/folders';
import { withDriveRetry } from './googleDrive/retry';

export interface DriveAlbumPhoto {
  id: string;
  name: string;
  mimeType: string;
  thumbnailLink: string;
  mtimeMs: number;
  sizeBytes: number;
  width?: number;
  height?: number;
  rotation?: number;
}

interface CacheEntry {
  fetchedAt: number;
  items: DriveAlbumPhoto[];
  byId: Map<string, DriveAlbumPhoto>;
}

const albumCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 5 * 60_000;
let thumbCacheDir = '';

export function initRemoteDriveAlbumCache(userDataDir: string) {
  thumbCacheDir = path.join(userDataDir, 'mobile-previews', 'drive-thumbs');
}

function isPhotoFileName(name: string): boolean {
  const ext = path.extname(name).toLowerCase();
  return IMAGE_EXT_SET.has(ext) || RAW_EXT_SET.has(ext);
}

export function invalidateDriveAlbumCache(accountId: DriveAccountId, folderId: string) {
  albumCache.delete(`${accountId}:${folderId}`);
}

/**
 * Liệt kê đệ quy (tối đa 3 cấp) toàn bộ ảnh bên trong đúng 1 cây thư mục Google Drive.
 * - Query chỉ lọc `'folderId' in parents and trashed = false` (không lọc mimeType để không sót RAW application/octet-stream).
 * - Khóa sandbox tuyệt đối trong cây thư mục `folderId`.
 * - Tự ẩn `.jpg`/`.jpeg` trùng tên trong cùng thư mục con nếu đã có bản RAW.
 */
export async function listDriveAlbumPhotos(
  accountId: DriveAccountId,
  folderId: string,
  forceRefresh = false
): Promise<DriveAlbumPhoto[]> {
  const key = `${accountId}:${folderId}`;
  const cached = albumCache.get(key);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.items;
  }

  const auth = await getAuthorizedOAuthClient(accountId);
  if (!auth) throw new Error('Tài khoản Google Drive chưa đăng nhập.');
  const drive = google.drive({ version: 'v3', auth });

  const all: (DriveAlbumPhoto & { parentFolderId: string })[] = [];
  const visitedFolders = new Set<string>();
  const MAX_DEPTH = 3;
  const MAX_PHOTOS = 10_000;

  const scanFolder = async (curFolderId: string, depth: number) => {
    if (depth > MAX_DEPTH || visitedFolders.has(curFolderId) || all.length >= MAX_PHOTOS) return;
    visitedFolders.add(curFolderId);

    const subFolders: string[] = [];
    let pageToken: string | undefined;
    do {
      const curToken = pageToken;
      const res = await withDriveRetry(() =>
        drive.files.list({
          q: `'${curFolderId.replace(/'/g, "\\'")}' in parents and trashed = false`,
          fields: 'nextPageToken, files(id, name, mimeType, thumbnailLink, createdTime, size, imageMediaMetadata(width,height,rotation))',
          orderBy: 'name',
          pageSize: 1000,
          pageToken: curToken,
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
        })
      );
      for (const f of res.data.files ?? []) {
        if (!f.id || !f.name) continue;
        if (f.name.startsWith('.')) continue;
        const mime = f.mimeType || '';
        if (mime === 'application/vnd.google-apps.folder') {
          if (depth < MAX_DEPTH) subFolders.push(f.id);
          continue;
        }
        if (!isPhotoFileName(f.name)) continue;
        const imMeta = f.imageMediaMetadata;
        all.push({
          id: f.id,
          name: f.name,
          mimeType: mime,
          thumbnailLink: f.thumbnailLink || '',
          mtimeMs: f.createdTime ? Date.parse(f.createdTime) || 0 : 0,
          sizeBytes: f.size ? Number(f.size) || 0 : 0,
          width: imMeta?.width ? Number(imMeta.width) || 0 : 0,
          height: imMeta?.height ? Number(imMeta.height) || 0 : 0,
          rotation: imMeta?.rotation ? Number(imMeta.rotation) || 0 : 0,
          parentFolderId: curFolderId,
        });
        if (all.length >= MAX_PHOTOS) break;
      }
      pageToken = res.data.nextPageToken || undefined;
    } while (pageToken && all.length < MAX_PHOTOS);

    for (const subId of subFolders) {
      if (all.length >= MAX_PHOTOS) break;
      await scanFolder(subId, depth + 1);
    }
  };

  await scanFolder(folderId, 0);

  // Ẩn .JPG/.JPEG trùng tên trong cùng thư mục con nếu đã có bản RAW
  const rawStems = new Set<string>();
  for (const it of all) {
    const ext = path.extname(it.name).toLowerCase();
    if (RAW_EXT_SET.has(ext)) {
      rawStems.add(`${it.parentFolderId}|${it.name.slice(0, it.name.length - ext.length).toLowerCase()}`);
    }
  }
  const deduped: DriveAlbumPhoto[] = (
    rawStems.size === 0
      ? all
      : all.filter((it) => {
          const ext = path.extname(it.name).toLowerCase();
          if (ext !== '.jpg' && ext !== '.jpeg') return true;
          return !rawStems.has(`${it.parentFolderId}|${it.name.slice(0, it.name.length - ext.length).toLowerCase()}`);
        })
  ).map(({ id, name, mimeType, thumbnailLink, mtimeMs, sizeBytes, width, height, rotation }) => ({
    id,
    name,
    mimeType,
    thumbnailLink,
    mtimeMs,
    sizeBytes,
    width,
    height,
    rotation,
  }));

  const byId = new Map<string, DriveAlbumPhoto>();
  for (const it of deduped) byId.set(it.id, it);
  albumCache.set(key, { fetchedAt: Date.now(), items: deduped, byId });
  return deduped;
}

/** Kiểm tra fileId có thuộc đúng folderId sandbox đang mở hay không. */
export async function getDriveAlbumPhotoInSandbox(
  accountId: DriveAccountId,
  folderId: string,
  fileId: string
): Promise<DriveAlbumPhoto | null> {
  const key = `${accountId}:${folderId}`;
  let entry = albumCache.get(key);
  if (!entry) {
    await listDriveAlbumPhotos(accountId, folderId);
    entry = albumCache.get(key);
  }
  return entry?.byId.get(fileId) ?? null;
}

function resizeGoogleThumbUrl(thumbnailLink: string, maxPx: number): string {
  if (!thumbnailLink) return '';
  if (/=s\d+/.test(thumbnailLink)) return thumbnailLink.replace(/=s\d+[^&]*/, `=s${maxPx}`);
  if (/=w\d+/.test(thumbnailLink)) return thumbnailLink.replace(/=w\d+[^&]*/, `=s${maxPx}`);
  if (thumbnailLink.includes('?')) return `${thumbnailLink}&sz=w${maxPx}`;
  return `${thumbnailLink}=s${maxPx}`;
}

const driveThumbMemLru = new Map<string, Buffer>();
const DRIVE_THUMB_MEM_MAX = 60;

function memGetDriveThumb(key: string): Buffer | null {
  const hit = driveThumbMemLru.get(key);
  if (!hit) return null;
  driveThumbMemLru.delete(key);
  driveThumbMemLru.set(key, hit);
  return hit;
}

function memSetDriveThumb(key: string, buf: Buffer) {
  if (driveThumbMemLru.has(key)) driveThumbMemLru.delete(key);
  driveThumbMemLru.set(key, buf);
  if (driveThumbMemLru.size > DRIVE_THUMB_MEM_MAX) {
    const oldest = driveThumbMemLru.keys().next().value;
    if (oldest) driveThumbMemLru.delete(oldest);
  }
}

/**
 * Tải trực tiếp ảnh preview sắc nét (=w800 cho lưới, =w1920 cho loupe) kèm OAuth Bearer token của tài khoản Drive,
 * cache RAM (LRU) + cache đĩa để load tức thì, tuyệt đối KHÔNG tải file gốc 32MP để preview.
 */
export async function fetchDriveThumbnailBytes(
  accountId: DriveAccountId,
  folderId: string,
  fileId: string,
  size: 280 | 300 | 640 | 800 | 1280 | 1920 | 2048
): Promise<Buffer | null> {
  const photo = await getDriveAlbumPhotoInSandbox(accountId, folderId, fileId);
  if (!photo) return null;

  const memKey = `${fileId}|${size}`;
  const memHit = memGetDriveThumb(memKey);
  if (memHit) return memHit;

  const cacheFile = thumbCacheDir
    ? path.join(thumbCacheDir, `${createHash('sha1').update(`${fileId}|${size}|w`).digest('hex')}.jpg`)
    : '';
  if (cacheFile && fs.existsSync(cacheFile)) {
    const buf = await fsp.readFile(cacheFile).catch(() => null);
    if (buf && buf.length > 0) {
      memSetDriveThumb(memKey, buf);
      return buf;
    }
  }

  const auth = await getAuthorizedOAuthClient(accountId);
  if (!auth) return null;
  const tokenRes = await auth.getAccessToken().catch(() => null);
  const accessToken = typeof tokenRes === 'string' ? tokenRes : tokenRes?.token || '';

  const tryFetch = async (url: string) => {
    try {
      const headers: Record<string, string> = {};
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
      const resp = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(15_000) });
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!resp.ok || !ct.startsWith('image/')) return null;
      const arr = await resp.arrayBuffer();
      return arr.byteLength > 0 ? Buffer.from(arr) : null;
    } catch {
      return null;
    }
  };

  const candidates: string[] = [];
  if (photo.thumbnailLink) candidates.push(resizeGoogleThumbUrl(photo.thumbnailLink, size));
  candidates.push(`https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w${size}`);
  candidates.push(`https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=w${size}`);

  let buf: Buffer | null = null;
  for (const url of candidates) {
    buf = await tryFetch(url);
    if (buf) break;
  }
  if (!buf && photo.thumbnailLink) {
    buf = await tryFetch(photo.thumbnailLink);
  }
  if (buf && buf.length > 0) {
    memSetDriveThumb(memKey, buf);
    if (cacheFile) {
      await fsp.mkdir(thumbCacheDir, { recursive: true }).catch(() => {});
      await fsp.writeFile(cacheFile, buf).catch(() => {});
    }
  }
  return buf;
}

/**
 * Copy trực tiếp phía server Google Drive (0 byte qua máy tính) các ảnh khách đã chọn
 * sang thư mục con `03_KHACH_CHON` bên trong thư mục Album gốc.
 */
export async function copyClientPicksOnDrive(
  accountId: DriveAccountId,
  parentFolderId: string,
  fileIds: string[]
): Promise<{ ok: boolean; copied: number; destFolderId?: string; destWebViewLink?: string; error?: string }> {
  if (!fileIds.length) return { ok: false, copied: 0, error: 'Chưa có ảnh nào được khách chọn.' };
  try {
    const auth = await getAuthorizedOAuthClient(accountId);
    if (!auth) return { ok: false, copied: 0, error: 'Tài khoản Google Drive chưa đăng nhập.' };
    const drive = google.drive({ version: 'v3', auth });

    const destFolderId = await ensureRemoteSubfolder(auth, parentFolderId, '03_KHACH_CHON', new Map());
    let copied = 0;
    for (const fid of fileIds) {
      try {
        await drive.files.copy({
          fileId: fid,
          requestBody: { parents: [destFolderId] },
          supportsAllDrives: true,
        });
        copied++;
      } catch {
        // continue other files
      }
    }
    return {
      ok: copied > 0,
      copied,
      destFolderId,
      destWebViewLink: `https://drive.google.com/drive/folders/${destFolderId}`,
      error: copied === 0 ? 'Không copy được file nào trên Drive.' : undefined,
    };
  } catch (err) {
    return { ok: false, copied: 0, error: errorMessage(err) };
  }
}

/** Stream 100% file gốc từ Google Drive (alt=media) khi chủ máy bật Cho phép khách tải ảnh. */
export async function streamDriveOriginalFile(
  accountId: DriveAccountId,
  folderId: string,
  fileId: string,
  res: http.ServerResponse
): Promise<void> {
  const photo = await getDriveAlbumPhotoInSandbox(accountId, folderId, fileId);
  if (!photo) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  const auth = await getAuthorizedOAuthClient(accountId);
  if (!auth) {
    res.writeHead(500);
    res.end('Drive auth missing');
    return;
  }
  try {
    const drive = google.drive({ version: 'v3', auth });
    const meta = await drive.files.get({ fileId: photo.id, fields: 'size,mimeType,name', supportsAllDrives: true });
    const fileRes = await drive.files.get(
      { fileId: photo.id, alt: 'media', supportsAllDrives: true },
      { responseType: 'stream' }
    );
    const outName = meta.data.name || photo.name;
    const asciiFallback = outName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
    const headers: Record<string, string> = {
      'Content-Type': meta.data.mimeType || photo.mimeType || 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(outName)}`,
      'Cache-Control': 'private, max-age=3600',
    };
    if (meta.data.size) headers['Content-Length'] = String(meta.data.size);
    res.writeHead(200, headers);
    (fileRes.data as NodeJS.ReadableStream).pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500);
      res.end(errorMessage(err));
    }
  }
}

/** Mở Readable stream 100% file gốc từ Google Drive (dùng cho streaming ZIP STORE). */
export async function openDriveOriginalReadableStream(
  accountId: DriveAccountId,
  fileId: string
): Promise<Readable | null> {
  const auth = await getAuthorizedOAuthClient(accountId);
  if (!auth) return null;
  const drive = google.drive({ version: 'v3', auth });
  const fileRes = await drive.files.get(
    { fileId, alt: 'media', supportsAllDrives: true },
    { responseType: 'stream' }
  );
  return fileRes.data as unknown as Readable;
}

export async function clearDriveThumbCache(): Promise<{ freedBytes: number; deletedFiles: number }> {
  if (!thumbCacheDir) return { freedBytes: 0, deletedFiles: 0 };
  let freedBytes = 0;
  let deletedFiles = 0;
  const entries = await fsp.readdir(thumbCacheDir, { withFileTypes: true }).catch(() => []);
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    const fp = path.join(thumbCacheDir, ent.name);
    try {
      const st = await fsp.stat(fp);
      freedBytes += st.size;
      await fsp.unlink(fp);
      deletedFiles++;
    } catch {
      // ignore
    }
  }
  return { freedBytes, deletedFiles };
}
