import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { AiPhotoBadge, SmartStacksResult } from '../../lib/cullAiEngine';
import type { PhotoDefectEvaluation } from '../../lib/instantAiRefilter';
import type { AiSharpnessSensitivity, CullAiEntry, CullFlag, CullItem, CullLabelColor } from '../../types/framebackup';
import { isSharpnessBlurry } from '../../lib/cullAiEngine';

const LABEL_BG: Record<CullLabelColor, string> = {
  Red: 'bg-red-500',
  Yellow: 'bg-amber-400',
  Green: 'bg-emerald-500',
  Blue: 'bg-sky-500',
  Purple: 'bg-purple-500',
};

const OVERSCAN = 12;

interface FilmstripTileProps {
  idx: number;
  leftPx: number;
  tileW: number;
  tileH: number;
  path: string;
  name: string;
  ext: string;
  thumbUrl: string;
  isActive: boolean;
  isRightCompare: boolean;
  flag: CullFlag;
  rating: number;
  labelBg: string;
  aiBadge: AiPhotoBadge | '';
  isBlink: boolean;
  isWarn: boolean;
  groupLabel: string;
  stackId: string;
  samePrev: boolean;
  sameNext: boolean;
  canDrag: boolean;
  onSelectIdx: (idx: number) => void;
  onToggleStack: (stackId: string) => void;
  onDragStartPath: (e: React.DragEvent, path: string) => void;
  onContextMenuIdx: (e: React.MouseEvent, idx: number) => void;
}

/**
 * Ô thumbnail đơn lẻ bọc React.memo với 100% props nguyên thủy:
 * Khi đổi ảnh A -> B chỉ đúng 2 ô re-render (0% re-render 2.000 ô còn lại!).
 * Không dùng transition-all / box-shadow nặng; dùng GPU transform + outline + contain: layout style paint.
 */
const FilmstripTile = memo(function FilmstripTile({
  idx,
  leftPx,
  tileW,
  tileH,
  path,
  name,
  ext,
  thumbUrl,
  isActive,
  isRightCompare,
  flag,
  rating,
  labelBg,
  aiBadge,
  isBlink,
  isWarn,
  groupLabel,
  stackId,
  samePrev,
  sameNext,
  canDrag,
  onSelectIdx,
  onToggleStack,
  onDragStartPath,
  onContextMenuIdx,
}: FilmstripTileProps) {
  const outlineStyle: React.CSSProperties = isActive
    ? { outline: '2px solid #F05A1A', outlineOffset: '-2px' }
    : isRightCompare
      ? { outline: '2px solid #38bdf8', outlineOffset: '-2px' }
      : flag === 'pick'
        ? { outline: '2px solid rgba(16,185,129,0.85)', outlineOffset: '-2px' }
        : flag === 'reject'
          ? { outline: '2px solid rgba(239,68,68,0.75)', outlineOffset: '-2px' }
          : rating > 0
            ? { outline: '1.5px solid rgba(249,115,22,0.65)', outlineOffset: '-1.5px' }
            : { outline: '1px solid rgba(255,255,255,0.09)', outlineOffset: '-1px' };

  const inGroup = Boolean(stackId);
  const groupCls = inGroup
    ? `bg-orange-500/[0.08] border-y border-orange-500/35 ${!samePrev ? 'border-l rounded-l-lg' : ''} ${
        !sameNext ? 'border-r rounded-r-lg' : ''
      }`
    : '';

  return (
    <div
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: `${tileW + 4}px`,
        height: `${tileH}px`,
        transform: `translate3d(${leftPx}px, 0, 0)`,
        contain: 'layout style paint',
        padding: '2px',
      }}
      className={groupCls}
    >
      <button
        type="button"
        draggable={canDrag}
        onDragStart={(e) => onDragStartPath(e, path)}
        onContextMenu={(e) => onContextMenuIdx(e, idx)}
        onClick={() => onSelectIdx(idx)}
        style={{
          ...outlineStyle,
          opacity: isActive || isRightCompare ? 1 : flag === 'reject' ? 0.55 : 0.86,
        }}
        className="relative w-full h-full rounded-md overflow-hidden bg-[#09090b] block cursor-pointer"
      >
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={name}
            decoding="async"
            draggable={false}
            className={`w-full h-full object-contain bg-[#09090b] block ${flag === 'reject' ? 'opacity-30 grayscale' : ''}`}
          />
        ) : (
          <div className="w-full h-full bg-[#18181c] flex items-center justify-center text-[9px] text-zinc-500 font-mono">
            {ext.toUpperCase()}
          </div>
        )}

        {flag === 'pick' && (
          <span className="absolute top-0.5 left-0.5 px-1 rounded bg-emerald-600 text-[8px] font-bold text-white">P</span>
        )}
        {flag === 'reject' && (
          <span className="absolute top-0.5 left-0.5 px-1 rounded bg-red-600 text-[8px] font-bold text-white">✕</span>
        )}

        <div className="absolute top-0.5 right-0.5 flex items-center gap-0.5 pointer-events-none">
          {aiBadge === 'pick' && (
            <span className="px-1 rounded bg-[#F05A1A] text-white text-[7.5px] font-extrabold">★</span>
          )}
          {aiBadge === 'suggest' && (
            <span className="px-1 rounded bg-sky-500 text-white text-[7.5px] font-extrabold">◆</span>
          )}
          {isBlink && <span className="px-0.5 rounded bg-amber-500/95 text-black text-[8px]">😑</span>}
          {isWarn && <span className="px-0.5 rounded bg-red-500/90 text-white text-[8px] font-extrabold">⚠</span>}
        </div>

        {rating > 0 && (
          <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/80 text-[#F05A1A] text-[8px] font-bold pointer-events-none">
            {rating}★
          </span>
        )}
        {groupLabel && stackId && (
          <span
            onClick={(ev) => {
              ev.stopPropagation();
              onToggleStack(stackId);
            }}
            title="Bấm để mở cụm ảnh giống nhau này"
            className="absolute bottom-0.5 right-3.5 px-1 rounded bg-black/80 text-orange-300 text-[7.5px] font-mono font-bold border border-orange-500/35"
          >
            {groupLabel}
          </span>
        )}
        {labelBg && <span className={`absolute bottom-0.5 right-0.5 w-2 h-2 rounded-full ${labelBg} pointer-events-none`} />}
      </button>
    </div>
  );
});

interface VirtualizedFilmstripProps {
  items: CullItem[];
  activeIndex: number;
  compareIndex: number;
  heightPx: number;
  cacheVersion: number;
  getThumb: (path: string) => string | undefined;
  aiMap: Record<string, CullAiEntry>;
  sharpnessSensitivity: AiSharpnessSensitivity;
  smartStacks: SmartStacksResult;
  defectsByPath?: Map<string, PhotoDefectEvaluation>;
  canDrag: boolean;
  onSelectIndex: (idx: number) => void;
  onToggleStack: (stackId: string) => void;
  onDragStartPath: (e: React.DragEvent, path: string) => void;
  onContextMenuItem: (e: React.MouseEvent, item: CullItem) => void;
  onEnsureThumbs: (itemsToLoad: CullItem[]) => void;
}

/**
 * Thanh Filmstrip ảo hóa ngang (Horizontal Virtualization) siêu mượt 60-120fps:
 * - Chỉ mount đúng các ô trong viewport + ±12 ô đệm (~30-40 DOM node cố định cho cả 5.000 ảnh RAW).
 * - Cuộn 120fps bằng 1 vòng rAF duy nhất (tự phân biệt bấm lẻ êm ~100ms vs bấm/giữ phím bám tức thì).
 * - Hỗ trợ cuộn Trackpad/Wheel (cả deltaX lẫn deltaY) và Click-and-Drag Scrubbing.
 */
export function VirtualizedFilmstrip({
  items,
  activeIndex,
  compareIndex,
  heightPx,
  cacheVersion,
  getThumb,
  aiMap,
  sharpnessSensitivity,
  smartStacks,
  defectsByPath,
  canDrag,
  onSelectIndex,
  onToggleStack,
  onDragStartPath,
  onContextMenuItem,
  onEnsureThumbs,
}: VirtualizedFilmstripProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [viewportW, setViewportW] = useState(960);
  const [scrollLeft, setScrollLeft] = useState(0);

  // Kích thước cố định theo chiều cao Filmstrip
  const tileH = Math.max(48, heightPx - 16);
  const tileW = Math.round(tileH * (4 / 3));
  const slotW = tileW + 6;
  const totalW = Math.max(viewportW, items.length * slotW + 16);

  // Theo dõi chiều rộng container
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const updateW = () => setViewportW(el.clientWidth || 960);
    updateW();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateW);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Bộ điều khiển cuộn rAF 120fps duy nhất (KHÔNG dùng scrollIntoView smooth gây giật!)
  const animRef = useRef<number>(0);
  const lastNavTimeRef = useRef<number>(0);
  const dragScrubRef = useRef<{ active: boolean; startX: number; origScrollLeft: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || items.length === 0) return;
    if (dragScrubRef.current?.active) return;

    const now = performance.now();
    const gapMs = now - lastNavTimeRef.current;
    lastNavTimeRef.current = now;

    const itemCenter = activeIndex * slotW + slotW / 2 + 8;
    const maxScroll = Math.max(0, totalW - (el.clientWidth || viewportW));
    const targetLeft = Math.max(0, Math.min(maxScroll, itemCenter - (el.clientWidth || viewportW) / 2));

    if (animRef.current) {
      cancelAnimationFrame(animRef.current);
      animRef.current = 0;
    }

    // Bấm nhanh liên tục / giữ phím (<= 160ms): bám sát tức thì theo frame rAF, không trễ đàn hồi
    if (gapMs <= 160 || Math.abs(el.scrollLeft - targetLeft) < 4) {
      el.scrollLeft = targetLeft;
      setScrollLeft(targetLeft);
      return;
    }

    // Bấm lẻ (> 160ms): trượt ease-out cực êm (~100ms), hủy ngay khi có thao tác mới
    const startLeft = el.scrollLeft;
    const diff = targetLeft - startLeft;
    const startTime = performance.now();
    const duration = 100;

    const step = (ts: number) => {
      const t = Math.min(1, (ts - startTime) / duration);
      const eased = 1 - (1 - t) * (1 - t) * (1 - t); // cubic ease-out
      const next = startLeft + diff * eased;
      el.scrollLeft = next;
      setScrollLeft(next);
      if (t < 1) {
        animRef.current = requestAnimationFrame(step);
      } else {
        animRef.current = 0;
      }
    };
    animRef.current = requestAnimationFrame(step);

    return () => {
      if (animRef.current) {
        cancelAnimationFrame(animRef.current);
        animRef.current = 0;
      }
    };
  }, [activeIndex, slotW, totalW, viewportW, items.length]);

  // Tính dải ô hiển thị + ±12 ô overscan
  const startIdx = Math.max(0, Math.floor(scrollLeft / slotW) - OVERSCAN);
  const endIdx = Math.min(items.length - 1, Math.ceil((scrollLeft + viewportW) / slotW) + OVERSCAN);

  // Tự động nạp thumbnail cho các ô vừa cuộn tới
  useEffect(() => {
    if (items.length === 0 || endIdx < startIdx) return;
    const slice = items.slice(startIdx, endIdx + 1);
    onEnsureThumbs(slice);
  }, [startIdx, endIdx, items, onEnsureThumbs]);

  const handleScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setScrollLeft(el.scrollLeft);
  }, []);

  // Cuộn ngang mượt bằng cả Trackpad (deltaX) lẫn con lăn chuột (deltaY)
  const handleWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollerRef.current;
    if (!el) return;
    const delta = Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(delta) < 0.5) return;
    if (animRef.current) {
      cancelAnimationFrame(animRef.current);
      animRef.current = 0;
    }
    el.scrollLeft += delta;
    setScrollLeft(el.scrollLeft);
  }, []);

  // Click-and-Drag trượt mượt thanh Filmstrip (không cản drag file khi kéo ảnh ra ngoài)
  const handleMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Chỉ kích hoạt drag-scroll khi bấm vào nền trống hoặc giữ Alt/Space
    if ((e.target as HTMLElement).closest('button') && !e.altKey) return;
    const el = scrollerRef.current;
    if (!el) return;
    if (animRef.current) {
      cancelAnimationFrame(animRef.current);
      animRef.current = 0;
    }
    dragScrubRef.current = { active: true, startX: e.clientX, origScrollLeft: el.scrollLeft, moved: false };
    const onMove = (ev: MouseEvent) => {
      const d = dragScrubRef.current;
      if (!d || !d.active) return;
      const dx = ev.clientX - d.startX;
      if (Math.abs(dx) > 3) d.moved = true;
      el.scrollLeft = d.origScrollLeft - dx;
      setScrollLeft(el.scrollLeft);
    };
    const onUp = () => {
      dragScrubRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  const handleContextMenuIdx = useCallback(
    (e: React.MouseEvent, i: number) => {
      const it = items[i];
      if (it) onContextMenuItem(e, it);
    },
    [items, onContextMenuItem]
  );

  // Keep cacheVersion referenced so tiles refresh when thumbs finish loading
  void cacheVersion;

  const visibleNodes: React.ReactNode[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const it = items[i];
    if (!it) continue;
    const ai = aiMap[it.path];
    const effDefect = defectsByPath?.get(it.path);
    const isBlurry = effDefect ? effDefect.isBlurry : Boolean(ai && isSharpnessBlurry(ai.sharpnessScore, sharpnessSensitivity));
    const isBlink = effDefect ? effDefect.isClosedEyes : Boolean(ai?.hasClosedEyes);
    const isBadExp = effDefect ? effDefect.isBadExposure : Boolean(ai && ai.exposureIssue !== 'none');
    const curStk = smartStacks.stackByPath.get(it.path);
    const prevStk = i > 0 ? smartStacks.stackByPath.get(items[i - 1].path) : undefined;
    const nextStk = i < items.length - 1 ? smartStacks.stackByPath.get(items[i + 1].path) : undefined;
    const samePrev = Boolean(curStk && prevStk && curStk.stackId === prevStk.stackId);
    const sameNext = Boolean(curStk && nextStk && curStk.stackId === nextStk.stackId);

    visibleNodes.push(
      <FilmstripTile
        key={it.path}
        idx={i}
        leftPx={8 + i * slotW}
        tileW={tileW}
        tileH={tileH}
        path={it.path}
        name={it.name}
        ext={it.ext}
        thumbUrl={getThumb(it.path) || ''}
        isActive={i === activeIndex}
        isRightCompare={i === compareIndex}
        flag={it.flag}
        rating={it.rating}
        labelBg={it.label ? LABEL_BG[it.label] || '' : ''}
        aiBadge={smartStacks.aiBadgeByPath.get(it.path) || ''}
        isBlink={isBlink}
        isWarn={isBlurry || isBadExp}
        groupLabel={curStk ? `${curStk.orderIndex}/${curStk.size}` : ''}
        stackId={curStk?.stackId || ''}
        samePrev={samePrev}
        sameNext={sameNext}
        canDrag={canDrag}
        onSelectIdx={onSelectIndex}
        onToggleStack={onToggleStack}
        onDragStartPath={onDragStartPath}
        onContextMenuIdx={handleContextMenuIdx}
      />
    );
  }

  return (
    <div
      ref={scrollerRef}
      onScroll={handleScroll}
      onWheel={handleWheel}
      onMouseDown={handleMouseDown}
      style={{ height: `${heightPx}px` }}
      className="cull-filmstrip-scroll relative overflow-x-auto overflow-y-hidden pt-1 pb-2 select-none"
    >
      <div style={{ position: 'relative', width: `${totalW}px`, height: `${tileH}px` }}>{visibleNodes}</div>
    </div>
  );
}
