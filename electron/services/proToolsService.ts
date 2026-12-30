import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { BrowserWindow, dialog, type WebContents } from 'electron';
import exifr from 'exifr';
import { errorMessage } from '../lib/errors';
import { parseSonyFocusPointFromHeader } from '../lib/focusPointParser';
import { atomicWriteJson } from '../lib/fsUtils';
import { ffmpegPath } from '../lib/thumbnail';
import { IPC_EVENTS } from '../shared/ipcChannels';
import { IMAGE_EXT_SET } from '../shared/mediaExtensions';
import type {
  AudioCheckResult,
  BatchRenameItem,
  BatchRenameResult,
  BlurScanResult,
  ContactSheetRequest,
  ContactSheetResult,
  CreativeAppId,
  LensStatsResult,
  PhotoExifInfo,
  QuickReelRequest,
  QuickReelResult,
  QuickTrimRequest,
  QuickTrimResult,
} from '../shared/types';
import { buildLutFilterArg } from './lutFilterHelper';
import { getMobileCompressedPreview } from './remoteMediaService';

const execFileAsync = promisify(execFile);

const exifLruCache = new Map<string, PhotoExifInfo>();
const EXIF_LRU_MAX = 4000;
const EXIF_HEADER_BYTES = 131072; // Chỉ đọc đúng 128KB đầu file RAW/JPG để lấy 100% thông số EXIF
const EXIF_PICK_FIELDS = [
  'ISO',
  'FNumber',
  'ExposureTime',
  'FocalLength',
  'Model',
  'LensModel',
  'DateTimeOriginal',
  'WhiteBalance',
  'ColorTemperature',
  'Flash',
  'ExposureCompensation',
  'ExposureProgram',
  'SerialNumber',
  'BodySerialNumber',
  'Artist',
  'Copyright',
  'ExifImageWidth',
  'ExifImageHeight',
  'ImageWidth',
  'ImageHeight',
];

let exifIndexCacheDir = '';
let activeExifIndexJobId = 0;

export function initProToolsService(userDataDir: string) {
  exifIndexCacheDir = path.join(userDataDir, 'exif-index');
}

function exifIndexFilePath(dirPath: string): string {
  const hash = createHash('sha1').update(`v233_af|${path.resolve(dirPath).toLowerCase()}`).digest('hex');
  return path.join(exifIndexCacheDir, `${hash}.json`);
}

interface DiskExifIndexEntry {
  size: number;
  mtimeMs: number;
  info: PhotoExifInfo;
}

function parseExifDictToInfo(
  d: Record<string, unknown> | null | undefined,
  sizeBytes: number,
  mtimeMs: number,
  hasXmp: boolean
): PhotoExifInfo {
  const expVal = d?.ExposureTime;
  const exp =
    typeof expVal === 'number' && expVal > 0
      ? expVal >= 1
        ? `${expVal.toFixed(1)}s`
        : `1/${Math.round(1 / expVal)}s`
      : undefined;
  const shotDate = d?.DateTimeOriginal instanceof Date ? d.DateTimeOriginal : new Date(mtimeMs);
  const shotMs = shotDate.getTime();
  const evNum = typeof d?.ExposureCompensation === 'number' ? d.ExposureCompensation : undefined;
  const exposureBias =
    evNum !== undefined ? `${evNum > 0 ? '+' : ''}${Number(evNum.toFixed(1)).toString()} EV` : undefined;
  const rawSerial = d?.SerialNumber ?? d?.BodySerialNumber;
  const serialNumber = rawSerial !== undefined && rawSerial !== null ? String(rawSerial).trim() || undefined : undefined;
  const w = Number(d?.ExifImageWidth || d?.ImageWidth || 0) || undefined;
  const h = Number(d?.ExifImageHeight || d?.ImageHeight || 0) || undefined;

  return {
    ok: true,
    iso: d?.ISO ? Number(d.ISO) : undefined,
    aperture: d?.FNumber ? `f/${Number(d.FNumber).toFixed(1).replace(/\.0$/, '')}` : undefined,
    shutter: exp,
    focalLength: d?.FocalLength ? `${Math.round(Number(d.FocalLength))}mm` : undefined,
    camera: typeof d?.Model === 'string' ? d.Model.trim() : undefined,
    lens: typeof d?.LensModel === 'string' ? d.LensModel.trim() : undefined,
    shotTimeMs: shotMs,
    shotDateLabel: formatDateTimeFull(shotDate),
    whiteBalance: formatWhiteBalance(d?.WhiteBalance, d?.ColorTemperature),
    flash: formatFlash(d?.Flash),
    exposureBias,
    exposureProgram: formatExposureProgram(d?.ExposureProgram),
    serialNumber,
    artist: typeof d?.Artist === 'string' ? d.Artist.trim() || undefined : undefined,
    copyright: typeof d?.Copyright === 'string' ? d.Copyright.trim() || undefined : undefined,
    width: w,
    height: h,
    sizeBytes,
    hasXmp,
  };
}

/** Đọc nhanh chỉ 128KB đầu file RAW/JPG bằng async FileHandle (không đọc nguyên file 40MB!). */
async function readPhotoExifHeaderFast(filePath: string, sizeBytes?: number, mtimeMs?: number): Promise<PhotoExifInfo> {
  try {
    let sz = sizeBytes;
    let mt = mtimeMs;
    if (sz === undefined || mt === undefined) {
      const st = await fsp.stat(filePath);
      sz = st.size;
      mt = st.mtimeMs;
    }
    const cacheKey = `${filePath}|${sz}|${Math.floor(mt)}`;
    const xmpPath = `${filePath.slice(0, filePath.length - path.extname(filePath).length)}.xmp`;
    const hasXmp = fs.existsSync(xmpPath);
    const cached = exifLruCache.get(cacheKey);
    if (cached) return { ...cached, hasXmp };

    let d: Record<string, unknown> | null = null;
    let focusPoint: { u: number; v: number } | null = null;
    const fh = await fsp.open(filePath, 'r');
    try {
      const readLen = Math.min(sz, EXIF_HEADER_BYTES);
      const buf = Buffer.allocUnsafe(readLen);
      const { bytesRead } = await fh.read(buf, 0, readLen, 0);
      const headSlice = buf.subarray(0, bytesRead);
      focusPoint = parseSonyFocusPointFromHeader(headSlice);
      d = (await exifr.parse(headSlice, { pick: EXIF_PICK_FIELDS }).catch(() => null)) as
        | Record<string, unknown>
        | null;
    } finally {
      await fh.close().catch(() => {});
    }

    // Fallback đọc toàn file chỉ khi file hiếm có EXIF nằm cuối file
    if (!d) {
      d = (await exifr.parse(filePath, { pick: EXIF_PICK_FIELDS }).catch(() => null)) as Record<string, unknown> | null;
    }

    const info = parseExifDictToInfo(d, sz, mt, hasXmp);
    if (focusPoint) info.focusPoint = focusPoint;
    exifLruCache.set(cacheKey, info);
    if (exifLruCache.size > EXIF_LRU_MAX) {
      const oldest = exifLruCache.keys().next().value;
      if (oldest) exifLruCache.delete(oldest);
    }
    return info;
  } catch {
    return { ok: false };
  }
}

export function cancelBatchExifIndex(): { ok: boolean } {
  activeExifIndexJobId++;
  return { ok: true };
}

/**
 * v2.2.0: Batch EXIF Header Indexer siêu tốc (10 luồng song song đọc 128KB đầu file + cache đĩa exif-index.json).
 * Đẩy về Renderer theo cụm 200 ảnh/lần (lô đầu chứa cache hit + vùng priorityIndex về trong <100ms).
 */
export function startBatchExifIndex(
  sender: WebContents,
  req: { dirPath: string; items: Array<{ path: string; sizeBytes: number; mtimeMs: number }>; priorityIndex?: number }
): { ok: boolean; jobId: number } {
  const jobId = ++activeExifIndexJobId;
  const { dirPath, items } = req;
  if (!dirPath || !Array.isArray(items) || items.length === 0) {
    return { ok: true, jobId };
  }

  void (async () => {
    const sendBatch = (entries: Record<string, PhotoExifInfo>, done: boolean) => {
      if (jobId !== activeExifIndexJobId || sender.isDestroyed()) return;
      sender.send(IPC_EVENTS.exifIndexBatch, { jobId, dirPath, entries, done });
    };

    // 1) Nạp disk cache exif-index.json (<20-50ms cho cả 2.000 ảnh!)
    const diskCache: Record<string, DiskExifIndexEntry> = {};
    const indexPath = exifIndexCacheDir ? exifIndexFilePath(dirPath) : '';
    if (indexPath && fs.existsSync(indexPath)) {
      try {
        const parsed = JSON.parse(await fsp.readFile(indexPath, 'utf8')) as Record<string, DiskExifIndexEntry>;
        if (parsed && typeof parsed === 'object') {
          Object.assign(diskCache, parsed);
        }
      } catch {
        // ignore corrupt cache
      }
    }
    if (jobId !== activeExifIndexJobId) return;

    const cachedEntries: Record<string, PhotoExifInfo> = {};
    let cachedCount = 0;
    const missing: Array<{ path: string; sizeBytes: number; mtimeMs: number; dist: number }> = [];
    const pIdx = Math.max(0, Math.min(items.length - 1, req.priorityIndex ?? 0));

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const hit = diskCache[it.path];
      if (hit && hit.size === it.sizeBytes && Math.floor(hit.mtimeMs) === Math.floor(it.mtimeMs) && hit.info?.ok) {
        cachedEntries[it.path] = hit.info;
        cachedCount++;
      } else {
        missing.push({ ...it, dist: Math.abs(i - pIdx) });
      }
    }

    // Gửi ngay toàn bộ cache hit về Renderer (<50ms!)
    if (cachedCount > 0) {
      sendBatch(cachedEntries, missing.length === 0);
    }
    if (missing.length === 0) {
      if (cachedCount === 0) sendBatch({}, true);
      return;
    }

    // 2) Ưu tiên quét ảnh quanh priorityIndex trước (ảnh đang xem lên EXIF tức thì!)
    missing.sort((a, b) => a.dist - b.dist);

    const CONCURRENCY = 10;
    const BATCH_SIZE = 200;
    let cursor = 0;
    let pendingBatch: Record<string, PhotoExifInfo> = {};
    let pendingCount = 0;
    let dirtyCache = false;
    let lastFlush = Date.now();

    const flushBatch = (force = false) => {
      if (pendingCount === 0 && !force) return;
      const toSend = pendingBatch;
      pendingBatch = {};
      pendingCount = 0;
      lastFlush = Date.now();
      sendBatch(toSend, false);
    };

    const worker = async () => {
      while (jobId === activeExifIndexJobId) {
        const idx = cursor++;
        if (idx >= missing.length) break;
        const it = missing[idx];
        const info = await readPhotoExifHeaderFast(it.path, it.sizeBytes, it.mtimeMs);
        if (jobId !== activeExifIndexJobId) break;
        if (info.ok) {
          pendingBatch[it.path] = info;
          pendingCount++;
          diskCache[it.path] = { size: it.sizeBytes, mtimeMs: it.mtimeMs, info };
          dirtyCache = true;
          // Lô đầu 12 ảnh (vùng đang xem) đẩy ngay lập tức (<50ms), các lô sau gom 200 ảnh hoặc 180ms
          if (idx < 12 && pendingCount >= 6) {
            flushBatch();
          } else if (pendingCount >= BATCH_SIZE || (pendingCount > 0 && Date.now() - lastFlush >= 180)) {
            flushBatch();
          }
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, missing.length) }, () => worker()));
    if (jobId !== activeExifIndexJobId) return;

    // Gửi nốt phần còn lại kèm done: true
    sendBatch(pendingBatch, true);

    // Lưu disk cache exif-index.json atomic
    if (dirtyCache && indexPath) {
      try {
        await fsp.mkdir(exifIndexCacheDir, { recursive: true });
        await atomicWriteJson(indexPath, diskCache);
      } catch {
        // ignore
      }
    }
  })();

  return { ok: true, jobId };
}

function formatDateTimeFull(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} · ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function formatExposureProgram(val: unknown): string | undefined {
  if (val === undefined || val === null) return undefined;
  const s = String(val).toLowerCase();
  if (val === 1 || s.includes('manual')) return 'M';
  if (val === 2 || s.includes('normal') || s.includes('program')) return 'P';
  if (val === 3 || s.includes('aperture')) return 'A';
  if (val === 4 || s.includes('shutter')) return 'S';
  if (val === 5 || s.includes('creative')) return 'Creative';
  if (val === 6 || s.includes('action')) return 'Action';
  if (val === 7 || s.includes('portrait')) return 'Portrait';
  if (val === 8 || s.includes('landscape')) return 'Landscape';
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function formatWhiteBalance(wb: unknown, colorTemp?: unknown): string | undefined {
  const kelvin = typeof colorTemp === 'number' && colorTemp >= 2000 && colorTemp <= 15000 ? `${Math.round(colorTemp)}K` : '';
  if (wb === 0 || String(wb || '').toLowerCase().includes('auto')) return kelvin ? `Auto (${kelvin})` : 'Auto';
  if (wb === 1 || String(wb || '').toLowerCase().includes('manual')) return kelvin ? `Chỉnh tay (${kelvin})` : 'Chỉnh tay';
  if (kelvin) return kelvin;
  return typeof wb === 'string' && wb.trim() ? wb.trim() : undefined;
}

function formatFlash(val: unknown): string | undefined {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'number') return (val & 1) === 1 ? 'Có nổ đèn' : 'Không nổ đèn';
  const s = String(val).toLowerCase();
  if (s.includes('did not fire') || s.includes('no flash') || s.includes('off')) return 'Không nổ đèn';
  if (s.includes('fired') || s.includes('on')) return 'Có nổ đèn';
  return undefined;
}

/** #8 + v2.2.0: Đọc EXIF chi tiết đầy đủ của 1 ảnh RAW/JPG (dùng 128KB header reader + RAM LRU cache 4000 ảnh). */
export async function readPhotoExif(filePath: string): Promise<PhotoExifInfo> {
  if (!filePath || !fs.existsSync(filePath)) return { ok: false };
  return readPhotoExifHeaderFast(filePath);
}

/** #8: Thống kê tỷ lệ dùng Lens / Tiêu cự / Máy ảnh của cả thư mục Show. */
export async function analyzeLensStats(dirPath: string): Promise<LensStatsResult> {
  if (!dirPath || !fs.existsSync(dirPath)) {
    return { ok: false, totalScanned: 0, byLens: [], byFocal: [], byCamera: [] };
  }
  const entries = await fsp.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  const photos = entries
    .filter((e) => e.isFile() && !e.name.startsWith('.') && IMAGE_EXT_SET.has(path.extname(e.name).toLowerCase()))
    .map((e) => path.join(dirPath, e.name))
    .slice(0, 400);

  const lensMap = new Map<string, number>();
  const focalMap = new Map<string, number>();
  const camMap = new Map<string, number>();

  for (const fp of photos) {
    const info = await readPhotoExif(fp);
    if (!info.ok) continue;
    const l = info.lens || 'Không rõ Lens';
    lensMap.set(l, (lensMap.get(l) || 0) + 1);
    if (info.focalLength) focalMap.set(info.focalLength, (focalMap.get(info.focalLength) || 0) + 1);
    if (info.camera) camMap.set(info.camera, (camMap.get(info.camera) || 0) + 1);
  }

  const toList = (m: Map<string, number>) =>
    Array.from(m.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

  return {
    ok: true,
    totalScanned: photos.length,
    byLens: toList(lensMap),
    byFocal: toList(focalMap),
    byCamera: toList(camMap),
  };
}

/** #6: Tính Laplacian variance cục bộ từ bản preview 160px grayscale để gợi ý ảnh mờ / out nét. */
async function computeSharpnessScore(filePath: string): Promise<number> {
  if (!ffmpegPath) return 100;
  try {
    const previewBuf = await getMobileCompressedPreview(filePath, 'cover');
    if (!previewBuf) return 100;
    const tmpIn = path.join(os.tmpdir(), `tahy-blur-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
    await fsp.writeFile(tmpIn, previewBuf);
    try {
      const w = 160;
      const h = 120;
      const { stdout } = await execFileAsync(
        ffmpegPath,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          tmpIn,
          '-vf',
          `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,format=gray`,
          '-f',
          'rawvideo',
          'pipe:1',
        ],
        { encoding: 'buffer', maxBuffer: 1024 * 1024, timeout: 8000 }
      );
      const buf = stdout as unknown as Buffer;
      if (!buf || buf.length < w * h) return 100;
      // Compute discrete Laplacian variance inside central 80% region
      let sum = 0;
      let sumSq = 0;
      let count = 0;
      for (let y = 12; y < h - 12; y++) {
        for (let x = 16; x < w - 16; x++) {
          const idx = y * w + x;
          const lap = buf[idx - w] + buf[idx + w] + buf[idx - 1] + buf[idx + 1] - 4 * buf[idx];
          sum += lap;
          sumSq += lap * lap;
          count++;
        }
      }
      if (!count) return 100;
      const mean = sum / count;
      const variance = sumSq / count - mean * mean;
      return Math.round(variance);
    } finally {
      await fsp.unlink(tmpIn).catch(() => {});
    }
  } catch {
    return 100;
  }
}

export async function detectBlurScores(filePaths: string[], threshold = 65): Promise<BlurScanResult> {
  const scores: Record<string, { score: number; isBlurry: boolean }> = {};
  const list = filePaths.slice(0, 250);
  for (const fp of list) {
    const score = await computeSharpnessScore(fp);
    scores[fp] = { score, isBlurry: score < threshold };
  }
  const blurryCount = Object.values(scores).filter((x) => x.isBlurry).length;
  return { ok: true, scores, blurryCount, totalScanned: list.length };
}

/** #10: Chỉnh bù lệch giờ (EXIF Time Sync) — cộng/trừ ± giây vào mtime & ghi vào .xmp (không đụng byte RAW gốc). */
export async function shiftExifTime(
  filePaths: string[],
  deltaSeconds: number
): Promise<{ ok: boolean; updated: number; error?: string }> {
  if (!filePaths.length || !deltaSeconds) {
    return { ok: false, updated: 0, error: 'Chưa chọn ảnh hoặc độ lệch bằng 0.' };
  }
  let updated = 0;
  for (const fp of filePaths) {
    try {
      const st = await fsp.stat(fp);
      const nextMs = Math.max(0, st.mtimeMs + deltaSeconds * 1000);
      const nextDate = new Date(nextMs);
      await fsp.utimes(fp, nextDate, nextDate);
      // Nếu có file .xmp đi kèm, đồng bộ luôn mtime của .xmp
      const xmp = `${fp.slice(0, fp.length - path.extname(fp).length)}.xmp`;
      if (fs.existsSync(xmp)) {
        await fsp.utimes(xmp, nextDate, nextDate).catch(() => {});
      }
      updated++;
    } catch {
      // skip
    }
  }
  return { ok: true, updated };
}

/** #11: Đổi tên hàng loạt khớp hoàn toàn với file .xmp đi kèm. */
export async function batchRenameWithXmp(items: BatchRenameItem[]): Promise<BatchRenameResult> {
  if (!items.length) return { ok: false, renamed: 0, xmpRenamed: 0, error: 'Danh sách trống.' };
  let renamed = 0;
  let xmpRenamed = 0;
  const errors: string[] = [];

  for (const it of items) {
    if (!it.oldPath || !it.newName || !fs.existsSync(it.oldPath)) continue;
    const dir = path.dirname(it.oldPath);
    const oldExt = path.extname(it.oldPath);
    const cleanNew = it.newName.replace(/[<>:"/\\|?*]+/g, '_').trim();
    if (!cleanNew) continue;
    const newFullName = path.extname(cleanNew) ? cleanNew : `${cleanNew}${oldExt}`;
    const newPath = path.join(dir, newFullName);
    if (path.resolve(it.oldPath) === path.resolve(newPath)) continue;
    if (fs.existsSync(newPath)) {
      errors.push(`Trùng tên: ${newFullName}`);
      continue;
    }
    try {
      await fsp.rename(it.oldPath, newPath);
      renamed++;
      const oldXmp = `${it.oldPath.slice(0, it.oldPath.length - oldExt.length)}.xmp`;
      if (fs.existsSync(oldXmp)) {
        const newXmp = `${newPath.slice(0, newPath.length - path.extname(newPath).length)}.xmp`;
        await fsp.rename(oldXmp, newXmp).catch(() => {});
        xmpRenamed++;
      }
    } catch (err) {
      errors.push(`${path.basename(it.oldPath)}: ${errorMessage(err)}`);
    }
  }

  return {
    ok: renamed > 0 || errors.length === 0,
    renamed,
    xmpRenamed,
    error: errors.length ? errors.slice(0, 3).join('; ') : undefined,
  };
}

/** #12: Xuất bảng ảnh tổng hợp có mã số (Contact Sheet PDF / JPG, 4x5 hoặc 5x6 ảnh/trang). */
export async function generateContactSheet(req: ContactSheetRequest): Promise<ContactSheetResult> {
  const { filePaths, outputDir, title = 'TAHY MEDIA Contact Sheet', grid = '4x5', format = 'pdf' } = req;
  if (!filePaths.length) return { ok: false, outputPaths: [], error: 'Chưa có ảnh để xuất Contact Sheet.' };
  await fsp.mkdir(outputDir, { recursive: true });

  const cols = grid === '5x6' ? 5 : 4;
  const rows = grid === '5x6' ? 6 : 5;
  const perPage = cols * rows;
  const list = filePaths.slice(0, 200);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);

  // Tạo ảnh preview nhỏ cho từng tấm
  const cards: { name: string; dataUrl: string }[] = [];
  for (const fp of list) {
    const buf = await getMobileCompressedPreview(fp, 'cover');
    if (buf) {
      cards.push({ name: path.basename(fp), dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}` });
    }
  }
  if (!cards.length) return { ok: false, outputPaths: [], error: 'Không đọc được preview ảnh.' };

  const pagesHtml: string[] = [];
  for (let i = 0; i < cards.length; i += perPage) {
    const chunk = cards.slice(i, i + perPage);
    const pageNum = Math.floor(i / perPage) + 1;
    const totalPages = Math.ceil(cards.length / perPage);
    pagesHtml.push(`
      <div class="page">
        <div class="hdr"><b>TAHY MEDIA</b> · ${title.replace(/[<>&]/g, '')} <span>Trang ${pageNum}/${totalPages} (${cards.length} ảnh)</span></div>
        <div class="grid" style="grid-template-columns:repeat(${cols},1fr);">
          ${chunk
            .map(
              (c) =>
                `<div class="cell"><img src="${c.dataUrl}" /><div class="lbl">${c.name.replace(/[<>&]/g, '')}</div></div>`
            )
            .join('')}
        </div>
      </div>
    `);
  }

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>
    @page{size:A4 portrait;margin:8mm;}
    body{margin:0;background:#111;color:#fff;font-family:-apple-system,sans-serif;}
    .page{page-break-after:always;padding:12px;background:#111;min-height:100vh;box-sizing:border-box;}
    .page:last-child{page-break-after:auto;}
    .hdr{display:flex;justify-content:space-between;font-size:12px;padding-bottom:8px;margin-bottom:8px;border-bottom:1px solid #333;color:#fb923c;}
    .hdr span{color:#aaa;}
    .grid{display:grid;gap:8px;}
    .cell{background:#1b1b1f;border:1px solid #2b2b33;border-radius:6px;overflow:hidden;text-align:center;}
    .cell img{width:100%;aspect-ratio:4/3;object-fit:cover;display:block;}
    .lbl{font-size:9px;font-weight:700;padding:3px 2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#f4f4f5;}
  </style></head><body>${pagesHtml.join('')}</body></html>`;

  const win = new BrowserWindow({
    show: false,
    width: 1240,
    height: 1754,
    webPreferences: { offscreen: true },
  });

  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await new Promise((r) => setTimeout(r, 350));

    if (format === 'jpg') {
      const img = await win.webContents.capturePage();
      const outPath = path.join(outputDir, `ContactSheet_${stamp}.jpg`);
      await fsp.writeFile(outPath, img.toJPEG(90));
      return { ok: true, outputPaths: [outPath] };
    }

    const pdfBuf = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.2, bottom: 0.2, left: 0.2, right: 0.2 },
    });
    const outPath = path.join(outputDir, `ContactSheet_${stamp}.pdf`);
    await fsp.writeFile(outPath, pdfBuf);
    return { ok: true, outputPaths: [outPath] };
  } catch (err) {
    return { ok: false, outputPaths: [], error: errorMessage(err) };
  } finally {
    win.destroy();
  }
}

/** #13: Cắt nhanh clip 15–30s + tùy chọn áp LUT (.cube) bằng FFmpeg (không đụng file gốc). */
export async function trimVideoWithLut(req: QuickTrimRequest): Promise<QuickTrimResult> {
  if (!ffmpegPath) return { ok: false, error: 'Thiếu FFmpeg.' };
  const { videoPath, startSec, endSec, lutPath } = req;
  if (!videoPath || !fs.existsSync(videoPath)) return { ok: false, error: 'File video không tồn tại.' };
  const dur = Math.max(1, endSec - startSec);
  const outDir = req.outputDir || path.join(path.dirname(videoPath), '05_DEMO_CLIPS');
  await fsp.mkdir(outDir, { recursive: true });
  const stem = path.basename(videoPath, path.extname(videoPath));
  const outPath = path.join(outDir, `${stem}_trim_${Math.round(startSec)}s-${Math.round(endSec)}s.mp4`);

  const filters: string[] = [];
  if (lutPath && fs.existsSync(lutPath)) {
    filters.push(buildLutFilterArg(lutPath));
  }
  filters.push('scale=-2:1080');

  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        String(Math.max(0, startSec)),
        '-i',
        videoPath,
        '-t',
        String(dur),
        '-vf',
        filters.join(','),
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        '-movflags',
        '+faststart',
        '-y',
        outPath,
      ],
      { windowsHide: true, timeout: 180_000 }
    );
    return { ok: true, outputPath: outPath };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

/** #14: Tạo clip dọc 9:16 (1080×1920) từ 10–15 ảnh đẹp + 1 file nhạc (.mp3/.wav). */
export async function createQuickReel(req: QuickReelRequest): Promise<QuickReelResult> {
  if (!ffmpegPath) return { ok: false, error: 'Thiếu FFmpeg.' };
  const { imagePaths, audioPath, outputDir, secondsPerPhoto = 1.6 } = req;
  const list = imagePaths.slice(0, 15);
  if (list.length < 3) return { ok: false, error: 'Hãy chọn ít nhất 3 ảnh để tạo Reel 9:16.' };
  await fsp.mkdir(outputDir, { recursive: true });

  const tmpDir = path.join(os.tmpdir(), `tahy-reel-${Date.now()}`);
  await fsp.mkdir(tmpDir, { recursive: true });

  try {
    const concatLines: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const buf = await getMobileCompressedPreview(list[i], 'loupe');
      if (!buf) continue;
      const framePath = path.join(tmpDir, `img_${String(i).padStart(3, '0')}.jpg`);
      await fsp.writeFile(framePath, buf);
      concatLines.push(`file '${framePath.replace(/'/g, "'\\''")}'`);
      concatLines.push(`duration ${secondsPerPhoto}`);
    }
    if (!concatLines.length) return { ok: false, error: 'Không đọc được ảnh nguồn.' };
    // Repeat last frame for ffmpeg concat demuxer
    concatLines.push(concatLines[concatLines.length - 2]);

    const listFile = path.join(tmpDir, 'list.txt');
    await fsp.writeFile(listFile, concatLines.join('\n'), 'utf8');

    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
    const outPath = path.join(outputDir, `TAHY_Reel_9x16_${stamp}.mp4`);
    const args: string[] = ['-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile];
    const hasAudio = Boolean(audioPath && fs.existsSync(audioPath));
    if (hasAudio) {
      args.push('-i', audioPath!);
    }
    args.push(
      '-vf',
      'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,fps=30,format=yuv420p',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '20',
      '-movflags',
      '+faststart'
    );
    if (hasAudio) {
      args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
    }
    args.push('-y', outPath);

    await execFileAsync(ffmpegPath, args, { windowsHide: true, timeout: 180_000 });
    return { ok: true, outputPath: outPath };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** #15: Kiểm tra file thu âm rời (.WAV / .MP3 / .M4A) bằng FFmpeg volumedetect (bể tiếng / mất tiếng). */
export async function checkAudioClipping(filePath: string): Promise<AudioCheckResult> {
  if (!ffmpegPath) return { ok: false, error: 'Thiếu FFmpeg.' };
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: 'File âm thanh không tồn tại.' };
  try {
    const { stderr } = await execFileAsync(
      ffmpegPath,
      ['-hide_banner', '-i', filePath, '-af', 'volumedetect', '-vn', '-sn', '-dn', '-f', 'null', '-'],
      { windowsHide: true, timeout: 45_000 }
    );
    const text = String(stderr || '');
    const durMatch = text.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
    const durationSec = durMatch
      ? Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])
      : undefined;
    const srMatch = text.match(/(\d+)\s*Hz/);
    const sampleRate = srMatch ? Number(srMatch[1]) : undefined;
    const maxMatch = text.match(/max_volume:\s*([-\d.]+)\s*dB/);
    const meanMatch = text.match(/mean_volume:\s*([-\d.]+)\s*dB/);
    const maxVolumeDb = maxMatch ? Number(maxMatch[1]) : undefined;
    const meanVolumeDb = meanMatch ? Number(meanMatch[1]) : undefined;
    const isClipping = maxVolumeDb !== undefined && maxVolumeDb >= -0.2;
    const isSilent = maxVolumeDb !== undefined && maxVolumeDb <= -50;
    return {
      ok: true,
      durationSec,
      sampleRate,
      maxVolumeDb,
      meanVolumeDb,
      isClipping,
      isSilent,
      summary: isClipping
        ? `⚠️ Cảnh báo BỂ TIẾNG (Peak ${maxVolumeDb?.toFixed(1)} dB)`
        : isSilent
        ? `⚠️ Cảnh báo MẤT TIẾNG (Peak ${maxVolumeDb?.toFixed(1)} dB)`
        : `✅ Âm thanh tốt (Peak ${maxVolumeDb?.toFixed(1) ?? '--'} dB)`,
    };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

/** #16: Mở thẳng file hoặc thư mục vào ứng dụng dựng/chỉnh màu chuyên dụng. */
export async function openInCreativeApp(
  targetPath: string,
  appId: CreativeAppId
): Promise<{ ok: boolean; error?: string }> {
  if (!targetPath || !fs.existsSync(targetPath)) {
    return { ok: false, error: 'Đường dẫn không tồn tại.' };
  }
  const macAppNames: Record<CreativeAppId, string[]> = {
    lightroom: ['Adobe Lightroom Classic', 'Adobe Lightroom'],
    photoshop: ['Adobe Photoshop 2025', 'Adobe Photoshop 2024', 'Adobe Photoshop 2023', 'Adobe Photoshop'],
    premiere: ['Adobe Premiere Pro 2025', 'Adobe Premiere Pro 2024', 'Adobe Premiere Pro 2023', 'Adobe Premiere Pro'],
    davinci: ['DaVinci Resolve'],
  };

  if (process.platform === 'darwin') {
    const names = macAppNames[appId] || [];
    for (const appName of names) {
      try {
        await execFileAsync('open', ['-a', appName, targetPath], { timeout: 8000 });
        return { ok: true };
      } catch {
        // try next version name
      }
    }
    return { ok: false, error: `Không tìm thấy ứng dụng "${names[0]}" trên máy Mac này.` };
  }

  return { ok: false, error: 'Tính năng mở trực tiếp ứng dụng hiện hỗ trợ tốt nhất trên macOS.' };
}

export async function pickAudioFile(): Promise<string | null> {
  const res = await dialog.showOpenDialog({
    title: 'Chọn file nhạc nền (.mp3, .wav, .m4a)',
    properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac'] }],
  });
  return res.canceled ? null : res.filePaths[0] ?? null;
}
