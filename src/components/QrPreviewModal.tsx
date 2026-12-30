import { useEffect, useState } from 'react';
import { Copy, Download, Image as ImageIcon, Loader2, RotateCcw, X } from 'lucide-react';
import tahyLogoImg from '../assets/tahy-logo.png';

export interface QrPreviewModalProps {
  open: boolean;
  onClose: () => void;
  url: string;
  /** Tên chương trình / tên album gốc (tự tách YYYYMMDD - ở đầu thành tên sạch + ngày DD/MM/YYYY). */
  title: string;
  slug?: string;
  pin?: string;
  /** Custom logo mặc định ban đầu (nếu album đã chọn customLogo). */
  initialLogo?: string;
  onNotify: (msg: string) => void;
}

function splitTitleAndDate(raw: string): { cleanTitle: string; dateText: string } {
  const s = (raw || '').trim();
  const m = s.match(/^(\d{4})(\d{2})(\d{2})\s*[-–—]?\s*(.+)$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y >= 2000 && y <= 2099 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return {
        cleanTitle: (m[4] || '').trim() || s,
        dateText: `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}/${y}`,
      };
    }
  }
  return { cleanTitle: s || 'TAHY MEDIA', dateText: '' };
}

function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không tải được ảnh.'));
    img.src = src;
  });
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Tự động chia nhiều dòng vừa khung maxWidth (không bao giờ cắt cụt '...'). */
function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const test = `${cur} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      cur = test;
    } else {
      lines.push(cur);
      cur = words[i];
    }
  }
  lines.push(cur);
  return lines;
}

/**
 * Vẽ ảnh QR độ phân giải cao (>= 1024px, nền trắng sạch, QR ECC H 30% sắc nét,
 * logo chính giữa kèm khung đệm trắng bo góc, 2 dòng chữ bên dưới:
 * Dòng 1: 100% tên chương trình tự thu nhỏ/xuống 2-3 dòng KHÔNG cắt '...'; Dòng 2: ngày DD/MM/YYYY).
 */
async function renderQrCanvasPng(
  qrSvgDataUrl: string,
  rawTitle: string,
  logoSrc: string,
  isCustomLogo: boolean
): Promise<string> {
  const qrImg = await loadImageEl(qrSvgDataUrl);
  let logoImg: HTMLImageElement | null = null;
  try {
    if (logoSrc) logoImg = await loadImageEl(logoSrc);
  } catch {
    logoImg = null;
  }

  const { cleanTitle, dateText } = splitTitleAndDate(rawTitle);
  const WIDTH = 1024;
  const QR_SIZE = 780;
  const TOP_PAD = 72;
  const TEXT_MAX_W = WIDTH - 112;

  // Đo trước số dòng tên chương trình để tính chiều cao Canvas vừa vặn (tối thiểu 1024px)
  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = WIDTH;
  measureCanvas.height = 300;
  const mctx = measureCanvas.getContext('2d')!;
  let fontSize = 42;
  let titleLines: string[] = [cleanTitle];
  while (fontSize >= 24) {
    mctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;
    const candidate = wrapLines(mctx, cleanTitle, TEXT_MAX_W);
    const widest = Math.max(...candidate.map((ln) => mctx.measureText(ln).width));
    if (candidate.length <= 3 && widest <= TEXT_MAX_W) {
      titleLines = candidate;
      break;
    }
    fontSize -= 2;
    titleLines = candidate;
  }

  const lineHeight = Math.round(fontSize * 1.28);
  const textBlockH = titleLines.length * lineHeight + (dateText ? 54 : 18);
  const HEIGHT = Math.max(1024, TOP_PAD + QR_SIZE + 38 + textBlockH + 56);

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Không khởi tạo được canvas.');

  // Nền trắng sạch
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Mã QR sắc nét (tắt smoothing để từng module sắc cạnh)
  const qrX = Math.round((WIDTH - QR_SIZE) / 2);
  const qrY = TOP_PAD;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qrImg, qrX, qrY, QR_SIZE, QR_SIZE);

  // Logo ở chính giữa mã QR — giữ tổng khung đệm trắng <= 18% phần ma trận QR (logo ~15%, viền trắng ~1.5% mỗi bên)
  // Lưu ý: ảnh qrSvg có quiet zone margin=4 mỗi bên, nên phần ma trận thực chiếm ~85% của QR_SIZE
  if (logoImg) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const matrixPx = QR_SIZE * 0.85;
    const maxBox = Math.round(matrixPx * 0.18); // đúng 18% chiều rộng ma trận QR
    const pad = Math.max(6, Math.round(matrixPx * 0.015)); // viền trắng mảnh ~1.5% mỗi bên
    const maxLogo = maxBox - pad * 2; // logo ~15%
    let drawW = maxLogo;
    let drawH = maxLogo;
    if (isCustomLogo && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0) {
      const ratio = logoImg.naturalWidth / logoImg.naturalHeight;
      if (ratio >= 1) {
        drawW = maxLogo;
        drawH = Math.max(24, Math.round(drawW / ratio));
      } else {
        drawH = maxLogo;
        drawW = Math.max(24, Math.round(drawH * ratio));
      }
    }
    const boxW = drawW + pad * 2;
    const boxH = drawH + pad * 2;
    const boxX = Math.round(qrX + (QR_SIZE - boxW) / 2);
    const boxY = Math.round(qrY + (QR_SIZE - boxH) / 2);

    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 16);
    ctx.fill();
    ctx.restore();

    const imgX = Math.round(boxX + pad);
    const imgY = Math.round(boxY + pad);
    ctx.save();
    if (!isCustomLogo) {
      drawRoundedRect(ctx, imgX, imgY, drawW, drawH, 12);
      ctx.clip();
    }
    ctx.drawImage(logoImg, imgX, imgY, drawW, drawH);
    ctx.restore();
  }

  // Dòng 1: Tên chương trình đầy đủ 100% (căn giữa, tự xuống 2-3 dòng)
  ctx.imageSmoothingEnabled = true;
  ctx.fillStyle = '#111827';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif`;

  let y = qrY + QR_SIZE + 44;
  for (const line of titleLines) {
    ctx.fillText(line, WIDTH / 2, y);
    y += lineHeight;
  }

  // Dòng 2: Ngày tháng (DD/MM/YYYY) nếu có
  if (dateText) {
    ctx.fillStyle = '#52525b';
    ctx.font = '600 28px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif';
    ctx.fillText(dateText, WIDTH / 2, y + 10);
  }

  return canvas.toDataURL('image/png');
}

async function readLogoFileToDataUrl(file: File): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không đọc được file logo.'));
    reader.readAsDataURL(file);
  });
}

function safeSlugName(raw: string): string {
  const s = (raw || 'album')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return s || 'album';
}

/**
 * Modal xem trước & tải ảnh QR Code dùng chung cho cả Tab GỬI KHÁCH lẫn Share Link Google Drive (tab DRIVE).
 * - Mã QR mức sửa lỗi H (30%), logo đặt chính giữa (đổi custom logo được), 2 dòng tên đầy đủ + ngày tháng.
 * - Lưu PNG độ phân giải cao 1024px+ và tự mở Finder (shell.showItemInFolder).
 */
export function QrPreviewModal({
  open,
  onClose,
  url,
  title,
  slug,
  pin,
  initialLogo,
  onNotify,
}: QrPreviewModalProps) {
  const [qrSvg, setQrSvg] = useState('');
  const [customLogo, setCustomLogo] = useState(initialLogo || '');
  const [previewPng, setPreviewPng] = useState('');
  const [busy, setBusy] = useState(false);
  const [zoomedOpen, setZoomedOpen] = useState(false);

  useEffect(() => {
    if (!zoomedOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setZoomedOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [zoomedOpen]);

  useEffect(() => {
    if (!open) {
      setZoomedOpen(false);
      return;
    }
    setCustomLogo(initialLogo || '');
  }, [open, initialLogo, url]);

  useEffect(() => {
    if (!open || !url.trim()) return;
    let cancelled = false;
    setBusy(true);
    void (async () => {
      try {
        const svg = (await window.frameBackup?.generateQrDataUrl?.(url.trim())) || '';
        if (!cancelled) setQrSvg(svg);
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, url]);

  useEffect(() => {
    if (!open || !qrSvg) {
      setPreviewPng('');
      return;
    }
    let cancelled = false;
    void renderQrCanvasPng(qrSvg, title, customLogo || tahyLogoImg, Boolean(customLogo))
      .then((png) => {
        if (!cancelled) setPreviewPng(png);
      })
      .catch(() => {
        if (!cancelled) setPreviewPng(qrSvg);
      });
    return () => {
      cancelled = true;
    };
  }, [open, qrSvg, title, customLogo]);

  if (!open) return null;

  const fileSlug = safeSlugName(slug || title);

  const handleSavePng = async () => {
    if (!previewPng || !previewPng.startsWith('data:image/png')) {
      onNotify('⚠️ Đang tạo ảnh QR, vui lòng thử lại sau giây lát.');
      return;
    }
    const fileName = `QR-${fileSlug}.png`;
    if (window.frameBackup?.saveQrPng) {
      const res = await window.frameBackup.saveQrPng(previewPng, fileName);
      if (res.ok) {
        onNotify(`⬇ Đã lưu ${fileName} và mở Finder!`);
      } else {
        onNotify(`⚠️ ${res.error || 'Không lưu được ảnh QR.'}`);
      }
      return;
    }
    const a = document.createElement('a');
    a.href = previewPng;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onNotify(`⬇ Đã tải ${fileName}!`);
  };

  const handleCopyLink = () => {
    const txt = pin ? `${url}\nMã PIN mở album: ${pin}` : url;
    void navigator.clipboard.writeText(txt);
    onNotify(pin ? '📋 Đã copy Link + PIN!' : '📋 Đã copy Link!');
  };

  return (
    <div
      className="fixed inset-0 z-[150] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-[94vw] max-w-[440px] rounded-2xl bg-[#121215] border border-white/12 p-5 text-center space-y-4 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[15px] font-extrabold text-white truncate">Mã QR chia sẻ</span>
          <button
            type="button"
            onClick={onClose}
            className="h-8 w-8 rounded-lg bg-[#18181c] hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Xem trước đúng 100% ảnh PNG sẽ xuất — bấm trực tiếp để phóng to toàn màn hình */}
        <div className="space-y-1.5">
          <div
            role="button"
            tabIndex={0}
            onClick={() => previewPng && setZoomedOpen(true)}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && previewPng) {
                e.preventDefault();
                setZoomedOpen(true);
              }
            }}
            title="Bấm vào mã QR để phóng to toàn màn hình"
            className={`w-full max-w-[320px] mx-auto rounded-2xl bg-white p-2 shadow-lg overflow-hidden flex items-center justify-center min-h-[300px] ${
              previewPng ? 'cursor-zoom-in hover:ring-2 hover:ring-[#F05A1A]/70 transition' : ''
            }`}
          >
            {busy || !previewPng ? (
              <Loader2 className="w-7 h-7 animate-spin text-[#F05A1A]" />
            ) : (
              <img src={previewPng} alt="QR Preview" className="w-full h-auto object-contain rounded-xl" />
            )}
          </div>
          {previewPng && (
            <div className="text-[11.5px] text-zinc-400">Bấm vào mã QR để phóng to</div>
          )}
        </div>

        {/* Đổi logo chính giữa mã QR */}
        <div className="flex items-center justify-center gap-2 flex-wrap">
          <label className="h-9 px-3.5 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/12 text-xs font-bold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer">
            <ImageIcon className="w-3.5 h-3.5 text-[#F05A1A]" />
            Chọn logo QR khác
            <input
              type="file"
              accept=".png,.webp,.jpg,.jpeg,.svg,image/png,image/webp,image/jpeg,image/svg+xml"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                try {
                  const dataUrl = await readLogoFileToDataUrl(f);
                  setCustomLogo(dataUrl);
                } catch {
                  onNotify('⚠️ Không đọc được file logo.');
                }
              }}
            />
          </label>
          {customLogo && (
            <button
              type="button"
              onClick={() => setCustomLogo('')}
              className="h-9 px-3 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/12 text-xs font-semibold text-zinc-300 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Mặc định TAHY
            </button>
          )}
        </div>

        {pin && (
          <div className="text-xs text-zinc-300">
            Mã PIN mở album: <strong className="font-mono text-orange-400 text-sm">{pin}</strong>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={!previewPng}
            onClick={() => void handleSavePng()}
            className="h-11 rounded-xl bg-[#18181c] hover:bg-white/10 disabled:opacity-40 border border-orange-500/50 text-orange-200 text-sm font-extrabold inline-flex items-center justify-center gap-1.5"
          >
            <Download className="w-4 h-4 text-[#F05A1A]" /> Tải ảnh QR (PNG)
          </button>
          <button
            type="button"
            onClick={handleCopyLink}
            className="h-11 rounded-xl bg-[#F05A1A] hover:bg-orange-500 text-white text-sm font-extrabold inline-flex items-center justify-center gap-1.5"
          >
            <Copy className="w-4 h-4" /> Copy Link
          </button>
        </div>
      </div>

      {/* Fullscreen Zoom QR Overlay (~82% chiều cao màn hình để quét trực tiếp từ màn hình Mac) */}
      {zoomedOpen && previewPng && (
        <div
          className="fixed inset-0 z-[170] bg-black/92 backdrop-blur-md flex flex-col items-center justify-center p-6 cursor-zoom-out"
          onClick={() => setZoomedOpen(false)}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setZoomedOpen(false);
            }}
            className="fixed top-5 right-5 h-10 w-10 rounded-xl bg-[#18181c] hover:bg-white/15 border border-white/15 text-white flex items-center justify-center"
            title="Thu nhỏ (Esc)"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={previewPng}
            alt="QR Fullscreen"
            className="max-h-[82vh] max-w-[90vw] w-auto h-auto rounded-3xl bg-white p-3 shadow-2xl object-contain"
          />
          <div className="mt-4 text-xs text-zinc-400">Bấm bất kỳ đâu hoặc nhấn Esc để thu nhỏ</div>
        </div>
      )}
    </div>
  );
}
