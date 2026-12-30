import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { CullAiCacheData, CullAiEntry } from '../shared/types';

const CACHE_VERSION = 4;
let cacheRootDir = '';

export function initCullAiCacheStore(userDataDir: string) {
  cacheRootDir = path.join(userDataDir, 'cull-ai-cache');
}

function cacheFileForDir(dirPath: string): string {
  const hash = crypto.createHash('sha1').update(path.resolve(dirPath)).digest('hex').slice(0, 20);
  return path.join(cacheRootDir, `ai-${hash}.json`);
}

export async function loadCullAiCache(dirPath: string): Promise<Record<string, CullAiEntry>> {
  if (!cacheRootDir || !dirPath) return {};
  try {
    const raw = await fs.readFile(cacheFileForDir(dirPath), 'utf8');
    const parsed = JSON.parse(raw) as Partial<CullAiCacheData>;
    if (parsed && parsed.version === CACHE_VERSION && parsed.entries && typeof parsed.entries === 'object') {
      return parsed.entries;
    }
  } catch {
    // Chưa có cache hoặc file chưa hợp lệ
  }
  return {};
}

export async function saveCullAiCache(
  dirPath: string,
  entries: Record<string, CullAiEntry>
): Promise<{ ok: boolean; count: number; error?: string }> {
  if (!cacheRootDir || !dirPath) return { ok: false, count: 0, error: 'Thiếu thư mục lưu cache AI' };
  try {
    await fs.mkdir(cacheRootDir, { recursive: true });
    const target = cacheFileForDir(dirPath);
    const tmp = `${target}.${Date.now()}.tmp`;
    const payload: CullAiCacheData = {
      version: CACHE_VERSION,
      dirPath: path.resolve(dirPath),
      updatedAt: Date.now(),
      entries,
    };
    await fs.writeFile(tmp, JSON.stringify(payload), 'utf8');
    await fs.rename(tmp, target);
    return { ok: true, count: Object.keys(entries).length };
  } catch (err) {
    return { ok: false, count: 0, error: err instanceof Error ? err.message : String(err) };
  }
}
