import fs from 'node:fs';
import { getMobileCompressedPreview } from './remoteMediaService';
import { fetchDriveThumbnailBytes } from './remoteDriveAlbum';
import type { DriveAccountId } from '../shared/types';

export type EventCategory = 'wedding' | 'baby' | 'event';

export interface CoverCandidateInput {
  id: string;
  name: string;
  rating?: number;
}

/**
 * Tự nhận diện loại tiệc từ tên thư mục (không phân biệt hoa/thường, có/không dấu):
 * - Cưới: cuoi, wedding, prewedding, an hoi, vu quy, tan hon
 * - Thôi nôi / Đầy tháng / Sinh nhật bé: thoi noi, day thang, sinh nhat, birthday, baby, be
 * - Sự kiện / Hội nghị / Gala / Khai trương / khác
 */
export function detectEventCategory(albumName: string): EventCategory {
  const norm = String(albumName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();

  if (/\b(cuoi|wedding|prewedding|pre-wedding|an hoi|vu quy|tan hon|dinh hon|dam cuoi|bridal)\b/.test(norm)) {
    return 'wedding';
  }
  if (/\b(thoi noi|day thang|sinh nhat|birthday|baby|be|nhi|kid|kids|tre em)\b/.test(norm)) {
    return 'baby';
  }
  return 'event';
}

function buildGeminiPrompt(category: EventCategory, count: number): string {
  const criteria =
    category === 'wedding'
      ? 'ảnh đẹp nhất chụp CÔ DÂU VÀ CHÚ RỂ rõ mặt, bố cục cân đối, ánh sáng đẹp, ưu tiên ảnh khổ ngang (landscape) làm ảnh bìa gallery cưới'
      : category === 'baby'
      ? 'ảnh đẹp nhất chụp BA MẸ VÀ BÉ (gia đình hạnh phúc) rõ mặt, ánh sáng ấm áp, ưu tiên ảnh khổ ngang (landscape) làm ảnh bìa gallery thôi nôi/sinh nhật bé'
      : 'ảnh đẹp nhất là ảnh TẬP THỂ ĐÔNG NGƯỜI NHẤT hoặc ảnh BANNER / MÀN HÌNH LED SÂN KHẤU SỰ KIỆN rõ nét, ưu tiên ảnh khổ ngang (landscape) làm ảnh bìa gallery sự kiện';

  return (
    `Bạn là chuyên gia chọn ảnh bìa (Hero Cover) cho studio nhiếp ảnh chuyên nghiệp.\n` +
    `Có ${count} ảnh được đánh số từ 0 đến ${count - 1} theo đúng thứ tự gửi kèm.\n` +
    `Hãy chọn đúng 1 ảnh phù hợp nhất theo tiêu chí: ${criteria}.\n` +
    `Chỉ trả về duy nhất 1 đối tượng JSON hợp lệ dạng {"index": <số nguyên từ 0 đến ${count - 1}>}, không giải thích thêm.`
  );
}

/** Đọc nhanh chiều rộng × chiều cao từ header JPEG SOF0/SOF2 để biết ảnh ngang (landscape) hay dọc. */
function readJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (!buf || buf.length < 24 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1];
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      if (width > 0 && height > 0) return { width, height };
      return null;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const segLen = buf.readUInt16BE(i + 2);
    if (segLen < 2) break;
    i += 2 + segLen;
  }
  return null;
}

/** Chọn đều tối đa `maxCount` ảnh rải khắp album (ưu tiên ảnh có sao cao nếu nhiều). */
function sampleEvenly<T extends CoverCandidateInput>(items: T[], maxCount: number): T[] {
  if (items.length <= maxCount) return items;
  const rated = items.filter((x) => (x.rating || 0) >= 3);
  const pool = rated.length >= maxCount ? rated : items;
  const out: T[] = [];
  const step = (pool.length - 1) / (maxCount - 1);
  for (let i = 0; i < maxCount; i++) {
    out.push(pool[Math.round(i * step)]);
  }
  return out;
}

async function callGeminiModel(
  apiKey: string,
  model: string,
  prompt: string,
  thumbs: Buffer[]
): Promise<number | null> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const parts: Record<string, unknown>[] = [{ text: prompt }];
  thumbs.forEach((buf, idx) => {
    parts.push({ text: `Ảnh #${idx}:` });
    parts.push({
      inline_data: {
        mime_type: 'image/jpeg',
        data: buf.toString('base64'),
      },
    });
  });

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 64,
        responseMimeType: 'application/json',
      },
    }),
    signal: AbortSignal.timeout(25_000),
  });

  if (!resp.ok) return null;
  const json = (await resp.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join(' ') || '';
  const m = text.match(/"index"\s*:\s*(\d+)/) || text.match(/\b(\d+)\b/);
  if (!m) return null;
  const idx = Number(m[1]);
  return Number.isInteger(idx) && idx >= 0 && idx < thumbs.length ? idx : null;
}

/**
 * Tự chọn 1 ảnh bìa tối ưu:
 * - Nếu có Gemini API Key: gửi ~20 ảnh mẫu (280px) rải đều lên gemini-2.5-flash (fallback gemini-2.0-flash)
 * - Nếu không có API Key hoặc gọi API lỗi: fallback nội bộ KHÔNG báo lỗi, ưu tiên ảnh khổ ngang (landscape)
 *   có điểm sao .xmp cao nhất hoặc ảnh ngang đầu tiên trong album.
 */
export async function pickSmartAlbumCover(opts: {
  albumName: string;
  source: 'local' | 'drive';
  items: CoverCandidateInput[];
  geminiApiKey?: string;
  driveAccountId?: DriveAccountId;
  driveFolderId?: string;
}): Promise<{ id: string; name: string; method: 'gemini' | 'fallback'; category: EventCategory } | null> {
  const { albumName, source, items, geminiApiKey, driveAccountId, driveFolderId } = opts;
  if (!items.length) return null;

  const category = detectEventCategory(albumName);
  const sampled = sampleEvenly(items, 22);

  // Tải thumbnail nhỏ (~280px) cho các ảnh mẫu
  const loaded: { item: CoverCandidateInput; buf: Buffer; isLandscape: boolean }[] = [];
  for (const it of sampled) {
    let buf: Buffer | null = null;
    if (source === 'drive' && driveFolderId) {
      buf = await fetchDriveThumbnailBytes(driveAccountId || 'primary', driveFolderId, it.id, 280);
    } else if (fs.existsSync(it.id)) {
      buf = await getMobileCompressedPreview(it.id, 'cover');
    }
    if (!buf) continue;
    const dims = readJpegDimensions(buf);
    const isLandscape = dims ? dims.width >= dims.height : true;
    loaded.push({ item: it, buf, isLandscape });
  }

  if (!loaded.length) {
    return { id: items[0].id, name: items[0].name, method: 'fallback', category };
  }

  // 1) Nếu có Gemini API Key: thử gemini-2.5-flash, fallback gemini-2.0-flash
  const key = (geminiApiKey || '').trim();
  if (key) {
    const prompt = buildGeminiPrompt(category, loaded.length);
    const buffers = loaded.map((x) => x.buf);
    try {
      let chosenIdx = await callGeminiModel(key, 'gemini-2.5-flash', prompt, buffers);
      if (chosenIdx === null) {
        chosenIdx = await callGeminiModel(key, 'gemini-2.0-flash', prompt, buffers);
      }
      if (chosenIdx !== null && loaded[chosenIdx]) {
        const win = loaded[chosenIdx].item;
        return { id: win.id, name: win.name, method: 'gemini', category };
      }
    } catch {
      // Fall through silently to internal heuristic
    }
  }

  // 2) Fallback nội bộ không báo lỗi: ưu tiên ảnh khổ ngang (landscape) có điểm sao .xmp cao nhất
  const ranked = [...loaded].sort((a, b) => {
    if (a.isLandscape !== b.isLandscape) return a.isLandscape ? -1 : 1;
    return (b.item.rating || 0) - (a.item.rating || 0);
  });
  const best = ranked[0].item;
  return { id: best.id, name: best.name, method: 'fallback', category };
}
