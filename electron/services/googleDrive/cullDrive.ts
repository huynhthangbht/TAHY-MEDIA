import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { google } from 'googleapis';
import { driveFolderWebLink } from '../../shared/driveLink';
import type {
  DriveCullCopyRequest,
  DriveCullCopyResult,
  DriveCullDownloadRequest,
  DriveCullDownloadResult,
  DriveCullItem,
  DriveCullScanResult,
  LocalClientPicksMatchRequest,
  LocalClientPicksMatchResult,
  PhotoExifInfo,
} from '../../shared/types';
import { errorMessage } from '../../lib/errors';
import { sendDriveTelegramReport } from '../telegramService';
import { getAuthorizedOAuthClient, getDriveAuthStatus } from './auth';
import { createDriveFolder, escapeDriveQueryLiteral } from './folders';

const IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.heic',
  '.heif',
  '.webp',
  '.arw',
  '.cr2',
  '.cr3',
  '.nef',
  '.raf',
  '.dng',
  '.orf',
  '.rw2',
  '.tif',
  '.tiff',
]);

const RAW_EXTS = new Set(['.arw', '.cr2', '.cr3', '.nef', '.raf', '.dng', '.orf', '.rw2']);

// RAM LRU Cache có giới hạn dung lượng — KHÔNG ghi file gốc nặng xuống SSD
const driveThumbCache = new Map<string, string>();
const driveLoupeCache = new Map<string, string>();
const MAX_DRIVE_THUMB_CACHE = 400;
const MAX_DRIVE_LOUPE_CACHE = 120;

export function clearDriveCullPreviewCache() {
  driveThumbCache.clear();
  driveLoupeCache.clear();
}

function formatShutterSpeed(exposureTime?: number | null): string | undefined {
  if (!exposureTime || !Number.isFinite(exposureTime) || exposureTime <= 0) return undefined;
  if (exposureTime >= 1) return `${Math.round(exposureTime * 10) / 10}s`;
  const denom = Math.round(1 / exposureTime);
  return denom > 0 ? `1/${denom}s` : undefined;
}

function parseExifTimeString(raw?: string | null): { shotTimeMs?: number; shotDateLabel?: string } {
  if (!raw) return {};
  // Format EXIF từ Google Drive: "YYYY:MM:DD HH:mm:ss" hoặc ISO
  const m = raw.match(/(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}:\d{2}:\d{2})/);
  if (!m) return {};
  const ts = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}`);
  return {
    shotDateLabel: `${m[4]} · ${m[3]}/${m[2]}/${m[1]}`,
    shotTimeMs: Number.isFinite(ts) ? ts : undefined,
  };
}

function mapDriveImageMetadataToExif(
  meta: {
    width?: number | null;
    height?: number | null;
    cameraMake?: string | null;
    cameraModel?: string | null;
    exposureTime?: number | null;
    aperture?: number | null;
    flashUsed?: boolean | null;
    focalLength?: number | null;
    isoSpeed?: number | null;
    time?: string | null;
    lens?: string | null;
    exposureBias?: number | null;
    whiteBalance?: string | null;
  } | null | undefined,
  sizeBytes: number
): PhotoExifInfo {
  const { shotTimeMs, shotDateLabel } = parseExifTimeString(meta?.time);
  const cameraParts = [meta?.cameraMake?.trim(), meta?.cameraModel?.trim()].filter(Boolean);
  const camera =
    cameraParts.length === 2 && cameraParts[1]!.toLowerCase().startsWith(cameraParts[0]!.toLowerCase())
      ? cameraParts[1]
      : cameraParts.join(' ') || undefined;

  return {
    ok: true,
    camera,
    lens: meta?.lens?.trim() || undefined,
    aperture: meta?.aperture ? `f/${Math.round(meta.aperture * 10) / 10}` : undefined,
    shutter: formatShutterSpeed(meta?.exposureTime),
    iso: meta?.isoSpeed ?? undefined,
    focalLength: meta?.focalLength ? `${Math.round(meta.focalLength)}mm` : undefined,
    shotTimeMs,
    shotDateLabel,
    whiteBalance: meta?.whiteBalance?.trim() || undefined,
    flash: meta?.flashUsed === true ? 'Có Flash' : meta?.flashUsed === false ? 'Không Flash' : undefined,
    exposureBias:
      typeof meta?.exposureBias === 'number'
        ? `${meta.exposureBias > 0 ? '+' : ''}${Math.round(meta.exposureBias * 10) / 10} EV`
        : undefined,
    width: meta?.width ?? undefined,
    height: meta?.height ?? undefined,
    sizeBytes,
    hasXmp: false,
  };
}

/** Quét danh sách toàn bộ file ảnh trong 1 thư mục Google Drive (không tải file gốc về máy). */
export async function scanDriveFolderForCulling(
  accountId: string,
  folderId: string
): Promise<DriveCullScanResult> {
  const acc = accountId || 'primary';
  const auth = await getAuthorizedOAuthClient(acc);
  if (!auth) {
    return { ok: false, folderId, folderName: '', items: [], error: 'Chưa đăng nhập tài khoản Google Drive này.' };
  }
  try {
    clearDriveCullPreviewCache();
    const drive = google.drive({ version: 'v3', auth });
    const folderMeta = await drive.files.get({
      fileId: folderId,
      fields: 'id,name,webViewLink',
      supportsAllDrives: true,
    });
    const folderName = folderMeta.data.name || folderId;

    const items: DriveCullItem[] = [];
    let pageToken: string | undefined;
    const escapedId = escapeDriveQueryLiteral(folderId);

    do {
      const resp = await drive.files.list({
        q: `'${escapedId}' in parents and trashed = false`,
        fields:
          'nextPageToken, files(id, name, mimeType, size, modifiedTime, thumbnailLink, imageMediaMetadata)',
        pageSize: 1000,
        orderBy: 'name',
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
        pageToken,
      });

      const files = resp.data.files || [];
      for (const f of files) {
        if (!f.id || !f.name) continue;
        if (f.mimeType === 'application/vnd.google-apps.folder') continue;
        const ext = path.extname(f.name).toLowerCase();
        const isImgMime = Boolean(f.mimeType && f.mimeType.startsWith('image/'));
        if (!IMAGE_EXTS.has(ext) && !isImgMime) continue;

        const sizeBytes = Number(f.size || 0);
        const mtimeMs = f.modifiedTime ? Date.parse(f.modifiedTime) || Date.now() : Date.now();
        items.push({
          id: f.id,
          name: f.name,
          ext: ext.replace(/^\./, ''),
          sizeBytes,
          mtimeMs,
          isRaw: RAW_EXTS.has(ext),
          thumbnailLink: f.thumbnailLink || undefined,
          exif: mapDriveImageMetadataToExif(f.imageMediaMetadata, sizeBytes),
        });
      }
      pageToken = resp.data.nextPageToken || undefined;
    } while (pageToken);

    return {
      ok: true,
      folderId,
      folderName,
      webViewLink: folderMeta.data.webViewLink || driveFolderWebLink(folderId),
      items,
    };
  } catch (err) {
    return {
      ok: false,
      folderId,
      folderName: '',
      items: [],
      error: errorMessage(err),
    };
  }
}

/** Tải bản preview tối ưu (=w500 cho lưới, =w2048 cho Loupe/Zoom) vào RAM LRU cache (0 byte SSD). */
export async function getDriveCullPreview(
  accountId: string,
  fileId: string,
  thumbnailLink: string | undefined,
  quality: 'thumb' | 'loupe'
): Promise<string | null> {
  const acc = accountId || 'primary';
  const cache = quality === 'loupe' ? driveLoupeCache : driveThumbCache;
  const maxEntries = quality === 'loupe' ? MAX_DRIVE_LOUPE_CACHE : MAX_DRIVE_THUMB_CACHE;
  const cacheKey = `${acc}:${fileId}`;

  const hit = cache.get(cacheKey);
  if (hit) {
    cache.delete(cacheKey);
    cache.set(cacheKey, hit);
    return hit;
  }

  const auth = await getAuthorizedOAuthClient(acc);
  if (!auth) return null;

  const targetWidth = quality === 'loupe' ? 2048 : 500;
  const tokenRes = await auth.getAccessToken().catch(() => null);
  const accessToken = typeof tokenRes === 'string' ? tokenRes : tokenRes?.token || '';

  const candidateUrls: string[] = [];
  if (thumbnailLink) {
    candidateUrls.push(thumbnailLink.replace(/=s\d+.*$/i, `=w${targetWidth}`));
  }
  candidateUrls.push(`https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w${targetWidth}`);

  for (const url of candidateUrls) {
    try {
      const resp = await fetch(url, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
        signal: AbortSignal.timeout(18_000),
      });
      if (!resp.ok) continue;
      const contentType = resp.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) continue;
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length < 200) continue;
      const dataUrl = `data:${contentType.split(';')[0]};base64,${buf.toString('base64')}`;
      cache.set(cacheKey, dataUrl);
      if (cache.size > maxEntries) {
        const oldest = cache.keys().next().value;
        if (oldest) cache.delete(oldest);
      }
      return dataUrl;
    } catch {
      // Thử URL dự phòng
    }
  }
  return null;
}

/** Gom các ảnh đã chọn sang thư mục con (vd `CHON` hoặc `KHACH_CHON`) trên Google Drive bằng files.copy (giữ nguyên 100% ảnh gốc). */
export async function copyDrivePickedFiles(req: DriveCullCopyRequest): Promise<DriveCullCopyResult> {
  const startedAt = Date.now();
  const acc = req.accountId || 'primary';
  const auth = await getAuthorizedOAuthClient(acc);
  if (!auth) {
    return { ok: false, copied: 0, failed: req.fileIds.length, total: req.fileIds.length, error: 'Chưa đăng nhập Google Drive.' };
  }
  const destSubName = (req.destSubfolderName || 'CHON').trim() || 'CHON';
  const parentId = req.destParentFolderId || req.sourceFolderId;
  if (!parentId || !req.fileIds.length) {
    return { ok: false, copied: 0, failed: 0, total: 0, error: 'Thiếu thư mục đích hoặc danh sách ảnh chọn.' };
  }

  try {
    const drive = google.drive({ version: 'v3', auth });
    // Tạo hoặc dùng lại thư mục con cùng tên trong thư mục đích
    const created = await createDriveFolder(acc, parentId, destSubName);
    if (!created.ok || !created.folder) {
      throw new Error(created.error || `Không tạo được thư mục "${destSubName}" trên Drive.`);
    }
    const targetFolderId = created.folder.id;
    const webViewLink = driveFolderWebLink(targetFolderId);

    let copied = 0;
    let failed = 0;
    const errors: string[] = [];
    let cursor = 0;
    const CONCURRENCY = 4;

    const worker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= req.fileIds.length) break;
        const fileId = req.fileIds[idx];
        try {
          await drive.files.copy({
            fileId,
            requestBody: { parents: [targetFolderId] },
            supportsAllDrives: true,
          });
          copied++;
        } catch (err) {
          failed++;
          errors.push(`${fileId}: ${errorMessage(err)}`);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, req.fileIds.length) }, () => worker()));

    const authInfo = await getDriveAuthStatus(acc).catch(() => null);
    const emailPrefix = authInfo?.email ? `${authInfo.email} / ` : '';
    const srcText = req.sourceLabel || `${emailPrefix}${req.sourceFolderName || req.sourceFolderId}`;
    const dstText = `${emailPrefix}${req.destParentName || req.sourceFolderName || 'Google Drive'} / ${destSubName}`;

    void sendDriveTelegramReport({
      status: copied === 0 && failed > 0 ? 'failed' : failed > 0 ? 'partial' : 'success',
      taskLabel: req.taskLabel || `Gom ảnh chọn → ${destSubName} (Drive)`,
      origin: 'desktop',
      sourceText: srcText,
      destText: dstText,
      destLink: webViewLink,
      filesSuccess: copied,
      filesFailed: failed,
      filesTotal: req.fileIds.length,
      durationMs: Date.now() - startedAt,
      errors: errors.length ? errors : undefined,
    });

    return {
      ok: copied > 0 || failed === 0,
      copied,
      failed,
      total: req.fileIds.length,
      destFolderId: targetFolderId,
      destFolderName: destSubName,
      webViewLink,
      errors: errors.length ? errors : undefined,
    };
  } catch (err) {
    const msg = errorMessage(err);
    void sendDriveTelegramReport({
      status: 'failed',
      taskLabel: req.taskLabel || `Gom ảnh chọn → ${destSubName} (Drive)`,
      origin: 'desktop',
      sourceText: req.sourceLabel || req.sourceFolderName || req.sourceFolderId,
      destText: destSubName,
      filesSuccess: 0,
      filesFailed: req.fileIds.length,
      filesTotal: req.fileIds.length,
      durationMs: Date.now() - startedAt,
      errors: [msg],
    });
    return { ok: false, copied: 0, failed: req.fileIds.length, total: req.fileIds.length, error: msg };
  }
}

/** Tải riêng các ảnh đã chọn từ Google Drive về máy Mac / SSD (không tải cả thư mục gốc). */
export async function downloadDrivePickedFiles(req: DriveCullDownloadRequest): Promise<DriveCullDownloadResult> {
  const startedAt = Date.now();
  const acc = req.accountId || 'primary';
  const auth = await getAuthorizedOAuthClient(acc);
  if (!auth) {
    return {
      ok: false,
      downloaded: 0,
      skipped: 0,
      failed: req.files.length,
      total: req.files.length,
      totalBytes: 0,
      destDir: req.destDir,
      error: 'Chưa đăng nhập Google Drive.',
    };
  }
  if (!req.destDir || !req.files.length) {
    return {
      ok: false,
      downloaded: 0,
      skipped: 0,
      failed: 0,
      total: 0,
      totalBytes: 0,
      destDir: req.destDir,
      error: 'Thiếu thư mục đích hoặc danh sách file tải.',
    };
  }

  try {
    await fsp.mkdir(req.destDir, { recursive: true });
    const drive = google.drive({ version: 'v3', auth });
    let downloaded = 0;
    let skipped = 0;
    let failed = 0;
    let totalBytes = 0;
    const errors: string[] = [];
    let cursor = 0;
    const CONCURRENCY = 3;

    const worker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= req.files.length) break;
        const f = req.files[idx];
        const safeName = path.basename(f.name || `${f.id}.jpg`);
        const destPath = path.join(req.destDir, safeName);
        try {
          if (fs.existsSync(destPath)) {
            const st = await fsp.stat(destPath).catch(() => null);
            if (st && st.size > 0 && (!f.sizeBytes || st.size === f.sizeBytes)) {
              skipped++;
              continue;
            }
          }
          const resp = await drive.files.get(
            { fileId: f.id, alt: 'media', supportsAllDrives: true },
            { responseType: 'stream' }
          );
          const tmpPath = `${destPath}.part`;
          await pipeline(resp.data as NodeJS.ReadableStream, fs.createWriteStream(tmpPath));
          await fsp.rename(tmpPath, destPath);
          const st = await fsp.stat(destPath).catch(() => null);
          totalBytes += st?.size || f.sizeBytes || 0;
          downloaded++;
        } catch (err) {
          failed++;
          errors.push(`${safeName}: ${errorMessage(err)}`);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, req.files.length) }, () => worker()));

    const authInfo = await getDriveAuthStatus(acc).catch(() => null);
    const emailPrefix = authInfo?.email ? `${authInfo.email} / ` : '';
    const srcText = req.sourceLabel || `${emailPrefix}${req.sourceFolderName || 'Google Drive'}`;

    void sendDriveTelegramReport({
      status: downloaded + skipped === 0 && failed > 0 ? 'failed' : failed > 0 ? 'partial' : 'success',
      taskLabel: req.taskLabel || 'Tải ảnh chọn từ Drive về SSD',
      origin: 'desktop',
      sourceText: srcText,
      destText: req.destDir,
      filesSuccess: downloaded,
      filesSkipped: skipped,
      filesFailed: failed,
      filesTotal: req.files.length,
      bytesTransferred: totalBytes,
      durationMs: Date.now() - startedAt,
      errors: errors.length ? errors : undefined,
    });

    return {
      ok: downloaded + skipped > 0 || failed === 0,
      downloaded,
      skipped,
      failed,
      total: req.files.length,
      totalBytes,
      destDir: req.destDir,
      errors: errors.length ? errors : undefined,
    };
  } catch (err) {
    const msg = errorMessage(err);
    return {
      ok: false,
      downloaded: 0,
      skipped: 0,
      failed: req.files.length,
      total: req.files.length,
      totalBytes: 0,
      destDir: req.destDir,
      error: msg,
    };
  }
}

/**
 * So khớp thông minh danh sách tên ảnh khách chọn với thư mục gốc trên Máy Mac / SSD (bỏ đuôi mở rộng).
 * VD khách chọn `TAHY_0123.jpg` tự khớp `TAHY_0123.ARW`, `TAHY_0123.CR3`, `TAHY_0123.JPG` và `TAHY_0123.xmp`.
 * Copy an toàn sang thư mục con `KHACH_CHON` (không xóa file gốc).
 */
export async function matchAndCopyLocalClientPicks(
  req: LocalClientPicksMatchRequest
): Promise<LocalClientPicksMatchResult> {
  const sourceDir = (req.sourceDir || '').trim();
  const destSubName = (req.destSubfolderName || 'KHACH_CHON').trim() || 'KHACH_CHON';
  if (!sourceDir || !fs.existsSync(sourceDir)) {
    return {
      ok: false,
      matchedFiles: 0,
      matchedStems: 0,
      totalRequested: req.pickNames.length,
      missingNames: req.pickNames,
      destDir: '',
      error: 'Thư mục gốc trên máy không tồn tại.',
    };
  }

  const stemToOrigName = new Map<string, string>();
  for (const raw of req.pickNames || []) {
    const base = path.basename(String(raw || '').trim());
    if (!base) continue;
    const stem = base.replace(/\.[^.]+$/, '').toLowerCase();
    if (stem && !stemToOrigName.has(stem)) stemToOrigName.set(stem, base);
  }

  if (stemToOrigName.size === 0) {
    return {
      ok: false,
      matchedFiles: 0,
      matchedStems: 0,
      totalRequested: 0,
      missingNames: [],
      destDir: '',
      error: 'Danh sách ảnh khách chọn đang trống.',
    };
  }

  const destBase = (req.destBaseDir || '').trim() || sourceDir;
  const destDir = path.join(destBase, destSubName);
  const skipDirNames = new Set([destSubName.toLowerCase(), '01_selects', '00_delog', '00_proxy']);
  const matchedEntries: Array<{ srcPath: string; name: string; stem: string }> = [];

  const walk = async (dir: string, depth: number) => {
    if (depth > 6) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (skipDirNames.has(ent.name.toLowerCase())) continue;
        await walk(full, depth + 1);
      } else if (ent.isFile()) {
        const stem = ent.name.replace(/\.[^.]+$/, '').toLowerCase();
        if (stemToOrigName.has(stem)) {
          matchedEntries.push({ srcPath: full, name: ent.name, stem });
        }
      }
    }
  };

  try {
    await walk(sourceDir, 0);
    if (matchedEntries.length === 0) {
      return {
        ok: true,
        matchedFiles: 0,
        matchedStems: 0,
        totalRequested: stemToOrigName.size,
        missingNames: [...stemToOrigName.values()],
        destDir,
      };
    }

    await fsp.mkdir(destDir, { recursive: true });
    const foundStems = new Set<string>();
    let copied = 0;

    for (const item of matchedEntries) {
      const targetPath = path.join(destDir, item.name);
      if (!fs.existsSync(targetPath)) {
        await fsp.copyFile(item.srcPath, targetPath);
      }
      foundStems.add(item.stem);
      copied++;
    }

    const missingNames: string[] = [];
    for (const [stem, orig] of stemToOrigName.entries()) {
      if (!foundStems.has(stem)) missingNames.push(orig);
    }

    return {
      ok: true,
      matchedFiles: copied,
      matchedStems: foundStems.size,
      totalRequested: stemToOrigName.size,
      missingNames,
      destDir,
    };
  } catch (err) {
    return {
      ok: false,
      matchedFiles: 0,
      matchedStems: 0,
      totalRequested: stemToOrigName.size,
      missingNames: [...stemToOrigName.values()],
      destDir,
      error: errorMessage(err),
    };
  }
}

/**
 * Tìm các file khớp tên gốc (bỏ đuôi mở rộng, gồm RAW/JPG + .xmp) trong thư mục SSD
 * để hỗ trợ upload trực tiếp ảnh khách chọn từ SSD lên thư mục Google Drive đích.
 */
export async function findLocalClientPickPaths(
  sourceDir: string,
  pickNames: string[]
): Promise<{ ok: boolean; matchedPaths: string[]; matchedStems: number; totalRequested: number; missingNames: string[]; error?: string }> {
  const cleanDir = (sourceDir || '').trim();
  if (!cleanDir || !fs.existsSync(cleanDir)) {
    return { ok: false, matchedPaths: [], matchedStems: 0, totalRequested: pickNames.length, missingNames: pickNames, error: 'Thư mục nguồn không tồn tại.' };
  }
  const stemToOrig = new Map<string, string>();
  for (const raw of pickNames || []) {
    const base = path.basename(String(raw || '').trim());
    if (!base) continue;
    const stem = base.replace(/\.[^.]+$/, '').toLowerCase();
    if (stem && !stemToOrig.has(stem)) stemToOrig.set(stem, base);
  }
  const matchedPaths: string[] = [];
  const foundStems = new Set<string>();
  const skipDirNames = new Set(['khach_chon', '01_selects', '00_delog', '00_proxy']);

  const walk = async (dir: string, depth: number) => {
    if (depth > 6) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (skipDirNames.has(ent.name.toLowerCase())) continue;
        await walk(full, depth + 1);
      } else if (ent.isFile()) {
        const stem = ent.name.replace(/\.[^.]+$/, '').toLowerCase();
        if (stemToOrig.has(stem)) {
          matchedPaths.push(full);
          foundStems.add(stem);
        }
      }
    }
  };
  await walk(cleanDir, 0);
  const missingNames: string[] = [];
  for (const [stem, orig] of stemToOrig.entries()) {
    if (!foundStems.has(stem)) missingNames.push(orig);
  }
  return { ok: true, matchedPaths, matchedStems: foundStems.size, totalRequested: stemToOrig.size, missingNames };
}
