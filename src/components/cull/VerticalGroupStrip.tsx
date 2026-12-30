import { Check, ChevronRight, Layers } from 'lucide-react';
import type { AiPhotoBadge, SmartStackInfo } from '../../lib/cullAiEngine';
import type { CullItem } from '../../types/framebackup';

interface VerticalGroupStripProps {
  stack: SmartStackInfo;
  totalStacks: number;
  itemsByPath: Map<string, CullItem>;
  activePath: string;
  getThumb: (path: string) => string | undefined;
  aiBadgeByPath: Map<string, AiPhotoBadge>;
  tasteScoreByPath: Map<string, number>;
  onSelectPath: (path: string) => void;
  onJumpNextGroup: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

/**
 * Cột dọc "Các ảnh trong cùng 1 nhóm" (~106px) nằm giữa ảnh lớn (Loupe) và cột THÔNG TIN bên phải.
 * Hiển thị rõ Nhóm X/Y, N đã chọn ✓, nhãn ★ AI chọn (cam) & AI đề xuất (xanh dương), bấm nhảy tới 0ms.
 */
export function VerticalGroupStrip({
  stack,
  totalStacks,
  itemsByPath,
  activePath,
  getThumb,
  aiBadgeByPath,
  tasteScoreByPath,
  onSelectPath,
  onJumpNextGroup,
  collapsed,
  onToggleCollapse,
}: VerticalGroupStripProps) {
  const members = stack.members
    .map((p) => itemsByPath.get(p))
    .filter((it): it is CullItem => Boolean(it));
  const pickedCount = members.filter((m) => m.flag === 'pick' || (m.flag !== 'reject' && m.rating >= 1)).length;

  if (collapsed) {
    return (
      <div className="w-7 shrink-0 bg-[#101013] border-l border-white/[0.08] flex flex-col items-center py-2 gap-2">
        <button
          type="button"
          onClick={onToggleCollapse}
          title={`Mở dải Nhóm ${stack.groupNumber}/${totalStacks} (${stack.size} ảnh)`}
          className="p-1 rounded-md bg-[#18181c] hover:bg-[#F05A1A]/20 border border-white/[0.1] text-orange-300"
        >
          <Layers className="w-3.5 h-3.5" />
        </button>
        <span className="text-[9.5px] font-mono font-bold text-zinc-400 [writing-mode:vertical-rl]">
          Nhóm {stack.groupNumber}/{totalStacks} ({stack.size})
        </span>
      </div>
    );
  }

  return (
    <aside className="w-[108px] shrink-0 bg-[#101013] border-l border-white/[0.08] flex flex-col overflow-hidden">
      {/* Header: Nhóm X / Y + N đã chọn ✓ */}
      <div className="px-2 py-1.5 border-b border-white/[0.08] bg-[#121215] space-y-0.5 shrink-0">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10.5px] font-extrabold text-white truncate">
            Nhóm {stack.groupNumber}/{totalStacks}
          </span>
          <button
            type="button"
            onClick={onToggleCollapse}
            title="Thu gọn dải nhóm"
            className="p-0.5 rounded hover:bg-white/10 text-zinc-400 hover:text-white"
          >
            <ChevronRight className="w-3 h-3" />
          </button>
        </div>
        <div className="flex items-center justify-between text-[9.5px]">
          <span className="text-zinc-400">{stack.size} ảnh</span>
          <span className="font-bold text-emerald-400 inline-flex items-center gap-0.5">
            {pickedCount} <Check className="w-2.5 h-2.5" />
          </span>
        </div>
      </div>

      {/* Danh sách dọc các ảnh trong cùng 1 nhóm — giữ đúng 100% thứ tự chụp tự nhiên (1/N -> 2/N -> 3/N) */}
      <div className="flex-1 overflow-y-auto p-1.5 space-y-1.5">
        {members.map((it, mIdx) => {
          const thumb = getThumb(it.path);
          const isCur = it.path === activePath;
          const badge = aiBadgeByPath.get(it.path);
          const isAiPick = badge === 'pick';
          const isAiSuggest = badge === 'suggest';
          const isPicked = it.flag === 'pick' || (it.flag !== 'reject' && it.rating >= 1);
          const taste = tasteScoreByPath.get(it.path);

          const borderCls = isCur
            ? 'border-[#F05A1A] ring-2 ring-[#F05A1A]/50'
            : isPicked
              ? 'border-emerald-500'
              : it.flag === 'reject'
                ? 'border-red-500/60 opacity-55'
                : 'border-white/[0.1] hover:border-white/30';

          return (
            <button
              key={it.path}
              type="button"
              onClick={() => onSelectPath(it.path)}
              className={`w-full rounded-lg overflow-hidden bg-[#18181c] border-2 text-left transition-colors ${borderCls}`}
            >
              <div className="relative aspect-[3/2] bg-[#09090b] overflow-hidden">
                {thumb ? (
                  <img
                    src={thumb}
                    alt={it.name}
                    draggable={false}
                    className={`w-full h-full object-contain ${it.flag === 'reject' ? 'opacity-35 grayscale' : ''}`}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[9px] font-mono text-zinc-500">
                    {it.ext.toUpperCase()}
                  </div>
                )}

                {isAiPick && (
                  <span className="absolute top-0.5 left-0.5 px-1 py-0.5 rounded bg-[#F05A1A] text-white text-[8px] font-extrabold leading-none shadow">
                    ★ AI chọn
                  </span>
                )}
                {!isAiPick && isAiSuggest && (
                  <span className="absolute top-0.5 left-0.5 px-1 py-0.5 rounded bg-sky-500 text-white text-[8px] font-extrabold leading-none shadow">
                    AI đề xuất
                  </span>
                )}
                {isPicked && (
                  <span className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 text-black flex items-center justify-center shadow">
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                )}
                {taste !== undefined && (
                  <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/80 text-[8px] font-mono font-bold text-orange-200">
                    {taste}%
                  </span>
                )}
              </div>
              <div className="px-1 py-0.5 flex items-center justify-between text-[9px] text-zinc-400">
                <span className="truncate font-mono">{mIdx + 1}/{stack.size} · {it.name.replace(/\.[^.]+$/, '')}</span>
                {it.rating > 0 && <span className="text-[#F05A1A] font-bold shrink-0">{it.rating}★</span>}
              </div>
            </button>
          );
        })}
      </div>

      {/* Nút nhảy thẳng sang nhóm kế tiếp (phím N) */}
      <div className="p-1.5 border-t border-white/[0.08] shrink-0">
        <button
          type="button"
          onClick={onJumpNextGroup}
          title="Nhảy thẳng sang tấm ★ AI chọn của nhóm tiếp theo (phím N hoặc Shift + →)"
          className="w-full py-1 px-1.5 rounded-lg bg-[#18181c] hover:bg-[#F05A1A] border border-white/[0.1] text-[10px] font-bold text-zinc-200 hover:text-white transition"
        >
          Nhóm tiếp (N) →
        </button>
      </div>
    </aside>
  );
}
