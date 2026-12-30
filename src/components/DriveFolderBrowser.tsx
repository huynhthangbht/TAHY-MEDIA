import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Eye, Film, Folder, FolderPlus, Home, Image as ImageIcon, LayoutGrid, List, Loader2, Play, RefreshCw, Search, X } from 'lucide-react';
import { driveFileWebLink, driveFolderWebLink, formatBytes, type DriveAccountId, type DriveRemoteFile } from '../types/framebackup';
import { buildDriveThumbUrl } from '../lib/driveThumb';
import { formatDuration } from '../lib/mediaStore';
import { openContextMenu } from '../lib/globalMenu';
import {
  loadDriveStack,
  resolveReopenDriveStack,
  saveDriveStack,
  type DriveStackNode,
} from '../lib/driveFolderStack';
import type { ContextMenuItem } from './layout/ContextMenu';

function isNonMediaFile(name: string): boolean {
  return /\.(xmp|xml|cube|json|txt|pdf|zip|7z|rar|lrcat|srt|ass|csv|doc|docx|xls|xlsx|ppt|pptx|md|log|ini|cfg)$/i.test(name);
}

function extBadgeLabel(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return 'FILE';
  return name.slice(dot + 1).toUpperCase().slice(0, 5);
}

function isDriveVideo(f: DriveRemoteFile): boolean {
  if (f.isFolder || isNonMediaFile(f.name)) return false;
  return (
    (f.mimeType || '').startsWith('video/') ||
    /\.(mp4|mov|mxf|avi|mkv|mts|m2ts|webm|r3d|braw)$/i.test(f.name)
  );
}

function isDriveImage(f: DriveRemoteFile): boolean {
  if (f.isFolder || isNonMediaFile(f.name)) return false;
  return (
    (f.mimeType || '').startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|heic|heif|arw|cr2|cr3|nef|dng|raf|orf|rw2|tif|tiff)$/i.test(f.name)
  );
}

export interface DriveFolderBrowserProps {
  accountId: DriveAccountId;
  signedIn: boolean;
  onSelectFolder: (folder: { id: string; name: string; webViewLink: string }) => void;
  /** v2.5.24: Tự động cập nhật thư mục đích ngay khi người dùng bấm mở vào bất kỳ thư mục nào (không đóng trình duyệt) */
  onCurrentFolderChange?: (folder: { id: string; name: string; webViewLink: string }) => void;
  onNotify?: (msg: string) => void;
  /** Hiển thị nút "Chọn thư mục hiện tại" khi đang ở bên trong 1 thư mục con (v2.5.24: tự chọn khi mở thư mục, mặc định ẩn nút thừa). */
  allowSelectCurrent?: boolean;
  /** Xổ danh sách thư mục full chiều cao container (không giới hạn max-h). */
  fullHeight?: boolean;
  /** v1.5.4: ID duy nhất của bộ chọn để nhớ đường dẫn breadcrumb theo từng picker + accountId. */
  pickerId?: string;
  /** v1.5.4: ID thư mục đang chọn để mở thẳng tại thư mục cha và highlight dòng đang chọn. */
  selectedFolderId?: string | null;
  className?: string;
}

/**
 * Component dùng chung để duyệt, tìm kiếm & tạo thư mục Google Drive trực tiếp trong app
 * (tái sử dụng cho Cột 4 GoogleDriveColumn, tab DRIVE và DriveTransferModal).
 */
export function DriveFolderBrowser({
  accountId,
  signedIn,
  onSelectFolder,
  onCurrentFolderChange,
  onNotify,
  allowSelectCurrent = false,
  fullHeight = false,
  pickerId,
  selectedFolderId,
  className = '',
}: DriveFolderBrowserProps) {
  const [stack, setStack] = useState<DriveStackNode[]>([{ id: 'root', name: 'My Drive' }]);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem('tahy_drive_view_mode') === 'grid' ? 'grid' : 'list';
    } catch {
      return 'list';
    }
  });
  const setAndSaveViewMode = (m: 'grid' | 'list') => {
    setViewMode(m);
    try {
      localStorage.setItem('tahy_drive_view_mode', m);
    } catch {
      // ignore
    }
  };
  const [highlightId, setHighlightId] = useState<string>('');
  const [folders, setFolders] = useState<DriveRemoteFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isRemoteSearch, setIsRemoteSearch] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [activePreviewId, setActivePreviewId] = useState<string>('');
  const [quickLookFile, setQuickLookFile] = useState<DriveRemoteFile | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});
  const [renderLimit, setRenderLimit] = useState(250);
  const [clipboardItem, setClipboardItem] = useState<{ accountId: DriveAccountId; file: DriveRemoteFile } | null>(null);
  const [renameTarget, setRenameTarget] = useState<DriveRemoteFile | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const newFolderInputRef = useRef<HTMLInputElement>(null);
  const prevAccountRef = useRef<string | null>(null);

  const current = stack[stack.length - 1];

  const loadFolders = useCallback(
    async (parentId: string) => {
      const api = window.frameBackup;
      if (!api?.listDriveFolders || !signedIn) return;
      setLoading(true);
      setIsRemoteSearch(false);
      setErrorMsg('');
      try {
        const res = await api.listDriveFolders(accountId, parentId);
        if (res.ok) {
          setFolders(res.folders);
        } else {
          const msg = res.error || 'Không đọc được danh sách thư mục Drive.';
          setErrorMsg(msg);
          onNotify?.(`⚠️ ${msg}`);
        }
      } finally {
        setLoading(false);
      }
    },
    [accountId, signedIn, onNotify]
  );

  const notifyCurrentFolder = useCallback(
    (node: DriveStackNode, nextStack: DriveStackNode[]) => {
      if (node.id === 'root' || node.id === 'sharedWithMe' || node.id === 'starred') return;
      if (pickerId) saveDriveStack(pickerId, accountId, nextStack);
      setHighlightId(node.id);
      onCurrentFolderChange?.({
        id: node.id,
        name: node.name,
        webViewLink: driveFolderWebLink(node.id),
      });
    },
    [accountId, pickerId, onCurrentFolderChange]
  );

  const navigateToStack = useCallback(
    (nextStack: DriveStackNode[]) => {
      setStack(nextStack);
      setSearchQuery('');
      const top = nextStack[nextStack.length - 1];
      if (top) {
        notifyCurrentFolder(top, nextStack);
        void loadFolders(top.id);
      }
    },
    [notifyCurrentFolder, loadFolders]
  );

  const handleRenameSubmit = async () => {
    if (!renameTarget || renaming) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    setRenaming(true);
    try {
      const res = await window.frameBackup?.renameDriveItem?.(accountId, renameTarget.id, trimmed);
      if (res?.ok) {
        onNotify?.(`✏️ Đã đổi tên thành "${res.name || trimmed}"`);
        setRenameTarget(null);
        void loadFolders(current.id);
      } else {
        onNotify?.(res?.error || 'Không đổi được tên trên Google Drive.');
      }
    } finally {
      setRenaming(false);
    }
  };

  const handlePasteClipboardIntoCurrent = async () => {
    if (!clipboardItem) return;
    if (current.id === 'sharedWithMe' || current.id === 'starred') {
      onNotify?.('Hãy mở 1 thư mục cụ thể trên Drive trước khi dán.');
      return;
    }
    const res = await window.frameBackup?.copyDriveToDrive?.({
      sourceUrlOrId: clipboardItem.file.id,
      sourceAccountId: clipboardItem.accountId,
      destFolderUrlOrId: current.id,
      destAccountId: accountId,
      createRootSubfolder: clipboardItem.file.isFolder,
      taskLabel: `Dán "${clipboardItem.file.name}" vào "${current.name}"`,
    });
    if (res?.error) {
      onNotify?.(`⚠️ Lỗi dán "${clipboardItem.file.name}": ${res.error}`);
    } else {
      onNotify?.(`📥 Đã dán "${clipboardItem.file.name}" vào "${current.name}"!`);
      void loadFolders(current.id);
    }
  };

  const handleItemContextMenu = (e: React.MouseEvent, f: DriveRemoteFile) => {
    const itemUrl = f.isFolder ? driveFolderWebLink(f.id) : driveFileWebLink(f.id);
    const isStarred = Boolean(f.starred);
    const canPaste = Boolean(clipboardItem && current.id !== 'sharedWithMe' && current.id !== 'starred');
    const items: ContextMenuItem[] = [
      {
        label: '📋 Sao chép (Copy)',
        hint: '⌘C',
        onSelect: () => {
          setClipboardItem({ accountId, file: f });
          onNotify?.(`📋 Đã sao chép "${f.name}" — chuột phải vào thư mục đích để Dán.`);
        },
      },
      {
        label: `📥 Dán${clipboardItem ? ` "${clipboardItem.file.name}"` : ''}`,
        hint: '⌘V',
        disabled: !canPaste,
        onSelect: () => void handlePasteClipboardIntoCurrent(),
      },
      {
        label: '✏️ Đổi tên / Chỉnh sửa',
        separatorBefore: true,
        onSelect: () => {
          setRenameTarget(f);
          setRenameValue(f.name);
        },
      },
      {
        label: '🔗 Chia sẻ / Copy link',
        onSelect: () => {
          void (async () => {
            const res = await window.frameBackup?.shareDriveItem?.({
              accountId,
              urlOrId: f.id,
              mode: 'anyone-reader',
            });
            const link = res?.webViewLink || itemUrl;
            await navigator.clipboard?.writeText(link).catch(() => {});
            onNotify?.(res?.ok ? `🔗 Đã bật quyền xem & copy link "${f.name}"!` : `📋 Đã copy link "${f.name}"!`);
          })();
        },
      },
      {
        label: '✈ Giao khách (1 chạm)',
        onSelect: () => {
          void (async () => {
            const res = await window.frameBackup?.shareDriveItem?.({
              accountId,
              urlOrId: itemUrl,
              mode: 'anyone-reader',
            });
            if (res?.ok && res.webViewLink) {
              const msg = `Dạ TAHY MEDIA gửi bạn link file "${res.name || f.name}" ạ:\n${res.webViewLink}\nBạn kiểm tra và tải về nhé!`;
              await navigator.clipboard?.writeText(msg).catch(() => {});
              onNotify?.('✓ Đã mở quyền xem & copy sẵn link + tin nhắn Zalo!');
            } else {
              onNotify?.(res?.error || 'Không bật được quyền xem công khai.');
            }
          })();
        },
      },
      {
        label: '↗ Mở trên Google Drive',
        onSelect: () => void window.frameBackup?.openExternalUrl?.(itemUrl),
      },
      {
        label: isStarred ? '☆ Bỏ đánh dấu sao' : '⭐ Đánh dấu sao',
        separatorBefore: true,
        onSelect: () => {
          void (async () => {
            const res = await window.frameBackup?.setDriveStarred?.(accountId, f.id, !isStarred);
            if (res?.ok) {
              onNotify?.(res.starred ? `⭐ Đã đánh dấu sao "${f.name}"` : `☆ Đã bỏ sao "${f.name}"`);
              void loadFolders(current.id);
            } else {
              onNotify?.(res?.error || 'Không cập nhật được trạng thái sao.');
            }
          })();
        },
      },
      {
        label: '🗑 Chuyển vào Thùng rác',
        separatorBefore: true,
        danger: true,
        onSelect: () => {
          void (async () => {
            const ok = window.confirm(
              `Chuyển "${f.name}" vào Thùng rác Google Drive?\n(An toàn: chỉ chuyển Thùng rác trashed: true, có thể khôi phục trong 30 ngày)`
            );
            if (!ok) return;
            const res = await window.frameBackup?.trashDriveItems?.(accountId, [f.id]);
            if (res?.ok) {
              onNotify?.(`🗑 Đã chuyển "${f.name}" vào Thùng rác Google Drive.`);
              void loadFolders(current.id);
            } else {
              onNotify?.(res?.error || 'Không chuyển được vào Thùng rác Drive.');
            }
          })();
        },
      },
    ];
    openContextMenu(e, items);
  };

  const handleBgContextMenu = (e: React.MouseEvent) => {
    const curLink =
      current.id !== 'sharedWithMe' && current.id !== 'starred' ? driveFolderWebLink(current.id) : '';
    const canPaste = Boolean(clipboardItem && current.id !== 'sharedWithMe' && current.id !== 'starred');
    const items: ContextMenuItem[] = [
      {
        label: '📁 Tạo thư mục mới',
        onSelect: () => newFolderInputRef.current?.focus(),
      },
      ...(canPaste && clipboardItem
        ? [
            {
              label: `📥 Dán "${clipboardItem.file.name}"`,
              hint: '⌘V',
              onSelect: () => void handlePasteClipboardIntoCurrent(),
            },
          ]
        : []),
      {
        label: '🔄 Làm mới',
        separatorBefore: true,
        onSelect: () => void loadFolders(current.id),
      },
      ...(curLink
        ? [
            {
              label: '🔗 Copy link thư mục hiện tại',
              separatorBefore: true,
              onSelect: () => {
                void navigator.clipboard?.writeText(curLink).catch(() => {});
                onNotify?.('📋 Đã copy link thư mục Google Drive!');
              },
            },
          ]
        : []),
    ];
    openContextMenu(e, items);
  };

  const handleRemoteSearch = async () => {
    const q = searchQuery.trim();
    if (!q) {
      void loadFolders(current.id);
      return;
    }
    const api = window.frameBackup;
    if (!api?.searchDriveFolders || !signedIn) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.searchDriveFolders(accountId, q);
      if (res.ok) {
        setFolders(res.folders);
        setIsRemoteSearch(true);
      } else {
        setErrorMsg(res.error || 'Không tìm thấy trên Google Drive.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!signedIn) return;
    const switchedAccount = prevAccountRef.current !== null && prevAccountRef.current !== accountId;
    prevAccountRef.current = accountId;

    if (switchedAccount || !pickerId) {
      const rootStack: DriveStackNode[] = [{ id: 'root', name: 'My Drive' }];
      setStack(rootStack);
      setHighlightId('');
      setSearchQuery('');
      void loadFolders('root');
      return;
    }

    const saved = loadDriveStack(pickerId, accountId);
    const hasSelected = Boolean(selectedFolderId && selectedFolderId !== 'root');
    if (hasSelected || saved.length >= 2) {
      const { browseStack, highlightId: hl } = resolveReopenDriveStack(saved, selectedFolderId || undefined);
      setStack(browseStack);
      setHighlightId(hl);
      setSearchQuery('');
      void loadFolders(browseStack[browseStack.length - 1].id);
    } else {
      const rootStack: DriveStackNode[] = [{ id: 'root', name: 'My Drive' }];
      setStack(rootStack);
      setHighlightId('');
      setSearchQuery('');
      void loadFolders('root');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, signedIn, pickerId, loadFolders]);

  const commitSelectFolder = (folder: { id: string; name: string; webViewLink: string }, finalStack: DriveStackNode[]) => {
    if (pickerId) saveDriveStack(pickerId, accountId, finalStack);
    setHighlightId(folder.id);
    onSelectFolder(folder);
  };

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const api = window.frameBackup;
    if (!api?.createDriveFolder) return;
    setCreating(true);
    setErrorMsg('');
    try {
      const res = await api.createDriveFolder(accountId, current.id, trimmed);
      if (res.ok && res.folder) {
        setNewName('');
        const link = res.webViewLink || driveFolderWebLink(res.folder.id);
        const nextStack = [...stack, { id: res.folder.id, name: res.folder.name }];
        setStack(nextStack);
        setFolders([]);
        setHighlightId(res.folder.id);
        commitSelectFolder(
          { id: res.folder.id, name: res.folder.name, webViewLink: link },
          nextStack
        );
        void loadFolders(res.folder.id);
        onNotify?.(`📁 Đã tạo & mở thư mục "${res.folder.name}" trên Google Drive.`);
      } else {
        const msg = res.error || 'Không tạo được thư mục trên Drive.';
        setErrorMsg(msg);
        onNotify?.(`⚠️ ${msg}`);
      }
    } finally {
      setCreating(false);
    }
  };

  // Lọc nhanh tức thì danh sách đang mở khi người dùng gõ (trước khi bấm Enter tìm toàn Drive)
  const visibleFolders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || isRemoteSearch) return folders;
    return folders.filter((f) => f.name.toLowerCase().includes(q));
  }, [folders, searchQuery, isRemoteSearch]);

  useEffect(() => {
    setRenderLimit(250);
  }, [folders, searchQuery, viewMode]);

  const renderedFolders = useMemo(
    () => (visibleFolders.length > renderLimit ? visibleFolders.slice(0, renderLimit) : visibleFolders),
    [visibleFolders, renderLimit]
  );

  if (!signedIn) return null;

  return (
    <div
      className={`rounded-xl border border-white/[0.08] bg-[#18181c] p-3 text-sm ${
        fullHeight ? 'flex-1 min-h-0 flex flex-col gap-2.5' : 'space-y-2.5'
      } ${className}`}
    >
      {/* v2.5.9 (Mục 3): Thanh chuyển nhanh 3 mục nguồn Google Drive */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {(
          [
            { id: 'root', label: '📁 Drive của tôi', rootName: 'Drive của tôi' },
            { id: 'sharedWithMe', label: '👥 Được chia sẻ', rootName: 'Được chia sẻ' },
            { id: 'starred', label: '⭐ Đánh dấu sao', rootName: 'Đánh dấu sao' },
          ] as const
        ).map((src) => {
          const curRoot = stack[0]?.id || 'root';
          const active = !isRemoteSearch && curRoot === src.id;
          return (
            <button
              key={src.id}
              type="button"
              onClick={() => {
                const nextStack = [{ id: src.id, name: src.rootName }];
                setStack(nextStack);
                setSearchQuery('');
                void loadFolders(src.id);
              }}
              className={`h-8 px-3 rounded-lg text-xs font-bold border transition ${
                active
                  ? 'bg-[#F05A1A] border-orange-400 text-white shadow-sm'
                  : 'bg-[#121215] border-white/[0.08] text-zinc-300 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              {src.label}
            </button>
          );
        })}
      </div>

      {/* Breadcrumb + Lùi + Refresh */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 flex-wrap min-w-0">
          {stack.length > 1 && (
            <button
              type="button"
              onClick={() => navigateToStack(stack.slice(0, -1))}
              className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg bg-[#121215] hover:bg-white/10 border border-white/[0.08] text-xs font-bold text-zinc-200 mr-1 transition"
              title="Quay lại thư mục cha"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Lùi
            </button>
          )}
          {stack.map((s, idx) => (
            <div key={`${s.id}-${idx}`} className="inline-flex items-center gap-1">
              {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />}
              <button
                type="button"
                onClick={() => navigateToStack(stack.slice(0, idx + 1))}
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-sm hover:bg-white/10 transition ${
                  idx === stack.length - 1 ? 'text-orange-400 font-bold' : 'text-zinc-300 font-medium'
                }`}
              >
                {idx === 0 && <Home className="w-3.5 h-3.5" />}
                <span className="truncate max-w-[180px]">{s.name}</span>
              </button>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {!loading && (
            <span className="text-xs font-semibold text-zinc-400 px-1.5 whitespace-nowrap">
              {visibleFolders.length.toLocaleString('vi-VN')} mục
            </span>
          )}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[#121215] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setAndSaveViewMode('grid')}
              className={`h-7 px-2 rounded-md text-xs font-bold inline-flex items-center gap-1 transition ${
                viewMode === 'grid' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
              }`}
              title="Xem dạng Lưới"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setAndSaveViewMode('list')}
              className={`h-7 px-2 rounded-md text-xs font-bold inline-flex items-center gap-1 transition ${
                viewMode === 'list' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
              }`}
              title="Xem dạng Danh sách"
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              void loadFolders(current.id);
            }}
            className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white shrink-0"
            title="Tải lại thư mục"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-orange-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Tìm kiếm tên file / thư mục trên Drive */}
      <div className="flex gap-1.5">
        <div className="flex-1 min-w-0 flex items-center gap-2 bg-[#121215] border border-white/[0.1] focus-within:border-orange-500/60 rounded-lg px-2.5">
          <Search className="w-4 h-4 text-zinc-400 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (!e.target.value.trim() && isRemoteSearch) void loadFolders(current.id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleRemoteSearch();
            }}
            placeholder="Tìm tên file / thư mục (Enter tìm toàn Drive)..."
            className="flex-1 min-w-0 bg-transparent py-2 text-sm text-zinc-100 outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                if (isRemoteSearch) void loadFolders(current.id);
              }}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button
          type="button"
          disabled={loading || !searchQuery.trim()}
          onClick={() => void handleRemoteSearch()}
          className="px-3.5 py-1.5 rounded-lg bg-[#232329] hover:bg-white/[0.12] disabled:opacity-40 border border-white/[0.1] text-zinc-100 text-sm font-semibold shrink-0"
          title="Tìm trên toàn bộ tài khoản Google Drive đang chọn"
        >
          Tìm Drive
        </button>
      </div>

      {/* Create folder — v2.5.24: Bỏ hẳn nút Chọn "..." thừa (tự chọn luôn thư mục đang mở) để ô nhập rộng rãi */}
      <div className="flex gap-1.5">
        <input
          ref={newFolderInputRef}
          type="text"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleCreate();
          }}
          placeholder="Tên thư mục mới..."
          className="flex-1 min-w-0 bg-[#121215] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-zinc-100 outline-none focus:border-orange-500/70"
        />
        <button
          type="button"
          disabled={creating || !newName.trim()}
          onClick={() => void handleCreate()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-sm font-semibold shrink-0"
        >
          {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderPlus className="w-4 h-4" />}
          Thư mục mới
        </button>
        {allowSelectCurrent && !onCurrentFolderChange && current.id !== 'root' && current.id !== 'sharedWithMe' && current.id !== 'starred' && (
          <button
            type="button"
            onClick={() =>
              commitSelectFolder(
                {
                  id: current.id,
                  name: current.name,
                  webViewLink: driveFolderWebLink(current.id),
                },
                stack
              )
            }
            className="px-3.5 py-1.5 rounded-lg bg-orange-500/20 hover:bg-orange-500/35 border border-orange-500/40 text-orange-100 text-sm font-semibold shrink-0"
          >
            Chọn "{current.name}"
          </button>
        )}
      </div>

      {isRemoteSearch && (
        <div className="flex items-center justify-between text-xs text-orange-300 px-1">
          <span>Kết quả tìm toàn Drive cho "{searchQuery.trim()}" ({visibleFolders.length})</span>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              void loadFolders(current.id);
            }}
            className="underline hover:text-white"
          >
            Quay lại {current.name}
          </button>
        </div>
      )}

      {errorMsg && <div className="text-red-300 text-xs px-1">{errorMsg}</div>}

      {/* Folder & Media list / grid — v2.5.16 hiển thị ĐẦY ĐỦ Thư mục con + Hình ảnh + Video Source kèm thumbnail & Quick-Look Preview */}
      {(() => {
        const previewableFiles = visibleFolders.filter((f) => !f.isFolder);
        const qlIndex = quickLookFile ? previewableFiles.findIndex((x) => x.id === quickLookFile.id) : -1;
        return (
          <>
      <div
        tabIndex={0}
        onKeyDown={(e) => {
          const tag = (e.target as HTMLElement | null)?.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
          if (e.key === 'Escape' && quickLookFile) {
            e.preventDefault();
            setQuickLookFile(null);
            return;
          }
          if (quickLookFile && e.key === 'ArrowRight' && qlIndex >= 0 && qlIndex < previewableFiles.length - 1) {
            e.preventDefault();
            setQuickLookFile(previewableFiles[qlIndex + 1]);
            return;
          }
          if (quickLookFile && e.key === 'ArrowLeft' && qlIndex > 0) {
            e.preventDefault();
            setQuickLookFile(previewableFiles[qlIndex - 1]);
            return;
          }
          if (e.key === ' ' && !e.repeat) {
            if (quickLookFile) {
              e.preventDefault();
              setQuickLookFile(null);
              return;
            }
            const target = previewableFiles.find((x) => x.id === activePreviewId) || previewableFiles[0];
            if (target) {
              e.preventDefault();
              setQuickLookFile(target);
            }
          }
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (renderLimit < visibleFolders.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 400) {
            setRenderLimit((prev) => Math.min(visibleFolders.length, prev + 250));
          }
        }}
        onContextMenu={(e) => handleBgContextMenu(e)}
        className={`${fullHeight ? 'flex-1 min-h-0' : 'max-h-72'} overflow-y-auto pr-1 outline-none`}
      >
        {loading ? (
          <div className="py-6 text-center text-zinc-400 flex items-center justify-center gap-2 text-sm">
            <Loader2 className="w-4 h-4 animate-spin text-orange-400" /> Đang tải toàn bộ thư mục &amp; file Drive...
          </div>
        ) : visibleFolders.length === 0 ? (
          <div className="py-4 text-center text-zinc-500 text-sm">Thư mục trống (0 mục)</div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
            {renderedFolders.map((f) => {
              const isSelected = Boolean(highlightId && f.id === highlightId);
              const isFocused = activePreviewId === f.id;
              const isVid = isDriveVideo(f);
              const isImg = isDriveImage(f);
              const isOther = !f.isFolder && !isImg && !isVid;
              const thumbUrl =
                !f.isFolder && !isOther && !brokenThumbs[f.id] && (f.thumbnailLink || isImg || isVid)
                  ? buildDriveThumbUrl(accountId, f.id, f.thumbnailLink, 400)
                  : '';
              const durText = formatDuration(f.durationSec);

              return (
                <div
                  key={f.id}
                  style={{ contentVisibility: 'auto' }}
                  onClick={() => {
                    if (f.isFolder) {
                      navigateToStack([...stack, { id: f.id, name: f.name }]);
                    } else {
                      setActivePreviewId(f.id);
                    }
                  }}
                  onDoubleClick={() => {
                    if (!f.isFolder && !isOther) setQuickLookFile(f);
                  }}
                  onContextMenu={(e) => handleItemContextMenu(e, f)}
                  className={`group rounded-xl p-2 border flex flex-col items-center justify-between gap-1.5 cursor-pointer transition ${
                    isSelected
                      ? 'bg-orange-500/15 border-[#F05A1A] ring-1 ring-orange-500/40'
                      : isFocused
                        ? 'bg-white/[0.06] border-orange-400/60'
                        : 'bg-[#121215] hover:bg-white/[0.08] border-white/[0.06] hover:border-orange-500/40'
                  }`}
                >
                  <div className="relative w-full aspect-[4/3] rounded-lg bg-[#18181c] overflow-hidden flex items-center justify-center">
                    {f.isFolder ? (
                      <Folder className="w-9 h-9 text-[#F05A1A] group-hover:scale-105 transition" />
                    ) : thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={f.name}
                        loading="lazy"
                        decoding="async"
                        onError={() => setBrokenThumbs((prev) => ({ ...prev, [f.id]: true }))}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition"
                      />
                    ) : isVid ? (
                      <Film className="w-8 h-8 text-sky-400" />
                    ) : isImg ? (
                      <ImageIcon className="w-8 h-8 text-zinc-400" />
                    ) : (
                      <span className="px-2 py-1 rounded-md bg-zinc-800 border border-white/10 text-xs font-mono font-extrabold text-zinc-300">
                        {extBadgeLabel(f.name)}
                      </span>
                    )}

                    {isVid && (
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-bold text-white inline-flex items-center gap-1 border border-white/15">
                        <Play className="w-2.5 h-2.5 fill-white" /> {durText || 'VIDEO'}
                      </span>
                    )}

                    {!f.isFolder && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActivePreviewId(f.id);
                          setQuickLookFile(f);
                        }}
                        title="Xem nhanh Preview (Space)"
                        className="absolute top-1.5 right-1.5 p-1 rounded-md bg-black/75 hover:bg-[#F05A1A] text-white opacity-0 group-hover:opacity-100 transition"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="w-full text-center">
                    <div className="text-xs font-semibold text-zinc-100 truncate" title={f.name}>
                      {f.name}
                    </div>
                    {!f.isFolder && (
                      <div className="text-[10px] text-zinc-500 mt-0.5">
                        {formatBytes(f.sizeBytes)}
                      </div>
                    )}
                  </div>

                  {f.isFolder ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        commitSelectFolder(
                          { id: f.id, name: f.name, webViewLink: driveFolderWebLink(f.id) },
                          [...stack, { id: f.id, name: f.name }]
                        );
                      }}
                      className={`w-full py-1 rounded-lg border text-xs font-semibold transition ${
                        isSelected
                          ? 'bg-[#F05A1A] border-orange-400 text-white'
                          : 'bg-orange-500/20 hover:bg-[#F05A1A] border-orange-500/40 text-orange-100 hover:text-white'
                      }`}
                    >
                      {isSelected ? '✓ Đang chọn' : 'Chọn'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActivePreviewId(f.id);
                        setQuickLookFile(f);
                      }}
                      className="w-full py-1 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/10 text-[11px] font-semibold text-zinc-200 transition"
                    >
                      Xem trước
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-1">
            {renderedFolders.map((f) => {
              const isSelected = Boolean(highlightId && f.id === highlightId);
              const isFocused = activePreviewId === f.id;
              const isVid = isDriveVideo(f);
              const isImg = isDriveImage(f);
              const isOther = !f.isFolder && !isImg && !isVid;
              const thumbUrl =
                !f.isFolder && !isOther && !brokenThumbs[f.id] && (f.thumbnailLink || isImg || isVid)
                  ? buildDriveThumbUrl(accountId, f.id, f.thumbnailLink, 240)
                  : '';
              const durText = formatDuration(f.durationSec);

              return (
                <div
                  key={f.id}
                  style={{ contentVisibility: 'auto' }}
                  onClick={() => {
                    if (!f.isFolder) setActivePreviewId(f.id);
                  }}
                  onDoubleClick={() => {
                    if (!f.isFolder) setQuickLookFile(f);
                  }}
                  onContextMenu={(e) => handleItemContextMenu(e, f)}
                  className={`flex items-center justify-between gap-2 py-2 px-2.5 rounded-xl border transition ${
                    isSelected
                      ? 'bg-orange-500/15 border-[#F05A1A] ring-1 ring-orange-500/40'
                      : isFocused
                        ? 'bg-white/[0.07] border-orange-400/50'
                        : 'bg-white/[0.02] hover:bg-white/[0.08] border-transparent hover:border-orange-500/35'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (f.isFolder) {
                        navigateToStack([...stack, { id: f.id, name: f.name }]);
                      } else {
                        setActivePreviewId(f.id);
                      }
                    }}
                    className="flex-1 min-w-0 flex items-center gap-2.5 text-left text-zinc-100 hover:text-white"
                    title={f.isFolder ? 'Bấm để mở vào trong' : `${f.name} (Bấm đúp hoặc Space để xem trước)`}
                  >
                    {f.isFolder ? (
                      <Folder className="w-5 h-5 shrink-0 text-[#F05A1A]" />
                    ) : thumbUrl ? (
                      <div className="relative w-9 h-9 rounded-lg overflow-hidden bg-black shrink-0 border border-white/10">
                        <img
                          src={thumbUrl}
                          alt={f.name}
                          loading="lazy"
                          decoding="async"
                          onError={() => setBrokenThumbs((prev) => ({ ...prev, [f.id]: true }))}
                          className="w-full h-full object-cover"
                        />
                        {isVid && (
                          <span className="absolute inset-0 flex items-center justify-center bg-black/35">
                            <Play className="w-3.5 h-3.5 text-white fill-white" />
                          </span>
                        )}
                      </div>
                    ) : isVid ? (
                      <Film className="w-5 h-5 shrink-0 text-sky-400" />
                    ) : isImg ? (
                      <ImageIcon className="w-5 h-5 shrink-0 text-zinc-400" />
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-zinc-800 border border-white/10 text-[9.5px] font-mono font-extrabold text-zinc-300 shrink-0">
                        {extBadgeLabel(f.name)}
                      </span>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium">{f.name}</div>
                      {!f.isFolder && (
                        <div className="text-[11px] text-zinc-400">
                          {formatBytes(f.sizeBytes)}
                          {durText ? ` · ▶ ${durText}` : ''}
                        </div>
                      )}
                    </div>

                    {f.isFolder && f.canAddChildren === false && (
                      <span className="px-1.5 py-0.5 rounded bg-zinc-700/60 text-zinc-300 text-[10px] font-semibold shrink-0">
                        Chỉ xem
                      </span>
                    )}
                    {isSelected && (
                      <span className="px-2 py-0.5 rounded-full bg-[#F05A1A] text-white text-[10px] font-bold shrink-0">
                        Đang chọn
                      </span>
                    )}
                  </button>

                  {f.isFolder ? (
                    <button
                      type="button"
                      onClick={() => {
                        commitSelectFolder(
                          { id: f.id, name: f.name, webViewLink: driveFolderWebLink(f.id) },
                          [...stack, { id: f.id, name: f.name }]
                        );
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold shrink-0 transition ${
                        isSelected
                          ? 'bg-[#F05A1A] border-orange-400 text-white'
                          : 'bg-orange-500/20 hover:bg-[#F05A1A] border-orange-500/40 text-orange-100 hover:text-white'
                      }`}
                    >
                      Chọn
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActivePreviewId(f.id);
                        setQuickLookFile(f);
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/[0.05] hover:bg-[#F05A1A] text-xs font-semibold text-zinc-200 hover:text-white shrink-0 inline-flex items-center gap-1 transition"
                    >
                      <Eye className="w-3.5 h-3.5" /> Xem
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* v2.5.24: Modal Đổi tên trực tiếp trên Google Drive */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !renaming && setRenameTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#121215] border border-white/15 shadow-2xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white">✏️ Đổi tên trên Google Drive</h3>
              <button
                type="button"
                disabled={renaming}
                onClick={() => setRenameTarget(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleRenameSubmit();
                if (e.key === 'Escape' && !renaming) setRenameTarget(null);
              }}
              className="w-full h-9 px-3 rounded-xl bg-[#09090b] border border-white/15 focus:border-[#F05A1A] text-sm text-white outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={renaming}
                onClick={() => setRenameTarget(null)}
                className="px-3 py-1.5 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/10 text-xs font-bold text-zinc-300"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={renaming || !renameValue.trim()}
                onClick={() => void handleRenameSubmit()}
                className="px-4 py-1.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-45 text-white text-xs font-extrabold inline-flex items-center gap-1.5"
              >
                {renaming && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Lưu tên mới
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick-Look Preview Modal cho Ảnh & Video Source trong DriveFolderBrowser (hỗ trợ ← / → / Space / Esc) */}
      {quickLookFile && (
        <div
          className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setQuickLookFile(null)}
        >
          <div
            className="max-w-4xl w-full max-h-[88vh] rounded-2xl bg-[#121215] border border-white/15 shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#18181c] border-b border-white/10 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">{quickLookFile.name}</div>
                <div className="text-xs text-zinc-400">
                  {formatBytes(quickLookFile.sizeBytes)}
                  {formatDuration(quickLookFile.durationSec) ? ` · ▶ ${formatDuration(quickLookFile.durationSec)}` : ''}
                  {qlIndex >= 0 ? ` · ${qlIndex + 1}/${previewableFiles.length} (← / → chuyển nhanh)` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={qlIndex <= 0}
                  onClick={() => qlIndex > 0 && setQuickLookFile(previewableFiles[qlIndex - 1])}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 text-zinc-100"
                  title="File trước (←)"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={qlIndex < 0 || qlIndex >= previewableFiles.length - 1}
                  onClick={() =>
                    qlIndex >= 0 && qlIndex < previewableFiles.length - 1 && setQuickLookFile(previewableFiles[qlIndex + 1])
                  }
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 text-zinc-100"
                  title="File kế tiếp (→)"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setQuickLookFile(null)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-100"
                  title="Đóng (Esc / Space)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-[380px] bg-black flex items-center justify-center p-3 overflow-hidden">
              {isDriveVideo(quickLookFile) ? (
                <iframe
                  src={`https://drive.google.com/file/d/${encodeURIComponent(quickLookFile.id)}/preview`}
                  title={quickLookFile.name}
                  allow="autoplay; fullscreen"
                  className="w-full h-[68vh] rounded-lg border-0 bg-black"
                />
              ) : isDriveImage(quickLookFile) || quickLookFile.thumbnailLink ? (
                <img
                  src={buildDriveThumbUrl(accountId, quickLookFile.id, quickLookFile.thumbnailLink, 1600)}
                  alt={quickLookFile.name}
                  className="max-w-full max-h-[72vh] object-contain rounded-lg"
                />
              ) : (
                <div className="text-center space-y-2 text-zinc-400">
                  <ImageIcon className="w-10 h-10 mx-auto text-zinc-600" />
                  <div className="text-xs">Không có bản xem trước cho file này trên Google Drive.</div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
          </>
        );
      })()}
    </div>
  );
}
