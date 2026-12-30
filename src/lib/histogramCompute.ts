/**
 * TAHY MEDIA v2.4.0 — Tính biểu đồ Histogram RGB / Luma siêu nhẹ (<2ms) trên ảnh 160px.
 * CHỈ chạy khi người dùng bật nút 📊 Histogram (khi tắt: 0ms overhead).
 */

export interface HistogramBins {
  bins: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  luma: Float32Array;
}

const BINS = 64;
let sharedScratchCanvas: HTMLCanvasElement | null = null;

export function computeHistogramFromImage(img: HTMLImageElement): HistogramBins | null {
  if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
  try {
    if (!sharedScratchCanvas) {
      sharedScratchCanvas = document.createElement('canvas');
    }
    const maxW = 160;
    const scale = Math.min(1, maxW / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(16, Math.round(img.naturalWidth * scale));
    const h = Math.max(16, Math.round(img.naturalHeight * scale));
    sharedScratchCanvas.width = w;
    sharedScratchCanvas.height = h;
    const ctx = sharedScratchCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    const rRaw = new Uint32Array(BINS);
    const gRaw = new Uint32Array(BINS);
    const bRaw = new Uint32Array(BINS);
    const lRaw = new Uint32Array(BINS);

    for (let i = 0; i < data.length; i += 4) {
      const rv = data[i];
      const gv = data[i + 1];
      const bv = data[i + 2];
      const lv = (rv * 54 + gv * 183 + bv * 19) >> 8;
      rRaw[rv >> 2]++;
      gRaw[gv >> 2]++;
      bRaw[bv >> 2]++;
      lRaw[lv >> 2]++;
    }

    // Chuẩn hóa bỏ qua bin 0 & bin 63 cực đoan để đường cong dễ nhìn hơn
    let maxVal = 1;
    for (let i = 1; i < BINS - 1; i++) {
      if (rRaw[i] > maxVal) maxVal = rRaw[i];
      if (gRaw[i] > maxVal) maxVal = gRaw[i];
      if (bRaw[i] > maxVal) maxVal = bRaw[i];
      if (lRaw[i] > maxVal) maxVal = lRaw[i];
    }

    const r = new Float32Array(BINS);
    const g = new Float32Array(BINS);
    const b = new Float32Array(BINS);
    const luma = new Float32Array(BINS);
    for (let i = 0; i < BINS; i++) {
      r[i] = Math.min(1, rRaw[i] / maxVal);
      g[i] = Math.min(1, gRaw[i] / maxVal);
      b[i] = Math.min(1, bRaw[i] / maxVal);
      luma[i] = Math.min(1, lRaw[i] / maxVal);
    }
    return { bins: BINS, r, g, b, luma };
  } catch {
    return null;
  }
}
