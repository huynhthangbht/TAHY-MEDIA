import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Film,
  Folder,
  FolderPlus,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  LogIn,
  Play,
  RefreshCw,
  Search,
  Send,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  driveFileWebLink,
  driveFolderWebLink,
  formatBytes,
  type DriveAccountId,
  type DriveAuthStatus,
  type DriveCompressPreset,
  type DriveInfo,
  type DriveRemoteFile,
  type FileEntry,
} from '../types/framebackup';
import { FileIcon, remoteFileMediaType } from './FileIcon';
import { buildDriveThumbUrl } from '../lib/driveThumb';
import { openContextMenu } from '../lib/globalMenu';
import type { ContextMenuItem } from './layout/ContextMenu';

type PaneSide = 'left' | 'right';
type PaneSourceKind = 'local' | 'drive' | 'link';
type DriveRootTab = 'my-drive' | 'shared' | 'starred';
type SortKey = 'name' | 'size' | 'date' | 'type';

interface UnifiedItem {
  id: string; // local fullPath OR drive fileId
  name: string;
  isFolder: boolean;
  sizeBytes: number;
  mtimeMs: number;
  typeLabel: string;
  mimeType: string;
  thumbnailLink?: string;
  durationSec?: number;
  localEntry?: FileEntry;
  driveFile?: DriveRemoteFile;
}

interface BreadcrumbNode {
  id: string;
  name: string;
}

interface PaneState {
  kind: PaneSourceKind;
  localDir: string;
  driveAccountId: DriveAccountId;
  driveRootTab: DriveRootTab;
  driveStack: BreadcrumbNode[];
  items: UnifiedItem[];
  loading: boolean;
  error: string;
  search: string;
  viewMode: 'grid' | 'list';
  sortKey: SortKey;
  sortAsc: boolean;
  selectedIds: Set<string>;
  lastClickedIdx: number;
  activeItemId: string;
}

const MAC_JUNK_RE = /^(\.DS_Store|\._.*|\.Spotlight-V100|\.Trashes|\.fseventsd)$/i;
const NON_MEDIA_EXT_RE = /\.(xmp|xml|cube|json|txt|pdf|zip|7z|rar|lrcat|srt|ass|csv|doc|docx|xls|xlsx|ppt|pptx|md|log|ini|cfg)$/i;

function isMacJunk(name: string): boolean {
  return MAC_JUNK_RE.test(name);
}

function isNonMediaSidecar(name: string): boolean {
  return NON_MEDIA_EXT_RE.test(name);
}

function isGoogleWorkspaceDoc(it: UnifiedItem): boolean {
  return !it.isFolder && (it.mimeType || '').startsWith('application/vnd.google-apps.') && it.mimeType !== 'application/vnd.google-apps.shortcut';
}

function googleDocBadgeLabel(mime: string): string {
  if (mime.includes('document')) return 'DOC';
  if (mime.includes('spreadsheet')) return 'SHEET';
  if (mime.includes('presentation')) return 'SLIDE';
  if (mime.includes('form')) return 'FORM';
  return 'GDOC';
}

function isVideoItem(it: UnifiedItem): boolean {
  if (it.isFolder || isNonMediaSidecar(it.name) || isGoogleWorkspaceDoc(it)) return false;
  return (
    (it.mimeType || '').startsWith('video/') ||
    /\.(mp4|mov|mxf|avi|mkv|mts|m2ts|webm|r3d|braw)$/i.test(it.name)
  );
}

function isImageItem(it: UnifiedItem): boolean {
  if (it.isFolder || isNonMediaSidecar(it.name) || isGoogleWorkspaceDoc(it)) return false;
  return (
    (it.mimeType || '').startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|heic|heif|arw|cr2|cr3|nef|dng|raf|orf|rw2|tif|tiff)$/i.test(it.name)
  );
}

function extTypeLabel(name: string, isFolder: boolean): string {
  if (isFolder) return 'Thư mục';
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return 'Tệp';
  return name.slice(dot + 1).toUpperCase();
}

function fmtShortDate(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yy} ${hh}:${mi}`;
}

function fmtDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function quotaFreeLabel(auth?: DriveAuthStatus): string {
  if (!auth?.quotaLimitBytes || auth.quotaUsageBytes === undefined || auth.quotaLimitBytes <= 0) return '';
  return `Trống ${formatBytes(Math.max(0, auth.quotaLimitBytes - auth.quotaUsageBytes))}`;
}

function buildLocalBreadcrumbs(dirPath: string): BreadcrumbNode[] {
  const clean = (dirPath || '').replace(/\/+$/, '');
  if (!clean) return [{ id: '/', name: 'Macintosh HD' }];
  const parts = clean.split('/').filter(Boolean);
  const out: BreadcrumbNode[] = [];
  let acc = '';
  for (const p of parts) {
    acc += `/${p}`;
    out.push({ id: acc, name: p });
  }
  return out;
}

function loadSavedViewMode(side: PaneSide): 'grid' | 'list' {
  try {
    return localStorage.getItem(`tahy_air_explorer_view_${side}`) === 'grid' ? 'grid' : 'list';
  } catch {
    return 'list';
  }
}

export interface AirExplorerDualPaneProps {
  isActive: boolean;
  drives: DriveInfo[];
  initialLocalDir: string;
  driveAccounts: DriveAuthStatus[];
  selectedDriveAccountId: DriveAccountId;
  uploadPack: 'none' | 'pack' | string;
  onToggleUploadPack: () => void;
  driveCompressPreset?: DriveCompressPreset;
  onDriveCompressPresetChange?: (v: DriveCompressPreset) => void;
  busy: boolean;
  onOpenAuth: () => void;
  onOpenLocalCull?: (dirPath: string) => void;
  onOpenDriveCull?: (accountId: DriveAccountId, folderId: string, folderName?: string) => void;
  onOpenShare?: (urlOrId: string, name?: string) => void;
  onUploadLocalToDrive: (localPaths: string[], sourceDir: string, destAccountId: DriveAccountId, destFolderId: string) => Promise<void>;
  onCopyLocalToLocal: (sourceDir: string, destDir: string, paths: string[]) => Promise<void>;
  onNotify: (msg: string) => void;
}

/**
 * v2.5.19: Tab DRIVE duy nhất 1 màn hình 2 cột đối xứng 50/50 chuẩn Air Explorer
 * (Mac ↔ Drive, Drive 1 ↔ Drive 2, Mac ↔ Mac, Link Drive bất kỳ ↔ Mac / Drive) — Obsidian Black + TAHY Orange.
 */
export function AirExplorerDualPane({
  isActive,
  drives,
  initialLocalDir,
  driveAccounts,
  selectedDriveAccountId,
  uploadPack,
  onToggleUploadPack,
  driveCompressPreset,
  onDriveCompressPresetChange,
  busy,
  onOpenAuth,
  onOpenShare,
  onUploadLocalToDrive,
  onCopyLocalToLocal,
  onNotify,
}: AirExplorerDualPaneProps) {
  const signedInAccounts = useMemo(() => driveAccounts.filter((a) => a.signedIn), [driveAccounts]);
  const defaultDriveAcc: DriveAccountId =
    signedInAccounts.find((a) => (a.accountId || 'primary') === selectedDriveAccountId)?.accountId ||
    signedInAccounts[0]?.accountId ||
    'primary';

  const makeInitialPane = (side: PaneSide): PaneState => {
    const isLeft = side === 'left';
    const startLocal = initialLocalDir || drives[0]?.mountPath || '/';
    return {
      kind: isLeft ? 'local' : signedInAccounts.length > 0 ? 'drive' : 'local',
      localDir: startLocal,
      driveAccountId: defaultDriveAcc,
      driveRootTab: 'my-drive',
      driveStack: [{ id: 'root', name: 'Drive của tôi' }],
      items: [],
      loading: false,
      error: '',
      search: '',
      viewMode: loadSavedViewMode(side),
      sortKey: 'name',
      sortAsc: true,
      selectedIds: new Set(),
      lastClickedIdx: -1,
      activeItemId: '',
    };
  };

  const [left, setLeft] = useState<PaneState>(() => makeInitialPane('left'));
  const [right, setRight] = useState<PaneState>(() => makeInitialPane('right'));
  const [focusedSide, setFocusedSide] = useState<PaneSide>('right');
  const [transferBusy, setTransferBusy] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const [newFolderSide, setNewFolderSide] = useState<PaneSide | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [dragOverSide, setDragOverSide] = useState<PaneSide | null>(null);
  const [clipboard, setClipboard] = useState<{ side: PaneSide; items: UnifiedItem[] } | null>(null);
  const [hideXmp, setHideXmp] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tahy_air_explorer_hide_xmp') === '1';
    } catch {
      return false;
    }
  });
  const [externalLinkInput, setExternalLinkInput] = useState('');
  const [externalLinkBusy, setExternalLinkBusy] = useState(false);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});

  // Quick-Look Preview state
  const [quickLook, setQuickLook] = useState<{ side: PaneSide; item: UnifiedItem } | null>(null);
  // v2.5.22 + v2.5.23: Dialog đổi tên trực tiếp trên Google Drive & Trên máy (từ menu chuột phải / phím F2)
  const [renameTarget, setRenameTarget] = useState<{
    kind: 'drive' | 'local';
    side: PaneSide;
    accountId?: DriveAccountId;
    item: UnifiedItem;
  } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);

  const dragPayloadRef = useRef<{ fromSide: PaneSide; items: UnifiedItem[] } | null>(null);
  // v2.5.22: Tách biệt tuyệt đối state + sequence guard giữa Khung Trái & Khung Phải (không bao giờ ghi đè chéo!)
  const leftRef = useRef(left);
  const rightRef = useRef(right);
  leftRef.current = left;
  rightRef.current = right;
  const reqSeqRef = useRef<{ left: number; right: number }>({ left: 0, right: 0 });

  const getSetter = (side: PaneSide) => (side === 'left' ? setLeft : setRight);
  const getPane = (side: PaneSide) => (side === 'left' ? leftRef.current : rightRef.current);

  const loadPaneContents = useCallback(
    async (side: PaneSide, override?: Partial<Pick<PaneState, 'kind' | 'localDir' | 'driveAccountId' | 'driveRootTab' | 'driveStack'>>) => {
      const setter = side === 'left' ? setLeft : setRight;
      const cur = side === 'left' ? leftRef.current : rightRef.current;
      const kind = override?.kind ?? cur.kind;
      const localDir = override?.localDir ?? cur.localDir;
      const driveAccountId = override?.driveAccountId ?? cur.driveAccountId;
      const driveRootTab = override?.driveRootTab ?? cur.driveRootTab;
      const driveStack = override?.driveStack ?? cur.driveStack;
      const mySeq = ++reqSeqRef.current[side];
      const switchingSourceOrDir =
        override?.kind !== undefined ||
        override?.localDir !== undefined ||
        override?.driveAccountId !== undefined ||
        override?.driveRootTab !== undefined ||
        override?.driveStack !== undefined;

      setter((p) => ({
        ...p,
        ...override,
        ...(switchingSourceOrDir ? { items: [] } : {}),
        loading: true,
        error: '',
        selectedIds: new Set(),
        lastClickedIdx: -1,
      }));

      try {
        if (kind === 'link') {
          if (driveStack.length === 0) {
            if (reqSeqRef.current[side] !== mySeq) return;
            setter((p) => (p.kind !== 'link' ? p : { ...p, items: [], loading: false, error: '' }));
            return;
          }
          const currentNode = driveStack[driveStack.length - 1];
          const res = await window.frameBackup?.listDriveFolders?.(driveAccountId, currentNode.id);
          if (reqSeqRef.current[side] !== mySeq) return;
          if (!res?.ok) {
            setter((p) =>
              p.kind !== 'link'
                ? p
                : {
                    ...p,
                    items: [],
                    loading: false,
                    error: res?.error || 'Không tải được dữ liệu từ link Google Drive.',
                  }
            );
            return;
          }
          const mapped: UnifiedItem[] = (res.folders || [])
            .filter((f) => !isMacJunk(f.name))
            .map((f) => ({
              id: f.id,
              name: f.name,
              isFolder: f.isFolder,
              sizeBytes: f.sizeBytes || 0,
              mtimeMs: f.modifiedTime ? Date.parse(f.modifiedTime) || 0 : 0,
              typeLabel:
                f.mimeType?.startsWith('application/vnd.google-apps.') && !f.isFolder
                  ? googleDocBadgeLabel(f.mimeType)
                  : extTypeLabel(f.name, f.isFolder),
              mimeType: f.mimeType || '',
              thumbnailLink: isNonMediaSidecar(f.name) ? undefined : f.thumbnailLink,
              durationSec: f.durationSec,
              driveFile: f,
            }));
          setter((p) => (p.kind !== 'link' ? p : { ...p, items: mapped, loading: false, error: '' }));
          return;
        }
        if (kind === 'local') {
          const entries = (await window.frameBackup?.listDirectory?.(localDir)) || [];
          if (reqSeqRef.current[side] !== mySeq) return;
          const mapped: UnifiedItem[] = entries
            .filter((e) => !isMacJunk(e.name))
            .map((e) => ({
              id: e.fullPath,
              name: e.name,
              isFolder: e.isDirectory,
              sizeBytes: e.sizeBytes || 0,
              mtimeMs: e.mtimeMs || 0,
              typeLabel: extTypeLabel(e.name, e.isDirectory),
              mimeType: '',
              localEntry: e,
            }));
          setter((p) => (p.kind !== 'local' ? p : { ...p, items: mapped, loading: false, error: '' }));
        } else {
          const currentNode = driveStack[driveStack.length - 1] || { id: 'root', name: 'Drive của tôi' };
          const parentId =
            driveStack.length === 1
              ? driveRootTab === 'shared'
                ? 'sharedWithMe'
                : driveRootTab === 'starred'
                  ? 'starred'
                  : 'root'
              : currentNode.id;

          const res = await window.frameBackup?.listDriveFolders?.(driveAccountId, parentId);
          if (reqSeqRef.current[side] !== mySeq) return;
          if (!res?.ok) {
            setter((p) =>
              p.kind !== 'drive'
                ? p
                : {
                    ...p,
                    items: [],
                    loading: false,
                    error: res?.error || 'Không tải được dữ liệu Google Drive.',
                  }
            );
            return;
          }
          const mapped: UnifiedItem[] = (res.folders || [])
            .filter((f) => !isMacJunk(f.name))
            .map((f) => ({
              id: f.id,
              name: f.name,
              isFolder: f.isFolder,
              sizeBytes: f.sizeBytes || 0,
              mtimeMs: f.modifiedTime ? Date.parse(f.modifiedTime) || 0 : 0,
              typeLabel: f.mimeType?.startsWith('application/vnd.google-apps.') && !f.isFolder
                ? googleDocBadgeLabel(f.mimeType)
                : extTypeLabel(f.name, f.isFolder),
              mimeType: f.mimeType || '',
              thumbnailLink: isNonMediaSidecar(f.name) ? undefined : f.thumbnailLink,
              durationSec: f.durationSec,
              driveFile: f,
            }));
          setter((p) => (p.kind !== 'drive' ? p : { ...p, items: mapped, loading: false, error: '' }));
        }
      } catch (err) {
        if (reqSeqRef.current[side] !== mySeq) return;
        setter((p) => ({
          ...p,
          items: [],
          loading: false,
          error: err instanceof Error ? err.message : 'Lỗi đọc thư mục.',
        }));
      }
    },
    []
  );

  // Initial load on mount
  const initDoneRef = useRef(false);
  useEffect(() => {
    if (initDoneRef.current) return;
    initDoneRef.current = true;
    void loadPaneContents('left');
    void loadPaneContents('right');
  }, [loadPaneContents]);

  const switchLeftToExternalLink = useCallback(() => {
    reqSeqRef.current.left += 1;
    setFocusedSide('left');
    setLeft((p) => ({
      ...p,
      kind: 'link',
      driveAccountId: p.driveAccountId || defaultDriveAcc,
      driveStack: [],
      items: [],
      selectedIds: new Set(),
      error: '',
      loading: false,
    }));
  }, [defaultDriveAcc]);

  const handleInspectExternalLink = async () => {
    const raw = externalLinkInput.trim();
    if (!raw) {
      onNotify('Hãy dán link file hoặc thư mục Google Drive cần kiểm tra.');
      return;
    }
    setExternalLinkBusy(true);
    try {
      const m =
        raw.match(/\/folders\/([a-zA-Z0-9_-]+)/) ||
        raw.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
        raw.match(/[?&]id=([a-zA-Z0-9_-]+)/);
      const parsedId = m ? m[1] : /^[a-zA-Z0-9_-]{15,}$/.test(raw) ? raw : '';
      if (!parsedId) {
        onNotify('Link Google Drive không hợp lệ.');
        return;
      }
      // v2.5.20: Tự động dùng tài khoản Drive mặc định; nếu gặp lỗi 403/404 thì tự fallback sang tài khoản Drive tiếp theo
      const candidateAccounts: DriveAccountId[] = [];
      const primaryAcc = left.driveAccountId || defaultDriveAcc;
      if (primaryAcc) candidateAccounts.push(primaryAcc);
      for (const acc of signedInAccounts) {
        const aid = acc.accountId || 'primary';
        if (!candidateAccounts.includes(aid)) candidateAccounts.push(aid);
      }
      if (candidateAccounts.length === 0) candidateAccounts.push('primary');

      let inspectRes: Awaited<ReturnType<NonNullable<NonNullable<typeof window.frameBackup>['inspectDriveLink']>>> | undefined;
      let resolvedAccountId: DriveAccountId = candidateAccounts[0];
      for (const accId of candidateAccounts) {
        const res = await window.frameBackup?.inspectDriveLink?.({
          urlOrId: raw,
          accountId: accId,
        });
        if (res?.ok) {
          inspectRes = res;
          resolvedAccountId = accId;
          break;
        }
        inspectRes = res;
      }

      if (inspectRes?.ok && inspectRes.isFolder) {
        const rootNode = { id: inspectRes.id || parsedId, name: inspectRes.name || 'Link Drive' };
        await loadPaneContents('left', {
          kind: 'link',
          driveAccountId: resolvedAccountId,
          driveStack: [rootNode],
        });
      } else if (inspectRes?.ok && inspectRes.id) {
        const single: UnifiedItem = {
          id: inspectRes.id,
          name: inspectRes.name || 'File Drive',
          isFolder: false,
          sizeBytes: inspectRes.totalBytes || 0,
          mtimeMs: Date.now(),
          typeLabel: extTypeLabel(inspectRes.name || 'File', false),
          mimeType: inspectRes.mimeType || '',
        };
        setLeft((p) => ({
          ...p,
          kind: 'link',
          driveAccountId: resolvedAccountId,
          driveStack: [{ id: inspectRes.id!, name: inspectRes.name || 'File Drive' }],
          items: [single],
          selectedIds: new Set([single.id]),
          loading: false,
          error: '',
        }));
      } else {
        // Fallback: thử list trực tiếp như 1 folder ID
        await loadPaneContents('left', {
          kind: 'link',
          driveAccountId: resolvedAccountId,
          driveStack: [{ id: parsedId, name: 'Thư mục Link Drive' }],
        });
      }
    } finally {
      setExternalLinkBusy(false);
    }
  };

  // If user signs in to Drive later, auto-switch right pane to Drive if empty
  useEffect(() => {
    if (signedInAccounts.length > 0 && right.kind === 'local' && right.items.length === 0) {
      const acc = signedInAccounts[0].accountId || 'primary';
      void loadPaneContents('right', {
        kind: 'drive',
        driveAccountId: acc,
        driveRootTab: 'my-drive',
        driveStack: [{ id: 'root', name: 'Drive của tôi' }],
      });
    }
  }, [signedInAccounts.length]);

  const filterAndSort = useCallback((p: PaneState): UnifiedItem[] => {
    const q = p.search.trim().toLowerCase();
    const list = p.items.filter((it) => {
      if (hideXmp && !it.isFolder && /\.xmp$/i.test(it.name)) return false;
      if (q && !it.name.toLowerCase().includes(q)) return false;
      return true;
    });
    list.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      let cmp = 0;
      if (p.sortKey === 'name') {
        cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      } else if (p.sortKey === 'size') {
        cmp = a.sizeBytes - b.sizeBytes;
      } else if (p.sortKey === 'date') {
        cmp = a.mtimeMs - b.mtimeMs;
      } else {
        cmp = a.typeLabel.localeCompare(b.typeLabel);
      }
      return p.sortAsc ? cmp : -cmp;
    });
    return list;
  }, [hideXmp]);

  const leftVisible = useMemo(() => filterAndSort(left), [left, filterAndSort]);
  const rightVisible = useMemo(() => filterAndSort(right), [right, filterAndSort]);

  const handleTransfer = useCallback(
    async (fromSide: PaneSide, explicitItems?: UnifiedItem[]) => {
      if (busy || transferBusy) return;
      const toSide: PaneSide = fromSide === 'left' ? 'right' : 'left';
      const src = fromSide === 'left' ? left : right;
      const dst = toSide === 'left' ? left : right;
      const srcVisible = fromSide === 'left' ? leftVisible : rightVisible;

      const selectedItems =
        explicitItems && explicitItems.length > 0
          ? explicitItems
          : srcVisible.filter((it) => src.selectedIds.has(it.id));

      const srcIsDriveLike = src.kind === 'drive' || src.kind === 'link';

      // Case 1: Local -> Drive
      if (src.kind === 'local' && dst.kind === 'drive') {
        const dstNode = dst.driveStack[dst.driveStack.length - 1];
        if (!dstNode || dstNode.id === 'sharedWithMe' || dstNode.id === 'shared' || dstNode.id === 'starred') {
          onNotify('Hãy mở 1 thư mục cụ thể trên Google Drive đích trước khi đẩy file lên.');
          return;
        }
        const paths = selectedItems.map((it) => it.id);
        setTransferBusy(true);
        try {
          await onUploadLocalToDrive(paths, src.localDir, dst.driveAccountId, dstNode.id);
          void loadPaneContents(toSide);
        } finally {
          setTransferBusy(false);
        }
        return;
      }

      // Case 2: Drive / Link Drive bất kỳ -> Local
      if (srcIsDriveLike && dst.kind === 'local') {
        if (!dst.localDir) {
          onNotify('Hãy chọn thư mục đích trên máy Mac.');
          return;
        }
        const targets =
          selectedItems.length > 0
            ? selectedItems
            : [
                {
                  id: src.driveStack[src.driveStack.length - 1]?.id || 'root',
                  name: src.driveStack[src.driveStack.length - 1]?.name || 'Drive',
                  isFolder: true,
                } as UnifiedItem,
              ];
        if (!window.frameBackup?.downloadDriveToLocal) {
          onNotify('Chức năng tải Drive về máy chưa sẵn sàng.');
          return;
        }
        setTransferBusy(true);
        try {
          for (const t of targets) {
            const res = await window.frameBackup.downloadDriveToLocal({
              urlOrId: t.id,
              destDir: dst.localDir,
              accountId: src.driveAccountId,
              createRootSubfolder: t.isFolder,
              taskLabel: `Tải "${t.name}" về Mac`,
            });
            if (res?.error) {
              onNotify(`Lỗi tải "${t.name}": ${res.error}`);
            }
          }
          onNotify(`↓ Đã hoàn tất tải ${targets.length} mục về ${dst.localDir}`);
          void loadPaneContents(toSide);
        } finally {
          setTransferBusy(false);
        }
        return;
      }

      // Case 3: Drive / Link Drive bất kỳ -> Drive
      if (srcIsDriveLike && dst.kind === 'drive') {
        const dstNode = dst.driveStack[dst.driveStack.length - 1];
        if (!dstNode || dstNode.id === 'sharedWithMe' || dstNode.id === 'shared' || dstNode.id === 'starred') {
          onNotify('Hãy mở 1 thư mục cụ thể trên Google Drive đích.');
          return;
        }
        const targets =
          selectedItems.length > 0
            ? selectedItems
            : [
                {
                  id: src.driveStack[src.driveStack.length - 1]?.id || 'root',
                  name: src.driveStack[src.driveStack.length - 1]?.name || 'Drive',
                  isFolder: true,
                } as UnifiedItem,
              ];
        if (!window.frameBackup?.copyDriveToDrive) {
          onNotify('Chức năng chuyển Drive ↔ Drive chưa sẵn sàng.');
          return;
        }
        setTransferBusy(true);
        try {
          for (const t of targets) {
            const res = await window.frameBackup.copyDriveToDrive({
              sourceUrlOrId: t.id,
              sourceAccountId: src.driveAccountId,
              destFolderUrlOrId: dstNode.id,
              destAccountId: dst.driveAccountId,
              createRootSubfolder: t.isFolder,
              taskLabel: `Chuyển "${t.name}" sang Drive`,
            });
            if (res?.error) {
              onNotify(`Lỗi chuyển "${t.name}": ${res.error}`);
            }
          }
          onNotify(`⇄ Đã hoàn tất chuyển ${targets.length} mục Drive ↔ Drive!`);
          void loadPaneContents(toSide);
        } finally {
          setTransferBusy(false);
        }
        return;
      }

      // Case 4: Local -> Local
      if (src.kind === 'local' && dst.kind === 'local') {
        if (!src.localDir || !dst.localDir || src.localDir === dst.localDir) {
          onNotify('Hãy chọn 2 thư mục Mac khác nhau ở 2 cột.');
          return;
        }
        const paths = selectedItems.map((it) => it.id);
        if (paths.length === 0) {
          onNotify('Hãy chọn ít nhất 1 file/thư mục để chép.');
          return;
        }
        setTransferBusy(true);
        try {
          await onCopyLocalToLocal(src.localDir, dst.localDir, paths);
          void loadPaneContents(toSide);
        } finally {
          setTransferBusy(false);
        }
      }
    },
    [busy, transferBusy, left, right, leftVisible, rightVisible, onUploadLocalToDrive, onCopyLocalToLocal, loadPaneContents, onNotify]
  );

  // Global keyboard shortcuts (ONLY when DRIVE tab isActive!)
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape' && quickLook) {
        e.preventDefault();
        setQuickLook(null);
        return;
      }

      if (quickLook) {
        const list = (quickLook.side === 'left' ? leftVisible : rightVisible).filter((it) => !it.isFolder);
        const idx = list.findIndex((x) => x.id === quickLook.item.id);
        if (e.key === 'ArrowRight' && idx >= 0 && idx < list.length - 1) {
          e.preventDefault();
          setQuickLook({ side: quickLook.side, item: list[idx + 1] });
          return;
        }
        if (e.key === 'ArrowLeft' && idx > 0) {
          e.preventDefault();
          setQuickLook({ side: quickLook.side, item: list[idx - 1] });
          return;
        }
        if (e.key === ' ') {
          e.preventDefault();
          setQuickLook(null);
          return;
        }
        return;
      }

      if (e.key === ' ' && !e.repeat) {
        const p = focusedSide === 'left' ? left : right;
        const vis = focusedSide === 'left' ? leftVisible : rightVisible;
        const targetId = p.activeItemId || Array.from(p.selectedIds)[0];
        const found = vis.find((x) => x.id === targetId && !x.isFolder);
        if (found) {
          e.preventDefault();
          setQuickLook({ side: focusedSide, item: found });
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        const vis = focusedSide === 'left' ? leftVisible : rightVisible;
        getSetter(focusedSide)((p) => ({
          ...p,
          selectedIds: new Set(vis.map((x) => x.id)),
        }));
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
        const p = focusedSide === 'left' ? left : right;
        const vis = focusedSide === 'left' ? leftVisible : rightVisible;
        const sel = vis.filter((x) => p.selectedIds.has(x.id));
        if (sel.length > 0) {
          e.preventDefault();
          setClipboard({ side: focusedSide, items: sel });
          onNotify(`📋 Đã sao chép ${sel.length} mục — bấm Cmd+V ở cột đối diện để chép sang.`);
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
        if (clipboard && clipboard.side !== focusedSide && clipboard.items.length > 0) {
          e.preventDefault();
          void handleTransfer(clipboard.side, clipboard.items);
        }
        return;
      }

      if (e.key === 'F2' && !renameTarget) {
        const p = focusedSide === 'left' ? left : right;
        if (p.kind === 'drive' || p.kind === 'local') {
          const vis = focusedSide === 'left' ? leftVisible : rightVisible;
          const targetId = p.activeItemId || Array.from(p.selectedIds)[0];
          const found = vis.find((x) => x.id === targetId);
          if (found) {
            e.preventDefault();
            setRenameTarget({
              kind: p.kind,
              side: focusedSide,
              accountId: p.kind === 'drive' ? p.driveAccountId : undefined,
              item: found,
            });
            setRenameValue(found.name);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isActive, quickLook, focusedSide, left, right, leftVisible, rightVisible, clipboard, handleTransfer, onNotify]);

  const handleTrashSelected = async (side: PaneSide) => {
    const p = getPane(side);
    if (p.kind !== 'drive' || p.selectedIds.size === 0 || trashing) return;
    const targets = p.items.filter((x) => p.selectedIds.has(x.id));
    if (targets.length === 0) return;
    const ok = window.confirm(
      `Chuyển ${targets.length} mục vào Thùng rác Google Drive?\n(An toàn: chỉ chuyển Thùng rác trashed: true, có thể khôi phục trong 30 ngày)`
    );
    if (!ok) return;
    setTrashing(true);
    try {
      const res = await window.frameBackup?.trashDriveItems?.(
        p.driveAccountId,
        targets.map((t) => t.id)
      );
      if (res?.ok) {
        onNotify(`🗑 Đã chuyển ${res.trashed} mục vào Thùng rác Google Drive.`);
        void loadPaneContents(side);
      } else {
        onNotify(res?.error || 'Không chuyển được vào Thùng rác Drive.');
      }
    } finally {
      setTrashing(false);
    }
  };

  const handleCreateFolder = async (side: PaneSide) => {
    const name = newFolderName.trim();
    if (!name || creatingFolder) return;
    const p = getPane(side);
    setCreatingFolder(true);
    try {
      if (p.kind === 'local') {
        const res = await window.frameBackup?.createFolder?.(p.localDir, name);
        if (res?.ok) {
          setNewFolderName('');
          setNewFolderSide(null);
          onNotify(`📁 Đã tạo thư mục "${name}"`);
          void loadPaneContents(side);
        } else {
          onNotify(res?.message || 'Không tạo được thư mục trên Mac.');
        }
      } else {
        const parentId = p.driveStack[p.driveStack.length - 1]?.id || 'root';
        const res = await window.frameBackup?.createDriveFolder?.(p.driveAccountId, parentId, name);
        if (res?.ok) {
          setNewFolderName('');
          setNewFolderSide(null);
          onNotify(`📁 Đã tạo thư mục "${name}" trên Drive`);
          void loadPaneContents(side);
        } else {
          onNotify(res?.error || 'Không tạo được thư mục trên Google Drive.');
        }
      }
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleDeliverClientForTarget = async (accountId: DriveAccountId, urlOrId: string, labelName?: string) => {
    if (!urlOrId || !window.frameBackup?.shareDriveItem) {
      onNotify('Hãy mở hoặc chọn 1 thư mục cụ thể trên Google Drive để giao khách.');
      return;
    }
    const res = await window.frameBackup.shareDriveItem({
      accountId,
      urlOrId,
      mode: 'anyone-reader',
    });
    if (res?.ok && res.webViewLink) {
      const msg = `Dạ TAHY MEDIA gửi bạn link file "${res.name || labelName || 'Show'}" ạ:\n${res.webViewLink}\nBạn kiểm tra và tải về nhé!`;
      await navigator.clipboard?.writeText(msg).catch(() => {});
      onNotify('✓ Đã mở quyền xem & copy sẵn link + tin nhắn Zalo!');
    } else {
      onNotify(res?.error || 'Không bật được quyền xem công khai.');
    }
  };

  const handleRenameSubmit = async () => {
    if (!renameTarget || renaming) return;
    const nextName = renameValue.trim();
    if (!nextName || nextName === renameTarget.item.name) {
      setRenameTarget(null);
      return;
    }
    setRenaming(true);
    try {
      if (renameTarget.kind === 'local') {
        const res = await window.frameBackup?.renamePath?.(renameTarget.item.id, nextName);
        if (res?.ok) {
          onNotify(`✏️ Đã đổi tên thành "${nextName}"`);
          const side = renameTarget.side;
          setRenameTarget(null);
          void loadPaneContents(side);
        } else {
          onNotify(res?.message || 'Không đổi được tên trên máy.');
        }
      } else {
        const res = await window.frameBackup?.renameDriveItem?.(
          renameTarget.accountId || 'primary',
          renameTarget.item.id,
          nextName
        );
        if (res?.ok) {
          onNotify(`✏️ Đã đổi tên thành "${res.name || nextName}"`);
          const side = renameTarget.side;
          setRenameTarget(null);
          void loadPaneContents(side);
        } else {
          onNotify(res?.error || 'Không đổi được tên trên Google Drive.');
        }
      }
    } finally {
      setRenaming(false);
    }
  };

  const handleDriveItemContextMenu = (
    e: React.MouseEvent,
    side: PaneSide,
    p: PaneState,
    it: UnifiedItem,
    visibleItems: UnifiedItem[]
  ) => {
    if (p.kind !== 'drive') return;
    setFocusedSide(side);
    const isAlreadySel = p.selectedIds.has(it.id);
    const selectedTargets = isAlreadySel
      ? visibleItems.filter((x) => p.selectedIds.has(x.id))
      : [it];
    if (!isAlreadySel) {
      getSetter(side)((prev) => ({ ...prev, selectedIds: new Set([it.id]), activeItemId: it.id }));
    }
    const itemUrl = it.isFolder ? driveFolderWebLink(it.id) : driveFileWebLink(it.id);
    const isStarred = Boolean(it.driveFile?.starred);
    const otherSideLabel = side === 'left' ? 'Khung Phải' : 'Khung Trái';

    const menuItems: ContextMenuItem[] = [
      {
        label: `📋 Sao chép (${selectedTargets.length} mục)`,
        hint: '⌘C',
        onSelect: () => {
          setClipboard({ side, items: selectedTargets });
          onNotify(`📋 Đã sao chép ${selectedTargets.length} mục — bấm ⌘V ở ${otherSideLabel} để dán.`);
        },
      },
      {
        label: `→ Chuyển sang ${otherSideLabel}`,
        onSelect: () => void handleTransfer(side, selectedTargets),
      },
      {
        label: '✏️ Đổi tên / Chỉnh sửa',
        hint: 'F2',
        separatorBefore: true,
        disabled: selectedTargets.length !== 1,
        onSelect: () => {
          setRenameTarget({ kind: 'drive', side, accountId: p.driveAccountId, item: it });
          setRenameValue(it.name);
        },
      },
      {
        label: '🔗 Chia sẻ / Copy link',
        onSelect: () => {
          void (async () => {
            const res = await window.frameBackup?.shareDriveItem?.({
              accountId: p.driveAccountId,
              urlOrId: it.id,
              mode: 'anyone-reader',
            });
            const link = res?.webViewLink || itemUrl;
            await navigator.clipboard?.writeText(link).catch(() => {});
            onNotify(res?.ok ? `🔗 Đã bật quyền xem & copy link "${it.name}"!` : `📋 Đã copy link "${it.name}"!`);
          })();
        },
      },
      {
        label: '✈ Giao khách (1 chạm)',
        onSelect: () => void handleDeliverClientForTarget(p.driveAccountId, itemUrl, it.name),
      },
      {
        label: '↗ Mở trên Google Drive',
        onSelect: () => void window.frameBackup?.openExternalUrl?.(itemUrl),
      },
      {
        label: isStarred ? '☆ Bỏ đánh dấu sao' : '⭐ Đánh dấu sao',
        separatorBefore: true,
        disabled: selectedTargets.length !== 1,
        onSelect: () => {
          void (async () => {
            const res = await window.frameBackup?.setDriveStarred?.(p.driveAccountId, it.id, !isStarred);
            if (res?.ok) {
              onNotify(res.starred ? `⭐ Đã đánh dấu sao "${it.name}"` : `☆ Đã bỏ sao "${it.name}"`);
              void loadPaneContents(side);
            } else {
              onNotify(res?.error || 'Không cập nhật được trạng thái sao.');
            }
          })();
        },
      },
      {
        label: `🗑 Chuyển vào Thùng rác (${selectedTargets.length})`,
        separatorBefore: true,
        danger: true,
        onSelect: () => {
          void (async () => {
            const ok = window.confirm(
              `Chuyển ${selectedTargets.length} mục vào Thùng rác Google Drive?\n(An toàn: chỉ chuyển Thùng rác trashed: true, có thể khôi phục trong 30 ngày)`
            );
            if (!ok) return;
            setTrashing(true);
            try {
              const res = await window.frameBackup?.trashDriveItems?.(
                p.driveAccountId,
                selectedTargets.map((t) => t.id)
              );
              if (res?.ok) {
                onNotify(`🗑 Đã chuyển ${res.trashed} mục vào Thùng rác Google Drive.`);
                void loadPaneContents(side);
              } else {
                onNotify(res?.error || 'Không chuyển được vào Thùng rác Drive.');
              }
            } finally {
              setTrashing(false);
            }
          })();
        },
      },
    ];
    openContextMenu(e, menuItems);
  };

  const handleDriveBgContextMenu = (e: React.MouseEvent, side: PaneSide, p: PaneState) => {
    if (p.kind !== 'drive') return;
    setFocusedSide(side);
    const curNode = p.driveStack[p.driveStack.length - 1];
    const curLink =
      curNode && curNode.id !== 'sharedWithMe' && curNode.id !== 'shared' && curNode.id !== 'starred'
        ? driveFolderWebLink(curNode.id)
        : '';
    const menuItems: ContextMenuItem[] = [
      {
        label: '+ Tạo thư mục mới',
        onSelect: () => {
          setNewFolderSide(side);
          setNewFolderName('');
        },
      },
      {
        label: '🔄 Làm mới',
        onSelect: () => void loadPaneContents(side),
      },
      ...(clipboard && clipboard.side !== side && clipboard.items.length > 0
        ? [
            {
              label: `📋 Dán (${clipboard.items.length} mục)`,
              hint: '⌘V',
              separatorBefore: true,
              onSelect: () => void handleTransfer(clipboard.side, clipboard.items),
            },
          ]
        : []),
      ...(curLink
        ? [
            {
              label: '🔗 Copy link thư mục hiện tại',
              separatorBefore: true,
              onSelect: () => {
                void navigator.clipboard?.writeText(curLink).catch(() => {});
                onNotify('📋 Đã copy link thư mục Google Drive!');
              },
            },
          ]
        : []),
    ];
    openContextMenu(e, menuItems);
  };

  // v2.5.23: Menu chuột phải đầy đủ cho Khung Trên máy (SSD/Mac) — cả Lưới & Danh sách + khoảng trống
  const handleLocalItemContextMenu = (
    e: React.MouseEvent,
    side: PaneSide,
    p: PaneState,
    it: UnifiedItem,
    visibleItems: UnifiedItem[]
  ) => {
    if (p.kind !== 'local') return;
    setFocusedSide(side);
    const isAlreadySel = p.selectedIds.has(it.id);
    const selectedTargets = isAlreadySel
      ? visibleItems.filter((x) => p.selectedIds.has(x.id))
      : [it];
    if (!isAlreadySel) {
      getSetter(side)((prev) => ({ ...prev, selectedIds: new Set([it.id]), activeItemId: it.id }));
    }
    const otherSideLabel = side === 'left' ? 'Khung Phải' : 'Khung Trái';
    const canPaste = Boolean(clipboard && clipboard.items.length > 0 && clipboard.side !== side);
    const canQuickLook = !it.isFolder && !isNonMediaSidecar(it.name);

    const menuItems: ContextMenuItem[] = [
      {
        label: `📋 Sao chép (${selectedTargets.length} mục)`,
        hint: '⌘C',
        onSelect: () => {
          setClipboard({ side, items: selectedTargets });
          onNotify(`📋 Đã sao chép ${selectedTargets.length} mục — bấm ⌘V ở ${otherSideLabel} để dán.`);
        },
      },
      {
        label: `→ Chuyển sang ${otherSideLabel}`,
        onSelect: () => void handleTransfer(side, selectedTargets),
      },
      {
        label: `📥 Dán (Paste)${canPaste && clipboard ? ` (${clipboard.items.length})` : ''}`,
        hint: '⌘V',
        disabled: !canPaste,
        onSelect: () => {
          if (clipboard && clipboard.side !== side) {
            void handleTransfer(clipboard.side, clipboard.items);
          }
        },
      },
      {
        label: '✏️ Đổi tên / Chỉnh sửa',
        hint: 'F2',
        separatorBefore: true,
        disabled: selectedTargets.length !== 1,
        onSelect: () => {
          setRenameTarget({ kind: 'local', side, item: it });
          setRenameValue(it.name);
        },
      },
      ...(canQuickLook
        ? [
            {
              label: '👁 Xem nhanh',
              hint: 'Space',
              onSelect: () => setQuickLook({ side, item: it }),
            },
          ]
        : []),
      {
        label: '📂 Mở trong Finder',
        onSelect: () => void window.frameBackup?.showInFolder?.(it.id),
      },
      {
        label: `🗑 Chuyển vào Thùng rác (${selectedTargets.length})`,
        separatorBefore: true,
        danger: true,
        onSelect: () => {
          void (async () => {
            const sample = selectedTargets
              .slice(0, 3)
              .map((t) => `• ${t.name}`)
              .join('\n');
            const more = selectedTargets.length > 3 ? `\n... và ${selectedTargets.length - 3} mục khác` : '';
            const ok = window.confirm(
              `Chuyển ${selectedTargets.length} mục vào Thùng rác macOS (Trash)?\n\n${sample}${more}\n\n(An toàn: chỉ chuyển vào Thùng rác để có thể khôi phục, không xóa vĩnh viễn.)`
            );
            if (!ok) return;
            setTrashing(true);
            try {
              const res = await window.frameBackup?.trashPaths?.(selectedTargets.map((t) => t.id));
              if (res?.ok) {
                onNotify(`🗑 Đã chuyển ${res.trashed} mục vào Thùng rác macOS.`);
                void loadPaneContents(side);
              } else {
                onNotify(res?.error || 'Không chuyển được vào Thùng rác.');
                if (res?.trashed && res.trashed > 0) void loadPaneContents(side);
              }
            } finally {
              setTrashing(false);
            }
          })();
        },
      },
    ];
    openContextMenu(e, menuItems);
  };

  const handleLocalBgContextMenu = (e: React.MouseEvent, side: PaneSide, p: PaneState) => {
    if (p.kind !== 'local') return;
    setFocusedSide(side);
    const canPaste = Boolean(clipboard && clipboard.items.length > 0 && clipboard.side !== side);
    const menuItems: ContextMenuItem[] = [
      {
        label: '📁 Tạo thư mục mới',
        onSelect: () => {
          setNewFolderSide(side);
          setNewFolderName('');
        },
      },
      ...(canPaste && clipboard
        ? [
            {
              label: `📥 Dán (${clipboard.items.length} mục)`,
              hint: '⌘V',
              onSelect: () => void handleTransfer(clipboard.side, clipboard.items),
            },
          ]
        : []),
      {
        label: '🔄 Làm mới',
        separatorBefore: true,
        onSelect: () => void loadPaneContents(side),
      },
      {
        label: '📂 Mở thư mục này trong Finder',
        onSelect: () => void window.frameBackup?.openPath?.(p.localDir),
      },
    ];
    openContextMenu(e, menuItems);
  };

  const renderPane = (side: PaneSide, p: PaneState, visibleItems: UnifiedItem[]) => {
    const setter = getSetter(side);
    const isFocused = focusedSide === side;
    const isDragTarget = dragOverSide === side;
    const activeDriveAuth = signedInAccounts.find((a) => (a.accountId || 'primary') === p.driveAccountId);
    const localDriveMatch = drives.find((d) => p.localDir.startsWith(d.mountPath));
    const breadcrumbs = p.kind === 'local' ? buildLocalBreadcrumbs(p.localDir) : p.driveStack;

    const handleGoUp = () => {
      if (p.kind === 'local') {
        const clean = p.localDir.replace(/\/+$/, '');
        const idx = clean.lastIndexOf('/');
        const parent = idx <= 0 ? '/' : clean.slice(0, idx);
        if (parent !== p.localDir) void loadPaneContents(side, { localDir: parent });
      } else if (p.driveStack.length > 1) {
        const nextStack = p.driveStack.slice(0, -1);
        void loadPaneContents(side, { driveStack: nextStack });
      }
    };

    const handleOpenItem = (it: UnifiedItem) => {
      if (it.isFolder) {
        if (p.kind === 'local') {
          void loadPaneContents(side, { localDir: it.id });
        } else {
          void loadPaneContents(side, {
            driveStack: [...p.driveStack, { id: it.id, name: it.name }],
          });
        }
      } else if (isGoogleWorkspaceDoc(it)) {
        void window.frameBackup?.openExternalUrl?.(`https://drive.google.com/file/d/${encodeURIComponent(it.id)}/view`);
      } else if (isNonMediaSidecar(it.name)) {
        onNotify(`📄 File metadata/tài liệu (${it.typeLabel}): ${it.name}`);
      } else {
        setQuickLook({ side, item: it });
      }
    };

    const handleRowClick = (e: React.MouseEvent, it: UnifiedItem, idx: number) => {
      setFocusedSide(side);
      setter((prev) => {
        const next = new Set(prev.selectedIds);
        if (e.shiftKey && prev.lastClickedIdx >= 0) {
          const lo = Math.min(prev.lastClickedIdx, idx);
          const hi = Math.max(prev.lastClickedIdx, idx);
          for (let i = lo; i <= hi; i++) {
            if (visibleItems[i]) next.add(visibleItems[i].id);
          }
        } else if (e.metaKey || e.ctrlKey) {
          if (next.has(it.id)) next.delete(it.id);
          else next.add(it.id);
        } else {
          if (next.size === 1 && next.has(it.id)) next.clear();
          else {
            next.clear();
            next.add(it.id);
          }
        }
        return { ...prev, selectedIds: next, lastClickedIdx: idx, activeItemId: it.id };
      });
    };

    const toggleSort = (key: SortKey) => {
      setter((prev) => ({
        ...prev,
        sortKey: key,
        sortAsc: prev.sortKey === key ? !prev.sortAsc : true,
      }));
    };

    return (
      <section
        onMouseDown={() => setFocusedSide(side)}
        onDragOver={(e) => {
          if (dragPayloadRef.current && dragPayloadRef.current.fromSide !== side) {
            e.preventDefault();
            setDragOverSide(side);
          }
        }}
        onDragLeave={() => setDragOverSide((cur) => (cur === side ? null : cur))}
        onDrop={(e) => {
          e.preventDefault();
          setDragOverSide(null);
          const payload = dragPayloadRef.current;
          dragPayloadRef.current = null;
          if (payload && payload.fromSide !== side) {
            void handleTransfer(payload.fromSide, payload.items);
          }
        }}
        className={`flex-1 min-w-0 flex flex-col rounded-xl bg-[#121215] border overflow-hidden transition ${
          isDragTarget
            ? 'border-[#F05A1A] ring-2 ring-[#F05A1A]/50'
            : isFocused
              ? 'border-white/[0.16]'
              : 'border-white/[0.08]'
        }`}
      >
        {/* Row 1 (v2.5.21): Cụm nút nguồn gọn (Khung Trái: Trên máy | Trên Drive | Tải từ link; Khung Phải: Trên máy | Trên Drive) */}
        <div className="px-2.5 py-2 bg-[#18181c] border-b border-white/[0.08] space-y-1.5 shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setFocusedSide(side);
                if (p.kind !== 'local') {
                  void loadPaneContents(side, { kind: 'local', localDir: p.localDir || drives[0]?.mountPath || '/' });
                }
              }}
              className={`h-7 px-2.5 rounded-lg text-[11.5px] font-bold border inline-flex items-center gap-1.5 transition ${
                p.kind === 'local'
                  ? 'bg-[#F05A1A] border-orange-400 text-white shadow-sm'
                  : 'bg-[#121215] border-white/[0.08] text-zinc-300 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" /> Trên máy
            </button>

            <button
              type="button"
              onClick={() => {
                setFocusedSide(side);
                if (p.kind !== 'drive') {
                  void loadPaneContents(side, {
                    kind: 'drive',
                    driveAccountId: p.driveAccountId || defaultDriveAcc,
                    driveRootTab: 'my-drive',
                    driveStack: [{ id: 'root', name: 'Drive của tôi' }],
                  });
                }
              }}
              className={`h-7 px-2.5 rounded-lg text-[11.5px] font-bold border inline-flex items-center gap-1.5 transition ${
                p.kind === 'drive'
                  ? 'bg-[#F05A1A] border-orange-400 text-white shadow-sm'
                  : 'bg-[#121215] border-white/[0.08] text-zinc-300 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              <Cloud className="w-3.5 h-3.5" /> Trên Drive
            </button>

            {side === 'left' && (
              <button
                type="button"
                onClick={switchLeftToExternalLink}
                className={`h-7 px-2.5 rounded-lg text-[11.5px] font-bold border inline-flex items-center gap-1.5 transition ${
                  p.kind === 'link'
                    ? 'bg-[#F05A1A] border-orange-400 text-white shadow-sm'
                    : 'bg-[#121215] border-white/[0.08] text-zinc-300 hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" /> Tải từ link
              </button>
            )}

            {p.kind === 'drive' && signedInAccounts.length === 0 && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="ml-auto h-7 px-2.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white text-xs font-bold inline-flex items-center gap-1 shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" /> Kết nối Drive
              </button>
            )}
          </div>

          {p.kind === 'local' && (
            <select
              value={localDriveMatch?.mountPath || 'custom'}
              onChange={(e) => {
                const val = e.target.value;
                if (val === '__pick__') {
                  void window.frameBackup?.pickDirectory?.('Chọn thư mục trên Mac').then((picked) => {
                    if (picked) void loadPaneContents(side, { kind: 'local', localDir: picked });
                  });
                } else if (val !== 'custom') {
                  void loadPaneContents(side, { kind: 'local', localDir: val });
                }
              }}
              className="w-full h-8 px-2.5 rounded-lg bg-[#09090b] border border-white/[0.1] text-xs font-bold text-zinc-100 outline-none cursor-pointer"
            >
              {drives.map((d) => (
                <option key={d.mountPath} value={d.mountPath}>
                  💻 {d.label || d.mountPath} (Trống {formatBytes(d.freeBytes)})
                </option>
              ))}
              {!localDriveMatch && <option value="custom">💻 {p.localDir}</option>}
              <option value="__pick__">📂 Chọn thư mục khác trên Mac...</option>
            </select>
          )}

          {p.kind === 'drive' && signedInAccounts.length > 0 && (
            <select
              value={p.driveAccountId}
              onChange={(e) => {
                const accId = e.target.value;
                void loadPaneContents(side, {
                  kind: 'drive',
                  driveAccountId: accId,
                  driveRootTab: 'my-drive',
                  driveStack: [{ id: 'root', name: 'Drive của tôi' }],
                });
              }}
              className="w-full h-8 px-2.5 rounded-lg bg-[#09090b] border border-white/[0.1] text-xs font-bold text-zinc-100 outline-none cursor-pointer"
            >
              {signedInAccounts.map((acc) => {
                const accId = acc.accountId || 'primary';
                const freeStr = quotaFreeLabel(acc);
                return (
                  <option key={accId} value={accId}>
                    ☁️ {acc.email || acc.label || accId}
                    {freeStr ? ` (${freeStr})` : ''}
                  </option>
                );
              })}
            </select>
          )}

          {side === 'left' && p.kind === 'link' && (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={externalLinkInput}
                onChange={(e) => setExternalLinkInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleInspectExternalLink();
                }}
                placeholder="Dán link file / thư mục Google Drive bất kỳ..."
                className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-[#09090b] border border-white/[0.12] focus:border-[#F05A1A] text-xs text-white outline-none"
              />
              <button
                type="button"
                disabled={externalLinkBusy}
                onClick={() => void handleInspectExternalLink()}
                className="h-8 px-3.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-45 text-white text-xs font-extrabold shrink-0 inline-flex items-center gap-1"
              >
                {externalLinkBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                Kiểm tra
              </button>
            </div>
          )}
        </div>

        {/* Row 2 (Drive only): 3 source tabs + contextual Giao khách / Copy link / Mở Drive cho đúng khung Drive này */}
        {p.kind === 'drive' && (() => {
          const paneNode = p.driveStack[p.driveStack.length - 1];
          const paneDriveLink =
            paneNode && paneNode.id !== 'sharedWithMe' && paneNode.id !== 'shared' && paneNode.id !== 'starred'
              ? driveFolderWebLink(paneNode.id)
              : '';
          return (
          <div className="px-2.5 py-1.5 bg-[#141418] border-b border-white/[0.06] flex items-center justify-between gap-1.5 flex-wrap shrink-0">
            <div className="flex items-center gap-1 flex-wrap">
              {(
                [
                  { id: 'my-drive', label: 'Drive của tôi', icon: Folder, rootId: 'root', rootName: 'Drive của tôi' },
                  { id: 'shared', label: 'Được chia sẻ', icon: Users, rootId: 'sharedWithMe', rootName: 'Được chia sẻ' },
                  { id: 'starred', label: 'Đánh dấu sao', icon: Star, rootId: 'starred', rootName: 'Đánh dấu sao' },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = p.driveRootTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() =>
                      void loadPaneContents(side, {
                        driveRootTab: tab.id,
                        driveStack: [{ id: tab.rootId, name: tab.rootName }],
                      })
                    }
                    className={`px-2 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 border transition ${
                      active
                        ? 'bg-[#F05A1A]/20 border-[#F05A1A]/60 text-orange-200'
                        : 'bg-transparent border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.05]'
                    }`}
                  >
                    <Icon className="w-3 h-3" /> {tab.label}
                  </button>
                );
              })}
            </div>

            {paneDriveLink && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDeliverClientForTarget(p.driveAccountId, paneDriveLink, paneNode?.name)}
                  className="h-6 px-2 rounded-md bg-[#F05A1A] hover:bg-orange-500 text-white text-[11px] font-extrabold inline-flex items-center gap-1 transition"
                  title="Mở quyền xem công khai & copy link gửi khách cho thư mục Drive của khung này"
                >
                  <Send className="w-3 h-3" /> Giao khách
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(paneDriveLink).catch(() => {});
                    onNotify('📋 Đã copy link thư mục Google Drive!');
                  }}
                  className="h-6 px-1.5 rounded-md bg-[#18181c] hover:bg-white/10 border border-white/[0.08] text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1"
                  title="Copy link thư mục Drive"
                >
                  <Copy className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => void window.frameBackup?.openExternalUrl?.(paneDriveLink)}
                  className="h-6 px-1.5 rounded-md bg-[#18181c] hover:bg-white/10 border border-white/[0.08] text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1"
                  title="Mở thư mục này trên Google Drive"
                >
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
          );
        })()}

        {/* Row 3: Breadcrumb + Toolbar — v2.5.20: Ẩn toàn bộ khi đang ở 🔗 Tải từ link chưa nhập link hợp lệ */}
        {!(p.kind === 'link' && p.driveStack.length === 0) && (
        <div className="px-2.5 py-1.5 bg-[#121215] border-b border-white/[0.07] space-y-1.5 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={handleGoUp}
              disabled={p.kind === 'local' ? p.localDir === '/' : p.driveStack.length <= 1}
              className="h-7 px-2 rounded-lg bg-[#18181c] hover:bg-white/10 disabled:opacity-35 border border-white/[0.08] text-zinc-200 inline-flex items-center gap-1 text-xs font-semibold shrink-0"
              title="Lùi 1 cấp thư mục"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>

            <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto text-xs text-zinc-300 py-0.5">
              {breadcrumbs.map((node, i) => {
                const isLast = i === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={`${node.id}-${i}`}>
                    {i > 0 && <ChevronRight className="w-3 h-3 text-zinc-600 shrink-0" />}
                    <button
                      type="button"
                      onClick={() => {
                        if (isLast) return;
                        if (p.kind === 'local') {
                          void loadPaneContents(side, { localDir: node.id });
                        } else {
                          void loadPaneContents(side, { driveStack: p.driveStack.slice(0, i + 1) });
                        }
                      }}
                      className={`px-1.5 py-0.5 rounded hover:bg-white/10 truncate max-w-[140px] shrink-0 ${
                        isLast ? 'font-bold text-white' : 'text-zinc-400 hover:text-white'
                      }`}
                      title={node.name}
                    >
                      {node.name}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="flex-1 min-w-0 flex items-center gap-1.5 bg-[#18181c] border border-white/[0.08] rounded-lg px-2 h-7">
              <Search className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              <input
                type="text"
                value={p.search}
                onChange={(e) => setter((prev) => ({ ...prev, search: e.target.value }))}
                placeholder="Lọc tên file / thư mục..."
                className="flex-1 min-w-0 bg-transparent text-xs text-zinc-100 outline-none"
              />
              {p.search && (
                <button
                  type="button"
                  onClick={() => setter((prev) => ({ ...prev, search: '' }))}
                  className="text-zinc-400 hover:text-white"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setHideXmp((v) => {
                  const next = !v;
                  try {
                    localStorage.setItem('tahy_air_explorer_hide_xmp', next ? '1' : '0');
                  } catch {
                    // ignore
                  }
                  return next;
                });
              }}
              title="Ẩn/hiện nhanh các file sidecar .xmp trên giao diện duyệt (khi copy cả thư mục vẫn giữ đủ file)"
              className={`h-7 px-2 rounded-lg border text-[11px] font-bold shrink-0 transition ${
                hideXmp
                  ? 'bg-[#F05A1A]/20 border-[#F05A1A]/60 text-orange-200'
                  : 'bg-[#18181c] border-white/[0.08] text-zinc-400 hover:text-white'
              }`}
            >
              Ẩn .xmp
            </button>

            <button
              type="button"
              onClick={() => {
                setNewFolderSide((cur) => (cur === side ? null : side));
                setNewFolderName('');
              }}
              title="Tạo thư mục mới"
              className="h-7 px-2 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/[0.08] text-zinc-200 inline-flex items-center gap-1 text-xs shrink-0"
            >
              <FolderPlus className="w-3.5 h-3.5 text-[#F05A1A]" />
            </button>

            <button
              type="button"
              onClick={() => void loadPaneContents(side)}
              title="Làm mới"
              className="h-7 px-2 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/[0.08] text-zinc-200 inline-flex items-center shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${p.loading ? 'animate-spin text-[#F05A1A]' : ''}`} />
            </button>

            <div className="inline-flex items-center rounded-lg bg-[#18181c] border border-white/[0.08] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setter((prev) => ({ ...prev, viewMode: 'grid' }));
                  try {
                    localStorage.setItem(`tahy_air_explorer_view_${side}`, 'grid');
                  } catch {
                    // ignore
                  }
                }}
                title="Chế độ Lưới thumbnail"
                className={`p-1 rounded-md transition ${
                  p.viewMode === 'grid' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setter((prev) => ({ ...prev, viewMode: 'list' }));
                  try {
                    localStorage.setItem(`tahy_air_explorer_view_${side}`, 'list');
                  } catch {
                    // ignore
                  }
                }}
                title="Chế độ Danh sách Air Explorer"
                className={`p-1 rounded-md transition ${
                  p.viewMode === 'list' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>

            {p.kind === 'drive' && p.selectedIds.size > 0 && (
              <button
                type="button"
                disabled={trashing}
                onClick={() => void handleTrashSelected(side)}
                title="Chuyển mục đã chọn vào Thùng rác Google Drive (trashed: true)"
                className="h-7 px-2 rounded-lg bg-red-500/20 hover:bg-red-500/35 border border-red-500/45 text-red-200 text-xs font-bold inline-flex items-center gap-1 shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" /> {p.selectedIds.size}
              </button>
            )}
          </div>

          {newFolderSide === side && (
            <div className="flex items-center gap-1.5 pt-0.5">
              <input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreateFolder(side);
                  if (e.key === 'Escape') setNewFolderSide(null);
                }}
                placeholder="Nhập tên thư mục mới..."
                className="flex-1 h-7 px-2.5 rounded-lg bg-[#09090b] border border-[#F05A1A]/60 text-xs text-white outline-none"
              />
              <button
                type="button"
                disabled={creatingFolder || !newFolderName.trim()}
                onClick={() => void handleCreateFolder(side)}
                className="h-7 px-3 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-xs font-bold"
              >
                Tạo
              </button>
            </div>
          )}
        </div>
        )}

        {/* Main Content Area: Striped 4-Column Air Explorer Table OR Thumbnail Grid */}
        <div
          className="flex-1 min-h-0 overflow-auto bg-[#0d0d10]"
          onContextMenu={(e) => {
            if (p.kind === 'drive') handleDriveBgContextMenu(e, side, p);
            else if (p.kind === 'local') handleLocalBgContextMenu(e, side, p);
          }}
        >
          {p.kind === 'link' && p.driveStack.length === 0 && !p.loading && !p.error ? (
            <div className="h-full flex flex-col items-center justify-center gap-2 px-6 text-center text-zinc-500">
              <Link2 className="w-7 h-7 text-[#F05A1A]/70" />
              <div className="text-xs font-semibold text-zinc-400">
                Dán link file hoặc thư mục Google Drive bất kỳ ở trên rồi bấm <span className="text-zinc-200 font-bold">Kiểm tra</span>
              </div>
            </div>
          ) : p.loading ? (
            <div className="h-full flex items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin text-[#F05A1A]" /> Đang tải toàn bộ danh sách...
            </div>
          ) : p.error ? (
            <div className="p-4 text-center text-xs text-red-300 space-y-2">
              <div>{p.error}</div>
              <button
                type="button"
                onClick={() => void loadPaneContents(side)}
                className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-100 font-semibold"
              >
                Thử lại
              </button>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-zinc-500">
              Thư mục trống (0 mục)
            </div>
          ) : p.viewMode === 'list' ? (
            <table className="w-full text-left border-collapse text-xs select-none">
              <thead className="sticky top-0 z-10 bg-[#18181c] text-zinc-400 border-b border-white/[0.08]">
                <tr>
                  <th className="py-2 pl-2.5 pr-1 w-7">
                    <input
                      type="checkbox"
                      checked={visibleItems.length > 0 && p.selectedIds.size === visibleItems.length}
                      onChange={(e) => {
                        setter((prev) => ({
                          ...prev,
                          selectedIds: e.target.checked ? new Set(visibleItems.map((x) => x.id)) : new Set(),
                        }));
                      }}
                      className="accent-[#F05A1A] cursor-pointer"
                    />
                  </th>
                  <th
                    onClick={() => toggleSort('name')}
                    className="py-2 px-2 font-bold cursor-pointer hover:text-white"
                  >
                    Tên {p.sortKey === 'name' ? (p.sortAsc ? '▴' : '▾') : ''}
                  </th>
                  <th
                    onClick={() => toggleSort('size')}
                    className="py-2 px-2 font-bold text-right cursor-pointer hover:text-white w-[84px]"
                  >
                    Dung lượng {p.sortKey === 'size' ? (p.sortAsc ? '▴' : '▾') : ''}
                  </th>
                  <th
                    onClick={() => toggleSort('date')}
                    className="py-2 px-2 font-bold text-right cursor-pointer hover:text-white w-[112px] hidden xl:table-cell"
                  >
                    Ngày sửa {p.sortKey === 'date' ? (p.sortAsc ? '▴' : '▾') : ''}
                  </th>
                  <th
                    onClick={() => toggleSort('type')}
                    className="py-2 pr-2.5 pl-1 font-bold text-right cursor-pointer hover:text-white w-[68px]"
                  >
                    Loại {p.sortKey === 'type' ? (p.sortAsc ? '▴' : '▾') : ''}
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((it, idx) => {
                  const isSel = p.selectedIds.has(it.id);
                  const isVid = isVideoItem(it);
                  const isSidecar = isNonMediaSidecar(it.name) || isGoogleWorkspaceDoc(it);
                  const isDriveLike = p.kind === 'drive' || p.kind === 'link';
                  const isMedia = isImageItem(it) || isVid;
                  const thumbUrl =
                    !isSidecar && !it.isFolder && !brokenThumbs[it.id]
                      ? isDriveLike && (it.thumbnailLink || isMedia)
                        ? buildDriveThumbUrl(p.driveAccountId, it.id, it.thumbnailLink, 240)
                        : p.kind === 'local' && isImageItem(it)
                          ? `tahy-cull://preview?p=${encodeURIComponent(it.id)}&q=thumb`
                          : ''
                      : '';
                  return (
                    <tr
                      key={it.id}
                      draggable
                      onDragStart={() => {
                        const dragged = isSel
                          ? visibleItems.filter((x) => p.selectedIds.has(x.id))
                          : [it];
                        dragPayloadRef.current = { fromSide: side, items: dragged };
                      }}
                      onClick={(e) => handleRowClick(e, it, idx)}
                      onDoubleClick={() => handleOpenItem(it)}
                      onContextMenu={(e) => {
                        if (p.kind === 'drive') handleDriveItemContextMenu(e, side, p, it, visibleItems);
                        else if (p.kind === 'local') handleLocalItemContextMenu(e, side, p, it, visibleItems);
                      }}
                      style={{ contentVisibility: 'auto' }}
                      className={`border-b border-white/[0.04] cursor-pointer transition ${
                        isSel
                          ? 'bg-[#F05A1A]/18 ring-1 ring-inset ring-[#F05A1A]/50'
                          : idx % 2 === 1
                            ? 'bg-white/[0.015] hover:bg-white/[0.06]'
                            : 'hover:bg-white/[0.06]'
                      }`}
                    >
                      <td className="py-1.5 pl-2.5 pr-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isSel}
                          onChange={() => {
                            setFocusedSide(side);
                            setter((prev) => {
                              const next = new Set(prev.selectedIds);
                              if (next.has(it.id)) next.delete(it.id);
                              else next.add(it.id);
                              return { ...prev, selectedIds: next, activeItemId: it.id };
                            });
                          }}
                          className="accent-[#F05A1A] cursor-pointer"
                        />
                      </td>
                      <td className="py-1.5 px-2 max-w-[260px]">
                        <div className="flex items-center gap-2 min-w-0">
                          {it.isFolder ? (
                            <Folder className="w-4 h-4 text-[#F05A1A] shrink-0" />
                          ) : isSidecar ? (
                            <span className="px-1.5 py-0.5 rounded bg-zinc-800 border border-white/10 text-[9.5px] font-mono font-extrabold text-zinc-300 shrink-0">
                              {it.typeLabel.slice(0, 5)}
                            </span>
                          ) : thumbUrl ? (
                            <div className="relative w-7 h-7 rounded overflow-hidden bg-black border border-white/10 shrink-0">
                              <img
                                src={thumbUrl}
                                alt={it.name}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                onError={() => setBrokenThumbs((prev) => ({ ...prev, [it.id]: true }))}
                                className="w-full h-full object-cover"
                              />
                              {isVid && (
                                <span className="absolute inset-0 flex items-center justify-center bg-black/35">
                                  <Play className="w-2.5 h-2.5 text-white fill-white" />
                                </span>
                              )}
                            </div>
                          ) : it.driveFile ? (
                            <FileIcon type={remoteFileMediaType(it.driveFile)} />
                          ) : isVid ? (
                            <Film className="w-4 h-4 text-sky-400 shrink-0" />
                          ) : (
                            <ImageIcon className="w-4 h-4 text-zinc-400 shrink-0" />
                          )}
                          <span className="truncate text-[13px] font-medium text-zinc-100" title={it.name}>
                            {it.name}
                          </span>
                        </div>
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono text-zinc-400 whitespace-nowrap">
                        {it.isFolder ? '—' : formatBytes(it.sizeBytes)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono text-zinc-500 whitespace-nowrap hidden xl:table-cell">
                        {fmtShortDate(it.mtimeMs)}
                      </td>
                      <td className="py-1.5 pr-2.5 pl-1 text-right text-zinc-400 whitespace-nowrap">
                        {it.typeLabel}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="p-2.5 grid grid-cols-3 xl:grid-cols-4 gap-2 select-none">
              {visibleItems.map((it, idx) => {
                const isSel = p.selectedIds.has(it.id);
                const isVid = isVideoItem(it);
                const isSidecar = isNonMediaSidecar(it.name) || isGoogleWorkspaceDoc(it);
                const durText = fmtDuration(it.durationSec);
                const isDriveLike = p.kind === 'drive' || p.kind === 'link';
                const isMedia = isImageItem(it) || isVid;
                const thumbUrl =
                  !isSidecar && !it.isFolder && !brokenThumbs[it.id]
                    ? isDriveLike && (it.thumbnailLink || isMedia)
                      ? buildDriveThumbUrl(p.driveAccountId, it.id, it.thumbnailLink, 400)
                      : p.kind === 'local' && isImageItem(it)
                        ? `tahy-cull://preview?p=${encodeURIComponent(it.id)}&q=thumb`
                        : ''
                    : '';
                return (
                  <div
                    key={it.id}
                    draggable
                    onDragStart={() => {
                      const dragged = isSel
                        ? visibleItems.filter((x) => p.selectedIds.has(x.id))
                        : [it];
                      dragPayloadRef.current = { fromSide: side, items: dragged };
                    }}
                    onClick={(e) => handleRowClick(e, it, idx)}
                    onDoubleClick={() => handleOpenItem(it)}
                    onContextMenu={(e) => {
                      if (p.kind === 'drive') handleDriveItemContextMenu(e, side, p, it, visibleItems);
                      else if (p.kind === 'local') handleLocalItemContextMenu(e, side, p, it, visibleItems);
                    }}
                    style={{ contentVisibility: 'auto' }}
                    className={`group relative rounded-xl overflow-hidden bg-[#18181c] border transition cursor-pointer flex flex-col ${
                      isSel
                        ? 'border-[#F05A1A] ring-1 ring-[#F05A1A]/60'
                        : 'border-white/[0.08] hover:border-white/25'
                    }`}
                  >
                    <div className="relative aspect-[4/3] bg-[#09090b] flex items-center justify-center overflow-hidden">
                      {it.isFolder ? (
                        <Folder className="w-10 h-10 text-[#F05A1A] group-hover:scale-105 transition" />
                      ) : isSidecar ? (
                        <div className="px-3 py-1.5 rounded-lg bg-[#18181c] border border-white/12 text-xs font-mono font-extrabold text-zinc-300 tracking-wider">
                          {it.typeLabel.slice(0, 6)}
                        </div>
                      ) : thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={it.name}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={() => setBrokenThumbs((prev) => ({ ...prev, [it.id]: true }))}
                          className="w-full h-full object-cover"
                        />
                      ) : isVid ? (
                        <Film className="w-8 h-8 text-sky-400" />
                      ) : (
                        <ImageIcon className="w-8 h-8 text-zinc-500" />
                      )}

                      <div
                        className="absolute top-1.5 left-1.5 z-10"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isSel}
                          onChange={() => {
                            setFocusedSide(side);
                            setter((prev) => {
                              const next = new Set(prev.selectedIds);
                              if (next.has(it.id)) next.delete(it.id);
                              else next.add(it.id);
                              return { ...prev, selectedIds: next, activeItemId: it.id };
                            });
                          }}
                          className="accent-[#F05A1A] w-3.5 h-3.5 cursor-pointer"
                        />
                      </div>

                      {isVid && (
                        <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-bold text-white inline-flex items-center gap-1">
                          <Play className="w-2.5 h-2.5 fill-white" /> {durText || 'VIDEO'}
                        </span>
                      )}

                      {!it.isFolder && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setQuickLook({ side, item: it });
                          }}
                          title="Xem nhanh (Space)"
                          className="absolute top-1.5 right-1.5 p-1 rounded-md bg-black/75 hover:bg-[#F05A1A] text-white opacity-0 group-hover:opacity-100 transition"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="px-2 py-1.5 bg-[#121215] border-t border-white/[0.06]">
                      <div className="text-[11px] font-semibold text-zinc-100 truncate" title={it.name}>
                        {it.name}
                      </div>
                      <div className="text-[10px] text-zinc-500">
                        {it.isFolder ? 'Thư mục' : formatBytes(it.sizeBytes)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Pane Status Footer — ẩn khi đang ở Tải từ link chưa có link */}
        {!(p.kind === 'link' && p.driveStack.length === 0) && (
        <div className="px-3 py-1.5 bg-[#151519] border-t border-white/[0.07] flex items-center justify-between text-[11px] text-zinc-400 shrink-0">
          <span>
            <strong className="text-zinc-200">{visibleItems.length.toLocaleString('vi-VN')}</strong> mục
            {p.selectedIds.size > 0 ? (
              <span className="text-orange-300 font-bold"> · Đã chọn {p.selectedIds.size}</span>
            ) : null}
          </span>
          <span className="text-zinc-500 truncate max-w-[180px]">
            {p.kind === 'drive'
              ? quotaFreeLabel(activeDriveAuth) || 'Google Drive'
              : p.kind === 'link'
                ? 'Link Google Drive'
                : localDriveMatch
                  ? `Trống ${formatBytes(localDriveMatch.freeBytes)}`
                  : 'Ổ đĩa Mac'}
          </span>
        </div>
        )}
      </section>
    );
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col px-2.5 pt-2 pb-1.5 gap-2 overflow-hidden">
      {/* Compact Studio Utility Toolbar (v2.5.22: bỏ nút bên trái, cụm Có nén | Không nén + 📋 Hàng đợi nằm gọn bên phải) */}
      <div className="px-3 py-1.5 rounded-xl bg-[#121215] border border-white/[0.08] flex items-center justify-between gap-2 flex-wrap shrink-0">
        <span className="text-[11px] text-zinc-500">
          Chuột phải trên Drive để thao tác nhanh · Space: Xem nhanh · Cmd+C/V hoặc Kéo thả giữa 2 khung
        </span>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {uploadPack === 'pack' && onDriveCompressPresetChange && (
            <select
              disabled={busy}
              value={driveCompressPreset || 'photo-4k'}
              onChange={(e) => onDriveCompressPresetChange(e.target.value as DriveCompressPreset)}
              title="Chọn mức nén thực tế trước khi đẩy lên Google Drive"
              className="h-8 rounded-lg border border-orange-500/40 bg-[#18181c] px-2.5 text-xs font-bold text-orange-200 outline-none cursor-pointer disabled:opacity-50"
            >
              <option value="photo-4k" className="bg-[#121215] text-zinc-100">Ảnh 4K nét (3840px · 82%)</option>
              <option value="photo-2k" className="bg-[#121215] text-zinc-100">Ảnh Web nhẹ (2048px · 80%)</option>
              <option value="photo-orig" className="bg-[#121215] text-zinc-100">Ảnh Gốc nén JPEG (100% · 78%)</option>
              <option value="photo-video" className="bg-[#121215] text-zinc-100">Ảnh 4K + Video 1080p</option>
              <option value="archive" className="bg-[#121215] text-zinc-100">Gom file nén .7z</option>
            </select>
          )}

          <div
            className="h-8 inline-flex items-center rounded-lg overflow-hidden border border-white/[0.1] bg-[#18181c] text-xs shrink-0"
            title="Chọn chế độ nén khi đẩy file lên Google Drive (mặc định: Không nén)"
          >
            <button
              type="button"
              onClick={() => {
                if (uploadPack !== 'pack') onToggleUploadPack();
              }}
              className={`h-full px-3 font-bold transition whitespace-nowrap ${
                uploadPack === 'pack'
                  ? 'bg-[#F05A1A] text-white'
                  : 'text-zinc-400 hover:text-white hover:bg-white/5'
              }`}
            >
              Có nén
            </button>
            <button
              type="button"
              onClick={() => {
                if (uploadPack !== 'none') onToggleUploadPack();
              }}
              className={`h-full px-3 font-bold border-l border-white/[0.08] transition whitespace-nowrap ${
                uploadPack === 'none'
                  ? 'bg-[#F05A1A] text-white'
                  : 'text-zinc-400 hover:text-white hover:bg-white/5'
              }`}
            >
              Không nén
            </button>
          </div>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('tahy:toggle-drive-queue'))}
            className="h-8 px-3 rounded-lg text-xs font-bold border bg-[#18181c] border-white/[0.1] text-orange-300 hover:text-white hover:border-orange-500/50 transition inline-flex items-center gap-1.5"
            title="Bật / Tắt bảng Hàng đợi chi tiết từng file ở phía dưới"
          >
            📋 Hàng đợi
          </button>
        </div>
      </div>

      {/* 50/50 Dual-Pane Air Explorer + Center Action Column */}
      <div className="flex-1 min-h-0 flex items-stretch gap-2 overflow-hidden">
        {renderPane('left', left, leftVisible)}

        {/* Center Air Explorer Action Column */}
        <div className="w-[46px] shrink-0 flex flex-col items-center justify-center gap-2.5">
          <button
            type="button"
            disabled={busy || transferBusy}
            onClick={() => void handleTransfer('left')}
            title="Chép / Đẩy mục đang chọn từ Trái ➔ Phải"
            className={`w-10 h-11 rounded-xl border flex flex-col items-center justify-center transition ${
              left.selectedIds.size > 0
                ? 'bg-[#F05A1A] hover:bg-orange-500 border-orange-400 text-white shadow-lg shadow-orange-950/50'
                : 'bg-[#18181c] hover:bg-white/10 border-white/[0.1] text-zinc-300'
            }`}
          >
            <ChevronRight className="w-5 h-5" />
            {left.selectedIds.size > 0 && (
              <span className="text-[9px] font-extrabold leading-none">{left.selectedIds.size}</span>
            )}
          </button>

          <button
            type="button"
            disabled={busy || transferBusy}
            onClick={() => void handleTransfer('right')}
            title="Chép / Đẩy mục đang chọn từ Phải ➔ Trái"
            className={`w-10 h-11 rounded-xl border flex flex-col items-center justify-center transition ${
              right.selectedIds.size > 0
                ? 'bg-[#F05A1A] hover:bg-orange-500 border-orange-400 text-white shadow-lg shadow-orange-950/50'
                : 'bg-[#18181c] hover:bg-white/10 border-white/[0.1] text-zinc-300'
            }`}
          >
            <ChevronLeft className="w-5 h-5" />
            {right.selectedIds.size > 0 && (
              <span className="text-[9px] font-extrabold leading-none">{right.selectedIds.size}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              void loadPaneContents('left');
              void loadPaneContents('right');
            }}
            title="Làm mới nhanh cả 2 cột"
            className="w-10 h-9 rounded-xl bg-[#121215] hover:bg-white/10 border border-white/[0.08] text-zinc-400 hover:text-white flex items-center justify-center transition"
          >
            <RefreshCw className={`w-4 h-4 ${left.loading || right.loading ? 'animate-spin text-[#F05A1A]' : ''}`} />
          </button>
        </div>

        {renderPane('right', right, rightVisible)}
      </div>

      {/* v2.5.22: Modal Đổi tên trực tiếp trên Google Drive */}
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
              <h3 className="text-sm font-extrabold text-white">
                {renameTarget.kind === 'local' ? '✏️ Đổi tên trên máy Mac' : '✏️ Đổi tên trên Google Drive'}
              </h3>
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

      {/* Quick-Look Preview Modal (Image + Video Source) */}
      {quickLook && (() => {
        const list = (quickLook.side === 'left' ? leftVisible : rightVisible).filter((it) => !it.isFolder);
        const idx = list.findIndex((x) => x.id === quickLook.item.id);
        const pane = getPane(quickLook.side);
        const isVid = isVideoItem(quickLook.item);
        const isDriveLike = pane.kind === 'drive' || pane.kind === 'link';
        const imgPreviewSrc =
          isDriveLike && !isVid && (quickLook.item.thumbnailLink || isImageItem(quickLook.item))
            ? buildDriveThumbUrl(pane.driveAccountId, quickLook.item.id, quickLook.item.thumbnailLink, 1600)
            : pane.kind === 'local' && isImageItem(quickLook.item)
              ? `tahy-cull://preview?p=${encodeURIComponent(quickLook.item.id)}&q=fit`
              : '';

        return (
          <div
            className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex items-center justify-center p-6"
            onClick={() => setQuickLook(null)}
          >
            <div
              className="max-w-4xl w-full max-h-[88vh] rounded-2xl bg-[#121215] border border-white/15 shadow-2xl overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 bg-[#18181c] border-b border-white/10 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white truncate">{quickLook.item.name}</div>
                  <div className="text-xs text-zinc-400">
                    {formatBytes(quickLook.item.sizeBytes)}
                    {fmtDuration(quickLook.item.durationSec) ? ` · ▶ ${fmtDuration(quickLook.item.durationSec)}` : ''}
                    {idx >= 0 ? ` · ${idx + 1}/${list.length} (← / → chuyển nhanh)` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {pane.kind === 'drive' && onOpenShare && (
                    <button
                      type="button"
                      onClick={() => onOpenShare(quickLook.item.id, quickLook.item.name)}
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-[#F05A1A] text-xs font-bold text-white inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" /> Chia sẻ
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={idx <= 0}
                    onClick={() => idx > 0 && setQuickLook({ side: quickLook.side, item: list[idx - 1] })}
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 text-zinc-100"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={idx < 0 || idx >= list.length - 1}
                    onClick={() =>
                      idx >= 0 && idx < list.length - 1 && setQuickLook({ side: quickLook.side, item: list[idx + 1] })
                    }
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-30 text-zinc-100"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickLook(null)}
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-[380px] bg-black flex items-center justify-center p-3 overflow-hidden">
                {(pane.kind === 'drive' || pane.kind === 'link') && isVid ? (
                  <iframe
                    src={`https://drive.google.com/file/d/${encodeURIComponent(quickLook.item.id)}/preview`}
                    title={quickLook.item.name}
                    allow="autoplay; fullscreen"
                    className="w-full h-[68vh] rounded-lg border-0 bg-black"
                  />
                ) : imgPreviewSrc ? (
                  <img
                    src={imgPreviewSrc}
                    alt={quickLook.item.name}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-[72vh] object-contain rounded-lg"
                  />
                ) : (
                  <div className="text-center space-y-2 text-zinc-400">
                    <Film className="w-10 h-10 mx-auto text-zinc-600" />
                    <div className="text-xs">Không có bản xem trước cho file này.</div>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
