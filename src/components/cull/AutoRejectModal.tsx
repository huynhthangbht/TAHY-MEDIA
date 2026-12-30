import { useState } from 'react';
import { ShieldAlert, X, Zap } from 'lucide-react';

export interface AutoRejectOptions {
  rejectBlurry: boolean;
  rejectClosedEyesSmallGroup: boolean;
  rejectExposure: boolean;
}

interface AutoRejectModalProps {
  open: boolean;
  onClose: () => void;
  countForOptions: (opts: AutoRejectOptions) => number;
  onApply: (opts: AutoRejectOptions) => void;
}

/** Hộp thoại chọn nhanh các loại lỗi AI để tự gắn nhãn Loại (✕) an toàn (không xóa file gốc, có Hoàn tác). */
export function AutoRejectModal({ open, onClose, countForOptions, onApply }: AutoRejectModalProps) {
  const [opts, setOpts] = useState<AutoRejectOptions>({
    rejectBlurry: true,
    rejectClosedEyesSmallGroup: true,
    rejectExposure: true,
  });

  if (!open) return null;
  const affectedCount = countForOptions(opts);

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#121215] border border-white/[0.12] shadow-2xl overflow-hidden text-zinc-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm">
            <Zap className="w-4 h-4 text-[#F05A1A]" />
            Auto Loại (✕) ảnh lỗi AI
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-sm">
          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            <span>
              An toàn tuyệt đối: chỉ gắn nhãn <b>Loại (✕)</b> & ghi <code>.xmp</code>, không xóa file RAW gốc trên ổ cứng. Có nút <b>Hoàn tác</b> ngay lập tức.
            </span>
          </div>

          <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#18181c] border border-white/[0.08] cursor-pointer hover:border-white/20">
            <div className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={opts.rejectBlurry}
                onChange={(e) => setOpts((o) => ({ ...o, rejectBlurry: e.target.checked }))}
                className="accent-[#F05A1A] w-4 h-4"
              />
              <div>
                <div className="font-semibold text-[13px] text-white">⚠ Out nét / Rung mờ</div>
                <div className="text-[11px] text-zinc-400">Theo mức độ nhạy đang chọn ở cột trái</div>
              </div>
            </div>
          </label>

          <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#18181c] border border-white/[0.08] cursor-pointer hover:border-white/20">
            <div className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={opts.rejectClosedEyesSmallGroup}
                onChange={(e) => setOpts((o) => ({ ...o, rejectClosedEyesSmallGroup: e.target.checked }))}
                className="accent-[#F05A1A] w-4 h-4"
              />
              <div>
                <div className="font-semibold text-[13px] text-white">😑 Nhắm mắt (ảnh 1–2 người)</div>
                <div className="text-[11px] text-zinc-400">Giữ lại ảnh nhóm 3+ để bạn tự kiểm tra tránh mất khoảnh khắc</div>
              </div>
            </div>
          </label>

          <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#18181c] border border-white/[0.08] cursor-pointer hover:border-white/20">
            <div className="flex items-center gap-2.5">
              <input
                type="checkbox"
                checked={opts.rejectExposure}
                onChange={(e) => setOpts((o) => ({ ...o, rejectExposure: e.target.checked }))}
                className="accent-[#F05A1A] w-4 h-4"
              />
              <div>
                <div className="font-semibold text-[13px] text-white">☀ Sai sáng nặng (Quá tối / Cháy sáng)</div>
                <div className="text-[11px] text-zinc-400">Chưa hồi flash (&lt; 22) hoặc cháy trắng &gt; 35% khung hình</div>
              </div>
            </div>
          </label>
        </div>

        <div className="px-4 py-3 border-t border-white/[0.08] bg-[#101013] flex items-center justify-between gap-2">
          <span className="text-xs text-zinc-300">
            Sẽ gắn Loại cho <b className="text-[#F05A1A]">{affectedCount}</b> ảnh
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-300"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={affectedCount === 0}
              onClick={() => {
                onApply(opts);
                onClose();
              }}
              className="px-3.5 py-1.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-xs font-bold text-white"
            >
              Áp dụng ({affectedCount})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
