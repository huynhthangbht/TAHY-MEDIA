import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { WebContents } from 'electron';
import exifr from 'exifr';
import { IPC_EVENTS } from '../shared/ipcChannels';

const execFileAsync = promisify(execFile);
const inflightPreviews = new Map<string, Promise<Buffer | null>>();

// v2.5.27: 8 workers song song + 80-entry LRU RAM cache trong Main Process (<0.5ms hit, 0 block main thread!)
const PREVIEW_MAX_WORKERS = 8;
let previewActiveWorkers = 0;
let previewSeq = 0;
const previewQueue: Array<{ priority: number; seq: number; run: () => void }> = [];

const MAIN_RAM_CACHE_MAX = 80;
const mainPreviewRamCache = new Map<string, Buffer>();

function getRamCachedPreview(key: string): Buffer | null {
  const hit = mainPreviewRamCache.get(key);
  if (!hit) return null;
  mainPreviewRamCache.delete(key);
  mainPreviewRamCache.set(key, hit);
  return hit;
}

function setRamCachedPreview(key: string, buf: Buffer): void {
  // Chỉ cache buffer <= 25MB trong LRU RAM main process
  if (buf.length > 25 * 1024 * 1024) return;
  if (mainPreviewRamCache.has(key)) mainPreviewRamCache.delete(key);
  mainPreviewRamCache.set(key, buf);
  while (mainPreviewRamCache.size > MAIN_RAM_CACHE_MAX) {
    const oldest = mainPreviewRamCache.keys().next().value;
    if (!oldest) break;
    mainPreviewRamCache.delete(oldest);
  }
}

const THUMB_MAX_WORKERS = 6;
let thumbActiveWorkers = 0;
let thumbSeq = 0;
const thumbQueue: Array<{ seq: number; run: () => void }> = [];

function drainThumbQueue() {
  while (thumbActiveWorkers < THUMB_MAX_WORKERS && thumbQueue.length > 0) {
    // LIFO để ưu tiên các ô Filmstrip người dùng vừa cuộn tới
    const next = thumbQueue.pop()!;
    next.run();
  }
}

function scheduleThumbTask<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      thumbActiveWorkers++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          thumbActiveWorkers--;
          drainThumbQueue();
        });
    };
    if (thumbActiveWorkers < THUMB_MAX_WORKERS) {
      run();
    } else {
      thumbQueue.push({ seq: ++thumbSeq, run });
    }
  });
}

function drainPreviewQueue() {
  while (previewActiveWorkers < PREVIEW_MAX_WORKERS && previewQueue.length > 0) {
    let bestIdx = 0;
    for (let i = 1; i < previewQueue.length; i++) {
      const a = previewQueue[i];
      const b = previewQueue[bestIdx];
      if (a.priority > b.priority || (a.priority === b.priority && a.seq > b.seq)) {
        bestIdx = i;
      }
    }
    const next = previewQueue.splice(bestIdx, 1)[0];
    next.run();
  }
}

function schedulePreviewTask<T>(priority: number, fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      previewActiveWorkers++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          previewActiveWorkers--;
          drainPreviewQueue();
        });
    };
    if (previewActiveWorkers < PREVIEW_MAX_WORKERS) {
      run();
    } else {
      previewQueue.push({ priority, seq: ++previewSeq, run });
    }
  });
}

function isValidPngBuffer(buf: Buffer | null | undefined): buf is Buffer {
  return Boolean(buf && buf.length > 64 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47);
}

function isValidJpegBuffer(buf: Buffer | null | undefined): buf is Buffer {
  return Boolean(buf && buf.length > 128 && buf[0] === 0xff && buf[1] === 0xd8);
}

async function atomicWriteJpeg(targetPath: string, buf: Buffer): Promise<boolean> {
  if (!isValidJpegBuffer(buf)) return false;
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    await fsp.writeFile(tmpPath, buf);
    const st = await fsp.stat(tmpPath);
    if (st.size <= 1024) {
      await fsp.unlink(tmpPath).catch(() => {});
      return false;
    }
    await fsp.rename(tmpPath, targetPath);
    return true;
  } catch {
    await fsp.unlink(tmpPath).catch(() => {});
    return false;
  }
}

async function decodeFullResRawWithMacOs(sourcePath: string, signal?: AbortSignal): Promise<Buffer | null> {
  if (process.platform !== 'darwin') return null;
  if (signal?.aborted) return null;
  const tmpDir = path.join(os.tmpdir(), 'tahy-cull-fullres');
  await fsp.mkdir(tmpDir, { recursive: true }).catch(() => {});
  const outJpg = path.join(tmpDir, `full_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`);
  try {
    // v2.1.9: Decode RAW 100% ĐỘ PHÂN GIẢI CẢM BIẾN GỐC THẬT (KHÔNG -Z downscale -> Sony A7IV 7008x4672, q95, EXIF upright)
    await execFileAsync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '95', sourcePath, '--out', outJpg], {
      timeout: 35_000,
      signal,
    });
    if (signal?.aborted) {
      await fsp.unlink(outJpg).catch(() => {});
      return null;
    }
    if (fs.existsSync(outJpg)) {
      const buf = await fsp.readFile(outJpg).catch(() => null);
      await fsp.unlink(outJpg).catch(() => {});
      if (isValidJpegBuffer(buf)) return buf;
    }
  } catch {
    await fsp.unlink(outJpg).catch(() => {});
  }
  return null;
}

const FULLRES_CACHE_MAX_BYTES = 1.5 * 1024 * 1024 * 1024; // Giới hạn 1.5 GB LRU cho cache ảnh Full-Res
let fullResPruneRunning = false;

async function pruneFullResCacheIfNeeded(dir: string): Promise<void> {
  if (!dir || fullResPruneRunning) return;
  fullResPruneRunning = true;
  try {
    const names = await fsp.readdir(dir).catch(() => []);
    if (names.length < 25) return;
    const stats: Array<{ full: string; size: number; mtimeMs: number }> = [];
    let total = 0;
    for (const n of names) {
      if (!n.endsWith('.jpg')) continue;
      const full = path.join(dir, n);
      const st = await fsp.stat(full).catch(() => null);
      if (!st || !st.isFile()) continue;
      total += st.size;
      stats.push({ full, size: st.size, mtimeMs: st.mtimeMs });
    }
    if (total <= FULLRES_CACHE_MAX_BYTES) return;
    // Xóa file cũ nhất trước cho tới khi còn ~80% ngân sách
    stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const targetBytes = FULLRES_CACHE_MAX_BYTES * 0.8;
    for (const item of stats) {
      if (total <= targetBytes) break;
      await fsp.unlink(item.full).catch(() => {});
      total -= item.size;
    }
  } finally {
    fullResPruneRunning = false;
  }
}

/** Tìm file JPG/JPEG cùng thư mục trùng tên với file RAW (nếu chụp RAW+JPG) để đọc Full-Res trong <20ms. */
function findSiblingFullResJpg(rawPath: string, explicitSidecar?: string): string | null {
  if (explicitSidecar && fs.existsSync(explicitSidecar)) return explicitSidecar;
  const stem = stemOf(rawPath);
  for (const ext of ['.JPG', '.jpg', '.JPEG', '.jpeg']) {
    const cand = `${stem}${ext}`;
    if (cand !== rawPath && fs.existsSync(cand)) return cand;
  }
  return null;
}

async function extractWithMacOsFallback(sourcePath: string, maxPx: number): Promise<Buffer | null> {
  if (process.platform !== 'darwin') return null;
  const tmpDir = path.join(os.tmpdir(), 'tahy-cull-fallback');
  await fsp.mkdir(tmpDir, { recursive: true }).catch(() => {});
  const outJpg = path.join(tmpDir, `sips_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`);
  // 1) Thử sips native (hỗ trợ trực tiếp Sony ARW, Canon CR3, Nikon NEF, HEIC, JPG...)
  try {
    await execFileAsync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', '-Z', String(maxPx), sourcePath, '--out', outJpg], {
      timeout: 20_000,
    });
    if (fs.existsSync(outJpg)) {
      const buf = await fsp.readFile(outJpg).catch(() => null);
      await fsp.unlink(outJpg).catch(() => {});
      if (isValidJpegBuffer(buf)) return buf;
    }
  } catch {
    await fsp.unlink(outJpg).catch(() => {});
  }
  // 2) Fallback qlmanage (Quick Look macOS)
  try {
    await execFileAsync('qlmanage', ['-t', '-s', String(maxPx), '-o', tmpDir, sourcePath], { timeout: 20_000 });
    const qlOut = path.join(tmpDir, `${path.basename(sourcePath)}.png`);
    if (fs.existsSync(qlOut)) {
      try {
        await execFileAsync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', qlOut, '--out', outJpg], { timeout: 15_000 });
        const buf = await fsp.readFile(outJpg).catch(() => null);
        await fsp.unlink(outJpg).catch(() => {});
        await fsp.unlink(qlOut).catch(() => {});
        if (isValidJpegBuffer(buf)) return buf;
      } catch {
        await fsp.unlink(qlOut).catch(() => {});
        await fsp.unlink(outJpg).catch(() => {});
      }
    }
  } catch {
    // ignore
  }
  return null;
}
import { errorMessage } from '../lib/errors';
import { atomicWriteJson } from '../lib/fsUtils';
import { extractImageThumb } from '../lib/thumbnail';
import { IMAGE_EXT_SET, PHOTO_EXT_SET, RAW_EXT_SET } from '../shared/mediaExtensions';
import type {
  CullCopySelectsRequest,
  CullCopySelectsResult,
  CullItem,
  CullLabelColor,
  CullMeta,
  CullPreviewRequest,
  CullSaveXmpRequest,
  CullSaveXmpResult,
  CullScanResult,
} from '../shared/types';

/**
 * v1.8: Lọc ảnh RAW siêu nhẹ & xuất sidecar .xmp chuẩn Adobe Lightroom / Camera Raw / Bridge.
 * Bí quyết mượt: trích xuất thẳng ảnh JPEG preview lớn đã nhúng sẵn bên trong file RAW (5–20 ms),
 * KHÔNG giải mã lại cảm biến RAW 40–60 MB nên cực nhẹ RAM & CPU.
 */

const FIRST_SCAN_BYTES = 4 * 1024 * 1024; // v2.2.3: Đọc tối thiểu 4 MB đầu file .ARW để luôn chạm PreviewImage 1616×1080
const MAX_SCAN_BYTES = 16 * 1024 * 1024; // Mở rộng tối đa 16 MB nếu chưa tìm thấy JPEG >= 1000px trong 4 MB đầu
const MIN_FIT_LONG_EDGE = 1000; // Cấm tuyệt đối nhận nhầm thumbnail 160×120; bắt buộc cạnh dài >= 1000px
const JPEG_SOI = Buffer.from([0xff, 0xd8, 0xff]);

/** Đọc chính xác kích thước (width, height) từ marker SOF0/SOF1/SOF2 (0xFFC0..0xFFC2) của luồng JPEG. */
function getJpegDimensions(buf: Buffer, startOffset = 0, endOffset = buf.length): { width: number; height: number } | null {
  if (endOffset - startOffset < 16) return null;
  if (buf[startOffset] !== 0xff || buf[startOffset + 1] !== 0xd8) return null;
  let i = startOffset + 2;
  const limit = Math.min(endOffset - 8, startOffset + 131072);
  while (i < limit) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    while (i < limit && buf[i] === 0xff) i++;
    if (i >= limit) break;
    const marker = buf[i++];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) break;
    if (i + 2 > endOffset) break;
    const segLen = buf.readUInt16BE(i);
    if (segLen < 2 || i + segLen > endOffset) break;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (i + 7 <= endOffset) {
        const height = buf.readUInt16BE(i + 3);
        const width = buf.readUInt16BE(i + 5);
        if (width > 0 && height > 0) return { width, height };
      }
      break;
    }
    i += segLen;
  }
  return null;
}

/** Tìm chính xác EOI (0xFFD9) của luồng JPEG bắt đầu tại `start` (bỏ qua byte-stuffing 0xFF 0x00 và APP1 lồng nhau). */
function findJpegStreamEnd(buf: Buffer, start: number): number {
  let i = start + 2;
  const len = buf.length;
  while (i < len - 1) {
    if (buf[i] !== 0xff) return -1;
    while (i < len && buf[i] === 0xff) i++;
    if (i >= len) return -1;
    const marker = buf[i++];
    if (marker === 0xd9) return i;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xda) {
      if (i + 2 > len) return -1;
      const sosLen = buf.readUInt16BE(i);
      if (sosLen < 2 || i + sosLen > len) return -1;
      i += sosLen;
      while (i < len - 1) {
        const ff = buf.indexOf(0xff, i);
        if (ff < 0 || ff >= len - 1) return -1;
        const next = buf[ff + 1];
        if (next === 0xd9) return ff + 2;
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7) || next === 0xff) {
          i = ff + 2;
          continue;
        }
        i = ff;
        break;
      }
      continue;
    }
    if (i + 2 > len) return -1;
    const segLen = buf.readUInt16BE(i);
    if (segLen < 2 || i + segLen > len) return -1;
    i += segLen;
  }
  return -1;
}

let previewCacheDir = '';
let fullResCacheDir = '';
let metaDir = '';

export function initCullingService(userDataDir: string) {
  previewCacheDir = path.join(userDataDir, 'cull-previews');
  fullResCacheDir = path.join(userDataDir, 'loupe-fullres');
  metaDir = path.join(userDataDir, 'cull-meta');
}

const dotExtOf = (p: string) => path.extname(p).toLowerCase();
const extOf = (p: string) => dotExtOf(p).slice(1);
const stemOf = (p: string) => p.slice(0, p.length - path.extname(p).length);
const relMetaKey = (rootDir: string, filePath: string) => path.relative(rootDir, filePath).replace(/\\/g, '/').toLowerCase();

function cacheKey(filePath: string, size: number, mtimeMs: number): string {
  return createHash('sha1').update(`v223_hd1600|${filePath}|${size}|${Math.floor(mtimeMs)}`).digest('hex');
}

/**
 * v2.1.5: Resize + Xoay vật lý pixel (Bake Orientation) ngay trong process bằng nativeImage (~2-6ms, 0 child process).
 * Resize TRƯỚC khi xoay để tránh xoay bitmap 33MP khi chỉ cần 300px (thumb) hoặc 1600px (fit).
 * - maxPx = 0: giữ nguyên độ phân giải gốc (dùng cho tier 'zoom' > 105%).
 */
function bakeAndResizeJpeg(jpegBuf: Buffer, orientation: number, maxPx: number, quality: number): Buffer {
  const needsRotate = orientation === 6 || orientation === 8 || orientation === 3;
  if (!needsRotate && maxPx <= 0) return jpegBuf;
  try {
    // Lazy-require để tương thích cả runtime Electron lẫn Vitest (Node thuần)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electronMod = require('electron') as typeof import('electron');
    const nativeImage = electronMod?.nativeImage;
    if (!nativeImage) return jpegBuf;
    let img = nativeImage.createFromBuffer(jpegBuf);
    if (img.isEmpty()) return jpegBuf;
    let { width: w, height: h } = img.getSize();
    if (w <= 0 || h <= 0) return jpegBuf;

    // Resize trước khi xoay để tiết kiệm 10x-40x CPU/RAM
    let didResize = false;
    if (maxPx > 0 && Math.max(w, h) > maxPx) {
      img = img.resize(w >= h ? { width: maxPx, quality: 'good' } : { height: maxPx, quality: 'good' });
      const sz = img.getSize();
      if (sz.width > 0 && sz.height > 0) {
        w = sz.width;
        h = sz.height;
        didResize = true;
      }
    }

    if (!needsRotate || ((orientation === 6 || orientation === 8) && h > w)) {
      if (!didResize && !needsRotate) return jpegBuf;
      const outJpg = img.toJPEG(quality);
      return outJpg.length > 0 ? outJpg : jpegBuf;
    }

    const srcBuf = img.toBitmap();
    if (srcBuf.length < w * h * 4) return jpegBuf;
    const src32 = new Uint32Array(srcBuf.buffer, srcBuf.byteOffset, w * h);
    const dstBuf = Buffer.allocUnsafe(w * h * 4);
    const dst32 = new Uint32Array(dstBuf.buffer, dstBuf.byteOffset, w * h);

    if (orientation === 6) {
      const outW = h;
      const outH = w;
      for (let y = 0; y < h; y++) {
        const srcRow = y * w;
        const dstCol = h - 1 - y;
        for (let x = 0; x < w; x++) {
          dst32[x * outW + dstCol] = src32[srcRow + x];
        }
      }
      const outImg = nativeImage.createFromBitmap(dstBuf, { width: outW, height: outH });
      const outJpg = outImg.toJPEG(quality);
      return outJpg.length > 0 ? outJpg : jpegBuf;
    }

    if (orientation === 8) {
      const outW = h;
      const outH = w;
      for (let y = 0; y < h; y++) {
        const srcRow = y * w;
        for (let x = 0; x < w; x++) {
          dst32[(w - 1 - x) * outW + y] = src32[srcRow + x];
        }
      }
      const outImg = nativeImage.createFromBitmap(dstBuf, { width: outW, height: outH });
      const outJpg = outImg.toJPEG(quality);
      return outJpg.length > 0 ? outJpg : jpegBuf;
    }

    // orientation === 3 (180°)
    const total = w * h;
    for (let i = 0; i < total; i++) {
      dst32[total - 1 - i] = src32[i];
    }
    const outImg = nativeImage.createFromBitmap(dstBuf, { width: w, height: h });
    const outJpg = outImg.toJPEG(quality);
    return outJpg.length > 0 ? outJpg : jpegBuf;
  } catch {
    return jpegBuf;
  }
}

/** Đọc tăng dần 4MB -> 16MB bằng async FileHandle và chọn ĐÚNG Embedded Preview JPEG lớn nhất (>= 1000px, VD 1616×1080). */
async function extractEmbeddedJpegFromRawFile(
  filePath: string,
  fileSize: number,
  minLongEdge = MIN_FIT_LONG_EDGE
): Promise<{ buf: Buffer; width: number; height: number } | null> {
  const fh = await fsp.open(filePath, 'r');
  try {
    const firstLen = Math.min(fileSize, FIRST_SCAN_BYTES);
    const firstBuf = Buffer.allocUnsafe(firstLen);
    const r1 = await fh.read(firstBuf, 0, firstLen, 0);
    const firstJpeg = extractLargestEmbeddedJpeg(firstBuf.subarray(0, r1.bytesRead), minLongEdge);
    if (firstJpeg && Math.max(firstJpeg.width, firstJpeg.height) >= minLongEdge) {
      return firstJpeg;
    }
    if (fileSize > FIRST_SCAN_BYTES) {
      const maxLen = Math.min(fileSize, MAX_SCAN_BYTES);
      const bigBuf = Buffer.allocUnsafe(maxLen);
      firstBuf.copy(bigBuf, 0, 0, r1.bytesRead);
      const r2 = await fh.read(bigBuf, r1.bytesRead, maxLen - r1.bytesRead, r1.bytesRead);
      const bigJpeg = extractLargestEmbeddedJpeg(bigBuf.subarray(0, r1.bytesRead + r2.bytesRead), minLongEdge);
      if (bigJpeg && Math.max(bigJpeg.width, bigJpeg.height) >= minLongEdge) {
        return bigJpeg;
      }
    }
    return null;
  } finally {
    await fh.close().catch(() => {});
  }
}

function folderMetaPath(dirPath: string): string {
  const key = createHash('sha1').update(path.resolve(dirPath).toLowerCase()).digest('hex');
  return path.join(metaDir, `${key}.json`);
}

async function readFolderMeta(dirPath: string): Promise<Record<string, CullMeta>> {
  if (!metaDir) return {};
  try {
    return JSON.parse(await fsp.readFile(folderMetaPath(dirPath), 'utf8')) as Record<string, CullMeta>;
  } catch {
    return {};
  }
}

async function writeFolderMeta(dirPath: string, map: Record<string, CullMeta>): Promise<void> {
  if (!metaDir) return;
  try {
    await atomicWriteJson(folderMetaPath(dirPath), map);
  } catch {
    // ignore
  }
}

/** Đọc Rating & Label từ file .xmp sidecar có sẵn (từ Lightroom / Bridge / lần lọc trước). */
export async function readXmpSidecar(xmpPath: string): Promise<{ rating?: number; label?: CullLabelColor }> {
  try {
    const raw = await fsp.readFile(xmpPath, 'utf8');
    let rating: number | undefined;
    let label: CullLabelColor | undefined;

    const rMatch = raw.match(/xmp:Rating="(-?\d+)"/) || raw.match(/<xmp:Rating>(-?\d+)<\/xmp:Rating>/);
    if (rMatch) {
      const n = Number(rMatch[1]);
      if (n >= 0 && n <= 5) rating = n;
    }

    const lMatch = raw.match(/xmp:Label="([^"]+)"/) || raw.match(/<xmp:Label>([^<]+)<\/xmp:Label>/);
    if (lMatch) {
      const val = lMatch[1].trim();
      if (val === 'Red' || val === 'Yellow' || val === 'Green' || val === 'Blue' || val === 'Purple') {
        label = val;
      }
    }
    return { rating, label };
  } catch {
    return {};
  }
}

/** Chèn thuộc tính vào thẻ `<rdf:Description ...>` (hỗ trợ đúng cả thẻ tự đóng `/>` lẫn thẻ mở `>`). */
function insertAttrIntoRdfDescription(xml: string, attrLine: string): string {
  return xml.replace(/<rdf:Description([\s\S]*?)(\s*\/?)>/, `<rdf:Description$1\n   ${attrLine}$2>`);
}

/** Tạo hoặc cập nhật nội dung XMP chuẩn Adobe (giữ nguyên các thông số chỉnh màu crs:* nếu file .xmp đã tồn tại). */
export function buildOrUpdateXmpXml(existingXml: string | null, rating: number, label: CullLabelColor | null): string {
  const safeRating = Math.max(0, Math.min(5, Math.round(rating)));
  const safeLabel = label || '';

  if (existingXml && existingXml.includes('<rdf:Description')) {
    let xml = existingXml;
    // Đảm bảo khai báo namespace xmlns:xmp trước khi chèn thuộc tính xmp:*
    if (!/xmlns:xmp\s*=/.test(xml)) {
      xml = insertAttrIntoRdfDescription(xml, 'xmlns:xmp="http://ns.adobe.com/xap/1.0/"');
    }

    // Cập nhật xmp:Rating
    if (/xmp:Rating="-?\d+"/.test(xml)) {
      xml = xml.replace(/xmp:Rating="-?\d+"/, `xmp:Rating="${safeRating}"`);
    } else if (/<xmp:Rating>-?\d+<\/xmp:Rating>/.test(xml)) {
      xml = xml.replace(/<xmp:Rating>-?\d+<\/xmp:Rating>/, `<xmp:Rating>${safeRating}</xmp:Rating>`);
    } else {
      xml = insertAttrIntoRdfDescription(xml, `xmp:Rating="${safeRating}"`);
    }

    // Cập nhật xmp:Label
    if (safeLabel) {
      if (/xmp:Label="[^"]*"/.test(xml)) {
        xml = xml.replace(/xmp:Label="[^"]*"/, `xmp:Label="${safeLabel}"`);
      } else if (/<xmp:Label>[^<]*<\/xmp:Label>/.test(xml)) {
        xml = xml.replace(/<xmp:Label>[^<]*<\/xmp:Label>/, `<xmp:Label>${safeLabel}</xmp:Label>`);
      } else {
        xml = insertAttrIntoRdfDescription(xml, `xmp:Label="${safeLabel}"`);
      }
    } else {
      xml = xml.replace(/\s*xmp:Label="[^"]*"/g, '').replace(/\s*<xmp:Label>[^<]*<\/xmp:Label>/g, '');
    }
    return xml;
  }

  const labelAttr = safeLabel ? `\n   xmp:Label="${safeLabel}"` : '';
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="TAHY MEDIA 1.1.1">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
   xmlns:xmp="http://ns.adobe.com/xap/1.0/"
   xmp:Rating="${safeRating}"${labelAttr}/>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;
}

/**
 * v2.2.3: Quét toàn bộ luồng JPEG hợp lệ trong buffer file RAW, đọc kích thước từ SOF0/SOF2 (`FF C0`/`FF C2`)
 * và chọn luồng có `width × height` LỚN NHẤT thỏa mãn `Math.max(width, height) >= minLongEdge`.
 * Cấm tuyệt đối dừng ở JPEG đầu tiên (tránh lấy nhầm thumbnail 160×120 có 2 vạch đen trên Sony .ARW!).
 */
function extractLargestEmbeddedJpeg(
  buf: Buffer,
  minLongEdge = MIN_FIT_LONG_EDGE
): { buf: Buffer; width: number; height: number } | null {
  let bestStart = -1;
  let bestEnd = -1;
  let bestPixels = 0;
  let bestW = 0;
  let bestH = 0;
  let pos = 0;

  while (pos < buf.length - 16) {
    const start = buf.indexOf(JPEG_SOI, pos);
    if (start < 0) break;

    const dims = getJpegDimensions(buf, start, buf.length);
    if (!dims) {
      pos = start + 3;
      continue;
    }

    const end = findJpegStreamEnd(buf, start);
    if (end > start + 1024) {
      const pixels = dims.width * dims.height;
      const longEdge = Math.max(dims.width, dims.height);
      if (longEdge >= minLongEdge && pixels > bestPixels) {
        bestPixels = pixels;
        bestStart = start;
        bestEnd = end;
        bestW = dims.width;
        bestH = dims.height;
      }
      pos = end;
    } else {
      pos = start + 3;
    }
  }

  if (bestStart >= 0 && bestEnd > bestStart) {
    // Copy ra Buffer độc lập để giải phóng ngay buffer 4-16 MB khỏi RAM
    return { buf: Buffer.from(buf.subarray(bestStart, bestEnd)), width: bestW, height: bestH };
  }
  return null;
}

const SKIP_SCAN_DIRS = new Set(['01_selects', '00_delog', '00_proxy', '.framebackup_pack_tmp', 'node_modules']);

async function collectFilesRecursive(rootDir: string, depth = 0, maxDepth = 4): Promise<string[]> {
  if (depth > maxDepth) return [];
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fsp.readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const ent of entries) {
    if (ent.name.startsWith('.')) continue;
    const full = path.join(rootDir, ent.name);
    if (ent.isDirectory()) {
      if (SKIP_SCAN_DIRS.has(ent.name.toLowerCase())) continue;
      out.push(...(await collectFilesRecursive(full, depth + 1, maxDepth)));
    } else if (ent.isFile()) {
      out.push(full);
    }
  }
  return out;
}

/** Quét nhanh toàn bộ ảnh RAW/JPG (cả thư mục con) kèm hướng EXIF, sidecar JPG & XMP rating có sẵn. */
export async function scanFolderForCulling(dirPath: string): Promise<CullScanResult> {
  if (!dirPath || !fs.existsSync(dirPath)) {
    return { ok: false, dirPath, items: [], error: 'Thư mục không tồn tại.' };
  }

  try {
    const allPaths = await collectFilesRecursive(dirPath);
    const fileMap = new Map<string, string>(); // key: dir + '|' + lowercase name
    const rawFiles: string[] = [];
    const stdImages: string[] = [];

    for (const full of allPaths) {
      const lowerName = path.basename(full).toLowerCase();
      const dirKey = path.dirname(full).toLowerCase();
      fileMap.set(`${dirKey}|${lowerName}`, full);
      const dotExt = dotExtOf(full);
      if (RAW_EXT_SET.has(dotExt)) rawFiles.push(full);
      else if (PHOTO_EXT_SET.has(dotExt)) stdImages.push(full);
    }

    const rawStems = new Set(
      rawFiles.map((p) => `${path.dirname(p).toLowerCase()}|${path.basename(stemOf(p)).toLowerCase()}`)
    );
    const savedMeta = await readFolderMeta(dirPath);

    const buildItem = async (filePath: string, isRaw: boolean): Promise<CullItem> => {
      const [st, exifQuick] = await Promise.all([
        fsp.stat(filePath),
        exifr.parse(filePath, ['Orientation', 'DateTimeOriginal', 'CreateDate']).catch(() => null) as Promise<{
          Orientation?: number;
          DateTimeOriginal?: Date | string;
          CreateDate?: Date | string;
        } | null>,
      ]);
      const rawOrientation = exifQuick?.Orientation;
      const rawDate = exifQuick?.DateTimeOriginal || exifQuick?.CreateDate;
      const parsedTaken = rawDate instanceof Date ? rawDate.getTime() : typeof rawDate === 'string' ? Date.parse(rawDate) : NaN;
      const originalTakenAtMs = Number.isFinite(parsedTaken) && parsedTaken > 0 ? parsedTaken : st.mtimeMs;

      const baseName = path.basename(filePath);
      const dirKey = path.dirname(filePath).toLowerCase();
      const stemLower = path.basename(stemOf(filePath)).toLowerCase();

      const sidecarJpgPath = isRaw
        ? fileMap.get(`${dirKey}|${stemLower}.jpg`) || fileMap.get(`${dirKey}|${stemLower}.jpeg`)
        : undefined;
      const xmpPath =
        fileMap.get(`${dirKey}|${stemLower}.xmp`) || fileMap.get(`${dirKey}|${baseName.toLowerCase()}.xmp`);
      const xmpData = xmpPath ? await readXmpSidecar(xmpPath) : {};
      const cached = savedMeta[relMetaKey(dirPath, filePath)] || savedMeta[baseName] || savedMeta[filePath];

      let orientation = typeof rawOrientation === 'number' && rawOrientation >= 1 && rawOrientation <= 8 ? rawOrientation : 1;
      if (orientation === 1 && sidecarJpgPath) {
        const jpgOri = await exifr.orientation(sidecarJpgPath).catch(() => undefined);
        if (typeof jpgOri === 'number' && jpgOri >= 1 && jpgOri <= 8) orientation = jpgOri;
      }

      const takenAtMs = typeof cached?.takenAtOverrideMs === 'number' && cached.takenAtOverrideMs > 0
        ? cached.takenAtOverrideMs
        : originalTakenAtMs;

      return {
        path: filePath,
        name: baseName,
        ext: extOf(filePath),
        isRaw,
        sizeBytes: st.size,
        mtimeMs: st.mtimeMs,
        takenAtMs,
        originalTakenAtMs,
        takenAtOverrideMs: cached?.takenAtOverrideMs,
        sidecarJpgPath,
        hasXmp: Boolean(xmpPath),
        orientation,
        rating: xmpData.rating ?? cached?.rating ?? 0,
        label: xmpData.label ?? cached?.label ?? null,
        flag: cached?.flag ?? 'none',
      };
    };

    const targets: Array<{ path: string; isRaw: boolean }> = [
      ...rawFiles.map((p) => ({ path: p, isRaw: true })),
      ...stdImages
        .filter((img) => {
          const key = `${path.dirname(img).toLowerCase()}|${path.basename(stemOf(img)).toLowerCase()}`;
          return !rawStems.has(key);
        })
        .map((p) => ({ path: p, isRaw: false })),
    ];

    // Xử lý theo batch song song 16 file để quét 1000 ảnh nhanh hơn ~5 lần
    const items: CullItem[] = [];
    const BATCH = 16;
    for (let i = 0; i < targets.length; i += BATCH) {
      const slice = targets.slice(i, i + BATCH);
      const built = await Promise.all(slice.map((t) => buildItem(t.path, t.isRaw)));
      items.push(...built);
    }

    items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return { ok: true, dirPath, items };
  } catch (err) {
    return { ok: false, dirPath, items: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * v2.5.19: Trả về đường dẫn file ảnh chất lượng chuẩn (~1600px) cho Apple Vision Native CLI.
 * - Ảnh chuẩn (JPG/PNG/HEIC/WebP/TIFF): trả thẳng sourcePath vì tahy-vision-cli tự xoay EXIF bằng CGImageSourceCreateThumbnailWithTransform (0ms, không bao giờ trả null với ảnh dọc!).
 * - Ảnh RAW (.ARW/.CR3/.NEF/.DNG...): ưu tiên sidecar JPG -> cache preview -> trích xuất embedded JPEG ghi ra đĩa -> fallback sourcePath (macOS CGImageSource đọc trực tiếp RAW).
 */
export async function ensureCullPreviewFilePath(
  req: Omit<CullPreviewRequest, 'quality'> & { quality?: 'thumb' | 'fit' | 'loupe' | 'zoom' }
): Promise<string | null> {
  try {
    const sourcePath = req.sidecarJpgPath && fs.existsSync(req.sidecarJpgPath) ? req.sidecarJpgPath : req.filePath;
    if (!sourcePath || !fs.existsSync(sourcePath)) return null;
    const ext = extOf(sourcePath);
    if (ext === 'jpg' || ext === 'jpeg' || ext === 'png' || ext === 'heic' || ext === 'webp' || ext === 'tif' || ext === 'tiff') {
      return sourcePath;
    }
    const st = await fsp.stat(sourcePath);
    const tier = req.quality === 'thumb' ? 'thumb' : req.quality === 'zoom' ? 'zoom' : 'fit';
    const key = `${cacheKey(sourcePath, st.size, st.mtimeMs)}-${tier}`;
    if (previewCacheDir) {
      const cachedFile = path.join(previewCacheDir, `${key}.jpg`);
      if (fs.existsSync(cachedFile)) return cachedFile;
      const buf = await getCullPreviewBuffer(req);
      if (buf && buf.length > 0) {
        if (!fs.existsSync(cachedFile)) {
          await fsp.mkdir(previewCacheDir, { recursive: true }).catch(() => {});
          await fsp.writeFile(cachedFile, buf).catch(() => {});
        }
        if (fs.existsSync(cachedFile)) return cachedFile;
      }
    }
    // Last-resort fallback: macOS CoreGraphics/ImageIO trong tahy-vision-cli tự giải mã trực tiếp file RAW
    return sourcePath;
  } catch {
    return req.filePath && fs.existsSync(req.filePath) ? req.filePath : null;
  }
}

/** Format timestamp (ms) sang chuẩn ISO local Lightroom XMP: YYYY-MM-DDTHH:mm:ss */
function formatXmpDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function updateXmpDateTimeXml(existingXml: string | null, isoDate: string): string {
  if (existingXml && existingXml.includes('<rdf:Description')) {
    let xml = existingXml;
    if (!/xmlns:exif\s*=/.test(xml)) {
      xml = insertAttrIntoRdfDescription(xml, 'xmlns:exif="http://ns.adobe.com/exif/1.0/"');
    }
    if (!/xmlns:xmp\s*=/.test(xml)) {
      xml = insertAttrIntoRdfDescription(xml, 'xmlns:xmp="http://ns.adobe.com/xap/1.0/"');
    }
    if (/exif:DateTimeOriginal="[^"]*"/.test(xml)) {
      xml = xml.replace(/exif:DateTimeOriginal="[^"]*"/, `exif:DateTimeOriginal="${isoDate}"`);
    } else {
      xml = insertAttrIntoRdfDescription(xml, `exif:DateTimeOriginal="${isoDate}"`);
    }
    if (/xmp:CreateDate="[^"]*"/.test(xml)) {
      xml = xml.replace(/xmp:CreateDate="[^"]*"/, `xmp:CreateDate="${isoDate}"`);
    } else {
      xml = insertAttrIntoRdfDescription(xml, `xmp:CreateDate="${isoDate}"`);
    }
    return xml;
  }
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
   xmlns:xmp="http://ns.adobe.com/xap/1.0/"
   xmlns:exif="http://ns.adobe.com/exif/1.0/"
   exif:DateTimeOriginal="${isoDate}"
   xmp:CreateDate="${isoDate}"/>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;
}

/**
 * v2.0.0: Đồng bộ giờ chụp (Timecode) an toàn tuyệt đối:
 * Chỉ ghi exif:DateTimeOriginal & xmp:CreateDate vào file sidecar .xmp + lưu cull-meta.
 * TUYỆT ĐỐI KHÔNG chỉnh sửa hay chạm vào file RAW/JPG gốc.
 */
export async function applyCullTimecodeShift(req: {
  dirPath: string;
  entries: Array<{ filePath: string; newTakenAtMs: number; originalTakenAtMs: number }>;
  resetToOriginal?: boolean;
}): Promise<{ ok: boolean; updated: number; error?: string }> {
  try {
    const dir = req.dirPath;
    const map = dir ? await readFolderMeta(dir) : {};
    let updated = 0;

    for (const item of req.entries) {
      const targetMs = req.resetToOriginal ? item.originalTakenAtMs : item.newTakenAtMs;
      if (dir) {
        const key = relMetaKey(dir, item.filePath);
        const prev = map[key] || { rating: 0, label: null, flag: 'none' as const };
        map[key] = {
          ...prev,
          takenAtOverrideMs: req.resetToOriginal ? undefined : targetMs,
        };
      }
      if (item.filePath && fs.existsSync(item.filePath)) {
        const xmpPath = `${stemOf(item.filePath)}.xmp`;
        let existing: string | null = null;
        try {
          existing = await fsp.readFile(xmpPath, 'utf8');
        } catch {
          existing = null;
        }
        const nextXml = updateXmpDateTimeXml(existing, formatXmpDateTime(targetMs));
        await fsp.writeFile(xmpPath, nextXml, 'utf8');
      }
      updated++;
    }

    if (dir) await writeFolderMeta(dir, map);
    return { ok: true, updated };
  } catch (err) {
    return { ok: false, updated: 0, error: errorMessage(err) };
  }
}

/**
 * v2.1.7: Trả về raw JPEG Buffer (Zero-Copy cho custom protocol `tahy-cull://`, KHÔNG Base64 IPC).
 * 3 tầng độ phân giải:
 * - `thumb`: max 300px, q75 (~15-25KB) cho Filmstrip / Grid.
 * - `fit` (mặc định / `loupe`): max 1600px, q82 (~150-250KB, decode ~3-5ms) cho Loupe Fit.
 * - `zoom`: ĐỘ PHÂN GIẢI GỐC THẬT (Full-Res sensor >= 4800px / 7008×4672):
 *   + Ưu tiên 1: file JPG sidecar cùng tên nếu chụp RAW+JPG (<20ms).
 *   + Ưu tiên 2: decode RAW cảm biến thật qua macOS hardware ImageIO (`sips`, không cắt embedded 1616px),
 *     lưu cache riêng `loupe-fullres/` (LRU 1.5GB, atomic write), hỗ trợ hủy ngay qua AbortSignal khi đổi ảnh!
 */
export async function getCullPreviewBuffer(
  req: Omit<CullPreviewRequest, 'quality'> & { quality?: 'thumb' | 'fit' | 'loupe' | 'zoom'; signal?: AbortSignal; background?: boolean }
): Promise<Buffer | null> {
  if (req.signal?.aborted) return null;
  const tier: 'thumb' | 'fit' | 'zoom' =
    req.quality === 'thumb' ? 'thumb' : req.quality === 'zoom' ? 'zoom' : 'fit';
  const maxPx = tier === 'thumb' ? 300 : tier === 'fit' ? 1600 : 0;
  const jpegQ = tier === 'thumb' ? 75 : tier === 'fit' ? 82 : 95;
  const priority = req.background ? 1 : tier === 'thumb' ? 50 : 100;

  // Ở tier 'zoom', tự động tìm cả sidecar JPG trùng tên (RAW+JPG) nếu chưa truyền sẵn
  const siblingJpg = tier === 'zoom' ? findSiblingFullResJpg(req.filePath, req.sidecarJpgPath) : null;
  const sourcePath =
    siblingJpg || (req.sidecarJpgPath && fs.existsSync(req.sidecarJpgPath) ? req.sidecarJpgPath : req.filePath);
  if (!sourcePath) return null;

  let st: fs.Stats;
  try {
    st = await fsp.stat(sourcePath);
  } catch {
    return null;
  }

  const keyPrefix = tier === 'zoom' ? 'v219_fullres' : 'v2527_hd2560';
  const key = `${createHash('sha1').update(`${keyPrefix}|${sourcePath}|${st.size}|${Math.floor(st.mtimeMs)}`).digest('hex')}-${tier}`;
  const targetCacheDir = tier === 'zoom' ? fullResCacheDir || previewCacheDir : previewCacheDir;
  const cachedFile = targetCacheDir ? path.join(targetCacheDir, `${key}.jpg`) : '';

  // v2.5.27 Fast-path 0: RAM LRU cache hit (<0.2ms, 0 disk I/O!)
  if (!req.forceRegenerate && tier !== 'thumb') {
    const ramHit = getRamCachedPreview(key);
    if (ramHit) return ramHit;
  }

  const srcExt = extOf(sourcePath);
  // v2.5.28 Fast-path 1: File JPG/JPEG/PNG ở CẢ 'fit' LẪN 'zoom' -> LUÔN trả 100% ĐỘ PHÂN GIẢI GỐC (<1ms, KHÔNG thu nhỏ làm mờ/bể hình!)
  if (!req.forceRegenerate && (srcExt === 'jpg' || srcExt === 'jpeg' || srcExt === 'png') && (tier === 'fit' || tier === 'zoom')) {
    const rawBuf = await fsp.readFile(sourcePath).catch(() => null);
    if (isValidJpegBuffer(rawBuf) || isValidPngBuffer(rawBuf)) {
      setRamCachedPreview(key, rawBuf);
      return rawBuf;
    }
  }

  // Fast-path 2: Disk cache hit -> đọc trực tiếp (~0.5ms). Tự dọn nếu file cache fit bị mờ (< 800px)!
  if (!req.forceRegenerate && cachedFile && fs.existsSync(cachedFile)) {
    const buf = await fsp.readFile(cachedFile).catch(() => null);
    if (isValidJpegBuffer(buf)) {
      const dims = tier === 'fit' ? getJpegDimensions(buf) : null;
      if (tier !== 'fit' || !dims || Math.max(dims.width, dims.height) >= 800) {
        if (tier !== 'thumb') setRamCachedPreview(key, buf);
        if (tier === 'zoom') {
          const now = new Date();
          void fsp.utimes(cachedFile, now, now).catch(() => {});
        }
        return buf;
      }
    }
    await fsp.unlink(cachedFile).catch(() => {});
  }

  const dedupKey = `${sourcePath}|${tier}`;
  if (!req.forceRegenerate) {
    const existing = inflightPreviews.get(dedupKey);
    if (existing) return existing;
  }

  const taskRunner = async (): Promise<Buffer | null> => {
    try {
      if (req.signal?.aborted) return null;
      const ext = extOf(sourcePath);

      // Đọc EXIF Orientation (0x0112) trực tiếp từ file RAW/JPG gốc
      let rawOri = await exifr.orientation(req.filePath).catch(() => undefined);
      if (typeof rawOri !== 'number' || rawOri < 1 || rawOri > 8) {
        rawOri = await exifr.orientation(sourcePath).catch(() => 1);
      }
      const ori = typeof rawOri === 'number' && rawOri >= 1 && rawOri <= 8 ? rawOri : 1;
      const needsBake = ori === 6 || ori === 8 || ori === 3;

      // JPG/JPEG/PNG đứng thẳng ở tier 'zoom': trả thẳng file gốc 100% full-res (KHÔNG chạy bộ decode RAW lên file JPG/PNG!)
      if (!req.forceRegenerate && (ext === 'jpg' || ext === 'jpeg' || ext === 'png') && !needsBake && tier === 'zoom') {
        const buf = await fsp.readFile(sourcePath).catch(() => null);
        if (isValidJpegBuffer(buf) || isValidPngBuffer(buf)) return buf;
      }

      if (targetCacheDir) {
        if (req.forceRegenerate && cachedFile && fs.existsSync(cachedFile)) {
          await fsp.unlink(cachedFile).catch(() => {});
        }
        await fsp.mkdir(targetCacheDir, { recursive: true });
      }

      let outBuf: Buffer | null = null;

      // 0) TIER 'zoom' cho file RAW thuần (.ARW/.CR3/.NEF/.RAF/.DNG): DECODE ĐỘ PHÂN GIẢI CẢM BIẾN GỐC THẬT!
      // Tuyệt đối KHÔNG lấy embedded preview 1616x1080 cho zoom > 105%.
      if (tier === 'zoom' && RAW_EXT_SET.has(dotExtOf(sourcePath))) {
        const fullBuf = await decodeFullResRawWithMacOs(sourcePath, req.signal);
        if (req.signal?.aborted) return null;
        if (isValidJpegBuffer(fullBuf)) {
          outBuf = fullBuf;
        }
      }

      // 0b) forceRegenerate trên macOS -> ưu tiên sips/qlmanage để cứu file RAW hỏng cache
      if (!outBuf && req.forceRegenerate) {
        const macBuf = await extractWithMacOsFallback(sourcePath, maxPx || 2560);
        if (isValidJpegBuffer(macBuf)) outBuf = macBuf;
      }

      // 1) Ảnh JPG/JPEG ở tier 'thumb': resize nhanh xuống 300px cho Filmstrip
      if (!outBuf && tier === 'thumb' && (ext === 'jpg' || ext === 'jpeg')) {
        const origBuf = await fsp.readFile(sourcePath).catch(() => null);
        if (isValidJpegBuffer(origBuf)) {
          outBuf = bakeAndResizeJpeg(origBuf, ori, maxPx, jpegQ);
        }
      }

      // 2) Thumbnail siêu nhanh cho filmstrip từ EXIF thumbnail (chỉ vài chục KB, ~1ms)
      if (!outBuf && tier === 'thumb') {
        try {
          const tb = await exifr.thumbnail(sourcePath);
          if (tb && tb.length > 1024) {
            const cand = bakeAndResizeJpeg(Buffer.from(tb), ori, maxPx, jpegQ);
            if (isValidJpegBuffer(cand)) outBuf = cand;
          }
        } catch {
          // fallback below
        }
      }

      // 3) Pure Node.js Embedded JPEG extraction cho RAW ở tier 'thumb' và 'fit' (4MB -> 16MB async, chọn JPEG >= 1000px!)
      if (!outBuf && tier !== 'zoom' && RAW_EXT_SET.has(dotExtOf(sourcePath))) {
        const minEdge = tier === 'thumb' ? 160 : MIN_FIT_LONG_EDGE;
        const rawExtracted = await extractEmbeddedJpegFromRawFile(sourcePath, st.size, minEdge);
        if (rawExtracted && isValidJpegBuffer(rawExtracted.buf)) {
          const longEdge = Math.max(rawExtracted.width, rawExtracted.height);
          // Zero re-encode cho ảnh ngang Orientation=1 cỡ 1616×1080 (~2-4ms/ảnh!)
          if (tier === 'fit' && !needsBake && longEdge <= 1700) {
            outBuf = rawExtracted.buf;
          } else {
            const baked = bakeAndResizeJpeg(rawExtracted.buf, ori, maxPx, jpegQ);
            if (isValidJpegBuffer(baked)) outBuf = baked;
          }
        }
      }

      // 4) Fallback macOS sips / qlmanage (chỉ dùng cho HEIC/PNG/RAW đặc biệt không có embedded JPEG)
      if (!isValidJpegBuffer(outBuf) && !req.signal?.aborted) {
        const macBuf = await extractWithMacOsFallback(sourcePath, maxPx || 4800);
        if (isValidJpegBuffer(macBuf)) outBuf = macBuf;
      }

      // 5) Fallback cuối cùng sang ffmpeg-static
      if (!isValidJpegBuffer(outBuf) && cachedFile && !req.signal?.aborted) {
        const tmpFf = `${cachedFile}.ff.${process.pid}.${Date.now()}.jpg`;
        const ok = await extractImageThumb(sourcePath, tmpFf, { width: maxPx || 4800, quality: tier === 'thumb' ? 6 : 2 });
        if (ok && fs.existsSync(tmpFf)) {
          const ffBuf = await fsp.readFile(tmpFf).catch(() => null);
          await fsp.unlink(tmpFf).catch(() => {});
          if (isValidJpegBuffer(ffBuf)) {
            outBuf = bakeAndResizeJpeg(ffBuf, ori, maxPx, jpegQ);
          }
        }
      }

      if (isValidJpegBuffer(outBuf)) {
        if (tier !== 'thumb') setRamCachedPreview(key, outBuf);
        if (cachedFile) {
          void atomicWriteJpeg(cachedFile, outBuf);
          if (tier === 'zoom' && targetCacheDir) {
            void pruneFullResCacheIfNeeded(targetCacheDir);
          }
        }
        return outBuf;
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightPreviews.delete(dedupKey);
    }
  };
  const job = tier === 'thumb' ? scheduleThumbTask(taskRunner) : schedulePreviewTask(priority, taskRunner);

  inflightPreviews.set(dedupKey, job);
  return job;
}

/** Wrapper tương thích ngược trả Base64 (chỉ còn dùng cho Mobile Remote / unit tests). */
export async function getCullPreview(req: CullPreviewRequest): Promise<string | null> {
  const buf = await getCullPreviewBuffer(req);
  return buf ? `data:image/jpeg;base64,${buf.toString('base64')}` : null;
}

// === v2.2.3: Full-Folder Background Pre-Extractor (10 luồng song song + Hàng đợi ưu tiên động) ===
let activePreExtractJobId = 0;
let preExtractFocusIndex = 0;

export function updatePreExtractFocus(index: number): { ok: boolean } {
  if (Number.isFinite(index) && index >= 0) {
    preExtractFocusIndex = Math.floor(index);
  }
  return { ok: true };
}

export function cancelFullFolderPreExtract(): { ok: boolean } {
  activePreExtractJobId++;
  return { ok: true };
}

/**
 * Trích xuất trước 100% ảnh nét 1616×1080 của toàn bộ thư mục vào cache đĩa (~2-4ms/ảnh × 10 luồng).
 * Hàng đợi ưu tiên động:
 * - Mức #1: ảnh đang xem `focusIndex` và cửa sổ `+1..+30` phía trước (cập nhật ngay khi người dùng nhảy cóc!).
 * - Mức #2: quét cuốn chiếu hết 100% ảnh còn lại trong thư mục.
 */
export function startFullFolderPreExtract(
  sender: WebContents,
  req: { dirPath: string; items: Array<{ path: string; sidecarJpgPath?: string }>; focusIndex?: number }
): { ok: boolean; jobId: number } {
  const jobId = ++activePreExtractJobId;
  const { dirPath, items } = req;
  preExtractFocusIndex = Math.max(0, Math.min((items?.length || 1) - 1, req.focusIndex ?? 0));
  if (!dirPath || !Array.isArray(items) || items.length === 0) {
    return { ok: true, jobId };
  }

  void (async () => {
    const total = items.length;
    const processed = new Uint8Array(total); // 0 = chưa làm, 1 = đang làm/đã xong
    let doneCount = 0;
    let lastEmit = 0;

    const emit = (force = false) => {
      if (jobId !== activePreExtractJobId || sender.isDestroyed()) return;
      const now = Date.now();
      if (!force && now - lastEmit < 120) return;
      lastEmit = now;
      sender.send(IPC_EVENTS.cullPreExtractProgress, { jobId, dirPath, done: doneCount, total });
    };

    const pickNextIndex = (): number => {
      const f = Math.max(0, Math.min(total - 1, preExtractFocusIndex));
      // Ưu tiên #1: cửa sổ [f .. f + 30]
      const endWin = Math.min(total - 1, f + 30);
      for (let i = f; i <= endWin; i++) {
        if (processed[i] === 0) {
          processed[i] = 1;
          return i;
        }
      }
      // Ưu tiên #1b: 4 ảnh ngay phía sau f
      const startBack = Math.max(0, f - 4);
      for (let i = f - 1; i >= startBack; i--) {
        if (processed[i] === 0) {
          processed[i] = 1;
          return i;
        }
      }
      // Ưu tiên #2: cuốn chiếu toàn bộ ảnh còn lại tới 100%
      for (let i = 0; i < total; i++) {
        if (processed[i] === 0) {
          processed[i] = 1;
          return i;
        }
      }
      return -1;
    };

    emit(true);

    const CONCURRENCY = 8;
    const worker = async () => {
      while (jobId === activePreExtractJobId) {
        const idx = pickNextIndex();
        if (idx < 0) break;
        const it = items[idx];
        await getCullPreviewBuffer({
          filePath: it.path,
          sidecarJpgPath: it.sidecarJpgPath,
          quality: 'fit',
          background: true,
        }).catch(() => null);
        if (jobId !== activePreExtractJobId) break;
        doneCount++;
        emit(doneCount >= total);
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, () => worker()));
    if (jobId === activePreExtractJobId) {
      doneCount = total;
      emit(true);
    }
  })();

  return { ok: true, jobId };
}

/** Lưu đánh giá sao, cờ Pick/Reject & ghi file .xmp sidecar chuẩn Adobe Lightroom. */
export async function saveCullMetadata(req: CullSaveXmpRequest): Promise<CullSaveXmpResult> {
  try {
    const dir = req.dirPath;
    const map = await readFolderMeta(dir);
    let xmpWritten = 0;

    for (const entry of req.entries) {
      const key = relMetaKey(dir, entry.filePath);
      map[key] = {
        rating: entry.rating,
        label: entry.label,
        flag: entry.flag,
      };

      if (req.writeXmp) {
        const xmpPath = `${stemOf(entry.filePath)}.xmp`;
        let existing: string | null = null;
        try {
          existing = await fsp.readFile(xmpPath, 'utf8');
        } catch {
          existing = null;
        }
        const nextXml = buildOrUpdateXmpXml(existing, entry.rating, entry.label);
        await fsp.writeFile(xmpPath, nextXml, 'utf8');
        xmpWritten++;
      }
    }

    await writeFolderMeta(dir, map);
    return {
      ok: true,
      updatedCount: req.entries.length,
      xmpWritten,
      message: req.writeXmp
        ? `Đã lưu đánh giá & ghi ${xmpWritten} file .xmp chuẩn Lightroom.`
        : `Đã lưu đánh giá cho ${req.entries.length} ảnh.`,
    };
  } catch (err) {
    return {
      ok: false,
      updatedCount: 0,
      xmpWritten: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Copy các ảnh đã lọc (kèm .xmp sidecar & .jpg cặp đôi nếu có) sang thư mục 01_SELECTS để import Lightroom gọn nhẹ. */
export async function copyCullSelects(req: CullCopySelectsRequest): Promise<CullCopySelectsResult> {
  if (!req.filePaths.length) {
    return { ok: false, copiedCount: 0, destDir: '', error: 'Chưa có ảnh nào khớp bộ lọc để copy.' };
  }
  const destDir = req.destDir || path.join(req.sourceDir, '01_SELECTS');
  try {
    await fsp.mkdir(destDir, { recursive: true });
    let copiedCount = 0;
    for (const fp of req.filePaths) {
      // Giữ cấu trúc thư mục con nếu trùng tên file giữa các thẻ/thư mục con
      const base = path.basename(fp);
      let destStem = path.join(destDir, path.basename(stemOf(fp)));
      let target = path.join(destDir, base);
      if (fs.existsSync(target)) {
        const relParent = path.relative(req.sourceDir, path.dirname(fp));
        if (relParent && !relParent.startsWith('..')) {
          const prefix = relParent.replace(/[\\/]+/g, '_');
          destStem = path.join(destDir, `${prefix}_${path.basename(stemOf(fp))}`);
          target = `${destStem}${path.extname(fp)}`;
        }
      }
      if (!fs.existsSync(target)) {
        await fsp.copyFile(fp, target);
        copiedCount++;
      }
      // Copy kèm .xmp sidecar (để Lightroom nhận sẵn số sao & màu)
      const xmpSrc = `${stemOf(fp)}.xmp`;
      if (fs.existsSync(xmpSrc)) {
        await fsp.copyFile(xmpSrc, `${destStem}.xmp`);
      }
      // Copy kèm .jpg cặp đôi nếu có
      for (const jpgExt of ['.jpg', '.JPG', '.jpeg', '.JPEG']) {
        const jpgSrc = `${stemOf(fp)}${jpgExt}`;
        if (jpgSrc !== fp && fs.existsSync(jpgSrc)) {
          const jpgTarget = `${destStem}${jpgExt}`;
          if (!fs.existsSync(jpgTarget)) await fsp.copyFile(jpgSrc, jpgTarget);
          break;
        }
      }
    }
    return {
      ok: true,
      copiedCount,
      destDir,
      message: `Đã copy ${copiedCount} ảnh (+ file .xmp) sang "${destDir}". Import thẳng thư mục này vào Lightroom!`,
    };
  } catch (err) {
    return {
      ok: false,
      copiedCount: 0,
      destDir,
      error: errorMessage(err),
    };
  }
}

export function isSupportedCullFile(filePath: string): boolean {
  return IMAGE_EXT_SET.has(dotExtOf(filePath));
}

/** Xóa toàn bộ thư mục cache ảnh preview (giải phóng dung lượng tạm trên ổ hệ thống). */
export async function clearCullPreviewCache(): Promise<{ ok: boolean; freedBytes: number; deletedFiles: number }> {
  if (!previewCacheDir) return { ok: true, freedBytes: 0, deletedFiles: 0 };
  let freedBytes = 0;
  let deletedFiles = 0;
  try {
    const entries = await fsp.readdir(previewCacheDir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const fp = path.join(previewCacheDir, ent.name);
      try {
        const st = await fsp.stat(fp);
        freedBytes += st.size;
        await fsp.unlink(fp);
        deletedFiles++;
      } catch {
        // ignore single file errors
      }
    }
    return { ok: true, freedBytes, deletedFiles };
  } catch {
    return { ok: false, freedBytes, deletedFiles };
  }
}
