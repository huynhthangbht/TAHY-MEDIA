import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import type {
  AiBlurType,
  AiExposureIssue,
  AiPersonCategory,
  CullAiEntry,
  CullAiFaceDetail,
  CullAiOverlayBox,
} from '../shared/types';
import { ensureCullPreviewFilePath } from './cullingService';

interface RawVisionPerson {
  x: number;
  y: number;
  w: number;
  h: number;
  confidence: number;
}

interface RawVisionFace {
  x: number;
  y: number;
  w: number;
  h: number;
  quality: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  leftEAR: number;
  rightEAR: number;
  minEAR: number;
  sharpness: number;
  avgLuma: number;
  clippedWhitePct: number;
  feature?: number[];
  // v2.3.1 optional raw fields
  eyeSharpness?: number;
  headYawRad?: number;
  blinkScore?: number;
  detectedViaTile?: boolean;
}

interface RawVisionResult {
  id: string;
  ok: boolean;
  error?: string;
  width: number;
  height: number;
  persons: RawVisionPerson[];
  faces: RawVisionFace[];
  bgSharpness: number;
  frameSharpness: number;
  motionAnisotropy: number;
  frameAvgLuma: number;
  frameClippedWhitePct: number;
  imageFeature?: number[];
  horizonAngleDeg?: number | null;
  horizonConfidence?: number | null;
}

export interface VisionBatchInput {
  id: string;
  filePath?: string;
  sidecarJpgPath?: string;
  dataUrl?: string;
  mtimeMs: number;
  orientation?: number;
}

let cachedBinaryPath: string | null = null;

export function resolveVisionCliBinary(): string | null {
  if (cachedBinaryPath && fs.existsSync(cachedBinaryPath)) return cachedBinaryPath;
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', 'tahy-vision-cli'),
    path.join(app.getAppPath(), 'build', 'bin', 'tahy-vision-cli'),
    path.resolve(__dirname, '../../build/bin/tahy-vision-cli'),
    path.resolve(__dirname, '../../../build/bin/tahy-vision-cli'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) {
      cachedBinaryPath = c;
      return c;
    }
  }
  return null;
}

function runVisionCli(inputs: Array<{ id: string; path: string }>): Promise<RawVisionResult[]> {
  return new Promise((resolve, reject) => {
    const bin = resolveVisionCliBinary();
    if (!bin) {
      reject(new Error('Không tìm thấy binary tahy-vision-cli (Apple Vision Native).'));
      return;
    }
    const child = spawn(bin, ['--stdin'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        reject(new Error('tahy-vision-cli timeout (90s)'));
      }
    }, 90_000);

    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.stderr.on('data', (d: Buffer) => errChunks.push(d));
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(chunks).toString('utf8').trim();
      if (code !== 0 && !stdout) {
        reject(new Error(Buffer.concat(errChunks).toString('utf8').slice(0, 240) || `tahy-vision-cli exit ${code}`));
        return;
      }
      try {
        // v2.5.19: Tách mảng JSON sạch ngay cả khi Apple Vision in thêm dòng log diagnostic trước dấu `[`
        const firstBracket = stdout.indexOf('[');
        const lastBracket = stdout.lastIndexOf(']');
        const jsonSlice =
          firstBracket >= 0 && lastBracket > firstBracket ? stdout.slice(firstBracket, lastBracket + 1) : stdout;
        const parsed = JSON.parse(jsonSlice) as RawVisionResult[];
        resolve(Array.isArray(parsed) ? parsed : []);
      } catch (err) {
        reject(new Error(`Parse JSON tahy-vision-cli lỗi: ${err instanceof Error ? err.message : String(err)}`));
      }
    });

    child.stdin.write(JSON.stringify(inputs));
    child.stdin.end();
  });
}

function classifyPersonCategory(primaryCount: number, rawPersons: number, rawFaces: number): AiPersonCategory {
  if (primaryCount === 0 && rawPersons === 0 && rawFaces === 0) return 'decor';
  const eff = Math.max(1, primaryCount);
  if (eff === 1) return 'solo';
  if (eff === 2) return 'couple';
  return 'group';
}

function convertRawVisionToEntry(raw: RawVisionResult, mtimeMs: number): CullAiEntry {
  const persons = raw.persons || [];
  const faces = raw.faces || [];

  // 1. Tách Chủ thể chính vs Khách mờ hậu cảnh (< 28% chiều cao chủ thể lớn nhất VÀ mờ hơn rõ rệt)
  const maxFaceH = faces.reduce((m, f) => Math.max(m, f.h), 0);
  const maxFaceSharp = faces.reduce((m, f) => Math.max(m, f.sharpness), 0);
  const maxPersonH = persons.reduce((m, p) => Math.max(m, p.h), 0);

  const faceDetails: CullAiFaceDetail[] = [];
  const primaryFaces: RawVisionFace[] = [];
  let bgFaceIgnored = 0;

  for (const f of faces) {
    const tooSmall = maxFaceH > 0 && f.h < maxFaceH * 0.28;
    const muchSofter = maxFaceSharp > 40 && f.sharpness < maxFaceSharp * 0.65;
    const isPrimary = !(tooSmall && muchSofter);
    if (isPrimary) primaryFaces.push(f);
    else bgFaceIgnored++;
    faceDetails.push({
      x: f.x,
      y: f.y,
      w: f.w,
      h: f.h,
      quality: f.quality,
      yawDeg: f.yawDeg,
      pitchDeg: f.pitchDeg,
      rollDeg: f.rollDeg,
      leftEAR: f.leftEAR,
      rightEAR: f.rightEAR,
      minEAR: f.minEAR,
      sharpness: f.sharpness,
      avgLuma: f.avgLuma,
      clippedWhitePct: f.clippedWhitePct,
      isPrimary,
      feature: f.feature,
    });
  }

  // Đếm người chính (gồm cả người quay lưng không thấy mặt)
  let primaryPersonOnly = 0;
  let bgPersonIgnored = 0;
  const overlayBoxes: CullAiOverlayBox[] = [];

  for (const p of persons) {
    // Kiểm tra xem hộp người này đã chứa 1 khuôn mặt nào chưa (nới margin trên/ngang để khớp chính xác 1 người = 1 mặt)
    const hasFaceInside = faces.some((f) => {
      const fcx = f.x + f.w / 2;
      const fcy = f.y + f.h / 2;
      return fcx >= p.x - 0.04 && fcx <= p.x + p.w + 0.04 && fcy >= p.y - 0.06 && fcy <= p.y + p.h + 0.03;
    });
    // v2.5.19: Lọc nhiễu người quá nhỏ ở nền (< 1.5% diện tích khung hình) khi không có khuôn mặt rõ đi kèm
    const areaPct = p.w * p.h;
    const isTinyNoise = !hasFaceInside && areaPct < 0.015;
    const isBg = isTinyNoise || (maxPersonH > 0 && p.h < maxPersonH * 0.28);
    if (isBg) {
      bgPersonIgnored++;
      if (!hasFaceInside) {
        overlayBoxes.push({
          kind: 'bg_ignored',
          x: Math.round(p.x * 1000) / 10,
          y: Math.round(p.y * 1000) / 10,
          w: Math.round(p.w * 1000) / 10,
          h: Math.round(p.h * 1000) / 10,
          label: 'Nền (bỏ qua)',
        });
      }
      continue;
    }
    if (!hasFaceInside) {
      primaryPersonOnly++;
      overlayBoxes.push({
        kind: 'primary_person',
        x: Math.round(p.x * 1000) / 10,
        y: Math.round(p.y * 1000) / 10,
        w: Math.round(p.w * 1000) / 10,
        h: Math.round(p.h * 1000) / 10,
        label: 'Chủ thể',
      });
    }
  }

  const primaryTotal = primaryFaces.length + primaryPersonOnly;
  const personCategory = classifyPersonCategory(primaryTotal, primaryTotal, primaryFaces.length);

  // 2. Độ sắc nét mặt/mắt chủ thể chính (KHÔNG phạt xóa phông bokeh f/1.8–f/2.8 ở nền!)
  const faceSharpList = primaryFaces.map((f) => f.sharpness);
  const sharpnessScore =
    faceSharpList.length > 0
      ? Math.round((faceSharpList.reduce((a, b) => a + b, 0) / faceSharpList.length) * 10) / 10
      : raw.frameSharpness;

  let blurType: AiBlurType = 'none';
  if (sharpnessScore < 58) {
    if (primaryFaces.length > 0 && raw.bgSharpness > sharpnessScore * 1.35) {
      blurType = 'backdrop_focus';
    } else if (primaryFaces.length === 0 && raw.motionAnisotropy >= 1.52 && raw.frameSharpness < 68) {
      blurType = 'motion_blur';
    } else if (primaryFaces.length > 0 && sharpnessScore < 48 && raw.motionAnisotropy >= 1.6) {
      blurType = 'motion_blur';
    } else {
      blurType = 'out_of_focus';
    }
  }

  // 3. Nhắm mắt từ Apple Vision Landmarks EAR (có bù góc quay đầu |yaw| > 0.35 rad từ tahy-vision-cli v2.3.1)
  // Chuyển đổi EAR sang blinkScore chuẩn hóa (0..1) để tương thích độ nhạy Nhẹ/Vừa/Chặt + Thanh trượt tức thì
  const faceEARs: number[] = [];
  const blinkScores: number[] = [];
  let closedEyeCount = 0;

  for (let i = 0; i < faceDetails.length; i++) {
    const fd = faceDetails[i];
    const rawF = faces[i];
    const yawRad = rawF?.headYawRad ?? (fd.yawDeg * Math.PI) / 180;
    const absYaw = Math.abs(yawRad);
    // Cho phép kiểm tra tới ~48° (0.85 rad) vì tahy-vision-cli đã bù góc nghiêng 3/4 (|yaw| > 0.35 rad)
    const isEligible = absYaw <= 0.85 && fd.w >= 0.02;
    const ear = fd.minEAR;
    const blinkScore =
      typeof rawF?.blinkScore === 'number'
        ? rawF.blinkScore
        : isEligible
          ? Math.max(0, Math.min(1, (0.28 - ear) / 0.18))
          : 0;
    const yawRelaxEar = absYaw > 0.35 ? Math.min(0.025, (absYaw - 0.35) * 0.05) : 0;
    const isClosed = fd.isPrimary && isEligible && ear < 0.155 - yawRelaxEar && blinkScore >= 0.58;
    if (fd.isPrimary && isEligible) {
      faceEARs.push(ear);
      blinkScores.push(Math.round(blinkScore * 1000) / 1000);
      if (isClosed) closedEyeCount++;
    }
    overlayBoxes.push({
      kind: fd.isPrimary ? 'primary_face' : 'bg_ignored',
      x: Math.round(fd.x * 1000) / 10,
      y: Math.round(fd.y * 1000) / 10,
      w: Math.round(fd.w * 1000) / 10,
      h: Math.round(fd.h * 1000) / 10,
      label: !fd.isPrimary
        ? 'Nền (bỏ qua)'
        : isClosed
          ? `Nhắm mắt · Nét ${Math.round(fd.sharpness)}`
          : `Nét ${Math.round(fd.sharpness)} · Q${Math.round(fd.quality * 100)}`,
      sharpness: fd.sharpness,
      eyesClosed: isClosed,
    });
  }

  // 4. Đo sáng ưu tiên 75% vùng mặt chủ thể chính + 25% toàn khung (bắt cháy flash mặt / tối mặt chuẩn Studio)
  let avgLuma = raw.frameAvgLuma;
  let clippedWhitePct = raw.frameClippedWhitePct;
  if (primaryFaces.length > 0) {
    const faceLuma = primaryFaces.reduce((s, f) => s + f.avgLuma, 0) / primaryFaces.length;
    const faceClip = Math.max(...primaryFaces.map((f) => f.clippedWhitePct));
    avgLuma = Math.round((faceLuma * 0.75 + raw.frameAvgLuma * 0.25) * 10) / 10;
    clippedWhitePct = Math.round(Math.max(faceClip, raw.frameClippedWhitePct * 0.6) * 10) / 10;
  }

  let exposureIssue: AiExposureIssue = 'none';
  if (avgLuma < 42) {
    exposureIssue = 'underexposed';
  } else if (clippedWhitePct >= 14 || avgLuma > 218) {
    exposureIssue = 'overexposed';
  }

  // 5. Điểm tổng hợp (0..100) cho Smart Stack Top 1 / Top 2
  const avgCaptureQuality =
    primaryFaces.length > 0
      ? primaryFaces.reduce((s, f) => s + f.quality, 0) / primaryFaces.length
      : 0.55;
  const sharpNorm = Math.min(1, sharpnessScore / 115);
  const expScore = exposureIssue === 'none' ? 1 : 0.45;
  const eyePenalty = closedEyeCount > 0 ? 0.55 : 1;
  const qualityScore = Math.round(
    Math.max(5, Math.min(100, (sharpNorm * 45 + avgCaptureQuality * 35 + expScore * 20) * eyePenalty))
  );

  // v2.3.1: Lưu rawScores thô để lọc lại tức thì (<0.3s) trên RAM mà không cần quét AI lại
  const mainHeadYaw =
    primaryFaces.length > 0
      ? Math.max(...primaryFaces.map((f) => Math.abs(f.headYawRad ?? (f.yawDeg * Math.PI) / 180)))
      : 0;
  const maxBlinkScore = blinkScores.length > 0 ? Math.max(...blinkScores) : 0;
  const exposureScore =
    exposureIssue === 'none'
      ? Math.round(Math.max(0, 100 - Math.abs(avgLuma - 128) * 0.55 - clippedWhitePct * 2.5) * 10) / 10
      : Math.round(Math.max(5, 40 - clippedWhitePct) * 10) / 10;

  return {
    mtimeMs,
    personCategory,
    faceCount: primaryFaces.length,
    personCount: primaryTotal,
    bgPersonCount: bgFaceIgnored + bgPersonIgnored,
    sharpnessScore,
    backgroundSharpness: raw.bgSharpness,
    blurType,
    hasClosedEyes: closedEyeCount > 0,
    closedEyeCount,
    blinkScores,
    faceEARs,
    faceCaptureQuality: Math.round(avgCaptureQuality * 1000) / 1000,
    exposureIssue,
    avgLuma,
    clippedWhitePct,
    qualityScore,
    faceSharpness: faceSharpList,
    faceDetails,
    imageFeature: raw.imageFeature,
    overlayBoxes,
    rawScores: {
      eyeSharpness: sharpnessScore,
      blinkScore: Math.round(maxBlinkScore * 1000) / 1000,
      headYaw: Math.round(mainHeadYaw * 1000) / 1000,
      exposureScore,
      groupRankScore: qualityScore,
    },
    ...(typeof raw.horizonAngleDeg === 'number' &&
    Number.isFinite(raw.horizonAngleDeg) &&
    Math.abs(raw.horizonAngleDeg) >= 0.4 &&
    Math.abs(raw.horizonAngleDeg) <= 8.0
      ? {
          horizonAngleDeg: Math.round(raw.horizonAngleDeg * 10) / 10,
          horizonConfidence:
            typeof raw.horizonConfidence === 'number'
              ? Math.round(raw.horizonConfidence * 1000) / 1000
              : undefined,
        }
      : {}),
  };
}

/**
 * Chạy batch phân tích AI trực tiếp bằng Apple Vision Native (Apple Neural Engine).
 * Nhận cả ảnh Local SSD (đọc thẳng JPEG cache không qua base64) lẫn ảnh Google Drive (qua dataUrl tạm).
 */
export async function analyzeBatchWithAppleVision(
  items: VisionBatchInput[]
): Promise<{ ok: boolean; results: Record<string, CullAiEntry>; error?: string }> {
  if (!items.length) return { ok: true, results: {} };

  const tmpFiles: string[] = [];
  try {
    const cliInputs: Array<{ id: string; path: string }> = [];
    const mtimeById = new Map<string, number>();

    const tmpDir = path.join(os.tmpdir(), 'tahy-vision-tmp');
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      mtimeById.set(it.id, it.mtimeMs);
      let diskPath: string | null = null;
      if (it.filePath) {
        diskPath = await ensureCullPreviewFilePath({
          filePath: it.filePath,
          sidecarJpgPath: it.sidecarJpgPath,
          quality: 'loupe',
        });
      }
      if (!diskPath && it.dataUrl && it.dataUrl.startsWith('data:image/')) {
        await fsp.mkdir(tmpDir, { recursive: true });
        const b64 = it.dataUrl.slice(it.dataUrl.indexOf(',') + 1);
        const tf = path.join(tmpDir, `v_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}.jpg`);
        await fsp.writeFile(tf, Buffer.from(b64, 'base64'));
        tmpFiles.push(tf);
        diskPath = tf;
      }
      if (diskPath) {
        cliInputs.push({ id: it.id, path: diskPath });
      }
    }

    if (!cliInputs.length) return { ok: true, results: {} };

    let rawResults: RawVisionResult[] = [];
    try {
      rawResults = await runVisionCli(cliInputs);
    } catch {
      // v2.5.19: Nếu 1 ảnh trong batch gây lỗi, tự chia nhỏ batch 3 ảnh/lượt để không bao giờ bỏ sót cả batch
      for (let k = 0; k < cliInputs.length; k += 3) {
        const sub = cliInputs.slice(k, k + 3);
        try {
          const part = await runVisionCli(sub);
          rawResults.push(...part);
        } catch {
          // Bỏ qua sub-batch lỗi nhưng tiếp tục các ảnh còn lại
        }
      }
    }
    const out: Record<string, CullAiEntry> = {};
    for (const r of rawResults) {
      if (!r.ok) continue;
      out[r.id] = convertRawVisionToEntry(r, mtimeById.get(r.id) ?? Date.now());
    }
    return { ok: true, results: out };
  } catch (err) {
    return { ok: false, results: {}, error: err instanceof Error ? err.message : String(err) };
  } finally {
    for (const tf of tmpFiles) {
      await fsp.unlink(tf).catch(() => {});
    }
  }
}

// v2.5.16: On-demand horizon detection cho đúng 1 tấm ảnh đang xem trên Loupe (LRU cache, không quét hàng loạt)
const horizonCache = new Map<string, { angleDeg: number | null; confidence?: number }>();

export async function detectHorizonAngleForPhoto(req: {
  filePath: string;
  sidecarJpgPath?: string;
}): Promise<{ angleDeg: number | null; confidence?: number }> {
  const fp = (req?.filePath || '').trim();
  if (!fp) return { angleDeg: null };
  const cached = horizonCache.get(fp);
  if (cached) return cached;

  const bin = resolveVisionCliBinary();
  if (!bin) return { angleDeg: null };

  try {
    const previewPath = await ensureCullPreviewFilePath({
      filePath: fp,
      sidecarJpgPath: req.sidecarJpgPath,
      quality: 'loupe',
    });
    if (!previewPath || !fs.existsSync(previewPath)) return { angleDeg: null };

    const parsed = await new Promise<{ angleDeg?: number | null; confidence?: number | null }>((resolve) => {
      const child = spawn(bin, ['--horizon', previewPath], { stdio: ['ignore', 'pipe', 'ignore'] });
      const chunks: Buffer[] = [];
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // ignore
        }
        resolve({});
      }, 3500);
      child.stdout.on('data', (d: Buffer) => chunks.push(d));
      child.on('error', () => {
        clearTimeout(timer);
        resolve({});
      });
      child.on('close', () => {
        clearTimeout(timer);
        try {
          const txt = Buffer.concat(chunks).toString('utf8').trim();
          resolve(txt ? (JSON.parse(txt) as { angleDeg?: number | null; confidence?: number | null }) : {});
        } catch {
          resolve({});
        }
      });
    });

    const angle =
      typeof parsed.angleDeg === 'number' &&
      Number.isFinite(parsed.angleDeg) &&
      Math.abs(parsed.angleDeg) >= 0.4 &&
      Math.abs(parsed.angleDeg) <= 8.0
        ? Math.round(parsed.angleDeg * 10) / 10
        : null;
    const result = {
      angleDeg: angle,
      confidence: typeof parsed.confidence === 'number' ? parsed.confidence : undefined,
    };
    if (horizonCache.size > 2000) {
      const firstKey = horizonCache.keys().next().value;
      if (firstKey) horizonCache.delete(firstKey);
    }
    horizonCache.set(fp, result);
    return result;
  } catch {
    return { angleDeg: null };
  }
}
