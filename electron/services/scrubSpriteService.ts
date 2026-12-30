import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { nativeImage } from 'electron';
import { getMobileCompressedPreview } from './remoteMediaService';

export const SCRUB_SPRITE_COLS = 5;
export const SCRUB_SPRITE_ROWS = 5;
export const SCRUB_SPRITE_TILE_W = 320;
export const SCRUB_SPRITE_TILE_H = 213;
export const SCRUB_SPRITE_PER_SHEET = SCRUB_SPRITE_COLS * SCRUB_SPRITE_ROWS; // 25
export const SCRUB_SPRITE_WIDTH = SCRUB_SPRITE_COLS * SCRUB_SPRITE_TILE_W;   // 1600
export const SCRUB_SPRITE_HEIGHT = SCRUB_SPRITE_ROWS * SCRUB_SPRITE_TILE_H;  // 1065
export const SCRUB_SPRITE_JPEG_QUALITY = 75;

const SPRITE_RAM_MAX = 60; // 60 sheets = 1,500 photos hot in Mac RAM
const BG_R = 9;
const BG_G = 9;
const BG_B = 11;
const BG_A = 255;

let spriteCacheDir = '';
const spriteRamLru = new Map<string, Buffer>();
const inflightSheets = new Map<string, Promise<Buffer | null>>();

export interface ScrubSpriteMeta {
  cols: number;
  rows: number;
  tileW: number;
  tileH: number;
  perSheet: number;
  totalSheets: number;
}

export function initScrubSpriteService(userDataDir: string) {
  spriteCacheDir = path.join(userDataDir, 'scrub-sprites');
}

export function getScrubSpriteMeta(totalPhotos: number): ScrubSpriteMeta {
  return {
    cols: SCRUB_SPRITE_COLS,
    rows: SCRUB_SPRITE_ROWS,
    tileW: SCRUB_SPRITE_TILE_W,
    tileH: SCRUB_SPRITE_TILE_H,
    perSheet: SCRUB_SPRITE_PER_SHEET,
    totalSheets: totalPhotos > 0 ? Math.ceil(totalPhotos / SCRUB_SPRITE_PER_SHEET) : 0,
  };
}

function ramGet(key: string): Buffer | null {
  const hit = spriteRamLru.get(key);
  if (!hit) return null;
  spriteRamLru.delete(key);
  spriteRamLru.set(key, hit);
  return hit;
}

function ramSet(key: string, buf: Buffer) {
  if (spriteRamLru.has(key)) spriteRamLru.delete(key);
  spriteRamLru.set(key, buf);
  if (spriteRamLru.size > SPRITE_RAM_MAX) {
    const oldest = spriteRamLru.keys().next().value;
    if (oldest) spriteRamLru.delete(oldest);
  }
}

function buildSheetCacheKey(folderPath: string, totalCount: number, sheetIndex: number, slicePaths: string[]): string {
  const first = slicePaths[0] || '';
  const last = slicePaths[slicePaths.length - 1] || '';
  return createHash('sha1')
    .update(`v192|${folderPath}|${totalCount}|${sheetIndex}|${first}|${last}`)
    .digest('hex');
}

/**
 * Ghép tối đa 25 ảnh thành 1 Contact-Sheet Sprite Sheet (5×5 ô, mỗi ô 320×213px, nền #09090b,
 * tự căn contain giữ đúng tỷ lệ gốc cả ngang lẫn dọc, xuất JPEG quality 75).
 * Chạy hoàn toàn in-process qua Electron nativeImage (CoreGraphics/Skia) — siêu nhanh, không spawn ffmpeg.
 */
async function buildSpriteSheetBuffer(slicePaths: string[]): Promise<Buffer | null> {
  if (!slicePaths.length) return null;

  // Khởi tạo buffer BGRA 1600×1065 nền đen #09090b (B=11, G=9, R=9, A=255)
  const sheetW = SCRUB_SPRITE_WIDTH;
  const sheetH = SCRUB_SPRITE_HEIGHT;
  const sheetBuf = Buffer.allocUnsafe(sheetW * sheetH * 4);
  for (let i = 0; i < sheetBuf.length; i += 4) {
    sheetBuf[i] = BG_B;
    sheetBuf[i + 1] = BG_G;
    sheetBuf[i + 2] = BG_R;
    sheetBuf[i + 3] = BG_A;
  }

  // Nạp & resize song song tối đa 6 ảnh / lượt để không nghẽn CPU/SSD
  let cursor = 0;
  const concurrency = Math.min(6, slicePaths.length);
  const worker = async () => {
    while (true) {
      const tileIdx = cursor++;
      if (tileIdx >= slicePaths.length) break;
      const fp = slicePaths[tileIdx];
      try {
        const previewBuf = await getMobileCompressedPreview(fp, 'cover');
        if (!previewBuf || previewBuf.length === 0) continue;
        const img = nativeImage.createFromBuffer(previewBuf);
        if (img.isEmpty()) continue;
        const { width: iw, height: ih } = img.getSize();
        if (iw <= 0 || ih <= 0) continue;

        // Tính kích thước contain trong ô 320×213px giữ đúng tỷ lệ gốc 100%
        const scale = Math.min(SCRUB_SPRITE_TILE_W / iw, SCRUB_SPRITE_TILE_H / ih);
        const tw = Math.max(1, Math.min(SCRUB_SPRITE_TILE_W, Math.round(iw * scale)));
        const th = Math.max(1, Math.min(SCRUB_SPRITE_TILE_H, Math.round(ih * scale)));

        const resized = img.resize({ width: tw, height: th, quality: 'good' });
        const tileBitmap = resized.toBitmap();
        if (tileBitmap.length < tw * th * 4) continue;

        const col = tileIdx % SCRUB_SPRITE_COLS;
        const row = Math.floor(tileIdx / SCRUB_SPRITE_COLS);
        const dstX = col * SCRUB_SPRITE_TILE_W + Math.floor((SCRUB_SPRITE_TILE_W - tw) / 2);
        const dstY = row * SCRUB_SPRITE_TILE_H + Math.floor((SCRUB_SPRITE_TILE_H - th) / 2);

        const rowBytes = tw * 4;
        const sheetStride = sheetW * 4;
        for (let y = 0; y < th; y++) {
          const srcOff = y * rowBytes;
          const dstOff = (dstY + y) * sheetStride + dstX * 4;
          tileBitmap.copy(sheetBuf, dstOff, srcOff, srcOff + rowBytes);
        }
      } catch {
        // Bỏ qua ô lỗi, giữ nền tối #09090b
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const outImg = nativeImage.createFromBitmap(sheetBuf, { width: sheetW, height: sheetH });
  if (outImg.isEmpty()) return null;
  const jpeg = outImg.toJPEG(SCRUB_SPRITE_JPEG_QUALITY);
  return jpeg.length > 0 ? jpeg : null;
}

/**
 * Lấy (hoặc tạo + cache RAM/Disk) 1 tấm Sprite Sheet theo `sheetIndex` (0-based).
 * Gộp request trùng bằng `inflightSheets` để không bao giờ tạo trùng 1 sheet 2 lần.
 */
export async function getOrBuildScrubSpriteSheet(
  folderPath: string,
  allFilePaths: string[],
  sheetIndex: number
): Promise<Buffer | null> {
  if (!allFilePaths.length || sheetIndex < 0) return null;
  const start = sheetIndex * SCRUB_SPRITE_PER_SHEET;
  if (start >= allFilePaths.length) return null;
  const slicePaths = allFilePaths.slice(start, start + SCRUB_SPRITE_PER_SHEET);
  const key = buildSheetCacheKey(folderPath, allFilePaths.length, sheetIndex, slicePaths);

  const ramHit = ramGet(key);
  if (ramHit) return ramHit;

  const inflight = inflightSheets.get(key);
  if (inflight) return inflight;

  const job = (async () => {
    try {
      if (spriteCacheDir) {
        const diskPath = path.join(spriteCacheDir, `${key}.jpg`);
        if (fs.existsSync(diskPath)) {
          const diskBuf = await fsp.readFile(diskPath).catch(() => null);
          if (diskBuf && diskBuf.length > 0) {
            ramSet(key, diskBuf);
            return diskBuf;
          }
        }
      }

      const built = await buildSpriteSheetBuffer(slicePaths);
      if (built && built.length > 0) {
        ramSet(key, built);
        if (spriteCacheDir) {
          await fsp.mkdir(spriteCacheDir, { recursive: true }).catch(() => {});
          const diskPath = path.join(spriteCacheDir, `${key}.jpg`);
          await fsp.writeFile(diskPath, built).catch(() => {});
        }
        return built;
      }
      return null;
    } finally {
      inflightSheets.delete(key);
    }
  })();

  inflightSheets.set(key, job);
  return job;
}

/** Tạo ngầm các sheet đầu tiên ngay khi điện thoại mở thư mục để kéo thanh trượt tức thì. */
export function warmupScrubSprites(folderPath: string, allFilePaths: string[], maxSheets = 3) {
  const totalSheets = Math.ceil(allFilePaths.length / SCRUB_SPRITE_PER_SHEET);
  const count = Math.min(maxSheets, totalSheets);
  if (count <= 0) return;
  void (async () => {
    for (let s = 0; s < count; s++) {
      await getOrBuildScrubSpriteSheet(folderPath, allFilePaths, s).catch(() => {});
    }
  })();
}

export async function clearScrubSpriteCache(): Promise<void> {
  spriteRamLru.clear();
  if (!spriteCacheDir) return;
  const entries = await fsp.readdir(spriteCacheDir, { withFileTypes: true }).catch(() => []);
  for (const ent of entries) {
    if (!ent.isFile()) continue;
    await fsp.unlink(path.join(spriteCacheDir, ent.name)).catch(() => {});
  }
}
