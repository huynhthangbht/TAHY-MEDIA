import fs from 'node:fs';
import path from 'node:path';
import type { PhotographerProfile, PhotographersStoreData } from '../shared/types';

let storeFile = '';

export function initPhotographersStore(userDataDir: string) {
  storeFile = path.join(userDataDir, 'photographers.json');
}

const DEFAULT_DATA: PhotographersStoreData = {
  photographers: [],
  folderOverrides: {},
  serialOverrides: {},
  fileOverrides: {},
};

export function loadPhotographersStore(): PhotographersStoreData {
  if (!storeFile || !fs.existsSync(storeFile)) return { ...DEFAULT_DATA };
  try {
    const raw = JSON.parse(fs.readFileSync(storeFile, 'utf8')) as Partial<PhotographersStoreData>;
    const photographers: PhotographerProfile[] = Array.isArray(raw.photographers)
      ? raw.photographers
          .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.name.trim())
          .map((p) => ({
            id: p.id.trim(),
            name: p.name.trim(),
            serials: Array.isArray(p.serials) ? p.serials.map((s) => String(s).trim()).filter(Boolean) : [],
            prefixes: Array.isArray(p.prefixes) ? p.prefixes.map((s) => String(s).trim().toUpperCase()).filter(Boolean) : [],
          }))
      : [];
    return {
      photographers,
      folderOverrides: raw.folderOverrides && typeof raw.folderOverrides === 'object' ? { ...raw.folderOverrides } : {},
      serialOverrides: raw.serialOverrides && typeof raw.serialOverrides === 'object' ? { ...raw.serialOverrides } : {},
      fileOverrides: raw.fileOverrides && typeof raw.fileOverrides === 'object' ? { ...raw.fileOverrides } : {},
    };
  } catch {
    return { ...DEFAULT_DATA };
  }
}

export function savePhotographersStore(next: PhotographersStoreData): PhotographersStoreData {
  const normalized: PhotographersStoreData = {
    photographers: Array.isArray(next.photographers)
      ? next.photographers
          .filter((p) => p && p.id && p.name.trim())
          .map((p) => ({
            id: p.id.trim(),
            name: p.name.trim(),
            serials: Array.isArray(p.serials) ? p.serials.map((s) => String(s).trim()).filter(Boolean) : [],
            prefixes: Array.isArray(p.prefixes) ? p.prefixes.map((s) => String(s).trim().toUpperCase()).filter(Boolean) : [],
          }))
      : [],
    folderOverrides: next.folderOverrides && typeof next.folderOverrides === 'object' ? { ...next.folderOverrides } : {},
    serialOverrides: next.serialOverrides && typeof next.serialOverrides === 'object' ? { ...next.serialOverrides } : {},
    fileOverrides: next.fileOverrides && typeof next.fileOverrides === 'object' ? { ...next.fileOverrides } : {},
  };
  if (storeFile) {
    try {
      fs.mkdirSync(path.dirname(storeFile), { recursive: true });
      fs.writeFileSync(storeFile, JSON.stringify(normalized, null, 2), 'utf8');
    } catch {
      // ignore
    }
  }
  return normalized;
}
