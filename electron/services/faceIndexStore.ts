import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import type { FaceIndexPhotoRecord, FaceSearchMatch } from '../shared/types';

interface FaceIndexFile {
  token: string;
  updatedAt: number;
  photos: FaceIndexPhotoRecord[];
}

const ramCache = new Map<string, FaceIndexPhotoRecord[]>();

function indexFilePath(token: string): string {
  const safe = (token || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(app.getPath('userData'), `faces-${safe}.json`);
}

/** Tìm thư mục chứa offline face-api.js & model weights (chạy được cả dev lẫn .dmg đóng gói). */
export function resolveFaceModelsDir(): string {
  const candidates = [
    path.join(process.resourcesPath || '', 'face-models'),
    path.join(app.getAppPath(), 'build', 'face-models'),
    path.join(process.cwd(), 'build', 'face-models'),
  ];
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'face-api.js'))) {
      return dir;
    }
  }
  return candidates[1];
}

export function saveFaceIndex(token: string, records: FaceIndexPhotoRecord[]): { totalPhotos: number; totalFaces: number } {
  const compact: FaceIndexPhotoRecord[] = records.map((r) => ({
    id: r.id,
    descriptors: (r.descriptors || []).map((vec) => vec.map((n) => Math.round(n * 10000) / 10000)),
  }));
  ramCache.set(token, compact);
  const payload: FaceIndexFile = {
    token,
    updatedAt: Date.now(),
    photos: compact,
  };
  try {
    const fp = indexFilePath(token);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(payload), 'utf8');
  } catch {
    // ignore write errors
  }
  let totalFaces = 0;
  for (const p of compact) totalFaces += p.descriptors.length;
  return { totalPhotos: compact.length, totalFaces };
}

export function loadFaceIndex(token: string): FaceIndexPhotoRecord[] {
  const cached = ramCache.get(token);
  if (cached) return cached;
  try {
    const fp = indexFilePath(token);
    if (!fs.existsSync(fp)) return [];
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as Partial<FaceIndexFile>;
    const photos = Array.isArray(parsed.photos) ? parsed.photos : [];
    ramCache.set(token, photos);
    return photos;
  } catch {
    return [];
  }
}

export function deleteFaceIndex(token: string): void {
  ramCache.delete(token);
  try {
    const fp = indexFilePath(token);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  } catch {
    // ignore
  }
}

function euclideanDistance(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 99;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function mergeFaceIndex(
  token: string,
  newRecords: FaceIndexPhotoRecord[]
): { totalPhotos: number; totalFaces: number } {
  const existing = loadFaceIndex(token);
  const byId = new Map<string, FaceIndexPhotoRecord>();
  for (const r of existing) byId.set(r.id, r);
  for (const r of newRecords) {
    byId.set(r.id, {
      id: r.id,
      descriptors: (r.descriptors || []).map((vec) => vec.map((n) => Math.round(n * 10000) / 10000)),
    });
  }
  const merged = Array.from(byId.values());
  return saveFaceIndex(token, merged);
}

/** So khớp vector khuôn mặt query với toàn bộ ảnh đã quét của album (< 5ms cho 3.000 ảnh). */
export function searchFaceIndex(
  token: string,
  queryDescriptor: number[],
  threshold = 0.48
): FaceSearchMatch[] {
  if (!Array.isArray(queryDescriptor) || queryDescriptor.length < 64) return [];
  const photos = loadFaceIndex(token);
  const hits: FaceSearchMatch[] = [];
  for (const photo of photos) {
    let best = 99;
    for (const vec of photo.descriptors || []) {
      const dist = euclideanDistance(queryDescriptor, vec);
      if (dist < best) best = dist;
    }
    if (best <= threshold) {
      hits.push({ id: photo.id, distance: Math.round(best * 1000) / 1000 });
    }
  }
  hits.sort((a, b) => a.distance - b.distance);
  return hits;
}
