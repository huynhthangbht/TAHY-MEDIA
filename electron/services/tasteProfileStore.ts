import fs from 'node:fs/promises';
import path from 'node:path';
import type { TasteProfileData, TasteSample } from '../shared/types';

let profileFilePath = '';

export const EMPTY_TASTE_PROFILE: TasteProfileData = {
  version: 1,
  learnedShows: 0,
  totalPicked: 0,
  totalSkipped: 0,
  pickedCentroid: [],
  skippedCentroid: [],
  avgFaceQuality: 0.65,
  avgSharpness: 85,
  avgLuma: 122,
  avgPersonCount: 2,
  updatedAt: 0,
};

export function initTasteProfileStore(userDataDir: string) {
  profileFilePath = path.join(userDataDir, 'taste-profile.json');
}

export async function loadTasteProfile(): Promise<TasteProfileData> {
  if (!profileFilePath) return { ...EMPTY_TASTE_PROFILE };
  try {
    const raw = await fs.readFile(profileFilePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<TasteProfileData>;
    if (parsed && parsed.version === 1) {
      return {
        ...EMPTY_TASTE_PROFILE,
        ...parsed,
        pickedCentroid: Array.isArray(parsed.pickedCentroid) ? parsed.pickedCentroid : [],
        skippedCentroid: Array.isArray(parsed.skippedCentroid) ? parsed.skippedCentroid : [],
      };
    }
  } catch {
    // chưa có file
  }
  return { ...EMPTY_TASTE_PROFILE };
}

function mergeCentroids(oldVec: number[], oldWeight: number, newVecs: number[][]): number[] {
  const valid = newVecs.filter((v) => Array.isArray(v) && v.length > 0);
  if (valid.length === 0) return oldVec;
  const dims = valid[0].length;
  const acc = new Array<number>(dims).fill(0);
  const wOld = oldVec.length === dims ? Math.min(oldWeight, 400) : 0;
  for (let d = 0; d < dims; d++) {
    acc[d] = wOld > 0 ? oldVec[d] * wOld : 0;
  }
  for (const v of valid) {
    if (v.length !== dims) continue;
    for (let d = 0; d < dims; d++) acc[d] += v[d];
  }
  let normSq = 0;
  for (let d = 0; d < dims; d++) normSq += acc[d] * acc[d];
  const norm = Math.sqrt(normSq) || 1;
  return acc.map((x) => Math.round((x / norm) * 10000) / 10000);
}

function mergeScalar(oldVal: number, oldN: number, vals: number[]): number {
  if (vals.length === 0) return oldVal;
  const sumNew = vals.reduce((a, b) => a + b, 0);
  const wOld = Math.min(oldN, 400);
  return Math.round(((oldVal * wOld + sumNew) / (wOld + vals.length)) * 100) / 100;
}

/**
 * Học gu 100% offline từ show vừa lọc xong (< 5ms/ảnh):
 * So sánh đặc trưng (FeaturePrint + faceCaptureQuality + sharpness + luma + personCount)
 * giữa ảnh bạn Pick và ảnh bạn bỏ qua/Loại, lưu bền vững vào userData/taste-profile.json.
 */
export async function learnTasteFromShow(req: {
  picked: TasteSample[];
  skipped: TasteSample[];
}): Promise<TasteProfileData> {
  const prev = await loadTasteProfile();
  const picked = Array.isArray(req.picked) ? req.picked : [];
  const skipped = Array.isArray(req.skipped) ? req.skipped : [];
  if (picked.length === 0 && skipped.length === 0) return prev;

  const next: TasteProfileData = {
    version: 1,
    learnedShows: prev.learnedShows + 1,
    totalPicked: prev.totalPicked + picked.length,
    totalSkipped: prev.totalSkipped + skipped.length,
    pickedCentroid: mergeCentroids(
      prev.pickedCentroid,
      prev.totalPicked,
      picked.map((s) => s.imageFeature || [])
    ),
    skippedCentroid: mergeCentroids(
      prev.skippedCentroid,
      prev.totalSkipped,
      skipped.map((s) => s.imageFeature || [])
    ),
    avgFaceQuality: mergeScalar(
      prev.avgFaceQuality,
      prev.totalPicked,
      picked.map((s) => s.faceCaptureQuality).filter((v) => Number.isFinite(v) && v > 0)
    ),
    avgSharpness: mergeScalar(
      prev.avgSharpness,
      prev.totalPicked,
      picked.map((s) => s.sharpnessScore).filter((v) => Number.isFinite(v) && v > 0)
    ),
    avgLuma: mergeScalar(
      prev.avgLuma,
      prev.totalPicked,
      picked.map((s) => s.avgLuma).filter((v) => Number.isFinite(v) && v > 0)
    ),
    avgPersonCount: mergeScalar(
      prev.avgPersonCount,
      prev.totalPicked,
      picked.map((s) => s.personCount).filter((v) => Number.isFinite(v))
    ),
    updatedAt: Date.now(),
  };

  if (profileFilePath) {
    await fs.mkdir(path.dirname(profileFilePath), { recursive: true });
    const tmp = `${profileFilePath}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
    await fs.rename(tmp, profileFilePath);
  }
  return next;
}

export async function resetTasteProfile(): Promise<TasteProfileData> {
  const empty = { ...EMPTY_TASTE_PROFILE, updatedAt: Date.now() };
  if (profileFilePath) {
    await fs.unlink(profileFilePath).catch(() => {});
  }
  return empty;
}
