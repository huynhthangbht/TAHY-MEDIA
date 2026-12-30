import { useCallback, useEffect, useRef, useState } from 'react';
import { loadSavedFlag, loadSavedJson, loadSavedNumber, loadSavedString, saveToStorage, STORAGE_KEYS } from '../lib/storage';

export type ColWeights = [number, number, number, number];
export type ColumnIndex = 1 | 2 | 3 | 4;
export type ViewMode = 'full' | 'cull' | 'd1-drive' | 'client';

export const DEFAULT_COL_WEIGHTS: ColWeights = [25, 25, 25, 25];
export const DEFAULT_BOTTOM_HEIGHT = 195;
const MIN_COL_PCT = 12;
const BOTTOM_MIN = 155;
const BOTTOM_MAX = 480;

const isColWeights = (v: unknown): v is ColWeights =>
  Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number' && n >= 10);

/** Kéo chuột toàn cửa sổ: đổi con trỏ, gọi onMove, tự gỡ listener khi nhả chuột. */
function trackPointerDrag(cursor: 'col-resize' | 'row-resize', onMove: (ev: MouseEvent) => void) {
  document.body.style.cursor = cursor;
  const onUp = () => {
    document.body.style.cursor = '';
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

/** Bố cục 4 cột co giãn + chế độ màn hình Đầy đủ / Ổ 1 ↔ Drive + thu gọn Cột 1 & Cột 3 + khung tiến trình phía dưới. */
export function useColumnLayout() {
  const [expandedCol, setExpandedCol] = useState<number | null>(null);
  const [colWeights, setColWeights] = useState<ColWeights>(() =>
    loadSavedJson(STORAGE_KEYS.colWeights, isColWeights, () => [...DEFAULT_COL_WEIGHTS])
  );
  const [bottomHeight, setBottomHeight] = useState<number>(() =>
    loadSavedNumber(STORAGE_KEYS.bottomHeight, DEFAULT_BOTTOM_HEIGHT, BOTTOM_MIN, BOTTOM_MAX)
  );
  const [viewMode, setViewModeState] = useState<ViewMode>(() => {
    const saved = loadSavedString(STORAGE_KEYS.viewMode, 'full');
    return saved === 'cull' || saved === 'd1-drive' || saved === 'client' ? saved : 'full';
  });
  const [inspectorOpen, setInspectorOpenState] = useState<boolean>(() =>
    loadSavedFlag(STORAGE_KEYS.cinemaInspectorOpen, true)
  );
  const [cardCollapsed, setCardCollapsedState] = useState<boolean>(() =>
    loadSavedFlag(STORAGE_KEYS.cardCollapsed, false)
  );
  // v1.4.2: Cột 3 (Ổ 2) mặc định ẩn hoàn toàn, chỉ hiện khi bấm nút `• Ổ 2` hoặc Cmd/Ctrl+2
  const [drive2Collapsed, setDrive2CollapsedState] = useState<boolean>(() =>
    loadSavedFlag(STORAGE_KEYS.drive2Collapsed, true)
  );
  const workspaceRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    saveToStorage({ [STORAGE_KEYS.colWeights]: colWeights });
  }, [colWeights]);

  useEffect(() => {
    saveToStorage({ [STORAGE_KEYS.bottomHeight]: bottomHeight });
  }, [bottomHeight]);

  const setViewMode = useCallback((mode: ViewMode) => {
    setViewModeState(mode);
    setExpandedCol(null);
    saveToStorage({ [STORAGE_KEYS.viewMode]: mode });
  }, []);

  const toggleInspector = useCallback(() => {
    setInspectorOpenState((prev) => {
      const next = !prev;
      saveToStorage({ [STORAGE_KEYS.cinemaInspectorOpen]: next });
      return next;
    });
  }, []);

  const setCardCollapsed = useCallback((collapsed: boolean) => {
    setCardCollapsedState(collapsed);
    if (collapsed) {
      setExpandedCol((prev) => (prev === 1 ? null : prev));
    }
    saveToStorage({ [STORAGE_KEYS.cardCollapsed]: collapsed });
  }, []);

  const toggleCardCollapsed = useCallback(() => {
    setCardCollapsedState((prev) => {
      const next = !prev;
      if (next) setExpandedCol((cur) => (cur === 1 ? null : cur));
      saveToStorage({ [STORAGE_KEYS.cardCollapsed]: next });
      return next;
    });
  }, []);

  const setDrive2Collapsed = useCallback((collapsed: boolean) => {
    setDrive2CollapsedState(collapsed);
    if (collapsed) {
      setExpandedCol((prev) => (prev === 3 ? null : prev));
    }
    saveToStorage({ [STORAGE_KEYS.drive2Collapsed]: collapsed });
  }, []);

  const toggleDrive2Collapsed = useCallback(() => {
    setDrive2CollapsedState((prev) => {
      const next = !prev;
      if (next) setExpandedCol((cur) => (cur === 3 ? null : cur));
      saveToStorage({ [STORAGE_KEYS.drive2Collapsed]: next });
      return next;
    });
  }, []);

  const startHorizontalResize = (dividerIndex: 0 | 1 | 2, e: React.MouseEvent) => {
    e.preventDefault();
    const container = workspaceRef.current;
    if (!container) return;
    const totalWidth = container.getBoundingClientRect().width;
    if (totalWidth <= 0) return;

    if (cardCollapsed && dividerIndex === 0) {
      setCardCollapsed(false);
    }
    // v1.4.2: Khóa bấm nhầm Cột 3 (Ổ 2) — KHÔNG tự bung khi kéo thanh chia; chỉ mở qua nút `• Ổ 2` hoặc Cmd/Ctrl+2

    const startX = e.clientX;
    const startWeights: ColWeights = [...colWeights];
    setExpandedCol(null);

    trackPointerDrag('col-resize', (ev) => {
      const deltaPct = ((ev.clientX - startX) / totalWidth) * 100;
      const pairSum = startWeights[dividerIndex] + startWeights[dividerIndex + 1];
      const nextLeft = Math.min(pairSum - MIN_COL_PCT, Math.max(MIN_COL_PCT, startWeights[dividerIndex] + deltaPct));
      const nextRight = pairSum - nextLeft;
      const next: ColWeights = [...startWeights];
      next[dividerIndex] = Number(nextLeft.toFixed(2));
      next[dividerIndex + 1] = Number(nextRight.toFixed(2));
      setColWeights(next);
    });
  };

  const startVerticalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = bottomHeight;
    trackPointerDrag('row-resize', (ev) => {
      const deltaY = startY - ev.clientY;
      setBottomHeight(Math.max(BOTTOM_MIN, Math.min(BOTTOM_MAX, Math.round(startHeight + deltaY))));
    });
  };

  /** Chia đều 4 cột. */
  const resetColumns = () => {
    setExpandedCol(null);
    setColWeights([...DEFAULT_COL_WEIGHTS]);
  };

  /** Phóng to 1 cột (46%) / bấm lần nữa để chia đều. */
  const toggleExpandCol = (colIndex: ColumnIndex) => {
    if (colIndex === 1 && cardCollapsed) setCardCollapsed(false);
    if (colIndex === 3 && drive2Collapsed) setDrive2Collapsed(false);
    if (expandedCol === colIndex) {
      resetColumns();
    } else {
      setExpandedCol(colIndex);
      const next: ColWeights = [18, 18, 18, 18];
      next[colIndex - 1] = 46;
      setColWeights(next);
    }
  };

  const resetBottomHeight = () => setBottomHeight(DEFAULT_BOTTOM_HEIGHT);

  /** style flex cho cột thứ `colIndex` (1–4). Hỗ trợ chế độ `full` (COPY) và `d1-drive` (DRIVE 50/50). */
  const columnStyle = (colIndex: ColumnIndex): React.CSSProperties => {
    if (viewMode === 'd1-drive') {
      if (colIndex === 1 || colIndex === 3) return { display: 'none' };
      return { flexBasis: '50%', flexGrow: 1, flexShrink: 1 };
    }
    if (colIndex === 1 && cardCollapsed) {
      return { flexBasis: '30px', flexGrow: 0, flexShrink: 0, width: '30px' };
    }
    if (colIndex === 3 && drive2Collapsed) {
      return { display: 'none' };
    }
    let w = colWeights[colIndex - 1];
    if (cardCollapsed && (colIndex === 2 || colIndex === 4)) {
      w += colWeights[0] / 2;
    }
    if (drive2Collapsed && (colIndex === 2 || colIndex === 4)) {
      w += colWeights[2] / 2;
    }
    return { flexBasis: `${w}%`, flexGrow: w, flexShrink: 1 };
  };

  return {
    workspaceRef,
    expandedCol,
    bottomHeight,
    viewMode,
    setViewMode,
    inspectorOpen,
    toggleInspector,
    cardCollapsed,
    setCardCollapsed,
    toggleCardCollapsed,
    drive2Collapsed,
    setDrive2Collapsed,
    toggleDrive2Collapsed,
    startHorizontalResize,
    startVerticalResize,
    resetColumns,
    toggleExpandCol,
    resetBottomHeight,
    columnStyle,
  };
}
