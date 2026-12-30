import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteJson } from '../lib/fsUtils';
import { errorMessage } from '../lib/errors';
import { getCullPreviewBuffer } from './cullingService';
import type {
  ColorSyncAnalyzeRequest,
  ColorSyncAnalyzeResult,
  ColorSyncApplyRequest,
  ColorSyncApplyResult,
  ColorSyncGroup,
  ColorSyncLearnResult,
  ColorSyncPhotoMetrics,
  ColorSyncSceneType,
  ColorSyncUndoResult,
  QuickXmpDevelopParams,
  XmpTasteProfileData,
} from '../shared/types';

/**
 * v2.3.0 — AI Đồng Bộ Màu `.xmp` Thông Minh (100% offline, cách ly hoàn toàn).
 * - Đo vector ánh sáng bằng nativeImage 160px (~2ms/ảnh, 10 luồng song song).
 * - Gom nhóm theo ánh sáng, gợi ý ★ Ảnh mẫu, đọc/ghi `.xmp` chuẩn Adobe Camera Raw.
 * - Tự bù Exposure2012 + Temperature + Tint theo từng ảnh + Backup & Undo 1 chạm.
 * - Chấm điểm outlierScore xếp 3–5% tấm khó lên đầu (`⚠️ Cần duyệt tay`).
 * - Closed-Loop Learning từ thao tác sửa tay trong Lightroom Classic (`xmp-taste-profile.json`).
 *
 * AN TOÀN TUYỆT ĐỐI: KHÔNG BAO GIỜ ghi đè hay sửa file RAW (.ARW/.CR3/.NEF) hay JPG gốc.
 */

let tasteProfilePath = '';

export function initXmpColorSyncService(userDataDir: string) {
  tasteProfilePath = path.join(userDataDir, 'xmp-taste-profile.json');
}

const SCENE_LABELS: Record<ColorSyncSceneType, string> = {
  outdoor: 'Ngoài trời sáng',
  indoor_warm: 'Sảnh đèn vàng',
  flash: 'Đánh đèn Flash',
  stage_led: 'Sân khấu LED · ISO cao',
  backlit: 'Ngược sáng · Tương phản mạnh',
};

function createEmptyTasteProfile(): XmpTasteProfileData {
  return {
    version: 1,
    showsLearned: 0,
    editedPhotosLearned: 0,
    updatedAt: 0,
    byScene: {
      outdoor: { biasEV: 0, biasTemp: 0, biasTint: 0, samples: 0 },
      indoor_warm: { biasEV: 0, biasTemp: 0, biasTint: 0, samples: 0 },
      flash: { biasEV: 0, biasTemp: 0, biasTint: 0, samples: 0 },
      stage_led: { biasEV: 0, biasTemp: 0, biasTint: 0, samples: 0 },
      backlit: { biasEV: 0, biasTemp: 0, biasTint: 0, samples: 0 },
    },
  };
}

export async function loadXmpTasteProfile(): Promise<XmpTasteProfileData> {
  if (!tasteProfilePath || !fs.existsSync(tasteProfilePath)) {
    return createEmptyTasteProfile();
  }
  try {
    const raw = JSON.parse(await fsp.readFile(tasteProfilePath, 'utf8')) as Partial<XmpTasteProfileData>;
    const base = createEmptyTasteProfile();
    return {
      version: 1,
      showsLearned: Number(raw.showsLearned) || 0,
      editedPhotosLearned: Number(raw.editedPhotosLearned) || 0,
      updatedAt: Number(raw.updatedAt) || 0,
      byScene: {
        ...base.byScene,
        ...(raw.byScene || {}),
      },
    };
  } catch {
    return createEmptyTasteProfile();
  }
}

export async function resetXmpTasteProfile(): Promise<XmpTasteProfileData> {
  const empty = createEmptyTasteProfile();
  if (tasteProfilePath) {
    await atomicWriteJson(tasteProfilePath, empty).catch(() => {});
  }
  return empty;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const stemOf = (p: string) => p.slice(0, p.length - path.extname(p).length);
const xmpPathOf = (p: string) => `${stemOf(p)}.xmp`;

/** Kiểm tra file .xmp có tồn tại và có chứa thông số phát triển màu Lightroom (`crs:`) hay không. */
export async function inspectXmpDevelopStatus(filePath: string): Promise<{
  hasXmp: boolean;
  hasDevelop: boolean;
  exposure: number;
  temperature: number;
  tint: number;
}> {
  const xp = xmpPathOf(filePath);
  if (!fs.existsSync(xp)) {
    return { hasXmp: false, hasDevelop: false, exposure: 0, temperature: 5500, tint: 0 };
  }
  try {
    const xml = await fsp.readFile(xp, 'utf8');
    const hasDevelop = /crs:(Exposure2012|Temperature|ToneCurvePV2012|Highlights2012|Shadows2012|HasSettings="True")/i.test(xml);
    const exposure = readCrsNumber(xml, 'Exposure2012', 0);
    const rawTemp = readCrsNumber(xml, 'Temperature', 5500);
    const temperature = Math.abs(rawTemp) > 200 ? rawTemp : 5500 + rawTemp * 35;
    const tint = readCrsNumber(xml, 'Tint', 0);
    return { hasXmp: true, hasDevelop, exposure, temperature, tint };
  } catch {
    return { hasXmp: false, hasDevelop: false, exposure: 0, temperature: 5500, tint: 0 };
  }
}

function readCrsNumber(xml: string, key: string, fallback: number): number {
  const m1 = xml.match(new RegExp(`crs:${key}="([^"]+)"`, 'i'));
  if (m1) {
    const n = Number(m1[1]);
    if (Number.isFinite(n)) return n;
  }
  const m2 = xml.match(new RegExp(`<crs:${key}>([^<]+)</crs:${key}>`, 'i'));
  if (m2) {
    const n = Number(m2[1]);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function setOrInsertCrsAttr(xml: string, attrName: string, value: string): string {
  const attrRe = new RegExp(`${attrName}="[^"]*"`, 'i');
  if (attrRe.test(xml)) {
    return xml.replace(attrRe, `${attrName}="${value}"`);
  }
  const tagRe = new RegExp(`<${attrName}>[^<]*</${attrName}>`, 'i');
  if (tagRe.test(xml)) {
    return xml.replace(tagRe, `<${attrName}>${value}</${attrName}>`);
  }
  return xml.replace(/<rdf:Description([\s\S]*?)(\s*\/?)>/, `<rdf:Description$1\n   ${attrName}="${value}"$2>`);
}

function preserveTargetMeta(anchorXml: string, targetExistingXml: string | null, forceRedLabel: boolean): string {
  let out = anchorXml;
  if (!/xmlns:crs\s*=/.test(out)) {
    out = out.replace(
      /<rdf:Description([\s\S]*?)(\s*\/?)>/,
      `<rdf:Description$1\n   xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"$2>`
    );
  }
  if (!/xmlns:xmp\s*=/.test(out)) {
    out = out.replace(
      /<rdf:Description([\s\S]*?)(\s*\/?)>/,
      `<rdf:Description$1\n   xmlns:xmp="http://ns.adobe.com/xap/1.0/"$2>`
    );
  }

  // Giữ nguyên xmp:Rating của ảnh đích (không ghi đè rating từ ảnh mẫu!)
  if (targetExistingXml) {
    const rMatch = targetExistingXml.match(/xmp:Rating="(-?\d+)"/) || targetExistingXml.match(/<xmp:Rating>(-?\d+)<\/xmp:Rating>/);
    if (rMatch) {
      out = setOrInsertCrsAttr(out, 'xmp:Rating', rMatch[1]);
    }
    const lMatch = targetExistingXml.match(/xmp:Label="([^"]+)"/) || targetExistingXml.match(/<xmp:Label>([^<]+)<\/xmp:Label>/);
    if (lMatch && !forceRedLabel) {
      out = setOrInsertCrsAttr(out, 'xmp:Label', lMatch[1]);
    }
  }
  if (forceRedLabel) {
    out = setOrInsertCrsAttr(out, 'xmp:Label', 'Red');
  }
  return out;
}

/** Parse shutter string như "1/250s" hoặc "0.5s" sang số giây. */
function parseShutterSec(shutter?: string): number | null {
  if (!shutter) return null;
  const s = shutter.trim().replace(/s$/i, '');
  if (s.includes('/')) {
    const [a, b] = s.split('/').map(Number);
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0) return a / b;
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Parse aperture string như "f/2.8" sang số f-stop. */
function parseApertureNum(ap?: string): number | null {
  if (!ap) return null;
  const n = Number(ap.replace(/^f\//i, '').trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Đo vector ánh sáng từ ảnh preview 160px bằng Electron nativeImage (~2ms/ảnh, 0 dependency ngoài). */
function measureBitmapLighting(
  jpegBuf: Buffer,
  faceBox?: { x: number; y: number; w: number; h: number } | null
): {
  meanLuma: number;
  faceLuma: number | null;
  p5: number;
  p50: number;
  p95: number;
  highlightClipPct: number;
  shadowCrushPct: number;
  avgA: number;
  avgB: number;
  bgFaceColorDiff: number;
} | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electronMod = require('electron') as typeof import('electron');
    const nativeImage = electronMod?.nativeImage;
    if (!nativeImage) return null;
    const raw = nativeImage.createFromBuffer(jpegBuf);
    if (raw.isEmpty()) return null;
    const small = raw.resize({ width: 160, quality: 'good' });
    const { width: w, height: h } = small.getSize();
    if (w <= 0 || h <= 0) return null;
    const bmp = small.toBitmap(); // BGRA on macOS/Windows
    const total = w * h;
    if (bmp.length < total * 4) return null;

    const hist = new Uint32Array(256);
    let lumaSum = 0;
    let hiClip = 0;
    let shCrush = 0;
    let midCount = 0;
    let aSum = 0;
    let bSum = 0;

    // Vùng khuôn mặt (nếu có tọa độ % từ Apple Vision)
    const fx0 = faceBox ? Math.max(0, Math.floor((faceBox.x / 100) * w)) : -1;
    const fy0 = faceBox ? Math.max(0, Math.floor((faceBox.y / 100) * h)) : -1;
    const fx1 = faceBox ? Math.min(w, Math.ceil(((faceBox.x + faceBox.w) / 100) * w)) : -1;
    const fy1 = faceBox ? Math.min(h, Math.ceil(((faceBox.y + faceBox.h) / 100) * h)) : -1;
    let faceLumaSum = 0;
    let faceCount = 0;
    let faceASum = 0;
    let faceBSum = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const off = (y * w + x) * 4;
        const b = bmp[off] / 255;
        const g = bmp[off + 1] / 255;
        const r = bmp[off + 2] / 255;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const bin = Math.max(0, Math.min(255, Math.round(luma * 255)));
        hist[bin]++;
        lumaSum += luma;
        if (luma > 0.96) hiClip++;
        if (luma < 0.05) shCrush++;

        // Xấp xỉ trục a (xanh lá ↔ hồng tím) & b (xanh dương ↔ vàng ấm) thang -100..+100
        const approxA = (r - g) * 85 + (b - g) * 35;
        const approxB = ((r + g) * 0.5 - b) * 100;

        if (luma > 0.15 && luma < 0.85) {
          aSum += approxA;
          bSum += approxB;
          midCount++;
        }

        if (faceBox && x >= fx0 && x < fx1 && y >= fy0 && y < fy1) {
          faceLumaSum += luma;
          faceASum += approxA;
          faceBSum += approxB;
          faceCount++;
        }
      }
    }

    const percentile = (pct: number): number => {
      const target = total * pct;
      let acc = 0;
      for (let i = 0; i < 256; i++) {
        acc += hist[i];
        if (acc >= target) return i / 255;
      }
      return 1;
    };

    const avgA = midCount > 0 ? aSum / midCount : 0;
    const avgB = midCount > 0 ? bSum / midCount : 0;
    const faceLuma = faceCount >= 12 ? faceLumaSum / faceCount : null;
    const bgFaceColorDiff =
      faceCount >= 12
        ? Math.hypot(faceASum / faceCount - avgA, faceBSum / faceCount - avgB)
        : 0;

    return {
      meanLuma: lumaSum / total,
      faceLuma,
      p5: percentile(0.05),
      p50: percentile(0.5),
      p95: percentile(0.95),
      highlightClipPct: (hiClip / total) * 100,
      shadowCrushPct: (shCrush / total) * 100,
      avgA,
      avgB,
      bgFaceColorDiff,
    };
  } catch {
    return null;
  }
}

function classifySceneType(m: {
  iso?: number;
  hasFlash: boolean;
  ev: number | null;
  highlightClipPct: number;
  faceLuma: number | null;
  p50: number;
  avgB: number;
  avgA: number;
}): ColorSyncSceneType {
  // 1) Ngược sáng gắt: highlight cháy > 10% trong khi mặt/midtone tối
  if (m.highlightClipPct >= 10 && ((m.faceLuma !== null && m.faceLuma < 0.38) || m.p50 < 0.36)) {
    return 'backlit';
  }
  // 2) Đánh đèn Flash
  if (m.hasFlash) {
    return 'flash';
  }
  // 3) Sân khấu LED / ISO cao + ám màu mạnh (tím/xanh/đỏ LED)
  if ((m.iso && m.iso >= 2500) || (Math.abs(m.avgA) > 14 && m.iso && m.iso >= 1250)) {
    return 'stage_led';
  }
  // 4) Ngoài trời sáng (EV cao >= 10.5 hoặc ISO thấp <= 400 + không quá vàng)
  if ((m.ev !== null && m.ev >= 10.2) || ((m.iso ?? 400) <= 400 && m.avgB < 16)) {
    return 'outdoor';
  }
  // 5) Sảnh trong nhà / đèn vàng
  return 'indoor_warm';
}

/**
 * 1A: Quét ánh sáng 10 luồng song song & tự động gom nhóm ánh sáng + gợi ý ★ Ảnh mẫu (Anchor).
 */
export async function analyzeLightingAndCluster(req: ColorSyncAnalyzeRequest): Promise<ColorSyncAnalyzeResult> {
  try {
    const items = req.items || [];
    if (items.length === 0) {
      return { ok: true, dirPath: req.dirPath, groups: [], metricsByPath: {} };
    }

    const metricsByPath: Record<string, ColorSyncPhotoMetrics> = {};
    const CONCURRENCY = 10;
    let cursor = 0;

    const worker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) break;
        const it = items[idx];
        const buf = await getCullPreviewBuffer({
          filePath: it.path,
          sidecarJpgPath: it.sidecarJpgPath,
          quality: 'fit',
        }).catch(() => null);

        const measured = buf ? measureBitmapLighting(buf, it.faceBox) : null;
        const xmpInfo = await inspectXmpDevelopStatus(it.path);

        const fNum = parseApertureNum(it.aperture);
        const tSec = parseShutterSec(it.shutter);
        const iso = it.iso && it.iso > 0 ? it.iso : undefined;
        const ev =
          fNum && tSec && iso
            ? Math.log2((fNum * fNum) / tSec) - Math.log2(iso / 100)
            : null;
        const hasFlash = Boolean(it.flash && /có nổ đèn|fired|on/i.test(it.flash));

        const meanLuma = measured?.meanLuma ?? 0.45;
        const faceLuma = measured?.faceLuma ?? null;
        const p5 = measured?.p5 ?? 0.08;
        const p50 = measured?.p50 ?? 0.45;
        const p95 = measured?.p95 ?? 0.88;
        const highlightClipPct = measured?.highlightClipPct ?? 0;
        const shadowCrushPct = measured?.shadowCrushPct ?? 0;
        const avgA = measured?.avgA ?? 0;
        const avgB = measured?.avgB ?? 0;
        const bgFaceColorDiff = measured?.bgFaceColorDiff ?? 0;

        const sceneType = classifySceneType({
          iso,
          hasFlash,
          ev,
          highlightClipPct,
          faceLuma,
          p50,
          avgB,
          avgA,
        });

        metricsByPath[it.path] = {
          path: it.path,
          name: it.name,
          meanLuma,
          faceLuma,
          p5,
          p50,
          p95,
          highlightClipPct,
          shadowCrushPct,
          avgA,
          avgB,
          bgFaceColorDiff,
          ev,
          iso,
          hasFlash,
          shotTimeMs: it.shotTimeMs || 0,
          sceneType,
          hasXmp: xmpInfo.hasXmp,
          hasDevelopXmp: xmpInfo.hasDevelop,
          sharpnessScore: it.sharpnessScore,
          hasClosedEyes: it.hasClosedEyes,
        };
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => worker()));

    // Gom nhóm ánh sáng theo sceneType (nếu nhóm quá lớn & có 2 dải nhiệt màu tách biệt rõ thì tách thêm sub-cluster)
    const buckets = new Map<string, { sceneType: ColorSyncSceneType; paths: string[]; subTag?: string }>();
    for (const it of items) {
      const m = metricsByPath[it.path];
      if (!m) continue;
      let key: string = m.sceneType;
      let subTag: string | undefined;
      if (m.sceneType === 'indoor_warm' && m.avgB < 6) {
        key = 'indoor_neutral';
        subTag = 'Trong nhà ánh sáng trung tính';
      }
      const existing = buckets.get(key);
      if (existing) {
        existing.paths.push(it.path);
      } else {
        buckets.set(key, { sceneType: m.sceneType, paths: [it.path], subTag });
      }
    }

    // Sắp xếp nhóm từ đông ảnh nhất -> ít nhất và tự chọn 1–2 ★ Ảnh mẫu sát tâm nhất
    const sortedBuckets = Array.from(buckets.entries()).sort((a, b) => b[1].paths.length - a[1].paths.length);
    const groups: ColorSyncGroup[] = sortedBuckets.map(([key, b], gIdx) => {
      const members = b.paths.map((p) => metricsByPath[p]).filter(Boolean);
      const avgLuma = members.reduce((s, m) => s + (m.faceLuma ?? m.p50), 0) / Math.max(1, members.length);
      const avgB = members.reduce((s, m) => s + m.avgB, 0) / Math.max(1, members.length);
      const avgA = members.reduce((s, m) => s + m.avgA, 0) / Math.max(1, members.length);

      // Chấm điểm ứng viên ★ Ảnh mẫu: ưu tiên sát tâm ánh sáng, có khuôn mặt, nét, mở mắt, không cháy sáng
      const scored = members.map((m) => {
        const dist =
          Math.abs((m.faceLuma ?? m.p50) - avgLuma) * 3.0 +
          Math.abs(m.avgB - avgB) * 0.04 +
          Math.abs(m.avgA - avgA) * 0.04;
        let penalty = dist;
        if (m.faceLuma === null) penalty += 0.35;
        if (m.hasClosedEyes) penalty += 1.2;
        if (m.highlightClipPct > 8) penalty += 0.5;
        if (m.shadowCrushPct > 15) penalty += 0.4;
        if (m.sharpnessScore !== undefined && m.sharpnessScore < 35) penalty += 0.6;
        // Ưu tiên ảnh đã có sẵn .xmp develop từ Lightroom
        if (m.hasDevelopXmp) penalty -= 2.0;
        return { path: m.path, score: penalty, shotTimeMs: m.shotTimeMs };
      });
      scored.sort((a, b2) => a.score - b2.score);

      const anchorPaths: string[] = [];
      if (scored.length > 0) anchorPaths.push(scored[0].path);
      // Nếu nhóm đông >= 60 ảnh, gợi ý thêm Ảnh mẫu #2 cách xa về thời gian để phủ đều cả buổi
      if (scored.length >= 60) {
        const firstTime = scored[0].shotTimeMs;
        const second = scored.slice(1, 25).find((c) => Math.abs(c.shotTimeMs - firstTime) > 15 * 60 * 1000);
        if (second) anchorPaths.push(second.path);
      }

      const baseLabel = b.subTag || SCENE_LABELS[b.sceneType];
      return {
        id: `grp_${gIdx + 1}_${key}`,
        name: `Nhóm ${gIdx + 1} · ${baseLabel}`,
        sceneType: b.sceneType,
        photoPaths: b.paths,
        anchorPaths,
        avgLuma,
        avgTempTintHint: avgB > 14 ? 'Ánh sáng ấm / đèn vàng' : avgB < -6 ? 'Ánh sáng lạnh / LED' : 'Trung tính',
      };
    });

    return { ok: true, dirPath: req.dirPath, groups, metricsByPath };
  } catch (err) {
    return { ok: false, dirPath: req.dirPath, groups: [], metricsByPath: {}, error: errorMessage(err) };
  }
}

/** Quét nhanh lại trạng thái `.xmp` của các Ảnh Mẫu sau khi người dùng bấm Cmd+S trong Lightroom. */
export async function checkAnchorXmpStatus(paths: string[]): Promise<Record<string, { hasXmp: boolean; hasDevelop: boolean }>> {
  const out: Record<string, { hasXmp: boolean; hasDevelop: boolean }> = {};
  await Promise.all(
    paths.map(async (p) => {
      const st = await inspectXmpDevelopStatus(p);
      out[p] = { hasXmp: st.hasXmp, hasDevelop: st.hasDevelop };
    })
  );
  return out;
}

interface BackupManifest {
  createdAt: number;
  dirPath: string;
  entries: Array<{ xmpPath: string; backupFile: string | null }>;
}

interface ColorSyncSnapshotItem {
  path: string;
  groupId: string;
  sceneType: ColorSyncSceneType;
  anchorPath: string;
  syncedExposure: number;
  syncedTemp: number;
  syncedTint: number;
  deltaEV: number;
  deltaTemp: number;
  deltaTint: number;
  outlierScore: number;
  outlierReasons: string[];
}

interface ColorSyncSnapshotFile {
  version: 1;
  syncedAt: number;
  dirPath: string;
  items: Record<string, ColorSyncSnapshotItem>;
}

/**
 * 1C + Tính năng 2: Đồng bộ `.xmp` cho cả nhóm/show + Tự bù Exposure & WB + Backup & Outlier Score + Lưu Snapshot học gu.
 */
export async function applyColorSyncXmp(req: ColorSyncApplyRequest): Promise<ColorSyncApplyResult> {
  try {
    const { dirPath, groups, metricsByPath, markOutliersRed } = req;
    const taste = await loadXmpTasteProfile();

    const backupRoot = path.join(dirPath, '.tahy-xmp-backup');
    const stamp = String(Date.now());
    const backupDir = path.join(backupRoot, stamp);
    await fsp.mkdir(backupDir, { recursive: true });

    const backupEntries: Array<{ xmpPath: string; backupFile: string | null }> = [];
    const snapshotItems: Record<string, ColorSyncSnapshotItem> = {};
    const outliers: Array<{ path: string; outlierScore: number; reasons: string[]; deltaEV: number; deltaTemp: number; deltaTint: number }> = [];

    let syncedCount = 0;
    let skippedGroups = 0;

    for (const grp of groups) {
      // Đọc tất cả Ảnh Mẫu đã có .xmp hợp lệ trong nhóm
      const validAnchors: Array<{
        path: string;
        xml: string;
        exposure: number;
        temperature: number;
        tint: number;
        metrics: ColorSyncPhotoMetrics;
      }> = [];

      for (const ap of grp.anchorPaths) {
        const xp = xmpPathOf(ap);
        if (!fs.existsSync(xp)) continue;
        try {
          const xml = await fsp.readFile(xp, 'utf8');
          if (!xml.includes('<rdf:Description')) continue;
          const status = await inspectXmpDevelopStatus(ap);
          const m = metricsByPath[ap];
          if (m) {
            validAnchors.push({
              path: ap,
              xml,
              exposure: status.exposure,
              temperature: status.temperature,
              tint: status.tint,
              metrics: m,
            });
          }
        } catch {
          // ignore
        }
      }

      if (validAnchors.length === 0) {
        skippedGroups++;
        continue;
      }

      const sceneBias = taste.byScene[grp.sceneType] || { biasEV: 0, biasTemp: 0, biasTint: 0, samples: 0 };
      const groupMembers = grp.photoPaths.map((p) => metricsByPath[p]).filter(Boolean);
      const groupAvgLuma =
        groupMembers.reduce((s, m) => s + (m.faceLuma ?? m.p50), 0) / Math.max(1, groupMembers.length);

      // Xử lý song song 12 file/lần để ghi 1.000 file .xmp trong vài giây
      const BATCH = 12;
      for (let i = 0; i < grp.photoPaths.length; i += BATCH) {
        const slice = grp.photoPaths.slice(i, i + BATCH);
        await Promise.all(
          slice.map(async (photoPath) => {
            const pm = metricsByPath[photoPath];
            if (!pm) return;
            // Không ghi đè file .xmp của chính Ảnh Mẫu!
            if (validAnchors.some((a) => a.path === photoPath)) return;

            // Chọn Ảnh Mẫu gần nhất về ánh sáng + thời gian chụp
            let anchor = validAnchors[0];
            if (validAnchors.length > 1) {
              let bestD = Infinity;
              for (const cand of validAnchors) {
                const dLuma = Math.abs((pm.faceLuma ?? pm.p50) - (cand.metrics.faceLuma ?? cand.metrics.p50)) * 3;
                const dColor = Math.abs(pm.avgB - cand.metrics.avgB) * 0.03;
                const dTime = Math.min(2, Math.abs(pm.shotTimeMs - cand.metrics.shotTimeMs) / (30 * 60 * 1000));
                const d = dLuma + dColor + dTime;
                if (d < bestD) {
                  bestD = d;
                  anchor = cand;
                }
              }
            }

            // 1) Tính bù phơi sáng riêng (ưu tiên faceLuma nếu cả 2 có mặt, fallback P50)
            const useFace = pm.faceLuma !== null && anchor.metrics.faceLuma !== null;
            const anchorLuma = Math.max(0.06, useFace ? anchor.metrics.faceLuma! : anchor.metrics.p50);
            const photoLuma = Math.max(0.06, useFace ? pm.faceLuma! : pm.p50);
            let deltaEV = clamp(Math.log2(anchorLuma / photoLuma) * 0.85, -1.8, 1.8);
            // Chống cháy highlight nếu ảnh đích đã có P95 cao
            if (deltaEV > 0 && pm.p95 > 0.88) {
              const headroom = clamp((0.98 - pm.p95) / 0.1, 0.25, 1);
              deltaEV = deltaEV * headroom;
            }
            deltaEV = Math.round(deltaEV * 100) / 100;

            // 2) Tính bù nhiệt màu & sắc độ (Temperature & Tint)
            const deltaTemp = Math.round(clamp((anchor.metrics.avgB - pm.avgB) * 52, -1200, 1200) / 10) * 10;
            const deltaTint = Math.round(clamp((anchor.metrics.avgA - pm.avgA) * 1.35, -25, 25));

            // 3) Cộng gu màu đã học (Closed-Loop Learning)
            const finalExposure = Math.round(clamp(anchor.exposure + deltaEV + sceneBias.biasEV, -5, 5) * 100) / 100;
            const finalTemp = Math.round(clamp(anchor.temperature + deltaTemp + sceneBias.biasTemp, 2000, 50000));
            const finalTint = Math.round(clamp(anchor.tint + deltaTint + sceneBias.biasTint, -150, 150));

            // 4) Chấm điểm rủi ro lệch màu/sáng (outlierScore 0–100)
            let score = 0;
            const reasons: string[] = [];
            if (Math.abs(deltaEV) >= 0.7) {
              score += clamp(Math.abs(deltaEV) * 32, 22, 48);
              reasons.push(`Bù ${deltaEV > 0 ? '+' : ''}${deltaEV.toFixed(2)} EV`);
            }
            if (Math.abs(deltaTemp) >= 450) {
              score += clamp(Math.abs(deltaTemp) / 22, 18, 35);
              reasons.push(`Bù ${deltaTemp > 0 ? '+' : ''}${deltaTemp}K`);
            }
            if (Math.abs(deltaTint) >= 12) {
              score += clamp(Math.abs(deltaTint) * 1.4, 15, 28);
              reasons.push(`Tint ${deltaTint > 0 ? '+' : ''}${deltaTint}`);
            }
            if (pm.highlightClipPct > 12 && (pm.faceLuma !== null ? pm.faceLuma < 0.4 : pm.p50 < 0.38)) {
              score += 28;
              reasons.push('Ngược sáng');
            }
            if (pm.sceneType === 'stage_led' || pm.bgFaceColorDiff > 24) {
              score += 22;
              reasons.push('Đèn LED / Ánh sáng hỗn hợp');
            }
            if (Math.abs((pm.faceLuma ?? pm.p50) - groupAvgLuma) > 0.22) {
              score += 18;
              if (reasons.length === 0) reasons.push('Lệch mạnh so với mẫu');
            }
            const outlierScore = Math.min(100, Math.round(score));
            const isOutlier = outlierScore >= 40;

            // 5) Backup .xmp cũ (nếu có) trước khi ghi
            const targetXmp = xmpPathOf(photoPath);
            let existingXml: string | null = null;
            let backupFile: string | null = null;
            if (fs.existsSync(targetXmp)) {
              existingXml = await fsp.readFile(targetXmp, 'utf8').catch(() => null);
              const safeName = `${syncedCount}_${path.basename(targetXmp)}`;
              backupFile = path.join(backupDir, safeName);
              await fsp.copyFile(targetXmp, backupFile).catch(() => {
                backupFile = null;
              });
            }
            backupEntries.push({ xmpPath: targetXmp, backupFile });

            // 6) Tạo XML .xmp giữ nguyên 100% Look của Ảnh Mẫu + ghi Exposure2012, Temperature, Tint, WhiteBalance="Custom"
            let nextXml = preserveTargetMeta(anchor.xml, existingXml, Boolean(markOutliersRed && isOutlier));
            const expStr = finalExposure >= 0 ? `+${finalExposure.toFixed(2)}` : finalExposure.toFixed(2);
            const tintStr = finalTint >= 0 ? `+${finalTint}` : String(finalTint);
            nextXml = setOrInsertCrsAttr(nextXml, 'crs:Exposure2012', expStr);
            nextXml = setOrInsertCrsAttr(nextXml, 'crs:Temperature', String(finalTemp));
            nextXml = setOrInsertCrsAttr(nextXml, 'crs:Tint', tintStr);
            nextXml = setOrInsertCrsAttr(nextXml, 'crs:WhiteBalance', 'Custom');
            nextXml = setOrInsertCrsAttr(nextXml, 'crs:HasSettings', 'True');

            await fsp.writeFile(targetXmp, nextXml, 'utf8');
            syncedCount++;

            snapshotItems[photoPath] = {
              path: photoPath,
              groupId: grp.id,
              sceneType: grp.sceneType,
              anchorPath: anchor.path,
              syncedExposure: finalExposure,
              syncedTemp: finalTemp,
              syncedTint: finalTint,
              deltaEV,
              deltaTemp,
              deltaTint,
              outlierScore,
              outlierReasons: reasons,
            };

            if (outlierScore > 0) {
              outliers.push({
                path: photoPath,
                outlierScore,
                reasons: reasons.length > 0 ? reasons : ['Lệch sáng nhẹ'],
                deltaEV,
                deltaTemp,
                deltaTint,
              });
            }
          })
        );
      }
    }

    // Lưu manifest backup để Hoàn tác (Undo) 1 chạm
    const manifest: BackupManifest = { createdAt: Date.now(), dirPath, entries: backupEntries };
    await atomicWriteJson(path.join(backupDir, 'manifest.json'), manifest);

    // Lưu Snapshot học gu (Tính năng 4)
    const snapshot: ColorSyncSnapshotFile = {
      version: 1,
      syncedAt: Date.now(),
      dirPath,
      items: snapshotItems,
    };
    await atomicWriteJson(path.join(dirPath, 'tahy-color-sync-snapshot.json'), snapshot);

    // Xếp tấm khó nhất (outlierScore cao nhất) lên đầu danh sách Cần duyệt tay (lấy >= 40 điểm hoặc tối thiểu top 5%)
    outliers.sort((a, b) => b.outlierScore - a.outlierScore);
    const minTop5 = Math.max(1, Math.ceil(syncedCount * 0.05));
    const reviewList = outliers.filter((o, idx) => o.outlierScore >= 40 || (idx < minTop5 && o.outlierScore >= 20));

    return {
      ok: true,
      syncedCount,
      skippedGroups,
      backupId: stamp,
      reviewOutliers: reviewList,
    };
  } catch (err) {
    return {
      ok: false,
      syncedCount: 0,
      skippedGroups: 0,
      reviewOutliers: [],
      error: errorMessage(err),
    };
  }
}

/** Hoàn tác (Undo) 1 chạm lần đồng bộ `.xmp` gần nhất trong thư mục show. */
export async function undoLastColorSync(dirPath: string): Promise<ColorSyncUndoResult> {
  try {
    const backupRoot = path.join(dirPath, '.tahy-xmp-backup');
    if (!fs.existsSync(backupRoot)) {
      return { ok: false, restored: 0, removed: 0, error: 'Chưa có bản sao lưu đồng bộ nào để hoàn tác.' };
    }
    const stamps = (await fsp.readdir(backupRoot)).filter((n) => /^\d+$/.test(n)).sort().reverse();
    if (stamps.length === 0) {
      return { ok: false, restored: 0, removed: 0, error: 'Không tìm thấy bản sao lưu .xmp gần nhất.' };
    }
    const latestDir = path.join(backupRoot, stamps[0]);
    const manifestPath = path.join(latestDir, 'manifest.json');
    const manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8')) as BackupManifest;

    let restored = 0;
    let removed = 0;
    for (const ent of manifest.entries) {
      if (ent.backupFile && fs.existsSync(ent.backupFile)) {
        await fsp.copyFile(ent.backupFile, ent.xmpPath).catch(() => {});
        restored++;
      } else if (fs.existsSync(ent.xmpPath)) {
        await fsp.unlink(ent.xmpPath).catch(() => {});
        removed++;
      }
    }
    await fsp.rm(latestDir, { recursive: true, force: true }).catch(() => {});
    return { ok: true, restored, removed };
  } catch (err) {
    return { ok: false, restored: 0, removed: 0, error: errorMessage(err) };
  }
}

/**
 * Tính năng 4: Closed-Loop Learning — Đọc lại các file `.xmp` người dùng đã sửa tay trong Lightroom Classic,
 * so sánh với `tahy-color-sync-snapshot.json` và cập nhật hồ sơ gu màu cá nhân (EMA) tại `userData/xmp-taste-profile.json`.
 */
export async function learnFromLightroomEdits(dirPath: string): Promise<ColorSyncLearnResult> {
  try {
    const snapPath = path.join(dirPath, 'tahy-color-sync-snapshot.json');
    if (!fs.existsSync(snapPath)) {
      return {
        ok: false,
        editedCount: 0,
        profile: await loadXmpTasteProfile(),
        error: 'Chưa có dữ liệu lần đồng bộ gần nhất trong thư mục này. Hãy đồng bộ .xmp trước.',
      };
    }

    const snap = JSON.parse(await fsp.readFile(snapPath, 'utf8')) as ColorSyncSnapshotFile;
    const profile = await loadXmpTasteProfile();

    const accum: Record<ColorSyncSceneType, { evSum: number; tempSum: number; tintSum: number; count: number }> = {
      outdoor: { evSum: 0, tempSum: 0, tintSum: 0, count: 0 },
      indoor_warm: { evSum: 0, tempSum: 0, tintSum: 0, count: 0 },
      flash: { evSum: 0, tempSum: 0, tintSum: 0, count: 0 },
      stage_led: { evSum: 0, tempSum: 0, tintSum: 0, count: 0 },
      backlit: { evSum: 0, tempSum: 0, tintSum: 0, count: 0 },
    };

    let editedCount = 0;
    const entries = Object.values(snap.items || {});
    for (const item of entries) {
      const cur = await inspectXmpDevelopStatus(item.path);
      if (!cur.hasDevelop) continue;
      const diffEV = cur.exposure - item.syncedExposure;
      const diffTemp = cur.temperature - item.syncedTemp;
      const diffTint = cur.tint - item.syncedTint;

      if (Math.abs(diffEV) >= 0.05 || Math.abs(diffTemp) >= 50 || Math.abs(diffTint) >= 2) {
        const bucket = accum[item.sceneType];
        if (bucket) {
          bucket.evSum += clamp(diffEV, -1.5, 1.5);
          bucket.tempSum += clamp(diffTemp, -1000, 1000);
          bucket.tintSum += clamp(diffTint, -25, 25);
          bucket.count++;
          editedCount++;
        }
      }
    }

    if (editedCount === 0) {
      return {
        ok: true,
        editedCount: 0,
        profile,
        message: 'Chưa thấy tấm nào có thay đổi mới trong .xmp (nhớ bấm Cmd+S trong Lightroom Classic trước khi học).',
      };
    }

    // Cập nhật trung bình trượt mượt (EMA, alpha = 0.25) cho từng bối cảnh ánh sáng
    const ALPHA = 0.25;
    (Object.keys(accum) as ColorSyncSceneType[]).forEach((sc) => {
      const b = accum[sc];
      if (b.count === 0) return;
      const meanEV = b.evSum / b.count;
      const meanTemp = b.tempSum / b.count;
      const meanTint = b.tintSum / b.count;
      const prev = profile.byScene[sc];
      if (prev.samples === 0) {
        profile.byScene[sc] = {
          biasEV: Math.round(clamp(meanEV, -0.8, 0.8) * 100) / 100,
          biasTemp: Math.round(clamp(meanTemp, -600, 600)),
          biasTint: Math.round(clamp(meanTint, -15, 15)),
          samples: b.count,
        };
      } else {
        profile.byScene[sc] = {
          biasEV: Math.round(clamp(prev.biasEV * (1 - ALPHA) + meanEV * ALPHA, -0.8, 0.8) * 100) / 100,
          biasTemp: Math.round(clamp(prev.biasTemp * (1 - ALPHA) + meanTemp * ALPHA, -600, 600)),
          biasTint: Math.round(clamp(prev.biasTint * (1 - ALPHA) + meanTint * ALPHA, -15, 15)),
          samples: prev.samples + b.count,
        };
      }
    });

    profile.showsLearned += 1;
    profile.editedPhotosLearned += editedCount;
    profile.updatedAt = Date.now();
    if (tasteProfilePath) {
      await atomicWriteJson(tasteProfilePath, profile);
    }

    return {
      ok: true,
      editedCount,
      profile,
      message: `Đã học gu màu từ ${editedCount} tấm bạn sửa tay trong Lightroom!`,
    };
  } catch (err) {
    return {
      ok: false,
      editedCount: 0,
      profile: await loadXmpTasteProfile(),
      error: errorMessage(err),
    };
  }
}

/**
 * v2.4.0: Lưu nhanh thông số chỉnh màu cơ bản vào file sidecar `.xmp` chuẩn Adobe Camera Raw cho Ảnh Mẫu.
 * Giữ nguyên mọi rating/label/crs:* khác nếu file .xmp đã tồn tại; KHÔNG BAO GIỜ chạm vào file RAW/JPG gốc.
 */
export async function saveAnchorQuickXmp(req: {
  filePath: string;
  params: QuickXmpDevelopParams;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!req?.filePath || !fs.existsSync(req.filePath)) {
      return { ok: false, error: 'File ảnh mẫu không tồn tại.' };
    }
    const xp = xmpPathOf(req.filePath);
    let xml = fs.existsSync(xp) ? await fsp.readFile(xp, 'utf8').catch(() => '') : '';
    if (!xml || !xml.includes('<rdf:Description')) {
      xml = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="TAHY MEDIA 2.4.0">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
   xmlns:xmp="http://ns.adobe.com/xap/1.0/"
   xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"/>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;
    }
    if (!/xmlns:crs\s*=/.test(xml)) {
      xml = xml.replace(
        /<rdf:Description([\s\S]*?)(\s*\/?)>/,
        `<rdf:Description$1\n   xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"$2>`
      );
    }
    const p = req.params;
    const fmtSigned = (v: number, digits = 0) => {
      const s = digits > 0 ? v.toFixed(digits) : String(Math.round(v));
      return v >= 0 ? `+${s}` : s;
    };
    xml = setOrInsertCrsAttr(xml, 'crs:Exposure2012', fmtSigned(clamp(p.exposure, -5, 5), 2));
    xml = setOrInsertCrsAttr(xml, 'crs:Contrast2012', fmtSigned(clamp(p.contrast, -100, 100)));
    xml = setOrInsertCrsAttr(xml, 'crs:Highlights2012', fmtSigned(clamp(p.highlights, -100, 100)));
    xml = setOrInsertCrsAttr(xml, 'crs:Shadows2012', fmtSigned(clamp(p.shadows, -100, 100)));
    xml = setOrInsertCrsAttr(xml, 'crs:Temperature', String(Math.round(clamp(p.temperature, 2000, 50000))));
    xml = setOrInsertCrsAttr(xml, 'crs:Tint', fmtSigned(clamp(p.tint, -150, 150)));
    xml = setOrInsertCrsAttr(xml, 'crs:Saturation', fmtSigned(clamp(p.saturation, -100, 100)));
    xml = setOrInsertCrsAttr(xml, 'crs:WhiteBalance', 'Custom');
    xml = setOrInsertCrsAttr(xml, 'crs:HasSettings', 'True');
    xml = setOrInsertCrsAttr(xml, 'crs:ProcessVersion', '15.4');

    await fsp.writeFile(xp, xml, 'utf8');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

/**
 * v2.5.15: Ghi non-destructive góc cân thẳng chân trời (`crs:StraightenAngle` + `crs:CropAngle` + `crs:HasCrop`)
 * vào file sidecar `.xmp` chuẩn Adobe Camera Raw / Lightroom Classic.
 * Nếu file `.xmp` đã tồn tại từ `Đồng bộ màu AI` hoặc `Quick Develop`, chỉ cập nhật/bổ sung tag góc xoay,
 * tuyệt đối không làm mất các thông số màu/exposure/rating/label đang có và KHÔNG BAO GIỜ chạm file RAW/JPG gốc.
 */
export async function saveStraightenXmp(req: {
  filePath: string;
  angleDeg: number;
}): Promise<{ ok: boolean; angleDeg: number; error?: string }> {
  try {
    if (!req?.filePath || !fs.existsSync(req.filePath)) {
      return { ok: false, angleDeg: 0, error: 'File ảnh không tồn tại.' };
    }
    const clampedAngle = Math.round(clamp(Number(req.angleDeg) || 0, -45, 45) * 10) / 10;
    const isReset = Math.abs(clampedAngle) < 0.05;
    const xp = xmpPathOf(req.filePath);
    let xml = fs.existsSync(xp) ? await fsp.readFile(xp, 'utf8').catch(() => '') : '';
    if (!xml || !xml.includes('<rdf:Description')) {
      xml = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="TAHY MEDIA 2.5.15">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
   xmlns:xmp="http://ns.adobe.com/xap/1.0/"
   xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"/>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;
    }
    if (!/xmlns:crs\s*=/.test(xml)) {
      xml = xml.replace(
        /<rdf:Description([\s\S]*?)(\s*\/?)>/,
        `<rdf:Description$1\n   xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"$2>`
      );
    }

    if (isReset) {
      xml = setOrInsertCrsAttr(xml, 'crs:StraightenAngle', '0');
      xml = setOrInsertCrsAttr(xml, 'crs:CropAngle', '0');
      xml = setOrInsertCrsAttr(xml, 'crs:HasCrop', 'False');
    } else {
      const angleStr = clampedAngle.toFixed(1);
      xml = setOrInsertCrsAttr(xml, 'crs:StraightenAngle', angleStr);
      xml = setOrInsertCrsAttr(xml, 'crs:CropAngle', angleStr);
      xml = setOrInsertCrsAttr(xml, 'crs:CropConstrainToWarp', '1');
      xml = setOrInsertCrsAttr(xml, 'crs:HasCrop', 'True');
      xml = setOrInsertCrsAttr(xml, 'crs:HasSettings', 'True');
    }

    await fsp.writeFile(xp, xml, 'utf8');
    return { ok: true, angleDeg: isReset ? 0 : clampedAngle };
  } catch (err) {
    return { ok: false, angleDeg: 0, error: errorMessage(err) };
  }
}
