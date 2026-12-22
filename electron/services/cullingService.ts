import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import exifr from 'exifr';
import { extractImageThumb } from '../lib/thumbnail';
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

const RAW_EXT = new Set(['arw', 'cr2', 'cr3', 'nef', 'raf', 'rw2', 'orf', 'dng', 'srw', 'pef']);
const STD_IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff', 'heic', 'heif']);
const SUPPORTED_EXT = new Set([...RAW_EXT, ...STD_IMAGE_EXT]);

const MAX_SCAN_BYTES = 16 * 1024 * 1024; // Quét tối đa 16 MB đầu file RAW để tìm preview JPEG lớn nhất
const MIN_LARGE_PREVIEW_BYTES = 24 * 1024; // Ưu tiên preview >= 24 KB (bỏ qua icon thumbnail 160x120)

let previewCacheDir = '';
let metaDir = '';

export function initCullingService(userDataDir: string) {
  previewCacheDir = path.join(userDataDir, 'cull-previews');
  metaDir = path.join(userDataDir, 'cull-meta');
}

const extOf = (p: string) => path.extname(p).slice(1).toLowerCase();
const stemOf = (p: string) => p.slice(0, p.length - path.extname(p).length);

function cacheKey(filePath: string, size: number, mtimeMs: number): string {
  return createHash('sha1').update(`${filePath}|${size}|${Math.floor(mtimeMs)}`).digest('hex');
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
    await fsp.mkdir(metaDir, { recursive: true });
    await fsp.writeFile(folderMetaPath(dirPath), JSON.stringify(map), 'utf8');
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

/** Tạo hoặc cập nhật nội dung XMP chuẩn Adobe (giữ nguyên các thông số chỉnh màu crs:* nếu file .xmp đã tồn tại). */
export function buildOrUpdateXmpXml(existingXml: string | null, rating: number, label: CullLabelColor | null): string {
  const safeRating = Math.max(0, Math.min(5, Math.round(rating)));
  const safeLabel = label || '';

  if (existingXml && existingXml.includes('rdf:Description')) {
    let xml = existingXml;
    // Cập nhật xmp:Rating
    if (/xmp:Rating="-?\d+"/.test(xml)) {
      xml = xml.replace(/xmp:Rating="-?\d+"/, `xmp:Rating="${safeRating}"`);
    } else if (/<xmp:Rating>-?\d+<\/xmp:Rating>/.test(xml)) {
      xml = xml.replace(/<xmp:Rating>-?\d+<\/xmp:Rating>/, `<xmp:Rating>${safeRating}</xmp:Rating>`);
    } else {
      xml = xml.replace(/<rdf:Description([^>]*)>/, `<rdf:Description$1\n   xmp:Rating="${safeRating}">`);
    }

    // Cập nhật xmp:Label
    if (safeLabel) {
      if (/xmp:Label="[^"]*"/.test(xml)) {
        xml = xml.replace(/xmp:Label="[^"]*"/, `xmp:Label="${safeLabel}"`);
      } else if (/<xmp:Label>[^<]*<\/xmp:Label>/.test(xml)) {
        xml = xml.replace(/<xmp:Label>[^<]*<\/xmp:Label>/, `<xmp:Label>${safeLabel}</xmp:Label>`);
      } else {
        xml = xml.replace(/<rdf:Description([^>]*)>/, `<rdf:Description$1\n   xmp:Label="${safeLabel}">`);
      }
    } else {
      xml = xml.replace(/\s*xmp:Label="[^"]*"/g, '').replace(/\s*<xmp:Label>[^<]*<\/xmp:Label>/g, '');
    }
    return xml;
  }

  const labelAttr = safeLabel ? `\n   xmp:Label="${safeLabel}"` : '';
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="TAHY Media 1.0">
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
 * Quét buffer nhị phân của file RAW để tách ảnh JPEG preview LỚN NHẤT đã nhúng sẵn bên trong.
 * Tốc độ ~5–20 ms/file trên NVMe/SSD, chất lượng sắc nét đủ soi bố cục & nét khi lọc ảnh.
 */
function extractLargestEmbeddedJpeg(buf: Buffer): Buffer | null {
  let best: Buffer | null = null;
  let pos = 0;

  while (pos < buf.length - 4) {
    // Tìm JPEG SOI: FF D8 FF (Exif/JFIF/DQT...)
    if (buf[pos] === 0xff && buf[pos + 1] === 0xd8 && buf[pos + 2] === 0xff) {
      const start = pos;
      let end = -1;
      let cursor = pos + 3;
      // Tìm JPEG EOI: FF D9 (lưu ý bỏ qua các FF D9 lồng ngắn nếu là sub-thumbnail)
      while (cursor < buf.length - 1) {
        if (buf[cursor] === 0xff && buf[cursor + 1] === 0xd9) {
          end = cursor + 2;
          const size = end - start;
          if (size >= MIN_LARGE_PREVIEW_BYTES) {
            break;
          }
          // Tiếp tục quét nếu đoạn quá nhỏ (có thể là icon nhúng bên trong header)
          cursor += 2;
          continue;
        }
        cursor++;
      }
      if (end > start) {
        const len = end - start;
        if (!best || len > best.length) {
          best = buf.subarray(start, end);
        }
        pos = end;
        continue;
      }
    }
    pos++;
  }

  // Copy ra Buffer độc lập để không giữ lại cả buffer 16 MB trong RAM
  return best && best.length >= 4096 ? Buffer.from(best) : null;
}

/** Quét nhanh toàn bộ ảnh RAW/JPG trong 1 thư mục (kèm sidecar JPG & XMP rating có sẵn). */
export async function scanFolderForCulling(dirPath: string): Promise<CullScanResult> {
  if (!dirPath || !fs.existsSync(dirPath)) {
    return { ok: false, dirPath, items: [], error: 'Thư mục không tồn tại.' };
  }

  try {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    const fileMap = new Map<string, string>(); // lowercase full name -> real path
    const rawFiles: string[] = [];
    const stdImages: string[] = [];

    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const full = path.join(dirPath, ent.name);
      const lower = ent.name.toLowerCase();
      fileMap.set(lower, full);
      const ext = extOf(ent.name);
      if (RAW_EXT.has(ext)) rawFiles.push(full);
      else if (STD_IMAGE_EXT.has(ext)) stdImages.push(full);
    }

    // Gộp RAW+JPG cùng tên thành 1 mục duy nhất (lấy RAW làm gốc, JPG làm preview tức thì)
    const rawStems = new Set(rawFiles.map((p) => path.basename(stemOf(p)).toLowerCase()));
    const savedMeta = await readFolderMeta(dirPath);
    const items: CullItem[] = [];

    const buildItem = async (filePath: string, isRaw: boolean): Promise<CullItem> => {
      const st = await fsp.stat(filePath);
      const baseName = path.basename(filePath);
      const stemLower = path.basename(stemOf(filePath)).toLowerCase();

      const sidecarJpgPath = isRaw
        ? fileMap.get(`${stemLower}.jpg`) || fileMap.get(`${stemLower}.jpeg`)
        : undefined;
      const xmpPath = fileMap.get(`${stemLower}.xmp`) || fileMap.get(`${baseName.toLowerCase()}.xmp`);
      const xmpData = xmpPath ? await readXmpSidecar(xmpPath) : {};
      const cached = savedMeta[baseName];

      return {
        path: filePath,
        name: baseName,
        ext: extOf(filePath),
        isRaw,
        sizeBytes: st.size,
        mtimeMs: st.mtimeMs,
        sidecarJpgPath,
        hasXmp: Boolean(xmpPath),
        rating: xmpData.rating ?? cached?.rating ?? 0,
        label: xmpData.label ?? cached?.label ?? null,
        flag: cached?.flag ?? 'none',
      };
    };

    for (const r of rawFiles) {
      items.push(await buildItem(r, true));
    }
    for (const img of stdImages) {
      const stemLower = path.basename(stemOf(img)).toLowerCase();
      if (rawStems.has(stemLower)) continue; // Đã gộp vào cặp RAW+JPG
      items.push(await buildItem(img, false));
    }

    items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return { ok: true, dirPath, items };
  } catch (err) {
    return { ok: false, dirPath, items: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** Lấy ảnh preview nhẹ & sắc nét cho Loupe hoặc Filmstrip (có cache ổ cứng). */
export async function getCullPreview(req: CullPreviewRequest): Promise<string | null> {
  try {
    const sourcePath = req.sidecarJpgPath && fs.existsSync(req.sidecarJpgPath) ? req.sidecarJpgPath : req.filePath;
    const st = await fsp.stat(sourcePath);
    const key = `${cacheKey(sourcePath, st.size, st.mtimeMs)}-${req.quality || 'loupe'}`;
    const ext = extOf(sourcePath);

    // Ảnh JPG/PNG chuẩn: đọc thẳng nếu dùng cho loupe
    if ((ext === 'jpg' || ext === 'jpeg') && (req.quality === 'loupe' || st.size < 2 * 1024 * 1024)) {
      const buf = await fsp.readFile(sourcePath);
      return `data:image/jpeg;base64,${buf.toString('base64')}`;
    }

    if (previewCacheDir) {
      const cachedFile = path.join(previewCacheDir, `${key}.jpg`);
      if (fs.existsSync(cachedFile)) {
        const buf = await fsp.readFile(cachedFile);
        return `data:image/jpeg;base64,${buf.toString('base64')}`;
      }
      await fsp.mkdir(previewCacheDir, { recursive: true });

      let outBuf: Buffer | null = null;
      // 1) Thumbnail nhanh cho filmstrip
      if (req.quality === 'thumb') {
        try {
          const tb = await exifr.thumbnail(sourcePath);
          if (tb && tb.length > 0) outBuf = Buffer.from(tb);
        } catch {
          // fallback below
        }
      }

      // 2) Embedded JPEG preview LỚN cho Loupe ảnh RAW (không giải mã cảm biến RAW!)
      if (!outBuf && RAW_EXT.has(ext)) {
        const readLen = Math.min(st.size, MAX_SCAN_BYTES);
        const fh = await fsp.open(sourcePath, 'r');
        try {
          const rawHead = Buffer.allocUnsafe(readLen);
          const { bytesRead } = await fh.read(rawHead, 0, readLen, 0);
          outBuf = extractLargestEmbeddedJpeg(rawHead.subarray(0, bytesRead));
        } finally {
          await fh.close().catch(() => {});
        }
      }

      // 3) Fallback sang exifr.thumbnail / ffmpeg-static
      if (outBuf && outBuf.length > 0) {
        await fsp.writeFile(cachedFile, outBuf).catch(() => {});
        return `data:image/jpeg;base64,${outBuf.toString('base64')}`;
      }
      const ok = await extractImageThumb(sourcePath, cachedFile, { width: req.quality === 'thumb' ? 320 : 1600, quality: 3 });
      if (ok && fs.existsSync(cachedFile)) {
        const buf = await fsp.readFile(cachedFile);
        return `data:image/jpeg;base64,${buf.toString('base64')}`;
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Lưu đánh giá sao, cờ Pick/Reject & ghi file .xmp sidecar chuẩn Adobe Lightroom. */
export async function saveCullMetadata(req: CullSaveXmpRequest): Promise<CullSaveXmpResult> {
  try {
    const dir = req.dirPath;
    const map = await readFolderMeta(dir);
    let xmpWritten = 0;

    for (const entry of req.entries) {
      const name = path.basename(entry.filePath);
      map[name] = {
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
      const target = path.join(destDir, path.basename(fp));
      if (!fs.existsSync(target)) {
        await fsp.copyFile(fp, target);
      }
      copiedCount++;
      // Copy kèm .xmp sidecar (để Lightroom nhận sẵn số sao & màu)
      const xmpSrc = `${stemOf(fp)}.xmp`;
      if (fs.existsSync(xmpSrc)) {
        await fsp.copyFile(xmpSrc, path.join(destDir, path.basename(xmpSrc)));
      }
      // Copy kèm .jpg cặp đôi nếu có
      for (const jpgExt of ['.jpg', '.JPG', '.jpeg', '.JPEG']) {
        const jpgSrc = `${stemOf(fp)}${jpgExt}`;
        if (jpgSrc !== fp && fs.existsSync(jpgSrc)) {
          const jpgTarget = path.join(destDir, path.basename(jpgSrc));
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
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function isSupportedCullFile(filePath: string): boolean {
  return SUPPORTED_EXT.has(extOf(filePath));
}
