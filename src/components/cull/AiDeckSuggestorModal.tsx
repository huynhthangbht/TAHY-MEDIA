import { useMemo, useState } from 'react';
import { BookOpen, Check, Columns2, RotateCcw, Sparkles, X } from 'lucide-react';
import type { CullAiEntry, CullItem } from '../../../electron/shared/types';
import type { SmartStackInfo } from '../../lib/cullAiEngine';

type DeckPreset = 'tight' | 'medium' | 'wide' | 'custom';

interface ChapterBucket {
  index: number;
  label: string;
  timeRange: string;
  items: CullItem[];
}

interface ProposedPhoto {
  item: CullItem;
  chapterIndex: number;
  reason: string;
  groupSize: number;
  score: number;
}

function fmtHHMM(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function itemTimestamp(item: CullItem): number {
  return item.takenAtMs || item.mtimeMs || 0;
}

function buildChapters(items: CullItem[]): ChapterBucket[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => itemTimestamp(a) - itemTimestamp(b));
  const GAP_MS = 18 * 60 * 1000; // 18 phút nghỉ -> chuyển chương mới
  const buckets: CullItem[][] = [[sorted[0]]];

  for (let i = 1; i < sorted.length; i++) {
    const prevT = itemTimestamp(sorted[i - 1]);
    const curT = itemTimestamp(sorted[i]);
    if (curT - prevT >= GAP_MS && buckets[buckets.length - 1].length >= 4) {
      buckets.push([sorted[i]]);
    } else {
      buckets[buckets.length - 1].push(sorted[i]);
    }
  }

  // Nếu toàn bộ ảnh chụp liên tục không có khoảng nghỉ > 18 phút nhưng có >= 40 ảnh, chia 3 phần đều nhau theo thời gian
  let finalBuckets = buckets;
  if (buckets.length === 1 && sorted.length >= 40) {
    const partSize = Math.ceil(sorted.length / 3);
    finalBuckets = [
      sorted.slice(0, partSize),
      sorted.slice(partSize, partSize * 2),
      sorted.slice(partSize * 2),
    ].filter((b) => b.length > 0);
  }

  return finalBuckets.map((grp, idx) => {
    const startMs = itemTimestamp(grp[0]);
    const endMs = itemTimestamp(grp[grp.length - 1]);
    const range = startMs > 0 && endMs > 0 ? `${fmtHHMM(startMs)}–${fmtHHMM(endMs)}` : `${grp.length} ảnh`;
    return {
      index: idx,
      label: `Phần ${idx + 1}`,
      timeRange: range,
      items: grp,
    };
  });
}

function scoreItemForDeck(
  item: CullItem,
  ai: CullAiEntry | undefined,
  groupSize: number,
  isBestInGroup: boolean
): { score: number; reason: string } {
  let score = ai?.qualityScore ?? 55;
  const reasons: string[] = [];

  if (isBestInGroup && groupSize > 1) {
    score += 18;
    reasons.push(`Đẹp nhất nhóm ${groupSize} tấm`);
  }
  if (ai) {
    if (ai.sharpnessScore >= 80) {
      score += 10;
      reasons.push('Nét');
    } else if (ai.blurType && ai.blurType !== 'none') {
      score -= 35;
    }
    if (ai.faceCount > 0 && !ai.hasClosedEyes) {
      score += 12;
      reasons.push('Mở mắt');
    } else if (ai.hasClosedEyes) {
      score -= 28;
    }
    if (ai.exposureIssue !== 'none') {
      score -= 12;
    }
  }
  if (item.flag === 'reject') score -= 60;
  if (item.flag === 'pick') score += 8;
  if (item.rating >= 4) score += item.rating * 2;

  return {
    score,
    reason: reasons.length > 0 ? reasons.join(' · ') : ai ? `Điểm AI ${Math.round(ai.qualityScore)}` : 'Đề xuất theo trình tự',
  };
}

interface AiDeckSuggestorModalProps {
  open: boolean;
  onClose: () => void;
  items: CullItem[];
  aiMap: Record<string, CullAiEntry>;
  stackByPath: Map<string, SmartStackInfo>;
  getThumbUrl: (item: CullItem) => string;
  onApplyPicks: (pathsToPick: string[]) => void;
  canUndo: boolean;
  onUndo: () => void;
  onOpenCompareForPath: (path: string) => void;
}

export function AiDeckSuggestorModal({
  open,
  onClose,
  items,
  aiMap,
  stackByPath,
  getThumbUrl,
  onApplyPicks,
  canUndo,
  onUndo,
  onOpenCompareForPath,
}: AiDeckSuggestorModalProps) {
  const [preset, setPreset] = useState<DeckPreset>('medium');
  const [customCount, setCustomCount] = useState<string>('100');
  const [useChapters, setUseChapters] = useState<boolean>(true);
  const [activeChapterIdx, setActiveChapterIdx] = useState<number | 'all'>('all');

  const chapters = useMemo(() => buildChapters(items), [items]);

  const targetCount = useMemo(() => {
    const total = items.length;
    if (total === 0) return 0;
    if (preset === 'tight') return Math.max(1, Math.round(total * 0.18));
    if (preset === 'medium') return Math.max(1, Math.round(total * 0.33));
    if (preset === 'wide') return Math.max(1, Math.round(total * 0.5));
    const parsed = Number.parseInt(customCount, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return Math.min(total, 50);
    return Math.max(1, Math.min(total, parsed));
  }, [items.length, preset, customCount]);

  const proposed = useMemo<ProposedPhoto[]>(() => {
    if (items.length === 0 || targetCount <= 0) return [];

    const selectFromList = (list: CullItem[], quota: number, chIdx: number): ProposedPhoto[] => {
      if (quota <= 0 || list.length === 0) return [];
      const scored = list.map((item) => {
        const stack = stackByPath.get(item.path);
        const groupSize = stack?.size || stack?.members?.length || 1;
        const isBest = Boolean(stack?.isTop || stack?.aiPickPath === item.path);
        const { score, reason } = scoreItemForDeck(item, aiMap[item.path], groupSize, isBest);
        return { item, stackId: stack?.stackId || item.path, groupSize, score, reason, chapterIndex: chIdx };
      });

      scored.sort((a, b) => b.score - a.score);

      // Pass 1: Ưu tiên đa dạng nhóm cảnh (mỗi Smart Stack lấy tối đa 1 tấm đẹp nhất trước)
      const picked: ProposedPhoto[] = [];
      const seenStacks = new Set<string>();
      const leftovers: typeof scored = [];

      for (const s of scored) {
        if (picked.length >= quota) break;
        if (!seenStacks.has(s.stackId)) {
          seenStacks.add(s.stackId);
          picked.push(s);
        } else {
          leftovers.push(s);
        }
      }

      // Pass 2: Nếu vẫn cần thêm để đủ đúng số tấm yêu cầu, lấy tiếp từ leftovers theo điểm cao nhất
      for (const s of leftovers) {
        if (picked.length >= quota) break;
        picked.push(s);
      }
      return picked;
    };

    if (!useChapters || chapters.length <= 1) {
      return selectFromList(items, targetCount, 0).sort(
        (a, b) => itemTimestamp(a.item) - itemTimestamp(b.item)
      );
    }

    // Phân bổ tỷ lệ đều theo từng chương của show
    const total = items.length;
    const rawQuotas = chapters.map((ch) => (ch.items.length / total) * targetCount);
    const quotas = rawQuotas.map((q, idx) => Math.min(chapters[idx].items.length, Math.floor(q)));
    let assigned = quotas.reduce((a, b) => a + b, 0);

    // Chia phần dư cho các chương có phần lẻ lớn nhất
    const remainders = rawQuotas
      .map((q, idx) => ({ idx, rem: q - Math.floor(q) }))
      .sort((a, b) => b.rem - a.rem);
    for (const r of remainders) {
      if (assigned >= targetCount) break;
      if (quotas[r.idx] < chapters[r.idx].items.length) {
        quotas[r.idx]++;
        assigned++;
      }
    }

    const allPicked: ProposedPhoto[] = [];
    chapters.forEach((ch, idx) => {
      allPicked.push(...selectFromList(ch.items, quotas[idx], idx));
    });
    return allPicked.sort((a, b) => itemTimestamp(a.item) - itemTimestamp(b.item));
  }, [items, targetCount, useChapters, chapters, stackByPath, aiMap]);

  if (!open) return null;

  const visibleProposed =
    activeChapterIdx === 'all'
      ? proposed
      : proposed.filter((p) => p.chapterIndex === activeChapterIdx);

  const newlyPickedCount = proposed.filter((p) => p.item.flag !== 'pick').length;

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[88vh] rounded-2xl bg-[#121215] border border-white/15 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#18181c] border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-[#F05A1A]" />
            <div>
              <h3 className="text-[15px] font-extrabold text-white">
                Đề xuất bộ ảnh giao khách (AI tức thì)
              </h3>
              <p className="text-xs text-zinc-400">
                Chọn nhanh theo tỷ lệ hoặc nhập đúng số tấm muốn giao — giữ nguyên các ảnh bạn đã tự Pick.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Controls */}
        <div className="px-5 py-3.5 bg-[#141418] border-b border-white/[0.08] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'tight', label: 'Chặt (~18%)' },
                  { id: 'medium', label: 'Vừa (~33%)' },
                  { id: 'wide', label: 'Rộng (~50%)' },
                  { id: 'custom', label: 'Tự nhập số tấm' },
                ] as Array<{ id: DeckPreset; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPreset(m.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                    preset === m.id
                      ? 'bg-[#F05A1A] border-orange-400 text-white'
                      : 'bg-[#18181c] border-white/10 text-zinc-300 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}

              {preset === 'custom' && (
                <div className="inline-flex items-center gap-1.5 bg-[#09090b] border border-[#F05A1A]/60 rounded-xl px-2.5 py-1">
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, items.length)}
                    value={customCount}
                    onChange={(e) => setCustomCount(e.target.value)}
                    className="w-16 bg-transparent text-sm font-extrabold text-orange-300 outline-none text-center"
                    placeholder="300"
                  />
                  <span className="text-xs text-zinc-400">/ {items.length} tấm</span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setUseChapters((v) => !v);
                setActiveChapterIdx('all');
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition ${
                useChapters
                  ? 'bg-sky-500/20 border-sky-500/50 text-sky-200'
                  : 'bg-[#18181c] border-white/10 text-zinc-400 hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Chia chương tự động ({chapters.length} phần)
            </button>
          </div>

          {/* Chapter Pills */}
          {useChapters && chapters.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setActiveChapterIdx('all')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border shrink-0 transition ${
                  activeChapterIdx === 'all'
                    ? 'bg-white/15 border-white/30 text-white'
                    : 'bg-[#18181c] border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                Tất cả ({proposed.length})
              </button>
              {chapters.map((ch) => {
                const cnt = proposed.filter((p) => p.chapterIndex === ch.index).length;
                const active = activeChapterIdx === ch.index;
                return (
                  <button
                    key={ch.index}
                    type="button"
                    onClick={() => setActiveChapterIdx(ch.index)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border shrink-0 transition ${
                      active
                        ? 'bg-[#F05A1A]/20 border-[#F05A1A] text-orange-200'
                        : 'bg-[#18181c] border-white/10 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {ch.label}: {ch.timeRange} ({cnt})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Preview Grid */}
        <div className="flex-1 overflow-auto p-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {visibleProposed.slice(0, 240).map((p) => {
              const thumb = getThumbUrl(p.item);
              return (
                <div
                  key={p.item.path}
                  className="rounded-xl bg-[#18181c] border border-white/[0.08] overflow-hidden flex flex-col group"
                >
                  <div className="relative aspect-[3/2] bg-black overflow-hidden">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={p.item.name}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    ) : null}
                    {p.item.flag === 'pick' && (
                      <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-emerald-500/90 text-white text-[9.5px] font-bold">
                        Đã Pick
                      </span>
                    )}
                    {p.groupSize > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenCompareForPath(p.item.path);
                        }}
                        className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-black/80 hover:bg-[#F05A1A] text-white text-[10px] font-bold inline-flex items-center gap-1 border border-white/15 transition"
                        title="Mở So sánh khuôn mặt cho nhóm ảnh này"
                      >
                        <Columns2 className="w-3 h-3" /> So sánh
                      </button>
                    )}
                  </div>
                  <div className="p-2 space-y-0.5">
                    <div className="text-[11px] font-bold text-zinc-100 truncate">
                      {p.item.name}
                    </div>
                    <div className="text-[10px] text-orange-300/90 truncate" title={p.reason}>
                      {p.reason}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {visibleProposed.length > 240 && (
            <div className="mt-3 text-center text-xs text-zinc-400">
              Đang hiển thị xem trước 240 / {visibleProposed.length} ảnh đề xuất (khi bấm Áp dụng sẽ Pick đủ toàn bộ {proposed.length} ảnh).
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-[#18181c] border-t border-white/10 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-xs text-zinc-300">
            Đề xuất <strong className="text-orange-300">{proposed.length}</strong> ảnh
            {newlyPickedCount < proposed.length ? (
              <span className="text-zinc-400">
                {' '}
                (thêm mới {newlyPickedCount} Pick · giữ nguyên {proposed.length - newlyPickedCount} ảnh đã Pick)
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {canUndo && (
              <button
                type="button"
                onClick={onUndo}
                className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold text-zinc-200 inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Hoàn tác Pick
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-300"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={proposed.length === 0}
              onClick={() => {
                onApplyPicks(proposed.map((p) => p.item.path));
              }}
              className="px-4 py-2 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-lg shadow-orange-950/50"
            >
              <Check className="w-4 h-4" /> Áp dụng Pick {proposed.length} ảnh
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
