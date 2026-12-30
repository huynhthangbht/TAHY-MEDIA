import { ArrowRight } from 'lucide-react';

const COPY_TONE = {
  blue: {
    rail: 'group-hover:bg-orange-500/60',
    button: 'bg-[#F05A1A]/15 hover:bg-[#F05A1A] border border-[#F05A1A]/60 text-orange-400 hover:text-white shadow-orange-950/50',
  },
  emerald: {
    rail: 'group-hover:bg-orange-500/50',
    button: 'bg-[#18181c] hover:bg-[#232329] border border-white/[0.1] text-white shadow-black/60',
  },
  purple: {
    rail: 'group-hover:bg-orange-500/60',
    button: 'bg-[#F05A1A] hover:bg-orange-500 text-white shadow-orange-950/60',
  },
} as const;

interface CopyArrowSplitterProps {
  tone: keyof typeof COPY_TONE;
  title: string;
  buttonTitle: string;
  label: string;
  detail?: string;
  sub?: string;
  disabled: boolean;
  onResizeStart: (e: React.MouseEvent) => void;
  onReset: () => void;
  onCopy: () => void;
}

/** Thanh kéo đổi độ rộng giữa 2 cột (đã thu hẹp để tăng không gian danh sách file). */
export function CopyArrowSplitter({ tone, title, buttonTitle, label, detail, sub, disabled, onResizeStart, onReset, onCopy }: CopyArrowSplitterProps) {
  const c = COPY_TONE[tone];
  const rail = <div className={`w-0.5 flex-1 max-h-24 min-h-3 rounded-full bg-white/[0.08] ${c.rail} transition`} />;
  return (
    <div
      onMouseDown={onResizeStart}
      onDoubleClick={onReset}
      title={title}
      className="w-8 cursor-col-resize flex flex-col items-center justify-center gap-1.5 shrink-0 group select-none py-1.5"
    >
      {rail}
      <button
        type="button"
        disabled={disabled}
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={onCopy}
        title={buttonTitle}
        data-copy-button={tone}
        className={`w-7 py-2 rounded-lg ${c.button} disabled:opacity-35 disabled:cursor-not-allowed flex flex-col items-center gap-1.5 shadow-lg cursor-pointer transition`}
      >
        <ArrowRight className="w-3.5 h-3.5 shrink-0" />
        <span className="[writing-mode:vertical-rl] rotate-180 text-[10.5px] font-bold whitespace-nowrap tracking-wide">{label}</span>
        {detail && (
          <span className="[writing-mode:vertical-rl] rotate-180 text-[9.5px] font-semibold whitespace-nowrap text-white/85">{detail}</span>
        )}
        {sub && <span className="[writing-mode:vertical-rl] rotate-180 text-[9px] whitespace-nowrap text-white/70 max-h-24 truncate">{sub}</span>}
      </button>
      {rail}
    </div>
  );
}

/** Thanh kéo lên/xuống đổi chiều cao khung tiến trình & Live Log. */
export function BottomPanelSplitter({ onResizeStart, onReset }: { onResizeStart: (e: React.MouseEvent) => void; onReset: () => void }) {
  return (
    <div
      onMouseDown={onResizeStart}
      onDoubleClick={onReset}
      title="Kéo lên/xuống để chỉnh độ cao khung tiến trình & Live Log • Double-click để mặc định"
      className="h-2 bg-[#09090b] border-t border-white/[0.08] cursor-row-resize flex items-center justify-center shrink-0 group select-none hover:bg-orange-500/15 transition"
    >
      <div className="w-16 h-1 rounded-full bg-white/[0.15] group-hover:bg-[#F05A1A] transition" />
    </div>
  );
}
