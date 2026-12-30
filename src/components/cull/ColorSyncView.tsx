import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  FolderOpen,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Star,
  Undo2,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { QuickDevelopPanel } from './QuickDevelopPanel';
import type {
  ColorSyncGroup,
  ColorSyncOutlierEntry,
  ColorSyncPhotoMetrics,
  ColorSyncSceneType,
  CullAiEntry,
  CullItem,
  PhotoExifInfo,
  XmpTasteProfileData,
} from '../../types/framebackup';

interface ColorSyncViewProps {
  dirPath: string;
  items: CullItem[];
  exifMap: Record<string, PhotoExifInfo>;
  aiMap: Record<string, CullAiEntry>;
  getThumb: (path: string) => string | undefined;
  onNotify: (msg: string) => void;
}

const SCENE_VI: Record<ColorSyncSceneType, string> = {
  outdoor: 'Ngoài trời sáng',
  indoor_warm: 'Sảnh đèn vàng',
  flash: 'Đánh đèn Flash',
  stage_led: 'Sân khấu LED · ISO cao',
  backlit: 'Ngược sáng · Tương phản mạnh',
};

function isPickedItem(it: CullItem): boolean {
  return it.flag === 'pick' || (it.flag !== 'reject' && it.rating >= 1);
}

/**
 * v2.3.0 — Giao diện AI Đồng Bộ Màu `.xmp` Thông Minh (cách ly hoàn toàn trong module riêng).
 * Obsidian Black (#09090b / #121215 / #18181c) + TAHY Orange (#F05A1A).
 */
export function ColorSyncView({ dirPath, items, exifMap, aiMap, getThumb, onNotify }: ColorSyncViewProps) {
  const pickedItems = useMemo(() => items.filter(isPickedItem), [items]);
  const [scope, setScope] = useState<'picked' | 'all'>(() => (pickedItems.length > 0 ? 'picked' : 'all'));
  const targetItems = scope === 'picked' && pickedItems.length > 0 ? pickedItems : items;

  const [scanning, setScanning] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const [learning, setLearning] = useState(false);

  const [groups, setGroups] = useState<ColorSyncGroup[]>([]);
  const [metricsByPath, setMetricsByPath] = useState<Record<string, ColorSyncPhotoMetrics>>({});
  const [anchorStatus, setAnchorStatus] = useState<Record<string, { hasXmp: boolean; hasDevelop: boolean }>>({});
  const [selectedGroupId, setSelectedGroupId] = useState<string>('all');
  const [activeSubTab, setActiveSubTab] = useState<'groups' | 'review'>('groups');

  const [reviewOutliers, setReviewOutliers] = useState<ColorSyncOutlierEntry[]>([]);
  const [markOutliersRed, setMarkOutliersRed] = useState(true);
  const [lastSyncedCount, setLastSyncedCount] = useState<number>(0);
  const [hasUndoBackup, setHasUndoBackup] = useState(false);

  const [tasteProfile, setTasteProfile] = useState<XmpTasteProfileData | null>(null);
  const [tasteModalOpen, setTasteModalOpen] = useState(false);

  const itemsByPath = useMemo(() => {
    const m = new Map<string, CullItem>();
    for (const it of items) m.set(it.path, it);
    return m;
  }, [items]);

  // Nạp hồ sơ gu màu đã học khi mở view
  useEffect(() => {
    void window.frameBackup?.colorSyncGetProfile?.().then((p) => {
      if (p) setTasteProfile(p);
    });
  }, []);

  const allAnchorPaths = useMemo(() => {
    const set = new Set<string>();
    for (const g of groups) {
      for (const ap of g.anchorPaths) set.add(ap);
    }
    return Array.from(set);
  }, [groups]);

  const refreshAnchorStatuses = useCallback(async (pathsToCheck: string[]) => {
    if (pathsToCheck.length === 0) return;
    const res = await window.frameBackup?.colorSyncCheckAnchors?.(pathsToCheck);
    if (res) setAnchorStatus(res);
  }, []);

  // Tự động kiểm tra lại .xmp mẫu khi cửa sổ app được focus lại (sau khi người dùng Cmd+S trong Lightroom!)
  useEffect(() => {
    if (allAnchorPaths.length === 0) return;
    const onFocus = () => {
      void refreshAnchorStatuses(allAnchorPaths);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [allAnchorPaths, refreshAnchorStatuses]);

  const handleAnalyze = useCallback(async () => {
    if (!dirPath || targetItems.length === 0) {
      onNotify('Chưa có ảnh nào trong thư mục để phân tích ánh sáng.');
      return;
    }
    setScanning(true);
    try {
      const res = await window.frameBackup?.colorSyncAnalyze?.({
        dirPath,
        items: targetItems.map((it) => {
          const ex = exifMap[it.path];
          const ai = aiMap[it.path];
          const primaryFace = ai?.overlayBoxes?.find((b) => b.kind === 'primary_face') || ai?.overlayBoxes?.[0] || null;
          return {
            path: it.path,
            name: it.name,
            sidecarJpgPath: it.sidecarJpgPath,
            iso: ex?.iso,
            aperture: ex?.aperture,
            shutter: ex?.shutter,
            flash: ex?.flash,
            shotTimeMs: ex?.shotTimeMs ?? it.takenAtMs ?? it.mtimeMs,
            faceBox: primaryFace ? { x: primaryFace.x, y: primaryFace.y, w: primaryFace.w, h: primaryFace.h } : null,
            sharpnessScore: ai?.sharpnessScore,
            hasClosedEyes: ai?.hasClosedEyes,
          };
        }),
      });
      if (!res?.ok) {
        onNotify(`❌ Lỗi quét ánh sáng: ${res?.error || 'Không rõ'}`);
        return;
      }
      setGroups(res.groups);
      setMetricsByPath(res.metricsByPath);
      setSelectedGroupId(res.groups[0]?.id || 'all');
      const anchors = res.groups.flatMap((g) => g.anchorPaths);
      await refreshAnchorStatuses(anchors);
      onNotify(`🎨 Đã chia ${targetItems.length} ảnh thành ${res.groups.length} nhóm ánh sáng & gợi ý ${anchors.length} Ảnh Mẫu.`);
    } finally {
      setScanning(false);
    }
  }, [dirPath, targetItems, exifMap, aiMap, onNotify, refreshAnchorStatuses]);

  const toggleAnchorInGroup = (groupId: string, photoPath: string) => {
    setGroups((prev) =>
      prev.map((g) => {
        if (g.id !== groupId) return g;
        const exists = g.anchorPaths.includes(photoPath);
        const nextAnchors = exists ? g.anchorPaths.filter((p) => p !== photoPath) : [...g.anchorPaths, photoPath];
        return { ...g, anchorPaths: nextAnchors };
      })
    );
    void refreshAnchorStatuses([photoPath]);
  };

  const movePhotoToGroup = (photoPath: string, fromGroupId: string, toGroupId: string) => {
    if (fromGroupId === toGroupId) return;
    setGroups((prev) =>
      prev.map((g) => {
        if (g.id === fromGroupId) {
          return {
            ...g,
            photoPaths: g.photoPaths.filter((p) => p !== photoPath),
            anchorPaths: g.anchorPaths.filter((p) => p !== photoPath),
          };
        }
        if (g.id === toGroupId && !g.photoPaths.includes(photoPath)) {
          return { ...g, photoPaths: [...g.photoPaths, photoPath] };
        }
        return g;
      })
    );
  };

  const handleOpenAnchorsInLightroom = async (groupOnly?: ColorSyncGroup) => {
    const paths = groupOnly ? groupOnly.anchorPaths : allAnchorPaths;
    if (paths.length === 0) {
      onNotify('Chưa chọn Ảnh Mẫu nào. Hãy gắn ít nhất 1 ★ Ảnh mẫu.');
      return;
    }
    const res = await window.frameBackup?.openFilesInAdobeApp?.(paths, 'lightroom');
    if (res?.ok) {
      onNotify(`📂 Đã mở ${paths.length} Ảnh Mẫu vào Lightroom Classic. Chỉnh xong bấm Cmd+S lưu .xmp rồi quay lại bấm Đồng bộ!`);
    } else {
      onNotify(`⚠️ ${res?.error || 'Không mở được Lightroom Classic'}`);
    }
  };

  const handleOpenOutliersInLightroom = async () => {
    const paths = reviewOutliers.map((o) => o.path);
    if (paths.length === 0) return;
    const res = await window.frameBackup?.openFilesInAdobeApp?.(paths, 'lightroom');
    if (res?.ok) {
      onNotify(`📂 Đã mở ${paths.length} tấm Cần duyệt tay vào Lightroom Classic.`);
    } else {
      onNotify(`⚠️ ${res?.error || 'Không mở được Lightroom Classic'}`);
    }
  };

  const handleApplySync = async (targetGroups?: ColorSyncGroup[]) => {
    const runGroups = targetGroups || groups;
    if (runGroups.length === 0) return;
    const anchors = runGroups.flatMap((g) => g.anchorPaths);
    await refreshAnchorStatuses(anchors);

    setSyncing(true);
    try {
      const res = await window.frameBackup?.colorSyncApply?.({
        dirPath,
        groups: runGroups,
        metricsByPath,
        markOutliersRed,
      });
      if (!res?.ok) {
        onNotify(`❌ Lỗi đồng bộ .xmp: ${res?.error || 'Không rõ'}`);
        return;
      }
      setLastSyncedCount(res.syncedCount);
      setReviewOutliers(res.reviewOutliers);
      if (res.syncedCount > 0) setHasUndoBackup(true);
      if (res.syncedCount === 0) {
        onNotify('⚠️ Chưa tìm thấy file .xmp mẫu nào! Hãy chỉnh Ảnh Mẫu trong Lightroom → bấm Cmd+S rồi thử lại.');
      } else {
        onNotify(
          `⚡ Đã đồng bộ .xmp cho ${res.syncedCount} ảnh (${res.reviewOutliers.length} tấm cần duyệt tay). Trong Lightroom chọn tất cả ảnh → Metadata > Read Metadata from Files để nạp màu ngay!`
        );
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleUndo = async () => {
    setUndoing(true);
    try {
      const res = await window.frameBackup?.colorSyncUndo?.(dirPath);
      if (res?.ok) {
        setHasUndoBackup(false);
        onNotify(`↩ Đã hoàn tác đồng bộ .xmp (khôi phục ${res.restored} file cũ, gỡ ${res.removed} file mới).`);
      } else {
        onNotify(`⚠️ ${res?.error || 'Không thể hoàn tác'}`);
      }
    } finally {
      setUndoing(false);
    }
  };

  const handleLearnFromLightroom = async () => {
    setLearning(true);
    try {
      const res = await window.frameBackup?.colorSyncLearn?.(dirPath);
      if (res?.profile) setTasteProfile(res.profile);
      if (res?.ok) {
        onNotify(`🧠 ${res.message || `Đã học gu màu từ ${res.editedCount} tấm sửa tay!`}`);
      } else {
        onNotify(`⚠️ ${res?.error || 'Chưa thể học gu màu'}`);
      }
    } finally {
      setLearning(false);
    }
  };

  const handleResetProfile = async () => {
    const empty = await window.frameBackup?.colorSyncResetProfile?.();
    if (empty) setTasteProfile(empty);
    onNotify('Đã đặt lại hồ sơ gu màu đã học.');
  };

  const activeGroup = groups.find((g) => g.id === selectedGroupId) || null;
  const readyAnchorsCount = allAnchorPaths.filter((p) => anchorStatus[p]?.hasDevelop).length;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#09090b] text-zinc-100 overflow-hidden">
      {/* Thanh hành động chính */}
      <div className="px-4 py-2.5 bg-[#121215] border-b border-white/[0.08] flex items-center justify-between gap-3 flex-wrap shrink-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="inline-flex items-center gap-1.5 text-sm font-extrabold text-white">
            <Palette className="w-4 h-4 text-[#F05A1A]" />
            <span>Đồng bộ màu AI (.xmp)</span>
          </div>

          {/* Chọn phạm vi: Ảnh đã Pick vs Toàn bộ thư mục */}
          <div className="inline-flex rounded-lg bg-[#18181c] border border-white/[0.08] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setScope('picked')}
              className={`px-2.5 py-1 rounded-md font-bold transition ${
                scope === 'picked' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Đã chọn ({pickedItems.length})
            </button>
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`px-2.5 py-1 rounded-md font-bold transition ${
                scope === 'all' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Cả thư mục ({items.length})
            </button>
          </div>

          <button
            type="button"
            disabled={scanning || targetItems.length === 0}
            onClick={() => void handleAnalyze()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-xs font-bold shadow transition"
          >
            {scanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {groups.length > 0 ? 'Quét & Chia lại nhóm ánh sáng' : `Quét & Chia nhóm (${targetItems.length} ảnh)`}
          </button>

          {groups.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => void handleOpenAnchorsInLightroom()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.12] text-xs font-bold text-zinc-100 transition"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#F05A1A]" />
                Mở Ảnh Mẫu trong Lightroom ({allAnchorPaths.length})
              </button>

              <button
                type="button"
                onClick={() => void refreshAnchorStatuses(allAnchorPaths)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-semibold text-zinc-300 transition"
                title="Quét lại file .xmp bên cạnh các Ảnh Mẫu sau khi bạn bấm Cmd+S trong Lightroom"
              >
                <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
                Quét lại .xmp ({readyAnchorsCount}/{allAnchorPaths.length})
              </button>

              <button
                type="button"
                disabled={syncing || readyAnchorsCount === 0}
                onClick={() => void handleApplySync()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-extrabold shadow transition"
              >
                {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                Đồng bộ màu .xmp cho cả show
              </button>

              {hasUndoBackup && (
                <button
                  type="button"
                  disabled={undoing}
                  onClick={() => void handleUndo()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-red-200 text-xs font-bold transition"
                >
                  {undoing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Undo2 className="w-3.5 h-3.5" />}
                  Hoàn tác đồng bộ (Undo)
                </button>
              )}
            </>
          )}
        </div>

        {/* Cụm Học gu màu Closed-Loop Learning */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={learning}
            onClick={() => void handleLearnFromLightroom()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#18181c] hover:bg-orange-500/20 border border-orange-500/40 text-orange-200 text-xs font-bold transition"
            title="Sau khi bạn sửa tay Exposure/WB trong Lightroom và bấm Cmd+S, bấm nút này để AI học gu màu của bạn"
          >
            {learning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Brain className="w-3.5 h-3.5 text-[#F05A1A]" />}
            Học từ bản bạn đã sửa trong Lightroom
          </button>

          {tasteProfile && tasteProfile.editedPhotosLearned > 0 && (
            <button
              type="button"
              onClick={() => setTasteModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F05A1A]/15 hover:bg-[#F05A1A]/25 border border-[#F05A1A]/50 text-orange-200 text-[11px] font-bold transition"
            >
              🧠 Đã học gu màu: {tasteProfile.showsLearned} show · {tasteProfile.editedPhotosLearned} tấm sửa tay
            </button>
          )}
        </div>
      </div>

      {/* Dòng hướng dẫn 1 dòng + Tab con Nhóm ánh sáng / Cần duyệt tay */}
      <div className="px-4 py-1.5 bg-[#0e0e11] border-b border-white/[0.06] flex items-center justify-between gap-3 flex-wrap text-[11.5px] shrink-0">
        <div className="text-zinc-400">
          Chỉnh màu các <span className="text-orange-300 font-bold">★ Ảnh Mẫu</span> trong Lightroom → bấm{' '}
          <kbd className="px-1.5 py-0.5 rounded bg-[#18181c] border border-white/15 text-zinc-200 font-mono text-[10.5px]">
            Cmd+S
          </kbd>{' '}
          lưu <code className="text-zinc-200">.xmp</code> → quay lại bấm{' '}
          <span className="text-emerald-300 font-bold">Đồng bộ</span>.{' '}
          {lastSyncedCount > 0 && (
            <span className="text-emerald-300 font-semibold ml-1">
              (Đã đồng bộ {lastSyncedCount} ảnh · Trong Lightroom: Metadata &gt; Read Metadata from Files)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={markOutliersRed}
              onChange={(e) => setMarkOutliersRed(e.target.checked)}
              className="accent-[#F05A1A] rounded"
            />
            <span>Gắn nhãn Đỏ (.xmp) cho tấm Cần duyệt tay</span>
          </label>

          <div className="inline-flex rounded-lg bg-[#18181c] border border-white/[0.08] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setActiveSubTab('groups')}
              className={`px-2.5 py-0.5 rounded-md font-bold transition ${
                activeSubTab === 'groups' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Nhóm ánh sáng ({groups.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('review')}
              className={`px-2.5 py-0.5 rounded-md font-bold inline-flex items-center gap-1 transition ${
                activeSubTab === 'review'
                  ? 'bg-red-600 text-white'
                  : reviewOutliers.length > 0
                    ? 'text-amber-300 hover:text-white'
                    : 'text-zinc-400 hover:text-white'
              }`}
            >
              <AlertTriangle className="w-3 h-3" />
              Cần duyệt tay ({reviewOutliers.length} tấm)
            </button>
          </div>
        </div>
      </div>

      {/* Nội dung chính */}
      {groups.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-[#121215] border border-[#F05A1A]/35 flex items-center justify-center">
            <Palette className="w-8 h-8 text-[#F05A1A]" />
          </div>
          <div className="max-w-lg space-y-1.5">
            <h3 className="text-base font-extrabold text-white">AI Chia Nhóm Ánh Sáng &amp; Đồng Bộ Màu .xmp Thông Minh</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Quét ánh sáng 100% offline trên {targetItems.length} ảnh ({scope === 'picked' ? 'đã chọn' : 'toàn thư mục'}), tự động
              gom nhóm theo bối cảnh (Ngoài trời, Sảnh đèn vàng, Flash, Sân khấu LED, Ngược sáng), gợi ý ★ Ảnh Mẫu để bạn chỉnh
              trong Lightroom rồi tự bù phơi sáng + cân bằng trắng chuẩn xác cho từng tấm.
            </p>
          </div>
          <button
            type="button"
            disabled={scanning || targetItems.length === 0}
            onClick={() => void handleAnalyze()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-sm font-extrabold shadow-lg shadow-orange-950/50 transition"
          >
            {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {scanning ? 'Đang phân tích ánh sáng...' : `Bắt đầu Quét & Chia Nhóm (${targetItems.length} ảnh)`}
          </button>
        </div>
      ) : activeSubTab === 'review' ? (
        /* TAB: CẦN DUYỆT TAY (3–5% TẤM KHÓ NHẤT XẾP LÊN ĐẦU) */
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="px-4 py-2 bg-[#121215] border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
            <div className="text-xs text-zinc-300">
              <span className="font-bold text-amber-300">⚠️ {reviewOutliers.length} tấm dễ lệch sáng/màu nhất</span> được xếp theo
              điểm rủi ro từ cao xuống thấp để bạn duyệt tay nhanh trong Lightroom.
            </div>
            <button
              type="button"
              disabled={reviewOutliers.length === 0}
              onClick={() => void handleOpenOutliersInLightroom()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-xs font-bold transition"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Mở {reviewOutliers.length} tấm Cần duyệt tay trong Lightroom
            </button>
          </div>

          {reviewOutliers.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-xs text-zinc-400">
              Hãy bấm &ldquo;⚡ Đồng bộ màu .xmp cho cả show&rdquo; để AI chấm điểm và lọc ra các tấm cần duyệt tay.
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-3">
              <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))' }}>
                {reviewOutliers.map((o) => {
                  const it = itemsByPath.get(o.path);
                  const thumb = getThumb(o.path);
                  return (
                    <div
                      key={o.path}
                      className="rounded-xl overflow-hidden bg-[#121215] border border-red-500/45 flex flex-col"
                    >
                      <div className="relative aspect-[3/2] bg-[#09090b]">
                        {thumb && (
                          <img src={thumb} alt={it?.name || ''} className="w-full h-full object-contain" draggable={false} />
                        )}
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-extrabold">
                          Rủi ro {o.outlierScore}%
                        </span>
                      </div>
                      <div className="p-2 space-y-1">
                        <div className="text-[11.5px] font-bold text-white truncate">{it?.name || o.path.split('/').pop()}</div>
                        <div className="flex flex-wrap gap-1">
                          {o.reasons.map((r, ri) => (
                            <span
                              key={ri}
                              className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[10px] font-semibold"
                            >
                              {r}
                            </span>
                          ))}
                        </div>
                        <div className="text-[10px] font-mono text-zinc-400">
                          EV {o.deltaEV >= 0 ? '+' : ''}
                          {o.deltaEV.toFixed(2)} · WB {o.deltaTemp >= 0 ? '+' : ''}
                          {o.deltaTemp}K · Tint {o.deltaTint >= 0 ? '+' : ''}
                          {o.deltaTint}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* TAB: NHÓM ÁNH SÁNG + CHỌN ★ ẢNH MẪU */
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Cột trái: Danh sách các Nhóm ánh sáng */}
          <div className="w-[300px] shrink-0 bg-[#121215] border-r border-white/[0.08] overflow-y-auto p-2.5 space-y-2">
            {groups.map((g) => {
              const active = g.id === selectedGroupId;
              const readyCount = g.anchorPaths.filter((ap) => anchorStatus[ap]?.hasDevelop).length;
              return (
                <div
                  key={g.id}
                  onClick={() => setSelectedGroupId(g.id)}
                  className={`p-3 rounded-xl border cursor-pointer transition space-y-2 ${
                    active
                      ? 'bg-[#18181c] border-[#F05A1A] ring-1 ring-[#F05A1A]/40'
                      : 'bg-[#0e0e11] border-white/[0.08] hover:border-white/20'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-white truncate">{g.name}</div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        {g.photoPaths.length} ảnh · {g.avgTempTintHint}
                      </div>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                        readyCount > 0
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-zinc-800 text-zinc-400 border border-white/10'
                      }`}
                    >
                      {readyCount > 0 ? `✓ ${readyCount} .xmp mẫu` : `${g.anchorPaths.length} mẫu`}
                    </span>
                  </div>

                  {/* Preview ảnh mẫu của nhóm */}
                  {g.anchorPaths.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      {g.anchorPaths.slice(0, 3).map((ap) => {
                        const th = getThumb(ap);
                        const ready = Boolean(anchorStatus[ap]?.hasDevelop);
                        return (
                          <div
                            key={ap}
                            className={`relative w-14 h-10 rounded overflow-hidden bg-black border ${
                              ready ? 'border-emerald-400' : 'border-[#F05A1A]/70'
                            }`}
                          >
                            {th && <img src={th} alt="" className="w-full h-full object-cover" draggable={false} />}
                            <span className="absolute bottom-0 right-0 px-1 bg-black/75 text-[8px] font-bold text-[#F05A1A]">
                              ★
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleOpenAnchorsInLightroom(g);
                      }}
                      className="flex-1 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[10.5px] font-bold text-zinc-200 transition"
                    >
                      Mở mẫu LrC
                    </button>
                    <button
                      type="button"
                      disabled={syncing || readyCount === 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleApplySync([g]);
                      }}
                      className="flex-1 py-1 rounded-md bg-emerald-600/80 hover:bg-emerald-500 disabled:opacity-35 text-[10.5px] font-bold text-white transition"
                    >
                      Đồng bộ nhóm
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Cột phải: Lưới ảnh trong nhóm đang chọn (gắn ★ Ảnh mẫu / chuyển nhóm) */}
          <div className="flex-1 min-w-0 overflow-y-auto p-3">
            {activeGroup ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-extrabold text-white">
                      {activeGroup.name} ({activeGroup.photoPaths.length} ảnh)
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Bấm nút <span className="text-[#F05A1A] font-bold">★ Ảnh mẫu</span> trên bất kỳ ảnh nào để gắn/bỏ làm mẫu cho nhóm này.
                    </div>
                  </div>
                </div>

                {/* v2.4.0: Panel thu gọn 🎛 Chỉnh nhanh Ảnh Mẫu (.xmp) — mặc định ĐÓNG */}
                <QuickDevelopPanel
                  anchorPath={activeGroup.anchorPaths[0] || null}
                  anchorName={
                    activeGroup.anchorPaths[0]
                      ? itemsByPath.get(activeGroup.anchorPaths[0])?.name || activeGroup.anchorPaths[0].split('/').pop() || ''
                      : ''
                  }
                  anchorThumbUrl={activeGroup.anchorPaths[0] ? getThumb(activeGroup.anchorPaths[0]) : undefined}
                  onSaved={() => void refreshAnchorStatuses(allAnchorPaths)}
                  onNotify={onNotify}
                />

                <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(185px, 1fr))' }}>
                  {activeGroup.photoPaths.map((p) => {
                    const it = itemsByPath.get(p);
                    const m = metricsByPath[p];
                    const thumb = getThumb(p);
                    const isAnchor = activeGroup.anchorPaths.includes(p);
                    const hasDev = Boolean(anchorStatus[p]?.hasDevelop || m?.hasDevelopXmp);
                    return (
                      <div
                        key={p}
                        className={`rounded-xl overflow-hidden bg-[#121215] border-2 flex flex-col transition ${
                          isAnchor
                            ? hasDev
                              ? 'border-emerald-500 ring-1 ring-emerald-500/40'
                              : 'border-[#F05A1A] ring-1 ring-[#F05A1A]/40'
                            : 'border-white/[0.08] hover:border-white/25'
                        }`}
                      >
                        <div className="relative aspect-[3/2] bg-[#09090b]">
                          {thumb && (
                            <img src={thumb} alt={it?.name || ''} className="w-full h-full object-contain" draggable={false} />
                          )}
                          {isAnchor && (
                            <span
                              className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9.5px] font-extrabold inline-flex items-center gap-1 shadow ${
                                hasDev ? 'bg-emerald-600 text-white' : 'bg-[#F05A1A] text-white'
                              }`}
                            >
                              {hasDev ? <CheckCircle2 className="w-3 h-3" /> : <Star className="w-3 h-3 fill-white" />}
                              {hasDev ? 'Đã có .xmp mẫu' : '★ Ảnh mẫu'}
                            </span>
                          )}
                        </div>
                        <div className="p-2 space-y-1.5">
                          <div className="text-[11px] font-bold text-zinc-100 truncate">{it?.name || p.split('/').pop()}</div>
                          <div className="flex items-center justify-between gap-1">
                            <button
                              type="button"
                              onClick={() => toggleAnchorInGroup(activeGroup.id, p)}
                              className={`px-2 py-0.5 rounded text-[10px] font-bold transition ${
                                isAnchor
                                  ? 'bg-[#F05A1A]/20 text-orange-200 border border-[#F05A1A]/50'
                                  : 'bg-[#18181c] hover:bg-white/10 text-zinc-300 border border-white/10'
                              }`}
                            >
                              {isAnchor ? 'Bỏ mẫu' : '★ Chọn mẫu'}
                            </button>
                            {groups.length > 1 && (
                              <select
                                value={activeGroup.id}
                                onChange={(e) => movePhotoToGroup(p, activeGroup.id, e.target.value)}
                                title="Chuyển ảnh sang nhóm ánh sáng khác"
                                className="bg-[#18181c] border border-white/10 rounded px-1 py-0.5 text-[10px] text-zinc-300 max-w-[95px]"
                              >
                                {groups.map((og) => (
                                  <option key={og.id} value={og.id}>
                                    {og.name.split('·')[0].trim()}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Modal xem bảng mức bù gu màu đã học (Closed-Loop Learning) */}
      {tasteModalOpen && tasteProfile && (
        <div
          className="fixed inset-0 z-[130] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setTasteModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-[#121215] border border-white/[0.12] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-extrabold text-white">
                <Brain className="w-4 h-4 text-[#F05A1A]" />
                Hồ sơ Gu Màu Đã Học ({tasteProfile.showsLearned} show · {tasteProfile.editedPhotosLearned} tấm)
              </div>
              <button
                type="button"
                onClick={() => setTasteModalOpen(false)}
                className="px-2 py-1 rounded-lg bg-[#18181c] hover:bg-white/10 text-xs text-zinc-300"
              >
                Đóng
              </button>
            </div>

            <div className="rounded-xl border border-white/[0.08] overflow-hidden text-xs">
              <div className="grid grid-cols-5 bg-[#18181c] px-3 py-2 font-bold text-zinc-400">
                <span className="col-span-2">Bối cảnh ánh sáng</span>
                <span className="text-right">Bù EV</span>
                <span className="text-right">Bù Temp</span>
                <span className="text-right">Bù Tint</span>
              </div>
              {(Object.keys(SCENE_VI) as ColorSyncSceneType[]).map((sc) => {
                const b = tasteProfile.byScene[sc];
                return (
                  <div key={sc} className="grid grid-cols-5 px-3 py-2 border-t border-white/[0.06] items-center">
                    <span className="col-span-2 font-semibold text-zinc-200">
                      {SCENE_VI[sc]} <span className="text-zinc-500 text-[10px]">({b?.samples || 0})</span>
                    </span>
                    <span className="text-right font-mono text-orange-300">
                      {b && b.biasEV >= 0 ? '+' : ''}
                      {(b?.biasEV || 0).toFixed(2)}
                    </span>
                    <span className="text-right font-mono text-amber-200">
                      {b && b.biasTemp >= 0 ? '+' : ''}
                      {b?.biasTemp || 0}K
                    </span>
                    <span className="text-right font-mono text-emerald-300">
                      {b && b.biasTint >= 0 ? '+' : ''}
                      {b?.biasTint || 0}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-zinc-400">Tự động áp dụng cho mọi lần đồng bộ .xmp tiếp theo.</span>
              <button
                type="button"
                onClick={() => void handleResetProfile()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-red-200 text-xs font-bold"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Đặt lại
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
