import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { WebGLPresetEngine, type ParsedColorPreset } from '../../lib/webglPresetRenderer';

export type LoupeTier = 0 | 1 | 2 | 3;

export type LoupeImageSource = ImageBitmap | HTMLImageElement;

export interface PreloadedLoupeEntry {
  img: LoupeImageSource;
  tier: 1 | 2 | 3;
}

export interface RetinaLoupeHandle {
  /** v2.5.28: Cập nhật Zoom/Pan trực tiếp qua ref + rAF trên Retina <canvas> (0 React re-render!). */
  setViewImmediate: (zoom: number, panX: number, panY: number) => void;
  /** Nội suy mượt 200ms easeOutCubic trên Retina <canvas>. */
  animateTo: (zoom: number, panX: number, panY: number) => void;
}

function isBitmap(src: LoupeImageSource | null | undefined): src is ImageBitmap {
  return Boolean(src && typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap);
}

function getSourceDims(src: LoupeImageSource | null | undefined): { w: number; h: number } {
  if (!src) return { w: 0, h: 0 };
  if (isBitmap(src)) {
    return { w: src.width || 0, h: src.height || 0 };
  }
  return src.complete ? { w: src.naturalWidth || 0, h: src.naturalHeight || 0 } : { w: 0, h: 0 };
}

function isSourceReady(src: LoupeImageSource | null | undefined): boolean {
  const { w, h } = getSourceDims(src);
  return w > 0 && h > 0;
}

// Singleton 2×2 hidden canvas để ép Chromium đẩy texture ImageBitmap vào GPU VRAM thầm lặng trước khi Zoom!
let gpuWarmCtx: CanvasRenderingContext2D | null = null;
export function warmGpuTexture(src: LoupeImageSource | null | undefined): void {
  if (!src || typeof document === 'undefined') return;
  const run = () => {
    try {
      if (!isSourceReady(src)) return;
      if (!gpuWarmCtx) {
        const cv = document.createElement('canvas');
        cv.width = 2;
        cv.height = 2;
        gpuWarmCtx = cv.getContext('2d', { alpha: false });
      }
      if (!gpuWarmCtx) return;
      gpuWarmCtx.drawImage(src, 0, 0, 1, 1, 0, 0, 1, 1);
    } catch {
      // ignore closed bitmap
    }
  };
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof ric === 'function') {
    ric(run, { timeout: 60 });
  } else {
    window.setTimeout(run, 0);
  }
}

async function decodeUrlOffMainThread(url: string, signal: AbortSignal): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== 'function') return null;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (signal.aborted) return null;
  // imageOrientation: 'from-image' đảm bảo JPG xoay dọc EXIF tự đứng thẳng 100% khi decode sang ImageBitmap!
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  if (signal.aborted) {
    try {
      bmp.close();
    } catch {
      // ignore
    }
    return null;
  }
  warmGpuTexture(bmp);
  return bmp;
}

interface RetinaLoupeCanvasProps {
  /** Định danh duy nhất của ảnh hiện tại (item.path). */
  photoKey: string;
  /** Tier 1: Thumbnail 300px (chỉ dùng tạm khi RAM chưa có Tier 2/3). */
  thumbSrc?: string;
  /** Tier 2: Full-Res JPG gốc HOẶC Embedded JPEG 1616×1080 cho RAW. */
  fitSrc?: string;
  /** Tier 3: Full-Res gốc RAW 7008×4672 (khi zoom hoặc đã pre-warm sẵn). */
  fullSrc?: string;
  /** Tra cứu đồng bộ ImageBitmap đã decode() + GPU Pre-Warm sẵn trong RAM (Tier 3 > Tier 2). */
  getPreloadedImage?: (photoKey: string) => PreloadedLoupeEntry | null;
  /** Báo hiệu khi pre-warmer vừa nạp xong ảnh. */
  fullResTick?: number;
  alt: string;
  zoom: number;
  panX: number;
  panY: number;
  animated: boolean;
  orientation?: number;
  applyOrientation?: boolean;
  preset: ParsedColorPreset | null;
  intensity: number;
  bypass?: boolean;
  rejected?: boolean;
  /** Điểm lấy nét AF Sony (0..1 đã xoay đúng EXIF) & công tắc hiển thị ô đỏ 🎯 Điểm nét trên Retina <canvas>. */
  focusPoint?: { u: number; v: number } | null;
  showFocusPoint?: boolean;
  preserveZoomOnSwitch?: boolean;
  onLoadError?: () => void;
  onUpgradeLoadingChange?: (loading: boolean) => void;
}

const ZOOM_ANIM_MS = 200;

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * v2.5.28 — Retina <canvas> 5-arg drawImage Renderer (Nét căng 100% + Ô đỏ Sony AF 🎯 Điểm nét + Zero-Re-render rAF):
 * - Khôi phục hoàn toàn Retina <canvas> (`width = clientWidth * dpr`, `imageSmoothingQuality = 'high'`).
 * - Vẽ trực tiếp pixel từ Full-Res ImageBitmap (JPG gốc 100% hoặc RAW 7008×4672) đã GPU Pre-Warm sẵn trong RAM -> 0ms nét căng!
 * - Vẽ trực tiếp ô vuông đỏ Sony AF `🎯 Điểm nét` trên cùng tọa độ canvas -> bám dính 1:1 ở mọi mức Zoom/Pan & Full màn hình (F).
 * - Zoom & Pan chạy 100% qua useRef + requestAnimationFrame (0 React re-render, 0 CSS transition, 0 backdrop-blur).
 */
export const RetinaLoupeCanvas = forwardRef<RetinaLoupeHandle, RetinaLoupeCanvasProps>(function RetinaLoupeCanvas(
  {
    photoKey,
    thumbSrc,
    fitSrc,
    fullSrc,
    getPreloadedImage,
    fullResTick = 0,
    alt,
    zoom,
    panX,
    panY,
    animated,
    orientation = 1,
    applyOrientation = false,
    preset,
    intensity,
    bypass = false,
    rejected = false,
    focusPoint = null,
    showFocusPoint = false,
    preserveZoomOnSwitch = false,
    onLoadError,
    onUpgradeLoadingChange,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvas2dRef = useRef<HTMLCanvasElement>(null);
  const canvasGlRef = useRef<HTMLCanvasElement>(null);
  const glEngineRef = useRef<WebGLPresetEngine | null>(null);

  const onLoadErrorRef = useRef(onLoadError);
  onLoadErrorRef.current = onLoadError;
  const onUpgradeLoadingRef = useRef(onUpgradeLoadingChange);
  onUpgradeLoadingRef.current = onUpgradeLoadingChange;
  const getPreloadedRef = useRef(getPreloadedImage);
  getPreloadedRef.current = getPreloadedImage;

  const activeImgRef = useRef<LoupeImageSource | null>(null);
  const ownsActiveBitmapRef = useRef<boolean>(false);
  const renderedStateRef = useRef<{ photoKey: string; tier: LoupeTier }>({ photoKey: '', tier: 0 });
  const activeTargetKeyRef = useRef<string>(photoKey);
  activeTargetKeyRef.current = photoKey;
  const loadSeqRef = useRef<number>(0);

  const vpSizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });

  const animRef = useRef({
    curZoom: 1,
    curPanX: 0,
    curPanY: 0,
    startZoom: 1,
    startPanX: 0,
    startPanY: 0,
    targetZoom: 1,
    targetPanX: 0,
    targetPanY: 0,
    startTime: 0,
    animating: false,
    rafId: 0,
  });

  const activePreset = !bypass && preset && intensity > 0.005 ? preset : null;
  const presetStateRef = useRef({
    preset: activePreset,
    intensity,
    rejected,
    orientation,
    applyOrientation,
    focusPoint,
    showFocusPoint,
  });
  presetStateRef.current = {
    preset: activePreset,
    intensity,
    rejected,
    orientation,
    applyOrientation,
    focusPoint,
    showFocusPoint,
  };

  const drawFrame = useCallback(() => {
    const cv = canvas2dRef.current;
    if (!cv) return;
    const cw = cv.width;
    const ch = cv.height;
    if (cw === 0 || ch === 0) return;

    const img = activeImgRef.current;
    const { w: natW, h: natH } = getSourceDims(img);
    if (!img || natW === 0 || natH === 0) return;

    const ctx = cv.getContext('2d', { alpha: false });
    if (!ctx) return;

    const rawDpr = vpSizeRef.current.dpr;
    const dpr = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : window.devicePixelRatio || 1;
    const rawZ = animRef.current.curZoom;
    const z = Number.isFinite(rawZ) ? Math.max(1, Math.min(8, rawZ)) : 1;
    const rawPx = animRef.current.curPanX;
    const rawPy = animRef.current.curPanY;
    const px = Number.isFinite(rawPx) ? rawPx : 0;
    const py = Number.isFinite(rawPy) ? rawPy : 0;

    const {
      preset: curPreset,
      intensity: curIntensity,
      rejected: isRej,
      orientation: ori,
      applyOrientation: useOri,
      focusPoint: curFocusPt,
      showFocusPoint: curShowFocus,
    } = presetStateRef.current;

    const rot90 = useOri && (ori === 6 || ori === 8);
    const effW = rot90 ? natH : natW;
    const effH = rot90 ? natW : natH;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, cw, ch);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const fitScale = Math.min(cw / effW, ch / effH);
    const drawW = natW * fitScale;
    const drawH = natH * fitScale;

    ctx.save();
    if (isRej) {
      ctx.globalAlpha = 0.4;
      ctx.filter = 'grayscale(100%)';
    }
    ctx.translate(cw / 2 + px * dpr, ch / 2 + py * dpr);
    ctx.scale(z, z);
    if (useOri && (ori === 3 || ori === 6 || ori === 8)) {
      if (ori === 3) ctx.rotate(Math.PI);
      else if (ori === 6) ctx.rotate(Math.PI / 2);
      else if (ori === 8) ctx.rotate(-Math.PI / 2);
    }
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);

    // Khung điểm lấy nét AF Sony màu đỏ tươi (#EF4444) vẽ trực tiếp lên Retina <canvas> -> luôn hiện nét & bám dính 1:1 khi Zoom/Pan!
    if (curShowFocus && curFocusPt && Number.isFinite(curFocusPt.u) && Number.isFinite(curFocusPt.v)) {
      const fx = -drawW / 2 + curFocusPt.u * drawW;
      const fy = -drawH / 2 + curFocusPt.v * drawH;
      const boxSize = Math.max(drawW, drawH) * 0.022;
      const half = boxSize / 2;
      const lw = (1.6 * dpr) / z;
      ctx.filter = 'none';
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.lineWidth = lw * 2.1;
      ctx.strokeRect(fx - half, fy - half, boxSize, boxSize);
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = lw;
      ctx.strokeRect(fx - half, fy - half, boxSize, boxSize);
      const dotR = Math.max((1.8 * dpr) / z, boxSize * 0.075);
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(fx, fy, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    if (curPreset) {
      const glCv = canvasGlRef.current;
      if (glCv) {
        if (!glEngineRef.current || glEngineRef.current.canvas !== glCv || !glEngineRef.current.isReady()) {
          glEngineRef.current = new WebGLPresetEngine(glCv);
        }
        if (glEngineRef.current.isReady()) {
          glEngineRef.current.renderSource(cv, cw, ch, curPreset, curIntensity);
        }
      }
    }
  }, []);

  const scheduleDraw = useCallback(() => {
    const a = animRef.current;
    if (a.rafId) return;
    const tick = (now: number) => {
      a.rafId = 0;
      if (a.animating) {
        const elapsed = now - a.startTime;
        const t = Math.min(1, Math.max(0, elapsed / ZOOM_ANIM_MS));
        const e = easeOutCubic(t);
        a.curZoom = a.startZoom + (a.targetZoom - a.startZoom) * e;
        a.curPanX = a.startPanX + (a.targetPanX - a.startPanX) * e;
        a.curPanY = a.startPanY + (a.targetPanY - a.startPanY) * e;
        drawFrame();
        if (t < 1) {
          a.rafId = window.requestAnimationFrame(tick);
        } else {
          a.animating = false;
          a.curZoom = a.targetZoom;
          a.curPanX = a.targetPanX;
          a.curPanY = a.targetPanY;
          drawFrame();
        }
      } else {
        drawFrame();
      }
    };
    a.rafId = window.requestAnimationFrame(tick);
  }, [drawFrame]);

  useImperativeHandle(
    ref,
    () => ({
      setViewImmediate(nextZoom: number, nextPanX: number, nextPanY: number) {
        const a = animRef.current;
        a.animating = false;
        a.curZoom = Number.isFinite(nextZoom) ? Math.max(1, Math.min(8, nextZoom)) : 1;
        a.curPanX = Number.isFinite(nextPanX) ? nextPanX : 0;
        a.curPanY = Number.isFinite(nextPanY) ? nextPanY : 0;
        a.targetZoom = a.curZoom;
        a.targetPanX = a.curPanX;
        a.targetPanY = a.curPanY;
        scheduleDraw();
      },
      animateTo(nextZoom: number, nextPanX: number, nextPanY: number) {
        const a = animRef.current;
        a.startZoom = a.curZoom;
        a.startPanX = a.curPanX;
        a.startPanY = a.curPanY;
        a.targetZoom = Number.isFinite(nextZoom) ? Math.max(1, Math.min(8, nextZoom)) : 1;
        a.targetPanX = Number.isFinite(nextPanX) ? nextPanX : 0;
        a.targetPanY = Number.isFinite(nextPanY) ? nextPanY : 0;
        a.startTime = performance.now();
        a.animating = true;
        scheduleDraw();
      },
    }),
    [scheduleDraw]
  );

  const commitMonotonic = useCallback(
    (targetKey: string, im: LoupeImageSource, tier: 1 | 2 | 3, owned = false) => {
      if (activeTargetKeyRef.current !== targetKey) {
        if (owned && isBitmap(im)) {
          try {
            im.close();
          } catch {
            // ignore
          }
        }
        return false;
      }
      if (!isSourceReady(im)) return false;

      const cur = renderedStateRef.current;
      const isSamePhoto = cur.photoKey === targetKey;
      if (isSamePhoto && tier <= cur.tier) {
        if (owned && isBitmap(im) && im !== activeImgRef.current) {
          try {
            im.close();
          } catch {
            // ignore
          }
        }
        return false;
      }

      const prevImg = activeImgRef.current;
      const prevOwned = ownsActiveBitmapRef.current;
      activeImgRef.current = im;
      ownsActiveBitmapRef.current = owned && isBitmap(im);
      renderedStateRef.current = { photoKey: targetKey, tier };

      if (prevOwned && prevImg && prevImg !== im && isBitmap(prevImg)) {
        try {
          prevImg.close();
        } catch {
          // ignore
        }
      }

      if (!isSamePhoto && !preserveZoomOnSwitch) {
        const a = animRef.current;
        if (a.rafId) {
          window.cancelAnimationFrame(a.rafId);
          a.rafId = 0;
        }
        a.animating = false;
        a.curZoom = 1;
        a.curPanX = 0;
        a.curPanY = 0;
        a.targetZoom = 1;
        a.targetPanX = 0;
        a.targetPanY = 0;
      }
      if (tier >= 3) {
        onUpgradeLoadingRef.current?.(false);
      }
      drawFrame();
      return true;
    },
    [drawFrame, preserveZoomOnSwitch]
  );

  // ResizeObserver duy nhất đổi kích thước Retina canvas khi khung đổi kích thước
  useEffect(() => {
    const el = containerRef.current;
    const cv = canvas2dRef.current;
    if (!el || !cv) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const cw = Math.max(1, Math.round(rect.width * dpr));
      const ch = Math.max(1, Math.round(rect.height * dpr));
      vpSizeRef.current = { w: Math.max(1, rect.width), h: Math.max(1, rect.height), dpr };
      if (cv.width !== cw || cv.height !== ch) {
        cv.width = cw;
        cv.height = ch;
      }
      drawFrame();
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [drawFrame]);

  // Vẽ lại ngay khi bật/tắt 🎯 Điểm nét hoặc focusPoint EXIF vừa nạp xong
  useEffect(() => {
    if (!activePreset) {
      glEngineRef.current = null;
    }
    drawFrame();
  }, [activePreset, intensity, rejected, showFocusPoint, focusPoint, drawFrame]);

  // Cập nhật Zoom / Pan
  useEffect(() => {
    const safeZoom = Number.isFinite(zoom) ? Math.max(1, Math.min(8, zoom)) : 1;
    const safePanX = Number.isFinite(panX) ? panX : 0;
    const safePanY = Number.isFinite(panY) ? panY : 0;
    const a = animRef.current;
    const isPhotoSwitch = renderedStateRef.current.photoKey !== photoKey;

    if (isPhotoSwitch || !animated) {
      if (a.rafId) {
        window.cancelAnimationFrame(a.rafId);
        a.rafId = 0;
      }
      a.animating = false;
      a.curZoom = safeZoom;
      a.curPanX = safePanX;
      a.curPanY = safePanY;
      a.targetZoom = safeZoom;
      a.targetPanX = safePanX;
      a.targetPanY = safePanY;
      if (!isPhotoSwitch) {
        scheduleDraw();
      }
      return;
    }

    a.startZoom = a.curZoom;
    a.startPanX = a.curPanX;
    a.startPanY = a.curPanY;
    a.targetZoom = safeZoom;
    a.targetPanX = safePanX;
    a.targetPanY = safePanY;
    a.startTime = performance.now();
    a.animating = true;
    scheduleDraw();
  }, [photoKey, zoom, panX, panY, animated, scheduleDraw]);

  // Effect 1 (v2.5.29): Tra sharpBitmapCache.get(photoKey) ĐỒNG BỘ trong useLayoutEffect (TRƯỚC KHI PAINT!) -> <5ms nét căng, 0 chớp mờ!
  useLayoutEffect(() => {
    const hit = getPreloadedRef.current?.(photoKey);
    if (hit && isSourceReady(hit.img)) {
      commitMonotonic(photoKey, hit.img, hit.tier, false);
    }
  }, [photoKey, fullResTick, commitMonotonic]);

  // Effect 2: Nạp Tier 2 off-main-thread bằng createImageBitmap + AbortController nếu chưa có trong RAM cache
  useEffect(() => {
    const targetKey = photoKey;
    if (renderedStateRef.current.photoKey === targetKey && renderedStateRef.current.tier >= 2) {
      return;
    }

    const mySeq = ++loadSeqRef.current;
    const ac = new AbortController();
    const pendingImages = new Set<HTMLImageElement>();

    const loadViaImgElement = (url: string, tier: 1 | 2, allowRetry: boolean) => {
      const im = new Image();
      pendingImages.add(im);
      im.decoding = 'async';
      if (!url.startsWith('data:') && !url.startsWith('blob:')) {
        im.crossOrigin = 'anonymous';
      }
      const finish = () => {
        pendingImages.delete(im);
        if (ac.signal.aborted || activeTargetKeyRef.current !== targetKey) return;
        commitMonotonic(targetKey, im, tier, false);
      };
      im.onload = () => {
        if (ac.signal.aborted || activeTargetKeyRef.current !== targetKey) {
          pendingImages.delete(im);
          return;
        }
        if (typeof im.decode === 'function') {
          im.decode().then(finish, finish);
        } else {
          finish();
        }
      };
      im.onerror = () => {
        pendingImages.delete(im);
        if (ac.signal.aborted || activeTargetKeyRef.current !== targetKey || mySeq !== loadSeqRef.current) return;
        if (tier === 2 && allowRetry && !url.startsWith('data:') && !url.startsWith('blob:')) {
          const sep = url.includes('?') ? '&' : '?';
          loadViaImgElement(`${url}${sep}retry=1`, 2, false);
        } else if (tier === 2) {
          onLoadErrorRef.current?.();
        }
      };
      im.src = url;
      if (im.complete && im.naturalWidth > 0) {
        if (typeof im.decode === 'function') im.decode().then(finish, finish);
        else finish();
      }
    };

    const loadTier = (url: string, tier: 1 | 2, allowRetry: boolean) => {
      if (url.startsWith('tahy-cull://') && typeof createImageBitmap === 'function') {
        void decodeUrlOffMainThread(url, ac.signal)
          .then((bmp) => {
            if (!bmp) return;
            commitMonotonic(targetKey, bmp, tier, true);
          })
          .catch(() => {
            if (ac.signal.aborted || activeTargetKeyRef.current !== targetKey || mySeq !== loadSeqRef.current) return;
            if (tier === 2 && allowRetry) {
              const sep = url.includes('?') ? '&' : '?';
              loadTier(`${url}${sep}retry=1`, 2, false);
            } else if (tier === 2) {
              onLoadErrorRef.current?.();
            }
          });
        return;
      }
      loadViaImgElement(url, tier, allowRetry);
    };

    if (fitSrc) {
      loadTier(fitSrc, 2, true);
    } else if (thumbSrc && renderedStateRef.current.photoKey !== targetKey) {
      // v2.5.29: TUYỆT ĐỐI KHÔNG vẽ đè thumbnail mờ 300px khi đã có fitSrc nét!
      loadTier(thumbSrc, 1, false);
    }

    return () => {
      ac.abort();
      for (const p of pendingImages) {
        if (p !== activeImgRef.current) {
          p.onload = null;
          p.onerror = null;
          p.src = '';
        }
      }
      pendingImages.clear();
    };
  }, [photoKey, fitSrc, thumbSrc, commitMonotonic]);

  // Effect 3: Nâng cấp lên Tier 3 (Full-Res RAW 7008×4672) off-main-thread
  useEffect(() => {
    const targetKey = photoKey;
    if (!fullSrc) {
      onUpgradeLoadingRef.current?.(false);
      return;
    }
    if (renderedStateRef.current.photoKey === targetKey && renderedStateRef.current.tier >= 3) {
      onUpgradeLoadingRef.current?.(false);
      return;
    }

    const hit = getPreloadedRef.current?.(targetKey);
    if (hit && hit.tier === 3 && isSourceReady(hit.img)) {
      commitMonotonic(targetKey, hit.img, 3, false);
      return;
    }

    const ac = new AbortController();
    let hdTimer: number | null = window.setTimeout(() => {
      if (!ac.signal.aborted && activeTargetKeyRef.current === targetKey) {
        onUpgradeLoadingRef.current?.(true);
      }
    }, 150);

    const clearHd = () => {
      if (hdTimer !== null) {
        window.clearTimeout(hdTimer);
        hdTimer = null;
      }
      onUpgradeLoadingRef.current?.(false);
    };

    if (fullSrc.startsWith('tahy-cull://') && typeof createImageBitmap === 'function') {
      void decodeUrlOffMainThread(fullSrc, ac.signal)
        .then((bmp) => {
          if (ac.signal.aborted || activeTargetKeyRef.current !== targetKey) {
            if (bmp) {
              try {
                bmp.close();
              } catch {
                // ignore
              }
            }
            return;
          }
          clearHd();
          if (bmp) commitMonotonic(targetKey, bmp, 3, true);
        })
        .catch(() => {
          clearHd();
          if (!ac.signal.aborted && activeTargetKeyRef.current === targetKey) {
            onLoadErrorRef.current?.();
          }
        });
      return () => {
        ac.abort();
        clearHd();
      };
    }

    const im = new Image();
    im.decoding = 'async';
    if (!fullSrc.startsWith('data:') && !fullSrc.startsWith('blob:')) {
      im.crossOrigin = 'anonymous';
    }
    const finish = () => {
      if (ac.signal.aborted || activeTargetKeyRef.current !== targetKey) return;
      clearHd();
      commitMonotonic(targetKey, im, 3, false);
    };
    im.onload = () => {
      if (ac.signal.aborted || activeTargetKeyRef.current !== targetKey) return;
      if (typeof im.decode === 'function') im.decode().then(finish, finish);
      else finish();
    };
    im.onerror = () => {
      clearHd();
      if (!ac.signal.aborted && activeTargetKeyRef.current === targetKey) {
        onLoadErrorRef.current?.();
      }
    };
    im.src = fullSrc;
    if (im.complete && im.naturalWidth > 0) {
      if (typeof im.decode === 'function') im.decode().then(finish, finish);
      else finish();
    }

    return () => {
      ac.abort();
      clearHd();
      if (im !== activeImgRef.current) {
        im.onload = null;
        im.onerror = null;
        im.src = '';
      }
    };
  }, [photoKey, fullSrc, commitMonotonic]);

  useEffect(() => {
    return () => {
      const a = animRef.current;
      if (a.rafId) {
        window.cancelAnimationFrame(a.rafId);
        a.rafId = 0;
      }
      if (ownsActiveBitmapRef.current && activeImgRef.current && isBitmap(activeImgRef.current)) {
        try {
          activeImgRef.current.close();
        } catch {
          // ignore
        }
        activeImgRef.current = null;
        ownsActiveBitmapRef.current = false;
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-label={alt}
      className="relative w-full h-full overflow-hidden bg-[#09090b] pointer-events-none"
      style={{ contain: 'strict', isolation: 'isolate' }}
    >
      <canvas
        ref={canvas2dRef}
        className="absolute inset-0 w-full h-full block"
        style={{ visibility: activePreset ? 'hidden' : 'visible' }}
      />
      {activePreset && (
        <canvas
          ref={canvasGlRef}
          className="absolute inset-0 w-full h-full block"
        />
      )}
    </div>
  );
});
