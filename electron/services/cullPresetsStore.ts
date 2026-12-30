import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { CullColorPresetMeta } from '../shared/types';

let presetsDir = '';
let indexFile = '';

export function initCullPresetsStore(userDataDir: string) {
  presetsDir = path.join(userDataDir, 'cull-presets');
  indexFile = path.join(presetsDir, 'index.json');
}

async function readIndex(): Promise<CullColorPresetMeta[]> {
  if (!indexFile || !fs.existsSync(indexFile)) return [];
  try {
    const raw = await fsp.readFile(indexFile, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeIndex(list: CullColorPresetMeta[]) {
  if (!presetsDir || !indexFile) return;
  await fsp.mkdir(presetsDir, { recursive: true });
  const tmp = `${indexFile}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  await fsp.rename(tmp, indexFile);
}

export async function listCullPresets(): Promise<CullColorPresetMeta[]> {
  return readIndex();
}

export async function importCullPreset(sourceFilePath: string): Promise<{ ok: boolean; preset?: CullColorPresetMeta; error?: string }> {
  if (!presetsDir) return { ok: false, error: 'Chưa khởi tạo kho preset.' };
  const clean = (sourceFilePath || '').trim();
  if (!clean || !fs.existsSync(clean)) return { ok: false, error: 'File preset không tồn tại.' };
  const ext = path.extname(clean).toLowerCase();
  if (ext !== '.cube' && ext !== '.xmp') {
    return { ok: false, error: 'Chỉ hỗ trợ file .cube (3D LUT) hoặc .xmp (Lightroom Preset).' };
  }
  try {
    await fsp.mkdir(presetsDir, { recursive: true });
    const id = `preset_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const storedName = `${id}${ext}`;
    const destPath = path.join(presetsDir, storedName);
    await fsp.copyFile(clean, destPath);

    const baseName = path.basename(clean, ext).replace(/[_]+/g, ' ').trim() || 'Preset mới';
    const meta: CullColorPresetMeta = {
      id,
      name: baseName,
      kind: ext === '.cube' ? 'cube' : 'xmp',
      fileName: storedName,
      createdAt: Date.now(),
    };
    const list = await readIndex();
    list.push(meta);
    await writeIndex(list);
    return { ok: true, preset: meta };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function renameCullPreset(id: string, name: string): Promise<CullColorPresetMeta[]> {
  const cleanName = name.trim();
  const list = await readIndex();
  if (!cleanName) return list;
  const next = list.map((p) => (p.id === id ? { ...p, name: cleanName } : p));
  await writeIndex(next);
  return next;
}

export async function deleteCullPreset(id: string): Promise<CullColorPresetMeta[]> {
  const list = await readIndex();
  const target = list.find((p) => p.id === id);
  if (target && presetsDir) {
    await fsp.unlink(path.join(presetsDir, target.fileName)).catch(() => {});
  }
  const next = list.filter((p) => p.id !== id);
  await writeIndex(next);
  return next;
}

export async function readCullPresetContent(id: string): Promise<{ ok: boolean; kind?: 'cube' | 'xmp'; content?: string; error?: string }> {
  const list = await readIndex();
  const target = list.find((p) => p.id === id);
  if (!target || !presetsDir) return { ok: false, error: 'Không tìm thấy preset.' };
  try {
    const content = await fsp.readFile(path.join(presetsDir, target.fileName), 'utf8');
    return { ok: true, kind: target.kind, content };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
