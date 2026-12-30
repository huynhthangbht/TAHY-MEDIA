import { ChevronDown, ChevronRight, Loader2, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { QuickXmpDevelopParams } from '../../types/framebackup';

interface QuickDevelopPanelProps {
  anchorPath: string | null;
  anchorName: string;
  anchorThumbUrl?: string;
  onSaved: () => void;
  onNotify: (msg: string) => void;
}

const DEFAULT_PARAMS: QuickXmpDevelopParams = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  temperature: 5500,
  tint: 0,
  saturation: 0,
};

/**
 * TAHY MEDIA v2.4.0 — Panel thu gọn 🎛 Chỉnh nhanh Ảnh Mẫu (.xmp) bên trong 🎨 Đồng bộ màu AI.
 * Mặc định ĐÓNG để giữ giao diện gọn sạch; ghi chuẩn Adobe Camera Raw .xmp tương thích 100% Lightroom Classic.
 */
export function QuickDevelopPanel({ anchorPath, anchorName, anchorThumbUrl, onSaved, onNotify }: QuickDevelopPanelProps) {
  const [open, setOpen] = useState(false);
  const [params, setParams] = useState<QuickXmpDevelopParams>(DEFAULT_PARAMS);
  const [saving, setSaving] = useState(false);

  const previewFilterCss = useMemo(() => {
    const bright = Math.max(0.25, Math.min(2.8, Math.pow(2, params.exposure * 0.45) + params.shadows * 0.0012 - params.highlights * 0.0008));
    const cont = Math.max(0.4, Math.min(2.0, 1 + params.contrast * 0.0065));
    const sat = Math.max(0, Math.min(2.2, 1 + params.saturation * 0.009));
    const tempDelta = (params.temperature - 5500) / 4500; // -1..+1
    const sepia = tempDelta > 0 ? Math.min(0.42, tempDelta * 0.35) : 0;
    const hueDeg = Math.round(params.tint * 0.35 + (tempDelta < 0 ? tempDelta * 18 : 0));
    return `brightness(${bright.toFixed(2)}) contrast(${cont.toFixed(2)}) saturate(${sat.toFixed(2)}) sepia(${sepia.toFixed(2)}) hue-rotate(${hueDeg}deg)`;
  }, [params]);

  const handleSave = async () => {
    if (!anchorPath) {
      onNotify('Hãy chọn ít nhất 1 ★ Ảnh Mẫu trong nhóm trước khi lưu.');
      return;
    }
    setSaving(true);
    try {
      const res = await window.frameBackup?.colorSyncSaveQuickXmp?.({
        filePath: anchorPath,
        params,
      });
      if (res?.ok) {
        onNotify(`💾 Đã lưu .xmp chuẩn Lightroom cho Ảnh Mẫu: ${anchorName}`);
        onSaved();
      } else {
        onNotify(`❌ Lỗi lưu .xmp: ${res?.error || 'Không rõ'}`);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl bg-[#121215] border border-white/[0.1] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-bold text-zinc-200 hover:bg-white/[0.03] transition"
      >
        <span className="inline-flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#F05A1A]" />
          🎛 Chỉnh nhanh Ảnh Mẫu (.xmp)
          {anchorName && <span className="text-zinc-400 font-normal truncate max-w-[220px]">· {anchorName}</span>}
        </span>
        {open ? <ChevronDown className="w-3.5 h-3.5 text-zinc-400" /> : <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />}
      </button>

      {open && (
        <div className="p-3.5 border-t border-white/[0.08] grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-4 items-start">
          {/* Xem trước trực tiếp Ảnh Mẫu */}
          <div className="space-y-2">
            <div className="aspect-[3/2] rounded-lg overflow-hidden bg-[#09090b] border border-white/[0.1] flex items-center justify-center">
              {anchorThumbUrl ? (
                <img
                  src={anchorThumbUrl}
                  alt={anchorName}
                  style={{ filter: previewFilterCss }}
                  className="w-full h-full object-contain"
                  draggable={false}
                />
              ) : (
                <span className="text-[11px] text-zinc-500">Chưa có Ảnh Mẫu</span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={saving || !anchorPath}
                onClick={() => void handleSave()}
                className="flex-1 py-1.5 px-2.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Lưu .xmp Ảnh Mẫu
              </button>
              <button
                type="button"
                onClick={() => setParams(DEFAULT_PARAMS)}
                title="Đưa tất cả thanh kéo về mặc định"
                className="py-1.5 px-2.5 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-300 text-xs font-bold inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>
          </div>

          {/* 7 thanh kéo cơ bản chuẩn Adobe Camera Raw */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-[11.5px]">
            {(
              [
                ['exposure', 'Exposure', -3, 3, 0.05, (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} EV`],
                ['contrast', 'Contrast', -100, 100, 1, (v: number) => `${v >= 0 ? '+' : ''}${v}`],
                ['highlights', 'Highlights', -100, 100, 1, (v: number) => `${v >= 0 ? '+' : ''}${v}`],
                ['shadows', 'Shadows', -100, 100, 1, (v: number) => `${v >= 0 ? '+' : ''}${v}`],
                ['temperature', 'Nhiệt màu (K)', 2500, 10000, 50, (v: number) => `${v}K`],
                ['tint', 'Tint', -50, 50, 1, (v: number) => `${v >= 0 ? '+' : ''}${v}`],
                ['saturation', 'Saturation', -100, 100, 1, (v: number) => `${v >= 0 ? '+' : ''}${v}`],
              ] as const
            ).map(([key, label, min, max, step, fmt]) => (
              <label key={key} className="space-y-0.5 block">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-300 font-semibold">{label}</span>
                  <span className="font-mono text-orange-300 font-bold">{fmt(params[key])}</span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={params[key]}
                  onChange={(e) => setParams((prev) => ({ ...prev, [key]: Number(e.target.value) }))}
                  className="w-full accent-[#F05A1A] h-1.5"
                />
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
