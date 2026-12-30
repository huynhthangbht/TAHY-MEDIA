import { FolderOpen, HardDrive, Palette, PanelRightClose, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getMediaInfo } from '../../lib/mediaStore';
import { isSidecarFile } from '../../lib/sidecar';
import { formatElapsedDuration } from '../../lib/time';
import type { ListCommand } from '../../hooks/useExplorerList';
import { useFilePane, usePaneUi } from '../../hooks/useFilePane';
import type { FolderNav } from '../../hooks/useFolderNav';
import { useTreePref } from '../../hooks/useTreePref';
import { useRowSelection } from '../../hooks/useRowSelection';
import type { DragType } from '../../lib/dragData';
import { buildFileMenu, type FileMenuActions } from '../../lib/fileMenu';
import { formatBytes, type DriveInfo, type FileEntry } from '../../types/framebackup';
import { FilePaneView, type MinSizeFilterValue, type StarColorFilter, type TypeFilterValue } from '../files/FilePaneView';
import { buildPathMenu, openContextMenu, type PathMenuActions } from '../../lib/globalMenu';
import { FolderTree } from '../files/FolderTree';
import { NavToolbar } from '../files/NavToolbar';
import { ColumnFooter, ColumnHeader, DropOverlay, DriveUsageRow, EmptyState } from '../layout/ColumnParts';

const LOW_SPACE_WARN_BYTES = 50 * 1024 * 1024 * 1024; // 50 GB

interface DriveColumnProps {
  index: 2 | 3;
  style: React.CSSProperties;
  expanded: boolean;
  onToggleExpand: () => void;
  /** Thư mục đang mở + lịch sử Lùi / Tiến / Lên. */
  nav: FolderNav;
  drives: DriveInfo[];
  files: FileEntry[];
  driveInfo: DriveInfo | undefined;
  insufficient: boolean;
  isDragOver: boolean;
  dragCount: number;
  dropHandlers: Pick<React.HTMLAttributes<HTMLElement>, 'onDragEnter' | 'onDragOver' | 'onDragLeave' | 'onDrop'>;
  onRefresh: () => void;
  onPickFolder: () => void;
  /** Phím tắt Ctrl+C / Ctrl+V / Ctrl+Shift+N / F2 / Alt+Enter. */
  onCommand: (cmd: ListCommand, targets: string[], focused: FileEntry | null) => void;
  /** Chuột phải trên ổ đĩa / cây thư mục / thanh địa chỉ. */
  pathActions?: PathMenuActions;
  menuActions: Omit<FileMenuActions, 'selectAll' | 'clear'>;
  /** Báo vùng chọn lên khu vực thẻ (dùng cho nút ➔ và kéo thả). */
  onSelectedChange?: (selected: Set<string>) => void;
  /** Kéo file từ cột này sang cột kế (chỉ Ổ 1). */
  dragType?: DragType;
  /** Dải thông tin dưới thanh đường dẫn (đích chép, cảnh báo lồng thư mục...). */
  infoStrip?: ReactNode;
  footerRight: ReactNode;
  /** mở cửa sổ lọc ảnh RAW & xuất .xmp chuẩn Lightroom (chỉ hiện ở Ổ 1). */
  onOpenCull?: (dirPath: string) => void;
  onOpenLut?: (dirPath: string) => void;
  /** v1.2.1: Lọc theo danh sách tên/mã khách gửi (Cột 2). */
  onOpenClientFilter?: () => void;
  clientFilterCount?: number;
  onClearClientFilter?: () => void;
  externalSelected?: Set<string> | null;
  onExternalSelectedApplied?: () => void;
  /** v1.3.0: Up lẻ 1 file từ nút hover trên lưới Cột 2. */
  onQuickUploadOne?: (entry: FileEntry) => void;
  /** v1.1.1: thu gọn Cột 3 (Ổ 2) thành thanh dọc mảnh ~30px. */
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  /** v1.2.0: Show gần đây, Quick Look Space, ref ô tìm kiếm, badge đã upload Drive. */
  recentDirs?: string[];
  onQuickLook?: (entry: FileEntry) => void;
  searchInputRef?: React.RefObject<HTMLInputElement>;
  uploadedPaths?: Set<string>;
  /** Tiêu đề tùy chỉnh (vd "Ổ 1", "Ổ 2", "Ổ 3" khi đang ở tab DRIVE). */
  customTitle?: string;
  /** true khi đang ở tab DRIVE: ẩn thanh 3 nút Delog hàng loạt / Lọc RAW / Lọc mã khách gửi. */
  hideMediaToolsBar?: boolean;
  /** v1.8.2: Thư mục vừa copy xong trên ổ này (nếu có -> nút Mở Finder mở thẳng thư mục đó, chưa có -> mở thư mục đang đứng). */
  lastCopiedDir?: string;
}

const listDir = (p: string) => window.frameBackup?.listDirectory(p) ?? Promise.resolve([]);
const scanDir = (p: string) => window.frameBackup?.scanRecursive(p) ?? Promise.resolve([]);

/** Cột 2 (Ổ 1 – Làm việc) và Cột 3 (Ổ 2 – Sao lưu): duyệt kiểu Explorer, cây / phẳng, nhận file thả vào. */
export function DriveColumn(props: DriveColumnProps) {
  const { index, nav, files } = props;
  const path = nav.path;
  const isD1 = index === 2;
  const [treePref, setTreePref] = useTreePref(isD1 ? 'fb_pane_d1' : 'fb_pane_d2');
  const showTree = treePref ?? props.expanded;
  const ui = usePaneUi(isD1 ? 'fb_pane_d1' : 'fb_pane_d2', 'tree');
  const [starColorFilter, setStarColorFilter] = useState<StarColorFilter>({
    rating: null,
    mode: 'gte',
    label: '',
    hidePairedJpg: false,
  });
  const [typeFilter, setTypeFilter] = useState<TypeFilterValue>('all');
  const [minSizeFilter, setMinSizeFilter] = useState<MinSizeFilterValue>(0);

  // Phát hiện cặp RAW + JPG trùng tên gốc trong thư mục
  const { rawStems, pairedJpgStems } = useMemo(() => {
    const rStems = new Set<string>();
    const jStems = new Set<string>();
    for (const f of files) {
      if (f.isDirectory) continue;
      const stem = f.name.replace(/\.[^.]+$/, '').toLowerCase();
      if (f.mediaType === 'raw') rStems.add(stem);
      else if (f.mediaType === 'photo' && /^\.(jpe?g)$/i.test(f.extension)) jStems.add(stem);
    }
    const paired = new Set<string>();
    for (const s of rStems) {
      if (jStems.has(s)) paired.add(s);
    }
    return { rawStems: rStems, pairedJpgStems: paired };
  }, [files]);

  const starFilteredFiles = useMemo(() => {
    return files.filter((f) => {
      // Lọc loại (Type)
      if (typeFilter !== 'all') {
        if (typeFilter === 'folder' && !f.isDirectory) return false;
        if (typeFilter !== 'folder' && (f.isDirectory || f.mediaType !== typeFilter)) return false;
      }
      // Lọc dung lượng tối thiểu (Size)
      if (minSizeFilter > 0 && !f.isDirectory && f.sizeBytes < minSizeFilter) return false;

      if (!isD1) return true;
      if (f.isDirectory) return true;

      // Ẩn JPG trùng tên với RAW khi bật chế độ hoặc đang lọc sao/màu
      const activeRatingOrColor = starColorFilter.rating !== null || Boolean(starColorFilter.label);
      if ((starColorFilter.hidePairedJpg || activeRatingOrColor) && f.mediaType === 'photo' && /^\.(jpe?g)$/i.test(f.extension)) {
        const stem = f.name.replace(/\.[^.]+$/, '').toLowerCase();
        if (rawStems.has(stem)) return false;
      }

      // Lọc số sao (0..5★ theo = hoặc ≥)
      if (starColorFilter.rating !== null) {
        const r = f.xmpRating ?? 0;
        if (starColorFilter.rating === 0) {
          if (r !== 0) return false;
        } else if (starColorFilter.mode === 'eq') {
          if (r !== starColorFilter.rating) return false;
        } else {
          if (r < starColorFilter.rating) return false;
        }
      }

      // Lọc nhãn màu Lightroom
      if (starColorFilter.label && f.xmpLabel !== starColorFilter.label) return false;
      return true;
    });
  }, [isD1, files, starColorFilter, typeFilter, minSizeFilter, rawStems]);

  useEffect(() => {
    setStarColorFilter((prev) => ({ ...prev, rating: null, label: '' }));
    setTypeFilter('all');
    setMinSizeFilter(0);
  }, [path]);
  const loadChildren = useCallback((p: string) => listDir(p), []);
  const loadFlat = useCallback((p: string) => scanDir(p), []);
  const pane = useFilePane({
    kind: 'lazy',
    items: starFilteredFiles,
    mode: ui.mode,
    query: ui.query,
    sort: ui.sort,
    rootPath: path,
    loadChildren,
    loadFlat,
    hideSidecar: ui.view.hideSidecar,
    groupBy: ui.view.groupBy,
    cameraFilter: ui.cameraFilter,
  });
  const selection = useRowSelection(pane.visibleItems);
  const { onSelectedChange } = props;

  // Đổi thư mục đang xem => bỏ chọn (giống Explorer)
  useEffect(() => {
    selection.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  useEffect(() => {
    onSelectedChange?.(selection.selected);
  }, [selection.selected, onSelectedChange]);

  const tone = isD1 ? 'blue' : 'emerald';
  const selectedCount = selection.selected.size;
  // v1.3.0 + v1.4.0: Thống kê nhanh 1 dòng ở chân Cột 2 (cập nhật ngay khi lọc sao & bỏ qua sidecar .xmp/.xml)
  const footerStats = useMemo(() => {
    const visible = starFilteredFiles.filter((f) => !ui.view.hideSidecar || !isSidecarFile(f));
    const selList = selectedCount > 0 ? visible.filter((f) => selection.selected.has(f.fullPath)) : [];
    const selBytes = selList.reduce((acc, f) => acc + f.sizeBytes, 0);
    let photos = 0;
    let videos = 0;
    let totalBytes = 0;
    let totalDurSec = 0;
    for (const f of visible) {
      if (f.isDirectory) continue;
      totalBytes += f.sizeBytes;
      if (f.mediaType === 'video') {
        videos += 1;
        totalDurSec += getMediaInfo(f.fullPath)?.durationSec ?? 0;
      } else if (f.mediaType === 'photo' || f.mediaType === 'raw') {
        photos += 1;
      }
    }
    return {
      visibleCount: visible.length,
      fileCount: visible.filter((f) => !f.isDirectory).length,
      photos,
      videos,
      totalBytes,
      totalDurSec,
      selBytes,
    };
  }, [starFilteredFiles, ui.view.hideSidecar, selectedCount, selection.selected]);
  const lowSpace = Boolean(props.driveInfo && (props.insufficient || props.driveInfo.freeBytes < LOW_SPACE_WARN_BYTES));
  const xmpStems = useMemo(() => {
    const s = new Set<string>();
    for (const f of files) {
      if (!f.isDirectory && f.extension.toLowerCase() === '.xmp') {
        s.add(f.name.replace(/\.[^.]+$/, '').toLowerCase());
      }
    }
    return s;
  }, [files]);

  // v1.4.1: Cột 3 (Ổ 2) khi tắt sẽ ẩn hoàn toàn (không hiện thanh dọc mảnh tránh bấm nhầm)
  if (!isD1 && props.collapsed) {
    return null;
  }

  return (
    <section
      {...props.dropHandlers}
      onMouseUp={(e) => {
        // Nút Back / Forward bên hông chuột
        if (e.button === 3) nav.back();
        else if (e.button === 4) nav.forward();
      }}
      style={props.style}
      className={`relative flex flex-col min-w-[160px] bg-[#121215] border rounded-2xl shadow-[0_12px_32px_rgba(0,0,0,0.45)] overflow-hidden ${
        props.isDragOver
          ? 'border-2 border-[#F05A1A] ring-2 ring-orange-500/40'
          : props.expanded
          ? 'border-orange-500/60'
          : 'border-white/[0.08]'
      }`}
    >
      {props.isDragOver && (
        <DropOverlay
          tone={tone}
          title={
            isD1
              ? `Thả vào đây để Copy ${props.dragCount || 1} file sang Ổ 1`
              : `Thả vào đây để Sao lưu ${props.dragCount || 1} mục sang Ổ 2`
          }
        />
      )}
      <ColumnHeader
        index={index}
        title={props.customTitle || (isD1 ? 'Ổ 1 (LÀM VIỆC)' : 'Ổ 2 (SAO LƯU)')}
        tone={tone}
        expanded={props.expanded}
        onToggleExpand={props.onToggleExpand}
        actions={
          <div className="flex items-center gap-1">
            {(props.lastCopiedDir || path) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const target = props.lastCopiedDir || path;
                  if (target) void window.frameBackup?.openPath(target);
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#18181c] hover:bg-[#F05A1A]/20 border border-white/[0.1] hover:border-[#F05A1A]/50 text-[10.5px] font-semibold text-zinc-200 hover:text-orange-200 transition"
                title={
                  props.lastCopiedDir
                    ? `Mở thư mục vừa copy trên Finder: ${props.lastCopiedDir}`
                    : `Mở thư mục hiện tại trên Finder: ${path}`
                }
              >
                <FolderOpen className="w-3 h-3 text-[#F05A1A]" />
                <span>Mở Finder</span>
              </button>
            )}
            {!isD1 && props.onToggleCollapse && (
              <button
                type="button"
                onClick={props.onToggleCollapse}
                className="p-1 rounded bg-[#23232a] hover:bg-[#2e2e38] text-zinc-400 hover:text-emerald-300 transition"
                title="Thu gọn Cột 3 (Ổ 2) thành thanh dọc mảnh để mở rộng Ổ 1 & Google Drive"
              >
                <PanelRightClose className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        }
      >
        <div
          onContextMenu={(e) =>
            props.pathActions &&
            props.driveInfo &&
            openContextMenu(
              e,
              buildPathMenu(props.driveInfo.mountPath, 'drive', props.pathActions, {
                removable: props.driveInfo.isRemovable,
              })
            )
          }
          title="Chuột phải: Open, New folder, Properties..."
        >
          <DriveUsageRow
            tone={tone}
            insufficient={lowSpace}
            usedPercent={props.driveInfo?.usedPercent ?? 0}
            text={
              props.driveInfo
                ? props.insufficient
                  ? `⛔ KHÔNG ĐỦ CHỖ! Còn ${formatBytes(props.driveInfo.freeBytes)}`
                  : props.driveInfo.freeBytes < LOW_SPACE_WARN_BYTES
                  ? `⚠️ SẮP ĐẦY • ${props.driveInfo.label} còn ${formatBytes(props.driveInfo.freeBytes)}`
                  : `${props.driveInfo.label} • Trống ${formatBytes(props.driveInfo.freeBytes)}`
                : isD1
                ? 'Chọn thư mục Ổ 1 (NVMe/SSD)'
                : 'Chọn thư mục Ổ 2 (HDD/SSD Backup)'
            }
          />
        </div>
      </ColumnHeader>

      {/* Thanh công cụ gọn trên tab COPY: chỉ giữ Delog hàng loạt (Lọc ảnh & Lọc mã khách đã chuyển sang tab LỌC ẢNH & GỬI KHÁCH) */}
      {isD1 && !props.hideMediaToolsBar && props.onOpenLut && (
        <div className="px-2.5 py-2 border-b border-white/[0.06] shrink-0">
          <div className="bg-[#18181c] p-1 rounded-xl border border-white/[0.08] flex items-center gap-1">
            <button
              type="button"
              onClick={() => props.onOpenLut!(path || '')}
              title="Áp LUT .cube hàng loạt & xuất video chất lượng gốc vào 00_DELOG (Cmd/Ctrl+L)"
              className="flex-1 h-7 inline-flex items-center justify-center gap-1.5 px-2.5 rounded-lg hover:bg-orange-500/15 text-zinc-200 hover:text-white text-[11px] font-bold transition whitespace-nowrap"
            >
              <Palette className="w-3.5 h-3.5 text-orange-400 shrink-0" />
              Delog hàng loạt
            </button>
          </div>
        </div>
      )}

      {isD1 && props.clientFilterCount !== undefined && props.clientFilterCount > 0 && props.onClearClientFilter && (
        <div className="px-2 py-1 bg-orange-500/15 border-b border-orange-400/40 flex items-center justify-between gap-2 text-[11px] text-orange-100 shrink-0">
          <span className="font-semibold truncate">
            Đang lọc theo danh sách khách ({props.clientFilterCount} file)
          </span>
          <button
            type="button"
            onClick={props.onClearClientFilter}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-orange-600/40 hover:bg-orange-600/70 text-white text-[10px] font-bold shrink-0"
          >
            <X className="w-3 h-3" /> Xóa lọc
          </button>
        </div>
      )}

      <NavToolbar
        pathActions={props.pathActions}
        nav={nav}
        drives={props.drives}
        treeOpen={showTree}
        onToggleTree={() => setTreePref(!showTree)}
        onRefresh={props.onRefresh}
        onPickFolder={props.onPickFolder}
        placeholder={isD1 ? 'Chọn thư mục Ổ 1 (vd. SSD 2T / Show)' : 'Chọn thư mục Ổ 2 (vd. HDD Backup)'}
        recentDirs={isD1 ? props.recentDirs : undefined}
      />

      {props.infoStrip}

      <div className="flex-1 min-h-0 flex">
        {showTree && (
          <div className="w-[38%] max-w-[230px] min-w-[120px] border-r border-[#1e3a40] bg-[#0a1719] shrink-0">
            <FolderTree currentPath={path} drives={props.drives} onNavigate={nav.go} pathActions={props.pathActions} />
          </div>
        )}
        <div className="flex-1 min-w-0 flex flex-col">
          <FilePaneView
            rows={pane.rows}
            visibleItems={pane.visibleItems}
            selection={selection}
            onToggleExpand={pane.toggleExpand}
            mode={ui.mode}
            onModeChange={ui.setMode}
            query={ui.query}
            onQueryChange={ui.setQuery}
            sort={ui.sort}
            onSortChange={ui.setSort}
            view={ui.view}
            onViewChange={ui.setView}
            groups={pane.groups}
            cameraFilter={ui.cameraFilter}
            onCameraFilterChange={ui.setCameraFilter}
            searchInputRef={props.searchInputRef}
            uploadedPaths={props.uploadedPaths}
            xmpStems={xmpStems}
            onQuickLook={props.onQuickLook}
            starColorFilter={isD1 ? starColorFilter : undefined}
            onStarColorFilterChange={isD1 ? setStarColorFilter : undefined}
            typeFilter={typeFilter}
            onTypeFilterChange={setTypeFilter}
            minSizeFilter={minSizeFilter}
            onMinSizeFilterChange={setMinSizeFilter}
            pairedJpgStems={pairedJpgStems}
            onQuickUploadOne={isD1 ? props.onQuickUploadOne : undefined}
            externalSelected={props.externalSelected}
            onExternalSelectedApplied={props.onExternalSelectedApplied}
            onOpen={props.menuActions.open}
            onGoUp={nav.canUp ? nav.up : undefined}
            onCommand={(cmd, targets, focused) => {
              if (cmd === 'back') nav.back();
              else if (cmd === 'forward') nav.forward();
              else if (cmd === 'refresh') props.onRefresh();
              else props.onCommand(cmd, targets, focused);
            }}
            buildMenu={(targets, file) =>
              buildFileMenu(targets, file, { ...props.menuActions, selectAll: selection.selectAll, clear: selection.clear })
            }
            tone={isD1 ? 'emerald' : 'teal'}
            dragType={props.dragType}
            nameHeader={isD1 ? 'Tên (Kéo sang Ổ 2)' : 'Tên (Kéo sang Drive)'}
            flatLoading={pane.flatLoading}
            empty={
              <EmptyState
                icon={HardDrive}
                title={path ? 'Thư mục trống' : isD1 ? 'Chưa chọn thư mục Ổ 1' : 'Chưa chọn thư mục Ổ 2'}
                hint={
                  path
                    ? 'Chuột phải để Dán hoặc tạo Thư mục mới'
                    : 'Chọn ổ ở nút 💻 › trên thanh địa chỉ hoặc mở cây thư mục'
                }
              />
            }
          />
        </div>
      </div>

      <ColumnFooter alignCenter>
        <span className="truncate">
          {selectedCount > 0 ? (
            <strong className={isD1 ? 'text-orange-300' : 'text-emerald-300'}>
              Đã chọn: {selectedCount} mục ({formatBytes(footerStats.selBytes)})
            </strong>
          ) : isD1 && footerStats.fileCount > 0 ? (
            (() => {
              const parts: string[] = [];
              if (footerStats.photos > 0) parts.push(`${footerStats.photos} ảnh`);
              if (footerStats.videos > 0) parts.push(`${footerStats.videos} video`);
              if (parts.length === 0) parts.push(`${footerStats.fileCount} file`);
              if (footerStats.totalBytes > 0) parts.push(formatBytes(footerStats.totalBytes));
              if (footerStats.totalDurSec > 0) parts.push(formatElapsedDuration(footerStats.totalDurSec * 1000));
              return parts.join(' · ');
            })()
          ) : (
            `${footerStats.visibleCount} mục${footerStats.fileCount !== footerStats.visibleCount ? ` (${footerStats.fileCount} file)` : ''}`
          )}
        </span>
        <div className="flex items-center gap-2">
          {isD1 && (
            <label className="inline-flex items-center gap-1 text-[10px] text-teal-200/70" title="Thu phóng kích thước ô Thumbnail (S — M — L)">
              <span>S</span>
              <input
                type="range"
                min={84}
                max={220}
                step={12}
                value={ui.view.iconSize}
                onChange={(e) => {
                  const iconSize = Number(e.target.value);
                  ui.setView({ layout: 'icons', iconSize });
                }}
                className="w-16 accent-orange-500 h-1 cursor-pointer"
              />
              <span>L</span>
            </label>
          )}
          {props.footerRight}
        </div>
      </ColumnFooter>
    </section>
  );
}
