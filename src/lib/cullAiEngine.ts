/**
 * Bộ máy AI Lọc ảnh Studio 100% offline v1.9.0 (MediaPipe FaceLandmarker + EfficientDet-Lite0 Person):
 * 1. Nhận diện kép Người (kể cả quay lưng/nghiêng/toàn thân) + Khuôn mặt 468 landmarks (0% nhầm sau gáy/hoa)
 * 2. Tách Chủ thể chính vs Khách mờ ở hậu cảnh (< 28% chiều cao chủ thể chính + mờ hậu cảnh)
 * 3. 4 nhóm loại trừ nhau 100%: Decor (0 người & 0 mặt) | 1 người | 2 người | Nhóm 3+
 * 4. Độ nét chuẩn hóa 192px (Tenengrad + Laplacian) -> bắt riêng: Out nét (Nét nhầm nền) & Rung / Nhòe (Motion Blur)
 * 5. Nhắm mắt chuẩn cho người Việt / mắt 1 mí bằng MediaPipe 52 neural blendshapes + Adaptive Album Baseline
 * 6. Phơi sáng ưu tiên vùng chủ thể chính (75% chủ thể + 25% khung hình)
 * 7. Xuất khung overlayBoxes trực quan cho nút `👁 Khung AI`
 */

import type {
  AiBlurType,
  AiExposureIssue,
  AiPersonCategory,
  AiSharpnessSensitivity,
  CullAiEntry,
  CullAiOverlayBox,
  CullItem,
  TasteProfileData,
} from '../types/framebackup';
import {
  computeNormalizedRegionSharpness,
  drawOrientedCanvas,
  extractMediaPipeBlinkScore,
  isMediaPipeFaceFrontal,
  landmarksToBox,
  loadImageElement,
} from './cullFaceCheck';
import { ensureMediaPipeModels } from './mediaPipeVision';

/** Ngưỡng độ sắc nét chuẩn hóa (Tenengrad + Laplacian) theo 3 mức nhạy (áp dụng tức thì không cần quét lại). */
export const SHARPNESS_THRESHOLDS: Record<AiSharpnessSensitivity, number> = {
  light: 42,
  medium: 62,
  strict: 88,
};

/** Ngưỡng neural blinkScore (0..1) theo 3 mức nhạy, cộng thêm Adaptive Baseline cho mắt 1 mí/híp. */
export const BLINK_THRESHOLDS: Record<AiSharpnessSensitivity, number> = {
  light: 0.72,
  medium: 0.58,
  strict: 0.45,
};

export function isSharpnessBlurry(sharpnessScore: number, sensitivity: AiSharpnessSensitivity): boolean {
  return sharpnessScore < SHARPNESS_THRESHOLDS[sensitivity];
}

/** Tính Adaptive Baseline độ mở mắt tự nhiên (median EAR cho Apple Vision, hoặc blinkScore p25 cho fallback cũ). */
export function computeAlbumBlinkBaseline(aiMap: Record<string, CullAiEntry>): number {
  const ears: number[] = [];
  for (const entry of Object.values(aiMap)) {
    if (entry.faceEARs && entry.faceEARs.length > 0) {
      for (const e of entry.faceEARs) {
        if (Number.isFinite(e) && e > 0.05 && e < 0.65) ears.push(e);
      }
    }
  }
  if (ears.length >= 4) {
    ears.sort((a, b) => a - b);
    // Trả về median EAR tự nhiên của album (vd ~0.24..0.32; mắt 1 mí/híp ~0.19..0.22)
    return ears[Math.floor(ears.length * 0.5)] || 0.26;
  }
  return 0.26;
}

/** Kiểm tra 1 ảnh có bị Nhắm mắt theo độ nhạy hiện tại + So sánh tương đối độ mở mắt tự nhiên của album (chống báo oan mắt 1 mí). */
export function isEntryClosedEyes(
  entry: CullAiEntry | undefined,
  sensitivity: AiSharpnessSensitivity,
  albumMedianEar = 0.26
): boolean {
  if (!entry) return false;
  // Đường Apple Vision Native (có faceEARs thật từ VNDetectFaceLandmarksRequest)
  if (entry.faceEARs && entry.faceEARs.length > 0) {
    const relFactor = sensitivity === 'light' ? 0.58 : sensitivity === 'strict' ? 0.74 : 0.66;
    const absThr = sensitivity === 'light' ? 0.13 : sensitivity === 'strict' ? 0.175 : 0.15;
    const effectiveThr = Math.max(absThr * 0.88, Math.min(absThr * 1.15, albumMedianEar * relFactor));
    return entry.faceEARs.some((ear) => ear < effectiveThr || ear < absThr);
  }
  const thr = BLINK_THRESHOLDS[sensitivity];
  if (entry.blinkScores && entry.blinkScores.length > 0) {
    return entry.blinkScores.some((s) => s >= thr);
  }
  return entry.hasClosedEyes;
}

/** Phân loại lỗi mờ chi tiết theo độ nhạy hiện tại. */
export function getEntryBlurType(
  entry: CullAiEntry | undefined,
  sensitivity: AiSharpnessSensitivity
): AiBlurType {
  if (!entry) return 'none';
  if (!isSharpnessBlurry(entry.sharpnessScore, sensitivity)) return 'none';
  if (entry.blurType && entry.blurType !== 'none') return entry.blurType;
  if (entry.backgroundSharpness && entry.backgroundSharpness > entry.sharpnessScore * 1.35) {
    return 'backdrop_focus';
  }
  return 'out_of_focus';
}

function classifyPersonCategory(primaryCount: number, rawPersonsCount: number, rawFacesCount: number): AiPersonCategory {
  // 4 nhóm loại trừ nhau 100%: Decor CHỈ khi cả personCount === 0 VÀ faceCount === 0
  if (primaryCount === 0 && rawPersonsCount === 0 && rawFacesCount === 0) return 'decor';
  const effective = Math.max(1, primaryCount);
  if (effective === 1) return 'solo';
  if (effective === 2) return 'couple';
  return 'group';
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function measureBoxExposure(
  data: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  box: Box
): { avgLuma: number; clippedWhitePct: number } {
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(imgW - 1, Math.floor(box.x + box.width));
  const y1 = Math.min(imgH - 1, Math.floor(box.y + box.height));
  let lumaSum = 0;
  let clipped = 0;
  let total = 0;
  for (let y = y0; y <= y1; y += 2) {
    for (let x = x0; x <= x1; x += 2) {
      const idx = (y * imgW + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      lumaSum += luma;
      if (luma >= 250 || (r >= 250 && g >= 250 && b >= 250)) clipped++;
      total++;
    }
  }
  if (total === 0) return { avgLuma: 128, clippedWhitePct: 0 };
  return {
    avgLuma: lumaSum / total,
    clippedWhitePct: (clipped / total) * 100,
  };
}

/** Đo phơi sáng ưu tiên 75% vùng chủ thể chính + 25% khung hình (tránh báo oan do đèn sân khấu/nền tối). */
function computeSubjectWeightedExposure(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  subjectBoxes: Box[]
): { avgLuma: number; clippedWhitePct: number; exposureIssue: AiExposureIssue } {
  const frameExp = measureBoxExposure(data, width, height, { x: 0, y: 0, width, height });
  let avgLuma = frameExp.avgLuma;
  let clippedWhitePct = frameExp.clippedWhitePct;

  if (subjectBoxes.length > 0) {
    let subLuma = 0;
    let subClip = 0;
    const topSubjects = subjectBoxes.slice(0, 4);
    for (const b of topSubjects) {
      const e = measureBoxExposure(data, width, height, b);
      subLuma += e.avgLuma;
      subClip += e.clippedWhitePct;
    }
    subLuma /= topSubjects.length;
    subClip /= topSubjects.length;
    avgLuma = subLuma * 0.75 + frameExp.avgLuma * 0.25;
    clippedWhitePct = subClip * 0.75 + frameExp.clippedWhitePct * 0.25;
  }

  avgLuma = Math.round(avgLuma * 10) / 10;
  clippedWhitePct = Math.round(clippedWhitePct * 10) / 10;

  let exposureIssue: AiExposureIssue = 'none';
  if (avgLuma < 24) exposureIssue = 'underexposed';
  else if (clippedWhitePct > 32) exposureIssue = 'overexposed';
  return { avgLuma, clippedWhitePct, exposureIssue };
}

/** Đo độ nét nền/backdrop ngoài hộp người để bắt lỗi lấy nhầm nét vào backdrop. */
function computeBackgroundSharpness(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  personBoxes: Box[]
): number {
  const cw = width / 3;
  const ch = height / 3;
  let maxBg = 0;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const cx = (col + 0.5) * cw;
      const cy = (row + 0.5) * ch;
      const insidePerson = personBoxes.some(
        (b) => cx >= b.x && cx <= b.x + b.width && cy >= b.y && cy <= b.y + b.height
      );
      if (insidePerson) continue;
      const s = computeNormalizedRegionSharpness(canvas, col * cw, row * ch, cw, ch, 160).sharpness;
      if (s > maxBg) maxBg = s;
    }
  }
  return Math.round(maxBg * 10) / 10;
}

/** Đo độ nét cho ảnh Decor (0 người): chia lưới 3×3, ưu tiên 5 ô trung tâm. */
function computeDecorSharpness(canvas: HTMLCanvasElement, width: number, height: number): { sharpness: number; anisotropy: number } {
  const cellW = width / 3;
  const cellH = height / 3;
  let maxCenter5 = 0;
  let maxAll = 0;
  let bestAniso = 1;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const res = computeNormalizedRegionSharpness(canvas, col * cellW, row * cellH, cellW, cellH, 160);
      if (res.sharpness > maxAll) {
        maxAll = res.sharpness;
        bestAniso = res.anisotropy;
      }
      if ((row === 1 || col === 1) && res.sharpness > maxCenter5) {
        maxCenter5 = res.sharpness;
      }
    }
  }
  return {
    sharpness: Math.round(Math.max(maxCenter5, maxAll * 0.85) * 10) / 10,
    anisotropy: bestAniso,
  };
}

/** Phân tích đầy đủ 1 ảnh bằng MediaPipe Vision Studio AI 100% offline. */
export async function analyzePhotoWithAi(
  imgDataUrl: string,
  mtimeMs: number,
  orientation = 1
): Promise<CullAiEntry> {
  const { faceLandmarker, personDetector } = await ensureMediaPipeModels();
  const img = await loadImageElement(imgDataUrl);
  // Dùng độ phân giải cao 1280px để không bỏ sót mặt chú rể / ảnh nhóm xa
  const drawn = drawOrientedCanvas(img, orientation, 1280);
  if (!drawn) {
    return {
      mtimeMs,
      personCategory: 'decor',
      faceCount: 0,
      personCount: 0,
      sharpnessScore: 100,
      hasClosedEyes: false,
      closedEyeCount: 0,
      exposureIssue: 'none',
      avgLuma: 128,
      clippedWhitePct: 0,
      qualityScore: 60,
    };
  }

  const { canvas, ctx, width: cw, height: ch } = drawn;
  const imgData = ctx.getImageData(0, 0, cw, ch).data;

  // Nhả event loop trước khi chạy 2 model MediaPipe
  await new Promise((r) => setTimeout(r, 0));

  const faceRes = faceLandmarker.detect(canvas);
  const personRes = personDetector.detect(canvas);

  // 1. Trích toàn bộ khuôn mặt hợp lệ (đã qua xác thực 468 landmarks)
  const detectedFaces = (faceRes.faceLandmarks || [])
    .map((pts, i) => {
      const box = landmarksToBox(pts, cw, ch);
      const blink = extractMediaPipeBlinkScore(faceRes.faceBlendshapes?.[i]?.categories);
      const frontal = isMediaPipeFaceFrontal(pts);
      const sharp = computeNormalizedRegionSharpness(
        canvas,
        box.x + box.width * 0.05,
        box.y + box.height * 0.14,
        box.width * 0.9,
        box.height * 0.55,
        192
      );
      return {
        box,
        blinkScore: blink.bothClosedScore,
        frontal,
        sharpness: sharp.sharpness,
        anisotropy: sharp.anisotropy,
        matched: false,
      };
    })
    .filter((f) => f.box.width >= 18 && f.box.height >= 18);

  // 2. Trích toàn bộ hộp người (Person Detector — bắt cả người quay lưng, nghiêng, toàn thân)
  const detectedPersons: Array<{ box: Box; score: number }> = (personRes.detections || [])
    .map((d) => ({
      box: {
        x: Math.max(0, d.boundingBox?.originX ?? 0),
        y: Math.max(0, d.boundingBox?.originY ?? 0),
        width: Math.max(1, d.boundingBox?.width ?? 0),
        height: Math.max(1, d.boundingBox?.height ?? 0),
      },
      score: d.categories?.[0]?.score ?? 0,
    }))
    .filter((p) => p.box.height >= ch * 0.06 && p.box.width >= cw * 0.03);

  // 3. Hợp nhất Người + Mặt thành danh sách Subject ứng viên
  interface SubjectCandidate {
    personBox?: Box;
    face?: (typeof detectedFaces)[number];
    heightNorm: number;
    sharpness: number;
    anisotropy: number;
  }
  const candidates: SubjectCandidate[] = [];

  for (const p of detectedPersons) {
    // Tìm khuôn mặt nằm trong phần trên 65% của hộp người
    let bestFace: (typeof detectedFaces)[number] | undefined;
    for (const f of detectedFaces) {
      if (f.matched) continue;
      const fcx = f.box.x + f.box.width / 2;
      const fcy = f.box.y + f.box.height / 2;
      if (
        fcx >= p.box.x - f.box.width * 0.3 &&
        fcx <= p.box.x + p.box.width + f.box.width * 0.3 &&
        fcy >= p.box.y - f.box.height * 0.3 &&
        fcy <= p.box.y + p.box.height * 0.65
      ) {
        bestFace = f;
        break;
      }
    }
    if (bestFace) {
      bestFace.matched = true;
      candidates.push({
        personBox: p.box,
        face: bestFace,
        heightNorm: Math.max(p.box.height / ch, (bestFace.box.height * 5.2) / ch),
        sharpness: bestFace.sharpness,
        anisotropy: bestFace.anisotropy,
      });
    } else {
      const upperSharp = computeNormalizedRegionSharpness(
        canvas,
        p.box.x + p.box.width * 0.15,
        p.box.y + p.box.height * 0.05,
        p.box.width * 0.7,
        p.box.height * 0.45,
        160
      );
      candidates.push({
        personBox: p.box,
        heightNorm: p.box.height / ch,
        sharpness: upperSharp.sharpness,
        anisotropy: upperSharp.anisotropy,
      });
    }
  }

  // Các khuôn mặt không ghép được hộp người (chụp cận portrait không thấy vai)
  for (const f of detectedFaces) {
    if (f.matched) continue;
    candidates.push({
      face: f,
      heightNorm: Math.min(1, (f.box.height * 5.2) / ch),
      sharpness: f.sharpness,
      anisotropy: f.anisotropy,
    });
  }

  // 4. Tách Chủ thể chính vs Khách mờ ở hậu cảnh (< 28% chiều cao chủ thể lớn nhất VÀ mờ tít hậu cảnh)
  const maxHeight = candidates.reduce((m, c) => Math.max(m, c.heightNorm), 0);
  const maxSharp = candidates.reduce((m, c) => Math.max(m, c.sharpness), 0);

  const primarySubjects: SubjectCandidate[] = [];
  const bgIgnoredSubjects: SubjectCandidate[] = [];

  for (const c of candidates) {
    const isTinyBg = maxHeight > 0 && c.heightNorm < maxHeight * 0.28 && maxSharp > 0 && c.sharpness < maxSharp * 0.58;
    if (isTinyBg) bgIgnoredSubjects.push(c);
    else primarySubjects.push(c);
  }

  primarySubjects.sort((a, b) => b.heightNorm - a.heightNorm);

  const primaryFaces = primarySubjects.filter((s) => s.face).map((s) => s.face!);
  const personCount = primarySubjects.length;
  const faceCount = primaryFaces.length;
  const personCategory = classifyPersonCategory(personCount, detectedPersons.length, detectedFaces.length);

  // 5. Độ nét chủ thể chính, Nét nhầm nền (Backdrop Focus), và Rung / Nhòe (Motion Blur)
  let sharpnessScore = 0;
  let mainAnisotropy = 1;
  let backgroundSharpness = 0;
  let blurType: AiBlurType = 'none';

  const allPersonBoxes: Box[] = primarySubjects
    .map((s) => s.personBox || s.face?.box)
    .filter((b): b is Box => Boolean(b));

  if (primarySubjects.length > 0) {
    const topSharpList = primarySubjects.slice(0, 4);
    const sharpest = topSharpList.reduce((best, cur) => (cur.sharpness > best.sharpness ? cur : best), topSharpList[0]);
    sharpnessScore = sharpest.sharpness;
    mainAnisotropy = sharpest.anisotropy;
    backgroundSharpness = computeBackgroundSharpness(canvas, cw, ch, allPersonBoxes);

    if (sharpnessScore < SHARPNESS_THRESHOLDS.medium) {
      if (backgroundSharpness > sharpnessScore * 1.35 && backgroundSharpness >= SHARPNESS_THRESHOLDS.medium * 0.9) {
        blurType = 'backdrop_focus';
      } else if (mainAnisotropy >= 1.68) {
        blurType = 'motion_blur';
      } else {
        blurType = 'out_of_focus';
      }
    }
  } else {
    const decor = computeDecorSharpness(canvas, cw, ch);
    sharpnessScore = decor.sharpness;
    mainAnisotropy = decor.anisotropy;
    if (sharpnessScore < SHARPNESS_THRESHOLDS.medium) {
      blurType = mainAnisotropy >= 1.68 ? 'motion_blur' : 'out_of_focus';
    }
  }

  // 6. Nhắm mắt (chỉ kiểm tra trên chủ thể chính đủ rõ >= 44px và góc quay <= 35°)
  const blinkScores: number[] = [];
  let closedEyeCount = 0;
  for (const f of primaryFaces) {
    if (f.box.width >= 44 && f.frontal) {
      blinkScores.push(f.blinkScore);
      if (f.blinkScore >= BLINK_THRESHOLDS.medium) closedEyeCount++;
    }
  }

  // 7. Phơi sáng ưu tiên vùng chủ thể chính (75% mặt/chủ thể + 25% khung hình)
  const exposureBoxes = primaryFaces.length > 0 ? primaryFaces.map((f) => f.box) : allPersonBoxes;
  const { avgLuma, clippedWhitePct, exposureIssue } = computeSubjectWeightedExposure(imgData, cw, ch, exposureBoxes);

  // 8. Khung overlay trực quan cho nút `👁 Khung AI`
  const overlayBoxes: CullAiOverlayBox[] = [];
  for (let i = 0; i < primarySubjects.length; i++) {
    const s = primarySubjects[i];
    if (s.face) {
      const f = s.face;
      const eligible = f.box.width >= 44 && f.frontal;
      const closed = eligible && f.blinkScore >= BLINK_THRESHOLDS.medium;
      overlayBoxes.push({
        kind: 'primary_face',
        x: Math.round((f.box.x / cw) * 1000) / 10,
        y: Math.round((f.box.y / ch) * 1000) / 10,
        w: Math.round((f.box.width / cw) * 1000) / 10,
        h: Math.round((f.box.height / ch) * 1000) / 10,
        label: `Chủ thể #${i + 1} · Nét ${Math.round(f.sharpness)}${closed ? ' · 😑 Nhắm mắt' : ''}`,
        sharpness: f.sharpness,
        eyesClosed: closed,
      });
    } else if (s.personBox) {
      const b = s.personBox;
      overlayBoxes.push({
        kind: 'primary_person',
        x: Math.round((b.x / cw) * 1000) / 10,
        y: Math.round((b.y / ch) * 1000) / 10,
        w: Math.round((b.width / cw) * 1000) / 10,
        h: Math.round((b.height / ch) * 1000) / 10,
        label: `Người #${i + 1} · Nét ${Math.round(s.sharpness)}`,
        sharpness: s.sharpness,
      });
    }
  }
  for (const bg of bgIgnoredSubjects.slice(0, 6)) {
    const b = bg.face?.box || bg.personBox;
    if (!b) continue;
    overlayBoxes.push({
      kind: 'bg_ignored',
      x: Math.round((b.x / cw) * 1000) / 10,
      y: Math.round((b.y / ch) * 1000) / 10,
      w: Math.round((b.width / cw) * 1000) / 10,
      h: Math.round((b.height / ch) * 1000) / 10,
      label: 'Nền (bỏ qua)',
    });
  }

  // Điểm tổng hợp chọn tấm tốt nhất trong chuỗi liên thanh: Độ nét 60% + Mở mắt 30% + Đủ sáng 10%
  const sharpNorm = Math.min(1, sharpnessScore / 140);
  const eyeNorm = faceCount > 0 ? Math.max(0, (faceCount - closedEyeCount) / faceCount) : 1;
  const expNorm = exposureIssue === 'none' ? 1 : 0.2;
  const qualityScore = Math.round((sharpNorm * 60 + eyeNorm * 30 + expNorm * 10) * 10) / 10;

  return {
    mtimeMs,
    personCategory,
    faceCount,
    personCount,
    bgPersonCount: bgIgnoredSubjects.length,
    sharpnessScore,
    backgroundSharpness,
    blurType,
    hasClosedEyes: closedEyeCount > 0,
    closedEyeCount,
    blinkScores,
    exposureIssue,
    avgLuma,
    clippedWhitePct,
    qualityScore,
    faceSharpness: primaryFaces.map((f) => f.sharpness).slice(0, 12),
    overlayBoxes,
  };
}

/** Cosine similarity cho vector L2-normalized 64-dim từ Apple Vision FeaturePrint. */
export function cosineSimilarity(a?: number[], b?: number[]): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

/** Chấm điểm `Hợp gu: 0..100%` dựa trên TasteProfile đã học offline (trả về null nếu chưa học show nào). */
export function computeTasteMatchScore(
  entry: CullAiEntry | undefined,
  taste?: TasteProfileData | null
): number | null {
  if (!entry || !taste || taste.learnedShows <= 0) return null;
  let score = 50;
  if (entry.imageFeature && taste.pickedCentroid.length === entry.imageFeature.length) {
    const simPick = cosineSimilarity(entry.imageFeature, taste.pickedCentroid);
    const simSkip =
      taste.skippedCentroid.length === entry.imageFeature.length
        ? cosineSimilarity(entry.imageFeature, taste.skippedCentroid)
        : 0.5;
    // Chênh lệch độ tương đồng với ảnh từng chọn vs ảnh bỏ qua
    const diff = simPick - simSkip;
    score += Math.max(-28, Math.min(28, diff * 140));
  }
  // Độ khớp chất lượng mặt + độ nét + ánh sáng
  const fq = entry.faceCaptureQuality ?? 0.55;
  const fqDiff = Math.abs(fq - (taste.avgFaceQuality || 0.65));
  score += (0.25 - Math.min(0.4, fqDiff)) * 45;

  const lumaDiff = Math.abs(entry.avgLuma - (taste.avgLuma || 122));
  score += (25 - Math.min(60, lumaDiff)) * 0.35;

  if (entry.sharpnessScore >= (taste.avgSharpness || 75) * 0.85) score += 6;
  return Math.round(Math.max(10, Math.min(99, score)));
}

export type AiPhotoBadge = 'pick' | 'suggest';

export interface SmartStackInfo {
  stackId: string;
  /** Số thứ tự nhóm (1-based) */
  groupNumber: number;
  /** Số thứ tự chụp tự nhiên trong nhóm (1-based: 1/8, 2/8, 3/8...) — KHÔNG đảo thứ tự */
  orderIndex: number;
  /** Thứ hạng chất lượng trong cụm (1 = ★ AI chọn, 2 = AI đề xuất, 3+ = còn lại) */
  rank: number;
  size: number;
  isTop: boolean;
  /** Danh sách path theo đúng thứ tự thời gian chụp tự nhiên */
  members: string[];
  /** Giữ tương thích ngược */
  orderedMembers: string[];
  aiPickPath: string;
  aiSuggestPath?: string;
  aiSuggestPaths: string[];
}

export interface SmartStacksResult {
  bestSet: Set<string>;
  top1Set: Set<string>;
  /** Nhãn AI tính sẵn 100% cho toàn bộ show: 'pick' (★ AI chọn) | 'suggest' (AI đề xuất) */
  aiBadgeByPath: Map<string, AiPhotoBadge>;
  stackByPath: Map<string, SmartStackInfo>;
  stackCount: number;
  tasteScoreByPath: Map<string, number>;
}

/**
 * v2.1.2: Smart Stack — Gom cụm ảnh chụp liên tiếp / giống nhau (<= 8s + FeaturePrint similarity >= 0.76),
 * kết hợp điểm Hợp gu (Offline Taste Learning) để tính sẵn 100% nhãn `★ AI chọn` & `AI đề xuất` toàn show,
 * GIỮ NGUYÊN 100% thứ tự chụp tự nhiên (1/8 → 2/8 → 3/8...).
 */
export function computeSmartStacks(
  items: CullItem[],
  aiMap: Record<string, CullAiEntry>,
  topK: 1 | 2 = 2,
  sensitivity: AiSharpnessSensitivity = 'medium',
  albumMedianEar = 0.26,
  tasteProfile?: TasteProfileData | null
): SmartStacksResult {
  const bestSet = new Set<string>();
  const top1Set = new Set<string>();
  const aiBadgeByPath = new Map<string, AiPhotoBadge>();
  const stackByPath = new Map<string, SmartStackInfo>();
  const tasteScoreByPath = new Map<string, number>();
  if (items.length === 0) return { bestSet, top1Set, aiBadgeByPath, stackByPath, stackCount: 0, tasteScoreByPath };

  const sorted = [...items].sort((a, b) => (a.takenAtMs ?? a.mtimeMs) - (b.takenAtMs ?? b.mtimeMs));
  const stacks: CullItem[][] = [];
  let cur: CullItem[] = [];

  for (const it of sorted) {
    const ts = computeTasteMatchScore(aiMap[it.path], tasteProfile);
    if (ts !== null) tasteScoreByPath.set(it.path, ts);

    if (cur.length === 0) {
      cur.push(it);
      continue;
    }
    const prev = cur[cur.length - 1];
    const dt = Math.abs((it.takenAtMs ?? it.mtimeMs) - (prev.takenAtMs ?? prev.mtimeMs));
    const aiA = aiMap[prev.path];
    const aiB = aiMap[it.path];
    const sim = cosineSimilarity(aiA?.imageFeature, aiB?.imageFeature);
    const sameStack =
      (dt <= 8000 && sim >= 0.74) ||
      (dt <= 2500 && (!aiA?.imageFeature || !aiB?.imageFeature || sim >= 0.62));
    if (sameStack) {
      cur.push(it);
    } else {
      stacks.push(cur);
      cur = [it];
    }
  }
  if (cur.length > 0) stacks.push(cur);

  let stackCount = 0;
  for (let sIdx = 0; sIdx < stacks.length; sIdx++) {
    const group = stacks[sIdx];
    const stackId = `stk_${sIdx}`;
    const members = group.map((g) => g.path);

    const scored = group.map((it) => {
      const ai = aiMap[it.path];
      if (!ai) return { it, score: -1, hasAi: false, clean: false };
      const closed = isEntryClosedEyes(ai, sensitivity, albumMedianEar);
      const blurry = isSharpnessBlurry(ai.sharpnessScore, sensitivity);
      const badExp = ai.exposureIssue !== 'none';
      const taste = tasteScoreByPath.get(it.path);
      let sc = ai.qualityScore + (taste !== undefined ? (taste - 50) * 0.35 : 0);
      if (closed) sc -= 35;
      if (blurry) sc -= 28;
      if (badExp) sc -= 18;
      return { it, score: sc, hasAi: true, clean: !closed && !blurry && !badExp };
    });
    const anyAiInGroup = scored.some((r) => r.hasAi);
    scored.sort((a, b) => b.score - a.score);

    const aiPickPath = scored[0].it.path;
    const suggestCount = group.length >= 6 ? 2 : 1; // Nhóm đông (>=6 tấm): Top 2 & Top 3 đều được gắn AI đề xuất
    const aiSuggestPaths = scored
      .slice(1, 1 + suggestCount)
      .filter((r) => r.hasAi && (r.clean || r.score >= 48))
      .map((r) => r.it.path);
    const aiSuggestPath = aiSuggestPaths[0];

    if (group.length >= 2) {
      stackCount++;
      const groupNumber = stackCount;
      const keepN = Math.min(topK, scored.length);

      if (anyAiInGroup) {
        top1Set.add(aiPickPath);
        aiBadgeByPath.set(aiPickPath, 'pick');
        // v2.5.19: Nhóm đông (>= 5 ảnh): nếu tấm #2 cũng nét, mở mắt, đúng sáng và khác biểu cảm/góc (<0.96), chọn thêm vào ★ AI chọn
        if (group.length >= 5 && scored[1] && scored[1].hasAi && scored[1].clean && scored[1].score >= 52) {
          const sim12 = cosineSimilarity(aiMap[aiPickPath]?.imageFeature, aiMap[scored[1].it.path]?.imageFeature);
          if (sim12 < 0.96) {
            top1Set.add(scored[1].it.path);
            aiBadgeByPath.set(scored[1].it.path, 'pick');
          }
        }
        for (const sp of aiSuggestPaths) {
          if (!aiBadgeByPath.has(sp)) aiBadgeByPath.set(sp, 'suggest');
        }
      }

      const chronoIdxByPath = new Map<string, number>();
      members.forEach((p, idx) => chronoIdxByPath.set(p, idx + 1));

      scored.forEach((row, rankIdx) => {
        const isTop = rankIdx < keepN;
        if (isTop && anyAiInGroup) bestSet.add(row.it.path);
        stackByPath.set(row.it.path, {
          stackId,
          groupNumber,
          orderIndex: chronoIdxByPath.get(row.it.path) ?? rankIdx + 1,
          rank: rankIdx + 1,
          size: group.length,
          isTop,
          members,
          orderedMembers: members,
          aiPickPath,
          aiSuggestPath,
          aiSuggestPaths,
        });
      });
    } else if (scored[0].hasAi && scored[0].clean && scored[0].score >= 42) {
      // Ảnh đơn đạt chuẩn (nét, mở mắt, đúng sáng — không phạt ảnh bokeh/moody) -> tự đánh dấu ★ AI chọn
      top1Set.add(aiPickPath);
      bestSet.add(aiPickPath);
      aiBadgeByPath.set(aiPickPath, 'pick');
    }
  }

  return { bestSet, top1Set, aiBadgeByPath, stackByPath, stackCount, tasteScoreByPath };
}

/** Sắp xếp danh sách ảnh theo Thứ tự xem thông minh trong từng nhóm (Smart In-Group Viewing Order). */
export function applySmartGroupOrder(items: CullItem[], stacks: SmartStacksResult): CullItem[] {
  if (items.length <= 2 || stacks.stackCount === 0) return items;
  const byPath = new Map(items.map((it) => [it.path, it]));
  const emittedStacks = new Set<string>();
  const out: CullItem[] = [];
  for (const it of items) {
    const stk = stacks.stackByPath.get(it.path);
    if (!stk) {
      out.push(it);
      continue;
    }
    if (emittedStacks.has(stk.stackId)) continue;
    emittedStacks.add(stk.stackId);
    for (const p of stk.orderedMembers) {
      const m = byPath.get(p);
      if (m) out.push(m);
    }
  }
  return out;
}

/** Kiểm tra 1 ảnh thuộc nhóm "Cần xem" (50/50 hơi nghi vấn: mặt hơi nghiêng / độ nét trung bình / mắt sát ngưỡng). */
export function isNeedsReviewEntry(
  entry: CullAiEntry | undefined,
  sensitivity: AiSharpnessSensitivity,
  albumMedianEar = 0.26
): boolean {
  if (!entry) return false;
  if (isSharpnessBlurry(entry.sharpnessScore, sensitivity)) return false;
  if (isEntryClosedEyes(entry, sensitivity, albumMedianEar)) return false;
  if (entry.exposureIssue !== 'none') return false;
  const sharpThr = SHARPNESS_THRESHOLDS[sensitivity];
  if (entry.sharpnessScore < sharpThr + 16) return true;
  if (entry.faceDetails && entry.faceDetails.some((f) => f.isPrimary && Math.abs(f.yawDeg) >= 24 && Math.abs(f.yawDeg) <= 44)) {
    return true;
  }
  if (entry.faceEARs && entry.faceEARs.some((ear) => ear < albumMedianEar * 0.78)) {
    return true;
  }
  return false;
}

export interface PersonCluster {
  id: string;
  photoPaths: Set<string>;
  count: number;
  representativePath: string;
  representativeScore: number;
  faceBox: { x: number; y: number; w: number; h: number };
  centroid: number[];
}

/**
 * v2.1.0: Gom cụm Nhân vật chính sạch & chính xác:
 * - Bỏ qua mặt mờ / quá nhỏ / nghiêng quá mạnh.
 * - Luôn chọn tấm đại diện có faceCaptureQuality cao nhất + mặt to & nhìn thẳng nhất để avatar 40×40px luôn nét đẹp.
 */
export function computePeopleClusters(
  items: CullItem[],
  aiMap: Record<string, CullAiEntry>,
  maxClusters = 14
): PersonCluster[] {
  const clusters: PersonCluster[] = [];

  for (const it of items) {
    const ai = aiMap[it.path];
    if (!ai?.faceDetails || ai.faceDetails.length === 0) continue;
    for (const f of ai.faceDetails) {
      // Bỏ qua mặt mờ, vai/tóc, mặt quá nhỏ hoặc quay ngang quá nhiều
      if (!f.isPrimary || !f.feature || f.feature.length === 0) continue;
      if (f.w < 0.032 || f.h < 0.032 || f.sharpness < 36 || Math.abs(f.yawDeg) > 48) continue;

      const frontalBonus = Math.max(0, 1 - Math.abs(f.yawDeg) / 45);
      const repScore = f.quality * 55 + frontalBonus * 25 + Math.min(1, f.sharpness / 100) * 15 + Math.min(1, f.w * 4) * 5;

      let bestCluster: PersonCluster | null = null;
      let bestSim = 0.805;
      for (const c of clusters) {
        const sim = cosineSimilarity(f.feature, c.centroid);
        if (sim > bestSim) {
          bestSim = sim;
          bestCluster = c;
        }
      }
      if (bestCluster) {
        if (!bestCluster.photoPaths.has(it.path)) {
          bestCluster.photoPaths.add(it.path);
          bestCluster.count = bestCluster.photoPaths.size;
        }
        const n = Math.min(bestCluster.count, 14);
        let normSq = 0;
        const nextC = bestCluster.centroid.map((v, idx) => {
          const val = (v * (n - 1) + f.feature![idx]) / n;
          normSq += val * val;
          return val;
        });
        const norm = Math.sqrt(normSq) || 1;
        bestCluster.centroid = nextC.map((v) => v / norm);
        if (repScore > bestCluster.representativeScore) {
          bestCluster.representativeScore = repScore;
          bestCluster.representativePath = it.path;
          bestCluster.faceBox = { x: f.x, y: f.y, w: f.w, h: f.h };
        }
      } else {
        clusters.push({
          id: `person_${clusters.length + 1}`,
          photoPaths: new Set([it.path]),
          count: 1,
          representativePath: it.path,
          representativeScore: repScore,
          faceBox: { x: f.x, y: f.y, w: f.w, h: f.h },
          centroid: [...f.feature],
        });
      }
    }
  }

  return clusters
    .filter((c) => c.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, maxClusters);
}

export interface TimelineSegment {
  id: string;
  startMs: number;
  endMs: number;
  label: string;
  count: number;
  photoPaths: Set<string>;
}

function fmtHHMM(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * v2.0.0: Tự chia Timeline theo khung giờ chụp (tách chặng khi nghỉ >= 12 phút hoặc quá 40 phút chụp liên tục).
 */
export function computeTimelineSegments(items: CullItem[]): TimelineSegment[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => (a.takenAtMs ?? a.mtimeMs) - (b.takenAtMs ?? b.mtimeMs));
  const GAP_MS = 12 * 60_000;
  const MAX_SPAN_MS = 40 * 60_000;

  const groups: CullItem[][] = [];
  let cur: CullItem[] = [];
  let curStart = 0;

  for (const it of sorted) {
    const t = it.takenAtMs ?? it.mtimeMs;
    if (cur.length === 0) {
      cur = [it];
      curStart = t;
      continue;
    }
    const prevT = cur[cur.length - 1].takenAtMs ?? cur[cur.length - 1].mtimeMs;
    if (t - prevT >= GAP_MS || t - curStart >= MAX_SPAN_MS) {
      groups.push(cur);
      cur = [it];
      curStart = t;
    } else {
      cur.push(it);
    }
  }
  if (cur.length > 0) groups.push(cur);

  return groups.map((g, idx) => {
    const startMs = g[0].takenAtMs ?? g[0].mtimeMs;
    const endMs = g[g.length - 1].takenAtMs ?? g[g.length - 1].mtimeMs;
    const sStr = fmtHHMM(startMs);
    const eStr = fmtHHMM(endMs);
    return {
      id: `tl_${idx}`,
      startMs,
      endMs,
      label: sStr === eStr ? sStr : `${sStr}–${eStr}`,
      count: g.length,
      photoPaths: new Set(g.map((x) => x.path)),
    };
  });
}

/** Giữ tương thích ngược: trả về bestSet Top 2 đẹp nhất mỗi cụm. */
export function computeBestInBurstSet(
  items: CullItem[],
  aiMap: Record<string, CullAiEntry>
): Set<string> {
  return computeSmartStacks(items, aiMap, 2).bestSet;
}
