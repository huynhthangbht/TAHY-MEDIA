import { useMemo, useState } from 'react';
import { Clock, RotateCcw, X } from 'lucide-react';
import type { PhotographerStatRow } from './CullInspectorPanel';

export type TimecodeScope = 'all' | 'filtered' | 'ctv';

interface TimecodeSyncModalProps {
  open: boolean;
  onClose: () => void;
  anchorPhotoName: string;
  anchorTakenAtMs: number;
  photographerStats: PhotographerStatRow[];
  totalCount: number;
  filteredCount: number;
  busy?: boolean;
  onApplyShift: (opts: { scope: TimecodeScope; ctvKey: string; deltaMs: number; resetToOriginal?: boolean }) => void;
}

function fmtDateTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '--';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function fmtHHMMSS(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function fmtDelta(deltaMs: number): string {
  const sign = deltaMs < 0 ? '-' : '+';
  const absSec = Math.round(Math.abs(deltaMs) / 1000);
  const h = Math.floor(absSec / 3600);
  const m = Math.floor((absSec % 3600) / 60);
  const s = absSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${sign}${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** Modal gọn ⏱ Đồng bộ giờ chụp (Timecode) — chỉ ghi an toàn vào sidecar .xmp, không sửa file RAW gốc. */
export function TimecodeSyncModal({
  open,
  onClose,
  anchorPhotoName,
  anchorTakenAtMs,
  photographerStats,
  totalCount,
  filteredCount,
  busy = false,
  onApplyShift,
}: TimecodeSyncModalProps) {
  const [scope, setScope] = useState<TimecodeScope>(photographerStats.length > 1 ? 'ctv' : 'all');
  const [ctvKey, setCtvKey] = useState<string>(photographerStats[0]?.key || 'unassigned');
  const [mode, setMode] = useState<'offset' | 'anchor'>('offset');
  const [sign, setSign] = useState<1 | -1>(1);
  const [hours, setHours] = useState('0');
  const [minutes, setMinutes] = useState('0');
  const [seconds, setSeconds] = useState('0');
  const [targetTimeStr, setTargetTimeStr] = useState(() => fmtHHMMSS(anchorTakenAtMs || Date.now()));

  const deltaMs = useMemo(() => {
    if (mode === 'offset') {
      const h = Math.max(0, Number(hours) || 0);
      const m = Math.max(0, Number(minutes) || 0);
      const s = Math.max(0, Number(seconds) || 0);
      return sign * ((h * 3600 + m * 60 + s) * 1000);
    }
    const parts = targetTimeStr.trim().split(':').map((x) => Number(x));
    if (parts.length < 2 || parts.some((x) => !Number.isFinite(x))) return 0;
    const base = new Date(anchorTakenAtMs || Date.now());
    const target = new Date(base.getTime());
    target.setHours(parts[0] || 0, parts[1] || 0, parts[2] || 0, 0);
    return target.getTime() - base.getTime();
  }, [mode, sign, hours, minutes, seconds, targetTimeStr, anchorTakenAtMs]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[130] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-2xl bg-[#121215] border border-white/[0.14] shadow-2xl overflow-hidden text-zinc-100"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <Clock className="w-4 h-4 text-[#F05A1A]" />
            Đồng bộ giờ chụp (Timecode)
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-xs">
          {/* Phạm vi áp dụng */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Phạm vi áp dụng</div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => setScope('ctv')}
                className={`py-1.5 px-2 rounded-lg border font-bold transition ${
                  scope === 'ctv' ? 'bg-[#F05A1A] border-orange-400 text-white' : 'bg-[#18181c] border-white/[0.08] text-zinc-300'
                }`}
              >
                Theo CTV / Máy
              </button>
              <button
                type="button"
                onClick={() => setScope('filtered')}
                className={`py-1.5 px-2 rounded-lg border font-bold transition ${
                  scope === 'filtered' ? 'bg-[#F05A1A] border-orange-400 text-white' : 'bg-[#18181c] border-white/[0.08] text-zinc-300'
                }`}
              >
                Đang lọc ({filteredCount})
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`py-1.5 px-2 rounded-lg border font-bold transition ${
                  scope === 'all' ? 'bg-[#F05A1A] border-orange-400 text-white' : 'bg-[#18181c] border-white/[0.08] text-zinc-300'
                }`}
              >
                Cả thư mục ({totalCount})
              </button>
            </div>

            {scope === 'ctv' && (
              <select
                value={ctvKey}
                onChange={(e) => setCtvKey(e.target.value)}
                className="w-full h-8 px-2.5 rounded-lg bg-[#18181c] border border-white/[0.12] text-xs font-semibold text-white outline-none focus:border-[#F05A1A]"
              >
                {photographerStats.map((row) => (
                  <option key={row.key} value={row.key} className="bg-[#121215]">
                    {row.name} ({row.total} ảnh)
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* 2 cách chỉnh giờ */}
          <div className="grid grid-cols-2 gap-1 bg-[#09090b] p-0.5 rounded-lg border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setMode('offset')}
              className={`py-1.5 rounded-md font-bold transition ${mode === 'offset' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'}`}
            >
              1. Nhập độ lệch (+/-)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('anchor');
                setTargetTimeStr(fmtHHMMSS(anchorTakenAtMs || Date.now()));
              }}
              className={`py-1.5 rounded-md font-bold transition ${mode === 'anchor' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'}`}
            >
              2. Theo ảnh mốc
            </button>
          </div>

          {mode === 'offset' ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSign((s) => (s === 1 ? -1 : 1))}
                className={`w-10 h-9 rounded-lg border font-extrabold text-base ${
                  sign === 1
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : 'bg-red-500/20 border-red-400/50 text-red-200'
                }`}
                title="Bấm để đổi cộng (+) / trừ (-)"
              >
                {sign === 1 ? '+' : '−'}
              </button>
              <label className="flex-1 flex flex-col gap-0.5">
                <span className="text-[10px] text-zinc-400">Giờ</span>
                <input
                  type="number"
                  min={0}
                  max={240}
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                  className="h-9 px-2 rounded-lg bg-[#18181c] border border-white/[0.12] font-mono font-bold text-white outline-none focus:border-[#F05A1A]"
                />
              </label>
              <label className="flex-1 flex flex-col gap-0.5">
                <span className="text-[10px] text-zinc-400">Phút</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={minutes}
                  onChange={(e) => setMinutes(e.target.value)}
                  className="h-9 px-2 rounded-lg bg-[#18181c] border border-white/[0.12] font-mono font-bold text-white outline-none focus:border-[#F05A1A]"
                />
              </label>
              <label className="flex-1 flex flex-col gap-0.5">
                <span className="text-[10px] text-zinc-400">Giây</span>
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={seconds}
                  onChange={(e) => setSeconds(e.target.value)}
                  className="h-9 px-2 rounded-lg bg-[#18181c] border border-white/[0.12] font-mono font-bold text-white outline-none focus:border-[#F05A1A]"
                />
              </label>
            </div>
          ) : (
            <div className="space-y-2 p-2.5 rounded-xl bg-[#18181c] border border-white/[0.08]">
              <div className="text-[11px] text-zinc-400 truncate">
                Ảnh mốc: <span className="text-white font-bold">{anchorPhotoName || '--'}</span>
              </div>
              <div className="flex items-center justify-between text-[11.5px]">
                <span className="text-zinc-400">Giờ hiện tại:</span>
                <span className="font-mono font-bold text-zinc-200">{fmtDateTime(anchorTakenAtMs)}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] text-zinc-300 font-semibold">Giờ thực tế (HH:MM:SS):</span>
                <input
                  type="text"
                  value={targetTimeStr}
                  onChange={(e) => setTargetTimeStr(e.target.value)}
                  placeholder="18:54:10"
                  className="w-32 h-8 px-2.5 rounded-lg bg-[#09090b] border border-white/[0.15] font-mono font-bold text-white text-center outline-none focus:border-[#F05A1A]"
                />
              </div>
            </div>
          )}

          {/* Xem trước kết quả */}
          <div className="p-2.5 rounded-xl bg-[#09090b] border border-orange-500/30 space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-400">Độ lệch tính được:</span>
              <span className="font-mono font-extrabold text-[#F05A1A]">{fmtDelta(deltaMs)}</span>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-400">Giờ mới (ảnh mốc):</span>
              <span className="font-mono font-bold text-emerald-300">{fmtDateTime((anchorTakenAtMs || Date.now()) + deltaMs)}</span>
            </div>
            <div className="text-[10px] text-zinc-500 pt-0.5">
              An toàn: chỉ ghi vào file sidecar <code className="text-zinc-300">.xmp</code> chuẩn Lightroom — tuyệt đối không sửa file RAW/JPG gốc.
            </div>
          </div>

          {/* Hành động */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => onApplyShift({ scope, ctvKey, deltaMs: 0, resetToOriginal: true })}
              className="px-2.5 py-2 rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.1] text-zinc-300 font-semibold inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Hoàn tác giờ gốc
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.1] text-zinc-300 font-semibold"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busy || deltaMs === 0}
                onClick={() => onApplyShift({ scope, ctvKey, deltaMs })}
                className="px-4 py-2 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white font-bold shadow"
              >
                {busy ? 'Đang lưu…' : 'Áp dụng'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
