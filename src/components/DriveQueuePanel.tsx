import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DriveQueueFileItem, DriveQueueSnapshot } from '../../electron/shared/types';
import { formatBytes } from '../../electron/shared/format';

type QueueFilterTab = 'all' | 'running' | 'queued' | 'completed' | 'error';

const LS_OPEN_KEY = 'tahy_drive_queue_open';
const LS_HEIGHT_KEY = 'tahy_drive_queue_height';
const ROW_HEIGHT = 46;
const OVERSCAN = 6;
const MIN_HEIGHT = 180;
const MAX_HEIGHT = 720;

const EMPTY_SNAPSHOT: DriveQueueSnapshot = {
  items: [],
  runningCount: 0,
  queuedCount: 0,
  completedCount: 0,
  errorCount: 0,
  totalDoneBytes: 0,
  totalBytes: 0,
  overallPercent: 0,
  overallSpeedMBs: 0,
  etaSeconds: 0,
  paused: false,
  maxConcurrency: 6,
  updatedAt: 0,
};

function formatEta(seconds: number): string {
  if (!seconds || seconds <= 0) return '';
  if (seconds < 60) return `còn ~${seconds}s`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (m < 60) return `còn ~${m}p${s > 0 ? `${s}s` : ''}`;
  const h = Math.floor(m / 60);
  return `còn ~${h}g${m % 60}p`;
}

function formatDirectionIcon(dir: DriveQueueFileItem['direction']): { icon: string; badgeClass: string } {
  if (dir === 'upload') {
    return { icon: '↑', badgeClass: 'bg-orange-500/20 text-orange-300 border-orange-500/40' };
  }
  if (dir === 'download') {
    return { icon: '↓', badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40' };
  }
  return { icon: '⇄', badgeClass: 'bg-purple-500/20 text-purple-300 border-purple-500/40' };
}

function formatStatusLabel(item: DriveQueueFileItem): { text: string; cls: string } {
  if (item.status === 'running') {
    if (item.compressStage === 'compressing') {
      return { text: 'Đang nén...', cls: 'text-amber-200 bg-amber-500/15 border-amber-500/40' };
    }
    const text =
      item.direction === 'upload'
        ? 'Đang tải lên'
        : item.direction === 'download'
        ? 'Đang tải xuống'
        : 'Đang chép Drive';
    return { text, cls: 'text-orange-300 bg-orange-500/15 border-orange-500/35' };
  }
  if (item.status === 'queued') {
    return { text: 'Đang đợi', cls: 'text-zinc-300 bg-white/[0.06] border-white/[0.1]' };
  }
  if (item.status === 'completed') {
    return { text: 'Xong', cls: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/35' };
  }
  if (item.status === 'cancelled') {
    return { text: 'Đã hủy', cls: 'text-zinc-400 bg-zinc-500/15 border-zinc-500/30' };
  }
  return { text: 'Lỗi', cls: 'text-red-300 bg-red-500/15 border-red-500/40' };
}

function statusOrderRank(status: DriveQueueFileItem['status']): number {
  if (status === 'running') return 0;
  if (status === 'queued') return 1;
  if (status === 'error') return 2;
  return 3; // completed / cancelled
}

interface Props {
  onCancelAll?: () => void;
}

export function DriveQueuePanel({ onCancelAll }: Props) {
  const [snap, setSnap] = useState<DriveQueueSnapshot>(EMPTY_SNAPSHOT);
  const [open, setOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LS_OPEN_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [panelHeight, setPanelHeight] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem(LS_HEIGHT_KEY));
      if (Number.isFinite(n) && n >= MIN_HEIGHT && n <= MAX_HEIGHT) return n;
    } catch {
      // ignore
    }
    return 270;
  });
  const [filterTab, setFilterTab] = useState<QueueFilterTab>('all');
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(210);
  const listRef = useRef<HTMLDivElement | null>(null);

  const toggleOpen = useCallback((next?: boolean) => {
    setOpen((prev) => {
      const val = typeof next === 'boolean' ? next : !prev;
      try {
        localStorage.setItem(LS_OPEN_KEY, val ? '1' : '0');
      } catch {
        // ignore
      }
      return val;
    });
  }, []);

  useEffect(() => {
    let mounted = true;
    void window.frameBackup?.getDriveQueueSnapshot?.().then((initial) => {
      if (mounted && initial) setSnap(initial);
    });
    const unsub = window.frameBackup?.onDriveQueueSnapshot?.((next) => {
      if (mounted && next) setSnap(next);
    });
    const onExternalToggle = () => toggleOpen();
    window.addEventListener('tahy:toggle-drive-queue', onExternalToggle);
    return () => {
      mounted = false;
      unsub?.();
      window.removeEventListener('tahy:toggle-drive-queue', onExternalToggle);
    };
  }, [toggleOpen]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current;
    const update = () => setViewportH(el.clientHeight || 200);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, panelHeight]);

  const startDragResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = panelHeight;
    const onMove = (ev: MouseEvent) => {
      const delta = startY - ev.clientY;
      const clamped = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, startH + delta));
      setPanelHeight(clamped);
      try {
        localStorage.setItem(LS_HEIGHT_KEY, String(clamped));
      } catch {
        // ignore
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const filteredItems = useMemo(() => {
    const src = snap.items;
    if (filterTab === 'running') return src.filter((i) => i.status === 'running');
    if (filterTab === 'queued') return src.filter((i) => i.status === 'queued');
    if (filterTab === 'completed') return src.filter((i) => i.status === 'completed' || i.status === 'cancelled');
    if (filterTab === 'error') return src.filter((i) => i.status === 'error');
    // Trong tab Tất cả: Đang chạy -> Đang đợi -> Lỗi -> Hoàn tất
    const copy = src.slice();
    copy.sort((a, b) => statusOrderRank(a.status) - statusOrderRank(b.status));
    return copy;
  }, [snap.items, filterTab]);

  const totalCount = snap.items.length;
  const completedOrCancelledCount = useMemo(
    () => snap.items.filter((i) => i.status === 'completed' || i.status === 'cancelled').length,
    [snap.items]
  );

  // Virtualization math (60fps for 2,000+ rows)
  const totalContentHeight = filteredItems.length * ROW_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(viewportH / ROW_HEIGHT) + OVERSCAN * 2;
  const endIdx = Math.min(filteredItems.length, startIdx + visibleCount);
  const visibleSlice = filteredItems.slice(startIdx, endIdx);

  const etaStr = formatEta(snap.etaSeconds);
  const speedText = `${String(snap.overallSpeedMBs.toFixed(1)).replace('.', ',')} MB/s`;
  const isActive = snap.runningCount > 0 || snap.queuedCount > 0;

  return (
    <div className="mx-2.5 mb-2 shrink-0 rounded-xl border border-white/[0.09] bg-[#121215] shadow-lg overflow-hidden select-none">
      {/* Thanh kéo chỉnh chiều cao khi mở rộng */}
      {open && (
        <div
          onMouseDown={startDragResize}
          title="Kéo lên / xuống để chỉnh chiều cao bảng Hàng đợi"
          className="h-1.5 w-full cursor-row-resize bg-[#18181c] hover:bg-[#F05A1A]/60 transition flex items-center justify-center"
        >
          <div className="w-10 h-0.5 rounded-full bg-white/20" />
        </div>
      )}

      {/* Thanh tóm tắt gọn ở đáy (Bấm 1 chạm để Bật / Tắt bảng Hàng đợi) */}
      <div className="px-3 py-2 bg-[#0d0d10] flex items-center justify-between gap-2.5 flex-wrap">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => toggleOpen()}
            className={`h-8 px-3 rounded-lg text-xs font-bold border inline-flex items-center gap-1.5 shrink-0 transition ${
              open
                ? 'bg-[#F05A1A] border-orange-400 text-white shadow-sm shadow-orange-950/50'
                : 'bg-[#18181c] border-white/[0.1] text-zinc-200 hover:text-white hover:border-orange-500/50'
            }`}
            title="Bật / Tắt bảng Hàng đợi chi tiết từng file"
          >
            <span>📋 Hàng đợi</span>
            {totalCount > 0 && (
              <span className={`px-1.5 py-0.2 rounded-full text-[10.5px] ${open ? 'bg-black/25 text-white' : 'bg-[#F05A1A]/25 text-orange-300'}`}>
                {totalCount}
              </span>
            )}
            <span className="text-[10px] opacity-80">{open ? '▾' : '▴'}</span>
          </button>

          {/* Ô % · tốc độ bấm 1 chạm mở/đóng Hàng đợi */}
          <button
            type="button"
            onClick={() => toggleOpen()}
            title="Bấm để mở / thu gọn chi tiết từng file đang truyền"
            className="flex-1 min-w-[220px] h-8 px-3 rounded-lg bg-[#18181c] hover:bg-white/[0.06] border border-white/[0.07] flex items-center gap-2.5 text-left transition relative overflow-hidden"
          >
            {totalCount > 0 && (
              <div
                className="absolute inset-y-0 left-0 bg-[#F05A1A]/18 pointer-events-none transition-all duration-150"
                style={{ width: `${snap.overallPercent}%` }}
              />
            )}
            <span className="relative z-10 text-xs font-bold text-orange-300 shrink-0">
              ↑↓ {speedText}
            </span>
            <span className="relative z-10 text-xs font-extrabold text-white shrink-0">
              · {snap.overallPercent}%
            </span>
            <span className="relative z-10 text-[11.5px] font-semibold text-zinc-300 truncate">
              · Đang chạy <strong className="text-orange-300">{snap.runningCount}</strong> · Đợi{' '}
              <strong className="text-zinc-100">{snap.queuedCount}</strong>
              {snap.errorCount > 0 && (
                <>
                  {' '}
                  · <strong className="text-red-400">Lỗi {snap.errorCount}</strong>
                </>
              )}
              {etaStr ? ` · ${etaStr}` : ''}
              {snap.paused ? ' · (ĐANG TẠM DỪNG)' : ''}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <label className="h-8 px-2.5 rounded-lg bg-[#18181c] border border-white/[0.08] inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-zinc-300">
            <span>⚙️ Số luồng</span>
            <select
              value={snap.maxConcurrency}
              onChange={(e) => {
                const val = Number(e.target.value) || 6;
                void window.frameBackup?.setDriveQueueConcurrency?.(val).then((s) => s && setSnap(s));
              }}
              className="bg-[#09090b] text-orange-300 font-bold rounded px-1.5 py-0.5 border border-white/[0.1] outline-none cursor-pointer"
              title="Số luồng truyền song song cùng lúc (3–24 / Không giới hạn tự động)"
            >
              {[3, 6, 10, 15, 20].map((n) => (
                <option key={n} value={n}>
                  {n} luồng
                </option>
              ))}
              <option value={24}>Không giới hạn (Tự động)</option>
            </select>
          </label>

          {isActive && (
            <button
              type="button"
              onClick={() => {
                void window.frameBackup?.setDriveQueuePaused?.(!snap.paused).then((s) => s && setSnap(s));
              }}
              className={`h-8 px-2.5 rounded-lg text-xs font-bold border transition ${
                snap.paused
                  ? 'bg-emerald-500/20 border-emerald-500/45 text-emerald-200 hover:bg-emerald-500/30'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25'
              }`}
            >
              {snap.paused ? '▶ Tiếp tục' : '⏸ Tạm dừng'}
            </button>
          )}

          {snap.errorCount > 0 && (
            <button
              type="button"
              onClick={() => {
                void window.frameBackup?.retryDriveQueueErrors?.().then((s) => s && setSnap(s));
              }}
              className="h-8 px-2.5 rounded-lg text-xs font-bold bg-red-500/20 hover:bg-red-500/30 border border-red-500/45 text-red-200 transition"
            >
              ↻ Thử lại lỗi ({snap.errorCount})
            </button>
          )}

          {isActive && onCancelAll && (
            <button
              type="button"
              onClick={onCancelAll}
              className="h-8 px-2.5 rounded-lg text-xs font-bold bg-white/[0.06] hover:bg-red-500/25 border border-white/[0.1] hover:border-red-500/45 text-zinc-300 hover:text-red-200 transition"
              title="Dừng toàn bộ tiến trình đang chạy"
            >
              ⏹ Dừng
            </button>
          )}
        </div>
      </div>

      {/* Bảng chi tiết từng file khi Bật (Expanded) */}
      {open && (
        <div className="border-t border-white/[0.08] flex flex-col" style={{ height: `${panelHeight}px` }}>
          {/* Thanh lọc 5 tab + nút điều khiển */}
          <div className="px-3 py-1.5 bg-[#151519] border-b border-white/[0.07] flex items-center justify-between gap-2 flex-wrap shrink-0">
            <div className="flex items-center gap-1 flex-wrap">
              {(
                [
                  { id: 'all', label: `Tất cả (${totalCount})` },
                  { id: 'running', label: `Đang chạy (${snap.runningCount})` },
                  { id: 'queued', label: `Đang đợi (${snap.queuedCount})` },
                  { id: 'completed', label: `Hoàn tất (${snap.completedCount})` },
                  { id: 'error', label: `Lỗi (${snap.errorCount})` },
                ] as Array<{ id: QueueFilterTab; label: string }>
              ).map((t) => {
                const active = filterTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setFilterTab(t.id);
                      if (listRef.current) listRef.current.scrollTop = 0;
                      setScrollTop(0);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11.5px] font-bold transition border ${
                      active
                        ? 'bg-[#F05A1A] border-orange-400 text-white'
                        : 'bg-[#09090b]/70 border-white/[0.07] text-zinc-400 hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-[10.5px] font-bold text-emerald-300">
                Hiển thị: Tất cả (Full)
              </span>
              <button
                type="button"
                disabled={completedOrCancelledCount === 0}
                onClick={() => {
                  void window.frameBackup?.clearCompletedDriveQueue?.().then((s) => s && setSnap(s));
                }}
                className="px-2.5 py-1 rounded-lg text-[11.5px] font-semibold bg-white/[0.05] hover:bg-white/[0.1] disabled:opacity-35 border border-white/[0.08] text-zinc-300 transition"
              >
                🧹 Dọn đã xong
              </button>
              <button
                type="button"
                onClick={() => toggleOpen(false)}
                className="px-2.5 py-1 rounded-lg text-[11.5px] font-semibold bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.08] text-zinc-300 hover:text-white transition"
              >
                ✕ Thu gọn
              </button>
            </div>
          </div>

          {/* Virtualized 60fps File Rows */}
          <div
            ref={listRef}
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            className="flex-1 min-h-0 overflow-y-auto bg-[#09090b]"
          >
            {filteredItems.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-zinc-500 px-4 text-center">
                {totalCount === 0
                  ? 'Hàng đợi đang trống — khi bạn Tải lên (↑ Mac → Drive), Tải xuống (↓ Drive → Mac) hoặc Chép Drive ↔ Drive (⇄), từng file sẽ hiển thị trực tiếp tại đây.'
                  : 'Không có file nào trong bộ lọc này.'}
              </div>
            ) : (
              <div style={{ height: `${totalContentHeight}px`, position: 'relative' }}>
                {visibleSlice.map((item, localIdx) => {
                  const rowIndex = startIdx + localIdx;
                  const topPx = rowIndex * ROW_HEIGHT;
                  const dirMeta = formatDirectionIcon(item.direction);
                  const stMeta = formatStatusLabel(item);
                  const routeTooltip = `${item.name}\nNguồn: ${item.sourcePath}\nĐích: ${item.destPath}${
                    item.error ? `\nChi tiết: ${item.error}` : ''
                  }`;

                  return (
                    <div
                      key={item.id}
                      title={routeTooltip}
                      style={{
                        position: 'absolute',
                        top: `${topPx}px`,
                        left: 0,
                        right: 0,
                        height: `${ROW_HEIGHT}px`,
                      }}
                      className="px-3 border-b border-white/[0.05] hover:bg-white/[0.03] flex items-center gap-2.5 text-xs"
                    >
                      {/* Icon chiều truyền */}
                      <span
                        className={`w-6 h-6 rounded-md border flex items-center justify-center font-extrabold text-xs shrink-0 ${dirMeta.badgeClass}`}
                      >
                        {dirMeta.icon}
                      </span>

                      {/* Tên file + badge Đã nén + nguồn -> đích */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-zinc-100 truncate leading-tight">{item.name}</span>
                          {typeof item.originalBytes === 'number' &&
                            typeof item.compressedBytes === 'number' &&
                            item.originalBytes > 0 &&
                            item.compressedBytes > 0 && (
                              <span
                                className="px-1.5 py-0.2 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[10px] font-bold shrink-0 whitespace-nowrap"
                                title={`Đã nén từ ${formatBytes(item.originalBytes)} xuống còn ${formatBytes(item.compressedBytes)} trước khi tải lên Google Drive`}
                              >
                                Đã nén: {formatBytes(item.originalBytes).replace('.', ',')} → {formatBytes(item.compressedBytes).replace('.', ',')}
                              </span>
                            )}
                        </div>
                        <div className="text-[10.5px] text-zinc-500 truncate leading-tight">
                          {item.error ? (
                            <span className="text-red-400">{item.error}</span>
                          ) : (
                            <>
                              {item.sourcePath} <span className="text-orange-400">→</span> {item.destPath}
                            </>
                          )}
                        </div>
                      </div>

                      {/* Đã truyền / tổng dung lượng */}
                      <div className="w-[142px] text-right font-mono text-[11px] text-zinc-300 shrink-0 hidden sm:block">
                        {formatBytes(item.doneBytes)} / {formatBytes(item.totalBytes)}
                      </div>

                      {/* Thanh % */}
                      <div className="w-[116px] shrink-0 flex items-center gap-1.5">
                        <div className="flex-1 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                          <div
                            className={`h-full transition-all duration-150 ${
                              item.status === 'completed'
                                ? 'bg-emerald-500'
                                : item.status === 'error'
                                ? 'bg-red-500'
                                : 'bg-[#F05A1A]'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, item.percent))}%` }}
                          />
                        </div>
                        <span className="w-8 text-right font-mono text-[10.5px] font-bold text-zinc-200">
                          {item.percent}%
                        </span>
                      </div>

                      {/* Tốc độ riêng MB/s */}
                      <div className="w-[74px] text-right font-mono text-[11px] text-orange-300 font-semibold shrink-0">
                        {item.status === 'running' && item.speedMBs > 0
                          ? `${String(item.speedMBs.toFixed(1)).replace('.', ',')} MB/s`
                          : '—'}
                      </div>

                      {/* Trạng thái */}
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[10.5px] font-bold shrink-0 ${stMeta.cls}`}
                      >
                        {stMeta.text}
                      </span>

                      {/* Nút Thử lại hoặc Hủy từng file */}
                      <div className="w-[62px] flex items-center justify-end shrink-0">
                        {(item.status === 'running' || item.status === 'queued') && (
                          <button
                            type="button"
                            onClick={() => {
                              void window.frameBackup?.cancelDriveQueueItem?.(item.id).then((s) => s && setSnap(s));
                            }}
                            title="Hủy file này"
                            className="w-6 h-6 rounded-md bg-white/[0.05] hover:bg-red-500/25 border border-white/[0.08] hover:border-red-500/45 text-zinc-400 hover:text-red-200 flex items-center justify-center font-bold transition"
                          >
                            ✕
                          </button>
                        )}
                        {item.canRetry && (item.status === 'error' || item.status === 'cancelled') && (
                          <button
                            type="button"
                            onClick={() => {
                              void window.frameBackup?.retryDriveQueueErrors?.(item.id).then((s) => s && setSnap(s));
                            }}
                            title="Thử lại file này"
                            className="px-2 py-0.5 rounded-md bg-[#F05A1A]/20 hover:bg-[#F05A1A] border border-orange-500/45 text-orange-200 hover:text-white text-[10.5px] font-bold transition"
                          >
                            Thử lại
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
