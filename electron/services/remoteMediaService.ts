import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import exifr from 'exifr';
import { ffmpegPath } from '../lib/thumbnail';
import { RAW_EXT_SET } from '../shared/mediaExtensions';
import { getCullPreview } from './cullingService';

const execFileAsync = promisify(execFile);

let mobileCacheDir = '';
const mobileMemLru = new Map<string, Buffer>();
const MOBILE_MEM_LRU_MAX = 64;
const DIRECT_JPG_MAX_BYTES = 2.5 * 1024 * 1024; // JPG < 2.5MB trả thẳng file gốc, không nén lại

function memLruGet(key: string): Buffer | null {
  const hit = mobileMemLru.get(key);
  if (!hit) return null;
  mobileMemLru.delete(key);
  mobileMemLru.set(key, hit);
  return hit;
}

function memLruSet(key: string, buf: Buffer) {
  if (mobileMemLru.has(key)) mobileMemLru.delete(key);
  mobileMemLru.set(key, buf);
  if (mobileMemLru.size > MOBILE_MEM_LRU_MAX) {
    const oldest = mobileMemLru.keys().next().value;
    if (oldest) mobileMemLru.delete(oldest);
  }
}

export function initRemoteMediaService(userDataDir: string) {
  mobileCacheDir = path.join(userDataDir, 'mobile-previews');
}

// Hậu tố _v3_sharp để làm mới cache preview sắc nét (w1920 / embedded RAW gốc không nén lại)
function cacheKeyString(filePath: string, size: number, mtimeMs: number, variant: string): string {
  return `${filePath}|${size}|${Math.floor(mtimeMs)}|${variant}_v4_upright`;
}

function cacheFilePath(filePath: string, size: number, mtimeMs: number, variant: string): string {
  const hash = createHash('sha1').update(cacheKeyString(filePath, size, mtimeMs, variant)).digest('hex');
  return path.join(mobileCacheDir, `${hash}.jpg`);
}

/** Đọc EXIF Orientation (1..8) từ file gốc RAW/JPG để xoay vật lý đúng chiều đứng (#4). */
async function readExifOrientation(filePath: string): Promise<number> {
  try {
    const orient = await exifr.orientation(filePath);
    if (typeof orient === 'number' && orient >= 1 && orient <= 8) return orient;
  } catch {
    // ignore
  }
  return 1;
}

function orientationToDegrees(orientation: number): number {
  if (orientation === 6) return 90;
  if (orientation === 8) return 270;
  if (orientation === 3) return 180;
  return 0;
}

function degreesToFfmpegTranspose(deg: number): string {
  if (deg === 90) return 'transpose=1';
  if (deg === 270) return 'transpose=2';
  if (deg === 180) return 'transpose=1,transpose=1';
  return '';
}

async function compressWithSips(
  inputPath: string,
  outputPath: string,
  maxPx: number,
  quality: number,
  rotateDeg = 0
): Promise<boolean> {
  if (process.platform !== 'darwin') return false;
  try {
    const args: string[] = ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality)];
    if (maxPx > 0) args.push('-Z', String(maxPx));
    if (rotateDeg > 0) args.push('-r', String(rotateDeg));
    args.push(inputPath, '--out', outputPath);
    await execFileAsync('sips', args, { timeout: 15_000 });
    return fs.existsSync(outputPath) && (await fsp.stat(outputPath)).size > 0;
  } catch {
    return false;
  }
}

async function compressWithFfmpeg(
  inputPath: string,
  outputPath: string,
  maxPx: number,
  qScale: number,
  opts?: { watermarkText?: string; rotateDeg?: number }
): Promise<boolean> {
  if (!ffmpegPath) return false;
  const filters: string[] = [];
  if (opts?.rotateDeg) {
    const tr = degreesToFfmpegTranspose(opts.rotateDeg);
    if (tr) filters.push(tr);
  }
  if (maxPx > 0) {
    filters.push(`scale='if(gt(iw,ih),min(${maxPx},iw),-2)':'if(gt(iw,ih),-2,min(${maxPx},ih))'`);
  }
  if (opts?.watermarkText) {
    // Watermark mảnh, mờ nhẹ tinh tế (~20% opacity), đặt gọn góc dưới phải không che mặt (#2)
    const safe = opts.watermarkText.replace(/[:'\\]/g, '');
    const fontCandidate =
      process.platform === 'darwin'
        ? '/System/Library/Fonts/Helvetica.ttc'
        : process.platform === 'win32'
        ? 'C\\:/Windows/Fonts/arial.ttf'
        : '';
    const fontArg = fontCandidate && fs.existsSync(fontCandidate.replace(/\\:/g, ':')) ? `:fontfile='${fontCandidate}'` : '';
    filters.push(
      `drawtext=text='${safe}'${fontArg}:fontsize=h/38:fontcolor=white@0.22:shadowcolor=black@0.25:shadowx=1:shadowy=1:x=w-tw-32:y=h-th-26`
    );
  }
  const vfArgs = filters.length > 0 ? ['-vf', filters.join(',')] : [];
  try {
    await execFileAsync(
      ffmpegPath,
      ['-hide_banner', '-loglevel', 'error', '-i', inputPath, '-vframes', '1', ...vfArgs, '-q:v', String(qScale), '-y', outputPath],
      { windowsHide: true, timeout: 30_000 }
    );
    return fs.existsSync(outputPath) && (await fsp.stat(outputPath)).size > 0;
  } catch {
    if (opts?.watermarkText) {
      return compressWithFfmpeg(inputPath, outputPath, maxPx, qScale, { rotateDeg: opts.rotateDeg });
    }
    return false;
  }
}

/**
 * Preview JPEG sắc nét & tốc độ cao cho Mobile Remote (`Lọc ảnh`) & Local Gallery:
 * - cover: max 400px, quality 78
 * - thumb (Lưới): max 800px, quality 82 (lưới sắc nét, không vỡ)
 * - loupe (Xem từng tấm / Soi nét):
 *   + RAW (.ARW/.CR3/.NEF...): trích xuất embedded JPEG LỚN NHẤT (vd 1616×1080 Sony A7IV),
 *     trả thẳng buffer KHÔNG resize nhỏ & KHÔNG nén lại (chỉ xoay vật lý nếu ảnh đứng chưa có EXIF rotation).
 *   + JPG < 2.5MB: trả thẳng file gốc 100% nguyên bản (0 tốn CPU, nét căng).
 *   + JPG >= 2.5MB: resize giữ >= 1920px (max 1920px) ở JPEG quality 90.
 * - Có RAM LRU cache (64 ảnh) + disk cache để bấm qua lại gần như tức thì.
 */
export async function getMobileCompressedPreview(
  filePath: string,
  quality: 'scrub' | 'cover' | 'thumb' | 'loupe' | 'download'
): Promise<Buffer | null> {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const st = await fsp.stat(filePath);
    if (!st.isFile() || st.size === 0) return null;

    const memKey = cacheKeyString(filePath, st.size, st.mtimeMs, quality);
    const memHit = memLruGet(memKey);
    if (memHit) return memHit;

    const ext = path.extname(filePath).toLowerCase();
    const isRaw = RAW_EXT_SET.has(ext);
    const isJpg = ext === '.jpg' || ext === '.jpeg';

    // 1) JPG < 2.5MB cho loupe -> trả thẳng file gốc 100% nguyên bản (không nén lại, không làm mềm ảnh)
    if (quality === 'loupe' && isJpg && st.size < DIRECT_JPG_MAX_BYTES) {
      const origBuf = await fsp.readFile(filePath);
      if (origBuf.length > 0) {
        memLruSet(memKey, origBuf);
        return origBuf;
      }
    }

    if (mobileCacheDir) {
      await fsp.mkdir(mobileCacheDir, { recursive: true });
      const cached = cacheFilePath(filePath, st.size, st.mtimeMs, quality);
      if (fs.existsSync(cached)) {
        const buf = await fsp.readFile(cached);
        if (buf.length > 0) {
          memLruSet(memKey, buf);
          return buf;
        }
      }

      const maxPx =
        quality === 'scrub' ? 240 : quality === 'cover' ? 400 : quality === 'thumb' ? 800 : quality === 'loupe' ? 1920 : 2400;
      const jpegQuality =
        quality === 'scrub' ? 68 : quality === 'cover' ? 78 : quality === 'thumb' ? 82 : quality === 'loupe' ? 90 : 94;
      const ffmpegQ = quality === 'scrub' ? 8 : quality === 'cover' ? 5 : quality === 'thumb' ? 4 : 2;
      const origOrient = await readExifOrientation(filePath);
      const origDeg = orientationToDegrees(origOrient);

      let sourceForResize = filePath;
      let tempExtracted = '';
      let needRotateDeg = 0;

      if (isRaw) {
        // Trích xuất embedded JPEG LỚN NHẤT trong file RAW (vd 1616×1080 Sony A7IV — bỏ qua 160×120)
        const dataUrl = await getCullPreview({ filePath, quality: quality === 'scrub' || quality === 'cover' ? 'thumb' : 'loupe' });
        if (dataUrl && dataUrl.startsWith('data:image/')) {
          const rawBuf = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
          tempExtracted = `${cached}.tmp.jpg`;
          await fsp.writeFile(tempExtracted, rawBuf);
          const embOrient = await readExifOrientation(tempExtracted);
          needRotateDeg = embOrient === 1 ? origDeg : 0;

          // Với loupe RAW: trả THẲNG buffer embedded JPEG lớn nhất KHÔNG resize nhỏ, KHÔNG nén lại!
          if (quality === 'loupe' && needRotateDeg === 0) {
            await fsp.rename(tempExtracted, cached).catch(async () => {
              await fsp.writeFile(cached, rawBuf).catch(() => {});
              await fsp.unlink(tempExtracted).catch(() => {});
            });
            memLruSet(memKey, rawBuf);
            return rawBuf;
          }
          sourceForResize = tempExtracted;
        }
      } else {
        // JPG/PNG nặng (>= 2.5MB) hoặc thumb/cover: xoay vật lý thẳng đứng nếu cần
        needRotateDeg = origDeg;
      }

      // Khi RAW loupe cần xoay vật lý ảnh dọc -> giữ nguyên độ phân giải embedded gốc (maxPx = 0), quality 92
      const effectiveMaxPx = isRaw && quality === 'loupe' ? 0 : maxPx;
      const effectiveQ = isRaw && quality === 'loupe' ? 92 : jpegQuality;

      let ok = false;
      if (needRotateDeg > 0) {
        ok = await compressWithFfmpeg(sourceForResize, cached, effectiveMaxPx, ffmpegQ, { rotateDeg: needRotateDeg });
        if (!ok) ok = await compressWithSips(sourceForResize, cached, effectiveMaxPx, effectiveQ, needRotateDeg);
      } else {
        ok = await compressWithSips(sourceForResize, cached, effectiveMaxPx, effectiveQ, 0);
        if (!ok) ok = await compressWithFfmpeg(sourceForResize, cached, effectiveMaxPx, ffmpegQ);
      }

      if (tempExtracted) {
        await fsp.unlink(tempExtracted).catch(() => {});
      }
      if (ok && fs.existsSync(cached)) {
        const outBuf = await fsp.readFile(cached);
        if (outBuf.length > 0) {
          memLruSet(memKey, outBuf);
          return outBuf;
        }
      }
    }

    const fallbackUrl = await getCullPreview({ filePath, quality: quality === 'scrub' || quality === 'cover' ? 'thumb' : 'loupe' });
    if (fallbackUrl && fallbackUrl.startsWith('data:image/')) {
      const fb = Buffer.from(fallbackUrl.slice(fallbackUrl.indexOf(',') + 1), 'base64');
      memLruSet(memKey, fb);
      return fb;
    }
    return null;
  } catch {
    return null;
  }
}

export async function clearMobilePreviewCache(): Promise<{ freedBytes: number; deletedFiles: number }> {
  mobileMemLru.clear();
  if (!mobileCacheDir) return { freedBytes: 0, deletedFiles: 0 };
  let freedBytes = 0;
  let deletedFiles = 0;
  const entries = await fsp.readdir(mobileCacheDir, { withFileTypes: true }).catch(() => []);
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    const fp = path.join(mobileCacheDir, ent.name);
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

/**
 * Same-Day Express v1.5.2 (#2):
 * - Giữ nguyên độ phân giải & chất lượng gốc full-res (KHÔNG hạ kích thước).
 * - Nếu watermark = false và là JPG/PNG: copy nguyên 100% file gốc.
 * - Nếu watermark = true: đóng watermark "TAHY MEDIA" mảnh, mờ nhẹ (~22% opacity) ở góc dưới phải, giữ nguyên full-res.
 */
export async function exportSameDayExpress(
  filePaths: string[],
  destDir: string,
  watermark: boolean
): Promise<{ ok: boolean; destDir: string; exported: { name: string; fullPath: string }[]; error?: string }> {
  const limited = filePaths.slice(0, 20);
  if (!limited.length) return { ok: false, destDir, exported: [], error: 'Chưa chọn ảnh nào để xuất gấp.' };
  await fsp.mkdir(destDir, { recursive: true });
  const exported: { name: string; fullPath: string }[] = [];

  for (const fp of limited) {
    if (!fs.existsSync(fp)) continue;
    const ext = path.extname(fp).toLowerCase();
    const stem = path.basename(fp, ext);
    const isRaw = RAW_EXT_SET.has(ext);
    const outName = watermark ? `${stem}_TAHY.jpg` : isRaw ? `${stem}.jpg` : path.basename(fp);
    const outPath = path.join(destDir, outName);

    // Không watermark + không phải RAW -> copy nguyên 100% byte gốc!
    if (!watermark && !isRaw) {
      await fsp.copyFile(fp, outPath);
      exported.push({ name: outName, fullPath: outPath });
      continue;
    }

    const origDeg = orientationToDegrees(await readExifOrientation(fp));
    let src = fp;
    let tmp = '';
    let rotateDeg = origDeg;

    if (isRaw) {
      // Xuất full-res từ RAW (ưu tiên sips full-res trên macOS, fallback embedded JPEG lớn nhất)
      if (process.platform === 'darwin') {
        tmp = `${outPath}.rawfull.jpg`;
        const okRaw = await compressWithSips(fp, tmp, 0, 96, 0);
        if (okRaw) {
          src = tmp;
          rotateDeg = 0;
        }
      }
      if (src === fp) {
        const dataUrl = await getCullPreview({ filePath: fp, quality: 'loupe' });
        if (dataUrl && dataUrl.startsWith('data:image/')) {
          tmp = `${outPath}.src.jpg`;
          await fsp.writeFile(tmp, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
          src = tmp;
        }
      }
    }

    let ok = false;
    if (watermark) {
      // maxPx = 0 => giữ nguyên độ phân giải gốc, qScale = 2 (chất lượng tối đa)
      ok = await compressWithFfmpeg(src, outPath, 0, 2, { watermarkText: 'TAHY MEDIA', rotateDeg });
    } else if (tmp && fs.existsSync(tmp)) {
      await fsp.copyFile(tmp, outPath);
      ok = true;
    } else {
      ok = await compressWithFfmpeg(src, outPath, 0, 2, { rotateDeg });
    }

    if (tmp) await fsp.unlink(tmp).catch(() => {});
    if (ok && fs.existsSync(outPath)) {
      exported.push({ name: outName, fullPath: outPath });
    }
  }

  return {
    ok: exported.length > 0,
    destDir,
    exported,
    error: exported.length === 0 ? 'Không thể xuất ảnh.' : undefined,
  };
}

export function streamMobileVideo(filePath: string, req: http.IncomingMessage, res: http.ServerResponse) {
  if (!filePath || !fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Video not found');
    return;
  }
  const st = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const forceTranscode = ext !== '.mp4' || st.size > 30 * 1024 * 1024;

  if (!forceTranscode) {
    const range = req.headers.range;
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      const start = m ? Number(m[1]) : 0;
      const end = m && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'Content-Type': 'video/mp4',
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Length': String(st.size),
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
      });
      fs.createReadStream(filePath).pipe(res);
    }
    return;
  }

  if (!ffmpegPath) {
    res.writeHead(500);
    res.end('FFmpeg unavailable');
    return;
  }

  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
  const ff = spawn(
    ffmpegPath,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      filePath,
      '-vf',
      'scale=-2:720',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '28',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      '-f',
      'mp4',
      'pipe:1',
    ],
    { windowsHide: true }
  );
  ff.stdout.pipe(res);
  const killFf = () => {
    try {
      ff.kill('SIGKILL');
    } catch {
      // ignore
    }
  };
  req.on('close', killFf);
  res.on('close', killFf);
  ff.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
}
