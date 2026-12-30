import { useEffect, useRef } from 'react';
import { computeHistogramFromImage, type HistogramBins } from '../../lib/histogramCompute';

interface MiniHistogramProps {
  /** URL ảnh nhỏ (300px thumb) để tính histogram trong <2ms. */
  imageUrl?: string;
}

const W = 180;
const H = 64;

function drawHistogram(cv: HTMLCanvasElement, data: HistogramBins) {
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== W * dpr || cv.height !== H * dpr) {
    cv.width = W * dpr;
    cv.height = H * dpr;
  }
  const ctx = cv.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  // Vạch chia 1/4 tinh tế
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 3; i++) {
    const x = Math.round((W * i) / 4) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 4);
    ctx.lineTo(x, H - 4);
    ctx.stroke();
  }

  const drawChannel = (arr: Float32Array, fill: string, stroke: string) => {
    const step = W / (data.bins - 1);
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let i = 0; i < data.bins; i++) {
      const x = i * step;
      const y = H - 3 - arr[i] * (H - 8);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  };

  ctx.globalCompositeOperation = 'screen';
  drawChannel(data.r, 'rgba(239, 68, 68, 0.28)', 'rgba(239, 68, 68, 0.72)');
  drawChannel(data.g, 'rgba(34, 197, 94, 0.28)', 'rgba(34, 197, 94, 0.72)');
  drawChannel(data.b, 'rgba(59, 130, 246, 0.28)', 'rgba(59, 130, 246, 0.72)');
  ctx.globalCompositeOperation = 'source-over';
  drawChannel(data.luma, 'rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0.65)');
}

/**
 * Mini Histogram RGB/Luma gọn nhẹ (180×64px, nền tối không blur).
 * Component chỉ được mount khi nút 📊 Histogram đang BẬT -> 0ms overhead khi TẮT.
 */
export function MiniHistogram({ imageUrl }: MiniHistogramProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!imageUrl) return;
    let cancelled = false;
    const im = new Image();
    im.decoding = 'async';
    if (!imageUrl.startsWith('data:') && !imageUrl.startsWith('blob:')) {
      im.crossOrigin = 'anonymous';
    }
    const run = () => {
      if (cancelled || !canvasRef.current) return;
      const hist = computeHistogramFromImage(im);
      if (hist) drawHistogram(canvasRef.current, hist);
    };
    im.onload = run;
    im.src = imageUrl;
    if (im.complete && im.naturalWidth > 0) run();
    return () => {
      cancelled = true;
      im.onload = null;
    };
  }, [imageUrl]);

  return (
    <div
      className="absolute bottom-14 right-3 z-20 rounded-lg overflow-hidden pointer-events-none select-none shadow-xl"
      style={{
        width: W + 12,
        backgroundColor: 'rgba(18, 18, 21, 0.90)',
        border: '1px solid rgba(255, 255, 255, 0.10)',
        padding: '4px 6px',
      }}
    >
      <div className="flex items-center justify-between text-[9px] font-bold text-zinc-400 mb-0.5">
        <span>HISTOGRAM</span>
        <span className="font-mono text-zinc-500">RGB</span>
      </div>
      <canvas ref={canvasRef} style={{ width: W, height: H, display: 'block' }} />
    </div>
  );
}
