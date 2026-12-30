import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  Droplets,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  Globe,
  HardDrive,
  Heart,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Lock,
  MessageSquare,
  PackageCheck,
  Phone,
  Play,
  Plus,
  Power,
  QrCode,
  RefreshCw,
  ScanFace,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  loadDriveStack,
  resolveReopenDriveStack,
  saveDriveStack,
  type DriveStackNode,
} from '../lib/driveFolderStack';
import { generateAlbumSlug, sanitizeAlbumSlug } from '../../electron/shared/slug';
import { scanAlbumFacesOffline } from '../lib/faceScanner';
import {
  formatBytes,
  type ClientAlbumCategory,
  type ClientAlbumLink,
  type ClientCoverCandidate,
  type ClientLinksOverview,
  type DriveAuthStatus,
  type DriveRemoteFile,
  type UpdateClientLinkPatch,
} from '../types/framebackup';

function isPickerNonMedia(name: string): boolean {
  return /\.(xmp|xml|cube|json|txt|pdf|zip|7z|rar|lrcat|srt|ass|csv|doc|docx|xls|xlsx|ppt|pptx|md|log|ini|cfg)$/i.test(name);
}
function isPickerVideo(f: DriveRemoteFile): boolean {
  if (f.isFolder || isPickerNonMedia(f.name)) return false;
  return (f.mimeType || '').startsWith('video/') || /\.(mp4|mov|mxf|avi|mkv|mts|m2ts|webm|r3d|braw)$/i.test(f.name);
}
function isPickerImage(f: DriveRemoteFile): boolean {
  if (f.isFolder || isPickerNonMedia(f.name)) return false;
  return (
    (f.mimeType || '').startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|heic|heif|arw|cr2|cr3|nef|dng|raf|orf|rw2|tif|tiff)$/i.test(f.name)
  );
}
function pickerExtBadge(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return 'FILE';
  return name.slice(dot + 1).toUpperCase().slice(0, 5);
}
function buildPickerDriveThumbUrl(accountId: string, fileId: string, thumbnailLink?: string, size = 400): string {
  return `tahy-cull://drive-thumb?acc=${encodeURIComponent(accountId || 'primary')}&id=${encodeURIComponent(fileId)}&sz=${size}${thumbnailLink ? `&u=${encodeURIComponent(thumbnailLink)}` : ''}`;
}
import { FooterProfilesModal } from './FooterProfilesModal';
import { Cloud247Modal } from './Cloud247Modal';
import { ClientPicksFilterModal } from './ClientPicksFilterModal';
import { QrPreviewModal } from './QrPreviewModal';
import { VideoDeliverySection } from './VideoDeliverySection';
import type { ClientVideoDeliveryConfig, CoverPositionCoords } from '../../electron/shared/types';
import { CoverPositionEditor, toCoverPositionCoords } from './CoverPositionEditor';
import tahyLogoImg from '../assets/tahy-logo.png';
import tahyWeddingLogoImg from '../assets/tahy-wedding-logo.png';

/** Đọc & resize file Custom Logo (cạnh dài tối đa 512px, giữ nguyên nền trong suốt PNG/WebP/SVG) thành Data URL gọn (~15-50KB). */
async function readAndResizeLogoFile(file: File): Promise<string> {
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
  if (isSvg) {
    if (file.size > 260_000) throw new Error('File SVG quá lớn (> 250KB). Hãy dùng file SVG gọn hơn.');
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Không đọc được file SVG.'));
      reader.readAsDataURL(file);
    });
  }
  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không đọc được file ảnh logo.'));
      el.src = objUrl;
    });
    const maxDim = 512;
    const nw = img.naturalWidth || img.width || 256;
    const nh = img.naturalHeight || img.height || 256;
    const scale = Math.min(1, maxDim / Math.max(nw, nh));
    const w = Math.max(1, Math.round(nw * scale));
    const h = Math.max(1, Math.round(nh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Không khởi tạo được canvas xử lý ảnh.');
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    let dataUrl = canvas.toDataURL('image/png');
    // Nếu PNG lớn > 110KB thì chuyển WebP giữ nguyên nền trong suốt cho nhẹ KV
    if (dataUrl.length > 150_000) {
      const webp = canvas.toDataURL('image/webp', 0.9);
      if (webp.startsWith('data:image/webp') && webp.length < dataUrl.length) dataUrl = webp;
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

interface ClientLinksTabProps {
  /** v2.5.15: Keep-Alive active state từ App.tsx */
  isActive?: boolean;
  defaultRootDir: string;
  driveAccounts: DriveAuthStatus[];
  onNotify: (msg: string) => void;
}

const CATEGORY_OPTIONS: Array<{ id: ClientAlbumCategory; label: string }> = [
  { id: 'event', label: 'EVENT' },
  { id: 'wedding', label: 'WEDDING' },
  { id: 'other', label: 'OTHER' },
];

type CategoryTabId = 'all' | ClientAlbumCategory;
type StatusFilter = 'all' | 'active' | 'submitted' | 'locked';

function normalizeVi(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function guessCategoryFromTitle(name: string): ClientAlbumCategory {
  const norm = normalizeVi(name);
  if (/(cuoi|wedding|prewedding|an hoi|vu quy|tan hon|dinh hon|bridal|co dau|chu re|dam cuoi)/.test(norm)) {
    return 'wedding';
  }
  if (/(thoi noi|day thang|sinh nhat|birthday|baby|gia dinh|family|ky yeu|chan dung|portrait|studio|lookbook|san pham)/.test(norm)) {
    return 'other';
  }
  return 'event';
}

function leafFolderName(input: string): string {
  const s = (input || '').trim().replace(/[\\/]+$/, '');
  if (!s) return '';
  if (s.includes('›')) return s.split('›').pop()?.trim() || s;
  const parts = s.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || s;
}

/** Cần gạt ON/OFF kiểu iOS trực quan (ON: cam/xanh ngọc sáng chữ trắng; OFF: xám tối #27272a chữ xám #71717a). */
function IosToggleSwitch({
  label,
  checked,
  accent = 'orange',
  onToggle,
}: {
  label: string;
  checked: boolean;
  accent?: 'orange' | 'emerald';
  onToggle: () => void;
}) {
  const trackBg = checked ? (accent === 'emerald' ? 'bg-[#10b981]' : 'bg-[#F05A1A]') : 'bg-[#27272a]';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className={`py-3 px-4 rounded-xl border inline-flex items-center justify-between gap-3 transition select-none ${
        checked
          ? 'bg-[#18181c] border-white/15 text-white'
          : 'bg-[#121215] border-white/[0.08] text-[#71717a] hover:text-zinc-300'
      }`}
    >
      <span className="text-[14.5px] font-semibold whitespace-nowrap">{label}</span>
      <span
        className={`relative inline-flex items-center w-11 h-6 rounded-full transition-colors shrink-0 ${trackBg}`}
      >
        <span
          className={`inline-block w-5 h-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-[22px]' : 'translate-x-[2px] opacity-75'
          }`}
        />
      </span>
    </button>
  );
}

/** Tile thumbnail lazy-load (IntersectionObserver) cho bộ chọn ảnh bìa từ TOÀN BỘ album. */
function LazyCoverTile({
  candidate,
  source,
  driveAccountId,
  driveFolderId,
  active,
  onSelect,
}: {
  candidate: ClientCoverCandidate;
  source: 'local' | 'drive';
  driveAccountId: string;
  driveFolderId?: string;
  active: boolean;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const [thumb, setThumb] = useState<string>(candidate.thumbDataUrl || '');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (thumb) return;
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        void window.frameBackup
          ?.getClientCoverThumb?.({ source, id: candidate.id, driveAccountId, driveFolderId })
          .then((dataUrl) => {
            if (cancelled) return;
            if (dataUrl) setThumb(dataUrl);
            else setFailed(true);
          })
          .catch(() => {
            if (!cancelled) setFailed(true);
          });
      },
      { rootMargin: '220px' }
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [candidate.id, source, driveAccountId, driveFolderId, thumb]);

  return (
    <button
      ref={ref}
      type="button"
      onClick={onSelect}
      title={`${candidate.name}${candidate.rating ? ` (${candidate.rating}★)` : ''}`}
      className={`relative aspect-square rounded-lg overflow-hidden border-2 bg-[#18181c] transition ${
        active ? 'border-[#F05A1A] ring-2 ring-[#F05A1A]/50' : 'border-white/10 hover:border-white/40'
      }`}
    >
      {thumb ? (
        <img src={thumb} alt={candidate.name} className="w-full h-full object-cover" loading="lazy" />
      ) : failed ? (
        <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-500 px-1 truncate">
          {candidate.name}
        </div>
      ) : (
        <div className="w-full h-full animate-pulse bg-white/[0.04]" />
      )}
      {candidate.rating ? (
        <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-[10px] font-bold text-amber-400">
          {candidate.rating}★
        </span>
      ) : null}
    </button>
  );
}

/** Ảnh bìa thumbnail 56x56px trên thẻ Album thu gọn. */
function AlbumCardCover({ link }: { link: ClientAlbumLink }) {
  const [src, setSrc] = useState<string>('');
  useEffect(() => {
    let cancelled = false;
    if (!link.coverPhoto) {
      setSrc('');
      return;
    }
    void window.frameBackup
      ?.getClientCoverThumb?.({
        source: link.sourceType === 'drive' ? 'drive' : 'local',
        id: link.coverPhoto,
        driveAccountId: link.driveAccountId || 'primary',
        driveFolderId: link.driveFolderId,
      })
      .then((url) => {
        if (!cancelled && url) setSrc(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [link.coverPhoto, link.sourceType, link.driveAccountId, link.driveFolderId]);

  return (
    <div className="w-14 h-14 rounded-xl overflow-hidden bg-[#18181c] border border-white/10 shrink-0 flex items-center justify-center">
      {src ? (
        <img src={src} alt={link.title} className="w-full h-full object-cover" />
      ) : (
        <ImageIcon className="w-5 h-5 text-zinc-600" />
      )}
    </div>
  );
}

/** Tab chính thứ 3: GỬI KHÁCH — 3 tab riêng EVENT | WEDDING | OTHER + Thẻ Accordion gọn + Quét mặt Offline. */
export function ClientLinksTab({ defaultRootDir, driveAccounts, onNotify }: ClientLinksTabProps) {
  const [overview, setOverview] = useState<ClientLinksOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [tunnelBusy, setTunnelBusy] = useState(false);

  // 4 tab Tất cả | EVENT | WEDDING | OTHER + tìm kiếm + lọc trạng thái + Accordion
  const [activeCatTab, setActiveCatTab] = useState<CategoryTabId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [expandedToken, setExpandedToken] = useState<string | null>(null);

  // Cấu hình chung (Tên miền riêng + Gemini API Key + Liên hệ Footer 3 mảng + Cloud 24/7)
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [footerModalOpen, setFooterModalOpen] = useState(false);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [picksFilterToken, setPicksFilterToken] = useState<string | null>(null);
  const [customDomain, setCustomDomain] = useState('');
  const [cloudflareTunnelToken, setCloudflareTunnelToken] = useState('');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const hydratedRef = useRef(false);

  // Form tạo link mới (+ Tạo Link Album mới)
  const [createOpen, setCreateOpen] = useState(false);
  const [sourceType, setSourceType] = useState<'ssd' | 'drive'>('ssd');
  const [albumDir, setAlbumDir] = useState(defaultRootDir);
  const [driveAccountId, setDriveAccountId] = useState<string>('primary');
  const [driveFolderId, setDriveFolderId] = useState<string>('');
  const [driveFolderPath, setDriveFolderPath] = useState<string>('');
  const [title, setTitle] = useState('');
  const [slugInput, setSlugInput] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [category, setCategory] = useState<ClientAlbumCategory>('event');
  const [coverPhoto, setCoverPhoto] = useState('');
  const [coverPosition, setCoverPosition] = useState<CoverPositionCoords>({ x: 50, y: 50 });
  const [customLogo, setCustomLogo] = useState('');
  const [customLogoTopbar, setCustomLogoTopbar] = useState(false);
  const [watermarkEnabled, setWatermarkEnabled] = useState(false);
  const [allowDownload, setAllowDownload] = useState(true);
  const [allowSelection, setAllowSelection] = useState(false);
  const [notesEnabled, setNotesEnabled] = useState(false);
  const [faceSearchEnabled, setFaceSearchEnabled] = useState(true);
  const [pin, setPin] = useState('');
  const [pickLimit, setPickLimit] = useState(0);
  const [createVideoDelivery, setCreateVideoDelivery] = useState<ClientVideoDeliveryConfig | undefined>(undefined);
  const [editVideoDelivery, setEditVideoDelivery] = useState<ClientVideoDeliveryConfig | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [autoPickBusy, setAutoPickBusy] = useState(false);

  // Inline Drive Folder Picker (nhớ vị trí thư mục cha & highlight dòng đang chọn)
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [drivePickerMode, setDrivePickerMode] = useState<'create' | 'editSource'>('create');
  const [drivePickerAccountId, setDrivePickerAccountId] = useState<string>('primary');
  const [drivePickerBusy, setDrivePickerBusy] = useState(false);
  const [editSourceAlbumDir, setEditSourceAlbumDir] = useState('');
  const [editSourceDriveAccountId, setEditSourceDriveAccountId] = useState('primary');
  const [editSourceDriveFolderId, setEditSourceDriveFolderId] = useState('');
  const [editSourceDriveFolderPath, setEditSourceDriveFolderPath] = useState('');
  const [editSourceDriveInput, setEditSourceDriveInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [driveViewMode, setDriveViewMode] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem('tahy_drive_view_mode') === 'grid' ? 'grid' : 'list';
    } catch {
      return 'list';
    }
  });
  const setAndSaveDriveViewMode = (m: 'grid' | 'list') => {
    setDriveViewMode(m);
    try {
      localStorage.setItem('tahy_drive_view_mode', m);
    } catch {
      // ignore
    }
  };
  const [driveStack, setDriveStack] = useState<DriveStackNode[]>([{ id: 'root', name: 'My Drive' }]);
  const [driveHighlightId, setDriveHighlightId] = useState('');
  const [driveFolders, setDriveFolders] = useState<DriveRemoteFile[]>([]);
  const [driveQuickLook, setDriveQuickLook] = useState<DriveRemoteFile | null>(null);
  const [driveBrokenThumbs, setDriveBrokenThumbs] = useState<Record<string, boolean>>({});

  // Modal đổi ảnh bìa
  const [coverTarget, setCoverTarget] = useState<{
    mode: 'create' | 'edit';
    token?: string;
    source: 'local' | 'drive';
    albumDir?: string;
    driveAccountId: string;
    driveFolderId?: string;
    albumName: string;
    currentCover: string;
  } | null>(null);
  const [coverCandidates, setCoverCandidates] = useState<ClientCoverCandidate[]>([]);
  const [coverLoading, setCoverLoading] = useState(false);

  // Modal Cài đặt album (title, slug, pickLimit, pin, coverPosition)
  const [settingsLink, setSettingsLink] = useState<ClientAlbumLink | null>(null);
  const [settingsTab, setSettingsTab] = useState<'info' | 'photo' | 'video'>('info');
  const [editTitle, setEditTitle] = useState('');
  const [editSlug, setEditSlug] = useState('');
  const [editPickLimit, setEditPickLimit] = useState(0);
  const [editPin, setEditPin] = useState('');
  const [editCoverPos, setEditCoverPos] = useState<CoverPositionCoords>({ x: 50, y: 50 });
  const [editCustomLogo, setEditCustomLogo] = useState('');
  const [editCustomLogoTopbar, setEditCustomLogoTopbar] = useState(false);

  // Modal QR link album (dùng chung QrPreviewModal)
  const [qrModal, setQrModal] = useState<{ title: string; slug: string; url: string; pin?: string; customLogo?: string } | null>(null);

  // Modal xem mã ảnh & ghi chú của 1 album
  const [detailLink, setDetailLink] = useState<ClientAlbumLink | null>(null);
  const [collectBusyToken, setCollectBusyToken] = useState<string | null>(null);

  // Quét khuôn mặt Offline
  const [faceScanState, setFaceScanState] = useState<{
    token: string;
    done: number;
    total: number;
    faces: number;
  } | null>(null);
  const faceScanCancelRef = useRef(false);

  const signedInAccounts = driveAccounts.filter((a) => a.signedIn);

  const refreshOverview = useCallback(async () => {
    const ov = await window.frameBackup?.listClientLinks?.();
    if (!ov) return;
    setOverview(ov);
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      setCustomDomain(ov.customDomain || '');
      setCloudflareTunnelToken(ov.cloudflareTunnelToken || '');
      setGeminiApiKey(ov.geminiApiKey || '');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void (async () => {
      await window.frameBackup?.pullCloud247Picks?.().catch(() => {});
      await refreshOverview();
    })();
    const tm = setInterval(() => void refreshOverview(), 5000);
    return () => clearInterval(tm);
  }, [refreshOverview]);

  useEffect(() => {
    if (signedInAccounts.length > 0 && !signedInAccounts.some((a) => (a.accountId || 'primary') === driveAccountId)) {
      setDriveAccountId(signedInAccounts[0].accountId || 'primary');
    }
  }, [signedInAccounts, driveAccountId]);

  const links = overview?.links || [];

  const categoryCounts = useMemo(() => {
    const c: Record<ClientAlbumCategory, number> = { event: 0, wedding: 0, other: 0 };
    for (const l of links) {
      const cat: ClientAlbumCategory = l.category === 'wedding' || l.category === 'other' ? l.category : 'event';
      c[cat]++;
    }
    return c;
  }, [links]);

  const filteredLinks = useMemo(() => {
    const q = normalizeVi(searchQuery.trim());
    return links.filter((l) => {
      const cat: ClientAlbumCategory = l.category === 'wedding' || l.category === 'other' ? l.category : 'event';
      if (activeCatTab !== 'all' && cat !== activeCatTab) return false;
      if (statusFilter === 'active' && !l.isActive) return false;
      if (statusFilter === 'submitted' && !l.submittedAt) return false;
      if (statusFilter === 'locked' && l.isActive) return false;
      if (q) {
        const hay = normalizeVi(`${l.title} ${l.albumDir || ''} ${l.driveFolderPath || ''}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [links, activeCatTab, searchQuery, statusFilter]);

  const handleToggleTunnel = async () => {
    setTunnelBusy(true);
    try {
      if (overview?.tunnelRunning) {
        await window.frameBackup?.stopSharedClientTunnel?.();
        onNotify('🔒 Đã tắt Cloudflare Tunnel chung.');
      } else {
        const res = await window.frameBackup?.startSharedClientTunnel?.({
          customDomain: customDomain.trim(),
          cloudflareTunnelToken: cloudflareTunnelToken.trim(),
        });
        if (res?.ok && res.tunnelOrigin) {
          onNotify(`🌐 Đã bật Tunnel chung: ${res.tunnelOrigin}`);
        } else {
          onNotify(`⚠️ ${res?.error || 'Không mở được Cloudflare Tunnel.'}`);
        }
      }
      await refreshOverview();
    } finally {
      setTunnelBusy(false);
    }
  };

  const loadDrivePickerLevel = async (accId: string, parentId: string) => {
    setDrivePickerBusy(true);
    try {
      const res = await window.frameBackup?.listDriveFolders?.(accId, parentId);
      setDriveFolders(res?.ok ? res.folders : []);
    } finally {
      setDrivePickerBusy(false);
    }
  };

  const openDrivePicker = (mode: 'create' | 'editSource' = 'create', overrideAcc?: string, overrideFolderId?: string) => {
    if (signedInAccounts.length === 0) {
      onNotify('Chưa đăng nhập tài khoản Google Drive nào.');
      return;
    }
    const acc = overrideAcc || (mode === 'editSource' ? editSourceDriveAccountId : driveAccountId) || signedInAccounts[0]?.accountId || 'primary';
    const curFolderId = overrideFolderId ?? (mode === 'editSource' ? editSourceDriveFolderId : driveFolderId);
    setDrivePickerMode(mode);
    setDrivePickerAccountId(acc);
    if (mode === 'create') setDriveAccountId(acc);
    const saved = loadDriveStack('client-tab-album', acc);
    if (curFolderId || saved.length >= 2) {
      const { browseStack, highlightId } = resolveReopenDriveStack(saved, curFolderId || undefined);
      setDriveStack(browseStack);
      setDriveHighlightId(highlightId);
      setDrivePickerOpen(true);
      void loadDrivePickerLevel(acc, browseStack[browseStack.length - 1].id);
    } else {
      setDriveStack([{ id: 'root', name: 'My Drive' }]);
      setDriveHighlightId('');
      setDrivePickerOpen(true);
      void loadDrivePickerLevel(acc, 'root');
    }
  };

  const commitDriveFolder = (folderId: string, finalStack: DriveStackNode[]) => {
    const activeAcc = drivePickerAccountId || driveAccountId || 'primary';
    saveDriveStack('client-tab-album', activeAcc, finalStack);
    const fullPath = finalStack.map((x) => x.name).join(' › ');
    if (drivePickerMode === 'editSource') {
      setEditSourceDriveAccountId(activeAcc);
      setEditSourceDriveFolderId(folderId);
      setEditSourceDriveFolderPath(fullPath);
      setEditSourceDriveInput(folderId);
      setDriveHighlightId(folderId);
      setDrivePickerOpen(false);
      onNotify(`📁 Đã chọn thư mục nguồn mới "${fullPath}" — bấm Lưu cài đặt để cập nhật ảnh trên cùng link cũ.`);
      return;
    }
    const exactTitle = finalStack[finalStack.length - 1]?.name || leafFolderName(fullPath);
    setDriveFolderId(folderId);
    setDriveFolderPath(fullPath);
    setTitle(exactTitle);
    setSlugInput(generateAlbumSlug(exactTitle));
    setSlugTouched(false);
    setCategory(guessCategoryFromTitle(exactTitle));
    setCoverPhoto('');
    setDriveHighlightId(folderId);
    setDrivePickerOpen(false);
  };

  const handlePickSsdAlbum = async () => {
    const picked = await window.frameBackup?.pickDirectory('Chọn thư mục Album trên SSD gửi khách');
    if (picked) {
      const leaf = leafFolderName(picked);
      setAlbumDir(picked);
      setTitle(leaf);
      setSlugInput(generateAlbumSlug(leaf));
      setSlugTouched(false);
      setCategory(guessCategoryFromTitle(leaf));
      setCoverPhoto('');
    }
  };

  const openCoverPickerFor = async (target: NonNullable<typeof coverTarget>) => {
    setCoverTarget(target);
    setCoverLoading(true);
    setCoverCandidates([]);
    try {
      const res = await window.frameBackup?.listClientCoverCandidates?.({
        source: target.source,
        albumDir: target.albumDir,
        driveAccountId: target.driveAccountId,
        driveFolderId: target.driveFolderId,
      });
      if (res?.ok) setCoverCandidates(res.items);
      else if (res?.error) onNotify(`⚠️ ${res.error}`);
    } finally {
      setCoverLoading(false);
    }
  };

  const handleAutoPickCoverFor = async (
    target: {
      source: 'local' | 'drive';
      albumDir?: string;
      driveAccountId: string;
      driveFolderId?: string;
      albumName: string;
    },
    onPicked: (id: string, name: string) => void
  ) => {
    setAutoPickBusy(true);
    try {
      const res = await window.frameBackup?.autoPickClientCover?.({
        source: target.source,
        albumName: target.albumName || 'Album',
        albumDir: target.albumDir,
        driveAccountId: target.driveAccountId,
        driveFolderId: target.driveFolderId,
      });
      if (res?.ok && res.id) {
        onPicked(res.id, res.name || leafFolderName(res.id));
        const cat = res.category === 'wedding' ? 'Cưới' : res.category === 'baby' ? 'Thôi nôi / Bé' : 'Sự kiện';
        onNotify(`✨ Đã tự chọn ảnh bìa (${cat}${res.method === 'gemini' ? ' · Gemini AI' : ''}): ${res.name || ''}`);
      } else {
        onNotify(`⚠️ ${res?.error || 'Không tự chọn được ảnh bìa.'}`);
      }
    } finally {
      setAutoPickBusy(false);
    }
  };

  const handleCreateLink = async () => {
    const hasCreateVideo = Boolean(
      createVideoDelivery &&
        ((createVideoDelivery.deliverables?.length || 0) > 0 || (createVideoDelivery.sourceClips?.length || 0) > 0)
    );
    if (sourceType === 'ssd' && !albumDir.trim()) {
      onNotify('Hãy chọn thư mục Album trên SSD trước.');
      return;
    }
    if (sourceType === 'drive' && !driveFolderId.trim() && !hasCreateVideo) {
      onNotify('Hãy chọn thư mục Album trên Google Drive trước (hoặc thêm Video / Source Gốc).');
      return;
    }
    if (pin.trim() && !/^\d{4,6}$/.test(pin.trim())) {
      onNotify('Mã PIN khách phải gồm 4–6 chữ số (hoặc để trống).');
      return;
    }
    setCreating(true);
    try {
      const res = await window.frameBackup?.createClientLink?.({
        title: title.trim() || undefined,
        slug: sanitizeAlbumSlug(slugInput) || undefined,
        category,
        sourceType,
        albumDir: sourceType === 'ssd' ? albumDir.trim() : undefined,
        driveAccountId: sourceType === 'drive' ? driveAccountId : undefined,
        driveFolderId: sourceType === 'drive' ? driveFolderId : undefined,
        driveFolderPath: sourceType === 'drive' ? driveFolderPath : undefined,
        coverPhoto: coverPhoto.trim() || undefined,
        coverPosition,
        customLogo: customLogo || undefined,
        customLogoTopbar: Boolean(customLogo && customLogoTopbar),
        watermarkEnabled,
        allowDownload,
        allowSelection,
        notesEnabled,
        faceSearchEnabled,
        pin: pin.trim() || undefined,
        pickLimit: pickLimit > 0 ? pickLimit : 0,
        videoDelivery: hasCreateVideo ? createVideoDelivery : undefined,
      });
      if (res?.ok && res.link) {
        const createdLink = res.link;
        onNotify(
          `🔗 Đã tạo Link Album "${createdLink.title}"!` +
            (faceSearchEnabled && (createdLink.sourceType === 'ssd' || createdLink.driveFolderId)
              ? ' Đang tự động quét mặt ngầm...'
              : '')
        );
        setActiveCatTab(createdLink.category || 'event');
        setExpandedToken(createdLink.token);
        setCreateOpen(false);
        setCoverPhoto('');
        setCoverPosition({ x: 50, y: 50 });
        setCustomLogo('');
        setCustomLogoTopbar(false);
        setCreateVideoDelivery(undefined);
        setSlugInput('');
        setSlugTouched(false);
        setPin('');
        if (createdLink.sourceType === 'ssd' && !overview?.tunnelRunning) {
          void handleToggleTunnel();
        } else if (createdLink.sourceType === 'drive' && !overview?.cloudEnabled && !overview?.tunnelRunning) {
          void handleToggleTunnel();
        } else {
          await refreshOverview();
        }
        // Tự động quét mặt ngầm ngay khi tạo link mới (không khóa giao diện)
        if (faceSearchEnabled && (createdLink.sourceType === 'ssd' || createdLink.driveFolderId)) {
          void handleStartFaceScan(createdLink, true);
        }
      } else {
        onNotify(`⚠️ ${res?.error || 'Không tạo được link album.'}`);
      }
    } finally {
      setCreating(false);
    }
  };

  const handlePatchLink = async (token: string, patch: UpdateClientLinkPatch, msg?: string) => {
    const res = await window.frameBackup?.updateClientLink?.(token, patch);
    if (res?.ok) {
      if (msg) onNotify(msg);
      await refreshOverview();
    } else if (res?.error) {
      onNotify(`⚠️ ${res.error}`);
    }
  };

  const handleDeleteLink = async (link: ClientAlbumLink) => {
    if (!window.confirm(`Xóa link album "${link.title}"? Khách sẽ không thể truy cập link này nữa.`)) return;
    await window.frameBackup?.deleteClientLink?.(link.token);
    if (expandedToken === link.token) setExpandedToken(null);
    onNotify(`🗑 Đã xóa link "${link.title}".`);
    await refreshOverview();
  };

  const handleCollect = async (link: ClientAlbumLink, mode: 'folder' | 'xmp5' | 'drive') => {
    setCollectBusyToken(link.token);
    try {
      const res = await window.frameBackup?.collectClientLinkPicks?.(link.token, mode);
      if (res?.ok) {
        onNotify(`📦 Đã gom ${res.count} ảnh khách chọn → ${res.destLabel}`);
      } else {
        onNotify(`⚠️ ${res?.error || 'Không gom được ảnh.'}`);
      }
    } finally {
      setCollectBusyToken(null);
    }
  };

  const handleStartFaceScan = async (link: ClientAlbumLink, silent = false) => {
    if (faceScanState) {
      if (!silent) onNotify('Đang có 1 album khác đang quét mặt — hãy chờ xong hoặc bấm Hủy.');
      return;
    }
    faceScanCancelRef.current = false;
    setFaceScanState({ token: link.token, done: 0, total: 1, faces: 0 });
    void window.frameBackup?.reportFaceScanProgress?.(link.token, { scanning: true, done: 0, total: 1 });
    try {
      const res = await scanAlbumFacesOffline(
        link.token,
        (done, total, faces) => {
          setFaceScanState({ token: link.token, done, total, faces });
          void window.frameBackup?.reportFaceScanProgress?.(link.token, { scanning: true, done, total });
        },
        () => faceScanCancelRef.current
      );
      if (res.cancelled) {
        onNotify(`⏹ Đã tạm dừng quét mặt "${link.title}" (${res.totalPhotos} ảnh đã xử lý).`);
      } else if (res.ok) {
        onNotify(`✅ Quét mặt xong "${link.title}": ${res.totalPhotos} ảnh · ${res.totalFaces} khuôn mặt!`);
        await refreshOverview();
      } else if (!silent) {
        onNotify(`⚠️ ${res.error || 'Quét mặt thất bại.'}`);
      }
    } catch (err) {
      if (!silent) onNotify(`❌ Lỗi quét mặt: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      void window.frameBackup?.reportFaceScanProgress?.(link.token, { scanning: false, done: 0, total: 0 });
      setFaceScanState(null);
    }
  };

  const openSettingsFor = (link: ClientAlbumLink) => {
    setSettingsLink(link);
    setSettingsTab('info');
    setEditTitle(link.title);
    setEditSlug(link.slug || generateAlbumSlug(link.title));
    setEditPickLimit(link.pickLimit || 0);
    setEditPin(link.pin || '');
    setEditCoverPos(toCoverPositionCoords(link.coverPosition));
    setEditCustomLogo(link.customLogo || '');
    setEditCustomLogoTopbar(Boolean(link.customLogoTopbar));
    setEditVideoDelivery(link.videoDelivery);
    setEditSourceAlbumDir(link.albumDir || '');
    setEditSourceDriveAccountId(link.driveAccountId || 'primary');
    setEditSourceDriveFolderId(link.driveFolderId || '');
    setEditSourceDriveFolderPath(link.driveFolderPath || '');
    setEditSourceDriveInput('');
  };

  const parseDriveFolderIdInput = (raw: string): string => {
    const s = (raw || '').trim();
    if (!s) return '';
    if (/^[a-zA-Z0-9_-]{18,}$/.test(s)) return s;
    const m = s.match(/\/folders\/([a-zA-Z0-9_-]+)/) || s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    return m ? m[1] : '';
  };

  const saveSettingsModal = async () => {
    if (!settingsLink) return;
    if (editPin.trim() && !/^\d{4,6}$/.test(editPin.trim())) {
      onNotify('Mã PIN phải gồm 4–6 chữ số hoặc để trống.');
      return;
    }
    const cleanSlug = sanitizeAlbumSlug(editSlug);
    const patch: UpdateClientLinkPatch = {
      title: editTitle.trim() || settingsLink.title,
      slug: cleanSlug || undefined,
      pickLimit: Math.max(0, editPickLimit),
      pin: editPin.trim(),
      coverPosition: editCoverPos,
      customLogo: editCustomLogo,
      customLogoTopbar: Boolean(editCustomLogo && editCustomLogoTopbar),
      videoDelivery: editVideoDelivery,
    };
    let sourceChanged = false;
    if (settingsLink.sourceType === 'drive') {
      const parsedFromInput = parseDriveFolderIdInput(editSourceDriveInput);
      const nextFolderId = parsedFromInput || editSourceDriveFolderId.trim();
      if (nextFolderId && nextFolderId !== (settingsLink.driveFolderId || '')) {
        patch.driveAccountId = editSourceDriveAccountId || settingsLink.driveAccountId || 'primary';
        patch.driveFolderId = nextFolderId;
        patch.driveFolderPath = editSourceDriveFolderPath.trim() || nextFolderId;
        sourceChanged = true;
      }
    } else if (editSourceAlbumDir.trim() && editSourceAlbumDir.trim() !== (settingsLink.albumDir || '')) {
      patch.albumDir = editSourceAlbumDir.trim();
      sourceChanged = true;
    }

    setSavingSettings(true);
    try {
      const res = await window.frameBackup?.updateClientLink?.(settingsLink.token, patch);
      if (res?.ok) {
        if (sourceChanged) {
          const cntStr = typeof res.photoCount === 'number' ? ` & cập nhật ${res.photoCount.toLocaleString('vi-VN')} ảnh` : '';
          onNotify(`✓ Đã đổi nguồn ảnh${cntStr} trên cùng link cũ!`);
        } else {
          onNotify(`✅ Đã cập nhật cài đặt album "${patch.title}"!`);
        }
        await refreshOverview();
        setSettingsLink(null);
      } else {
        onNotify(`⚠️ ${res?.error || 'Không lưu được cài đặt album.'}`);
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const openQrFor = (link: ClientAlbumLink) => {
    const url = getPublicUrl(link);
    setQrModal({
      title: link.title,
      slug: link.slug || generateAlbumSlug(link.title) || link.token,
      url,
      pin: link.pin,
      customLogo: link.customLogo,
    });
  };

  const getOriginPrefix = (srcType: 'ssd' | 'drive') => {
    if (srcType === 'drive' && overview?.cloudEnabled && overview?.cloudOrigin) {
      return overview.cloudOrigin.replace(/\/+$/, '');
    }
    return (overview?.tunnelOrigin || overview?.lanOrigin || 'https://album.tahymedia.com').replace(/\/+$/, '');
  };

  const getPublicUrl = (link: ClientAlbumLink) => {
    const pathPart = link.slug ? `/${link.slug}` : `/client/${link.token}`;
    if (link.sourceType === 'drive' && overview?.cloudEnabled && overview?.cloudOrigin) {
      return `${overview.cloudOrigin.replace(/\/+$/, '')}${pathPart}`;
    }
    const base = (overview?.tunnelOrigin || overview?.lanOrigin || '').replace(/\/+$/, '');
    return base ? `${base}${pathPart}` : pathPart;
  };

  const copyLink = (link: ClientAlbumLink) => {
    const url = getPublicUrl(link);
    const text = link.pin ? `${url}\nMã PIN mở album: ${link.pin}` : url;
    void navigator.clipboard.writeText(text);
    onNotify(link.pin ? `📋 Đã copy Link + PIN album "${link.title}"` : `📋 Đã copy Link album "${link.title}"`);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[#09090b] overflow-hidden">
      {/* Top Control Bar */}
      <div className="px-6 py-3.5 bg-[#121215] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Globe className="w-5 h-5 text-[#F05A1A] shrink-0" />
          <div className="min-w-0">
            <div className="text-base font-extrabold text-white flex items-center gap-2 flex-wrap">
              Gửi Khách — Quản lý nhiều Link Album
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                  overview?.tunnelRunning
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-zinc-800 text-zinc-400 border border-white/10'
                }`}
              >
                {overview?.tunnelRunning ? '● TUNNEL ĐANG MỞ' : '○ TUNNEL CHƯA BẬT'}
              </span>
            </div>
            <div className="text-xs text-zinc-400 truncate max-w-[520px]">
              {overview?.tunnelOrigin
                ? `Cổng chung: ${overview.tunnelOrigin} · ${links.length} album đang quản lý`
                : 'Bật 1 Cloudflare Tunnel chung để gửi đồng thời nhiều album cho nhiều khách hàng'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={tunnelBusy}
            onClick={() => void handleToggleTunnel()}
            className={`h-10 px-4 rounded-xl text-sm font-bold inline-flex items-center gap-2 transition ${
              overview?.tunnelRunning
                ? 'bg-red-500/20 hover:bg-red-500/30 border border-red-500/45 text-red-200'
                : 'bg-[#18181c] hover:bg-white/10 border border-orange-500/45 text-orange-200'
            }`}
          >
            {tunnelBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Power className="w-4 h-4" />}
            {overview?.tunnelRunning ? 'Tắt Tunnel' : 'Bật Tunnel'}
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={overview?.autoStartTunnel !== false}
            onClick={async () => {
              const next = !(overview?.autoStartTunnel !== false);
              await window.frameBackup?.updateRemoteConfig?.({ autoStartTunnel: next });
              await refreshOverview();
              onNotify(next ? '✅ Đã BẬT tự mở Tunnel khi khởi động app (cho link SSD).' : 'ℹ️ Đã TẮT tự mở Tunnel khi khởi động app.');
            }}
            title="Tự động bật Local Tunnel khi mở TAHY MEDIA để link chia sẻ từ SSD sẵn sàng ngay"
            className={`h-10 px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-2 transition ${
              overview?.autoStartTunnel !== false
                ? 'bg-[#18181c] border-white/15 text-white'
                : 'bg-[#121215] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span>Tự bật Tunnel</span>
            <span
              className={`relative inline-flex items-center w-8 h-4.5 rounded-full transition-colors ${
                overview?.autoStartTunnel !== false ? 'bg-[#10b981]' : 'bg-[#27272a]'
              }`}
            >
              <span
                className={`inline-block w-3.5 h-3.5 rounded-full bg-white shadow transition-transform ${
                  overview?.autoStartTunnel !== false ? 'translate-x-[16px]' : 'translate-x-[2px] opacity-75'
                }`}
              />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setFooterModalOpen(true)}
            className="h-10 px-3.5 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/10 text-xs font-bold text-zinc-200 inline-flex items-center gap-1.5"
            title="Cấu hình Tên thương hiệu & Liên hệ Footer riêng cho 3 mảng: EVENT, WEDDING, OTHER"
          >
            <Phone className="w-3.5 h-3.5 text-[#F05A1A]" />
            Liên hệ Footer
          </button>

          <button
            type="button"
            onClick={() => setCloudModalOpen(true)}
            className={`h-10 px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 transition ${
              overview?.cloudEnabled && overview?.cloudOrigin
                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/45 text-emerald-200'
                : 'bg-[#18181c] hover:bg-white/10 border-white/10 text-zinc-200'
            }`}
            title="Cloud 24/7 (Cloudflare Workers + KV) cho album Google Drive — chạy 24/7 kể cả khi tắt máy Mac"
          >
            <Cloud className={`w-3.5 h-3.5 ${overview?.cloudEnabled && overview?.cloudOrigin ? 'text-emerald-400' : 'text-[#F05A1A]'}`} />
            {overview?.cloudEnabled && overview?.cloudOrigin ? 'Cloud 24/7 ●' : 'Cloud 24/7'}
          </button>

          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="h-10 px-3.5 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/10 text-xs font-bold text-zinc-300 inline-flex items-center gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5 text-orange-400" />
            Tên miền & AI
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => {
              void (async () => {
                const pulled = await window.frameBackup?.pullCloud247Picks?.().catch(() => null);
                await refreshOverview();
                if (pulled?.updated) {
                  onNotify(`☁️ Đã kéo ${pulled.updated} lượt chọn ảnh mới từ Cloud 24/7!`);
                }
              })();
            }}
            className="h-10 w-10 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-300 inline-flex items-center justify-center"
            title="Làm mới danh sách & đồng bộ lượt chọn từ Cloud 24/7"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              setCategory(activeCatTab === 'all' ? 'event' : activeCatTab);
              setCreateOpen((v) => !v);
            }}
            className="h-10 px-5 rounded-xl bg-[#F05A1A] hover:bg-orange-500 text-white text-sm font-extrabold inline-flex items-center gap-2 shadow-lg shadow-orange-950/60 transition"
          >
            <Plus className="w-4 h-4" />
            Tạo Link Album mới
          </button>
        </div>
      </div>

      {/* Collapsible Advanced: Custom Domain + Gemini API Key */}
      {advancedOpen && (
        <div className="px-6 py-3.5 bg-[#101014] border-b border-white/[0.08] grid grid-cols-1 lg:grid-cols-3 gap-3 shrink-0">
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-zinc-400">Tên miền riêng (Cloudflare Named Tunnel — tùy chọn)</div>
            <input
              type="text"
              value={customDomain}
              onChange={(e) => {
                setCustomDomain(e.target.value);
                void window.frameBackup?.updateRemoteConfig?.({ customDomain: e.target.value });
              }}
              placeholder="https://chonanh.tahymedia.com"
              className="w-full h-9 bg-[#18181c] border border-white/10 rounded-lg px-3 text-xs text-white outline-none focus:border-[#F05A1A]"
            />
          </div>
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-zinc-400">Cloudflare Tunnel Token (tùy chọn)</div>
            <input
              type="password"
              value={cloudflareTunnelToken}
              onChange={(e) => {
                setCloudflareTunnelToken(e.target.value);
                void window.frameBackup?.updateRemoteConfig?.({ cloudflareTunnelToken: e.target.value });
              }}
              placeholder="Token Named Tunnel..."
              className="w-full h-9 bg-[#18181c] border border-white/10 rounded-lg px-3 text-xs text-white outline-none focus:border-[#F05A1A]"
            />
          </div>
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-zinc-400">Gemini API Key (AI tự chọn ảnh bìa theo loại tiệc)</div>
            <div className="flex items-center gap-1.5 bg-[#18181c] border border-white/10 focus-within:border-[#F05A1A] rounded-lg px-3 h-9">
              <input
                type={showGeminiKey ? 'text' : 'password'}
                value={geminiApiKey}
                onChange={(e) => {
                  setGeminiApiKey(e.target.value);
                  void window.frameBackup?.updateRemoteConfig?.({ geminiApiKey: e.target.value });
                }}
                placeholder="Nhập API Key (để trống = tự chọn ảnh ngang/sao cao)"
                className="flex-1 min-w-0 bg-transparent text-xs text-white outline-none font-mono"
              />
              <button type="button" onClick={() => setShowGeminiKey((v) => !v)} className="text-zinc-400 hover:text-white">
                {showGeminiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Thanh 4 Tab Tất cả | EVENT | WEDDING | OTHER căn CHÍNH GIỮA tuyệt đối + Tìm kiếm & Lọc trạng thái bên phải */}
      <div className="px-6 py-3 bg-[#0e0e11] border-b border-white/[0.08] grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] items-center gap-3 shrink-0">
        <div className="hidden lg:block" />

        <div className="inline-flex items-center justify-center mx-auto rounded-xl p-1 bg-[#18181c] border border-white/10">
          <button
            type="button"
            onClick={() => {
              setActiveCatTab('all');
              setExpandedToken(null);
            }}
            className={`px-5 py-2 rounded-lg text-sm font-bold tracking-wide transition whitespace-nowrap ${
              activeCatTab === 'all' ? 'bg-[#F05A1A] text-white shadow-md shadow-orange-950/50' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Tất cả ({links.length})
          </button>
          {CATEGORY_OPTIONS.map((c) => {
            const active = activeCatTab === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setActiveCatTab(c.id);
                  setExpandedToken(null);
                }}
                className={`px-5 py-2 rounded-lg text-sm font-bold tracking-wide transition whitespace-nowrap inline-flex items-center gap-1.5 ${
                  active ? 'bg-[#F05A1A] text-white shadow-md shadow-orange-950/50' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {c.label} ({categoryCounts[c.id]})
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-center lg:justify-end gap-2.5 min-w-0">
          <div className="flex-1 max-w-[260px] flex items-center gap-2 h-10 bg-[#18181c] border border-white/10 focus-within:border-[#F05A1A] rounded-xl px-3">
            <Search className="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tên show / album..."
              className="flex-1 min-w-0 bg-transparent text-sm text-white outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-zinc-400 hover:text-white"
                title="Xóa tìm kiếm"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="h-10 bg-[#18181c] border border-white/10 rounded-xl px-3 text-sm font-semibold text-zinc-200 outline-none cursor-pointer shrink-0"
          >
            <option value="all" className="bg-[#121215]">Tất cả trạng thái</option>
            <option value="active" className="bg-[#121215]">Đang mở</option>
            <option value="submitted" className="bg-[#121215]">Đã chốt</option>
            <option value="locked" className="bg-[#121215]">Tạm khóa</option>
          </select>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4">
        {/* Form + Tạo Link Album mới */}
        {createOpen && (
          <div className="p-5 rounded-2xl bg-[#121215] border border-orange-500/45 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-base font-extrabold text-white flex items-center gap-2">
                <Link2 className="w-5 h-5 text-[#F05A1A]" />
                Tạo Link Album mới (chạy song song không đè link cũ)
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="w-8 h-8 rounded-lg bg-[#18181c] hover:bg-white/10 text-zinc-400 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
              <div className="inline-flex rounded-xl bg-[#18181c] border border-white/10 p-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setSourceType('ssd')}
                  className={`h-9 px-3.5 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 transition ${
                    sourceType === 'ssd' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <HardDrive className="w-4 h-4" /> Ổ cứng (SSD)
                </button>
                <button
                  type="button"
                  onClick={() => setSourceType('drive')}
                  className={`h-9 px-3.5 rounded-lg text-sm font-bold inline-flex items-center gap-1.5 transition ${
                    sourceType === 'drive' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Cloud className="w-4 h-4" /> Google Drive
                </button>
              </div>

              {sourceType === 'drive' && signedInAccounts.length > 0 && (
                <select
                  value={driveAccountId}
                  onChange={(e) => {
                    setDriveAccountId(e.target.value);
                    setDriveFolderId('');
                    setDriveFolderPath('');
                    setDriveStack([{ id: 'root', name: 'My Drive' }]);
                    setDriveHighlightId('');
                    setDrivePickerOpen(false);
                  }}
                  className="h-11 bg-[#18181c] border border-white/10 rounded-xl px-3 text-sm font-semibold text-white outline-none max-w-[230px]"
                >
                  {signedInAccounts.map((a) => (
                    <option key={a.accountId || 'primary'} value={a.accountId || 'primary'}>
                      {a.email || a.label || 'Primary'}
                    </option>
                  ))}
                </select>
              )}

              <input
                type="text"
                readOnly={sourceType === 'drive'}
                value={sourceType === 'drive' ? driveFolderPath || 'Chưa chọn thư mục Album trên Drive...' : albumDir}
                onChange={(e) => {
                  if (sourceType === 'ssd') {
                    setAlbumDir(e.target.value);
                    const leaf = leafFolderName(e.target.value);
                    if (leaf) {
                      setTitle(leaf);
                      setCategory(guessCategoryFromTitle(leaf));
                    }
                  }
                }}
                placeholder="Chọn thư mục Album gửi khách..."
                className="flex-1 min-w-0 h-11 bg-[#18181c] border border-white/10 rounded-xl px-3.5 text-sm text-white outline-none focus:border-[#F05A1A]"
              />

              <button
                type="button"
                onClick={() => (sourceType === 'drive' ? openDrivePicker() : void handlePickSsdAlbum())}
                className="h-11 px-4 rounded-xl bg-[#18181c] hover:bg-white/10 border border-orange-500/45 text-sm font-bold text-orange-200 inline-flex items-center justify-center gap-2 shrink-0"
              >
                <FolderOpen className="w-4 h-4 text-[#F05A1A]" /> Chọn Album
              </button>
            </div>

            {/* Modal chọn thư mục Google Drive được render ở cấp top-level để dùng chung cho cả Tạo Link & Đổi nguồn ảnh */}

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex-1 min-w-[220px] flex items-center gap-2 bg-[#18181c] border border-white/10 focus-within:border-[#F05A1A] rounded-xl px-3.5 h-10">
                <span className="text-xs font-bold text-zinc-400 shrink-0">Tên Album:</span>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (!slugTouched) setSlugInput(generateAlbumSlug(e.target.value));
                  }}
                  placeholder="Tự động lấy theo tên thư mục..."
                  className="flex-1 min-w-0 bg-transparent text-sm font-semibold text-white outline-none"
                />
              </div>

              <div className="inline-flex rounded-xl bg-[#18181c] border border-white/10 p-1 shrink-0">
                {CATEGORY_OPTIONS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategory(c.id)}
                    className={`h-8 px-2.5 rounded-lg text-xs font-extrabold transition ${
                      category === c.id ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  void openCoverPickerFor({
                    mode: 'create',
                    source: sourceType === 'drive' ? 'drive' : 'local',
                    albumDir,
                    driveAccountId,
                    driveFolderId,
                    albumName: title || leafFolderName(sourceType === 'drive' ? driveFolderPath : albumDir),
                    currentCover: coverPhoto,
                  })
                }
                className={`h-10 px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 ${
                  coverPhoto
                    ? 'bg-orange-500/15 border-orange-500/50 text-orange-200'
                    : 'bg-[#18181c] hover:bg-white/10 border-white/10 text-zinc-200'
                }`}
              >
                <ImageIcon className="w-4 h-4 text-[#F05A1A]" />
                {coverPhoto ? 'Đã chọn ảnh bìa' : 'Chọn ảnh bìa'}
              </button>

              <button
                type="button"
                disabled={autoPickBusy}
                onClick={() =>
                  void handleAutoPickCoverFor(
                    {
                      source: sourceType === 'drive' ? 'drive' : 'local',
                      albumDir,
                      driveAccountId,
                      driveFolderId,
                      albumName: title || leafFolderName(sourceType === 'drive' ? driveFolderPath : albumDir),
                    },
                    (id) => setCoverPhoto(id)
                  )
                }
                className="h-10 px-3.5 rounded-xl bg-[#18181c] hover:bg-white/10 border border-orange-500/35 text-xs font-bold text-orange-200 inline-flex items-center gap-1.5"
              >
                {autoPickBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F05A1A]" /> : <Sparkles className="w-3.5 h-3.5 text-[#F05A1A]" />}
                AI tự chọn bìa
              </button>
            </div>

            {coverPhoto ? (
              <CoverPositionEditor
                compact
                sourceType={sourceType}
                coverPhoto={coverPhoto}
                driveAccountId={driveAccountId}
                driveFolderId={driveFolderId}
                albumTitle={title || leafFolderName(sourceType === 'drive' ? driveFolderPath : albumDir)}
                value={coverPosition}
                onChange={setCoverPosition}
              />
            ) : null}

            {/* Đường dẫn link gọn: https://album.tahymedia.com/[slug] */}
            <div className="space-y-1">
              <div className="flex items-center gap-2 bg-[#18181c] border border-white/10 focus-within:border-[#F05A1A] rounded-xl px-3.5 h-10">
                <span className="text-xs font-bold text-zinc-400 shrink-0">Đường dẫn link:</span>
                <span className="text-xs font-mono text-zinc-500 shrink-0">{getOriginPrefix(sourceType)}/</span>
                <input
                  type="text"
                  value={slugInput}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlugInput(e.target.value);
                  }}
                  onBlur={() => {
                    const clean = sanitizeAlbumSlug(slugInput);
                    if (clean) setSlugInput(clean);
                  }}
                  placeholder="ten-album-24-12-2026"
                  className="flex-1 min-w-0 bg-transparent text-sm font-mono font-bold text-orange-300 outline-none"
                />
              </div>
              {(() => {
                const clean = sanitizeAlbumSlug(slugInput);
                if (!clean) return null;
                const dup = links.some((l) => (l.slug || '').toLowerCase() === clean);
                return dup ? (
                  <div className="text-[11px] text-amber-300 px-1">
                    ℹ️ Đường dẫn <code>/{clean}</code> đã tồn tại ở album khác — khi tạo app sẽ tự gắn hậu tố <code>-2</code> để không ghi đè.
                  </div>
                ) : null;
              })()}
            </div>

            {/* Logo bìa (Hero) tùy chọn cho từng album */}
            <div className="flex flex-wrap items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#18181c] border border-white/10">
              <span className="text-xs font-bold text-zinc-400 shrink-0">Logo bìa (Hero):</span>
              <div className="h-9 min-w-[36px] max-w-[140px] px-1.5 rounded-lg bg-zinc-900 border border-white/10 flex items-center justify-center overflow-hidden shrink-0">
                <img
                  src={customLogo || (category === 'wedding' ? tahyWeddingLogoImg : tahyLogoImg)}
                  alt="Logo"
                  className={customLogo ? 'max-h-7 max-w-[124px] w-auto object-contain' : 'w-7 h-7 rounded-md object-cover'}
                />
              </div>
              <span className="text-xs text-zinc-300 font-semibold">
                {customLogo ? 'Custom Logo' : category === 'wedding' ? 'Mặc định TAHY WEDDING' : 'Mặc định TAHY'}
              </span>
              <label className="h-8 px-3 rounded-lg bg-[#121215] hover:bg-white/10 border border-orange-500/40 text-xs font-bold text-orange-200 inline-flex items-center gap-1.5 cursor-pointer">
                <ImageIcon className="w-3.5 h-3.5 text-[#F05A1A]" />
                Chọn logo khác
                <input
                  type="file"
                  accept=".png,.webp,.jpg,.jpeg,.svg,image/png,image/webp,image/jpeg,image/svg+xml"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    try {
                      const dataUrl = await readAndResizeLogoFile(f);
                      setCustomLogo(dataUrl);
                      onNotify(`🖼 Đã chọn Custom Logo (${Math.round(dataUrl.length / 1024)} KB)`);
                    } catch (err) {
                      onNotify(`⚠️ ${err instanceof Error ? err.message : 'Không đọc được logo.'}`);
                    }
                  }}
                />
              </label>
              {customLogo && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomLogo('');
                      setCustomLogoTopbar(false);
                    }}
                    className="h-8 px-2.5 rounded-lg bg-[#121215] hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-300"
                  >
                    ↺ Về mặc định TAHY
                  </button>
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-300 cursor-pointer ml-1">
                    <input
                      type="checkbox"
                      checked={customLogoTopbar}
                      onChange={(e) => setCustomLogoTopbar(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#F05A1A]"
                    />
                    Thay luôn logo trên thanh Topbar
                  </label>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <label className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-[#18181c] border border-white/10 text-xs font-bold text-zinc-200 cursor-pointer">
                <input type="checkbox" checked={watermarkEnabled} onChange={(e) => setWatermarkEnabled(e.target.checked)} className="w-4 h-4 accent-[#F05A1A]" />
                <Droplets className="w-3.5 h-3.5 text-orange-400" /> Watermark
              </label>

              <label className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-[#18181c] border border-white/10 text-xs font-bold text-zinc-200 cursor-pointer">
                <input type="checkbox" checked={allowDownload} onChange={(e) => setAllowDownload(e.target.checked)} className="w-4 h-4 accent-[#F05A1A]" />
                <Download className="w-3.5 h-3.5 text-orange-400" /> Cho tải ảnh gốc
              </label>

              <label className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-[#18181c] border border-white/10 text-xs font-bold text-zinc-200 cursor-pointer">
                <input type="checkbox" checked={allowSelection} onChange={(e) => setAllowSelection(e.target.checked)} className="w-4 h-4 accent-[#F05A1A]" />
                <Heart className="w-3.5 h-3.5 text-orange-400" /> Cho chọn ảnh
              </label>

              <label className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-[#18181c] border border-white/10 text-xs font-bold text-zinc-200 cursor-pointer">
                <input type="checkbox" checked={notesEnabled} onChange={(e) => setNotesEnabled(e.target.checked)} className="w-4 h-4 accent-[#F05A1A]" />
                <MessageSquare className="w-3.5 h-3.5 text-orange-400" /> Ghi chú ảnh
              </label>

              <label className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-[#18181c] border border-white/10 text-xs font-bold text-zinc-200 cursor-pointer">
                <input type="checkbox" checked={faceSearchEnabled} onChange={(e) => setFaceSearchEnabled(e.target.checked)} className="w-4 h-4 accent-[#F05A1A]" />
                <ScanFace className="w-3.5 h-3.5 text-sky-400" /> Tìm mặt (tự quét ngầm)
              </label>

              <div className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl bg-[#18181c] border border-white/10 text-xs">
                <Lock className="w-3.5 h-3.5 text-zinc-400" />
                <input
                  type="text"
                  maxLength={6}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="PIN (tùy chọn)"
                  className="w-24 bg-transparent text-orange-300 font-mono font-bold outline-none"
                />
              </div>

              <div className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl bg-[#18181c] border border-white/10 text-xs text-zinc-400">
                <span>Giới hạn:</span>
                <input
                  type="number"
                  min={0}
                  max={5000}
                  value={pickLimit || ''}
                  onChange={(e) => setPickLimit(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="∞"
                  className="w-12 bg-transparent text-center text-orange-300 font-extrabold outline-none"
                />
                <span>ảnh</span>
              </div>

              <button
                type="button"
                disabled={creating}
                onClick={() => void handleCreateLink()}
                className="ml-auto h-10 px-6 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-sm font-extrabold inline-flex items-center gap-2 shadow-lg shadow-orange-950/60"
              >
                {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                Tạo & Mở Link
              </button>
            </div>

            {/* v2.5.0: Mục Video Thành Phẩm & Source Gốc (tùy chọn — cách ly hoàn toàn phần ảnh) */}
            <VideoDeliverySection
              value={createVideoDelivery}
              onChange={setCreateVideoDelivery}
              defaultDriveAccountId={driveAccountId}
              driveAccounts={driveAccounts}
              onNotify={onNotify}
            />
          </div>
        )}

        {/* Danh sách Accordion gọn 1 dòng theo đúng Tab EVENT / WEDDING / OTHER */}
        {loading ? (
          <div className="py-16 text-center text-zinc-400 text-sm inline-flex items-center justify-center gap-2 w-full">
            <Loader2 className="w-5 h-5 animate-spin text-[#F05A1A]" /> Đang tải danh sách Link Album...
          </div>
        ) : filteredLinks.length === 0 ? (
          <div className="py-14 px-6 rounded-2xl border border-dashed border-white/15 bg-[#121215]/70 text-center space-y-3">
            <Globe className="w-9 h-9 text-[#F05A1A] mx-auto opacity-85" />
            <div className="text-base font-extrabold text-white">
              {searchQuery.trim() || statusFilter !== 'all'
                ? 'Không tìm thấy album phù hợp bộ lọc'
                : activeCatTab === 'all'
                ? 'Chưa có Link Album nào'
                : `Chưa có Link Album nào trong mục ${activeCatTab.toUpperCase()}`}
            </div>
            <div className="text-xs text-zinc-400 max-w-md mx-auto">
              Bấm <strong className="text-white">+ Tạo Link Album mới</strong> để tạo link gửi khách chọn ảnh từ SSD hoặc Google Drive.
            </div>
          </div>
        ) : (
          <div className="space-y-2.5 max-w-[1280px] mx-auto">
            {filteredLinks.map((link) => {
              const pickedCount = link.pickedFiles.length;
              const noteCount = Object.values(link.notes || {}).filter((v) => v.trim()).length;
              const url = getPublicUrl(link);
              const isCloud247 = Boolean(link.sourceType === 'drive' && overview?.cloudEnabled && overview?.cloudOrigin);
              const isOpen = expandedToken === link.token;
              const isScanningThis = faceScanState?.token === link.token;
              const hasFaces = (link.faceScannedCount || 0) > 0;

              return (
                <div
                  key={link.token}
                  className={`rounded-2xl bg-[#121215] border transition overflow-hidden ${
                    isOpen
                      ? 'border-orange-500/50 shadow-xl shadow-black/50'
                      : !link.isActive
                      ? 'border-white/[0.06] opacity-80'
                      : 'border-white/[0.08] hover:border-white/20'
                  }`}
                >
                  {/* HÀNG THU GỌN 1 DÒNG SẠCH SẼ */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setExpandedToken(isOpen ? null : link.token)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setExpandedToken(isOpen ? null : link.token);
                      }
                    }}
                    className="px-4 py-3 flex items-center gap-3.5 cursor-pointer select-none hover:bg-white/[0.02] transition"
                  >
                    <AlbumCardCover link={link} />

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        {link.category === 'wedding' && (
                          <img
                            src={link.customLogo || tahyWeddingLogoImg}
                            alt="TAHY WEDDING"
                            title="Album WEDDING — TAHY WEDDING"
                            className="w-5 h-5 rounded-md object-cover shrink-0 ring-1 ring-white/15"
                          />
                        )}
                        <span className="text-[15px] font-extrabold text-white truncate">{link.title}</span>
                        {link.submittedAt && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[10.5px] font-bold inline-flex items-center gap-1 shrink-0">
                            <CheckCircle2 className="w-3 h-3" /> Đã chốt
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold shrink-0 ${
                            link.isActive
                              ? 'bg-orange-500/20 text-orange-300'
                              : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {link.isActive ? 'Đang mở' : 'Tạm khóa'}
                        </span>
                        {isCloud247 && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[10.5px] font-bold shrink-0">
                            ☁️ Cloud 24/7
                          </span>
                        )}
                        {hasFaces && (
                          <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/35 text-sky-300 text-[10.5px] font-bold shrink-0">
                            ✓ Đã quét mặt ({link.faceScannedCount})
                          </span>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-400">
                        <span>{link.sourceType === 'drive' ? '☁ Drive' : '💾 SSD'}</span>
                        <span className="text-orange-300 font-bold inline-flex items-center gap-1">
                          <Heart className="w-3 h-3 fill-orange-500 text-orange-500" />
                          {pickedCount}
                          {link.pickLimit ? `/${link.pickLimit}` : ''}
                        </span>
                        {link.pin && (
                          <span className="font-mono text-zinc-300">PIN: {link.pin}</span>
                        )}
                        {noteCount > 0 && (
                          <span className="inline-flex items-center gap-1 text-zinc-300">
                            <MessageSquare className="w-3 h-3 text-orange-400" /> {noteCount} ghi chú
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Góc phải chỉ để đúng 2 nút nhanh: Copy Link + mũi tên ▾ */}
                    <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => copyLink(link)}
                        className="h-9 px-3.5 rounded-xl bg-[#F05A1A] hover:bg-orange-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 transition"
                      >
                        <Copy className="w-3.5 h-3.5" /> Copy Link
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedToken(isOpen ? null : link.token)}
                        className="h-9 w-9 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-300 inline-flex items-center justify-center transition"
                        title={isOpen ? 'Thu gọn' : 'Mở rộng chi tiết'}
                      >
                        <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180 text-[#F05A1A]' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {/* PHẦN BUNG RỘNG (ACCORDION) */}
                  {isOpen && (
                    <div className="px-4 pb-4 pt-3 border-t border-white/[0.07] bg-[#0e0e11] space-y-3">
                      {/* URL + Phân loại EVENT | WEDDING | OTHER */}
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex-1 min-w-[240px] text-xs font-mono text-zinc-300 bg-[#18181c] border border-white/[0.08] rounded-xl px-3 py-2 truncate">
                          {url}
                        </div>
                        <div className="inline-flex items-center gap-1 rounded-xl bg-[#18181c] border border-white/10 p-1 shrink-0">
                          {CATEGORY_OPTIONS.map((c) => {
                            const active = (link.category || 'event') === c.id;
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={async () => {
                                  await handlePatchLink(
                                    link.token,
                                    { category: c.id },
                                    `🏷 Đã chuyển "${link.title}" sang ${c.label}`
                                  );
                                  setActiveCatTab(c.id);
                                  setExpandedToken(link.token);
                                }}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition ${
                                  active ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                                }`}
                              >
                                {c.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Đường dẫn thư mục nguồn */}
                      <div className="text-xs text-zinc-400 truncate">
                        {link.sourceType === 'drive'
                          ? `☁ Google Drive: ${link.driveFolderPath || link.driveFolderId}`
                          : `💾 Ổ cứng SSD: ${link.albumDir}`}
                      </div>

                      {/* Thanh tiến độ Quét mặt realtime */}
                      {isScanningThis && faceScanState && (
                        <div className="p-3 rounded-xl bg-[#18181c] border border-sky-500/40 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold text-sky-200 inline-flex items-center gap-1.5">
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              Đang quét khuôn mặt {faceScanState.done}/{faceScanState.total} ảnh (tìm thấy {faceScanState.faces} khuôn mặt)...
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                faceScanCancelRef.current = true;
                              }}
                              className="px-2.5 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/35 text-red-200 font-bold"
                            >
                              Hủy
                            </button>
                          </div>
                          <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full bg-sky-400 transition-all"
                              style={{
                                width: `${Math.min(100, Math.round((faceScanState.done / Math.max(1, faceScanState.total)) * 100))}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {/* Hàng nút hành động gọn gàng (Công tắc, Mã & ghi chú, Đổi ảnh bìa, Logo, Quét mặt đã gom vào ⚙ Cài đặt) */}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => openSettingsFor(link)}
                          className="h-9 px-3.5 rounded-xl bg-[#18181c] hover:bg-white/10 border border-orange-500/35 text-zinc-100 text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <Settings className="w-3.5 h-3.5 text-[#F05A1A]" /> Cài đặt
                        </button>

                        <button
                          type="button"
                          onClick={() => void window.frameBackup?.openExternalUrl?.(url)}
                          className="h-9 px-3 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-orange-400" /> Xem thử
                        </button>

                        <button
                          type="button"
                          onClick={() => void openQrFor(link)}
                          className="h-9 px-3 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <QrCode className="w-3.5 h-3.5 text-orange-400" /> QR
                        </button>

                        {pickedCount > 0 && (
                          link.sourceType === 'drive' ? (
                            <button
                              type="button"
                              disabled={collectBusyToken === link.token}
                              onClick={() => void handleCollect(link, 'drive')}
                              className="h-9 px-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              {collectBusyToken === link.token ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PackageCheck className="w-3.5 h-3.5" />}
                              Gom Drive (0 byte)
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={collectBusyToken === link.token}
                                onClick={() => void handleCollect(link, 'folder')}
                                className="h-9 px-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-200 text-xs font-bold inline-flex items-center gap-1.5"
                              >
                                {collectBusyToken === link.token ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PackageCheck className="w-3.5 h-3.5" />}
                                Gom 03_KHACH_CHON
                              </button>
                              <button
                                type="button"
                                disabled={collectBusyToken === link.token}
                                onClick={() => void handleCollect(link, 'xmp5')}
                                className="h-9 px-3 rounded-xl bg-[#18181c] hover:bg-white/10 border border-amber-500/35 text-amber-200 text-xs font-bold inline-flex items-center gap-1"
                              >
                                ★ Gán 5★ .xmp
                              </button>
                            </>
                          )
                        )}

                        <button
                          type="button"
                          onClick={() => void handleDeleteLink(link)}
                          className="ml-auto h-9 px-3 rounded-xl bg-[#18181c] hover:bg-red-500/20 border border-white/10 hover:border-red-500/40 text-zinc-400 hover:text-red-300 text-xs font-bold inline-flex items-center gap-1.5 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Xóa
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal chọn ảnh bìa từ TOÀN BỘ ảnh trong album */}
      {coverTarget && (
        <div className="fixed inset-0 z-[140] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-[92vw] max-w-[900px] max-h-[88vh] rounded-2xl bg-[#121215] border border-white/12 flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-[#18181c] border-b border-white/10 flex items-center justify-between gap-2 flex-wrap">
              <div className="text-sm font-extrabold text-white">
                🖼 Chọn ảnh bìa — {coverTarget.albumName} ({coverCandidates.length} ảnh)
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={autoPickBusy}
                  onClick={() =>
                    void handleAutoPickCoverFor(coverTarget, (id) => {
                      if (coverTarget.mode === 'create') {
                        setCoverPhoto(id);
                      } else if (coverTarget.token) {
                        void handlePatchLink(coverTarget.token, { coverPhoto: id });
                      }
                      setCoverTarget(null);
                    })
                  }
                  className="h-8 px-3 rounded-lg bg-orange-500/20 hover:bg-orange-500/35 border border-orange-500/40 text-xs font-bold text-orange-200 inline-flex items-center gap-1"
                >
                  {autoPickBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  AI tự chọn bìa
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await window.frameBackup?.pickCustomCoverImage?.();
                    if (!picked) return;
                    if (coverTarget.mode === 'create') {
                      setCoverPhoto(picked);
                    } else if (coverTarget.token) {
                      void handlePatchLink(coverTarget.token, { coverPhoto: picked }, '🖼 Đã cập nhật ảnh bìa từ máy!');
                    }
                    setCoverTarget(null);
                  }}
                  className="h-8 px-3 rounded-lg bg-[#121215] hover:bg-white/10 border border-white/10 text-xs font-bold text-zinc-200 inline-flex items-center gap-1"
                >
                  <Upload className="w-3.5 h-3.5 text-orange-400" /> Chọn ảnh từ máy...
                </button>
                <button
                  type="button"
                  onClick={() => setCoverTarget(null)}
                  className="h-8 w-8 rounded-lg bg-[#121215] hover:bg-white/10 text-zinc-400 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-y-auto flex-1">
              {coverLoading ? (
                <div className="py-12 text-center text-zinc-400 text-sm inline-flex items-center justify-center gap-2 w-full">
                  <Loader2 className="w-5 h-5 animate-spin text-[#F05A1A]" /> Đang quét toàn bộ ảnh trong album...
                </div>
              ) : coverCandidates.length === 0 ? (
                <div className="py-12 text-center text-zinc-500 text-sm">Không tìm thấy ảnh trong album.</div>
              ) : (
                <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2">
                  {coverCandidates.map((c) => (
                    <LazyCoverTile
                      key={c.id}
                      candidate={c}
                      source={coverTarget.source}
                      driveAccountId={coverTarget.driveAccountId}
                      driveFolderId={coverTarget.driveFolderId}
                      active={coverTarget.currentCover === c.id}
                      onSelect={() => {
                        if (coverTarget.mode === 'create') {
                          setCoverPhoto(c.id);
                          onNotify(`🖼 Đã chọn ảnh bìa: ${c.name}`);
                        } else if (coverTarget.token) {
                          void handlePatchLink(coverTarget.token, { coverPhoto: c.id }, `🖼 Đã đổi ảnh bìa: ${c.name}`);
                        }
                        setCoverTarget(null);
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal ⚙ Cài đặt Album — v2.5.1: 3 Tab ngang hàng (📋 Thông tin | 📸 Hình ảnh | 🎬 Video) */}
      {settingsLink && (() => {
        const liveLink = links.find((l) => l.token === settingsLink.token) || settingsLink;
        const liveHasFaces = (liveLink.faceScannedCount || 0) > 0;
        const videoCountBadge =
          (editVideoDelivery?.enableDeliverables === false ? 0 : editVideoDelivery?.deliverables?.length || 0) +
          (editVideoDelivery?.enableSource === false ? 0 : editVideoDelivery?.sourceClips?.length || 0);
        return (
        <div className="fixed inset-0 z-[140] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-[94vw] max-w-2xl max-h-[88vh] flex flex-col rounded-2xl bg-[#121215] border border-white/12 overflow-hidden shadow-2xl">
            <div className="px-6 py-4 bg-[#18181c] border-b border-white/10 flex items-center justify-between shrink-0">
              <div className="text-base font-extrabold text-white flex items-center gap-2.5">
                <Settings className="w-5 h-5 text-[#F05A1A]" /> Cài đặt Album
              </div>
              <button
                type="button"
                onClick={() => setSettingsLink(null)}
                className="h-9 w-9 rounded-xl bg-[#121215] hover:bg-white/10 text-zinc-300 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Thanh 3 Tab ngang hàng trên cùng: Thông tin | Hình ảnh | Video */}
            <div className="px-6 py-3 bg-[#151519] border-b border-white/10 flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSettingsTab('info')}
                className={`flex-1 h-10 rounded-xl text-[14px] font-bold inline-flex items-center justify-center gap-2 transition ${
                  settingsTab === 'info'
                    ? 'bg-[#F05A1A] text-white shadow-md shadow-orange-950/50'
                    : 'bg-[#121215] text-zinc-400 hover:text-white border border-white/10'
                }`}
              >
                📋 Thông tin
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('photo')}
                className={`flex-1 h-10 rounded-xl text-[14px] font-bold inline-flex items-center justify-center gap-2 transition ${
                  settingsTab === 'photo'
                    ? 'bg-[#F05A1A] text-white shadow-md shadow-orange-950/50'
                    : 'bg-[#121215] text-zinc-400 hover:text-white border border-white/10'
                }`}
              >
                📸 Hình ảnh
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('video')}
                className={`flex-1 h-10 rounded-xl text-[14px] font-bold inline-flex items-center justify-center gap-2 transition ${
                  settingsTab === 'video'
                    ? 'bg-[#F05A1A] text-white shadow-md shadow-orange-950/50'
                    : 'bg-[#121215] text-zinc-400 hover:text-white border border-white/10'
                }`}
              >
                🎬 Video{videoCountBadge > 0 ? ` (${videoCountBadge})` : ''}
              </button>
            </div>

            <div className="p-6 space-y-5 overflow-y-auto flex-1 min-h-0">
              {/* ==================== TAB 1: 📋 THÔNG TIN ==================== */}
              {settingsTab === 'info' && (
                <>
                  <div className="p-4 rounded-2xl bg-[#16161a] border border-white/10 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[15px] font-semibold text-white">Thông tin chung &amp; Đường dẫn</div>
                      <button
                        type="button"
                        onClick={() => setFooterModalOpen(true)}
                        className="h-8 px-3 rounded-lg bg-[#121215] hover:bg-white/10 border border-white/10 text-xs font-bold text-zinc-300 inline-flex items-center gap-1.5"
                      >
                        <Phone className="w-3.5 h-3.5 text-[#F05A1A]" /> Liên hệ Footer
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <IosToggleSwitch
                        label="Mở link (LIVE)"
                        checked={Boolean(liveLink.isActive)}
                        accent="emerald"
                        onToggle={() =>
                          void handlePatchLink(
                            liveLink.token,
                            { isActive: !liveLink.isActive },
                            `${!liveLink.isActive ? '🔓 Đã mở lại' : '🔒 Đã tạm khóa'} link "${liveLink.title}"`
                          )
                        }
                      />
                      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#121215] border border-white/10">
                        {(['event', 'wedding', 'other'] as ClientAlbumCategory[]).map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() =>
                              void handlePatchLink(
                                liveLink.token,
                                { category: c },
                                `🏷 Đổi phân loại "${liveLink.title}" → ${c.toUpperCase()}`
                              )
                            }
                            className={`flex-1 h-9 rounded-lg text-xs font-extrabold uppercase transition ${
                              liveLink.category === c
                                ? 'bg-[#F05A1A] text-white'
                                : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="block space-y-1.5">
                      <span className="text-[14px] font-medium text-zinc-300">Tên Album hiển thị</span>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full h-11 bg-[#121215] border border-white/12 focus:border-[#F05A1A] rounded-xl px-4 text-[15px] font-semibold text-white outline-none"
                      />
                    </label>

                    <div className="space-y-1.5">
                      <span className="text-[14px] font-medium text-zinc-300">Đường dẫn link (slug)</span>
                      <div className="flex items-center gap-1.5 h-11 bg-[#121215] border border-white/12 focus-within:border-[#F05A1A] rounded-xl px-4">
                        <span className="text-[14px] font-mono text-zinc-500 shrink-0">{getOriginPrefix(liveLink.sourceType)}/</span>
                        <input
                          type="text"
                          value={editSlug}
                          onChange={(e) => setEditSlug(e.target.value)}
                          onBlur={() => {
                            const c = sanitizeAlbumSlug(editSlug);
                            if (c) setEditSlug(c);
                          }}
                          placeholder="ten-album-24-12-2026"
                          className="flex-1 min-w-0 bg-transparent text-[15px] font-mono font-bold text-orange-300 outline-none"
                        />
                      </div>
                      {(() => {
                        const clean = sanitizeAlbumSlug(editSlug);
                        if (!clean) return null;
                        const dup = links.some((l) => l.token !== liveLink.token && (l.slug || '').toLowerCase() === clean);
                        return dup ? (
                          <div className="text-[13px] text-amber-300">
                            ℹ️ Đường dẫn <code>/{clean}</code> đang trùng album khác — app sẽ tự thêm <code>-2</code> khi lưu.
                          </div>
                        ) : null;
                      })()}
                    </div>

                    <label className="block space-y-1.5">
                      <span className="text-[14px] font-medium text-zinc-300">Mã PIN khách (4–6 số / để trống nếu mở tự do)</span>
                      <input
                        type="text"
                        maxLength={6}
                        value={editPin}
                        onChange={(e) => setEditPin(e.target.value.replace(/\D/g, ''))}
                        placeholder="Không dùng PIN"
                        className="w-full h-11 bg-[#121215] border border-white/12 focus:border-[#F05A1A] rounded-xl px-4 text-[15px] font-mono font-bold text-orange-300 outline-none"
                      />
                    </label>
                  </div>

                  {/* Logo bìa (Hero) riêng cho album */}
                  <div className="p-4 rounded-2xl bg-[#16161a] border border-white/10 space-y-3.5">
                    <div className="text-[15px] font-semibold text-white">Logo bìa (Hero)</div>
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="h-12 min-w-[48px] max-w-[170px] px-2.5 rounded-xl bg-zinc-900 border border-white/12 flex items-center justify-center overflow-hidden shrink-0">
                        <img
                          src={editCustomLogo || (liveLink.category === 'wedding' ? tahyWeddingLogoImg : tahyLogoImg)}
                          alt="Logo"
                          className={editCustomLogo ? 'max-h-10 max-w-[150px] w-auto object-contain' : 'w-9 h-9 rounded-lg object-cover'}
                        />
                      </div>
                      <label className="py-2.5 px-4 rounded-xl bg-[#121215] hover:bg-white/10 border border-orange-500/45 text-[14px] font-bold text-orange-200 inline-flex items-center gap-2 cursor-pointer">
                        <ImageIcon className="w-4 h-4 text-[#F05A1A]" />
                        Chọn logo khác
                        <input
                          type="file"
                          accept=".png,.webp,.jpg,.jpeg,.svg,image/png,image/webp,image/jpeg,image/svg+xml"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (!f) return;
                            try {
                              const dataUrl = await readAndResizeLogoFile(f);
                              setEditCustomLogo(dataUrl);
                              onNotify(`🖼 Đã nạp Custom Logo (${Math.round(dataUrl.length / 1024)} KB) — bấm Lưu cài đặt để áp dụng.`);
                            } catch (err) {
                              onNotify(`⚠️ ${err instanceof Error ? err.message : 'Không đọc được logo.'}`);
                            }
                          }}
                        />
                      </label>
                      {editCustomLogo ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditCustomLogo('');
                            setEditCustomLogoTopbar(false);
                          }}
                          className="py-2.5 px-4 rounded-xl bg-[#121215] hover:bg-white/10 border border-white/12 text-[14px] font-semibold text-zinc-200"
                        >
                          ↺ Về mặc định TAHY
                        </button>
                      ) : (
                        <span className="text-[14px] text-zinc-400">Đang dùng Logo mặc định</span>
                      )}
                    </div>
                    {editCustomLogo && (
                      <label className="inline-flex items-center gap-2.5 text-[14px] font-medium text-zinc-200 cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={editCustomLogoTopbar}
                          onChange={(e) => setEditCustomLogoTopbar(e.target.checked)}
                          className="w-4 h-4 accent-[#F05A1A]"
                        />
                        Thay luôn logo trên thanh Topbar (white-label đối tác/agency)
                      </label>
                    )}
                  </div>
                </>
              )}

              {/* ==================== TAB 2: 📸 HÌNH ẢNH ==================== */}
              {settingsTab === 'photo' && (
                <>
                  {/* Mục 2 (v2.5.4): Đổi thư mục nguồn ảnh (giữ nguyên 100% link cũ đã gửi khách) */}
                  <div className="p-4 rounded-2xl bg-[#16161a] border border-white/10 space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="text-[15px] font-semibold text-white">Thư mục nguồn ảnh</div>
                      <span className="text-xs font-medium text-emerald-400">Giữ nguyên 100% link đã gửi khách</span>
                    </div>
                    <div className="px-3.5 py-2.5 rounded-xl bg-[#121215] border border-white/10 text-xs text-zinc-300 break-all">
                      <span className="text-zinc-500 mr-1.5">Nguồn hiện tại:</span>
                      <span className="font-semibold text-white">
                        {liveLink.sourceType === 'drive'
                          ? (liveLink.driveFolderPath || liveLink.driveFolderId || 'Chưa gắn thư mục Drive')
                          : (liveLink.albumDir || 'Chưa gắn thư mục SSD')}
                      </span>
                    </div>

                    {liveLink.sourceType === 'drive' ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={editSourceDriveInput}
                          onChange={(e) => setEditSourceDriveInput(e.target.value)}
                          placeholder="Dán link / ID thư mục Google Drive mới hoặc bấm nút chọn bên phải..."
                          className="flex-1 min-w-[200px] h-10 px-3 rounded-xl bg-[#121215] border border-white/12 focus:border-[#F05A1A] text-xs text-white outline-none"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            openDrivePicker(
                              'editSource',
                              editSourceDriveAccountId || liveLink.driveAccountId || 'primary',
                              editSourceDriveFolderId || liveLink.driveFolderId || ''
                            )
                          }
                          className="h-10 px-4 rounded-xl bg-[#121215] hover:bg-white/10 border border-orange-500/45 text-orange-200 text-xs font-bold inline-flex items-center gap-2 shrink-0"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-[#F05A1A]" /> Đổi thư mục nguồn ảnh
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const picked = await window.frameBackup?.pickDirectory?.('Chọn thư mục nguồn ảnh mới trên máy Mac');
                            if (picked) setEditSourceAlbumDir(picked);
                          }}
                          className="h-10 px-4 rounded-xl bg-[#121215] hover:bg-white/10 border border-orange-500/45 text-orange-200 text-xs font-bold inline-flex items-center gap-2"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-[#F05A1A]" /> Đổi thư mục nguồn ảnh (SSD)
                        </button>
                      </div>
                    )}

                    {/* Preview gọn nguồn mới sắp thay thế (kèm nút hủy đổi) */}
                    {((liveLink.sourceType === 'drive' &&
                      (parseDriveFolderIdInput(editSourceDriveInput) || editSourceDriveFolderId) &&
                      (parseDriveFolderIdInput(editSourceDriveInput) || editSourceDriveFolderId) !== (liveLink.driveFolderId || '')) ||
                      (liveLink.sourceType === 'ssd' &&
                        editSourceAlbumDir.trim() &&
                        editSourceAlbumDir.trim() !== (liveLink.albumDir || ''))) && (
                      <div className="px-3.5 py-2.5 rounded-xl bg-orange-500/10 border border-[#F05A1A]/45 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 text-orange-200 truncate">
                          <b>Nguồn mới sẽ thay thế:</b>{' '}
                          {liveLink.sourceType === 'drive'
                            ? (editSourceDriveFolderPath || parseDriveFolderIdInput(editSourceDriveInput) || editSourceDriveFolderId)
                            : editSourceAlbumDir}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setEditSourceAlbumDir(liveLink.albumDir || '');
                            setEditSourceDriveFolderId(liveLink.driveFolderId || '');
                            setEditSourceDriveFolderPath(liveLink.driveFolderPath || '');
                            setEditSourceDriveInput('');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-200 font-bold shrink-0"
                        >
                          Hủy đổi
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="p-4 rounded-2xl bg-[#16161a] border border-white/10 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[15px] font-semibold text-white">Công tắc Hình ảnh (LIVE)</div>
                      <span className="text-xs font-medium text-zinc-400">Gạt là cập nhật ngay, không đổi link</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <IosToggleSwitch
                        label="Watermark"
                        checked={Boolean(liveLink.watermarkEnabled)}
                        accent="orange"
                        onToggle={() =>
                          void handlePatchLink(
                            liveLink.token,
                            { watermarkEnabled: !liveLink.watermarkEnabled },
                            `💧 ${liveLink.title}: ${!liveLink.watermarkEnabled ? 'BẬT' : 'TẮT'} Watermark`
                          )
                        }
                      />
                      <IosToggleSwitch
                        label="Tải ảnh gốc"
                        checked={Boolean(liveLink.allowDownload)}
                        accent="emerald"
                        onToggle={() =>
                          void handlePatchLink(
                            liveLink.token,
                            { allowDownload: !liveLink.allowDownload },
                            `⬇ ${liveLink.title}: ${!liveLink.allowDownload ? 'BẬT' : 'TẮT'} Tải ảnh gốc`
                          )
                        }
                      />
                      <IosToggleSwitch
                        label="Chọn ảnh"
                        checked={liveLink.allowSelection !== false}
                        accent="orange"
                        onToggle={() =>
                          void handlePatchLink(
                            liveLink.token,
                            { allowSelection: liveLink.allowSelection === false ? true : false },
                            `❤️ ${liveLink.title}: ${liveLink.allowSelection === false ? 'BẬT' : 'TẮT'} Chọn ảnh`
                          )
                        }
                      />
                      <IosToggleSwitch
                        label="Ghi chú"
                        checked={Boolean(liveLink.notesEnabled)}
                        accent="orange"
                        onToggle={() =>
                          void handlePatchLink(
                            liveLink.token,
                            { notesEnabled: !liveLink.notesEnabled },
                            `💬 ${liveLink.title}: ${!liveLink.notesEnabled ? 'BẬT' : 'TẮT'} Ghi chú ảnh`
                          )
                        }
                      />
                      <IosToggleSwitch
                        label="Tìm mặt"
                        checked={liveLink.faceSearchEnabled !== false}
                        accent="orange"
                        onToggle={async () => {
                          const nextOn = liveLink.faceSearchEnabled === false ? true : false;
                          if (!nextOn && faceScanState?.token === liveLink.token) {
                            faceScanCancelRef.current = true;
                          }
                          await handlePatchLink(
                            liveLink.token,
                            { faceSearchEnabled: nextOn },
                            `🤳 ${liveLink.title}: ${nextOn ? 'BẬT' : 'TẮT'} Tìm ảnh bằng khuôn mặt`
                          );
                          if (nextOn && !liveHasFaces) {
                            void handleStartFaceScan({ ...liveLink, faceSearchEnabled: true }, true);
                          }
                        }}
                      />
                    </div>

                    <label className="block space-y-1.5 pt-2">
                      <span className="text-[14px] font-medium text-zinc-300">Giới hạn số ảnh khách chọn (0 = không giới hạn)</span>
                      <input
                        type="number"
                        min={0}
                        max={5000}
                        value={editPickLimit}
                        onChange={(e) => setEditPickLimit(Math.max(0, Number(e.target.value) || 0))}
                        className="w-full h-11 bg-[#121215] border border-white/12 focus:border-[#F05A1A] rounded-xl px-4 text-[15px] font-bold text-orange-300 outline-none"
                      />
                    </label>
                  </div>

                  {/* Ảnh bìa (Hero) + Quét lại khuôn mặt + Lọc ảnh khách chọn */}
                  <div className="p-4 rounded-2xl bg-[#16161a] border border-white/10 space-y-3.5">
                    <div className="text-[15px] font-semibold text-white">Ảnh bìa &amp; Nhận diện khuôn mặt</div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          const target = liveLink;
                          setSettingsLink(null);
                          void openCoverPickerFor({
                            mode: 'edit',
                            token: target.token,
                            source: target.sourceType === 'drive' ? 'drive' : 'local',
                            albumDir: target.albumDir,
                            driveAccountId: target.driveAccountId || 'primary',
                            driveFolderId: target.driveFolderId,
                            albumName: target.title,
                            currentCover: target.coverPhoto || '',
                          });
                        }}
                        className="py-2.5 px-4 rounded-xl bg-[#121215] hover:bg-white/10 border border-orange-500/45 text-orange-200 text-[14px] font-bold inline-flex items-center gap-2"
                      >
                        <ImageIcon className="w-4 h-4 text-[#F05A1A]" /> Đổi ảnh bìa
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(faceScanState)}
                        onClick={() => {
                          const target = liveLink;
                          setSettingsLink(null);
                          void handleStartFaceScan(target);
                        }}
                        className="py-2.5 px-4 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 border border-sky-500/45 text-sky-200 text-[14px] font-bold inline-flex items-center gap-2"
                      >
                        <ScanFace className="w-4 h-4" />
                        {liveHasFaces
                          ? `↻ Quét lại mặt (${liveLink.faceScannedCount} ảnh)`
                          : '🔍 Quét mặt ngay'}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const target = liveLink;
                          setSettingsLink(null);
                          setDetailLink(target);
                          void refreshOverview();
                        }}
                        className="py-2.5 px-4 rounded-xl bg-[#121215] hover:bg-white/10 border border-white/15 text-zinc-100 text-[14px] font-bold inline-flex items-center gap-2"
                      >
                        <Eye className="w-4 h-4 text-orange-400" /> Mã &amp; ghi chú ({liveLink.pickedFiles.length})
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const tok = liveLink.token;
                          setSettingsLink(null);
                          setPicksFilterToken(tok);
                          void refreshOverview();
                        }}
                        className="py-2.5 px-4 rounded-xl bg-[#F05A1A] hover:bg-orange-500 text-white text-[14px] font-extrabold inline-flex items-center gap-2 shadow-md shadow-orange-950/50 transition"
                        title="Lọc ảnh khách đã tích chọn từ thư mục gốc trên máy hoặc trực tiếp trên Google Drive"
                      >
                        <Zap className="w-4 h-4" /> Lọc ảnh khách chọn ({liveLink.pickedFiles.length})
                      </button>
                    </div>

                    <div className="space-y-2">
                      <span className="text-[14px] font-medium text-zinc-300">
                        Chỉnh vị trí ảnh bìa (Hero) &amp; Xem trước trực tiếp
                      </span>
                      <CoverPositionEditor
                        sourceType={liveLink.sourceType}
                        coverPhoto={liveLink.coverPhoto || ''}
                        driveAccountId={liveLink.driveAccountId || 'primary'}
                        driveFolderId={liveLink.driveFolderId}
                        albumTitle={editTitle || liveLink.title}
                        value={editCoverPos}
                        onChange={setEditCoverPos}
                      />
                    </div>
                  </div>
                </>
              )}

              {/* ==================== TAB 3: 🎬 VIDEO ==================== */}
              {settingsTab === 'video' && (
                <VideoDeliverySection
                  embeddedInTab
                  value={editVideoDelivery}
                  onChange={setEditVideoDelivery}
                  defaultDriveAccountId={liveLink.driveAccountId || 'primary'}
                  driveAccounts={driveAccounts}
                  albumToken={liveLink.token}
                  videoNotes={liveLink.videoNotes || []}
                  pickedSourceClips={liveLink.pickedSourceClips || []}
                  onNotesUpdated={() => void refreshOverview()}
                  onNotify={onNotify}
                />
              )}
            </div>

            <div className="px-6 py-4 bg-[#18181c] border-t border-white/10 flex justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setSettingsLink(null)}
                className="py-2.5 px-5 rounded-xl bg-[#121215] hover:bg-white/10 border border-white/12 text-[14.5px] font-bold text-zinc-200"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={savingSettings}
                onClick={() => void saveSettingsModal()}
                className="py-2.5 px-6 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-50 text-white text-[14.5px] font-extrabold shadow-lg shadow-orange-950/50 inline-flex items-center gap-2"
              >
                {savingSettings && <Loader2 className="w-4 h-4 animate-spin" />}
                {savingSettings ? 'Đang đồng bộ ảnh mới...' : 'Lưu cài đặt'}
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Mục 5 (v2.5.2) + Mục 2 (v2.5.4) + Mục 3 (v2.5.9): Modal chọn thư mục Google Drive rộng rãi 88vw x 84vh dùng chung */}
      {drivePickerOpen && (
        <div className="fixed inset-0 z-[170] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-[88vw] max-w-[1280px] h-[84vh] min-h-[620px] max-h-[90vh] flex flex-col rounded-2xl bg-[#121215] border border-orange-500/40 shadow-2xl overflow-hidden">
            {/* Thanh 3 mục nguồn: Drive của tôi | Được chia sẻ | Đánh dấu sao */}
            <div className="px-6 pt-3.5 pb-2.5 bg-[#16161a] border-b border-white/10 flex items-center gap-2 flex-wrap shrink-0">
              {(
                [
                  { id: 'root', label: '📁 Drive của tôi', rootName: 'Drive của tôi' },
                  { id: 'sharedWithMe', label: '👥 Được chia sẻ', rootName: 'Được chia sẻ' },
                  { id: 'starred', label: '⭐ Đánh dấu sao', rootName: 'Đánh dấu sao' },
                ] as const
              ).map((src) => {
                const active = (driveStack[0]?.id || 'root') === src.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => {
                      setDriveStack([{ id: src.id, name: src.rootName }]);
                      void loadDrivePickerLevel(drivePickerAccountId, src.id);
                    }}
                    className={`h-8 px-3.5 rounded-lg text-xs font-bold border transition ${
                      active
                        ? 'bg-[#F05A1A] border-orange-400 text-white shadow'
                        : 'bg-[#121215] border-white/10 text-zinc-300 hover:text-white'
                    }`}
                  >
                    {src.label}
                  </button>
                );
              })}
            </div>
            <div className="px-6 py-3.5 bg-[#18181c] border-b border-white/10 flex items-center justify-between gap-3 flex-wrap shrink-0">
              <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                {signedInAccounts.length > 1 && (
                  <select
                    value={drivePickerAccountId}
                    onChange={(e) => {
                      const nextAcc = e.target.value;
                      setDrivePickerAccountId(nextAcc);
                      setDriveStack([{ id: 'root', name: 'My Drive' }]);
                      void loadDrivePickerLevel(nextAcc, 'root');
                    }}
                    className="h-9 px-2.5 rounded-xl bg-[#121215] border border-white/10 text-xs font-bold text-orange-300 outline-none mr-1"
                  >
                    {signedInAccounts.map((acc) => {
                      const id = acc.accountId || 'primary';
                      return (
                        <option key={id} value={id} className="bg-[#121215]">
                          {acc.label || acc.email || id}
                        </option>
                      );
                    })}
                  </select>
                )}
                <button
                  type="button"
                  disabled={driveStack.length <= 1}
                  onClick={() => {
                    const next = driveStack.slice(0, -1);
                    setDriveStack(next);
                    void loadDrivePickerLevel(drivePickerAccountId, next[next.length - 1].id);
                  }}
                  className="h-9 px-3 rounded-xl bg-[#121215] hover:bg-white/10 disabled:opacity-35 text-xs font-bold inline-flex items-center gap-1 mr-1 border border-white/10"
                >
                  <ChevronLeft className="w-4 h-4" /> Lùi
                </button>
                {driveStack.map((node, idx) => (
                  <div key={`${node.id}-${idx}`} className="inline-flex items-center gap-1">
                    {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />}
                    <button
                      type="button"
                      onClick={() => {
                        const next = driveStack.slice(0, idx + 1);
                        setDriveStack(next);
                        void loadDrivePickerLevel(drivePickerAccountId, node.id);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-sm hover:bg-white/10 transition ${
                        idx === driveStack.length - 1 ? 'text-orange-300 font-bold' : 'text-zinc-300 font-medium'
                      }`}
                    >
                      {node.name}
                    </button>
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex items-center p-0.5 rounded-xl bg-[#121215] border border-white/10">
                  <button
                    type="button"
                    onClick={() => setAndSaveDriveViewMode('grid')}
                    className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition ${
                      driveViewMode === 'grid' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" /> Lưới
                  </button>
                  <button
                    type="button"
                    onClick={() => setAndSaveDriveViewMode('list')}
                    className={`h-8 px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition ${
                      driveViewMode === 'list' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" /> Danh sách
                  </button>
                </div>
                {driveStack[driveStack.length - 1]?.id !== 'sharedWithMe' &&
                  driveStack[driveStack.length - 1]?.id !== 'starred' && (
                    <button
                      type="button"
                      onClick={() => commitDriveFolder(driveStack[driveStack.length - 1].id, driveStack)}
                      className="h-9 px-4 rounded-xl bg-[#F05A1A] hover:bg-orange-500 text-white text-xs font-extrabold"
                    >
                      ✓ Chọn thư mục này
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setDrivePickerOpen(false)}
                  className="h-9 w-9 rounded-xl bg-[#121215] hover:bg-white/10 text-zinc-400 flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-y-auto flex-1 min-h-0">
              {drivePickerBusy ? (
                <div className="py-16 text-center text-sm text-zinc-400 inline-flex items-center justify-center gap-2 w-full">
                  <Loader2 className="w-5 h-5 animate-spin text-orange-400" /> Đang tải thư mục Google Drive...
                </div>
              ) : driveFolders.length === 0 ? (
                <div className="py-12 text-center text-sm text-zinc-500">Không có thư mục con. Bấm &ldquo;✓ Chọn thư mục này&rdquo; ở trên.</div>
              ) : driveViewMode === 'grid' ? (
                <div className="grid grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5">
                  {driveFolders.map((f) => {
                    const isSel = Boolean(driveHighlightId && f.id === driveHighlightId);
                    const isVid = isPickerVideo(f);
                    const isImg = isPickerImage(f);
                    const isOther = !f.isFolder && !isImg && !isVid;
                    const thumbUrl =
                      !f.isFolder && !isOther && !driveBrokenThumbs[f.id] && (f.thumbnailLink || isImg || isVid)
                        ? buildPickerDriveThumbUrl(drivePickerAccountId, f.id, f.thumbnailLink, 400)
                        : '';
                    return (
                      <div
                        key={f.id}
                        style={{ contentVisibility: 'auto' }}
                        onClick={() => {
                          if (f.isFolder) {
                            const next = [...driveStack, { id: f.id, name: f.name }];
                            setDriveStack(next);
                            void loadDrivePickerLevel(drivePickerAccountId, f.id);
                          } else if (!isOther) {
                            setDriveQuickLook(f);
                          }
                        }}
                        className={`group rounded-xl p-2.5 border flex flex-col items-center justify-between gap-2 cursor-pointer transition ${
                          isSel
                            ? 'bg-orange-500/15 border-[#F05A1A] ring-1 ring-orange-500/40'
                            : 'bg-[#18181c] hover:bg-white/10 border-white/10 hover:border-orange-500/45'
                        }`}
                      >
                        <div className="relative w-full aspect-[4/3] rounded-lg bg-[#121215] overflow-hidden flex items-center justify-center">
                          {f.isFolder ? (
                            <FolderOpen className="w-11 h-11 text-[#F05A1A] group-hover:scale-105 transition" />
                          ) : thumbUrl ? (
                            <img
                              src={thumbUrl}
                              alt={f.name}
                              loading="lazy"
                              decoding="async"
                              onError={() => setDriveBrokenThumbs((prev) => ({ ...prev, [f.id]: true }))}
                              className="w-full h-full object-cover group-hover:scale-[1.03] transition"
                            />
                          ) : isVid ? (
                            <Film className="w-9 h-9 text-sky-400" />
                          ) : isImg ? (
                            <ImageIcon className="w-9 h-9 text-zinc-400" />
                          ) : (
                            <span className="px-2.5 py-1 rounded-md bg-zinc-800 border border-white/10 text-xs font-mono font-extrabold text-zinc-300">
                              {pickerExtBadge(f.name)}
                            </span>
                          )}
                          {isVid && (
                            <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-bold text-white inline-flex items-center gap-1 border border-white/15">
                              <Play className="w-2.5 h-2.5 fill-white" /> VIDEO
                            </span>
                          )}
                        </div>
                        <div className="w-full text-center">
                          <div className="text-xs font-bold text-zinc-100 truncate" title={f.name}>
                            {f.name}
                          </div>
                          {!f.isFolder && (
                            <div className="text-[10px] text-zinc-400 mt-0.5">{formatBytes(f.sizeBytes)}</div>
                          )}
                        </div>
                        {f.isFolder ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              commitDriveFolder(f.id, [...driveStack, { id: f.id, name: f.name }]);
                            }}
                            className={`w-full py-1.5 rounded-lg text-xs font-bold transition ${
                              isSel
                                ? 'bg-[#F05A1A] text-white'
                                : 'bg-orange-500/20 hover:bg-[#F05A1A] border border-orange-500/40 text-orange-100 hover:text-white'
                            }`}
                          >
                            {isSel ? '✓ Đang chọn' : 'Chọn'}
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {driveFolders.map((f) => {
                    const isSel = Boolean(driveHighlightId && f.id === driveHighlightId);
                    const isVid = isPickerVideo(f);
                    const isImg = isPickerImage(f);
                    const isOther = !f.isFolder && !isImg && !isVid;
                    const thumbUrl =
                      !f.isFolder && !isOther && !driveBrokenThumbs[f.id] && (f.thumbnailLink || isImg || isVid)
                        ? buildPickerDriveThumbUrl(drivePickerAccountId, f.id, f.thumbnailLink, 240)
                        : '';
                    return (
                      <div
                        key={f.id}
                        style={{ contentVisibility: 'auto' }}
                        className={`w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2 border transition ${
                          isSel
                            ? 'bg-orange-500/15 border-[#F05A1A] ring-1 ring-orange-500/40'
                            : 'bg-[#18181c] hover:bg-white/10 border-transparent'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (f.isFolder) {
                              const next = [...driveStack, { id: f.id, name: f.name }];
                              setDriveStack(next);
                              void loadDrivePickerLevel(drivePickerAccountId, f.id);
                            } else if (!isOther) {
                              setDriveQuickLook(f);
                            }
                          }}
                          className="flex-1 min-w-0 text-left text-sm font-semibold text-zinc-100 flex items-center gap-2.5"
                        >
                          {f.isFolder ? (
                            <FolderOpen className="w-5 h-5 text-[#F05A1A] shrink-0" />
                          ) : thumbUrl ? (
                            <div className="relative w-9 h-9 rounded-lg overflow-hidden bg-black shrink-0 border border-white/10">
                              <img
                                src={thumbUrl}
                                alt={f.name}
                                loading="lazy"
                                decoding="async"
                                onError={() => setDriveBrokenThumbs((prev) => ({ ...prev, [f.id]: true }))}
                                className="w-full h-full object-cover"
                              />
                              {isVid && (
                                <span className="absolute inset-0 flex items-center justify-center bg-black/35">
                                  <Play className="w-3.5 h-3.5 text-white fill-white" />
                                </span>
                              )}
                            </div>
                          ) : isVid ? (
                            <Film className="w-5 h-5 text-sky-400 shrink-0" />
                          ) : isImg ? (
                            <ImageIcon className="w-5 h-5 text-zinc-400 shrink-0" />
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-zinc-800 border border-white/10 text-[10px] font-mono font-extrabold text-zinc-300 shrink-0">
                              {pickerExtBadge(f.name)}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate">{f.name}</div>
                            {!f.isFolder && (
                              <div className="text-[11px] font-normal text-zinc-400">{formatBytes(f.sizeBytes)}</div>
                            )}
                          </div>
                          {isSel && (
                            <span className="px-2 py-0.5 rounded-full bg-[#F05A1A] text-white text-[10px] font-bold shrink-0">
                              Đang chọn
                            </span>
                          )}
                        </button>
                        {f.isFolder ? (
                          <button
                            type="button"
                            onClick={() => commitDriveFolder(f.id, [...driveStack, { id: f.id, name: f.name }])}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold shrink-0 ${
                              isSel
                                ? 'bg-[#F05A1A] text-white'
                                : 'bg-orange-500/20 hover:bg-[#F05A1A] border border-orange-500/40 text-orange-100 hover:text-white'
                            }`}
                          >
                            Chọn
                          </button>
                        ) : !isOther ? (
                          <button
                            type="button"
                            onClick={() => setDriveQuickLook(f)}
                            className="px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/[0.05] hover:bg-[#F05A1A] text-xs font-semibold text-zinc-200 hover:text-white shrink-0 inline-flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5" /> Xem
                          </button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {driveQuickLook && (
            <div
              className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-sm flex items-center justify-center p-6"
              onClick={() => setDriveQuickLook(null)}
            >
              <div
                className="max-w-4xl w-full max-h-[88vh] rounded-2xl bg-[#121215] border border-white/15 shadow-2xl overflow-hidden flex flex-col"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-4 py-3 bg-[#18181c] border-b border-white/10 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white truncate">{driveQuickLook.name}</div>
                    <div className="text-xs text-zinc-400">{formatBytes(driveQuickLook.sizeBytes)}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDriveQuickLook(null)}
                    className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex-1 min-h-[360px] bg-black flex items-center justify-center p-3 overflow-hidden">
                  {isPickerVideo(driveQuickLook) ? (
                    <iframe
                      src={`https://drive.google.com/file/d/${encodeURIComponent(driveQuickLook.id)}/preview`}
                      title={driveQuickLook.name}
                      allow="autoplay; fullscreen"
                      className="w-full h-[68vh] rounded-lg border-0 bg-black"
                    />
                  ) : (
                    <img
                      src={buildPickerDriveThumbUrl(drivePickerAccountId, driveQuickLook.id, driveQuickLook.thumbnailLink, 1600)}
                      alt={driveQuickLook.name}
                      className="max-w-full max-h-[72vh] object-contain rounded-lg"
                    />
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal QR Link Album dùng chung QrPreviewModal (ECC H, logo giữa, tên đầy đủ + ngày, lưu mở Finder) */}
      <QrPreviewModal
        open={Boolean(qrModal)}
        onClose={() => setQrModal(null)}
        url={qrModal?.url || ''}
        title={qrModal?.title || ''}
        slug={qrModal?.slug}
        pin={qrModal?.pin}
        initialLogo={qrModal?.customLogo}
        onNotify={onNotify}
      />

      {/* Modal xem danh sách mã ảnh & ghi chú khách gửi */}
      {detailLink && (
        <div className="fixed inset-0 z-[140] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-[92vw] max-w-[680px] max-h-[85vh] rounded-2xl bg-[#121215] border border-white/12 flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-[#18181c] border-b border-white/10 flex items-center justify-between gap-2">
              <div className="text-sm font-extrabold text-white">
                ❤️ Danh sách khách chọn — {detailLink.title} ({detailLink.pickedFiles.length} ảnh)
              </div>
              <button
                type="button"
                onClick={() => setDetailLink(null)}
                className="h-8 w-8 rounded-lg bg-[#121215] hover:bg-white/10 text-zinc-400 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-sm">
              {detailLink.submittedAt && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/35 text-emerald-200 text-xs">
                  ✓ Khách <strong>{detailLink.clientName || 'Khách hàng'}</strong> đã chốt lúc{' '}
                  {new Date(detailLink.submittedAt).toLocaleString('vi-VN')}
                </div>
              )}

              {detailLink.pickedFiles.length === 0 ? (
                <div className="py-8 text-center text-zinc-500">Khách chưa chọn ảnh nào.</div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-bold text-zinc-400">
                      Khách đã chọn: <strong className="text-white">{detailLink.pickedFiles.length} ảnh</strong>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const tok = detailLink.token;
                          setDetailLink(null);
                          setPicksFilterToken(tok);
                          void refreshOverview();
                        }}
                        className="h-8 px-3 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white text-xs font-extrabold inline-flex items-center gap-1 shadow"
                      >
                        <Zap className="w-3.5 h-3.5" /> Lọc ảnh khách chọn
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const txt = detailLink.pickedFiles.map((f) => f.name).join(', ');
                          void navigator.clipboard.writeText(txt);
                          onNotify('📋 Đã copy toàn bộ danh sách mã ảnh!');
                        }}
                        className="h-8 px-3 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/12 text-zinc-100 text-xs font-bold inline-flex items-center gap-1"
                      >
                        <Copy className="w-3.5 h-3.5" /> Copy tất cả mã
                      </button>
                    </div>
                  </div>
                  <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                    {detailLink.pickedFiles.map((f, i) => {
                      const note = detailLink.notes?.[f.id];
                      return (
                        <div key={f.id} className="px-3 py-2 rounded-lg bg-[#18181c] border border-white/[0.06] flex flex-col gap-1">
                          <div className="text-xs font-mono font-bold text-zinc-100">
                            {i + 1}. {f.name}
                          </div>
                          {note && <div className="text-xs text-orange-300">💬 {note}</div>}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <FooterProfilesModal
        open={footerModalOpen}
        onClose={() => setFooterModalOpen(false)}
        onNotify={onNotify}
      />

      <Cloud247Modal
        open={cloudModalOpen}
        onClose={() => setCloudModalOpen(false)}
        onUpdated={() => void refreshOverview()}
        onNotify={onNotify}
      />

      <ClientPicksFilterModal
        album={picksFilterToken ? overview?.links.find((l) => l.token === picksFilterToken) ?? null : null}
        defaultRootDir={defaultRootDir}
        driveAccounts={driveAccounts}
        onClose={() => setPicksFilterToken(null)}
        onNotify={onNotify}
      />
    </div>
  );
}
