import fs from 'node:fs/promises';
import path from 'node:path';
import type { CullSessionData } from '../shared/types';

/**
 * TAHY MEDIA v2.3.1 — Auto-Save / Restore Cull Session Store
 * Lưu bất đồng bộ (atomic tmp + rename) vào `userData/last-cull-session.json`
 * để tắt app mở lại tab LỌC ẢNH có thể quay lại đúng thư mục + đúng tấm đang lọc dở + vị trí thanh trượt AI.
 */

const SESSION_VERSION = 1;
let sessionFilePath = '';
let writeQueue: Promise<void> = Promise.resolve();

export function initCullSessionStore(userDataDir: string) {
  sessionFilePath = path.join(userDataDir, 'last-cull-session.json');
}

export async function loadCullSession(): Promise<CullSessionData | null> {
  if (!sessionFilePath) return null;
  try {
    const raw = await fs.readFile(sessionFilePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CullSessionData>;
    if (
      parsed &&
      parsed.version === SESSION_VERSION &&
      typeof parsed.dirPath === 'string' &&
      parsed.dirPath.trim().length > 0
    ) {
      // Kiểm tra thư mục còn tồn tại trước khi đề nghị khôi phục
      try {
        const st = await fs.stat(parsed.dirPath);
        if (!st.isDirectory()) return null;
      } catch {
        return null;
      }
      return {
        version: SESSION_VERSION,
        dirPath: parsed.dirPath,
        folderName: parsed.folderName || path.basename(parsed.dirPath),
        activePhotoId: typeof parsed.activePhotoId === 'string' ? parsed.activePhotoId : '',
        activeIndex: Number.isFinite(parsed.activeIndex) ? Math.max(0, Number(parsed.activeIndex)) : 0,
        totalPhotos: Number.isFinite(parsed.totalPhotos) ? Math.max(0, Number(parsed.totalPhotos)) : 0,
        aiFilterSettings: parsed.aiFilterSettings,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      };
    }
  } catch {
    // Chưa có file session hoặc JSON hỏng -> bỏ qua an toàn
  }
  return null;
}

export function saveCullSession(data: Omit<CullSessionData, 'version' | 'updatedAt'>): Promise<{ ok: boolean; error?: string }> {
  if (!sessionFilePath || !data?.dirPath) {
    return Promise.resolve({ ok: false, error: 'Thiếu đường dẫn phiên lọc.' });
  }
  const payload: CullSessionData = {
    version: SESSION_VERSION,
    dirPath: data.dirPath,
    folderName: data.folderName || path.basename(data.dirPath),
    activePhotoId: data.activePhotoId || '',
    activeIndex: Number.isFinite(data.activeIndex) ? Math.max(0, Math.floor(data.activeIndex)) : 0,
    totalPhotos: Number.isFinite(data.totalPhotos) ? Math.max(0, Math.floor(data.totalPhotos)) : 0,
    aiFilterSettings: data.aiFilterSettings,
    updatedAt: Date.now(),
  };

  let result: { ok: boolean; error?: string } = { ok: true };
  writeQueue = writeQueue.then(async () => {
    try {
      const dir = path.dirname(sessionFilePath);
      await fs.mkdir(dir, { recursive: true });
      const tmp = `${sessionFilePath}.${Date.now()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(payload, null, 2), 'utf8');
      await fs.rename(tmp, sessionFilePath);
      result = { ok: true };
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  return writeQueue.then(() => result);
}

export async function clearCullSession(): Promise<{ ok: boolean }> {
  if (!sessionFilePath) return { ok: true };
  try {
    await fs.unlink(sessionFilePath);
  } catch {
    // File không tồn tại
  }
  return { ok: true };
}
