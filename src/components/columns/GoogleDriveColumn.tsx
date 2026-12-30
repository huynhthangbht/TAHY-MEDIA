import { Check, Copy, Download, ExternalLink, FolderPlus, LayoutGrid, Link2, List, LogIn, RefreshCw, Search, Send, Share2, Star, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { driveFolderWebLink, formatBytes, type DriveAccountId, type DriveAuthStatus, type DriveFolderCheckResult, type DriveRemoteFile } from '../../types/framebackup';
import { openContextMenu } from '../../lib/globalMenu';
import { DriveFolderBrowser } from '../DriveFolderBrowser';
import { FileIcon, remoteFileMediaType } from '../FileIcon';
import { ColumnFooter, ColumnHeader, DropOverlay, InfoStrip, NavBar } from '../layout/ColumnParts';

interface GoogleDriveColumnProps {
  /** v2.5.15: Keep-Alive — khóa Space Quick-Look khi tab DRIVE đang ẩn */
  isActive?: boolean;
  style: React.CSSProperties;
  expanded: boolean;
  onToggleExpand: () => void;
  driveAuth: DriveAuthStatus;
  /** v1.4.2: danh sách tài khoản Google Drive đã đăng nhập & tài khoản đang chọn cho Cột 4. */
  driveAccounts?: DriveAuthStatus[];
  selectedAccountId?: DriveAccountId;
  onSelectAccount?: (accountId: DriveAccountId) => void;
  driveLink: string;
  parsedFolderId: string | null;
  folderCheck: DriveFolderCheckResult | null;
  checkingLink: boolean;
  skipReport?: boolean;
  onOpenAuth: () => void;
  onQuickDownload?: (file: { id: string; name: string }) => void;
  onOpenShare?: (urlOrId: string, name?: string) => void;
  /** v1.8.3: Bấm 1 phát nhảy sang tab LỌC ẢNH và mở đúng thư mục Google Drive đang đứng. */
  onOpenDriveCull?: (accountId: DriveAccountId, folderId: string, folderName?: string) => void;
  onDriveLinkChange: (value: string) => void;
  onCheckLink: () => void;
  onRefresh: () => void;
  picking?: boolean;
  isDragOver?: boolean;
  dragCount?: number;
  dropHandlers?: Pick<React.HTMLAttributes<HTMLElement>, 'onDragEnter' | 'onDragOver' | 'onDragLeave' | 'onDrop'>;
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Số mục đang nằm trong clipboard nội bộ sẵn sàng Dán (Upload) vào thư mục Drive đang mở. */
  pasteCount?: number;
  pasteDisabled?: boolean;
  onPasteToDrive?: () => void;
}

function quotaFreeText(auth: DriveAuthStatus): string {
  return auth.quotaLimitBytes && auth.quotaUsageBytes !== undefined && auth.quotaLimitBytes > 0
    ? ` • Trống ${formatBytes(Math.max(0, auth.quotaLimitBytes - auth.quotaUsageBytes))}`
    : '';
}

/** Cột 4: Google Drive — Obsidian Black + TAHY Orange, dropdown đổi nhiều tài khoản, xổ danh sách thư mục full chiều cao. */
export function GoogleDriveColumn({
  isActive = true,
  style,
  expanded,
  onToggleExpand,
  driveAuth,
  driveAccounts = [],
  selectedAccountId = 'primary',
  onSelectAccount,
  driveLink,
  parsedFolderId,
  folderCheck,
  checkingLink,
  skipReport: _skipReport = false,
  onOpenAuth,
  onQuickDownload,
  onOpenShare,
  onOpenDriveCull,
  onDriveLinkChange,
  onCheckLink,
  onRefresh,
  picking,
  isDragOver,
  dragCount = 0,
  dropHandlers,
  onContextMenu,
  pasteCount = 0,
  pasteDisabled = false,
  onPasteToDrive,
}: GoogleDriveColumnProps) {
  const [browseOpen, setBrowseOpen] = useState(false);
  const [linkInputOpen, setLinkInputOpen] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);

  const handleQuickCreateDriveFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed || !activeAuth.signedIn || !window.frameBackup?.createDriveFolder) return;
    setCreatingFolder(true);
    try {
      const parentId = parsedFolderId || 'root';
      const res = await window.frameBackup.createDriveFolder(activeAccountId, parentId, trimmed);
      if (res.ok && res.folder) {
        setNewFolderName('');
        setNewFolderOpen(false);
        const link = res.webViewLink || driveFolderWebLink(res.folder.id);
        onDriveLinkChange(link);
        onCheckLink();
      } else {
        window.alert(res.error || 'Không tạo được thư mục trên Google Drive.');
      }
    } finally {
      setCreatingFolder(false);
    }
  };
  const [driveSearch, setDriveSearch] = useState('');
  const [driveViewMode, setDriveViewMode] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem('tahy_drive_col_view_mode') === 'grid' ? 'grid' : 'list';
    } catch {
      return 'list';
    }
  });
  const setAndSaveDriveViewMode = (m: 'grid' | 'list') => {
    setDriveViewMode(m);
    try {
      localStorage.setItem('tahy_drive_col_view_mode', m);
    } catch {
      // ignore
    }
  };
  const [quickLookFile, setQuickLookFile] = useState<DriveRemoteFile | null>(null);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [driveMsg, setDriveMsg] = useState<string>('');
  const [copiedFolderLink, setCopiedFolderLink] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [trashing, setTrashing] = useState(false);
  const fileScrollRef = useRef<HTMLDivElement>(null);
  const [fileScrollTop, setFileScrollTop] = useState(0);
  const [fileViewportH, setFileViewportH] = useState(520);
  const [fileViewportW, setFileViewportW] = useState(420);

  const filteredDriveFiles = useMemo(() => {
    const src = folderCheck?.files || [];
    const q = driveSearch.trim().toLowerCase();
    if (!q) return src;
    return src.filter((rf) => rf.name.toLowerCase().includes(q));
  }, [folderCheck?.files, driveSearch]);

  useEffect(() => {
    setSelectedIds(new Set());
    setFileScrollTop(0);
    if (fileScrollRef.current) fileScrollRef.current.scrollTop = 0;
  }, [parsedFolderId, selectedAccountId]);

  useEffect(() => {
    const el = fileScrollRef.current;
    if (!el) return;
    const sync = () => {
      setFileViewportH(el.clientHeight || 520);
      setFileViewportW(el.clientWidth || 420);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [browseOpen, folderCheck?.files.length, driveViewMode]);

  // v2.5.15: Bấm Space mở Quick-Look Preview mượt ở cả 2 chế độ Lưới & Danh sách (chỉ khi tab đang active)
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && quickLookFile) {
        e.preventDefault();
        setQuickLookFile(null);
        return;
      }
      if (e.key !== ' ' || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (quickLookFile) {
        e.preventDefault();
        setQuickLookFile(null);
        return;
      }
      if (!activeFileId && selectedIds.size === 0) return;
      const targetId = activeFileId || Array.from(selectedIds)[0];
      const found = filteredDriveFiles.find((f) => f.id === targetId && !f.isFolder);
      if (found) {
        e.preventDefault();
        setQuickLookFile(found);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive, quickLookFile, activeFileId, selectedIds, filteredDriveFiles]);

  const DRIVE_ROW_H = 42;
  const DRIVE_OVERSCAN = 14;
  const vStart = Math.max(0, Math.floor(fileScrollTop / DRIVE_ROW_H) - DRIVE_OVERSCAN);
  const vCount = Math.ceil(fileViewportH / DRIVE_ROW_H) + DRIVE_OVERSCAN * 2;
  const vEnd = Math.min(filteredDriveFiles.length, vStart + vCount);
  const visibleDriveSlice = filteredDriveFiles.slice(vStart, vEnd);
  const topSpacerH = vStart * DRIVE_ROW_H;
  const bottomSpacerH = Math.max(0, (filteredDriveFiles.length - vEnd) * DRIVE_ROW_H);

  // Virtualized Grid math (3–5 columns responsive, 60fps for 1,000+ Drive files)
  const gridCols = fileViewportW >= 820 ? 5 : fileViewportW >= 620 ? 4 : fileViewportW >= 360 ? 3 : 2;
  const GRID_ROW_H = 168;
  const totalGridRows = Math.ceil(filteredDriveFiles.length / gridCols);
  const gRowStart = Math.max(0, Math.floor(fileScrollTop / GRID_ROW_H) - 4);
  const gRowCount = Math.ceil(fileViewportH / GRID_ROW_H) + 8;
  const gRowEnd = Math.min(totalGridRows, gRowStart + gRowCount);
  const gridTopSpacerH = gRowStart * GRID_ROW_H;
  const gridBottomSpacerH = Math.max(0, (totalGridRows - gRowEnd) * GRID_ROW_H);
  const visibleGridSlice = filteredDriveFiles.slice(gRowStart * gridCols, gRowEnd * gridCols);

  const signedInAccounts = driveAccounts.filter((a) => a.signedIn);
  const activeAuth =
    signedInAccounts.find((a) => (a.accountId || 'primary') === selectedAccountId) ??
    (driveAuth.signedIn ? driveAuth : signedInAccounts[0] ?? driveAuth);
  const activeAccountId: DriveAccountId = activeAuth.accountId || selectedAccountId || 'primary';

  const handleSelectFolder = (folder: { id: string; name: string; webViewLink: string }) => {
    onDriveLinkChange(folder.webViewLink);
    setBrowseOpen(false);
    setDriveMsg(`✓ Đã chọn "${folder.name}"`);
    setTimeout(() => onCheckLink(), 120);
  };

  /** Nút Giao khách 1 chạm: bật quyền xem công khai + copy link & mẫu tin nhắn Zalo gửi khách. */
  const handleDeliverClient = async () => {
    const api = window.frameBackup;
    const target = driveLink.trim();
    if (!api?.shareDriveItem || !target) return;
    setDriveMsg('Đang bật quyền xem công khai...');
    const res = await api.shareDriveItem({
      accountId: activeAccountId,
      urlOrId: target,
      mode: 'anyone-reader',
    });
    if (res.ok && res.webViewLink) {
      const msg = `Dạ TAHY MEDIA gửi bạn link file "${res.name || 'Show'}" ạ:\n${res.webViewLink}\nBạn kiểm tra và tải về nhé!`;
      await navigator.clipboard?.writeText(msg).catch(() => {});
      setDriveMsg('✓ Đã mở quyền xem & copy sẵn link + tin nhắn Zalo!');
    } else {
      setDriveMsg(res.error || 'Không bật được quyền xem công khai.');
    }
  };

  /** Chuyển 1 hoặc nhiều mục Google Drive vào Thùng rác Drive (trashed: true — khôi phục được trong 30 ngày). */
  const handleTrashDriveFiles = async (targets: DriveRemoteFile[]) => {
    const api = window.frameBackup;
    if (!api?.trashDriveItems || !targets.length) return;
    const summary =
      targets.length === 1
        ? `"${targets[0].name}"`
        : `${targets.length} mục (${targets
            .slice(0, 3)
            .map((t) => t.name)
            .join(', ')}${targets.length > 3 ? ` và ${targets.length - 3} mục khác` : ''})`;
    const ok = window.confirm(
      `Chuyển ${summary} vào Thùng rác Google Drive?\n\n(An toàn: chỉ chuyển vào Thùng rác Drive — có thể khôi phục trong 30 ngày, không xóa vĩnh viễn.)`
    );
    if (!ok) return;
    setTrashing(true);
    setDriveMsg(`Đang chuyển ${targets.length} mục vào Thùng rác Drive...`);
    try {
      const res = await api.trashDriveItems(
        activeAccountId,
        targets.map((t) => t.id)
      );
      if (res.ok) {
        setSelectedIds(new Set());
        setDriveMsg(
          res.failed > 0
            ? `🗑 Đã chuyển ${res.trashed} mục vào Thùng rác Drive (${res.failed} mục lỗi).`
            : `🗑 Đã chuyển ${res.trashed} mục vào Thùng rác Google Drive.`
        );
        onRefresh();
      } else {
        setDriveMsg(`⚠️ ${res.error || 'Không chuyển được vào Thùng rác Drive.'}`);
      }
    } finally {
      setTrashing(false);
    }
  };

  const toggleSelectFile = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <section
      {...dropHandlers}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'F5') {
          e.preventDefault();
          if (activeAuth.signedIn && driveLink.trim() && !checkingLink) onRefresh();
          return;
        }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v' && onPasteToDrive) {
          const target = e.target as HTMLElement | null;
          if (target && target.closest('input, textarea, [contenteditable="true"]')) return;
          if (pasteCount > 0 && !pasteDisabled) {
            e.preventDefault();
            onPasteToDrive();
          }
        }
      }}
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('input, textarea')) return;
        onContextMenu?.(e);
      }}
      style={style}
      className={`relative flex flex-col min-w-[160px] bg-[#121215] border rounded-2xl shadow-[0_12px_32px_rgba(0,0,0,0.45)] overflow-hidden outline-none ${
        isDragOver
          ? 'border-2 border-[#F05A1A] ring-2 ring-orange-500/40'
          : expanded
          ? 'border-orange-500/60'
          : 'border-white/[0.08]'
      }`}
    >
      {isDragOver && (
        <DropOverlay
          tone="purple"
          title={`Thả vào đây để Up ${dragCount || 1} mục lên Drive`}
          subtitle="Resumable Upload · 3 luồng · Tự động so MD5"
        />
      )}
      <ColumnHeader
        index={4}
        title="GOOGLE DRIVE"
        tone="purple"
        expanded={expanded}
        onToggleExpand={onToggleExpand}
        actions={
          <button
            onClick={onOpenAuth}
            className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold border transition inline-flex items-center gap-1 ${
              activeAuth.signedIn
                ? 'bg-[#18181c] border-white/[0.08] text-zinc-200 hover:bg-white/[0.08]'
                : 'bg-orange-500/20 border-orange-500/40 text-orange-200 hover:bg-orange-500/30'
            }`}
          >
            {activeAuth.signedIn && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
            {activeAuth.signedIn ? 'Tài khoản' : 'Đăng nhập'}
          </button>
        }
      >
        <div className="flex items-center justify-between text-xs text-zinc-400 gap-2 pt-0.5">
          {signedInAccounts.length > 0 && onSelectAccount ? (
            <select
              value={activeAccountId}
              onChange={(e) => {
                onSelectAccount(e.target.value as DriveAccountId);
                setDriveMsg('');
              }}
              className="flex-1 min-w-0 bg-[#18181c] border border-white/[0.12] rounded-xl py-2.5 px-3.5 text-[15px] text-white font-semibold outline-none cursor-pointer truncate focus:border-orange-500/70"
              title="Chọn tài khoản Google Drive để duyệt thư mục & upload"
            >
              {signedInAccounts.map((acc) => {
                const id = acc.accountId || 'primary';
                return (
                  <option key={id} value={id} className="bg-[#121215]">
                    {acc.email || acc.label || id}
                    {quotaFreeText(acc)}
                  </option>
                );
              })}
            </select>
          ) : (
            <span className="truncate text-[14px] font-semibold text-zinc-200">
              {activeAuth.signedIn ? `${activeAuth.email}${quotaFreeText(activeAuth)}` : 'Chưa đăng nhập Google Drive'}
            </span>
          )}
          {folderCheck && (
            <span
              className={
                folderCheck.canEdit
                  ? 'text-emerald-400 font-bold shrink-0 text-xs'
                  : folderCheck.needsPick
                  ? 'text-amber-300 font-bold shrink-0 text-xs'
                  : 'text-red-400 font-bold shrink-0 text-xs'
              }
            >
              {folderCheck.canEdit ? '✓ OK' : folderCheck.needsPick ? '⚠ Quyền' : '✕ Xem'}
            </span>
          )}
        </div>
      </ColumnHeader>

      <NavBar>
        <button
          disabled={!activeAuth.signedIn}
          onClick={() => setBrowseOpen((v) => !v)}
          title="Duyệt & tạo thư mục trực tiếp trên Google Drive (không cần copy link)"
          className={`flex-1 min-w-0 h-7 inline-flex items-center gap-1.5 px-2.5 rounded-lg text-[11px] font-bold border transition ${
            browseOpen
              ? 'bg-[#F05A1A] border-orange-400 text-white'
              : 'bg-[#18181c] hover:bg-white/[0.09] border-white/[0.08] text-zinc-100 disabled:opacity-40'
          }`}
        >
          <FolderPlus className={`w-3.5 h-3.5 shrink-0 ${browseOpen ? 'text-white' : 'text-orange-400'}`} />
          <span className="truncate">
            {folderCheck?.folderName
              ? `📁 ${folderCheck.folderName} ▾`
              : parsedFolderId
              ? `📁 ${parsedFolderId.slice(0, 12)}… ▾`
              : 'Chọn / Tạo thư mục ▾'}
          </span>
        </button>
        {pasteCount > 0 && parsedFolderId && activeAuth.signedIn && onPasteToDrive && (
          <button
            type="button"
            disabled={pasteDisabled}
            onClick={onPasteToDrive}
            title={`Dán (Upload ${pasteCount} mục đã copy vào thư mục Drive đang mở)`}
            className="h-7 px-2.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-45 border border-orange-400/60 text-white text-[11px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 shadow-sm shadow-orange-950/60 transition"
          >
            📋 Dán {pasteCount} mục vào đây
          </button>
        )}
        {activeAuth.signedIn && (
          <button
            type="button"
            onClick={() => {
              setNewFolderOpen((v) => !v);
              setLinkInputOpen(false);
            }}
            title="Tạo thư mục mới trực tiếp trong thư mục Google Drive đang mở"
            className={`h-7 px-2 shrink-0 inline-flex items-center gap-1 rounded-lg border text-[11px] font-bold transition ${
              newFolderOpen
                ? 'bg-[#F05A1A] border-orange-400 text-white'
                : 'bg-[#18181c] hover:bg-white/[0.08] border-white/[0.08] text-orange-300 hover:text-white'
            }`}
          >
            <FolderPlus className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Thư mục mới</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setLinkInputOpen((v) => !v);
            setNewFolderOpen(false);
          }}
          title="Dán link Google Drive bên ngoài"
          className={`h-7 w-7 shrink-0 inline-flex items-center justify-center rounded-lg border transition ${
            linkInputOpen
              ? 'bg-orange-500/20 border-orange-500/50 text-orange-200'
              : 'bg-[#18181c] hover:bg-white/[0.08] border-white/[0.08] text-zinc-400 hover:text-white'
          }`}
        >
          <Link2 className="w-3.5 h-3.5" />
        </button>
        <button
          disabled={checkingLink || !activeAuth.signedIn || !driveLink.trim()}
          onClick={onRefresh}
          title="Làm mới (F5)"
          className="h-7 w-7 inline-flex items-center justify-center rounded-lg bg-[#18181c] hover:bg-white/[0.08] disabled:opacity-35 border border-white/[0.08] text-zinc-300 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checkingLink ? 'animate-spin text-orange-400' : ''}`} />
        </button>
      </NavBar>

      {newFolderOpen && (
        <div className="px-2 py-1.5 bg-[#09090b] border-b border-white/[0.08] flex items-center gap-1.5 shrink-0">
          <input
            autoFocus
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleQuickCreateDriveFolder();
              if (e.key === 'Escape') setNewFolderOpen(false);
            }}
            placeholder={`Tạo thư mục mới trong ${folderCheck?.folderName || 'My Drive'}...`}
            className="flex-1 min-w-0 h-7 bg-[#18181c] border border-white/[0.1] rounded-lg px-2 text-[11px] text-zinc-100 outline-none focus:border-orange-500/60"
          />
          <button
            type="button"
            disabled={creatingFolder || !newFolderName.trim()}
            onClick={() => void handleQuickCreateDriveFolder()}
            className="h-7 px-2.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-[11px] font-bold shrink-0"
          >
            {creatingFolder ? 'Đang tạo…' : 'Tạo & Mở'}
          </button>
        </div>
      )}

      {linkInputOpen && (
        <div className="px-2 py-1.5 bg-[#09090b] border-b border-white/[0.08] flex items-center gap-1.5 shrink-0">
          <input
            autoFocus
            type="text"
            value={driveLink}
            onChange={(e) => onDriveLinkChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onCheckLink();
                setLinkInputOpen(false);
              }
              if (e.key === 'Escape') setLinkInputOpen(false);
            }}
            placeholder="Dán link thư mục Google Drive..."
            className="flex-1 min-w-0 h-7 bg-[#18181c] border border-white/[0.08] rounded-lg px-2 text-[11px] text-zinc-100 outline-none focus:border-orange-500/60"
          />
          <button
            disabled={checkingLink || picking || (!driveLink.trim() && !activeAuth.signedIn)}
            onClick={() => {
              onCheckLink();
              setLinkInputOpen(false);
            }}
            className="h-7 px-2.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-[11px] font-bold shrink-0"
          >
            {checkingLink || picking ? '...' : 'Check'}
          </button>
        </div>
      )}

      {/* Thanh hành động nhanh: Lọc ảnh + Giao khách 1 chạm + Share */}
      {activeAuth.signedIn && driveLink.trim() && (
        <div className="px-2 py-1.5 bg-[#121215] border-b border-white/[0.06] flex items-center gap-1.5 shrink-0">
          {onOpenDriveCull && parsedFolderId && (
            <button
              type="button"
              onClick={() => onOpenDriveCull(activeAccountId, parsedFolderId, folderCheck?.folderName)}
              title="Lọc ảnh trực tiếp trên thư mục Google Drive này (không tải file gốc về SSD)"
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg bg-[#18181c] hover:bg-[#F05A1A]/20 border border-white/[0.1] hover:border-[#F05A1A]/50 text-orange-200 text-[11px] font-bold transition whitespace-nowrap"
            >
              <Star className="w-3 h-3 text-[#F05A1A] fill-[#F05A1A]" /> Lọc ảnh
            </button>
          )}
          <button
            onClick={() => void handleDeliverClient()}
            title="Bật quyền Ai có link đều xem được + tự copy link & tin nhắn mẫu gửi Zalo khách"
            className="flex-1 inline-flex items-center justify-center gap-1 py-1 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white text-[11px] font-bold transition"
          >
            <Send className="w-3 h-3" /> Giao khách (1 chạm)
          </button>
          {onOpenShare && (
            <button
              onClick={() => onOpenShare(driveLink.trim(), folderCheck?.folderName)}
              title="Tùy chỉnh quyền chia sẻ"
              className="p-1.5 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300 hover:text-white"
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {driveMsg && (
        <div className="px-2.5 py-1 bg-orange-500/10 border-b border-orange-500/25 text-[10.5px] text-orange-200 shrink-0">
          {driveMsg}
        </div>
      )}

      {(folderCheck?.needsPick || picking || folderCheck?.error) && (
        <div className="px-2.5 py-1.5 bg-amber-950/40 border-b border-amber-700/40 text-[10.5px] text-amber-100 shrink-0">
          {picking
            ? 'Đang chờ chọn thư mục trong trình duyệt… Bấm Chọn 1 lần.'
            : folderCheck?.needsPick
            ? 'Bấm "Check" để cấp quyền 1 lần hoặc bấm "Chọn / Tạo" ở trên.'
            : folderCheck?.error}
        </div>
      )}

      {/* Khi mở duyệt thư mục: xổ FULL toàn bộ chiều cao xuống tận đáy Cột 4, ẩn hộp gợi ý trống */}
      {browseOpen && activeAuth.signedIn ? (
        <div className="flex-1 min-h-0 p-2 flex flex-col">
          <DriveFolderBrowser
            accountId={activeAccountId}
            signedIn={activeAuth.signedIn}
            pickerId="col4"
            selectedFolderId={parsedFolderId}
            onSelectFolder={handleSelectFolder}
            onCurrentFolderChange={(folder) => {
              onDriveLinkChange(folder.webViewLink);
              setDriveMsg(`📁 Thư mục đích: "${folder.name}"`);
            }}
            onNotify={setDriveMsg}
            fullHeight
          />
        </div>
      ) : (
        <>
          {(folderCheck?.folderName || parsedFolderId) && (
            <InfoStrip>
              <div className="flex items-center justify-between gap-2 w-full min-w-0">
                <span
                  className="truncate text-[11px] text-zinc-200 font-medium"
                  title={`${activeAuth.email || activeAccountId} / ${folderCheck?.folderName || parsedFolderId || ''}`}
                >
                  <span className="text-zinc-400">{activeAuth.email || activeAccountId}</span>
                  <span className="mx-1 text-zinc-600">/</span>
                  <span className="text-white font-semibold">📁 {folderCheck?.folderName || parsedFolderId}</span>
                </span>
                {parsedFolderId && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const url = folderCheck?.webViewLink || `https://drive.google.com/drive/folders/${parsedFolderId}`;
                        void navigator.clipboard?.writeText(url).catch(() => {});
                        setCopiedFolderLink(true);
                        window.setTimeout(() => setCopiedFolderLink(false), 1500);
                      }}
                      title="Copy đường link thư mục Google Drive đang mở"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.1] text-[10px] font-semibold text-zinc-200 transition"
                    >
                      {copiedFolderLink ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Copy className="w-2.5 h-2.5 text-zinc-400" />}
                      <span>{copiedFolderLink ? 'Đã copy' : 'Copy link'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const url = folderCheck?.webViewLink || `https://drive.google.com/drive/folders/${parsedFolderId}`;
                        void window.frameBackup?.openExternalUrl(url);
                      }}
                      title="Mở thư mục Google Drive này trong trình duyệt"
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F05A1A]/15 hover:bg-[#F05A1A]/30 border border-[#F05A1A]/40 text-[10px] font-bold text-orange-200 transition"
                    >
                      <ExternalLink className="w-2.5 h-2.5" />
                      <span>Mở Drive</span>
                    </button>
                  </div>
                )}
              </div>
            </InfoStrip>
          )}

          {folderCheck && folderCheck.files.length > 0 && (
            <div className="px-2.5 py-1.5 bg-[#121215] border-b border-white/[0.06] flex items-center gap-1.5 shrink-0">
              <div className="flex-1 flex items-center gap-1.5 bg-[#18181c] border border-white/[0.08] rounded-lg px-2 py-1">
                <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <input
                  type="text"
                  value={driveSearch}
                  onChange={(e) => setDriveSearch(e.target.value)}
                  placeholder="Tìm tên file / thư mục..."
                  className="flex-1 min-w-0 bg-transparent text-xs text-zinc-100 outline-none"
                />
                {driveSearch && (
                  <button type="button" onClick={() => setDriveSearch('')} className="text-zinc-400 hover:text-white">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="inline-flex items-center rounded-lg bg-[#18181c] border border-white/[0.08] p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setAndSaveDriveViewMode('grid')}
                  title="Xem dạng Lưới thumbnail"
                  className={`p-1 rounded-md transition ${
                    driveViewMode === 'grid'
                      ? 'bg-[#F05A1A] text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setAndSaveDriveViewMode('list')}
                  title="Xem dạng Danh sách"
                  className={`p-1 rounded-md transition ${
                    driveViewMode === 'list'
                      ? 'bg-[#F05A1A] text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                </button>
              </div>
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  disabled={trashing}
                  onClick={() => {
                    const targets = folderCheck.files.filter((f) => selectedIds.has(f.id));
                    void handleTrashDriveFiles(targets);
                  }}
                  title="Chuyển các mục đã chọn vào Thùng rác Google Drive (khôi phục trong 30 ngày)"
                  className="h-7 px-2.5 rounded-lg bg-red-500/20 hover:bg-red-500/35 disabled:opacity-45 border border-red-500/45 text-red-200 text-xs font-bold inline-flex items-center gap-1 shrink-0 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Xóa ({selectedIds.size})
                </button>
              )}
            </div>
          )}

          <div
            ref={fileScrollRef}
            onScroll={(e) => setFileScrollTop(e.currentTarget.scrollTop)}
            className="flex-1 overflow-auto"
          >
            {folderCheck && folderCheck.files.length > 0 ? (
              driveViewMode === 'grid' ? (
                <div className="p-2.5">
                  <div className="flex items-center justify-between mb-2 px-0.5 text-xs text-zinc-400">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={folderCheck.files.length > 0 && selectedIds.size === folderCheck.files.length}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedIds(new Set(folderCheck.files.map((f) => f.id)));
                          else setSelectedIds(new Set());
                        }}
                        className="accent-[#F05A1A] cursor-pointer"
                      />
                      <span className="font-semibold text-zinc-300">
                        File trên Drive ({filteredDriveFiles.length.toLocaleString('vi-VN')})
                      </span>
                    </label>
                    <span className="text-[10.5px] text-zinc-500">Space: Xem nhanh</span>
                  </div>
                  {gridTopSpacerH > 0 && <div style={{ height: `${gridTopSpacerH}px` }} />}
                  <div
                    className="grid gap-2"
                    style={{ gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }}
                  >
                    {visibleGridSlice.map((rf) => {
                      const isSel = selectedIds.has(rf.id);
                      const isActive = activeFileId === rf.id;
                      const thumbUrl = rf.thumbnailLink
                        ? rf.thumbnailLink.replace(/=s\d+.*$/i, '=s400')
                        : '';
                      return (
                        <div
                          key={rf.id}
                          style={{ height: `${GRID_ROW_H - 8}px` }}
                          onClick={() => {
                            setActiveFileId(rf.id);
                            toggleSelectFile(rf.id);
                          }}
                          onDoubleClick={() => {
                            if (!rf.isFolder) setQuickLookFile(rf);
                          }}
                          onContextMenu={(e) => {
                            e.stopPropagation();
                            const targets =
                              isSel && selectedIds.size > 1
                                ? folderCheck.files.filter((f) => selectedIds.has(f.id))
                                : [rf];
                            openContextMenu(e, [
                              ...(onOpenShare
                                ? [{ label: `Chia sẻ "${rf.name}"`, onSelect: () => onOpenShare(rf.id, rf.name) }]
                                : []),
                              ...(!rf.isFolder && onQuickDownload
                                ? [{ label: `Tải "${rf.name}" về máy`, onSelect: () => onQuickDownload({ id: rf.id, name: rf.name }) }]
                                : []),
                              {
                                label:
                                  targets.length > 1
                                    ? `🗑 Chuyển ${targets.length} mục vào Thùng rác Drive`
                                    : '🗑 Chuyển vào Thùng rác Drive',
                                separatorBefore: true,
                                danger: true,
                                disabled: trashing,
                                onSelect: () => void handleTrashDriveFiles(targets),
                              },
                            ]);
                          }}
                          className={`group relative rounded-xl overflow-hidden bg-[#18181c] border transition cursor-pointer flex flex-col ${
                            isSel
                              ? 'border-[#F05A1A] ring-1 ring-[#F05A1A]/60'
                              : isActive
                                ? 'border-white/30'
                                : 'border-white/[0.08] hover:border-white/20'
                          }`}
                        >
                          <div className="relative flex-1 min-h-0 bg-[#0d0d10] flex items-center justify-center overflow-hidden">
                            {thumbUrl ? (
                              <img
                                src={thumbUrl}
                                alt={rf.name}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <FileIcon type={remoteFileMediaType(rf)} />
                            )}

                            {/* Checkbox góc trái */}
                            <div
                              className="absolute top-1.5 left-1.5 z-10"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={isSel}
                                onChange={() => {
                                  setActiveFileId(rf.id);
                                  toggleSelectFile(rf.id);
                                }}
                                className="accent-[#F05A1A] w-3.5 h-3.5 cursor-pointer"
                              />
                            </div>

                            {/* Hover quick actions */}
                            <div
                              className="absolute top-1.5 right-1.5 z-10 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {onOpenShare && (
                                <button
                                  type="button"
                                  onClick={() => onOpenShare(rf.id, rf.name)}
                                  title={`Chia sẻ "${rf.name}"`}
                                  className="p-1 rounded-md bg-black/75 hover:bg-[#F05A1A] text-white transition"
                                >
                                  <Share2 className="w-3 h-3" />
                                </button>
                              )}
                              {!rf.isFolder && onQuickDownload && (
                                <button
                                  type="button"
                                  onClick={() => onQuickDownload({ id: rf.id, name: rf.name })}
                                  title={`Tải "${rf.name}" về máy`}
                                  className="p-1 rounded-md bg-black/75 hover:bg-emerald-600 text-white transition"
                                >
                                  <Download className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={trashing}
                                onClick={() => void handleTrashDriveFiles([rf])}
                                title={`Chuyển "${rf.name}" vào Thùng rác Drive`}
                                className="p-1 rounded-md bg-black/75 hover:bg-red-600 text-white transition"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          <div className="px-2 py-1.5 bg-[#121215] border-t border-white/[0.06] shrink-0">
                            <div className="text-[11px] font-semibold text-zinc-100 truncate" title={rf.name}>
                              {rf.name}
                            </div>
                            <div className="text-[10px] text-zinc-500">
                              {rf.isFolder ? 'Thư mục' : formatBytes(rf.sizeBytes)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {gridBottomSpacerH > 0 && <div style={{ height: `${gridBottomSpacerH}px` }} />}
                </div>
              ) : (
              <table className="w-full text-left border-collapse text-sm">
                <thead className="sticky top-0 z-10 bg-[#18181c] text-zinc-400 text-xs">
                  <tr>
                    <th className="py-2 pl-2.5 pr-1 w-7">
                      <input
                        type="checkbox"
                        checked={folderCheck.files.length > 0 && selectedIds.size === folderCheck.files.length}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedIds(new Set(folderCheck.files.map((f) => f.id)));
                          else setSelectedIds(new Set());
                        }}
                        className="accent-[#F05A1A] cursor-pointer"
                        title="Chọn tất cả"
                      />
                    </th>
                    <th className="py-2 px-2 font-semibold">
                      File trên Drive ({filteredDriveFiles.length.toLocaleString('vi-VN')})
                    </th>
                    <th className="py-2 px-3 font-semibold text-right">Size</th>
                  </tr>
                </thead>
                <tbody>
                  {topSpacerH > 0 && (
                    <tr aria-hidden="true" style={{ height: `${topSpacerH}px` }}>
                      <td colSpan={3} />
                    </tr>
                  )}
                  {visibleDriveSlice.map((rf) => {
                      const isSel = selectedIds.has(rf.id);
                      return (
                    <tr
                      key={rf.id}
                      style={{ height: `${DRIVE_ROW_H}px` }}
                      onClick={() => {
                        setActiveFileId(rf.id);
                        toggleSelectFile(rf.id);
                      }}
                      onDoubleClick={() => {
                        if (!rf.isFolder) setQuickLookFile(rf);
                      }}
                      onContextMenu={(e) => {
                        e.stopPropagation();
                        const targets =
                          isSel && selectedIds.size > 1
                            ? folderCheck.files.filter((f) => selectedIds.has(f.id))
                            : [rf];
                        openContextMenu(e, [
                          ...(onOpenShare
                            ? [{ label: `Chia sẻ "${rf.name}"`, onSelect: () => onOpenShare(rf.id, rf.name) }]
                            : []),
                          ...(!rf.isFolder && onQuickDownload
                            ? [{ label: `Tải "${rf.name}" về máy`, onSelect: () => onQuickDownload({ id: rf.id, name: rf.name }) }]
                            : []),
                          {
                            label:
                              targets.length > 1
                                ? `🗑 Chuyển ${targets.length} mục vào Thùng rác Drive`
                                : '🗑 Chuyển vào Thùng rác Drive',
                            separatorBefore: true,
                            danger: true,
                            disabled: trashing,
                            onSelect: () => void handleTrashDriveFiles(targets),
                          },
                        ]);
                      }}
                      className={`border-b border-white/[0.05] cursor-pointer transition ${
                        isSel ? 'bg-orange-500/15 hover:bg-orange-500/20' : 'hover:bg-white/[0.06]'
                      }`}
                    >
                      <td className="py-2 pl-2.5 pr-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isSel}
                          onChange={() => toggleSelectFile(rf.id)}
                          className="accent-[#F05A1A] cursor-pointer"
                        />
                      </td>
                      <td className="py-2 px-2 max-w-[200px] truncate">
                        <div className="flex items-center gap-2">
                          <FileIcon type={remoteFileMediaType(rf)} />
                          <span className="truncate text-[15px] font-medium text-zinc-100">{rf.name}</span>
                        </div>
                      </td>
                      <td className="py-1.5 px-2.5 text-zinc-400 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          <span>{rf.isFolder ? 'Folder' : formatBytes(rf.sizeBytes)}</span>
                          {onOpenShare && (
                            <button
                              onClick={() => onOpenShare(rf.id, rf.name)}
                              title={`Share link "${rf.name}"`}
                              className="p-0.5 rounded hover:bg-orange-500/25 text-zinc-400 hover:text-orange-300 transition"
                            >
                              <Share2 className="w-3 h-3" />
                            </button>
                          )}
                          {!rf.isFolder && onQuickDownload && (
                            <button
                              onClick={() => onQuickDownload({ id: rf.id, name: rf.name })}
                              title={`Tải "${rf.name}" về máy (không nén)`}
                              className="p-0.5 rounded hover:bg-emerald-500/25 text-zinc-400 hover:text-emerald-300 transition"
                            >
                              <Download className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            disabled={trashing}
                            onClick={() => void handleTrashDriveFiles([rf])}
                            title={`Chuyển "${rf.name}" vào Thùng rác Drive`}
                            className="p-0.5 rounded hover:bg-red-500/25 text-zinc-500 hover:text-red-300 transition"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                      );
                    })}
                  {bottomSpacerH > 0 && (
                    <tr aria-hidden="true" style={{ height: `${bottomSpacerH}px` }}>
                      <td colSpan={3} />
                    </tr>
                  )}
                </tbody>
              </table>
              )
            ) : (
              <div className="p-3 space-y-2">
                {!activeAuth.signedIn ? (
                  <div className="p-3 rounded-xl bg-orange-500/10 border border-orange-500/35 space-y-2 text-[11.5px]">
                    <div className="text-white font-semibold">Đăng nhập Google Drive (1 lần)</div>
                    <div className="text-zinc-400">Sau đó bấm <b>Chọn / Tạo</b> để chọn hoặc tạo thư mục ngay trong app.</div>
                    <button
                      onClick={onOpenAuth}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white font-bold"
                    >
                      <LogIn className="w-4 h-4" /> Đăng nhập Google
                    </button>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-[#18181c] border border-white/[0.06] text-[11.5px] text-zinc-400 text-center">
                    Bấm <b>Chọn / Tạo thư mục</b> ở trên để chọn hoặc tạo thư mục đích trực tiếp trên Drive.
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}

      <ColumnFooter alignCenter>
        <span>
          {checkingLink
            ? 'Đang tải toàn bộ danh sách Drive...'
            : folderCheck
            ? `${folderCheck.files.length.toLocaleString('vi-VN')} mục trên Drive`
            : 'Chưa tải danh sách'}
        </span>
        <span className="text-zinc-500 text-[10.5px]">32/64MB · Space: Xem nhanh</span>
      </ColumnFooter>

      {/* v2.5.15: Quick-Look Preview Modal khi bấm Space trên file Drive (cả Lưới & Danh sách) */}
      {quickLookFile && (
        <div
          className="fixed inset-0 z-[95] bg-black/85 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setQuickLookFile(null)}
        >
          <div
            className="max-w-4xl w-full max-h-[86vh] rounded-2xl bg-[#121215] border border-white/15 shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#18181c] border-b border-white/10 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">{quickLookFile.name}</div>
                <div className="text-xs text-zinc-400">{formatBytes(quickLookFile.sizeBytes)}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onOpenShare && (
                  <button
                    type="button"
                    onClick={() => onOpenShare(quickLookFile.id, quickLookFile.name)}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-[#F05A1A] text-xs font-bold text-white inline-flex items-center gap-1.5 transition"
                  >
                    <Share2 className="w-3.5 h-3.5" /> Chia sẻ
                  </button>
                )}
                {onQuickDownload && (
                  <button
                    type="button"
                    onClick={() => onQuickDownload({ id: quickLookFile.id, name: quickLookFile.name })}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white inline-flex items-center gap-1.5 transition"
                  >
                    <Download className="w-3.5 h-3.5" /> Tải xuống
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setQuickLookFile(null)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-[320px] bg-black flex items-center justify-center p-4 overflow-hidden">
              {quickLookFile.thumbnailLink ? (
                <img
                  src={quickLookFile.thumbnailLink.replace(/=s\d+.*$/i, '=s1600')}
                  alt={quickLookFile.name}
                  referrerPolicy="no-referrer"
                  className="max-w-full max-h-[70vh] object-contain rounded-lg"
                />
              ) : (
                <div className="text-center space-y-2 text-zinc-400">
                  <FileIcon type={remoteFileMediaType(quickLookFile)} />
                  <div className="text-xs">File này không có ảnh xem trước trên Google Drive.</div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
