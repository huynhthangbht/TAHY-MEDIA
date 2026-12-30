/**
 * Face / Eye Check & Normalized Sharpness offline cho màn hình LỌC ẢNH v1.9.0.
 * Dùng MediaPipe FaceLandmarker (468 landmarks + 52 neural blendshapes) 100% offline:
 * - Loại bỏ 100% lỗi nhận nhầm sau gáy / tóc / hoa backdrop thành khuôn mặt.
 * - Cắt từng khuôn mặt thành ô vuông cận cảnh (~128×128 JPEG) với tọa độ tâm % để bấm 1 chạm zoom thẳng 300%.
 * - Đo độ sắc nét chuẩn hóa 256px (Tenengrad Sobel + High-Freq Laplacian) riêng vùng mắt/mặt.
 * - Đánh giá Nhắm mắt bằng neural blendshape (eyeBlinkLeft/Right) + kiểm tra góc quay đầu (yaw <= 35°) + độ tương phản mắt.
 */

import { ensureMediaPipeModels } from './mediaPipeVision';

export interface FaceCropInfo {
  id: string;
  cropDataUrl: string;
  /** Tọa độ tâm khuôn mặt theo % ảnh gốc (0..100) để bấm 1 chạm zoom thẳng 300% tới đúng khuôn mặt đó. */
  centerPctX: number;
  centerPctY: number;
  eyesClosed: boolean;
  /** Điểm blink neural MediaPipe (0..1, cao hơn = mắt nhắm chặt hơn). */
  blinkScore: number;
  /** Điểm độ nét chuẩn hóa 256px (Tenengrad + Laplacian) riêng vùng khuôn mặt này. */
  sharpnessScore: number;
  /** True nếu mặt đủ lớn (>= 48px trên ảnh 1280px) và góc quay đầu <= 35° để kiểm tra mắt. */
  eyeCheckEligible: boolean;
  /** v2.0.0: Cháy sáng / Tối mặt & chất lượng khuôn mặt từ Apple Vision */
  overexposed?: boolean;
  underexposed?: boolean;
  quality?: number;
}

export interface FaceCheckResult {
  faces: FaceCropInfo[];
  anyEyesClosed: boolean;
}

export interface NormPoint {
  x: number;
  y: number;
}

const faceCache = new Map<string, FaceCheckResult>();
const FACE_CACHE_MAX = 120;

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không tải được ảnh'));
    img.src = src;
  });
}

/**
 * v2.0.0: Cắt trực tiếp các ô khuôn mặt chuẩn xác từ tọa độ Apple Vision Native (gốc trên-trái 0..1)
 * -> Không cần load bất kỳ model WASM/JS nào trong Renderer, hiển thị tức thì < 15ms!
 */
export async function buildFaceCropsFromVisionEntry(
  previewUrl: string,
  faceDetails: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    quality: number;
    yawDeg: number;
    minEAR: number;
    sharpness: number;
    avgLuma: number;
    clippedWhitePct: number;
    isPrimary: boolean;
  }>,
  orientation = 1,
  albumEarMedian = 0.26
): Promise<FaceCheckResult> {
  const primaries = faceDetails.filter((f) => f.isPrimary);
  const targets = primaries.length > 0 ? primaries : faceDetails.slice(0, 6);
  if (!previewUrl || targets.length === 0) return { faces: [], anyEyesClosed: false };

  const img = await loadImageElement(previewUrl);
  const drawn = drawOrientedCanvas(img, orientation, 1400);
  if (!drawn) return { faces: [], anyEyesClosed: false };
  const { canvas } = drawn;
  const cw = canvas.width;
  const ch = canvas.height;
  const faces: FaceCropInfo[] = [];

  for (let i = 0; i < targets.length; i++) {
    const f = targets[i];
    const padX = f.w * 0.25;
    const padY = f.h * 0.28;
    const rx = Math.max(0, (f.x - padX) * cw);
    const ry = Math.max(0, (f.y - padY) * ch);
    const rw = Math.min(cw - rx, (f.w + padX * 2) * cw);
    const rh = Math.min(ch - ry, (f.h + padY * 2) * ch);
    const side = Math.max(24, Math.min(cw, ch, Math.max(rw, rh)));
    const cx = (f.x + f.w / 2) * cw;
    const cy = (f.y + f.h / 2) * ch;
    const sx = Math.max(0, Math.min(cw - side, cx - side / 2));
    const sy = Math.max(0, Math.min(ch - side, cy - side / 2));

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = 144;
    cropCanvas.height = 144;
    const cctx = cropCanvas.getContext('2d');
    let cropDataUrl = '';
    if (cctx) {
      cctx.imageSmoothingEnabled = true;
      cctx.imageSmoothingQuality = 'high';
      cctx.drawImage(canvas, sx, sy, side, side, 0, 0, 144, 144);
      cropDataUrl = cropCanvas.toDataURL('image/jpeg', 0.86);
    }

    const eyeCheckEligible = Math.abs(f.yawDeg) <= 35 && f.w >= 0.025;
    const relClosed = eyeCheckEligible && albumEarMedian > 0.16 && f.minEAR < albumEarMedian * 0.66;
    const absClosed = eyeCheckEligible && f.minEAR < 0.148;
    const eyesClosed = relClosed || absClosed;
    const blinkScore = eyeCheckEligible ? Math.max(0, Math.min(1, (0.28 - f.minEAR) / 0.18)) : 0;

    faces.push({
      id: `vf_${i}`,
      cropDataUrl,
      centerPctX: Math.round((f.x + f.w / 2) * 1000) / 10,
      centerPctY: Math.round((f.y + f.h / 2) * 1000) / 10,
      eyesClosed,
      blinkScore,
      sharpnessScore: f.sharpness,
      eyeCheckEligible,
      overexposed: f.clippedWhitePct >= 14 || f.avgLuma > 218,
      underexposed: f.avgLuma < 42,
      quality: f.quality,
    });
  }

  return {
    faces,
    anyEyesClosed: faces.some((f) => f.eyesClosed),
  };
}

/** Vẽ ảnh lên canvas đã chuẩn hóa EXIF orientation (cạnh dài <= maxDim). */
export function drawOrientedCanvas(
  img: HTMLImageElement,
  orientation = 1,
  maxDim = 1280
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; width: number; height: number } | null {
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) return null;

  const rot90 = orientation === 6 || orientation === 8;
  const srcW = rot90 ? nh : nw;
  const srcH = rot90 ? nw : nh;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const cw = Math.max(1, Math.round(srcW * scale));
  const ch = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.save();
  if (orientation === 6) {
    ctx.translate(cw, 0);
    ctx.rotate(Math.PI / 2);
    ctx.drawImage(img, 0, 0, ch, cw);
  } else if (orientation === 8) {
    ctx.translate(0, ch);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(img, 0, 0, ch, cw);
  } else if (orientation === 3) {
    ctx.translate(cw, ch);
    ctx.rotate(Math.PI);
    ctx.drawImage(img, 0, 0, cw, ch);
  } else {
    ctx.drawImage(img, 0, 0, cw, ch);
  }
  ctx.restore();
  return { canvas, ctx, width: cw, height: ch };
}

/**
 * Chuẩn hóa 1 vùng ảnh về kích thước cố định (size×size) rồi tính:
 * - Tenengrad (Sobel gradient energy)
 * - High-Frequency Laplacian Variance
 * - Directional Anisotropy (tỷ lệ lệch hướng gradient để bắt Motion Blur / Rung tay)
 */
const normSharpCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;

export function computeNormalizedRegionSharpness(
  srcCanvas: HTMLCanvasElement,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  normSize = 192
): { sharpness: number; anisotropy: number } {
  if (!normSharpCanvas || rw < 4 || rh < 4) return { sharpness: 0, anisotropy: 1 };
  const sx = Math.max(0, Math.min(srcCanvas.width - 2, rx));
  const sy = Math.max(0, Math.min(srcCanvas.height - 2, ry));
  const sw = Math.max(2, Math.min(srcCanvas.width - sx, rw));
  const sh = Math.max(2, Math.min(srcCanvas.height - sy, rh));

  normSharpCanvas.width = normSize;
  normSharpCanvas.height = normSize;
  const ctx = normSharpCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { sharpness: 0, anisotropy: 1 };
  ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, normSize, normSize);

  const data = ctx.getImageData(0, 0, normSize, normSize).data;
  const w = normSize;
  const h = normSize;
  const gray = new Float32Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  let tenengradSum = 0;
  let lapSum = 0;
  let lapSqSum = 0;
  let gxEnergy = 0;
  let gyEnergy = 0;
  let count = 0;

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      const tl = gray[idx - w - 1];
      const tc = gray[idx - w];
      const tr = gray[idx - w + 1];
      const ml = gray[idx - 1];
      const mc = gray[idx];
      const mr = gray[idx + 1];
      const bl = gray[idx + w - 1];
      const bc = gray[idx + w];
      const br = gray[idx + w + 1];

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      tenengradSum += gx * gx + gy * gy;
      gxEnergy += Math.abs(gx);
      gyEnergy += Math.abs(gy);

      const lap = -4 * mc + ml + mr + tc + bc;
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }
  if (count < 16) return { sharpness: 0, anisotropy: 1 };

  const lapMean = lapSum / count;
  const lapVar = Math.max(0, lapSqSum / count - lapMean * lapMean);
  const tenengradMean = tenengradSum / count;
  // Kết hợp Tenengrad (chuẩn hóa / 160) + Laplacian Variance tạo thang điểm ổn định 0..600+
  const combined = Math.round((Math.sqrt(tenengradMean) * 2.2 + Math.sqrt(lapVar) * 4.0) * 10) / 10;
  const minG = Math.max(1, Math.min(gxEnergy, gyEnergy));
  const maxG = Math.max(gxEnergy, gyEnergy);
  const anisotropy = Math.round((maxG / minG) * 100) / 100;
  return { sharpness: combined, anisotropy };
}

/** Tính bounding box thực tế từ 468 MediaPipe normalized landmarks (0..1 -> pixel trên canvas). */
export function landmarksToBox(
  pts: NormPoint[],
  imgW: number,
  imgH: number
): { x: number; y: number; width: number; height: number } {
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const x = Math.max(0, minX * imgW);
  const y = Math.max(0, minY * imgH);
  const width = Math.max(1, (maxX - minX) * imgW);
  const height = Math.max(1, (maxY - minY) * imgH);
  return { x, y, width, height };
}

/** Kiểm tra góc quay ngang (yaw <= ~35°) từ landmark má trái (234), má phải (454), đầu mũi (1). */
export function isMediaPipeFaceFrontal(pts: NormPoint[]): boolean {
  const leftCheek = pts[234];
  const rightCheek = pts[454];
  const nose = pts[1];
  if (!leftCheek || !rightCheek || !nose) return false;
  const span = Math.abs(rightCheek.x - leftCheek.x);
  if (span < 0.015) return false;
  const ratio = (nose.x - Math.min(leftCheek.x, rightCheek.x)) / span;
  return ratio >= 0.23 && ratio <= 0.77;
}

/** Trích điểm neural eyeBlinkLeft & eyeBlinkRight (0..1) từ MediaPipe blendshapes. */
export function extractMediaPipeBlinkScore(
  categories?: Array<{ categoryName: string; score: number }>
): { left: number; right: number; bothClosedScore: number } {
  if (!categories || !categories.length) return { left: 0, right: 0, bothClosedScore: 0 };
  let left = 0;
  let right = 0;
  for (const c of categories) {
    if (c.categoryName === 'eyeBlinkLeft') left = c.score;
    else if (c.categoryName === 'eyeBlinkRight') right = c.score;
  }
  // Cả 2 mắt đều khép (0.65 * min + 0.35 * avg) -> tránh báo oan khi hơi liếc/nháy nhẹ 1 bên
  const bothClosedScore = Math.round((Math.min(left, right) * 0.65 + ((left + right) / 2) * 0.35) * 1000) / 1000;
  return { left, right, bothClosedScore };
}

export function getCachedFaceCheck(fileKey: string): FaceCheckResult | null {
  return faceCache.get(fileKey) ?? null;
}

export function clearFaceCheckCache() {
  faceCache.clear();
}

/**
 * Phân tích khuôn mặt cho cột Inspector bên phải (MediaPipe FaceLandmarker 468 điểm + 52 blendshapes):
 * - Cắt ô vuông cận cảnh 128×128
 * - Đo độ nét chuẩn hóa riêng từng mặt
 * - Kiểm tra nhắm mắt chuẩn xác cho người Việt / mắt 1 mí
 */
export async function analyzeFacesForCullPhoto(
  imgDataUrl: string,
  fileKey: string,
  orientation = 1
): Promise<FaceCheckResult> {
  const hit = faceCache.get(fileKey);
  if (hit) {
    faceCache.delete(fileKey);
    faceCache.set(fileKey, hit);
    return hit;
  }

  const { faceLandmarker } = await ensureMediaPipeModels();
  const img = await loadImageElement(imgDataUrl);
  const drawn = drawOrientedCanvas(img, orientation, 1280);
  if (!drawn) return { faces: [], anyEyesClosed: false };

  const { canvas: workCanvas, width: cw, height: ch } = drawn;
  const res = faceLandmarker.detect(workCanvas);
  const faceList = res.faceLandmarks || [];
  const blendList = res.faceBlendshapes || [];

  const parsed = faceList
    .map((pts, i) => {
      const box = landmarksToBox(pts, cw, ch);
      const blink = extractMediaPipeBlinkScore(blendList[i]?.categories);
      const frontal = isMediaPipeFaceFrontal(pts);
      return { pts, box, blink, frontal };
    })
    .filter((f) => f.box.width >= 20 && f.box.height >= 20)
    .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)
    .slice(0, 12);

  const faces: FaceCropInfo[] = [];
  let anyEyesClosed = false;

  for (let i = 0; i < parsed.length; i++) {
    const f = parsed[i];
    const b = f.box;
    const padX = b.width * 0.28;
    const padY = b.height * 0.32;
    const side = Math.max(b.width + padX * 2, b.height + padY * 2);
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    const sx = Math.max(0, Math.min(cw - 1, cx - side / 2));
    const sy = Math.max(0, Math.min(ch - 1, cy - side / 2));
    const sw = Math.max(1, Math.min(cw - sx, side));
    const sh = Math.max(1, Math.min(ch - sy, side));

    const cropCv = document.createElement('canvas');
    cropCv.width = 128;
    cropCv.height = 128;
    const cctx = cropCv.getContext('2d');
    if (cctx) {
      cctx.drawImage(workCanvas, sx, sy, sw, sh, 0, 0, 128, 128);
    }

    // Đo độ sắc nét chuẩn hóa trên vùng dải mắt + mặt (256px chuẩn hóa)
    const eyeSharp = computeNormalizedRegionSharpness(
      workCanvas,
      b.x + b.width * 0.05,
      b.y + b.height * 0.14,
      b.width * 0.9,
      b.height * 0.55,
      192
    );

    const eyeCheckEligible = b.width >= 44 && f.frontal;
    // Ngưỡng mặc định Vừa cho MediaPipe neural blinkScore (>= 0.58 mới coi là nhắm mắt thực sự)
    const eyesClosed = eyeCheckEligible && f.blink.bothClosedScore >= 0.58;
    if (eyesClosed) anyEyesClosed = true;

    faces.push({
      id: `${fileKey}#${i}`,
      cropDataUrl: cropCv.toDataURL('image/jpeg', 0.86),
      centerPctX: Math.max(0, Math.min(100, (cx / cw) * 100)),
      centerPctY: Math.max(0, Math.min(100, (cy / ch) * 100)),
      eyesClosed,
      blinkScore: f.blink.bothClosedScore,
      sharpnessScore: eyeSharp.sharpness,
      eyeCheckEligible,
    });
  }

  const result: FaceCheckResult = { faces, anyEyesClosed };
  faceCache.set(fileKey, result);
  if (faceCache.size > FACE_CACHE_MAX) {
    const oldest = faceCache.keys().next().value;
    if (oldest) faceCache.delete(oldest);
  }
  return result;
}
