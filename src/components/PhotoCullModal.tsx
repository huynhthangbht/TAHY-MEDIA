import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FastForward,
  Flag,
  FolderOpen,
  Grid2x2,
  GripVertical,
  HardDrive,
  Image as ImageIcon,
  Info,
  Link2,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  PanelLeft,
  Pause,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Sun,
  Trash2,
  Users,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  analyzePhotoWithAi,
  computeAlbumBlinkBaseline,
  computePeopleClusters,
} from '../lib/cullAiEngine';
import {
  computeInstantAiRefilter,
  DEFAULT_INSTANT_AI_SETTINGS,
  isDefaultInstantAiSettings,
} from '../lib/instantAiRefilter';
import { buildFaceCropsFromVisionEntry, loadImageElement, drawOrientedCanvas, type FaceCropInfo } from '../lib/cullFaceCheck';
import { openContextMenu } from '../lib/globalMenu';
import { parentDirOfPath, resolvePhotographerForPhoto } from '../lib/photographerResolver';
import {
  type AiPersonCategory,
  type AiSharpnessSensitivity,
  type CullAiEntry,
  type CullFlag,
  type CullItem,
  type CullLabelColor,
  type CullSessionData,
  type DriveAccountId,
  type DriveAuthStatus,
  type InstantAiFilterSettings,
  type PhotoExifInfo,
  type PhotographersStoreData,
  type TasteProfileData,
} from '../types/framebackup';
import { AutoRejectModal, type AutoRejectOptions } from './cull/AutoRejectModal';
import { CullInspectorPanel, type PhotographerStatRow } from './cull/CullInspectorPanel';
import { TimecodeSyncModal, type TimecodeScope } from './cull/TimecodeSyncModal';
import { VerticalGroupStrip } from './cull/VerticalGroupStrip';
import { VirtualizedFilmstrip } from './cull/VirtualizedFilmstrip';
import { RetinaLoupeCanvas, warmGpuTexture, type LoupeImageSource, type RetinaLoupeHandle } from './cull/RetinaLoupeCanvas';
import { FaceMatrixCompareView } from './cull/FaceMatrixCompareView';
import { AiDeckSuggestorModal } from './cull/AiDeckSuggestorModal';
import { ColorSyncView } from './cull/ColorSyncView';
import { MiniHistogram } from './cull/MiniHistogram';
import { buildAiRejectReasons } from '../lib/aiRejectReason';
import { DriveFolderBrowser } from './DriveFolderBrowser';

type ViewMode = 'grid' | 'loupe' | 'compare' | 'color-sync';
type StatusFilterMode =
  | 'all'
  | 'selected'
  | 'primary_pending'
  | 'needs_review'
  | 'group_rest'
  | 'ai_defect'
  | 'reject';
type AiIssueFilterMode =
  | 'none'
  | 'bestBurst'
  | 'blurry'
  | 'motionBlur'
  | 'outOfFocus'
  | 'closedEyes'
  | 'exposure'
  | 'overexposed'
  | 'underexposed';
type CullSourceMode = 'local' | 'drive';

const PREFERRED_ZOOM_KEY = 'tahy_cull_preferred_zoom';
const AUTO_ADVANCE_KEY = 'tahy_cull_auto_advance';
const PICK_STAR_KEY = 'tahy_cull_pick_star';
const ACCORDIONS_KEY = 'tahy_cull_accordions';
const GRID_SIZE_KEY = 'tahy_cull_grid_size';
const FILMSTRIP_H_KEY = 'tahy_cull_filmstrip_h';
const DEFAULT_CLICK_ZOOM = 3;
const MIN_ZOOM_SCALE = 1;
const MAX_ZOOM_SCALE = 8;
const ZOOM_PRESETS: Array<{ label: string; scale: number }> = [
  { label: 'Fit', scale: 1 },
  { label: '100%', scale: 1.5 },
  { label: '200%', scale: 2 },
  { label: '300%', scale: 3 },
  { label: '400%', scale: 4 },
  { label: '800%', scale: 8 },
];
const DRAG_THRESHOLD_PX = 5;

function loadPreferredZoom(): number {
  try {
    const raw = Number(localStorage.getItem(PREFERRED_ZOOM_KEY));
    if (Number.isFinite(raw) && raw >= 1.2 && raw <= MAX_ZOOM_SCALE) return raw;
  } catch {
    // ignore
  }
  return DEFAULT_CLICK_ZOOM;
}

function savePreferredZoom(scale: number) {
  if (!Number.isFinite(scale) || scale < 1.2) return;
  try {
    localStorage.setItem(PREFERRED_ZOOM_KEY, String(Math.min(MAX_ZOOM_SCALE, Math.round(scale * 100) / 100)));
  } catch {
    // ignore
  }
}

function formatZoomBadge(scale: number): string {
  if (scale <= 1.01) return 'Fit';
  if (Math.abs(scale - 1.5) < 0.05) return '100%';
  return `${Math.round(scale * 100)}%`;
}

const EMPTY_PHOTOGRAPHERS_STORE: PhotographersStoreData = {
  photographers: [],
  folderOverrides: {},
  serialOverrides: {},
  fileOverrides: {},
};

interface InitialDriveTarget {
  accountId: DriveAccountId;
  folderId: string;
  folderName?: string;
  seq: number;
}

interface PhotoCullModalProps {
  open: boolean;
  /** v2.5.15: Keep-Alive — true khi tab LỌC ẢNH đang hiển thị, false khi ẩn sau tab khác (khóa toàn bộ global keydown). */
  isActive?: boolean;
  /** v1.8.3: true khi hiển thị trực tiếp bên trong tab chính LỌC ẢNH (full viewport, không phải popup đè). */
  inline?: boolean;
  initialDir?: string;
  initialDriveTarget?: InitialDriveTarget;
  driveAccounts?: DriveAuthStatus[];
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const LABEL_COLORS: { key: string; label: CullLabelColor; bg: string; vi: string }[] = [
  { key: '6', label: 'Red', bg: 'bg-red-500', vi: 'Đỏ' },
  { key: '7', label: 'Yellow', bg: 'bg-amber-400', vi: 'Vàng' },
  { key: '8', label: 'Green', bg: 'bg-emerald-500', vi: 'Xanh lá' },
  { key: '9', label: 'Blue', bg: 'bg-sky-500', vi: 'Xanh dương' },
  { key: '', label: 'Purple', bg: 'bg-purple-500', vi: 'Tím' },
];

const MAX_RAM_PREVIEWS = 50; // v2.5.29: Cửa sổ RAM Cache 50 ImageBitmap nét căng cuốn chiếu (i-10 .. i+35) + bitmap.close()
const MAX_FULLRES_RAM = 8; // v2.5.29: LRU 8 ImageBitmap Full-Size RAW (i, i+1, i-1)

function isLoupeBitmap(src: LoupeImageSource | null | undefined): src is ImageBitmap {
  return Boolean(src && typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap);
}

function isLoupeSourceReady(src: LoupeImageSource | null | undefined): boolean {
  if (!src) return false;
  if (isLoupeBitmap(src)) return src.width > 0 && src.height > 0;
  return src.complete && src.naturalWidth > 0 && src.naturalHeight > 0;
}

function closeLoupeSource(src: LoupeImageSource | null | undefined): void {
  if (isLoupeBitmap(src)) {
    try {
      src.close();
    } catch {
      // ignore
    }
  }
}

async function fetchDecodedAndWarmGpu(url: string, signal: AbortSignal): Promise<LoupeImageSource | null> {
  if (signal.aborted) return null;
  if (typeof createImageBitmap === 'function' && url.startsWith('tahy-cull://')) {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (signal.aborted) return null;
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    if (signal.aborted) {
      closeLoupeSource(bmp);
      return null;
    }
    warmGpuTexture(bmp);
    return bmp;
  }
  const im = new Image();
  im.decoding = 'async';
  im.src = url;
  try {
    await im.decode();
  } catch {
    // ignore
  }
  if (signal.aborted) {
    im.src = '';
    return null;
  }
  if (im.naturalWidth > 0 && im.naturalHeight > 0) {
    warmGpuTexture(im);
    return im;
  }
  return null;
}
const MAX_THUMB_PREVIEWS = 4000;

/** v2.1.5: Tạo URL Zero-Copy custom protocol tahy-cull:// (KHÔNG Base64 IPC, 3 tầng: thumb=300px, fit=1600px, zoom=full). */
function buildCullProtocolUrl(item: CullItem, quality: 'thumb' | 'fit' | 'zoom', force = false): string {
  const params = new URLSearchParams({ p: item.path, q: quality });
  if (item.sidecarJpgPath) params.set('s', item.sidecarJpgPath);
  if (force) params.set('force', '1');
  return `tahy-cull://preview?${params.toString()}`;
}

/** Đánh dấu 1 ảnh được xem là "Đã chọn" (Pick hoặc có >= 1 sao và không bị Loại). */
function isItemSelected(it: CullItem): boolean {
  return it.flag === 'pick' || (it.flag !== 'reject' && it.rating >= 1);
}

/** Chuyển EXIF Orientation (1..8) thành chuỗi rotate/scaleX. */
function orientationTransform(orientation?: number): string {
  switch (orientation) {
    case 3:
      return 'rotate(180deg)';
    case 6:
      return 'rotate(90deg)';
    case 8:
      return 'rotate(-90deg)';
    case 2:
      return 'scaleX(-1)';
    case 4:
      return 'rotate(180deg) scaleX(-1)';
    default:
      return '';
  }
}

function orientationBaseStyle(orientation?: number): React.CSSProperties {
  switch (orientation) {
    case 3:
      return { imageOrientation: 'none' };
    case 6:
    case 8:
      return { imageOrientation: 'none', maxWidth: '80vh', maxHeight: '80vw' };
    case 2:
    case 4:
      return { imageOrientation: 'none' };
    default:
      return {};
  }
}

function orientationThumbStyle(orientation?: number): React.CSSProperties {
  if (orientation === 6) return { imageOrientation: 'none', transform: 'rotate(90deg) scale(1.35)' };
  if (orientation === 8) return { imageOrientation: 'none', transform: 'rotate(-90deg) scale(1.35)' };
  if (orientation === 3) return { imageOrientation: 'none', transform: 'rotate(180deg)' };
  return {};
}

function clampPan(x: number, y: number, containerW: number, containerH: number, scale: number): { x: number; y: number } {
  if (scale <= 1.01) return { x: 0, y: 0 };
  const maxX = Math.max(140, ((scale - 1) * containerW) / 2 + containerW * 0.15);
  const maxY = Math.max(140, ((scale - 1) * containerH) / 2 + containerH * 0.15);
  return {
    x: Math.max(-maxX, Math.min(maxX, x)),
    y: Math.max(-maxY, Math.min(maxY, y)),
  };
}

export function PhotoCullModal({
  open,
  isActive = true,
  inline = false,
  initialDir = '',
  initialDriveTarget,
  driveAccounts = [],
  onClose,
  onNotify,
}: PhotoCullModalProps) {
  const [sourceMode, setSourceMode] = useState<CullSourceMode>('local');
  const [dirPath, setDirPath] = useState(initialDir);

  // Nguồn Google Drive trực tiếp
  const signedInAccounts = useMemo(() => driveAccounts.filter((a) => a.signedIn), [driveAccounts]);
  const [driveAccountId, setDriveAccountId] = useState<DriveAccountId>(
    () => signedInAccounts[0]?.accountId || 'primary'
  );
  const [driveFolderId, setDriveFolderId] = useState('');
  const [driveFolderName, setDriveFolderName] = useState('');
  const [drivePickerOpen, setDrivePickerOpen] = useState(false);
  const [driveThumbLinks, setDriveThumbLinks] = useState<Record<string, string | undefined>>({});
  const [driveExportSubName, setDriveExportSubName] = useState('CHON');
  const [driveExportBusy, setDriveExportBusy] = useState(false);
  const [driveExportResultLink, setDriveExportResultLink] = useState('');
  const [driveDownloadResultDir, setDriveDownloadResultDir] = useState('');

  const [items, setItems] = useState<CullItem[]>([]);
  const [scanning, setScanning] = useState(false);

  // Chế độ xem & bố cục 3 cột
  const [viewMode, setViewMode] = useState<ViewMode>('loupe');
  const [compareSubMode, setCompareSubMode] = useState<'full' | 'faces'>('full');
  const [deckSuggestOpen, setDeckSuggestOpen] = useState(false);
  const [deckUndoSnapshot, setDeckUndoSnapshot] = useState<Array<{ path: string; flag: CullFlag; rating: number }> | null>(null);
  const [straightenByPath, setStraightenByPath] = useState<Record<string, number>>({});
  const [horizonByPath, setHorizonByPath] = useState<Record<string, number | null>>({});
  const [straightenBusy, setStraightenBusy] = useState(false);
  const [leftOpen, setLeftOpen] = useState(true);
  // v2.5.24: Gom toàn bộ EXIF vào nút ⓘ Thông tin (I) (bỏ hẳn nút EXIF | CTV và panel CTV)
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tahy_cull_show_exif') === '1';
    } catch {
      return false;
    }
  });
  const toggleInspectorOpen = useCallback(() => {
    setInspectorOpen((v) => {
      const next = !v;
      try {
        localStorage.setItem('tahy_cull_show_exif', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const [pickPopoverOpen, setPickPopoverOpen] = useState(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const fullscreenRef = useRef(false);
  fullscreenRef.current = fullscreen;
  const [fullscreenFeedback, setFullscreenFeedback] = useState<{ text: string; tone: 'pick' | 'reject' | 'star' | 'color' } | null>(null);
  const fullscreenFeedbackTimerRef = useRef<number>(0);

  // Bộ lọc kết hợp + 4 nhóm Accordion lưu localStorage
  const [statusFilter, setStatusFilter] = useState<StatusFilterMode>('all');
  const [starFilter, setStarFilter] = useState<number | null>(null);
  const [colorFilter, setColorFilter] = useState<CullLabelColor | 'all'>('all');
  const [accordions, setAccordions] = useState<{
    starColor: boolean;
    person: boolean;
    aiIssue: boolean;
    aiTune: boolean;
    people: boolean;
    ctv: boolean;
  }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(ACCORDIONS_KEY) || '{}');
      return {
        starColor: Boolean(saved.starColor ?? false),
        person: Boolean(saved.person ?? false),
        aiIssue: Boolean(saved.aiIssue ?? false),
        aiTune: false,
        people: Boolean(saved.people ?? false),
        ctv: Boolean(saved.ctv ?? false),
      };
    } catch {
      return { starColor: false, person: false, aiIssue: false, aiTune: false, people: false, ctv: false };
    }
  });
  const toggleAccordion = (key: 'starColor' | 'person' | 'aiIssue' | 'aiTune' | 'people' | 'ctv') => {
    setAccordions((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(ACCORDIONS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };
  const [personFilter, setPersonFilter] = useState<AiPersonCategory | 'all'>('all');
  const [aiIssueFilter, setAiIssueFilter] = useState<AiIssueFilterMode>('none');
  const [smartStackTopK] = useState<1 | 2>(() => {
    try {
      return localStorage.getItem('tahy_cull_stack_topk') === '1' ? 1 : 2;
    } catch {
      return 2;
    }
  });
  const [activeStackId, setActiveStackId] = useState<string | null>(null);
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>([]);
  const [personNames, setPersonNames] = useState<Record<string, string>>({});
  const [personAvatars, setPersonAvatars] = useState<Record<string, string>>({});
  const [peopleShowAll, setPeopleShowAll] = useState(false);
  const [groupStripCollapsed, setGroupStripCollapsed] = useState(false);
  const [tasteProfile, setTasteProfile] = useState<TasteProfileData | null>(null);
  const [tasteSaving, setTasteSaving] = useState(false);
  const [timecodeModalOpen, setTimecodeModalOpen] = useState(false);
  const [timecodeBusy, setTimecodeBusy] = useState(false);
  const [ctvFilter, setCtvFilter] = useState<string>('all');
  const [exportScope, setExportScope] = useState<'pick' | 'filtered'>('pick');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [showAiOverlay, setShowAiOverlay] = useState(false);
  // v2.4.0: Toàn bộ thành phần mới mặc định TẮT / ĐÓNG (lưu localStorage) để giữ giao diện sạch đẹp tuyệt đối
  const [showHistogram, setShowHistogram] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tahy_show_histogram') === '1';
    } catch {
      return false;
    }
  });
  const toggleShowHistogram = useCallback(() => {
    setShowHistogram((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('tahy_show_histogram', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const [showAiReason, setShowAiReason] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tahy_show_ai_reason') === '1';
    } catch {
      return false;
    }
  });
  const toggleShowAiReason = useCallback(() => {
    setShowAiReason((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('tahy_show_ai_reason', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const [showFocusPoint, setShowFocusPoint] = useState<boolean>(() => {
    try {
      return localStorage.getItem('tahy_show_focus_point') === '1';
    } catch {
      return false;
    }
  });
  const toggleShowFocusPoint = useCallback(() => {
    setShowFocusPoint((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('tahy_show_focus_point', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const [autoAdvance, setAutoAdvance] = useState<boolean>(() => {
    try {
      return localStorage.getItem(AUTO_ADVANCE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [pickStar, setPickStar] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(PICK_STAR_KEY));
      return Number.isFinite(v) && v >= 0 && v <= 5 ? v : 5;
    } catch {
      return 5;
    }
  });
  // Chỉnh cỡ Lưới (120..340px) & Filmstrip (64..160px) lưu localStorage
  const [gridTileSize, setGridTileSize] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(GRID_SIZE_KEY));
      return Number.isFinite(v) && v >= 120 && v <= 340 ? v : 195;
    } catch {
      return 195;
    }
  });
  const [filmstripHeight, setFilmstripHeight] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(FILMSTRIP_H_KEY));
      return Number.isFinite(v) && v >= 64 && v <= 160 ? v : 96;
    } catch {
      return 96;
    }
  });
  const [preExtractProgress, setPreExtractProgress] = useState({ done: 0, total: 0 });
  const [eagerThumbProgress, setEagerThumbProgress] = useState({ done: 0, total: 0 });
  const [activeIndex, setActiveIndex] = useState(0);
  const [compareOffset, setCompareOffset] = useState(1);

  // v2.5.19: Dropdown gọn cho Sao & Màu, Đối tượng, và thanh Zoom thu gọn
  const [starColorMenuOpen, setStarColorMenuOpen] = useState(false);
  const [personMenuOpen, setPersonMenuOpen] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);

  // v1.8.5 + v2.5.25: Zoom sâu Fit -> 800% Zero-Jank (useRef + rAF imperative, 0 React re-render khi wheel/pan)
  const [zoomScale, setZoomScale] = useState(1);
  const [preferredZoom, setPreferredZoom] = useState<number>(loadPreferredZoom);
  const zoomed = zoomScale > 1.01;
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [zoomAnimated, setZoomAnimated] = useState(false);
  const [zoomHdLoading, setZoomHdLoading] = useState(false);
  // v2.5.27: Chỉ bật Lớp 2 Full-Size Hi-Res khi Zoom > 110% VÀ tay đã dừng cuộn 120ms -> Zoom 120fps tuyệt đối không khựng!
  const [zoomSettledHiRes, setZoomSettledHiRes] = useState(false);
  const zoomAnimTimerRef = useRef<number>(0);
  const loupeCanvasRef = useRef<RetinaLoupeHandle | null>(null);
  const zoomBadgeRef = useRef<HTMLSpanElement | null>(null);
  const liveZoomRef = useRef<number>(1);
  const livePanRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const zoomSyncTimerRef = useRef<number>(0);
  const [syncComparePan, setSyncComparePan] = useState(true);
  const [rightPanOffset, setRightPanOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    side: 'main' | 'left' | 'right';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
    rectW: number;
    rectH: number;
    rectLeft: number;
    rectTop: number;
  } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  // Lưu XMP & Copy Selects (Local)
  const [autoWriteXmp, setAutoWriteXmp] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);

  // Bộ máy AI Auto Lọc & Phân loại 100% offline
  const [aiMap, setAiMap] = useState<Record<string, CullAiEntry>>({});
  const [sharpnessSensitivity, setSharpnessSensitivity] = useState<AiSharpnessSensitivity>('medium');
  // v2.3.1: Thanh trượt lọc lại tức thì (< 0.3s trên RAM, không quét AI lại) + Phiên lọc dở
  const [aiFilterSettings, setAiFilterSettings] = useState<InstantAiFilterSettings>(DEFAULT_INSTANT_AI_SETTINGS);
  const [savedSession, setSavedSession] = useState<CullSessionData | null>(null);
  const [sessionBannerDismissed, setSessionBannerDismissed] = useState(false);
  const pendingRestoreRef = useRef<{ photoId: string; index: number } | null>(null);
  const sessionSaveTimerRef = useRef<number>(0);
  const [aiScanning, setAiScanning] = useState(false);
  const [aiProgress, setAiProgress] = useState({ done: 0, total: 0 });
  const aiCancelRef = useRef(false);
  const [autoRejectOpen, setAutoRejectOpen] = useState(false);
  const [undoAutoRejectSnapshot, setUndoAutoRejectSnapshot] = useState<Array<{ path: string; prevFlag: CullFlag }> | null>(null);
  const [undoAiPickSnapshot, setUndoAiPickSnapshot] = useState<Array<{ path: string; prevFlag: CullFlag; prevRating: number }> | null>(null);

  // EXIF & Face Crops
  const [exifMap, setExifMap] = useState<Record<string, PhotoExifInfo>>({});
  const [exifLoading, setExifLoading] = useState(false);
  const [, setActiveFaces] = useState<FaceCropInfo[]>([]);
  const [, setFacesLoading] = useState(false);

  // Dữ liệu Thợ / CTV studio lưu bền vững
  const [photographerStore, setPhotographerStore] = useState<PhotographersStoreData>(EMPTY_PHOTOGRAPHERS_STORE);

  const loupeCacheRef = useRef<Map<string, string>>(new Map());
  const decodedImageCacheRef = useRef<Map<string, LoupeImageSource>>(new Map());
  const fullResCacheRef = useRef<Map<string, LoupeImageSource>>(new Map());
  const [fullResTick, setFullResTick] = useState(0);
  const thumbCacheRef = useRef<Map<string, string>>(new Map());
  const inflightRef = useRef<Set<string>>(new Set());
  const selfHealedRef = useRef<Set<string>>(new Set());
  const [forceHealMap, setForceHealMap] = useState<Record<string, boolean>>({});
  const navDirRef = useRef<1 | -1>(1);
  const [fastScrubbing, setFastScrubbing] = useState(false);
  const fastScrubTimerRef = useRef<number>(0);
  const [cacheVersion, bumpCache] = useState(0);

  // v2.1.5: Tự phục hồi Loupe khi gặp ảnh lỗi decode -> chuyển sang ?force=1 để tái tạo bằng sips/qlmanage (0% icon vỡ ảnh!)
  const handleSelfHealLoupe = useCallback(
    async (item: CullItem) => {
      if (sourceMode !== 'local' || selfHealedRef.current.has(item.path)) return;
      selfHealedRef.current.add(item.path);
      setForceHealMap((prev) => ({ ...prev, [item.path]: true }));
    },
    [sourceMode]
  );

  const triggerZoomAnimation = useCallback((animated: boolean) => {
    if (zoomAnimTimerRef.current) {
      window.clearTimeout(zoomAnimTimerRef.current);
      zoomAnimTimerRef.current = 0;
    }
    if (animated) {
      setZoomAnimated(true);
      zoomAnimTimerRef.current = window.setTimeout(() => {
        zoomAnimTimerRef.current = 0;
        setZoomAnimated(false);
      }, 260);
    } else {
      setZoomAnimated(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (zoomAnimTimerRef.current) window.clearTimeout(zoomAnimTimerRef.current);
    };
  }, []);

  const resetZoom = useCallback(
    (animated = false) => {
      if (zoomSyncTimerRef.current) {
        window.clearTimeout(zoomSyncTimerRef.current);
        zoomSyncTimerRef.current = 0;
      }
      liveZoomRef.current = 1;
      livePanRef.current = { x: 0, y: 0 };
      setZoomSettledHiRes(false);
      if (zoomBadgeRef.current) zoomBadgeRef.current.textContent = formatZoomBadge(1);
      if (animated) loupeCanvasRef.current?.animateTo(1, 0, 0);
      else loupeCanvasRef.current?.setViewImmediate(1, 0, 0);
      triggerZoomAnimation(animated);
      setZoomScale(1);
      setPanOffset({ x: 0, y: 0 });
      setRightPanOffset({ x: 0, y: 0 });
      setIsDragging(false);
      dragRef.current = null;
    },
    [triggerZoomAnimation]
  );

  const applyZoomLevel = useCallback(
    (
      nextRaw: number,
      anchorClientX?: number,
      anchorClientY?: number,
      rect?: DOMRect,
      remember = true,
      animated = false
    ) => {
      const nextScale = Math.max(MIN_ZOOM_SCALE, Math.min(MAX_ZOOM_SCALE, Math.round(nextRaw * 100) / 100));
      if (nextScale <= 1.01) {
        resetZoom(animated);
        return;
      }
      const box = rect || stageRef.current?.getBoundingClientRect();
      const w = box?.width || 900;
      const h = box?.height || 600;
      const curScale = liveZoomRef.current;
      const curPan = livePanRef.current;
      let clamped: { x: number; y: number };
      if (box && anchorClientX !== undefined && anchorClientY !== undefined) {
        const relX = anchorClientX - (box.left + w / 2);
        const relY = anchorClientY - (box.top + h / 2);
        const ratio = nextScale / curScale;
        const nx = relX - ratio * (relX - curPan.x);
        const ny = relY - ratio * (relY - curPan.y);
        clamped = clampPan(nx, ny, w, h, nextScale);
      } else {
        clamped = clampPan(curPan.x, curPan.y, w, h, nextScale);
      }
      liveZoomRef.current = nextScale;
      livePanRef.current = clamped;
      if (zoomBadgeRef.current) zoomBadgeRef.current.textContent = formatZoomBadge(nextScale);

      // v2.5.27: Khi đang cuộn chuột / pinch (animated=false), vẽ thẳng GPU translate3d+scale qua ref (0 React re-render!).
      // Chỉ bật Lớp 2 Full-Size Hi-Res sau khi dừng cuộn 120ms và zoom > 110%.
      if (!animated && viewMode === 'loupe' && loupeCanvasRef.current) {
        loupeCanvasRef.current.setViewImmediate(nextScale, clamped.x, clamped.y);
        if (zoomSyncTimerRef.current) window.clearTimeout(zoomSyncTimerRef.current);
        zoomSyncTimerRef.current = window.setTimeout(() => {
          zoomSyncTimerRef.current = 0;
          setPanOffset(livePanRef.current);
          setZoomScale(liveZoomRef.current);
          setZoomSettledHiRes(liveZoomRef.current > 1.1);
        }, 120);
        return;
      }

      if (zoomSyncTimerRef.current) {
        window.clearTimeout(zoomSyncTimerRef.current);
        zoomSyncTimerRef.current = 0;
      }
      triggerZoomAnimation(animated);
      if (remember) {
        setPreferredZoom(nextScale);
        savePreferredZoom(nextScale);
      }
      setPanOffset(clamped);
      if (syncComparePan) setRightPanOffset(clamped);
      setZoomScale(nextScale);
      if (nextScale > 1.1) {
        zoomSyncTimerRef.current = window.setTimeout(() => {
          zoomSyncTimerRef.current = 0;
          setZoomSettledHiRes(liveZoomRef.current > 1.1);
        }, 120);
      } else {
        setZoomSettledHiRes(false);
      }
    },
    [viewMode, syncComparePan, resetZoom, triggerZoomAnimation]
  );

  // Hủy quét AI nếu đóng
  useEffect(() => {
    if (!open) aiCancelRef.current = true;
  }, [open]);

  // Nạp danh sách Thợ / CTV & gu thẩm mỹ khi mở
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void window.frameBackup?.getPhotographers?.().then((data) => {
      if (alive && data) setPhotographerStore(data);
    });
    void window.frameBackup?.getTasteProfile?.().then((tp) => {
      if (alive && tp) setTasteProfile(tp);
    });
    return () => {
      alive = false;
    };
  }, [open]);

  // v2.5.15: Khi quay lại tab LỌC ẢNH từ Keep-Alive (isActive: false -> true), kích hoạt 1 nhịp vẽ lại Retina Loupe Canvas
  const prevIsActiveRef = useRef<boolean>(isActive);
  useEffect(() => {
    const wasHidden = !prevIsActiveRef.current;
    prevIsActiveRef.current = isActive;
    if (wasHidden && isActive && open) {
      const raf = window.requestAnimationFrame(() => {
        setFullResTick((t) => t + 1);
        window.dispatchEvent(new Event('resize'));
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [isActive, open]);

  const handleSavePhotographersStore = useCallback(
    (next: PhotographersStoreData) => {
      setPhotographerStore(next);
      void window.frameBackup?.savePhotographers?.(next).catch(() => {
        onNotify('Không lưu được danh sách Thợ / CTV.');
      });
    },
    [onNotify]
  );

  // Key lưu cache AI cho cả Local lẫn Google Drive
  const aiCacheKey = useMemo(
    () => (sourceMode === 'drive' ? (driveFolderId ? `drive:${driveAccountId}:${driveFolderId}` : '') : dirPath),
    [sourceMode, driveAccountId, driveFolderId, dirPath]
  );

  const resetLoadedState = useCallback(() => {
    aiCancelRef.current = true;
    setAiScanning(false);
    loupeCacheRef.current.clear();
    for (const v of decodedImageCacheRef.current.values()) closeLoupeSource(v);
    decodedImageCacheRef.current.clear();
    for (const v of fullResCacheRef.current.values()) closeLoupeSource(v);
    fullResCacheRef.current.clear();
    thumbCacheRef.current.clear();
    inflightRef.current.clear();
    setExifMap({});
    setActiveFaces([]);
    setAiMap({});
    setUndoAutoRejectSnapshot(null);
    setUndoAiPickSnapshot(null);
    setDriveExportResultLink('');
    setDriveDownloadResultDir('');
    setCtvFilter('all');
    setStatusFilter('all');
    setStarFilter(null);
    setColorFilter('all');
    setPersonFilter('all');
    setAiIssueFilter('none');
    setActiveStackId(null);
    setSelectedPersonIds([]);
    setPersonAvatars({});
    setPeopleShowAll(false);
    setActiveIndex(0);
    setCompareOffset(1);
    resetZoom();
  }, [resetZoom]);

  const loadLocalFolder = useCallback(
    async (target: string) => {
      const api = window.frameBackup;
      if (!api?.scanCullFolder || !target) return;
      setSourceMode('local');
      resetLoadedState();
      setScanning(true);
      try {
        const res = await api.scanCullFolder(target);
        if (res.ok) {
          setDirPath(res.dirPath);
          setItems(res.items);
          // v2.3.1: Nhảy thẳng về đúng tấm đang lọc dở nếu vừa khôi phục phiên
          const pendingRestore = pendingRestoreRef.current;
          if (pendingRestore) {
            pendingRestoreRef.current = null;
            let targetIdx = -1;
            if (pendingRestore.photoId) {
              targetIdx = res.items.findIndex((x) => x.path === pendingRestore.photoId);
            }
            if (targetIdx < 0 && pendingRestore.index >= 0 && pendingRestore.index < res.items.length) {
              targetIdx = pendingRestore.index;
            }
            if (targetIdx > 0) setActiveIndex(targetIdx);
          }
          const cached = await api.getCullAiCache?.(res.dirPath).catch(() => ({} as Record<string, CullAiEntry>));
          if (cached && Object.keys(cached).length > 0) {
            const validCached: Record<string, CullAiEntry> = {};
            for (const it of res.items) {
              const entry = cached[it.path];
              if (entry && Math.abs(entry.mtimeMs - it.mtimeMs) < 2000) validCached[it.path] = entry;
            }
            if (Object.keys(validCached).length > 0) setAiMap(validCached);
          }
          if (res.items.length === 0) onNotify('Không tìm thấy ảnh nào trong thư mục này.');
        } else {
          onNotify(res.error || 'Không quét được thư mục ảnh.');
        }
      } finally {
        setScanning(false);
      }
    },
    [onNotify, resetLoadedState]
  );

  const loadDriveFolder = useCallback(
    async (accId: DriveAccountId, fId: string, fNameHint?: string) => {
      const api = window.frameBackup;
      if (!api?.scanDriveForCull || !fId) return;
      setSourceMode('drive');
      setDriveAccountId(accId);
      setDriveFolderId(fId);
      if (fNameHint) setDriveFolderName(fNameHint);
      setDrivePickerOpen(false);
      resetLoadedState();
      setScanning(true);
      try {
        const res = await api.scanDriveForCull(accId, fId);
        if (res.ok) {
          setDriveFolderName(res.folderName || fNameHint || fId);
          const mappedItems: CullItem[] = res.items.map((d) => ({
            path: d.id,
            name: d.name,
            ext: d.ext,
            sizeBytes: d.sizeBytes,
            mtimeMs: d.mtimeMs,
            isRaw: d.isRaw,
            hasXmp: false,
            rating: 0,
            label: null,
            flag: 'none',
          }));
          const thumbs: Record<string, string | undefined> = {};
          const exifs: Record<string, PhotoExifInfo> = {};
          for (const d of res.items) {
            thumbs[d.id] = d.thumbnailLink;
            if (d.exif) exifs[d.id] = d.exif;
          }
          setDriveThumbLinks(thumbs);
          setExifMap(exifs);
          setItems(mappedItems);

          const cacheKey = `drive:${accId}:${fId}`;
          const cached = await api.getCullAiCache?.(cacheKey).catch(() => ({} as Record<string, CullAiEntry>));
          if (cached && Object.keys(cached).length > 0) {
            const validCached: Record<string, CullAiEntry> = {};
            for (const it of mappedItems) {
              const entry = cached[it.path];
              if (entry && Math.abs(entry.mtimeMs - it.mtimeMs) < 2000) validCached[it.path] = entry;
            }
            if (Object.keys(validCached).length > 0) setAiMap(validCached);
          }
          if (mappedItems.length === 0) onNotify('Thư mục Google Drive này không có file ảnh nào.');
        } else {
          onNotify(res.error || 'Không đọc được thư mục Google Drive.');
        }
      } finally {
        setScanning(false);
      }
    },
    [onNotify, resetLoadedState]
  );

  // Tự nạp nguồn khi nhận initialDriveTarget hoặc initialDir từ tab COPY / DRIVE
  const lastDriveSeqRef = useRef(0);
  const lastInitialDirRef = useRef('');
  useEffect(() => {
    if (!open || !isActive) return;
    if (initialDriveTarget && initialDriveTarget.folderId && initialDriveTarget.seq !== lastDriveSeqRef.current) {
      lastDriveSeqRef.current = initialDriveTarget.seq;
      void loadDriveFolder(initialDriveTarget.accountId, initialDriveTarget.folderId, initialDriveTarget.folderName);
      return;
    }
    if (initialDir && initialDir !== lastInitialDirRef.current && !initialDriveTarget && items.length === 0) {
      lastInitialDirRef.current = initialDir;
      void loadLocalFolder(initialDir);
    }
  }, [open, isActive, initialDir, initialDriveTarget, items.length, loadLocalFolder, loadDriveFolder]);

  // v2.3.1: Nạp thông tin phiên lọc dở khi mở tab LỌC ẢNH mà chưa mở thư mục nào
  useEffect(() => {
    if (!open || sourceMode !== 'local' || dirPath || items.length > 0 || initialDir || initialDriveTarget) return;
    let alive = true;
    void window.frameBackup?.getCullSession?.().then((sess) => {
      if (alive && sess && sess.dirPath) {
        setSavedSession(sess);
        setSessionBannerDismissed(false);
      }
    });
    return () => {
      alive = false;
    };
  }, [open, sourceMode, dirPath, items.length, initialDir, initialDriveTarget]);

  const handleRestoreSavedSession = useCallback(async () => {
    if (!savedSession?.dirPath) return;
    if (savedSession.aiFilterSettings) {
      setAiFilterSettings(savedSession.aiFilterSettings);
    }
    pendingRestoreRef.current = {
      photoId: savedSession.activePhotoId || '',
      index: savedSession.activeIndex || 0,
    };
    setSavedSession(null);
    await loadLocalFolder(savedSession.dirPath);
  }, [savedSession, loadLocalFolder]);

  // Tính Adaptive Baseline độ mở mắt tự nhiên trên toàn album (median EAR, chống báo oan mắt 1 mí / mắt híp)
  const albumBlinkBaseline = useMemo(() => computeAlbumBlinkBaseline(aiMap), [aiMap]);

  // v2.3.1: Lọc lại tức thì (< 0.3s trên RAM bằng rawScores) + Smart Stack + Tự gỡ lỗi khi Pick (P)
  const instantRefilter = useMemo(
    () =>
      computeInstantAiRefilter(
        items,
        aiMap,
        aiFilterSettings,
        smartStackTopK,
        albumBlinkBaseline,
        tasteProfile
      ),
    [items, aiMap, aiFilterSettings, smartStackTopK, albumBlinkBaseline, tasteProfile]
  );
  const smartStacks = instantRefilter.smartStacks;
  const defectsByPath = instantRefilter.defectsByPath;
  const bestInBurstSet = smartStacks.bestSet;

  // v2.1.0: Nhân vật chính sạch (lọc bỏ mặt mờ/nghiêng, chọn ảnh cận mặt nét & thẳng nhất)
  const peopleClusters = useMemo(() => computePeopleClusters(items, aiMap, 14), [items, aiMap]);

  // Bản đồ nhanh path -> CullItem
  const itemsByPath = useMemo(() => new Map(items.map((it) => [it.path, it])), [items]);

  // Tập hợp 6 nhóm Phễu quyết định (Decision Funnel)
  const funnelCounts = useMemo(() => {
    const pickedStackIds = new Set<string>();
    for (const it of items) {
      if (isItemSelected(it)) {
        const stk = smartStacks.stackByPath.get(it.path);
        if (stk) pickedStackIds.add(stk.stackId);
      }
    }
    const primaryPending = new Set<string>();
    const needsReview = new Set<string>();
    const groupRest = new Set<string>();
    const aiDefect = new Set<string>();

    for (const it of items) {
      const ev = defectsByPath.get(it.path);
      const isDef = Boolean(ev?.hasDefect);
      if (isDef) aiDefect.add(it.path);

      if (it.flag === 'reject' || isItemSelected(it)) continue;

      const stk = smartStacks.stackByPath.get(it.path);
      if (stk) {
        if (it.path === stk.aiPickPath && !pickedStackIds.has(stk.stackId) && !isDef) {
          primaryPending.add(it.path);
        } else if (it.path !== stk.aiPickPath) {
          groupRest.add(it.path);
        }
      } else if (!isDef) {
        primaryPending.add(it.path);
      }

      if (ev?.isNeedsReview) {
        needsReview.add(it.path);
      }
    }
    return { primaryPending, needsReview, groupRest, aiDefect };
  }, [items, defectsByPath, smartStacks]);

  // Nạp tên nhân vật chính đã đặt theo show từ localStorage
  useEffect(() => {
    if (!aiCacheKey) {
      setPersonNames({});
      return;
    }
    try {
      const saved = JSON.parse(localStorage.getItem(`tahy_people_names:${aiCacheKey}`) || '{}');
      setPersonNames(saved && typeof saved === 'object' ? saved : {});
    } catch {
      setPersonNames({});
    }
  }, [aiCacheKey]);

  const handleRenamePersonCluster = useCallback(
    (clusterId: string) => {
      const current = personNames[clusterId] || '';
      const nextName = window.prompt('Đặt tên nhân vật chính (vd: Cô Dâu, Chú Rể, Bố Mẹ, Sếp):', current);
      if (nextName === null) return;
      const trimmed = nextName.trim();
      setPersonNames((prev) => {
        const next = { ...prev };
        if (trimmed) next[clusterId] = trimmed;
        else delete next[clusterId];
        if (aiCacheKey) {
          try {
            localStorage.setItem(`tahy_people_names:${aiCacheKey}`, JSON.stringify(next));
          } catch {
            // ignore
          }
        }
        return next;
      });
    },
    [personNames, aiCacheKey]
  );

  // Lazy crop avatar tròn nhỏ cho từng Nhân vật chính khi người dùng mở mục Nhân vật chính
  useEffect(() => {
    if (!open || !accordions.people || peopleClusters.length === 0) return;
    let alive = true;
    const missing = peopleClusters.filter((c) => !personAvatars[c.id]);
    if (missing.length === 0) return;
    void (async () => {
      const updates: Record<string, string> = {};
      for (const c of missing) {
        if (!alive) return;
        const repItem = items.find((x) => x.path === c.representativePath);
        if (!repItem) continue;
        let previewUrl =
          loupeCacheRef.current.get(repItem.path) || thumbCacheRef.current.get(repItem.path) || null;
        if (!previewUrl) {
          previewUrl =
            sourceMode === 'drive'
              ? (await window.frameBackup?.getDriveCullPreview?.(driveAccountId, repItem.path, driveThumbLinks[repItem.path], 'thumb')) ?? null
              : (await window.frameBackup?.getCullPreview?.({ filePath: repItem.path, sidecarJpgPath: repItem.sidecarJpgPath, quality: 'thumb' })) ?? null;
        }
        if (!previewUrl) continue;
        try {
          const img = await loadImageElement(previewUrl);
          // Ảnh Local đã xoay dọc sẵn (Orientation = 1) ngay tại backend -> không xoay lại lần 2!
          const drawn = drawOrientedCanvas(img, sourceMode === 'local' ? 1 : repItem.orientation || 1, 640);
          if (!drawn) continue;
          const { canvas } = drawn;
          const cw = canvas.width;
          const ch = canvas.height;
          const b = c.faceBox;
          const side = Math.max(24, Math.min(cw, ch, Math.max(b.w * cw, b.h * ch) * 1.35));
          const sx = Math.max(0, Math.min(cw - side, (b.x + b.w / 2) * cw - side / 2));
          const sy = Math.max(0, Math.min(ch - side, (b.y + b.h / 2) * ch - side / 2));
          const av = document.createElement('canvas');
          av.width = 96;
          av.height = 96;
          const ctx = av.getContext('2d');
          if (ctx) {
            ctx.drawImage(canvas, sx, sy, side, side, 0, 0, 96, 96);
            updates[c.id] = av.toDataURL('image/jpeg', 0.82);
          }
        } catch {
          // ignore
        }
      }
      if (alive && Object.keys(updates).length > 0) {
        setPersonAvatars((prev) => ({ ...prev, ...updates }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, accordions.people, peopleClusters, personAvatars, items, sourceMode, driveAccountId, driveThumbLinks]);

  // Ánh xạ Thợ / CTV cho toàn bộ ảnh + thống kê (chọn/tổng)
  const resolvedByPath = useMemo(() => {
    const map = new Map<string, ReturnType<typeof resolvePhotographerForPhoto>>();
    for (const it of items) {
      map.set(it.path, resolvePhotographerForPhoto(it, sourceMode === 'local' ? dirPath : '', photographerStore, exifMap[it.path]));
    }
    return map;
  }, [items, sourceMode, dirPath, photographerStore, exifMap]);

  const photographerStats = useMemo<PhotographerStatRow[]>(() => {
    const map = new Map<string, PhotographerStatRow>();
    for (const it of items) {
      const rp = resolvedByPath.get(it.path);
      const key = rp?.key || 'unassigned';
      const name = rp?.name || 'Chưa gắn CTV';
      const row = map.get(key) || { key, name, total: 0, picked: 0 };
      row.total += 1;
      if (isItemSelected(it)) row.picked += 1;
      map.set(key, row);
    }
    return [...map.values()].sort((a, b) => {
      if (a.key === 'unassigned') return 1;
      if (b.key === 'unassigned') return -1;
      return b.total - a.total;
    });
  }, [items, resolvedByPath]);

  const filteredItems = useMemo(() => {
    const activePeopleSets = selectedPersonIds
      .map((pid) => peopleClusters.find((c) => c.id === pid)?.photoPaths)
      .filter((s): s is Set<string> => Boolean(s));

    const matched = items.filter((it) => {
      if (activeStackId) {
        const stk = smartStacks.stackByPath.get(it.path);
        if (!stk || stk.stackId !== activeStackId) return false;
      }
      if (activePeopleSets.length > 0) {
        for (const pset of activePeopleSets) {
          if (!pset.has(it.path)) return false;
        }
      }
      if (ctvFilter !== 'all') {
        const rp = resolvedByPath.get(it.path);
        if ((rp?.key || 'unassigned') !== ctvFilter) return false;
      }
      if (statusFilter === 'selected' && !isItemSelected(it)) return false;
      if (statusFilter === 'reject' && it.flag !== 'reject') return false;
      if (statusFilter === 'primary_pending' && !funnelCounts.primaryPending.has(it.path)) return false;
      if (statusFilter === 'needs_review' && !funnelCounts.needsReview.has(it.path)) return false;
      if (statusFilter === 'group_rest' && !funnelCounts.groupRest.has(it.path)) return false;
      if (statusFilter === 'ai_defect' && !funnelCounts.aiDefect.has(it.path)) return false;

      if (starFilter !== null && it.rating < starFilter) return false;
      if (colorFilter !== 'all' && it.label !== colorFilter) return false;

      const ai = aiMap[it.path];
      const effDefect = defectsByPath.get(it.path);
      if (personFilter !== 'all') {
        if (!ai || ai.personCategory !== personFilter) return false;
      }
      if (aiIssueFilter === 'bestBurst') {
        if (!bestInBurstSet.has(it.path)) return false;
      } else if (aiIssueFilter === 'blurry') {
        if (!effDefect?.isBlurry) return false;
      } else if (aiIssueFilter === 'motionBlur') {
        if (!effDefect?.isMotionBlur) return false;
      } else if (aiIssueFilter === 'outOfFocus') {
        if (!effDefect?.isOutOfFocus) return false;
      } else if (aiIssueFilter === 'closedEyes') {
        if (!effDefect?.isClosedEyes) return false;
      } else if (aiIssueFilter === 'exposure') {
        if (!effDefect?.isBadExposure) return false;
      } else if (aiIssueFilter === 'overexposed') {
        if (!effDefect?.isOverexposed) return false;
      } else if (aiIssueFilter === 'underexposed') {
        if (!effDefect?.isUnderexposed) return false;
      }
      return true;
    });

    // v2.1.2: Giữ nguyên 100% thứ tự chụp tự nhiên (1/8 -> 2/8 -> 3/8...), KHÔNG đảo thứ tự hay nhảy cóc!
    return matched;
  }, [
    items,
    activeStackId,
    smartStacks,
    funnelCounts,
    selectedPersonIds,
    peopleClusters,
    ctvFilter,
    resolvedByPath,
    statusFilter,
    starFilter,
    colorFilter,
    personFilter,
    aiIssueFilter,
    aiMap,
    defectsByPath,
    bestInBurstSet,
  ]);

  useEffect(() => {
    if (activeIndex >= filteredItems.length) {
      setActiveIndex(Math.max(0, filteredItems.length - 1));
    }
  }, [activeIndex, filteredItems.length]);

  const activeItem = filteredItems[activeIndex] ?? null;
  // Critical Path < 8ms: đẩy EXIF, KHUÔN MẶT & Inspector sang deferred để Frame 1 chỉ vẽ ảnh Loupe + viền Filmstrip + tên file
  const deferredActiveItem = useDeferredValue(activeItem);

  // v2.3.1: Tự động lưu phiên đang lọc dở bất đồng bộ (debounce 1000ms -> userData/last-cull-session.json)
  useEffect(() => {
    if (!open || sourceMode !== 'local' || !dirPath || items.length === 0) return;
    const api = window.frameBackup;
    if (!api?.saveCullSession) return;
    if (sessionSaveTimerRef.current) window.clearTimeout(sessionSaveTimerRef.current);
    const activePath = activeItem?.path || '';
    const idxInAll = activePath ? items.findIndex((x) => x.path === activePath) : activeIndex;
    const folderName = dirPath.split(/[\\/]/).filter(Boolean).pop() || dirPath;
    sessionSaveTimerRef.current = window.setTimeout(() => {
      sessionSaveTimerRef.current = 0;
      void api.saveCullSession?.({
        dirPath,
        folderName,
        activePhotoId: activePath,
        activeIndex: idxInAll >= 0 ? idxInAll : Math.max(0, activeIndex),
        totalPhotos: items.length,
        aiFilterSettings,
      });
    }, 1000);
    return () => {
      if (sessionSaveTimerRef.current) {
        window.clearTimeout(sessionSaveTimerRef.current);
        sessionSaveTimerRef.current = 0;
      }
    };
  }, [open, sourceMode, dirPath, items, activeItem?.path, activeIndex, aiFilterSettings]);

  // v2.5.27: Reset Zoom/Pan & ẩn ngay Lớp 2 Hi-Res khi đổi ảnh ở Xem lớn (E); GIỮ NGUYÊN Zoom/Pan khi đổi ảnh ở So sánh (C)!
  useLayoutEffect(() => {
    if (viewMode !== 'compare') {
      resetZoom();
    } else {
      setZoomSettledHiRes(false);
    }
  }, [activeItem?.path, resetZoom, viewMode]);

  const compareIndex = useMemo(() => {
    if (filteredItems.length <= 1) return -1;
    let target = activeIndex + compareOffset;
    if (target === activeIndex) target = activeIndex + 1;
    if (target >= filteredItems.length) target = Math.max(0, activeIndex - 1);
    if (target < 0) target = Math.min(filteredItems.length - 1, activeIndex + 1);
    return target === activeIndex ? -1 : target;
  }, [activeIndex, compareOffset, filteredItems.length]);
  const compareItem = viewMode === 'compare' && compareIndex >= 0 ? filteredItems[compareIndex] : null;

  // Tải preview cho cả Local (getCullPreview) lẫn Google Drive (getDriveCullPreview — =w500 / =w2048, không ghi SSD)
  const ensurePreview = useCallback(
    async (item: CullItem, quality: 'thumb' | 'loupe') => {
      const api = window.frameBackup;
      const cache = quality === 'loupe' ? loupeCacheRef.current : thumbCacheRef.current;
      if (cache.has(item.path)) return;
      const key = `${sourceMode}:${quality}:${item.path}`;
      if (inflightRef.current.has(key)) return;
      inflightRef.current.add(key);
      try {
        let dataUrl: string | null = null;
        if (sourceMode === 'drive') {
          dataUrl =
            (await api?.getDriveCullPreview?.(
              driveAccountId,
              item.path,
              driveThumbLinks[item.path],
              quality
            )) ?? null;
        } else {
          dataUrl =
            (await api?.getCullPreview?.({
              filePath: item.path,
              sidecarJpgPath: item.sidecarJpgPath,
              quality,
            })) ?? null;
        }
        if (dataUrl) {
          if (quality === 'loupe') {
            const pre = new Image();
            pre.decoding = 'async';
            pre.src = dataUrl;
            await pre.decode().catch(() => {});
            // Giữ trực tiếp HTMLImageElement đã decode trong RAM LRU (36 ảnh) để swap 0ms không re-decode
            const decMap = decodedImageCacheRef.current;
            if (decMap.has(item.path)) decMap.delete(item.path);
            decMap.set(item.path, pre);
            if (decMap.size > MAX_RAM_PREVIEWS) {
              const oldestDec = decMap.keys().next().value;
              if (oldestDec) decMap.delete(oldestDec);
            }
          }
          if (cache.has(item.path)) cache.delete(item.path);
          cache.set(item.path, dataUrl);
          if (cache.size > (quality === 'loupe' ? MAX_RAM_PREVIEWS : MAX_THUMB_PREVIEWS)) {
            const firstKey = cache.keys().next().value;
            if (firstKey) cache.delete(firstKey);
          }
          bumpCache((n) => n + 1);
        }
      } finally {
        inflightRef.current.delete(key);
      }
    },
    [sourceMode, driveAccountId, driveThumbLinks]
  );

  // v2.5.29: Persistent 6-worker Lookahead Pool (i-10 .. i+35, 50 ImageBitmap trong RAM) — KHÔNG BAO GIỜ bị abort khi bấm → / ←!
  const lookaheadFocusRef = useRef<number>(0);
  const lookaheadDirRef = useRef<1 | -1>(1);
  const lookaheadItemsRef = useRef<CullItem[]>([]);
  const lookaheadForceHealRef = useRef<Record<string, boolean>>({});
  const wakeLookaheadRef = useRef<(() => void) | null>(null);

  lookaheadFocusRef.current = activeIndex;
  lookaheadDirRef.current = navDirRef.current;
  lookaheadItemsRef.current = filteredItems;
  lookaheadForceHealRef.current = forceHealMap;

  useEffect(() => {
    wakeLookaheadRef.current?.();
  }, [activeIndex, filteredItems.length, viewMode]);

  useEffect(() => {
    if (!open || filteredItems.length === 0) return;
    let cancelled = false;

    if (sourceMode === 'local') {
      if (viewMode === 'grid') return;
      const decMap = decodedImageCacheRef.current;
      const inFlightPaths = new Set<string>();
      const ac = new AbortController();
      let wakeResolvers: Array<() => void> = [];

      const wakeAll = () => {
        const list = wakeResolvers;
        wakeResolvers = [];
        for (const fn of list) fn();
      };
      wakeLookaheadRef.current = wakeAll;

      const pickNextTarget = (): CullItem | null => {
        const list = lookaheadItemsRef.current;
        if (!list.length) return null;
        const focus = Math.max(0, Math.min(list.length - 1, lookaheadFocusRef.current));
        const dir = lookaheadDirRef.current;

        const tryPick = (idx: number): CullItem | null => {
          if (idx < 0 || idx >= list.length) return null;
          const it = list[idx];
          if (!it || decMap.has(it.path) || inFlightPaths.has(it.path)) return null;
          return it;
        };

        // Ưu tiên tuyệt đối: ảnh đang đứng (f), kế tiếp (f+1, f+2), lùi (f-1), rồi cuốn chiếu f+3..f+35 và f-2..f-10
        const first = tryPick(focus) || tryPick(focus + 1 * dir) || tryPick(focus + 2 * dir) || tryPick(focus - 1 * dir);
        if (first) return first;
        for (let step = 3; step <= 35; step++) {
          const ahead = tryPick(focus + step * dir);
          if (ahead) return ahead;
          if (step - 1 <= 10) {
            const behind = tryPick(focus - (step - 1) * dir);
            if (behind) return behind;
          }
        }
        return null;
      };

      const evictFarthestIfNeeded = () => {
        if (decMap.size <= MAX_RAM_PREVIEWS) return;
        const list = lookaheadItemsRef.current;
        const focus = Math.max(0, Math.min(list.length - 1, lookaheadFocusRef.current));
        const activePath = list[focus]?.path || '';
        const indexByPath = new Map<string, number>();
        for (let i = 0; i < list.length; i++) indexByPath.set(list[i].path, i);

        while (decMap.size > MAX_RAM_PREVIEWS) {
          let worstKey: string | null = null;
          let worstDist = -1;
          for (const k of decMap.keys()) {
            if (k === activePath) continue;
            const idx = indexByPath.get(k);
            const dist = idx === undefined ? 999999 : Math.abs(idx - focus);
            if (dist > worstDist) {
              worstDist = dist;
              worstKey = k;
            }
          }
          if (!worstKey) break;
          const old = decMap.get(worstKey);
          decMap.delete(worstKey);
          closeLoupeSource(old);
        }
      };

      const worker = async () => {
        while (!cancelled && !ac.signal.aborted) {
          const it = pickNextTarget();
          if (!it) {
            await new Promise<void>((resolve) => {
              wakeResolvers.push(resolve);
            });
            continue;
          }
          inFlightPaths.add(it.path);
          const url = buildCullProtocolUrl(it, 'fit', Boolean(lookaheadForceHealRef.current[it.path]));
          try {
            const decoded = await fetchDecodedAndWarmGpu(url, ac.signal);
            if (cancelled || ac.signal.aborted || !decoded) {
              closeLoupeSource(decoded);
              break;
            }
            if (decMap.has(it.path)) {
              const old = decMap.get(it.path);
              decMap.delete(it.path);
              if (old !== decoded) closeLoupeSource(old);
            }
            decMap.set(it.path, decoded);
            evictFarthestIfNeeded();
            const curFocusItem = lookaheadItemsRef.current[lookaheadFocusRef.current];
            if (curFocusItem && curFocusItem.path === it.path) {
              setFullResTick((t) => t + 1);
            }
          } catch {
            // transient fetch error
          } finally {
            inFlightPaths.delete(it.path);
          }
        }
      };

      void Promise.all(Array.from({ length: 6 }, () => worker()));
      return () => {
        cancelled = true;
        ac.abort();
        wakeLookaheadRef.current = null;
        wakeAll();
      };
    }

    const runPool = async (targets: CullItem[], quality: 'thumb' | 'loupe', concurrency: number) => {
      const queue = targets.filter((it) => {
        const cache = quality === 'loupe' ? loupeCacheRef.current : thumbCacheRef.current;
        return !cache.has(it.path);
      });
      if (queue.length === 0) return;
      let cursor = 0;
      const worker = async () => {
        while (!cancelled) {
          const idx = cursor++;
          if (idx >= queue.length) break;
          await ensurePreview(queue[idx], quality);
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
    };

    if (viewMode === 'grid') {
      const start = Math.max(0, activeIndex - 16);
      const end = Math.min(filteredItems.length - 1, activeIndex + 48);
      const thumbTargets: CullItem[] = [];
      for (let i = start; i <= end; i++) thumbTargets.push(filteredItems[i]);
      void runPool(thumbTargets, 'thumb', 16);
    } else if (!fastScrubbing) {
      const dir = navDirRef.current;
      const loupeTargets: CullItem[] = [];
      const seen = new Set<string>();
      const pushUnique = (it?: CullItem | null) => {
        if (!it || seen.has(it.path)) return;
        seen.add(it.path);
        loupeTargets.push(it);
      };
      pushUnique(filteredItems[activeIndex]);
      if (compareItem) pushUnique(compareItem);
      const aheadCount = 8;
      const behindCount = 3;
      for (let step = 1; step <= Math.max(aheadCount, behindCount); step++) {
        if (step <= aheadCount) pushUnique(filteredItems[activeIndex + step * dir]);
        if (step <= behindCount) pushUnique(filteredItems[activeIndex - step * dir]);
      }
      void runPool(loupeTargets, 'loupe', 6);
    }

    return () => {
      cancelled = true;
    };
  }, [open, filteredItems.length, viewMode, sourceMode, ensurePreview, sourceMode === 'drive' ? activeIndex : 0]);

  const handleEnsureVisibleThumbs = useCallback(
    (visibleSlice: CullItem[]) => {
      if (sourceMode === 'local') return; // Local dùng tahy-cull:// trực tiếp, không cần IPC Base64
      for (const it of visibleSlice) {
        if (!thumbCacheRef.current.has(it.path) && !loupeCacheRef.current.has(it.path)) {
          void ensurePreview(it, 'thumb');
        }
      }
    },
    [sourceMode, ensurePreview]
  );

  // Eager Background Thumbnail Preloader: chỉ chạy cho Google Drive (Local dùng tahy-cull:// Zero-Copy on-demand, KHÔNG tạo bão 2.000 IPC/re-render!)
  useEffect(() => {
    if (!open || items.length === 0) {
      setEagerThumbProgress({ done: 0, total: 0 });
      return;
    }
    if (sourceMode === 'local') {
      setEagerThumbProgress({ done: items.length, total: items.length });
      return;
    }
    let cancelled = false;
    const total = items.length;
    const countDone = () => {
      let c = 0;
      for (const it of items) {
        if (thumbCacheRef.current.has(it.path) || loupeCacheRef.current.has(it.path)) c++;
      }
      return c;
    };
    const initialDone = countDone();
    setEagerThumbProgress({ done: initialDone, total });
    if (initialDone >= total) return;

    const pending: CullItem[] = [];
    for (const it of items) {
      if (!thumbCacheRef.current.has(it.path) && !loupeCacheRef.current.has(it.path)) {
        pending.push(it);
      }
    }
    let cursor = 0;
    let completed = initialDone;
    let lastReport = 0;
    const concurrency = 14;

    const worker = async () => {
      while (!cancelled) {
        const idx = cursor++;
        if (idx >= pending.length) break;
        const it = pending[idx];
        if (!thumbCacheRef.current.has(it.path) && !loupeCacheRef.current.has(it.path)) {
          await ensurePreview(it, 'thumb');
        }
        completed++;
        const now = performance.now();
        if (completed >= total || now - lastReport > 140) {
          lastReport = now;
          if (!cancelled) setEagerThumbProgress({ done: Math.min(total, completed), total });
        }
      }
    };

    void Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, () => worker())).then(() => {
      if (!cancelled) setEagerThumbProgress({ done: total, total });
    });

    return () => {
      cancelled = true;
    };
  }, [open, items, sourceMode, ensurePreview]);

  // v2.2.3: Full-Folder Background Pre-Extractor (10 luồng song song ở Main Process -> trích xuất 100% ảnh 1616×1080 cho cả thư mục!)
  useEffect(() => {
    if (!open || sourceMode !== 'local' || !dirPath || items.length === 0) {
      setPreExtractProgress({ done: 0, total: 0 });
      return;
    }
    const api = window.frameBackup;
    if (!api?.startCullPreExtract || !api?.onCullPreExtractProgress) return;

    let activeJobId = 0;
    const unsub = api.onCullPreExtractProgress((ev) => {
      if (ev.dirPath !== dirPath) return;
      if (activeJobId && ev.jobId !== activeJobId) return;
      setPreExtractProgress({ done: ev.done, total: ev.total });
    });

    setPreExtractProgress({ done: 0, total: items.length });
    void api
      .startCullPreExtract({
        dirPath,
        items: items.map((it) => ({ path: it.path, sidecarJpgPath: it.sidecarJpgPath })),
        focusIndex: activeIndex,
      })
      .then((res) => {
        if (res?.jobId) activeJobId = res.jobId;
      });

    return () => {
      unsub();
      void api.cancelCullPreExtract?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sourceMode, dirPath, items]);

  // Cập nhật ngay cửa sổ ưu tiên #1 ([focus .. focus+30]) khi người dùng lướt hoặc nhảy cóc
  useEffect(() => {
    if (!open || sourceMode !== 'local' || items.length === 0) return;
    void window.frameBackup?.updateCullPreExtractFocus?.(activeIndex);
  }, [open, sourceMode, activeIndex, items.length]);

  // v2.5.25: Pre-decode Full-Size ImageBitmap off-main-thread sau 100ms cho ảnh i (và i+1 khi rảnh), LRU 10 ảnh -> Zoom lần đầu 0 giật!
  useEffect(() => {
    if (!open || sourceMode !== 'local' || viewMode === 'grid' || fastScrubbing || filteredItems.length === 0) return;
    const curItem = filteredItems[activeIndex];
    if (!curItem) return;
    const nextItem = filteredItems[activeIndex + navDirRef.current];
    const fullMap = fullResCacheRef.current;

    const ac = new AbortController();
    let cancelled = false;

    const warmOne = async (target: CullItem, notifyIfActive: boolean) => {
      if (fullMap.has(target.path)) {
        const existing = fullMap.get(target.path)!;
        fullMap.delete(target.path);
        fullMap.set(target.path, existing);
        return;
      }
      // v2.5.28: Ảnh JPG/PNG đã nạp 100% Full-Res ngay từ tier 'fit' -> chỉ cần pre-decode Full-Size cho ảnh RAW!
      if (!target.isRaw) return;
      const url = buildCullProtocolUrl(target, 'zoom', Boolean(forceHealMap[target.path]));
      try {
        const decoded = await fetchDecodedAndWarmGpu(url, ac.signal);
        if (cancelled || ac.signal.aborted || !decoded) {
          return;
        }
        if (fullMap.has(target.path)) {
          const old = fullMap.get(target.path);
          fullMap.delete(target.path);
          if (old !== decoded) closeLoupeSource(old);
        }
        fullMap.set(target.path, decoded);
        while (fullMap.size > MAX_FULLRES_RAM) {
          const oldestKey = fullMap.keys().next().value;
          if (!oldestKey || oldestKey === curItem.path) break;
          const oldestVal = fullMap.get(oldestKey);
          fullMap.delete(oldestKey);
          closeLoupeSource(oldestVal);
        }
        if (notifyIfActive) {
          setFullResTick((t) => t + 1);
        }
      } catch {
        // aborted or error
      }
    };

    const timer = window.setTimeout(() => {
      void (async () => {
        if (cancelled) return;
        await warmOne(curItem, true);
        if (!cancelled && !ac.signal.aborted && nextItem) {
          await warmOne(nextItem, false);
        }
        const prevItem = filteredItems[activeIndex - navDirRef.current];
        if (!cancelled && !ac.signal.aborted && prevItem) {
          await warmOne(prevItem, false);
        }
      })();
    }, 80);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [open, sourceMode, viewMode, fastScrubbing, activeIndex, filteredItems, forceHealMap]);

  // v2.2.0: Batch EXIF Header Indexer (128KB header + cache đĩa exif-index.json + stream cụm 200 ảnh -> O(1) 0ms khi lướt ảnh!)
  useEffect(() => {
    if (!open || sourceMode !== 'local' || !dirPath || items.length === 0) {
      setExifLoading(false);
      return;
    }
    const api = window.frameBackup;
    if (!api?.startExifIndex || !api?.onExifIndexBatch) return;

    let activeJobId = 0;
    const unsub = api.onExifIndexBatch((ev) => {
      if (ev.dirPath !== dirPath) return;
      if (activeJobId && ev.jobId !== activeJobId) return;
      if (ev.entries && Object.keys(ev.entries).length > 0) {
        setExifMap((prev) => ({ ...prev, ...ev.entries }));
      }
      if (ev.done) {
        setExifLoading(false);
      }
    });

    setExifLoading(true);
    void api
      .startExifIndex({
        dirPath,
        items: items.map((it) => ({ path: it.path, sizeBytes: it.sizeBytes, mtimeMs: it.mtimeMs })),
        priorityIndex: activeIndex,
      })
      .then((res) => {
        if (res?.jobId) activeJobId = res.jobId;
      });

    return () => {
      unsub();
      void api.cancelExifIndex?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sourceMode, dirPath, items]);

  // Nạp Face Crops tức thì từ Apple Vision Native trên deferredActiveItem (không chặn Frame 1!)
  // v2.5.17: Dùng aiMapRef để việc setAiMap / cacheVersion KHÔNG tự hủy effect khiến spinner "Đang tách khuôn mặt..." bị kẹt vĩnh viễn!
  const aiMapRef = useRef(aiMap);
  aiMapRef.current = aiMap;
  const activeLoupeUrl = deferredActiveItem
    ? sourceMode === 'local'
      ? buildCullProtocolUrl(deferredActiveItem, 'fit', Boolean(forceHealMap[deferredActiveItem.path]))
      : loupeCacheRef.current.get(deferredActiveItem.path)
    : undefined;
  useEffect(() => {
    if (!open || !isActive || !inspectorOpen || !deferredActiveItem) {
      setFacesLoading(false);
      return;
    }
    const targetPath = deferredActiveItem.path;
    const previewUrl =
      sourceMode === 'local'
        ? buildCullProtocolUrl(deferredActiveItem, 'fit', Boolean(forceHealMap[targetPath]))
        : loupeCacheRef.current.get(targetPath) || thumbCacheRef.current.get(targetPath);
    if (!previewUrl) {
      setActiveFaces([]);
      setFacesLoading(false);
      return;
    }
    let alive = true;
    setFacesLoading(true);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          let entry = aiMapRef.current[targetPath];
          if (!entry || !entry.faceDetails) {
            const res = await window.frameBackup?.analyzeVisionBatch?.([
              {
                id: targetPath,
                filePath: sourceMode === 'local' ? targetPath : undefined,
                sidecarJpgPath: sourceMode === 'local' ? deferredActiveItem.sidecarJpgPath : undefined,
                dataUrl: sourceMode === 'drive' ? previewUrl : undefined,
                mtimeMs: deferredActiveItem.mtimeMs,
                orientation: deferredActiveItem.orientation,
              },
            ]);
            if (res?.ok && res.results[targetPath]) {
              entry = res.results[targetPath];
              if (alive) setAiMap((prev) => ({ ...prev, [targetPath]: entry! }));
            }
          }
          if (!alive) return;
          if (entry?.faceDetails && entry.faceDetails.length > 0) {
            const res = await buildFaceCropsFromVisionEntry(
              previewUrl,
              entry.faceDetails,
              sourceMode === 'local' ? 1 : deferredActiveItem.orientation || 1,
              albumBlinkBaseline
            );
            if (alive) setActiveFaces(res.faces);
          } else if (alive) {
            setActiveFaces([]);
          }
        } catch {
          if (alive) setActiveFaces([]);
        } finally {
          if (alive) setFacesLoading(false);
        }
      })();
    }, 100);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [open, isActive, inspectorOpen, deferredActiveItem?.path, activeLoupeUrl, albumBlinkBaseline, sourceMode]);

  // v2.5.19: Quét & Phân loại AI 100% Offline bằng Apple Vision Native (Apple Neural Engine, batch 12 ảnh/lượt, tự chống sót & làm mới cache lỗi)
  const handleStartAiScan = async () => {
    const api = window.frameBackup;
    if (!aiCacheKey || items.length === 0) return;

    const cachedValidCount = items.filter((it) => {
      const existing = aiMap[it.path];
      return Boolean(existing && existing.faceDetails && Math.abs(existing.mtimeMs - it.mtimeMs) < 2000);
    }).length;
    const anyPeopleInCache = items.some((it) => {
      const existing = aiMap[it.path];
      return Boolean(existing && ((existing.personCount || 0) > 0 || (existing.faceCount || 0) > 0));
    });
    // Nếu cache cũ bị rỗng người một cách bất thường (>= 10 ảnh mà 0 người) -> tự làm mới toàn bộ
    const forceRescanStale = cachedValidCount >= 10 && !anyPeopleInCache;

    const pending = forceRescanStale
      ? items
      : items.filter((it) => {
          const existing = aiMap[it.path];
          return !existing || !existing.faceDetails || Math.abs(existing.mtimeMs - it.mtimeMs) >= 2000;
        });

    if (pending.length === 0) {
      onNotify(`Toàn bộ ${items.length} ảnh đã có kết quả Apple Vision AI từ cache — không cần quét lại!`);
      return;
    }

    aiCancelRef.current = false;
    setAiScanning(true);
    const alreadyDone = items.length - pending.length;
    setAiProgress({ done: alreadyDone, total: items.length });

    const workingMap: Record<string, CullAiEntry> = forceRescanStale ? {} : { ...aiMap };
    let doneCount = alreadyDone;
    let failedBatches = 0;
    const BATCH_SIZE = sourceMode === 'drive' ? 6 : 12;

    try {
      for (let offset = 0; offset < pending.length; offset += BATCH_SIZE) {
        if (aiCancelRef.current) break;
        const slice = pending.slice(offset, offset + BATCH_SIZE);

        if (api?.analyzeVisionBatch) {
          const batchPayload = await Promise.all(
            slice.map(async (it) => {
              let dataUrl: string | undefined;
              if (sourceMode === 'drive') {
                dataUrl =
                  loupeCacheRef.current.get(it.path) ||
                  thumbCacheRef.current.get(it.path) ||
                  (await api.getDriveCullPreview?.(driveAccountId, it.path, driveThumbLinks[it.path], 'loupe')) ||
                  undefined;
              }
              return {
                id: it.path,
                filePath: sourceMode === 'local' ? it.path : undefined,
                sidecarJpgPath: sourceMode === 'local' ? it.sidecarJpgPath : undefined,
                dataUrl,
                mtimeMs: it.mtimeMs,
                orientation: it.orientation,
              };
            })
          );
          if (aiCancelRef.current) break;
          const res = await api.analyzeVisionBatch(batchPayload);
          if (res?.ok && res.results) {
            for (const [k, entry] of Object.entries(res.results)) {
              workingMap[k] = entry;
            }
            setAiMap((prev) => ({ ...(forceRescanStale && offset === 0 ? {} : prev), ...res.results }));
          } else if (res?.error) {
            failedBatches++;
            // Không break toàn bộ show chỉ vì 1 batch lỗi — tiếp tục quét các ảnh còn lại
            if (failedBatches === 1) {
              onNotify(`⚠️ Một lượt ảnh gặp lỗi (${res.error}), đang tiếp tục quét các ảnh còn lại...`);
            }
          }
          doneCount = Math.min(items.length, doneCount + slice.length);
          setAiProgress({ done: doneCount, total: items.length });
          if (offset % (BATCH_SIZE * 2) === 0) {
            void api.saveCullAiCache?.(aiCacheKey, { ...workingMap });
          }
        } else {
          // Fallback hiếm gặp nếu chạy ngoài Electron macOS
          for (const it of slice) {
            if (aiCancelRef.current) break;
            const previewUrl =
              loupeCacheRef.current.get(it.path) ||
              (await api?.getCullPreview?.({ filePath: it.path, sidecarJpgPath: it.sidecarJpgPath, quality: 'loupe' })) ||
              null;
            if (previewUrl) {
              const entry = await analyzePhotoWithAi(previewUrl, it.mtimeMs, it.orientation);
              workingMap[it.path] = entry;
              setAiMap((prev) => ({ ...prev, [it.path]: entry }));
            }
            doneCount++;
            setAiProgress({ done: doneCount, total: items.length });
          }
        }
      }

      await api?.saveCullAiCache?.(aiCacheKey, workingMap);
      const scannedOk = Object.keys(workingMap).length;
      onNotify(
        aiCancelRef.current
          ? `Đã tạm dừng quét Apple Vision AI (${doneCount}/${items.length} ảnh đã lưu cache).`
          : `✅ Quét Apple Vision Native hoàn tất (${scannedOk}/${items.length} ảnh) — đã phân loại Đối tượng, Smart Stack & ★ AI chọn!`
      );
    } finally {
      setAiScanning(false);
    }
  };

  const handleStopAiScan = () => {
    aiCancelRef.current = true;
  };

  const getAutoRejectTargets = useCallback(
    (opts: AutoRejectOptions): CullItem[] => {
      return items.filter((it) => {
        if (it.flag === 'reject' || it.flag === 'pick') return false;
        const ai = aiMap[it.path];
        const ev = defectsByPath.get(it.path);
        if (!ai || !ev) return false;
        if (opts.rejectBlurry && ev.isBlurry) return true;
        if (
          opts.rejectClosedEyesSmallGroup &&
          ev.isClosedEyes &&
          (ai.personCategory === 'solo' || ai.personCategory === 'couple')
        ) {
          return true;
        }
        if (opts.rejectExposure && ev.isBadExposure) return true;
        return false;
      });
    },
    [items, aiMap, defectsByPath]
  );

  const handleApplyAutoReject = useCallback(
    async (opts: AutoRejectOptions) => {
      const targets = getAutoRejectTargets(opts);
      if (targets.length === 0) return;

      const snapshot = targets.map((t) => ({ path: t.path, prevFlag: t.flag }));
      setUndoAutoRejectSnapshot(snapshot);

      const targetPaths = new Set(targets.map((t) => t.path));
      const updatedEntries: Array<{ filePath: string; rating: number; label: CullLabelColor | null; flag: CullFlag }> = [];
      setItems((prev) =>
        prev.map((it) => {
          if (!targetPaths.has(it.path)) return it;
          const next: CullItem = { ...it, flag: 'reject' };
          updatedEntries.push({ filePath: next.path, rating: next.rating, label: next.label, flag: next.flag });
          return next;
        })
      );

      if (sourceMode === 'local' && window.frameBackup?.saveCullMeta && dirPath && updatedEntries.length > 0) {
        await window.frameBackup.saveCullMeta({ dirPath, writeXmp: autoWriteXmp, entries: updatedEntries });
      }
      onNotify(`Đã gắn Loại (✕) cho ${targets.length} ảnh lỗi (không xóa file gốc — có thể bấm Hoàn tác ngay).`);
    },
    [getAutoRejectTargets, sourceMode, dirPath, autoWriteXmp, onNotify]
  );

  const handleUndoAutoReject = useCallback(async () => {
    if (!undoAutoRejectSnapshot || undoAutoRejectSnapshot.length === 0) return;
    const prevMap = new Map(undoAutoRejectSnapshot.map((s) => [s.path, s.prevFlag]));
    const restoredEntries: Array<{ filePath: string; rating: number; label: CullLabelColor | null; flag: CullFlag }> = [];

    setItems((prev) =>
      prev.map((it) => {
        if (!prevMap.has(it.path)) return it;
        const next: CullItem = { ...it, flag: prevMap.get(it.path)! };
        restoredEntries.push({ filePath: next.path, rating: next.rating, label: next.label, flag: next.flag });
        return next;
      })
    );
    setUndoAutoRejectSnapshot(null);

    if (sourceMode === 'local' && window.frameBackup?.saveCullMeta && dirPath && restoredEntries.length > 0) {
      await window.frameBackup.saveCullMeta({ dirPath, writeXmp: autoWriteXmp, entries: restoredEntries });
    }
    onNotify(`Đã hoàn tác Auto Loại cho ${restoredEntries.length} ảnh.`);
  }, [undoAutoRejectSnapshot, sourceMode, dirPath, autoWriteXmp, onNotify]);

  // v2.1.2: Nút 1 chạm `✨ Tự Pick tất cả AI chọn (N)` — an toàn, KHÔNG ghi đè ảnh user đã tự đánh dấu, kèm Undo (Cmd+Z)
  const handleAutoPickAllAi = useCallback(async () => {
    const aiPickPaths = smartStacks.top1Set;
    if (aiPickPaths.size === 0) {
      onNotify('Chưa có tấm ★ AI chọn nào. Hãy bấm Quét AI trước!');
      return;
    }
    const targets = items.filter(
      (it) => aiPickPaths.has(it.path) && it.flag === 'none' && it.rating === 0
    );
    if (targets.length === 0) {
      onNotify(`Tất cả ${aiPickPaths.size} tấm ★ AI chọn đều đã được đánh dấu trước đó (giữ nguyên đánh giá của bạn).`);
      return;
    }

    const snapshot = targets.map((t) => ({ path: t.path, prevFlag: t.flag, prevRating: t.rating }));
    setUndoAiPickSnapshot(snapshot);

    const targetPaths = new Set(targets.map((t) => t.path));
    const updatedEntries: Array<{ filePath: string; rating: number; label: CullLabelColor | null; flag: CullFlag }> = [];
    setItems((prev) =>
      prev.map((it) => {
        if (!targetPaths.has(it.path)) return it;
        const next: CullItem = {
          ...it,
          flag: 'pick',
          rating: pickStar > 0 ? pickStar : it.rating,
        };
        updatedEntries.push({ filePath: next.path, rating: next.rating, label: next.label, flag: next.flag });
        return next;
      })
    );

    if (sourceMode === 'local' && window.frameBackup?.saveCullMeta && dirPath && updatedEntries.length > 0) {
      await window.frameBackup.saveCullMeta({ dirPath, writeXmp: autoWriteXmp, entries: updatedEntries });
    }
    onNotify(
      `✨ Đã tự Pick ${targets.length} tấm ★ AI chọn${pickStar > 0 ? ` (${pickStar}★)` : ''} — bấm Hoàn tác hoặc Cmd+Z để khôi phục.`
    );
  }, [smartStacks.top1Set, items, pickStar, sourceMode, dirPath, autoWriteXmp, onNotify]);

  const handleUndoAutoPickAi = useCallback(async () => {
    if (!undoAiPickSnapshot || undoAiPickSnapshot.length === 0) return;
    const prevMap = new Map(undoAiPickSnapshot.map((s) => [s.path, s]));
    const restoredEntries: Array<{ filePath: string; rating: number; label: CullLabelColor | null; flag: CullFlag }> = [];

    setItems((prev) =>
      prev.map((it) => {
        const snap = prevMap.get(it.path);
        if (!snap) return it;
        const next: CullItem = { ...it, flag: snap.prevFlag, rating: snap.prevRating };
        restoredEntries.push({ filePath: next.path, rating: next.rating, label: next.label, flag: next.flag });
        return next;
      })
    );
    setUndoAiPickSnapshot(null);

    if (sourceMode === 'local' && window.frameBackup?.saveCullMeta && dirPath && restoredEntries.length > 0) {
      await window.frameBackup.saveCullMeta({ dirPath, writeXmp: autoWriteXmp, entries: restoredEntries });
    }
    onNotify(`↩ Đã hoàn tác Tự Pick AI cho ${restoredEntries.length} ảnh.`);
  }, [undoAiPickSnapshot, sourceMode, dirPath, autoWriteXmp, onNotify]);

  // v2.1.5: Debounce ghi .xmp / cull-meta (650ms batch queue) để bấm P/X/1-5 liên tục không chặn luồng chính
  const pendingXmpRef = useRef<Map<string, { filePath: string; rating: number; label: CullLabelColor | null; flag: CullFlag }>>(new Map());
  const xmpFlushTimerRef = useRef<number>(0);

  const flushPendingXmp = useCallback(() => {
    if (xmpFlushTimerRef.current) {
      window.clearTimeout(xmpFlushTimerRef.current);
      xmpFlushTimerRef.current = 0;
    }
    if (sourceMode !== 'local' || pendingXmpRef.current.size === 0) return;
    const api = window.frameBackup;
    if (!api?.saveCullMeta || !dirPath) return;
    const entries = Array.from(pendingXmpRef.current.values());
    pendingXmpRef.current.clear();
    void api.saveCullMeta({ dirPath, writeXmp: autoWriteXmp, entries });
  }, [sourceMode, autoWriteXmp, dirPath]);

  useEffect(() => {
    return () => {
      flushPendingXmp();
    };
  }, [flushPendingXmp]);

  const persistOne = useCallback(
    (updated: CullItem) => {
      if (sourceMode !== 'local' || !dirPath) return;
      pendingXmpRef.current.set(updated.path, {
        filePath: updated.path,
        rating: updated.rating,
        label: updated.label,
        flag: updated.flag,
      });
      if (xmpFlushTimerRef.current) window.clearTimeout(xmpFlushTimerRef.current);
      xmpFlushTimerRef.current = window.setTimeout(() => {
        flushPendingXmp();
      }, 650);
    },
    [sourceMode, dirPath, flushPendingXmp]
  );

  const patchItem = useCallback(
    (target: CullItem | null, patch: Partial<Pick<CullItem, 'rating' | 'label' | 'flag'>>) => {
      if (!target) return;
      const nextItem: CullItem = { ...target, ...patch };
      setItems((prev) => prev.map((it) => (it.path === target.path ? nextItem : it)));
      void persistOne(nextItem);
      // v2.5.27: Phản hồi pop tức thì 0.85s khi bấm chấm sao / Pick / Reject / màu trong chế độ Full màn hình (F)
      if (fullscreenRef.current) {
        let text = '';
        let tone: 'pick' | 'reject' | 'star' | 'color' = 'star';
        if (patch.flag === 'pick') {
          text = nextItem.rating > 0 ? `${'★'.repeat(nextItem.rating)}  ✓ Đã chọn (${nextItem.rating}★)` : '✓ Đã chọn';
          tone = 'pick';
        } else if (patch.flag === 'reject') {
          text = '✕ Đã loại';
          tone = 'reject';
        } else if (patch.rating !== undefined) {
          text = patch.rating > 0 ? `${'★'.repeat(patch.rating)}  ${patch.rating} SAO` : '☆ Đã bỏ sao';
          tone = 'star';
        } else if (patch.label !== undefined) {
          const found = LABEL_COLORS.find((c) => c.label === patch.label);
          text = found ? `● Nhãn ${found.vi}` : '○ Đã bỏ nhãn màu';
          tone = 'color';
        } else if (patch.flag === 'none') {
          text = '○ Đã bỏ chọn';
          tone = 'star';
        }
        if (text) {
          setFullscreenFeedback({ text, tone });
          if (fullscreenFeedbackTimerRef.current) window.clearTimeout(fullscreenFeedbackTimerRef.current);
          fullscreenFeedbackTimerRef.current = window.setTimeout(() => {
            fullscreenFeedbackTimerRef.current = 0;
            setFullscreenFeedback(null);
          }, 850);
        }
      }
    },
    [persistOne]
  );

  const patchActive = useCallback(
    (patch: Partial<Pick<CullItem, 'rating' | 'label' | 'flag'>>) => {
      patchItem(activeItem, patch);
    },
    [activeItem, patchItem]
  );

  // v2.5.16: Đo góc nghiêng chân trời ON-DEMAND cho đúng 1 tấm ảnh đang xem trên Loupe (debounce 250ms, KHÔNG quét hàng loạt!)
  useEffect(() => {
    if (!open || !isActive || viewMode !== 'loupe' || sourceMode !== 'local' || fastScrubbing || !activeItem) return;
    const p = activeItem.path;
    if (horizonByPath[p] !== undefined) return;
    const existingAiAngle = aiMap[p]?.horizonAngleDeg;
    if (typeof existingAiAngle === 'number') {
      setHorizonByPath((prev) => ({ ...prev, [p]: existingAiAngle }));
      return;
    }
    const api = window.frameBackup;
    if (!api?.detectHorizonAngle) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api
        .detectHorizonAngle?.({ filePath: p, sidecarJpgPath: activeItem.sidecarJpgPath })
        .then((res) => {
          if (cancelled) return;
          const deg = typeof res?.angleDeg === 'number' ? res.angleDeg : null;
          setHorizonByPath((prev) => ({ ...prev, [p]: deg }));
        })
        .catch(() => {});
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, isActive, viewMode, sourceMode, fastScrubbing, activeItem, horizonByPath, aiMap]);

  // v2.5.15: Cân thẳng chân trời 1 phím (N) -> ghi non-destructive vào .xmp (giữ nguyên mọi crs:* khác)
  const handleToggleStraighten = useCallback(async () => {
    if (!activeItem || straightenBusy) return;
    const currentApplied = straightenByPath[activeItem.path] ?? 0;
    const suggested = horizonByPath[activeItem.path] ?? aiMap[activeItem.path]?.horizonAngleDeg;
    if (Math.abs(currentApplied) < 0.05 && (typeof suggested !== 'number' || Math.abs(suggested) < 0.4)) {
      return;
    }
    const nextAngle = Math.abs(currentApplied) >= 0.05 ? 0 : Math.round(-suggested! * 10) / 10;
    setStraightenByPath((prev) => {
      const next = { ...prev };
      if (nextAngle === 0) delete next[activeItem.path];
      else next[activeItem.path] = nextAngle;
      return next;
    });
    if (sourceMode === 'local' && window.frameBackup?.colorSyncSaveStraightenXmp) {
      setStraightenBusy(true);
      try {
        const res = await window.frameBackup.colorSyncSaveStraightenXmp({
          filePath: activeItem.path,
          angleDeg: nextAngle,
        });
        if (res?.ok) {
          onNotify(
            nextAngle === 0
              ? `↩ Đã hoàn tác cân thẳng (${activeItem.name}) về 0° trong .xmp`
              : `📐 Đã cân thẳng ${nextAngle > 0 ? `+${nextAngle.toFixed(1)}` : nextAngle.toFixed(1)}° & ghi .xmp (${activeItem.name})`
          );
        } else if (res?.error) {
          onNotify(`Lỗi ghi .xmp cân thẳng: ${res.error}`);
        }
      } finally {
        setStraightenBusy(false);
      }
    }
  }, [activeItem, straightenBusy, straightenByPath, horizonByPath, aiMap, sourceMode, onNotify]);

  // v2.5.15: Áp dụng & Hoàn tác Pick từ bảng "✨ Đề xuất bộ ảnh" (giữ nguyên ảnh đã tự Pick)
  const handleApplyDeckPicks = useCallback(
    async (pathsToPick: string[]) => {
      const targetSet = new Set(pathsToPick);
      const snapshot: Array<{ path: string; flag: CullFlag; rating: number }> = [];
      const updatedEntries: Array<{ filePath: string; rating: number; label: CullLabelColor | null; flag: CullFlag }> = [];

      setItems((prev) =>
        prev.map((it) => {
          if (!targetSet.has(it.path) || it.flag === 'pick') return it;
          snapshot.push({ path: it.path, flag: it.flag, rating: it.rating });
          const nextRating = it.rating > 0 ? it.rating : pickStar;
          updatedEntries.push({ filePath: it.path, rating: nextRating, label: it.label, flag: 'pick' });
          return { ...it, flag: 'pick', rating: nextRating };
        })
      );

      if (snapshot.length === 0) {
        onNotify('Tất cả ảnh trong bộ đề xuất đã được Pick sẵn.');
        return;
      }
      setDeckUndoSnapshot(snapshot);
      if (sourceMode === 'local' && window.frameBackup?.saveCullMeta && dirPath && updatedEntries.length > 0) {
        await window.frameBackup.saveCullMeta({ dirPath, writeXmp: autoWriteXmp, entries: updatedEntries });
      }
      onNotify(`✨ Đã Pick thêm ${snapshot.length} ảnh từ đề xuất AI (có thể Hoàn tác 1 chạm).`);
    },
    [pickStar, sourceMode, dirPath, autoWriteXmp, onNotify]
  );

  const handleUndoDeckPicks = useCallback(async () => {
    if (!deckUndoSnapshot || deckUndoSnapshot.length === 0) return;
    const snapMap = new Map(deckUndoSnapshot.map((s) => [s.path, s]));
    const restoredEntries: Array<{ filePath: string; rating: number; label: CullLabelColor | null; flag: CullFlag }> = [];

    setItems((prev) =>
      prev.map((it) => {
        const old = snapMap.get(it.path);
        if (!old) return it;
        restoredEntries.push({ filePath: it.path, rating: old.rating, label: it.label, flag: old.flag });
        return { ...it, flag: old.flag, rating: old.rating };
      })
    );
    setDeckUndoSnapshot(null);
    if (sourceMode === 'local' && window.frameBackup?.saveCullMeta && dirPath && restoredEntries.length > 0) {
      await window.frameBackup.saveCullMeta({ dirPath, writeXmp: autoWriteXmp, entries: restoredEntries });
    }
    onNotify(`↩ Đã hoàn tác ${restoredEntries.length} ảnh Pick từ đề xuất AI.`);
  }, [deckUndoSnapshot, sourceMode, dirPath, autoWriteXmp, onNotify]);

  const handleAssignPhotographer = useCallback(
    (photographerId: string, scope: 'folder' | 'serial' | 'file') => {
      if (!activeItem) return;
      const next: PhotographersStoreData = {
        photographers: photographerStore.photographers,
        folderOverrides: { ...photographerStore.folderOverrides },
        serialOverrides: { ...photographerStore.serialOverrides },
        fileOverrides: { ...photographerStore.fileOverrides },
      };
      const parentDir = sourceMode === 'local' ? parentDirOfPath(activeItem.path) : '';
      const serial = (exifMap[activeItem.path]?.serialNumber || '').trim();

      if (scope === 'folder' && parentDir) {
        if (photographerId) next.folderOverrides[parentDir] = photographerId;
        else delete next.folderOverrides[parentDir];
      } else if (scope === 'serial' && serial) {
        if (photographerId) next.serialOverrides[serial] = photographerId;
        else delete next.serialOverrides[serial];
      } else {
        if (photographerId) next.fileOverrides[activeItem.path] = photographerId;
        else delete next.fileOverrides[activeItem.path];
      }

      handleSavePhotographersStore(next);
      const profileName = photographerStore.photographers.find((p) => p.id === photographerId)?.name;
      onNotify(
        profileName
          ? `Đã gán CTV "${profileName}" (${scope === 'folder' ? 'cả thư mục' : scope === 'serial' ? `máy ${serial}` : 'tấm này'}).`
          : 'Đã bỏ gán thủ công CTV.'
      );
    },
    [activeItem, sourceMode, exifMap, photographerStore, handleSavePhotographersStore, onNotify]
  );

  // Bấm vào bất kỳ ô Face Crop nào bên phải -> tự zoom thẳng theo mức ưa thích (mặc định 300%) vào đúng tâm khuôn mặt đó
  const _handleFocusFace = useCallback((pctX: number, pctY: number) => {
    setViewMode((prev) => (prev === 'grid' ? 'loupe' : prev));
    const targetScale = preferredZoom >= 1.2 ? preferredZoom : DEFAULT_CLICK_ZOOM;
    const rect = stageRef.current?.getBoundingClientRect();
    const w = rect?.width || 900;
    const h = rect?.height || 600;
    const dx = (0.5 - pctX / 100) * w * targetScale;
    const dy = (0.5 - pctY / 100) * h * targetScale;
    const clamped = clampPan(dx, dy, w, h, targetScale);
    triggerZoomAnimation(true);
    setPanOffset(clamped);
    setRightPanOffset(clamped);
    setZoomScale(targetScale);
  }, [preferredZoom, triggerZoomAnimation]);

  // === v2.1.6: Smooth GPU Click-to-Zoom (240ms cubic-bezier) + 1:1 Trackpad Pinch / Wheel (0ms transition) + Drag Pan ===
  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (viewMode === 'grid') return;
    if (Math.abs(e.deltaY) < 0.25) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    // Pinch 2 ngón trên Trackpad macOS gửi wheel + ctrlKey=true với deltaY mịn -> dùng exp() liên tục 60-120fps
    const factor = e.ctrlKey
      ? Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.012)
      : Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0022);
    applyZoomLevel(liveZoomRef.current * factor, e.clientX, e.clientY, rect, false, false);
  };

  const handleZoomPointerDown = (e: React.PointerEvent<HTMLDivElement>, side: 'main' | 'left' | 'right') => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, a, input, select')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const cur = side === 'right' && !syncComparePan ? rightPanOffset : livePanRef.current;
    const isCurrentlyZoomed = liveZoomRef.current > 1.01;
    dragRef.current = {
      active: true,
      side,
      startX: e.clientX,
      startY: e.clientY,
      origX: cur.x,
      origY: cur.y,
      moved: false,
      rectW: rect.width,
      rectH: rect.height,
      rectLeft: rect.left,
      rectTop: rect.top,
    };
    if (isCurrentlyZoomed) {
      triggerZoomAnimation(false); // Hủy ngay transition để kéo ảnh dính tay 1:1
      setIsDragging(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handleZoomPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const curZoom = liveZoomRef.current;
    if (!d || !d.active || curZoom <= 1.01) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      d.moved = true;
    }
    if (d.moved) {
      const next = clampPan(d.origX + dx, d.origY + dy, d.rectW, d.rectH, curZoom);
      if (d.side === 'main' && viewMode === 'loupe' && loupeCanvasRef.current) {
        // v2.5.25: Kéo Pan 120fps bằng ref + rAF — 0 React re-render!
        livePanRef.current = next;
        loupeCanvasRef.current.setViewImmediate(curZoom, next.x, next.y);
      } else if (d.side === 'right' && !syncComparePan) {
        setRightPanOffset(next);
      } else {
        livePanRef.current = next;
        setPanOffset(next);
        if (syncComparePan) setRightPanOffset(next);
      }
    }
  };

  const handleZoomPointerUp = (e: React.PointerEvent<HTMLDivElement>, hasImage: boolean) => {
    const d = dragRef.current;
    dragRef.current = null;
    setIsDragging(false);
    if (!d || !d.active || !hasImage) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (d.moved) {
      if (d.side === 'main' && viewMode === 'loupe') {
        setPanOffset(livePanRef.current);
      }
      return;
    }

    // Nếu di chuyển < 5px => Click: phóng to mượt 220ms tại ĐÚNG điểm trỏ chuột, hoặc thu mượt về Fit
    if (liveZoomRef.current > 1.01) {
      resetZoom(true);
    } else {
      const targetScale = preferredZoom >= 1.2 ? preferredZoom : DEFAULT_CLICK_ZOOM;
      const clickRelX = e.clientX - (d.rectLeft + d.rectW / 2);
      const clickRelY = e.clientY - (d.rectTop + d.rectH / 2);
      const target = clampPan(
        clickRelX - targetScale * clickRelX,
        clickRelY - targetScale * clickRelY,
        d.rectW,
        d.rectH,
        targetScale
      );
      liveZoomRef.current = targetScale;
      livePanRef.current = target;
      if (zoomBadgeRef.current) zoomBadgeRef.current.textContent = formatZoomBadge(targetScale);
      triggerZoomAnimation(true);
      setPanOffset(target);
      setRightPanOffset(target);
      setZoomScale(targetScale);
      if (zoomSyncTimerRef.current) window.clearTimeout(zoomSyncTimerRef.current);
      zoomSyncTimerRef.current = window.setTimeout(() => {
        zoomSyncTimerRef.current = 0;
        setZoomSettledHiRes(liveZoomRef.current > 1.1);
      }, 120);
    }
  };

  const photoMechanicRef = useRef<{ copyRealFiles: (paths: string[]) => Promise<void>; exportPaths: string[] }>({
    copyRealFiles: async () => {},
    exportPaths: [],
  });

  // Phím tắt Lightroom chuẩn Studio
  useEffect(() => {
    if (!open || !isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      const k = e.key.toLowerCase();
      if (e.key === 'Escape') {
        if (autoRejectOpen) setAutoRejectOpen(false);
        else if (drivePickerOpen) setDrivePickerOpen(false);
        else if (zoomed) resetZoom();
        else if (fullscreen) setFullscreen(false);
        else if (!inline) onClose();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        const bothHidden = !leftOpen && !inspectorOpen;
        setLeftOpen(bothHidden);
        setInspectorOpen(bothHidden);
        return;
      }
      if (k === 'g') {
        e.preventDefault();
        setViewMode('grid');
        resetZoom();
        return;
      }
      if (k === 'e') {
        e.preventDefault();
        setViewMode('loupe');
        return;
      }
      if (k === 'c') {
        e.preventDefault();
        setViewMode((m) => (m === 'compare' ? 'loupe' : 'compare'));
        resetZoom();
        return;
      }
      if (k === 'm') {
        e.preventDefault();
        setViewMode((m) => (m === 'color-sync' ? 'loupe' : 'color-sync'));
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        setInspectorOpen((v) => !v);
        return;
      }
      if (k === 'f' && e.shiftKey) {
        e.preventDefault();
        toggleShowFocusPoint();
        return;
      }
      if (k === 'f') {
        e.preventDefault();
        setFullscreen((v) => !v);
        return;
      }
      if ((e.shiftKey && e.key === 'ArrowRight') || k === 'n') {
        e.preventDefault();
        // Nhảy thẳng sang Tấm ★ AI chọn của nhóm tiếp theo (bỏ qua các tấm trùng lặp của nhóm hiện tại)
        const curItem = filteredItems[activeIndex];
        const curStkId = curItem ? smartStacks.stackByPath.get(curItem.path)?.stackId : null;
        let targetIdx = -1;
        for (let j = activeIndex + 1; j < filteredItems.length; j++) {
          const cand = filteredItems[j];
          const candStk = smartStacks.stackByPath.get(cand.path);
          if (curStkId && candStk?.stackId === curStkId) continue;
          targetIdx = j;
          break;
        }
        if (targetIdx >= 0) {
          setActiveIndex(targetIdx);
          resetZoom();
        }
        return;
      }
      if (e.key === 'ArrowRight' || k === 'd') {
        e.preventDefault();
        navDirRef.current = 1;
        if (e.repeat) {
          setFastScrubbing(true);
          window.clearTimeout(fastScrubTimerRef.current);
          fastScrubTimerRef.current = window.setTimeout(() => setFastScrubbing(false), 50);
        }
        setActiveIndex((i) => Math.min(filteredItems.length - 1, i + 1));
        return;
      }
      if (e.key === 'ArrowLeft' || k === 'a') {
        e.preventDefault();
        navDirRef.current = -1;
        if (e.repeat) {
          setFastScrubbing(true);
          window.clearTimeout(fastScrubTimerRef.current);
          fastScrubTimerRef.current = window.setTimeout(() => setFastScrubbing(false), 50);
        }
        setActiveIndex((i) => Math.max(0, i - 1));
        return;
      }
      if (k === 'n' && viewMode === 'loupe' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        void handleToggleStraighten();
        return;
      }
      if (viewMode === 'compare' && e.key === ']') {
        e.preventDefault();
        setCompareOffset((o) => Math.min(filteredItems.length - 1 - activeIndex, o + 1));
        return;
      }
      if (viewMode === 'compare' && e.key === '[') {
        e.preventDefault();
        setCompareOffset((o) => Math.max(-activeIndex, o - 1));
        return;
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        if (viewMode !== 'grid') applyZoomLevel(zoomScale * 1.35, undefined, undefined, undefined, true, true);
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        if (viewMode !== 'grid') applyZoomLevel(zoomScale / 1.35, undefined, undefined, undefined, true, true);
        return;
      }
      if (e.key === ' ' || k === 'z') {
        e.preventDefault();
        if (viewMode !== 'grid') {
          if (zoomed) resetZoom(true);
          else applyZoomLevel(preferredZoom >= 1.2 ? preferredZoom : DEFAULT_CLICK_ZOOM, undefined, undefined, undefined, false, true);
        }
        return;
      }
      if (e.key === '0' && zoomed) {
        e.preventDefault();
        resetZoom(true);
        return;
      }
      if (['0', '1', '2', '3', '4', '5'].includes(e.key)) {
        e.preventDefault();
        const num = Number(e.key);
        patchActive({ rating: num });
        if (autoAdvance && num >= 1 && activeIndex < filteredItems.length - 1) {
          setActiveIndex((i) => i + 1);
          resetZoom();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && k === 'z') {
        if (undoAiPickSnapshot && undoAiPickSnapshot.length > 0) {
          e.preventDefault();
          void handleUndoAutoPickAi();
          return;
        }
        if (undoAutoRejectSnapshot && undoAutoRejectSnapshot.length > 0) {
          e.preventDefault();
          void handleUndoAutoReject();
          return;
        }
      }
      if ((e.metaKey || e.ctrlKey) && k === 'c') {
        if (sourceMode === 'local') {
          e.preventDefault();
          const paths =
            photoMechanicRef.current.exportPaths.length > 0
              ? photoMechanicRef.current.exportPaths
              : activeItem
                ? [activeItem.path]
                : [];
          if (paths.length > 0) void photoMechanicRef.current.copyRealFiles(paths);
        }
        return;
      }
      if (k === 'p') {
        e.preventDefault();
        const nextFlag = activeItem?.flag === 'pick' ? 'none' : 'pick';
        const nextPatch: Partial<Pick<CullItem, 'rating' | 'flag'>> = { flag: nextFlag };
        if (nextFlag === 'pick' && pickStar > 0) nextPatch.rating = pickStar;
        patchActive(nextPatch);
        if (autoAdvance && nextFlag === 'pick' && activeIndex < filteredItems.length - 1) {
          setActiveIndex((i) => i + 1);
          resetZoom();
        }
        return;
      }
      if (k === 'x') {
        e.preventDefault();
        const nextFlag = activeItem?.flag === 'reject' ? 'none' : 'reject';
        patchActive({ flag: nextFlag });
        if (autoAdvance && nextFlag === 'reject' && activeIndex < filteredItems.length - 1) {
          setActiveIndex((i) => i + 1);
          resetZoom();
        }
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        patchActive({ flag: 'none' });
        return;
      }
      const color = LABEL_COLORS.find((c) => c.key === e.key);
      if (color) {
        e.preventDefault();
        patchActive({ label: activeItem?.label === color.label ? null : color.label });
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key.toLowerCase() === 'd' || e.key.toLowerCase() === 'a') {
        window.clearTimeout(fastScrubTimerRef.current);
        setFastScrubbing(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.clearTimeout(fastScrubTimerRef.current);
    };
  }, [
    open,
    isActive,
    inline,
    autoRejectOpen,
    drivePickerOpen,
    filteredItems.length,
    activeIndex,
    activeItem,
    fullscreen,
    zoomed,
    viewMode,
    onClose,
    patchActive,
    resetZoom,
    applyZoomLevel,
    zoomScale,
    preferredZoom,
    autoAdvance,
    pickStar,
    sourceMode,
    leftOpen,
    inspectorOpen,
  ]);

  const handlePickLocalFolder = async () => {
    const picked = await window.frameBackup?.pickDirectory('Chọn thư mục chứa ảnh để lọc');
    if (picked) await loadLocalFolder(picked);
  };

  const handleSaveAllXmp = async () => {
    const api = window.frameBackup;
    if (!api?.saveCullMeta || !dirPath || items.length === 0) return;
    setSaving(true);
    try {
      const res = await api.saveCullMeta({
        dirPath,
        writeXmp: true,
        entries: items.map((it) => ({ filePath: it.path, rating: it.rating, label: it.label, flag: it.flag })),
      });
      onNotify(res.message || res.error || 'Đã lưu .xmp');
    } finally {
      setSaving(false);
    }
  };

  // === v1.8.4: Nhóm ảnh sẽ xuất (theo Ảnh đã Pick HOẶC đúng nhóm đang khớp bộ lọc Sao & Màu) ===
  const pickedItems = useMemo(() => items.filter(isItemSelected), [items]);
  const rejectedItems = useMemo(() => items.filter((i) => i.flag === 'reject'), [items]);
  const activeFilterCount =
    (statusFilter !== 'all' ? 1 : 0) +
    (starFilter !== null ? 1 : 0) +
    (colorFilter !== 'all' ? 1 : 0) +
    (personFilter !== 'all' ? 1 : 0) +
    (aiIssueFilter !== 'none' ? 1 : 0) +
    (ctvFilter !== 'all' ? 1 : 0) +
    (activeStackId ? 1 : 0) +
    (selectedPersonIds.length > 0 ? 1 : 0);
  const hasActiveFilter = activeFilterCount > 0;
  const clearAllFilters = useCallback(() => {
    setStatusFilter('all');
    setStarFilter(null);
    setColorFilter('all');
    setPersonFilter('all');
    setAiIssueFilter('none');
    setCtvFilter('all');
    setActiveStackId(null);
    setSelectedPersonIds([]);
    setActiveIndex(0);
  }, []);

  // v2.1.0: ✓ Xong lọc -> Học gu 100% Offline lưu vào userData/taste-profile.json
  const handleFinishAndLearnTaste = useCallback(async () => {
    if (!window.frameBackup?.learnTasteFromShow || items.length === 0) return;
    const pickedSamples = [];
    const skippedSamples = [];
    for (const it of items) {
      const ai = aiMap[it.path];
      if (!ai) continue;
      const sample = {
        imageFeature: ai.imageFeature,
        faceCaptureQuality: ai.faceCaptureQuality ?? 0.55,
        sharpnessScore: ai.sharpnessScore,
        avgLuma: ai.avgLuma,
        personCount: ai.personCount ?? ai.faceCount,
      };
      if (isItemSelected(it)) pickedSamples.push(sample);
      else skippedSamples.push(sample);
    }
    if (pickedSamples.length === 0) {
      onNotify('Hãy Chọn (P / ★) ít nhất vài ảnh trong show trước khi bấm "✓ Xong lọc" để AI học gu của bạn.');
      return;
    }
    setTasteSaving(true);
    try {
      const updated = await window.frameBackup.learnTasteFromShow({
        picked: pickedSamples,
        skipped: skippedSamples.slice(0, 600),
      });
      setTasteProfile(updated);
      onNotify(
        `✨ Đã học gu offline từ ${pickedSamples.length} ảnh bạn chọn (tổng ${updated.learnedShows} show) — từ show sau AI sẽ chấm điểm Hợp gu chuẩn hơn!`
      );
    } finally {
      setTasteSaving(false);
    }
  }, [items, aiMap, onNotify]);

  const handleResetTaste = useCallback(async () => {
    if (!window.frameBackup?.resetTasteProfile) return;
    if (!window.confirm('Reset toàn bộ dữ liệu "Học gu" offline để AI học lại từ đầu?')) return;
    const cleared = await window.frameBackup.resetTasteProfile();
    setTasteProfile(cleared);
    onNotify('↺ Đã reset hồ sơ Học gu offline.');
  }, [onNotify]);

  const jumpToNextGroup = useCallback(() => {
    const curItem = filteredItems[activeIndex];
    const curStkId = curItem ? smartStacks.stackByPath.get(curItem.path)?.stackId : null;
    for (let j = activeIndex + 1; j < filteredItems.length; j++) {
      const cand = filteredItems[j];
      const candStk = smartStacks.stackByPath.get(cand.path);
      if (curStkId && candStk?.stackId === curStkId) continue;
      setActiveIndex(j);
      resetZoom();
      return;
    }
  }, [filteredItems, activeIndex, smartStacks.stackByPath, resetZoom]);

  // v2.0.0: Đồng bộ giờ chụp (Timecode) an toàn qua .xmp sidecar & sắp xếp lại thứ tự ảnh + Timeline
  const handleApplyTimecodeShift = useCallback(
    async (opts: { scope: TimecodeScope; ctvKey: string; deltaMs: number; resetToOriginal?: boolean }) => {
      const filteredSet = new Set(filteredItems.map((x) => x.path));
      const targets = items.filter((it) => {
        if (opts.scope === 'all') return true;
        if (opts.scope === 'filtered') return filteredSet.has(it.path);
        const rp = resolvedByPath.get(it.path);
        return (rp?.key || 'unassigned') === opts.ctvKey;
      });
      if (targets.length === 0) {
        onNotify('Không có ảnh nào thuộc phạm vi đã chọn.');
        return;
      }
      setTimecodeBusy(true);
      try {
        const updatedMap = new Map<string, number>();
        const payloadEntries: Array<{ filePath: string; newTakenAtMs: number; originalTakenAtMs: number }> = [];
        for (const it of targets) {
          const orig = it.originalTakenAtMs ?? it.takenAtMs ?? it.mtimeMs;
          const cur = it.takenAtMs ?? orig;
          const nextMs = opts.resetToOriginal ? orig : cur + opts.deltaMs;
          updatedMap.set(it.path, nextMs);
          payloadEntries.push({ filePath: it.path, newTakenAtMs: nextMs, originalTakenAtMs: orig });
        }

        if (sourceMode === 'local' && window.frameBackup?.applyCullTimecodeShift) {
          const res = await window.frameBackup.applyCullTimecodeShift({
            dirPath,
            entries: payloadEntries,
            resetToOriginal: opts.resetToOriginal,
          });
          if (!res?.ok) {
            onNotify(`⚠️ Lỗi ghi .xmp Timecode: ${res?.error || 'unknown'}`);
            return;
          }
        }

        setItems((prev) =>
          prev
            .map((it) => {
              const nextMs = updatedMap.get(it.path);
              if (nextMs === undefined) return it;
              return {
                ...it,
                takenAtMs: nextMs,
                originalTakenAtMs: it.originalTakenAtMs ?? it.takenAtMs ?? it.mtimeMs,
              };
            })
            .sort((a, b) => (a.takenAtMs ?? a.mtimeMs) - (b.takenAtMs ?? b.mtimeMs))
        );
        setTimecodeModalOpen(false);
        onNotify(
          opts.resetToOriginal
            ? `↺ Đã hoàn tác giờ gốc cho ${targets.length} ảnh.`
            : `⏱ Đã đồng bộ giờ chụp cho ${targets.length} ảnh (ghi an toàn vào .xmp) & sắp xếp lại thứ tự!`
        );
      } finally {
        setTimecodeBusy(false);
      }
    },
    [items, filteredItems, resolvedByPath, sourceMode, dirPath, onNotify]
  );
  const exportTargets = useMemo(
    () => (exportScope === 'filtered' ? filteredItems.filter((i) => i.flag !== 'reject') : pickedItems),
    [exportScope, filteredItems, pickedItems]
  );
  const exportFilterSummary = useMemo(() => {
    if (exportScope === 'pick') return 'Đã Pick';
    const parts: string[] = [];
    if (starFilter !== null) parts.push(`≥${starFilter}★`);
    if (colorFilter !== 'all') {
      const lbl = LABEL_COLORS.find((c) => c.label === colorFilter)?.vi || colorFilter;
      parts.push(lbl);
    }
    if (statusFilter !== 'all') {
      const statusLabels: Record<string, string> = {
        selected: 'Đã chọn',
        primary_pending: 'Tấm chính chờ chọn',
        needs_review: 'Cần xem',
        group_rest: 'Còn lại của nhóm',
        ai_defect: 'AI nghi hỏng',
        reject: 'Đã loại',
      };
      parts.push(statusLabels[statusFilter] || statusFilter);
    }
    if (personFilter !== 'all') parts.push(personFilter);
    if (aiIssueFilter !== 'none') parts.push(aiIssueFilter);
    return parts.length ? parts.join(' · ') : 'Đang lọc';
  }, [exportScope, starFilter, colorFilter, statusFilter, personFilter, aiIssueFilter]);

  const handleCopySelects = async () => {
    const api = window.frameBackup;
    if (!api?.copyCullSelects || !dirPath) return;
    if (exportTargets.length === 0) {
      onNotify('Chưa có ảnh nào để xuất sang 01_SELECTS.');
      return;
    }
    setCopying(true);
    try {
      await api.saveCullMeta?.({
        dirPath,
        writeXmp: true,
        entries: exportTargets.map((it) => ({ filePath: it.path, rating: it.rating, label: it.label, flag: it.flag })),
      });
      const res = await api.copyCullSelects({
        sourceDir: dirPath,
        filePaths: exportTargets.map((t) => t.path),
      });
      onNotify(res.message || res.error || `Đã xuất ${exportTargets.length} ảnh sang 01_SELECTS.`);
    } finally {
      setCopying(false);
    }
  };

  const handleDriveCopyPicks = async () => {
    const api = window.frameBackup;
    if (!api?.copyDrivePickedFiles || !driveFolderId || exportTargets.length === 0) {
      onNotify('Chưa có ảnh nào để gom sang thư mục trên Drive.');
      return;
    }
    setDriveExportBusy(true);
    setDriveExportResultLink('');
    try {
      const subName = driveExportSubName.trim() || 'CHON';
      const res = await api.copyDrivePickedFiles({
        accountId: driveAccountId,
        sourceFolderId: driveFolderId,
        sourceFolderName: driveFolderName,
        destSubfolderName: subName,
        fileIds: exportTargets.map((i) => i.path),
        taskLabel: `Lọc ảnh Drive (${exportFilterSummary}) → ${subName}`,
      });
      if (res.ok) {
        if (res.webViewLink) setDriveExportResultLink(res.webViewLink);
        onNotify(`✅ Đã gom ${res.copied}/${res.total} ảnh (${exportFilterSummary}) sang "${res.destFolderName || subName}" trên Drive!`);
      } else {
        onNotify(`❌ ${res.error || 'Gom ảnh chọn lên Drive thất bại.'}`);
      }
    } finally {
      setDriveExportBusy(false);
    }
  };

  const handleDriveDownloadPicks = async () => {
    const api = window.frameBackup;
    if (!api?.downloadDrivePickedFiles || exportTargets.length === 0) {
      onNotify('Chưa có ảnh nào để tải về máy.');
      return;
    }
    const destDir = await api.pickDirectory(`Chọn thư mục lưu ${exportTargets.length} ảnh (${exportFilterSummary}) về Máy Mac / SSD`);
    if (!destDir) return;
    setDriveExportBusy(true);
    setDriveDownloadResultDir('');
    try {
      const res = await api.downloadDrivePickedFiles({
        accountId: driveAccountId,
        sourceFolderName: driveFolderName,
        destDir,
        files: exportTargets.map((i) => ({ id: i.path, name: i.name, sizeBytes: i.sizeBytes })),
        taskLabel: `Tải ảnh từ Drive (${exportFilterSummary}) về SSD`,
      });
      if (res.ok) {
        setDriveDownloadResultDir(res.destDir);
        onNotify(`✅ Đã tải ${res.downloaded} ảnh (bỏ qua trùng ${res.skipped}) vào ${res.destDir}`);
      } else {
        onNotify(`❌ ${res.error || 'Tải ảnh về máy thất bại.'}`);
      }
    } finally {
      setDriveExportBusy(false);
    }
  };

  const handleDriveTrashRejected = async () => {
    const api = window.frameBackup;
    if (!api?.trashDriveItems || rejectedItems.length === 0) {
      onNotify('Chưa có ảnh nào được gắn Loại (X).');
      return;
    }
    const ok = window.confirm(
      `Chuyển ${rejectedItems.length} ảnh Đã Loại (✕) vào Thùng rác Google Drive?\n\n(An toàn: chỉ chuyển vào Thùng rác Drive — khôi phục được trong 30 ngày, tuyệt đối không xóa vĩnh viễn.)`
    );
    if (!ok) return;
    setDriveExportBusy(true);
    try {
      const res = await api.trashDriveItems(
        driveAccountId,
        rejectedItems.map((i) => i.path)
      );
      if (res.ok) {
        const trashedSet = new Set(rejectedItems.map((i) => i.path));
        setItems((prev) => prev.filter((it) => !trashedSet.has(it.path)));
        onNotify(`🗑 Đã chuyển ${res.trashed} ảnh Loại vào Thùng rác Google Drive.`);
      } else {
        onNotify(`❌ ${res.error || 'Không chuyển được vào Thùng rác Drive.'}`);
      }
    } finally {
      setDriveExportBusy(false);
    }
  };

  const handleCopyPickedNames = async () => {
    if (exportTargets.length === 0) {
      onNotify('Chưa có ảnh nào để copy mã.');
      return;
    }
    const text = exportTargets.map((i) => i.name).join('\n');
    await navigator.clipboard?.writeText(text).catch(() => {});
    onNotify(`📋 Đã copy danh sách ${exportTargets.length} mã ảnh (${exportFilterSummary}) vào clipboard!`);
  };

  // === v1.9.1: Photo Mechanic Workflow (Kéo thả native · Copy file thật · Mở thẳng Lightroom / Photoshop) ===
  const updatePickStar = useCallback((val: number) => {
    setPickStar(val);
    try {
      localStorage.setItem(PICK_STAR_KEY, String(val));
    } catch {
      // ignore
    }
  }, []);

  const updateGridTileSize = useCallback((val: number) => {
    const clamped = Math.max(120, Math.min(340, Math.round(val)));
    setGridTileSize(clamped);
    try {
      localStorage.setItem(GRID_SIZE_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const updateFilmstripHeight = useCallback((val: number) => {
    const clamped = Math.max(64, Math.min(160, Math.round(val)));
    setFilmstripHeight(clamped);
    try {
      localStorage.setItem(FILMSTRIP_H_KEY, String(clamped));
    } catch {
      // ignore
    }
  }, []);

  const handleStartFilmstripResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startY = e.clientY;
      const startH = filmstripHeight;
      const onMove = (ev: MouseEvent) => {
        const delta = startY - ev.clientY;
        updateFilmstripHeight(startH + delta);
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [filmstripHeight, updateFilmstripHeight]
  );

  const handleCopyRealFiles = useCallback(
    async (paths: string[]) => {
      if (sourceMode !== 'local' || paths.length === 0) return;
      const res = await window.frameBackup?.copyRealFilesToClipboard?.(paths);
      if (res?.ok) {
        onNotify(`📋 Đã copy ${res.count} file ảnh thật vào Clipboard — bấm Cmd+V trong Finder để dán ngay!`);
      } else {
        onNotify(`⚠️ ${res?.error || 'Không copy được file thật vào clipboard.'}`);
      }
    },
    [sourceMode, onNotify]
  );

  photoMechanicRef.current = {
    copyRealFiles: handleCopyRealFiles,
    exportPaths: exportTargets.map((i) => i.path),
  };

  const handleOpenInAdobe = useCallback(
    async (app: 'lightroom' | 'photoshop', paths: string[]) => {
      if (sourceMode !== 'local' || paths.length === 0) return;
      const res = await window.frameBackup?.openFilesInAdobeApp?.(paths, app);
      if (res?.ok) {
        onNotify(`🚀 Đã mở ${res.count} ảnh trong ${res.appName || (app === 'lightroom' ? 'Adobe Lightroom Classic' : 'Adobe Photoshop')}.`);
      } else {
        onNotify(`⚠️ ${res?.error || 'Không mở được ứng dụng Adobe.'}`);
      }
    },
    [sourceMode, onNotify]
  );

  const handleStartNativeDrag = useCallback(
    (e: React.DragEvent, paths: string[]) => {
      if (sourceMode !== 'local' || paths.length === 0) return;
      e.preventDefault();
      window.frameBackup?.startNativeFilesDrag?.(paths);
    },
    [sourceMode]
  );

  const openPhotoContextMenu = useCallback(
    (e: React.MouseEvent, item: CullItem) => {
      if (sourceMode !== 'local') return;
      const multiPaths = exportTargets.length > 1 ? exportTargets.map((i) => i.path) : [];
      const itemsMenu = [
        {
          label: 'Mở trong Adobe Lightroom Classic',
          onSelect: () => void handleOpenInAdobe('lightroom', [item.path]),
        },
        ...(multiPaths.length > 1
          ? [
              {
                label: `Mở ${multiPaths.length} ảnh (${exportFilterSummary}) trong Lightroom Classic`,
                onSelect: () => void handleOpenInAdobe('lightroom', multiPaths),
              },
            ]
          : []),
        {
          label: 'Mở trong Adobe Photoshop',
          onSelect: () => void handleOpenInAdobe('photoshop', [item.path]),
        },
        ...(multiPaths.length > 1
          ? [
              {
                label: `Mở ${multiPaths.length} ảnh (${exportFilterSummary}) trong Photoshop`,
                onSelect: () => void handleOpenInAdobe('photoshop', multiPaths),
              },
            ]
          : []),
        {
          label: 'Copy file thật (Cmd+V vào Finder)',
          hint: '⌘C',
          separatorBefore: true,
          onSelect: () => void handleCopyRealFiles([item.path]),
        },
        ...(multiPaths.length > 1
          ? [
              {
                label: `Copy ${multiPaths.length} file thật (${exportFilterSummary})`,
                onSelect: () => void handleCopyRealFiles(multiPaths),
              },
            ]
          : []),
        {
          label: 'Hiện trong Finder',
          onSelect: () => void window.frameBackup?.showInFolder?.(item.path),
        },
        {
          label: item.flag === 'pick' ? 'Bỏ Chọn ảnh này (P)' : `Chọn ảnh này (P${pickStar > 0 ? ` = ${pickStar}★` : ''})`,
          hint: 'P',
          separatorBefore: true,
          onSelect: () => {
            const nextFlag = item.flag === 'pick' ? 'none' : 'pick';
            patchItem(item, nextFlag === 'pick' && pickStar > 0 ? { flag: nextFlag, rating: pickStar } : { flag: nextFlag });
          },
        },
        {
          label: item.flag === 'reject' ? 'Bỏ Loại ảnh này (X)' : 'Loại ảnh này (X)',
          hint: 'X',
          onSelect: () => patchItem(item, { flag: item.flag === 'reject' ? 'none' : 'reject' }),
        },
      ];
      openContextMenu(e, itemsMenu);
    },
    [sourceMode, exportTargets, exportFilterSummary, handleOpenInAdobe, handleCopyRealFiles, pickStar, patchItem]
  );

  if (!open) return null;

  const aiCount = Object.keys(aiMap).length;
  const stats = {
    all: items.length,
    selected: pickedItems.length,
    unfiltered: items.filter((i) => i.flag === 'none' && i.rating === 0).length,
    reject: rejectedItems.length,
    decor: items.filter((i) => aiMap[i.path]?.personCategory === 'decor').length,
    solo: items.filter((i) => aiMap[i.path]?.personCategory === 'solo').length,
    couple: items.filter((i) => aiMap[i.path]?.personCategory === 'couple').length,
    group: items.filter((i) => aiMap[i.path]?.personCategory === 'group').length,
    bestBurst: bestInBurstSet.size,
    blurry: instantRefilter.counts.blurry,
    motionBlur: instantRefilter.counts.motionBlur,
    outOfFocus: instantRefilter.counts.outOfFocus,
    closedEyes: instantRefilter.counts.closedEyes,
    exposure: instantRefilter.counts.exposure,
    overexposed: instantRefilter.counts.overexposed,
    underexposed: instantRefilter.counts.underexposed,
  };
  const progressPct = stats.all > 0 ? Math.round((stats.selected / stats.all) * 100) : 0;

  // Số lượng ảnh ĐÚNG ở từng mức sao (1★..5★) để dễ nhìn, không lặp cùng 1 số ở cả 5 nút
  const starCounts = useMemo(() => {
    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const it of items) {
      if (it.rating >= 1 && it.rating <= 5) counts[it.rating]++;
    }
    return counts;
  }, [items]);

  const colorCounts = useMemo(() => {
    const counts: Record<string, number> = { Red: 0, Yellow: 0, Green: 0, Blue: 0, Purple: 0 };
    for (const it of items) {
      if (it.label && counts[it.label] !== undefined) counts[it.label]++;
    }
    return counts;
  }, [items]);

  const getThumbByPath = useCallback(
    (p: string): string | undefined => {
      if (sourceMode === 'local') {
        const it = itemsByPath.get(p);
        return it ? buildCullProtocolUrl(it, 'thumb') : undefined;
      }
      return thumbCacheRef.current.get(p) || loupeCacheRef.current.get(p);
    },
    [sourceMode, itemsByPath]
  );

  const getPreloadedLoupeImage = useCallback((photoPath: string) => {
    const hi = fullResCacheRef.current.get(photoPath);
    if (hi && isLoupeSourceReady(hi)) {
      return { img: hi, tier: 3 as const };
    }
    const fit = decodedImageCacheRef.current.get(photoPath);
    if (fit && isLoupeSourceReady(fit)) {
      return { img: fit, tier: 2 as const };
    }
    return null;
  }, []);

  // v2.5.28: JPG/PNG đã 100% Full-Res từ tier 'fit'; chỉ bật tier 'zoom' cho file RAW khi Zoom > 105%
  const wantFullResActive =
    sourceMode === 'local' &&
    Boolean(activeItem?.isRaw) &&
    (zoomSettledHiRes || zoomScale > 1.05);
  const activeLoupeReady = Boolean(
    activeItem && (sourceMode === 'local' || loupeCacheRef.current.has(activeItem.path))
  );
  const activeFitSrc = activeItem
    ? sourceMode === 'local'
      ? buildCullProtocolUrl(activeItem, 'fit', Boolean(forceHealMap[activeItem.path]))
      : loupeCacheRef.current.get(activeItem.path)
    : undefined;
  const activeFullSrc =
    activeItem && wantFullResActive
      ? buildCullProtocolUrl(activeItem, 'zoom', Boolean(forceHealMap[activeItem.path]))
      : undefined;
  const activeThumbFallback = activeItem
    ? sourceMode === 'local'
      ? buildCullProtocolUrl(activeItem, 'thumb')
      : thumbCacheRef.current.get(activeItem.path)
    : undefined;
  const activeUrl = activeFullSrc || activeFitSrc || activeThumbFallback;
  const compareFitSrc = compareItem
    ? sourceMode === 'local'
      ? buildCullProtocolUrl(compareItem, 'fit', Boolean(forceHealMap[compareItem.path]))
      : loupeCacheRef.current.get(compareItem.path) || thumbCacheRef.current.get(compareItem.path)
    : undefined;
  const compareFullSrc =
    compareItem && sourceMode === 'local' && zoomScale > 1.05
      ? buildCullProtocolUrl(compareItem, 'zoom', Boolean(forceHealMap[compareItem.path]))
      : undefined;
  const compareUrl = compareFullSrc || compareFitSrc;
  // v2.2.0: Đọc EXIF đồng bộ O(1) trực tiếp từ RAM theo activeItem (0ms cùng frame với ảnh, không bị trống rồi mới nhảy số!)
  const activeExif = activeItem ? exifMap[activeItem.path] ?? null : null;
  const activeAi = activeItem ? aiMap[activeItem.path] ?? null : null;
  void _handleFocusFace;
  const activePhotographer = deferredActiveItem
    ? resolvedByPath.get(deferredActiveItem.path) || { key: 'unassigned', name: 'Chưa gắn CTV', source: 'unassigned' as const }
    : { key: 'unassigned', name: 'Chưa gắn CTV', source: 'unassigned' as const };

  // v2.1.8: Luôn dùng 1 cú pháp transform duy nhất `translate3d(x, y, 0) scale(z)` cho cả Fit lẫn Zoom
  // KHÔNG chuyển sang `transform: none` và KHÔNG bật/tắt `will-change` đột ngột lúc Zoom Out -> hết giật 100%!
  const buildZoomStyle = (orientation: number | undefined, offset: { x: number; y: number }): React.CSSProperties => {
    const rot = sourceMode === 'local' ? '' : orientationTransform(orientation);
    const shouldAnimate = zoomAnimated && !isDragging;
    const transitionValue = shouldAnimate ? 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    const x = zoomed ? offset.x : 0;
    const y = zoomed ? offset.y : 0;
    const s = zoomed ? zoomScale : 1;
    const transform = `translate3d(${x}px, ${y}px, 0) scale(${s}) ${rot}`.trim();
    return {
      ...(sourceMode === 'local' ? {} : orientationBaseStyle(orientation)),
      transform,
      transformOrigin: '50% 50%',
      transition: transitionValue,
      backfaceVisibility: 'hidden',
    };
  };

  const containerCls =
    inline && !fullscreen
      ? 'flex-1 min-h-0 bg-[#09090b] text-zinc-100 flex flex-col select-none overflow-hidden'
      : 'fixed inset-0 z-[100] bg-[#09090b] text-zinc-100 flex flex-col select-none';

  return (
    <div className={containerCls}>
      {/* Header bar (ẩn khi Fullscreen F) */}
      {!fullscreen && (
        <div className="h-12 px-3 bg-[#121215] border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          {/* Trái: Toggle sidebar + chọn nguồn (Ổ cứng | Google Drive) + chọn thư mục + Quét AI */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setLeftOpen((v) => !v)}
              title={leftOpen ? 'Thu gọn cột bộ lọc' : 'Mở cột bộ lọc'}
              className={`p-1.5 rounded-lg border transition ${
                leftOpen
                  ? 'bg-orange-500/15 border-orange-500/40 text-orange-300'
                  : 'bg-[#18181c] border-white/[0.08] text-zinc-400 hover:text-white'
              }`}
            >
              <PanelLeft className="w-4 h-4" />
            </button>

            {/* Công tắc 2 nguồn: Ổ cứng / Máy Mac | Google Drive */}
            <div className="inline-flex items-center rounded-lg bg-[#09090b] border border-white/[0.08] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setSourceMode('local')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-bold transition ${
                  sourceMode === 'local' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <HardDrive className="w-3 h-3" /> Ổ cứng
              </button>
              <button
                type="button"
                onClick={() => {
                  setSourceMode('drive');
                  if (!driveFolderId) setDrivePickerOpen(true);
                }}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11.5px] font-bold transition ${
                  sourceMode === 'drive' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Cloud className="w-3 h-3" /> Google Drive
              </button>
            </div>

            {sourceMode === 'local' ? (
              <button
                type="button"
                onClick={() => void handlePickLocalFolder()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.1] text-xs font-semibold text-zinc-200 shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#F05A1A]" /> Thư mục
              </button>
            ) : (
              <div className="flex items-center gap-1.5 shrink-0">
                {signedInAccounts.length > 1 && (
                  <select
                    value={driveAccountId}
                    onChange={(e) => setDriveAccountId(e.target.value as DriveAccountId)}
                    className="h-7 px-2 rounded-lg bg-[#18181c] border border-white/[0.1] text-[11px] font-semibold text-zinc-200 outline-none max-w-[140px]"
                  >
                    {signedInAccounts.map((a) => (
                      <option key={a.accountId || 'primary'} value={a.accountId || 'primary'} className="bg-[#121215]">
                        {a.email || a.label || a.accountId}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setDrivePickerOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.1] text-xs font-semibold text-zinc-200 shrink-0"
                >
                  <Cloud className="w-3.5 h-3.5 text-[#F05A1A]" />
                  <span className="max-w-[130px] truncate">{driveFolderName || 'Chọn thư mục Drive'}</span>
                </button>
              </div>
            )}

            {/* Nút Quét & Phân loại AI 100% offline */}
            {!aiScanning ? (
              <button
                type="button"
                disabled={items.length === 0 || scanning}
                onClick={() => void handleStartAiScan()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#F05A1A]/15 hover:bg-[#F05A1A]/25 border border-[#F05A1A]/50 disabled:opacity-40 text-xs font-bold text-orange-200 shrink-0 transition"
                title="Phân tích 100% offline: số người, độ nét khuôn mặt, nhắm mắt, sai sáng & tấm tốt nhất nhóm (tự lưu cache)"
              >
                <Bot className="w-3.5 h-3.5 text-[#F05A1A]" />
                {aiCount > 0 && aiCount >= items.length ? `AI (${aiCount})` : 'Quét AI'}
              </button>
            ) : (
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#18181c] border border-[#F05A1A]/40 shrink-0">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F05A1A]" />
                <span className="text-[11.5px] font-semibold text-orange-200 font-mono">
                  {aiProgress.done}/{aiProgress.total}
                </span>
                <button
                  type="button"
                  onClick={handleStopAiScan}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/20 hover:bg-red-500/35 border border-red-500/40 text-[10.5px] font-bold text-red-200"
                >
                  <Pause className="w-2.5 h-2.5" /> Dừng
                </button>
              </div>
            )}

            {/* Nút nhỏ ⏱ Đồng bộ giờ (Timecode) */}
            <button
              type="button"
              disabled={items.length === 0}
              onClick={() => setTimecodeModalOpen(true)}
              className="p-1.5 rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.1] disabled:opacity-40 text-zinc-300 hover:text-[#F05A1A] shrink-0 transition"
              title="Đồng bộ giờ chụp (Timecode) giữa nhiều máy ảnh / CTV (chỉ ghi an toàn vào .xmp)"
            >
              <Clock className="w-3.5 h-3.5" />
            </button>

            {sourceMode === 'local' && preExtractProgress.total > 0 && (
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-mono shrink-0 transition ${
                  preExtractProgress.done >= preExtractProgress.total
                    ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                    : 'bg-[#18181c] border-orange-500/35 text-orange-200'
                }`}
                title="Trích xuất sẵn 100% ảnh nét 1616×1080 cho cả thư mục để bấm → / ← hiện ngay tức thì"
              >
                {preExtractProgress.done < preExtractProgress.total ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin text-[#F05A1A]" />
                    ⚡ Đang nạp {preExtractProgress.done}/{preExtractProgress.total}
                  </>
                ) : (
                  <>⚡ Đã nạp {preExtractProgress.done}/{preExtractProgress.total}</>
                )}
              </span>
            )}

            {sourceMode === 'drive' && eagerThumbProgress.total > 0 && eagerThumbProgress.done < eagerThumbProgress.total && (
              <span
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#18181c] border border-orange-500/30 text-[11px] font-mono text-orange-200 shrink-0"
                title="Đang nạp sẵn 100% ảnh thu nhỏ vào RAM để cuộn Lưới & Filmstrip mượt tức thì"
              >
                <Loader2 className="w-3 h-3 animate-spin text-[#F05A1A]" />
                Nạp ảnh {eagerThumbProgress.done}/{eagerThumbProgress.total}
              </span>
            )}

            <span
              className="text-xs text-zinc-500 truncate max-w-[140px] xl:max-w-[200px] hidden xl:inline"
              title={sourceMode === 'drive' ? driveFolderName : dirPath}
            >
              {sourceMode === 'drive' ? (driveFolderName ? `☁ ${driveFolderName}` : '') : dirPath}
            </span>
          </div>

          {/* Giữa: 3 chế độ xem Lưới (G) | Xem lớn (E) | So sánh (C) + Thanh chỉnh cỡ Lưới */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-lg bg-[#09090b] border border-white/[0.08] p-0.5 shrink-0">
              {(
                [
                  ['grid', 'Lưới (G)', Grid2x2],
                  ['loupe', 'Xem lớn (E)', Square],
                  ['compare', 'So sánh (C)', Columns2],
                ] as const
              ).map(([mode, label, Icon]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setViewMode(mode);
                    if (mode === 'grid') resetZoom();
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition ${
                    viewMode === mode
                      ? 'bg-[#F05A1A] text-white shadow'
                      : 'text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setViewMode((m) => (m === 'color-sync' ? 'loupe' : 'color-sync'))}
                title="AI Chia nhóm ánh sáng & Đồng bộ màu .xmp thông minh (phím M)"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition ${
                  viewMode === 'color-sync'
                    ? 'bg-[#F05A1A] text-white shadow'
                    : 'text-orange-200 hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                🎨 Đồng bộ màu AI
              </button>
              <button
                type="button"
                onClick={() => setDeckSuggestOpen(true)}
                title="Đề xuất bộ ảnh giao khách (Chặt / Vừa / Rộng / Tự nhập số tấm + Chia chương tự động)"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold text-amber-200 hover:text-white hover:bg-white/[0.06] transition"
              >
                ✨ Đề xuất bộ ảnh
              </button>
            </div>

            {viewMode === 'grid' && (
              <div
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#18181c] border border-white/[0.08]"
                title="Chỉnh kích thước ô ảnh trong chế độ Lưới"
              >
                <button
                  type="button"
                  onClick={() => updateGridTileSize(gridTileSize - 25)}
                  className="p-0.5 text-zinc-400 hover:text-white"
                  title="Thu nhỏ ô lưới"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <input
                  type="range"
                  min={120}
                  max={340}
                  step={5}
                  value={gridTileSize}
                  onChange={(e) => updateGridTileSize(Number(e.target.value))}
                  className="w-20 accent-[#F05A1A] cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => updateGridTileSize(gridTileSize + 25)}
                  className="p-0.5 text-zinc-400 hover:text-white"
                  title="Phóng to ô lưới"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>

          {/* Phải: Tắt bộ lọc + Đồng bộ kéo + Tự qua ảnh + P=5★ + Preset màu WebGL + Thông tin (I) + Full (F) */}
          <div className="flex items-center gap-1.5 shrink-0">
            {hasActiveFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="px-2.5 py-1.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 border border-orange-400 text-white text-xs font-extrabold inline-flex items-center gap-1 shadow transition"
                title="Tắt tất cả bộ lọc đang bật để hiển thị lại toàn bộ ảnh"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Tắt bộ lọc ({activeFilterCount})
              </button>
            )}
            {viewMode === 'compare' && (
              <>
                <div className="inline-flex items-center rounded-lg bg-[#18181c] border border-white/[0.08] p-0.5">
                  <button
                    type="button"
                    onClick={() => setCompareSubMode('full')}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold transition ${
                      compareSubMode === 'full'
                        ? 'bg-[#F05A1A] text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Toàn ảnh
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompareSubMode('faces')}
                    className={`px-2.5 py-1 rounded-md text-xs font-bold transition ${
                      compareSubMode === 'faces'
                        ? 'bg-[#F05A1A] text-white'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Khuôn mặt
                  </button>
                </div>
                {compareSubMode === 'full' && (
                  <button
                    type="button"
                    onClick={() => setSyncComparePan((v) => !v)}
                    className={`px-2 py-1.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1 transition ${
                      syncComparePan
                        ? 'bg-[#F05A1A]/20 border-[#F05A1A]/60 text-orange-200'
                        : 'bg-[#18181c] border-white/[0.08] text-zinc-400 hover:text-white'
                    }`}
                    title="Khóa đồng bộ Zoom & Pan 1:1 giữa 2 khung trong chế độ So sánh (C)"
                  >
                    <Link2 className="w-3.5 h-3.5" /> Khóa Zoom &amp; Pan
                  </button>
                )}
              </>
            )}
            {/* v2.5.18: Gom Tự qua ảnh + P = X★ thành 1 nút nhỏ gọn + 2 nút bật/tắt EXIF & CTV */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setPickPopoverOpen((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1.5 transition ${
                  autoAdvance
                    ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200'
                    : 'bg-[#18181c] border-white/[0.08] text-zinc-300 hover:text-white'
                }`}
                title="Cài đặt Tự qua ảnh & mức sao khi bấm phím P"
              >
                <FastForward className="w-3.5 h-3.5 text-[#F05A1A]" />
                <span>{autoAdvance ? 'Tự qua' : 'Thủ công'} · P={pickStar > 0 ? `${pickStar}★` : '0★'}</span>
              </button>
              {pickPopoverOpen && (
                <div className="absolute right-0 top-9 z-[90] w-56 rounded-xl bg-[#121215] border border-white/15 shadow-2xl p-3 space-y-2.5 text-xs">
                  <label className="flex items-center justify-between gap-2 cursor-pointer font-semibold text-zinc-200">
                    <span>Tự nhảy ảnh kế tiếp</span>
                    <input
                      type="checkbox"
                      checked={autoAdvance}
                      onChange={() => {
                        setAutoAdvance((v) => {
                          const next = !v;
                          try {
                            localStorage.setItem(AUTO_ADVANCE_KEY, next ? '1' : '0');
                          } catch {
                            // ignore
                          }
                          return next;
                        });
                      }}
                      className="w-4 h-4 accent-[#F05A1A]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-zinc-400 font-semibold">Số sao gắn khi bấm Pick (P):</span>
                    <select
                      value={pickStar}
                      onChange={(e) => updatePickStar(Number(e.target.value))}
                      className="w-full h-8 px-2 rounded-lg bg-[#18181c] border border-white/10 text-xs font-bold text-[#F05A1A] outline-none cursor-pointer"
                    >
                      <option value={5} className="bg-[#121215] text-white">P = 5★</option>
                      <option value={4} className="bg-[#121215] text-white">P = 4★</option>
                      <option value={3} className="bg-[#121215] text-white">P = 3★</option>
                      <option value={2} className="bg-[#121215] text-white">P = 2★</option>
                      <option value={1} className="bg-[#121215] text-white">P = 1★</option>
                      <option value={0} className="bg-[#121215] text-zinc-300">P = Không sao</option>
                    </select>
                  </label>
                </div>
              )}
            </div>

            {/* ✓ Xong lọc -> Học gu 100% offline + badge Học gu: N show */}
            <button
              type="button"
              disabled={tasteSaving || items.length === 0}
              onClick={() => void handleFinishAndLearnTaste()}
              title="Lưu mẫu các ảnh bạn đã Chọn vs Bỏ qua để AI học gu thẩm mỹ của riêng bạn (100% offline, < 5ms/ảnh)"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/45 disabled:opacity-40 text-xs font-bold text-emerald-200 transition"
            >
              {tasteSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Xong lọc
            </button>
            {tasteProfile && tasteProfile.learnedShows > 0 && (
              <button
                type="button"
                onClick={() => void handleResetTaste()}
                title={`AI đã học gu từ ${tasteProfile.learnedShows} show (${tasteProfile.totalPicked} ảnh chọn). Bấm để Reset học lại nếu muốn.`}
                className="hidden xl:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-orange-500/35 text-[10.5px] font-bold text-orange-200"
              >
                <Sparkles className="w-3 h-3 text-[#F05A1A]" />
                Học gu: {tasteProfile.learnedShows} show
              </button>
            )}

            <button
              type="button"
              onClick={toggleInspectorOpen}
              title="Bật/tắt bảng Thông số chụp EXIF (phím I)"
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-bold transition ${
                inspectorOpen
                  ? 'bg-[#F05A1A] border-orange-400 text-white shadow-sm'
                  : 'bg-[#18181c] border-white/[0.08] text-zinc-300 hover:text-white'
              }`}
            >
              <Info className="w-3.5 h-3.5" /> Thông tin (I)
            </button>

            <button
              type="button"
              onClick={() => setFullscreen(true)}
              className="p-1.5 rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-300 hover:text-white"
              title="Xem toàn màn hình (phím F)"
            >
              <Maximize2 className="w-4 h-4" />
            </button>

            {!inline && (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#18181c] hover:bg-red-500/20 border border-white/[0.1] hover:border-red-500/40 text-xs font-semibold text-zinc-200"
              >
                <X className="w-3.5 h-3.5" /> Đóng
              </button>
            )}
          </div>
        </div>
      )}

      {/* v2.3.0: Chế độ Đồng bộ màu AI (.xmp) cách ly hoàn toàn, giữ nguyên 100% Body 3 cột cũ */}
      {viewMode === 'color-sync' ? (
        <ColorSyncView
          dirPath={dirPath}
          items={items}
          exifMap={exifMap}
          aiMap={aiMap}
          getThumb={getThumbByPath}
          onNotify={onNotify}
        />
      ) : (
      /* Body 3 cột */
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* CỘT TRÁI — Tiến độ, Trạng thái, Phân loại AI, Lỗi AI, Auto Loại & CTV (~236px) */}
        {!fullscreen && leftOpen && (
          <aside className="w-[236px] shrink-0 bg-[#121215] border-r border-white/[0.08] flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
              {/* Tiến độ lọc gọn */}
              <div className="p-2 rounded-xl bg-[#18181c] border border-white/[0.07] space-y-1">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="font-bold text-zinc-200">
                    Đã chọn <span className="text-white">{stats.selected}</span>/{stats.all}
                  </span>
                  <span className="font-mono font-bold text-[#F05A1A]">{progressPct}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#F05A1A] to-emerald-400 transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              {/* Duy nhất 1 nút ↺ Tất cả ảnh (kiêm Reset toàn bộ bộ lọc) */}
              <button
                type="button"
                onClick={clearAllFilters}
                className={`w-full py-1.5 px-2.5 rounded-xl border text-xs font-extrabold inline-flex items-center justify-between gap-1.5 transition ${
                  hasActiveFilter
                    ? 'bg-[#F05A1A] hover:bg-orange-500 border-orange-400 text-white shadow-md shadow-orange-950/60'
                    : 'bg-[#18181c] border-white/[0.08] text-zinc-200 hover:border-white/20'
                }`}
                title="Reset 100% mọi bộ lọc (Trạng thái, Sao, Màu, AI, CTV) để hiện lại tất cả ảnh"
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  {hasActiveFilter ? `Tắt bộ lọc (${activeFilterCount})` : 'Tất cả ảnh'}
                </span>
                <span className={`font-mono text-[11px] shrink-0 ${hasActiveFilter ? 'text-orange-100' : 'text-zinc-400'}`}>
                  {stats.all}
                </span>
              </button>

              {/* Nút 1 chạm: ✨ Tự Pick tất cả tấm AI chọn (kèm ↩ Hoàn tác / Cmd+Z) */}
              {smartStacks.top1Set.size > 0 && (
                <div className="space-y-1 pt-0.5">
                  <button
                    type="button"
                    onClick={() => void handleAutoPickAllAi()}
                    title={`Tự động gắn Pick${pickStar > 0 ? ` (${pickStar}★)` : ''} cho tất cả ${smartStacks.top1Set.size} tấm ★ AI chọn toàn show (không ghi đè ảnh bạn đã chọn/loại trước đó)`}
                    className="w-full py-1.5 px-2 rounded-lg bg-[#F05A1A]/18 hover:bg-[#F05A1A]/30 border border-[#F05A1A]/55 text-orange-100 text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 transition"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#F05A1A] shrink-0" />
                    <span className="truncate">Tự Pick AI chọn ({smartStacks.top1Set.size})</span>
                  </button>
                  {undoAiPickSnapshot && undoAiPickSnapshot.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleUndoAutoPickAi()}
                      title="Khôi phục lại nguyên trạng trước khi bấm Tự Pick AI chọn (phím tắt Cmd+Z)"
                      className="w-full py-1 px-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 text-[10.5px] font-bold inline-flex items-center justify-center gap-1 transition"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Hoàn tác Pick AI ({undoAiPickSnapshot.length}) · ⌘Z
                    </button>
                  )}
                </div>
              )}

              {/* v2.5.18: Gom 6 dòng Phễu trạng thái thành 1 nút dropdown gọn duy nhất */}
              {(() => {
                const statusRows: [StatusFilterMode, string, number, string][] = [
                  ['selected', '✓ Đã chọn', stats.selected, 'text-emerald-300'],
                  ['primary_pending', '★ Tấm chính chờ chọn', funnelCounts.primaryPending.size, 'text-orange-300'],
                  ['needs_review', '◐ Cần xem (50/50)', funnelCounts.needsReview.size, 'text-sky-300'],
                  ['group_rest', '▤ Còn lại của nhóm', funnelCounts.groupRest.size, 'text-zinc-300'],
                  ['ai_defect', '⚠ AI nghi hỏng', funnelCounts.aiDefect.size, 'text-amber-300'],
                  ['reject', '✕ Đã loại', stats.reject, 'text-red-300'],
                ];
                const activeRow = statusRows.find((r) => r[0] === statusFilter);
                return (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setStatusMenuOpen((v) => !v)}
                      className={`w-full py-1.5 px-2.5 rounded-lg border text-[11.5px] font-bold flex items-center justify-between gap-1.5 transition ${
                        activeRow
                          ? 'bg-[#F05A1A]/18 border-[#F05A1A]/65 text-white'
                          : 'bg-[#18181c] border-white/[0.08] text-zinc-200 hover:border-white/20'
                      }`}
                    >
                      <span className="truncate">
                        {activeRow ? activeRow[1] : 'Lọc trạng thái (6 mục)'}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-zinc-400 shrink-0">
                        {activeRow ? activeRow[2] : stats.selected}
                        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${statusMenuOpen ? 'rotate-180' : ''}`} />
                      </span>
                    </button>
                    {statusMenuOpen && (
                      <div className="mt-1 p-1 rounded-xl bg-[#0e0e11] border border-white/12 space-y-0.5 shadow-xl">
                        {statusRows.map(([id, label, count, tone]) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => {
                              setStatusFilter(statusFilter === id ? 'all' : id);
                              setActiveIndex(0);
                              setStatusMenuOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
                              statusFilter === id
                                ? 'bg-[#F05A1A]/20 border border-[#F05A1A]/60 text-white font-bold'
                                : 'border border-transparent hover:bg-white/[0.05] ' + tone
                            }`}
                          >
                            <span className="truncate">{label}</span>
                            <span className="font-mono text-[10px] text-zinc-400 ml-1 shrink-0">{count}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* v2.5.19: Gom Sao & Màu thành 1 nút dropdown gọn */}
              {(() => {
                const activeColorMeta = colorFilter !== 'all' ? LABEL_COLORS.find((c) => c.label === colorFilter) : null;
                const hasStarOrColor = starFilter !== null || Boolean(activeColorMeta);
                const summaryParts: string[] = [];
                if (starFilter !== null) summaryParts.push(`≥${starFilter}★`);
                if (activeColorMeta) summaryParts.push(activeColorMeta.vi);
                return (
                  <div className="pt-1.5 border-t border-white/[0.06] relative">
                    <button
                      type="button"
                      onClick={() => setStarColorMenuOpen((v) => !v)}
                      className={`w-full py-1.5 px-2.5 rounded-lg border text-[11.5px] font-bold flex items-center justify-between gap-1.5 transition ${
                        hasStarOrColor
                          ? 'bg-[#F05A1A]/18 border-[#F05A1A]/65 text-white'
                          : 'bg-[#18181c] border-white/[0.08] text-zinc-200 hover:border-white/20'
                      }`}
                    >
                      <span className="truncate inline-flex items-center gap-1.5">
                        <span className="text-[#F05A1A]">★</span>
                        {hasStarOrColor ? summaryParts.join(' · ') : 'Sao & Màu'}
                      </span>
                      <span className="inline-flex items-center gap-1 shrink-0">
                        {activeColorMeta && <span className={`w-2 h-2 rounded-full ${activeColorMeta.bg}`} />}
                        <ChevronDown className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${starColorMenuOpen ? 'rotate-180' : ''}`} />
                      </span>
                    </button>
                    {starColorMenuOpen && (
                      <div className="mt-1 p-1.5 rounded-xl bg-[#0e0e11] border border-white/12 space-y-1.5 shadow-xl">
                        <div className="grid grid-cols-5 gap-1">
                          {[1, 2, 3, 4, 5].map((s) => {
                            const active = starFilter === s;
                            return (
                              <button
                                key={s}
                                type="button"
                                onClick={() => {
                                  setStarFilter(active ? null : s);
                                  setActiveIndex(0);
                                }}
                                title={`Lọc ảnh ≥${s}★ (${starCounts[s]} ảnh)`}
                                className={`py-1 rounded-md border text-[10px] font-bold transition text-center ${
                                  active
                                    ? 'bg-[#F05A1A]/25 border-[#F05A1A] text-white'
                                    : 'bg-[#18181c] border-white/[0.07] text-[#F05A1A] hover:border-white/25'
                                }`}
                              >
                                {s}★
                              </button>
                            );
                          })}
                        </div>
                        <div className="grid grid-cols-5 gap-1">
                          {LABEL_COLORS.map((c) => {
                            const active = colorFilter === c.label;
                            const cnt = colorCounts[c.label] || 0;
                            return (
                              <button
                                key={c.label}
                                type="button"
                                onClick={() => {
                                  setColorFilter(active ? 'all' : c.label);
                                  setActiveIndex(0);
                                }}
                                title={`${c.vi} (${cnt} ảnh)`}
                                className={`py-1 rounded-md border transition flex items-center justify-center ${
                                  active
                                    ? 'bg-white/[0.14] border-white/60 text-white'
                                    : 'bg-[#18181c] border-white/[0.07] text-zinc-400 hover:border-white/25'
                                }`}
                              >
                                <span className={`w-2.5 h-2.5 rounded-full ${c.bg}`} />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* v2.5.19: Gom Phân loại đối tượng thành 1 nút dropdown gọn */}
              {(() => {
                const personRows: [AiPersonCategory, string, number][] = [
                  ['decor', '🏛 Decor', stats.decor],
                  ['solo', '👤 1 người', stats.solo],
                  ['couple', '👥 2 người', stats.couple],
                  ['group', '👨‍👩‍👧 Nhóm 3+', stats.group],
                ];
                const activePerson = personRows.find((r) => r[0] === personFilter);
                const totalClassified = stats.decor + stats.solo + stats.couple + stats.group;
                return (
                  <div className="pt-1.5 border-t border-white/[0.06] relative">
                    <button
                      type="button"
                      onClick={() => setPersonMenuOpen((v) => !v)}
                      className={`w-full py-1.5 px-2.5 rounded-lg border text-[11.5px] font-bold flex items-center justify-between gap-1.5 transition ${
                        activePerson
                          ? 'bg-[#F05A1A]/18 border-[#F05A1A]/65 text-white'
                          : 'bg-[#18181c] border-white/[0.08] text-zinc-200 hover:border-white/20'
                      }`}
                    >
                      <span className="truncate">
                        {activePerson ? activePerson[1] : '👥 Đối tượng'}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-zinc-400 shrink-0">
                        {activePerson ? activePerson[2] : totalClassified}
                        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${personMenuOpen ? 'rotate-180' : ''}`} />
                      </span>
                    </button>
                    {personMenuOpen && (
                      <div className="mt-1 p-1 rounded-xl bg-[#0e0e11] border border-white/12 space-y-0.5 shadow-xl">
                        {personRows.map(([cat, label, count]) => {
                          const active = personFilter === cat;
                          return (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => {
                                setPersonFilter(active ? 'all' : cat);
                                setActiveIndex(0);
                                setPersonMenuOpen(false);
                              }}
                              className={`w-full flex items-center justify-between px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
                                active
                                  ? 'bg-[#F05A1A]/20 border border-[#F05A1A]/60 text-white font-bold'
                                  : 'border border-transparent text-zinc-300 hover:bg-white/[0.05]'
                              }`}
                            >
                              <span className="truncate">{label}</span>
                              <span className="font-mono text-[10px] text-zinc-400 ml-1 shrink-0">{count}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* ACCORDION 3.5 (v2.3.1) — 🎚 Tinh chỉnh lọc AI (tức thì < 0.3s trên RAM, mặc định thu gọn) */}
              <div className="pt-1.5 border-t border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => toggleAccordion('aiTune')}
                  className="w-full flex items-center justify-between px-1.5 py-1 rounded-lg hover:bg-white/[0.05] text-[11.5px] font-bold text-zinc-300 transition"
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <SlidersHorizontal className="w-3 h-3 text-[#F05A1A] shrink-0" />
                    <span className="truncate">🎚 Tinh chỉnh lọc AI (tức thì)</span>
                    {!isDefaultInstantAiSettings(aiFilterSettings) && (
                      <span className="w-2 h-2 rounded-full bg-[#F05A1A] shrink-0" title="Đang dùng mức lọc tùy chỉnh" />
                    )}
                  </span>
                  <ChevronDown className={`w-3.5 h-3.5 text-zinc-500 transition-transform shrink-0 ${accordions.aiTune ? 'rotate-180' : ''}`} />
                </button>

                {accordions.aiTune && (
                  <div className="mt-1.5 px-1.5 py-2 rounded-xl bg-[#18181c] border border-white/[0.07] space-y-2.5">
                    {/* Thanh trượt Độ nhạy Out nét */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10.5px]">
                        <span className="font-semibold text-zinc-200">Độ nhạy Out nét</span>
                        <span className="font-mono text-[10px] text-orange-300">{aiFilterSettings.blurSensitivity}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={aiFilterSettings.blurSensitivity}
                        onChange={(e) =>
                          setAiFilterSettings((prev) => ({ ...prev, blurSensitivity: Number(e.target.value) }))
                        }
                        className="w-full accent-[#F05A1A] cursor-pointer h-1.5"
                      />
                      <div className="flex justify-between text-[9px] text-zinc-500">
                        <span>Thoáng</span>
                        <span>Chặt</span>
                      </div>
                    </div>

                    {/* Thanh trượt Độ nhạy Nhắm mắt */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10.5px]">
                        <span className="font-semibold text-zinc-200">Độ nhạy Nhắm mắt</span>
                        <span className="font-mono text-[10px] text-amber-300">{aiFilterSettings.blinkSensitivity}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={aiFilterSettings.blinkSensitivity}
                        onChange={(e) =>
                          setAiFilterSettings((prev) => ({ ...prev, blinkSensitivity: Number(e.target.value) }))
                        }
                        className="w-full accent-[#F05A1A] cursor-pointer h-1.5"
                      />
                      <div className="flex justify-between text-[9px] text-zinc-500">
                        <span>Thoáng</span>
                        <span>Chặt</span>
                      </div>
                    </div>

                    {/* v2.4.0: Giới hạn số khuôn mặt lớn nhất kiểm tra nhắm mắt (chống báo nhầm ảnh tập thể 15-20 người) */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10.5px]">
                        <span className="font-semibold text-zinc-200">Kiểm tra nhắm mắt</span>
                        <span className="font-mono text-[10px] text-amber-300">
                          {(aiFilterSettings.maxBlinkFaces ?? 4) === 0 ? 'Tất cả' : `Top ${aiFilterSettings.maxBlinkFaces ?? 4}`}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {(
                          [
                            [2, 'Top 2'],
                            [4, 'Top 4'],
                            [6, 'Top 6'],
                            [0, 'Tất cả'],
                          ] as const
                        ).map(([val, lbl]) => {
                          const curVal = aiFilterSettings.maxBlinkFaces ?? 4;
                          const act = curVal === val;
                          return (
                            <button
                              key={val}
                              type="button"
                              onClick={() => setAiFilterSettings((prev) => ({ ...prev, maxBlinkFaces: val }))}
                              className={`py-1 rounded text-[10px] font-bold border transition ${
                                act
                                  ? 'bg-[#F05A1A] border-orange-400 text-white'
                                  : 'bg-[#121215] border-white/[0.08] text-zinc-400 hover:text-white'
                              }`}
                            >
                              {lbl}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Thanh trượt Tỉ lệ giữ Ảnh đẹp (5% – 100%) */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10.5px]">
                        <span className="font-semibold text-zinc-200">Tỉ lệ giữ Ảnh đẹp</span>
                        <span className="font-mono text-[10px] text-emerald-300">{aiFilterSettings.keepRatioPct}%</span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={100}
                        step={5}
                        value={aiFilterSettings.keepRatioPct}
                        onChange={(e) =>
                          setAiFilterSettings((prev) => ({ ...prev, keepRatioPct: Number(e.target.value) }))
                        }
                        className="w-full accent-[#F05A1A] cursor-pointer h-1.5"
                      />
                      <div className="flex justify-between text-[9px] text-zinc-500">
                        <span>5% (Gắt)</span>
                        <span>100%</span>
                      </div>
                    </div>

                    <div className="pt-1 border-t border-white/[0.06] flex items-center justify-between gap-1.5">
                      <span className="text-[9.5px] font-mono text-zinc-400 truncate">
                        ★ {instantRefilter.counts.aiPick} · ⚠ {instantRefilter.counts.aiDefect}
                      </span>
                      <button
                        type="button"
                        disabled={isDefaultInstantAiSettings(aiFilterSettings)}
                        onClick={() => {
                          setAiFilterSettings(DEFAULT_INSTANT_AI_SETTINGS);
                          setSharpnessSensitivity('medium');
                        }}
                        className="px-2 py-0.5 rounded-md bg-[#09090b] hover:bg-white/10 border border-white/[0.1] disabled:opacity-35 text-[10px] font-bold text-zinc-200 shrink-0 transition"
                      >
                        ↺ Mặc định
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* ACCORDION 4 — Nhân vật chính (Danh sách ngang sạch: ảnh mặt 40×40px không chữ đè | Tên | N ảnh) */}
              <div className="pt-1.5 border-t border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => toggleAccordion('people')}
                  className="w-full flex items-center justify-between px-1.5 py-1 rounded-lg hover:bg-white/[0.05] text-[11.5px] font-bold text-zinc-300 transition"
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <Users className="w-3 h-3 text-[#F05A1A] shrink-0" />
                    <span className="truncate">Nhân vật chính</span>
                    {selectedPersonIds.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-[#F05A1A]/25 text-orange-200 text-[9.5px] font-extrabold shrink-0">
                        {selectedPersonIds.length}
                      </span>
                    )}
                  </span>
                  <ChevronDown className={`w-3.5 h-3.5 text-zinc-500 transition-transform shrink-0 ${accordions.people ? 'rotate-180' : ''}`} />
                </button>
                {accordions.people && (
                  <div className="mt-1.5 space-y-1 px-0.5">
                    {peopleClusters.length > 0 ? (
                      <>
                        {(peopleShowAll ? peopleClusters : peopleClusters.slice(0, 7)).map((c, ci) => {
                          const selected = selectedPersonIds.includes(c.id);
                          const displayName = personNames[c.id] || `Nhân vật #${ci + 1}`;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setSelectedPersonIds((prev) =>
                                  prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                                );
                                setActiveIndex(0);
                              }}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                handleRenamePersonCluster(c.id);
                              }}
                              title={`${displayName} (${c.count} ảnh) · Bấm để lọc · Nháy đúp để đổi tên`}
                              className={`w-full flex items-center gap-2 p-1 rounded-lg border transition text-left ${
                                selected
                                  ? 'bg-[#F05A1A]/20 border-[#F05A1A] text-white'
                                  : 'bg-[#18181c] border-white/[0.06] text-zinc-200 hover:border-white/25'
                              }`}
                            >
                              {/* Ảnh mặt vuông bo góc 40×40px sạch 100%, tuyệt đối không chữ đè lên mặt */}
                              <div className="w-10 h-10 rounded-lg overflow-hidden bg-[#09090b] border border-white/15 shrink-0">
                                {personAvatars[c.id] ? (
                                  <img src={personAvatars[c.id]} alt={displayName} className="w-full h-full object-cover" />
                                ) : (
                                  <div className="w-full h-full flex items-center justify-center text-[10px] font-bold text-zinc-500">
                                    #{ci + 1}
                                  </div>
                                )}
                              </div>
                              <span className="flex-1 min-w-0 text-[11.5px] font-semibold truncate">{displayName}</span>
                              <span className="text-[10.5px] font-mono text-zinc-400 shrink-0 pr-1">{c.count} ảnh</span>
                            </button>
                          );
                        })}
                        {peopleClusters.length > 7 && (
                          <button
                            type="button"
                            onClick={() => setPeopleShowAll((v) => !v)}
                            className="w-full py-1 text-[10.5px] font-bold text-orange-300 hover:text-orange-200 text-center"
                          >
                            {peopleShowAll ? 'Thu gọn' : `Xem thêm (${peopleClusters.length - 7})`}
                          </button>
                        )}
                      </>
                    ) : (
                      <div className="text-[10.5px] text-zinc-500 px-1 py-1">
                        Bấm <b className="text-orange-300">Quét AI</b> để tự gom Cô Dâu, Chú Rể, nhân vật chính.
                      </div>
                    )}
                  </div>
                )}
              </div>

            </div>

            {/* Khối Photo Mechanic & Xuất kết quả (Local SSD hoặc Google Drive) */}
            <div className="p-2.5 border-t border-white/[0.08] bg-[#101013] space-y-1.5 shrink-0 relative">
              <div className="grid grid-cols-2 gap-1 bg-[#09090b] p-0.5 rounded-lg border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setExportScope('pick')}
                  className={`py-1 rounded-md text-[10.5px] font-bold transition ${
                    exportScope === 'pick' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Đã Pick ({pickedItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setExportScope('filtered')}
                  className={`py-1 rounded-md text-[10.5px] font-bold transition ${
                    exportScope === 'filtered' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  Đang lọc ({filteredItems.filter((i) => i.flag !== 'reject').length})
                </button>
              </div>

              {sourceMode === 'local' ? (
                <>
                  {/* Nút Kéo thả trực tiếp sang Lightroom / Photoshop / Finder chuẩn Photo Mechanic */}
                  <div
                    draggable={exportTargets.length > 0}
                    onDragStart={(e) => handleStartNativeDrag(e, exportTargets.map((i) => i.path))}
                    title="Giữ chuột và kéo thẳng sang cửa sổ Lightroom Classic, Photoshop hoặc thư mục Finder (kèm file .xmp nếu có)"
                    className={`w-full py-2 px-2.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-[11.5px] font-bold text-white inline-flex items-center justify-center gap-1.5 shadow transition select-none ${
                      exportTargets.length > 0 ? 'cursor-grab active:cursor-grabbing' : 'opacity-40 pointer-events-none'
                    }`}
                  >
                    <GripVertical className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Kéo {exportTargets.length} ảnh ({exportFilterSummary})</span>
                  </div>

                  {/* Mở thẳng Lightroom / Photoshop / Copy file thật */}
                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      disabled={exportTargets.length === 0}
                      onClick={() => void handleOpenInAdobe('lightroom', exportTargets.map((i) => i.path))}
                      title="Mở ngay nhóm ảnh này trong Adobe Lightroom Classic"
                      className="py-1.5 px-1.5 rounded-lg bg-[#18181c] hover:bg-sky-500/20 border border-white/[0.1] hover:border-sky-400/40 disabled:opacity-40 text-[10.5px] font-bold text-sky-200 transition truncate"
                    >
                      Lightroom
                    </button>
                    <button
                      type="button"
                      disabled={exportTargets.length === 0}
                      onClick={() => void handleOpenInAdobe('photoshop', exportTargets.map((i) => i.path))}
                      title="Mở ngay nhóm ảnh này trong Adobe Photoshop"
                      className="py-1.5 px-1.5 rounded-lg bg-[#18181c] hover:bg-blue-500/20 border border-white/[0.1] hover:border-blue-400/40 disabled:opacity-40 text-[10.5px] font-bold text-blue-200 transition truncate"
                    >
                      Photoshop
                    </button>
                    <button
                      type="button"
                      disabled={exportTargets.length === 0}
                      onClick={() => void handleCopyRealFiles(exportTargets.map((i) => i.path))}
                      title="Copy file ảnh thật vào macOS Clipboard — bấm Cmd+V trong Finder để dán"
                      className="py-1.5 px-1.5 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.1] disabled:opacity-40 text-[10.5px] font-bold text-zinc-200 inline-flex items-center justify-center gap-0.5 transition truncate"
                    >
                      <Copy className="w-2.5 h-2.5 text-[#F05A1A] shrink-0" /> Copy
                    </button>
                  </div>

                  {/* Nút phụ Xuất... (thu gọn vào góc dưới để ưu tiên workflow Photo Mechanic) */}
                  <div className="flex items-center justify-between pt-0.5">
                    <span className="text-[10px] text-zinc-500 truncate">⌘C Copy file · Chuột phải</span>
                    <button
                      type="button"
                      onClick={() => setExportMenuOpen((v) => !v)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.08] text-[10.5px] font-semibold text-zinc-300"
                    >
                      Xuất… <ChevronDown className={`w-3 h-3 transition-transform ${exportMenuOpen ? 'rotate-180' : ''}`} />
                    </button>
                  </div>

                  {exportMenuOpen && (
                    <div className="p-2 rounded-xl bg-[#18181c] border border-white/[0.12] space-y-1.5 shadow-xl">
                      <label className="flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={autoWriteXmp}
                          onChange={(e) => setAutoWriteXmp(e.target.checked)}
                          className="accent-[#F05A1A]"
                        />
                        Tự ghi .xmp Lightroom
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleSaveAllXmp()}
                        disabled={saving || items.length === 0}
                        className="w-full py-1 px-2 rounded-md bg-[#121215] hover:bg-white/[0.08] border border-white/[0.08] disabled:opacity-40 text-[11px] font-semibold text-zinc-200 inline-flex items-center justify-center gap-1"
                      >
                        {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3 text-emerald-400" />}
                        Lưu tất cả .xmp
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopySelects()}
                        disabled={copying || exportTargets.length === 0}
                        className="w-full py-1 px-2 rounded-md bg-[#121215] hover:bg-[#F05A1A]/20 border border-[#F05A1A]/40 disabled:opacity-40 text-[11px] font-semibold text-orange-200 inline-flex items-center justify-center gap-1"
                      >
                        {copying ? <Loader2 className="w-3 h-3 animate-spin" /> : <FolderOpen className="w-3 h-3 text-[#F05A1A]" />}
                        Copy → 01_SELECTS ({exportTargets.length})
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10.5px] text-zinc-400 shrink-0">Thư mục:</span>
                    <input
                      type="text"
                      value={driveExportSubName}
                      onChange={(e) => setDriveExportSubName(e.target.value)}
                      className="flex-1 min-w-0 h-7 px-2 rounded-md bg-[#18181c] border border-white/[0.1] text-xs font-bold text-white outline-none focus:border-[#F05A1A]"
                      placeholder="CHON"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={driveExportBusy || exportTargets.length === 0 || !driveFolderId}
                    onClick={() => void handleDriveCopyPicks()}
                    className="w-full py-1.5 px-2 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-[11px] font-bold text-white inline-flex items-center justify-center gap-1 shadow"
                  >
                    {driveExportBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Cloud className="w-3.5 h-3.5" />}
                    Gom {exportTargets.length} ({exportFilterSummary}) → {driveExportSubName.trim() || 'CHON'}
                  </button>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={driveExportBusy || exportTargets.length === 0}
                      onClick={() => void handleDriveDownloadPicks()}
                      className="py-1.5 px-2 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.1] disabled:opacity-40 text-[11px] font-semibold text-zinc-200 inline-flex items-center justify-center gap-1"
                    >
                      <Download className="w-3 h-3 text-[#F05A1A]" /> Tải về SSD
                    </button>
                    <button
                      type="button"
                      disabled={exportTargets.length === 0}
                      onClick={() => void handleCopyPickedNames()}
                      className="py-1.5 px-2 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.1] disabled:opacity-40 text-[11px] font-semibold text-zinc-200 inline-flex items-center justify-center gap-1"
                    >
                      <Copy className="w-3 h-3 text-zinc-400" /> Copy mã
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={driveExportBusy || rejectedItems.length === 0}
                    onClick={() => void handleDriveTrashRejected()}
                    className="w-full py-1.5 px-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 disabled:opacity-35 text-[11px] font-semibold text-red-200 inline-flex items-center justify-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" /> Đưa {rejectedItems.length} Loại vào Thùng rác
                  </button>
                  {driveExportResultLink && (
                    <button
                      type="button"
                      onClick={() => void window.frameBackup?.openExternalUrl(driveExportResultLink)}
                      className="w-full py-1 px-2 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-[11px] font-bold inline-flex items-center justify-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" /> ↗ Mở thư mục Drive vừa gom
                    </button>
                  )}
                  {driveDownloadResultDir && (
                    <button
                      type="button"
                      onClick={() => void window.frameBackup?.openPath(driveDownloadResultDir)}
                      className="w-full py-1 px-2 rounded-md bg-orange-500/15 border border-orange-500/40 text-orange-200 text-[11px] font-bold inline-flex items-center justify-center gap-1"
                    >
                      <FolderOpen className="w-3 h-3" /> 📂 Mở Finder thư mục vừa tải
                    </button>
                  )}
                </>
              )}
            </div>
          </aside>
        )}

        {/* KHU VỰC TRUNG TÂM — Lưới (G) / Xem lớn (E) / So sánh (C) + Dải Filmstrip */}
        <div className="flex-1 min-w-0 flex flex-col bg-[#09090b] overflow-hidden relative">
          {/* Drawer chọn thư mục Google Drive ngay trong tab LỌC ẢNH */}
          {drivePickerOpen && sourceMode === 'drive' && (
            <div className="absolute inset-3 z-30 rounded-2xl bg-[#121215] border border-white/[0.15] shadow-2xl flex flex-col overflow-hidden">
              <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between">
                <div className="font-bold text-sm text-white flex items-center gap-2">
                  <Cloud className="w-4 h-4 text-[#F05A1A]" />
                  Chọn thư mục Google Drive để lọc ảnh trực tiếp (không tải file gốc về SSD)
                </div>
                <button
                  type="button"
                  onClick={() => setDrivePickerOpen(false)}
                  className="p-1 rounded-lg hover:bg-white/10 text-zinc-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 p-3 flex flex-col">
                <DriveFolderBrowser
                  accountId={driveAccountId}
                  signedIn={signedInAccounts.some((a) => (a.accountId || 'primary') === driveAccountId)}
                  pickerId="cull-drive"
                  selectedFolderId={driveFolderId || null}
                  onSelectFolder={(f) => void loadDriveFolder(driveAccountId, f.id, f.name)}
                  onNotify={onNotify}
                  fullHeight
                />
              </div>
            </div>
          )}

          <div ref={stageRef} className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden">
            {fullscreen && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setFullscreen(false);
                  }}
                  className="absolute top-3 right-3 z-20 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#09090b]/85 hover:bg-[#09090b] border border-[#27272a] text-xs font-semibold text-white"
                >
                  <Minimize2 className="w-3.5 h-3.5 text-[#F05A1A]" /> Thoát Full (F)
                </button>

                {/* v2.5.27: Pop phản hồi tức thì 0.85s khi bấm chấm 5 sao / Pick / Reject trong Full màn hình (0 backdrop-blur) */}
                {fullscreenFeedback && (
                  <div
                    className={`absolute bottom-16 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-full border text-sm font-extrabold tracking-wide shadow-2xl pointer-events-none ${
                      fullscreenFeedback.tone === 'pick'
                        ? 'bg-emerald-950/95 border-emerald-400/70 text-emerald-200'
                        : fullscreenFeedback.tone === 'reject'
                          ? 'bg-red-950/95 border-red-400/70 text-red-200'
                          : 'bg-[#09090b]/92 border-[#F05A1A]/80 text-amber-300'
                    }`}
                  >
                    {fullscreenFeedback.text}
                  </div>
                )}

                {/* v2.5.27: HUD Fullscreen nổi cố định hiển thị rõ dấu 5 sao (★★★★★) & trạng thái Pick/Reject (0 backdrop-blur) */}
                {activeItem && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-full bg-[#09090b]/88 border border-[#27272a] shadow-2xl flex items-center gap-3 text-xs select-none"
                  >
                    <span className="font-mono text-zinc-300 font-semibold max-w-[260px] truncate">
                      {activeIndex + 1}/{filteredItems.length} · {activeItem.name}
                    </span>

                    <div className="h-3.5 w-px bg-white/15" />

                    <div className="inline-flex items-center gap-0.5" title="Bấm trực tiếp hoặc nhấn phím 1–5 để chấm sao (0 để bỏ)">
                      {[1, 2, 3, 4, 5].map((s) => {
                        const lit = activeItem.rating >= s;
                        return (
                          <button
                            key={s}
                            type="button"
                            onClick={() => patchActive({ rating: activeItem.rating === s ? 0 : s })}
                            className={`text-base leading-none px-0.5 ${
                              lit ? 'text-amber-400 drop-shadow-[0_0_6px_rgba(245,158,11,0.65)]' : 'text-zinc-600 hover:text-zinc-300'
                            }`}
                          >
                            ★
                          </button>
                        );
                      })}
                    </div>

                    {activeItem.flag === 'pick' && (
                      <span className="px-2.5 py-0.5 rounded-full bg-emerald-600/90 text-white text-[11px] font-extrabold">
                        ✓ Đã chọn
                      </span>
                    )}
                    {activeItem.flag === 'reject' && (
                      <span className="px-2.5 py-0.5 rounded-full bg-red-600/90 text-white text-[11px] font-extrabold">
                        ✕ Đã loại
                      </span>
                    )}
                    {activeItem.label && (() => {
                      const cm = LABEL_COLORS.find((c) => c.label === activeItem.label);
                      return cm ? <span className={`w-2.5 h-2.5 rounded-full ${cm.bg}`} title={`Nhãn ${cm.vi}`} /> : null;
                    })()}
                  </div>
                )}
              </>
            )}

            {scanning ? (
              <div className="flex flex-col items-center gap-2.5 text-zinc-300">
                <Loader2 className="w-8 h-8 animate-spin text-[#F05A1A]" />
                <span className="text-sm">
                  {sourceMode === 'drive'
                    ? 'Đang tải danh sách ảnh & EXIF từ Google Drive...'
                    : 'Đang quét nhanh thư mục ảnh (gồm thư mục con)...'}
                </span>
              </div>
            ) : filteredItems.length === 0 || !activeItem ? (
              <div className="flex flex-col items-center gap-3 text-zinc-400">
                <ImageIcon className="w-10 h-10 opacity-40" />
                <span className="text-sm">
                  {items.length === 0
                    ? sourceMode === 'drive'
                      ? 'Chọn thư mục Google Drive để bắt đầu lọc ảnh trực tiếp'
                      : 'Chọn thư mục ảnh trên Máy Mac / SSD để bắt đầu lọc'
                    : 'Không có ảnh nào khớp bộ lọc hiện tại'}
                </span>
                {items.length === 0 && (
                  <div className="flex flex-col items-center gap-2.5">
                    {sourceMode === 'local' && savedSession && !sessionBannerDismissed && (
                      <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#F05A1A]/15 border border-[#F05A1A]/50 shadow-lg max-w-lg">
                        <button
                          type="button"
                          onClick={() => void handleRestoreSavedSession()}
                          className="text-left text-xs font-extrabold text-orange-100 hover:text-white transition truncate"
                          title={`Khôi phục thư mục ${savedSession.dirPath} và nhảy thẳng về tấm ${savedSession.activeIndex + 1}/${savedSession.totalPhotos}`}
                        >
                          ▶ Tiếp tục phiên lọc dở: {savedSession.folderName} (tấm{' '}
                          {(savedSession.activeIndex + 1).toLocaleString('vi-VN')}/
                          {Math.max(savedSession.totalPhotos, savedSession.activeIndex + 1).toLocaleString('vi-VN')})
                        </button>
                        <button
                          type="button"
                          onClick={() => setSessionBannerDismissed(true)}
                          title="Đóng gợi ý phiên trước"
                          className="p-0.5 rounded hover:bg-white/10 text-orange-300 hover:text-white shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => (sourceMode === 'drive' ? setDrivePickerOpen(true) : void handlePickLocalFolder())}
                      className="px-4 py-2 rounded-xl bg-[#F05A1A] hover:bg-orange-500 text-white text-xs font-bold"
                    >
                      {sourceMode === 'drive' ? '☁ Chọn thư mục Google Drive' : '📂 Chọn thư mục trên máy'}
                    </button>
                  </div>
                )}
              </div>
            ) : viewMode === 'grid' ? (
              /* CHẾ ĐỘ LƯỚI (G) — Chỉnh cỡ động + Kéo thả native sang Lightroom/Finder + Chuột phải */
              <div className="w-full h-full overflow-y-auto p-3">
                <div
                  className="grid gap-2.5"
                  style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${gridTileSize}px, 1fr))` }}
                >
                  {filteredItems.map((it, idx) => {
                    const thumb =
                      sourceMode === 'local'
                        ? buildCullProtocolUrl(it, 'thumb')
                        : thumbCacheRef.current.get(it.path) || loupeCacheRef.current.get(it.path);
                    const isActive = idx === activeIndex;
                    const labelObj = LABEL_COLORS.find((c) => c.label === it.label);
                    const effDefect = defectsByPath.get(it.path);
                    const isBlurry = Boolean(effDefect?.isBlurry);
                    const isBlink = Boolean(effDefect?.isClosedEyes);
                    const isBadExp = Boolean(effDefect?.isBadExposure);

                    const borderClass = isActive
                      ? 'border-[#F05A1A] ring-2 ring-[#F05A1A]/60'
                      : it.flag === 'pick'
                        ? 'border-emerald-500/80'
                        : it.flag === 'reject'
                          ? 'border-red-500/70'
                          : it.rating > 0
                            ? 'border-orange-500/60'
                            : 'border-white/[0.08] hover:border-white/25';

                    return (
                      <div
                        key={it.path}
                        draggable={sourceMode === 'local'}
                        onDragStart={(e) => handleStartNativeDrag(e, [it.path])}
                        onContextMenu={(e) => openPhotoContextMenu(e, it)}
                        onClick={() => setActiveIndex(idx)}
                        onDoubleClick={() => {
                          setActiveIndex(idx);
                          setViewMode('loupe');
                        }}
                        className={`group rounded-lg overflow-hidden bg-[#121215] border-2 cursor-pointer transition ${borderClass}`}
                      >
                        <div className="relative aspect-[3/2] bg-[#09090b] overflow-hidden">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={it.name}
                              style={sourceMode === 'local' ? undefined : orientationThumbStyle(it.orientation)}
                              className={`w-full h-full object-contain bg-[#09090b] ${it.flag === 'reject' ? 'opacity-35 grayscale' : ''}`}
                              draggable={false}
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-600 font-mono">
                              {it.ext.toUpperCase()}
                            </div>
                          )}

                          <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
                            {it.flag === 'pick' && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-[9px] font-bold text-white">P</span>
                            )}
                            {it.flag === 'reject' && (
                              <span className="px-1.5 py-0.5 rounded bg-red-600 text-[9px] font-bold text-white">✕</span>
                            )}
                            {smartStacks.aiBadgeByPath.get(it.path) === 'pick' && (
                              <span className="px-1.5 py-0.5 rounded bg-[#F05A1A] text-white text-[8.5px] font-extrabold shadow" title="★ AI chọn (tốt nhất nhóm)">
                                ★ AI chọn
                              </span>
                            )}
                            {smartStacks.aiBadgeByPath.get(it.path) === 'suggest' && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-500 text-white text-[8.5px] font-extrabold shadow" title="AI đề xuất">
                                AI đề xuất
                              </span>
                            )}
                            {smartStacks.stackByPath.get(it.path) && (
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  const stk = smartStacks.stackByPath.get(it.path);
                                  if (!stk) return;
                                  setActiveStackId((prev) => (prev === stk.stackId ? null : stk.stackId));
                                  setActiveIndex(0);
                                }}
                                title="Bấm để mở xem tất cả các tấm trong cụm chụp giống nhau này"
                                className="px-1 py-0.5 rounded bg-black/80 hover:bg-[#F05A1A] text-orange-200 hover:text-white text-[8.5px] font-mono font-bold border border-orange-500/40"
                              >
                                {smartStacks.stackByPath.get(it.path)!.orderIndex}/{smartStacks.stackByPath.get(it.path)!.size}
                              </button>
                            )}
                          </div>

                          {(isBlurry || isBlink || isBadExp) && (
                            <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
                              {isBlink && (
                                <span className="px-1 py-0.5 rounded bg-amber-500/95 text-black text-[9px] font-extrabold">😑</span>
                              )}
                              {(isBlurry || isBadExp) && (
                                <span className="px-1 py-0.5 rounded bg-red-500/90 text-white text-[9px] font-extrabold">⚠</span>
                              )}
                            </div>
                          )}

                          {labelObj && (
                            <span className={`absolute bottom-1.5 right-1.5 w-2.5 h-2.5 rounded-full ${labelObj.bg} ring-1 ring-black`} />
                          )}
                        </div>
                        <div className="px-2 py-1.5 flex items-center justify-between gap-1 text-[11px]">
                          <span className="truncate text-zinc-300 font-medium">{it.name}</span>
                          {it.rating > 0 && <span className="text-[#F05A1A] font-bold shrink-0">{it.rating}★</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : viewMode === 'compare' && compareSubMode === 'faces' && activeItem ? (
              /* v2.5.15: MA TRẬN SO SÁNH KHUÔN MẶT (So sánh -> Khuôn mặt) */
              (() => {
                const activeStack = smartStacks.stackByPath.get(activeItem.path);
                let faceGroupItems: CullItem[] = [];
                if (activeStack && activeStack.members.length >= 2) {
                  faceGroupItems = activeStack.members
                    .map((p) => itemsByPath.get(p))
                    .filter((x): x is CullItem => Boolean(x));
                } else {
                  const start = Math.max(0, activeIndex - 1);
                  faceGroupItems = filteredItems.slice(start, start + 6);
                }
                return (
                  <FaceMatrixCompareView
                    groupItems={faceGroupItems}
                    activePath={activeItem.path}
                    aiMap={aiMap}
                    getThumbUrl={(it) => getThumbByPath(it.path) || (sourceMode === 'local' ? buildCullProtocolUrl(it, 'thumb') : '')}
                    getPreviewUrl={(it) => (sourceMode === 'local' ? buildCullProtocolUrl(it, 'fit') : getThumbByPath(it.path) || '')}
                    onPick={(it) => patchItem(it, { flag: it.flag === 'pick' ? 'none' : 'pick', rating: it.flag === 'pick' ? it.rating : it.rating || pickStar })}
                    onReject={(it) => patchItem(it, { flag: it.flag === 'reject' ? 'none' : 'reject' })}
                    onSelectColumn={(it) => {
                      const idx = filteredItems.findIndex((x) => x.path === it.path);
                      if (idx >= 0) setActiveIndex(idx);
                      setCompareSubMode('full');
                      resetZoom();
                    }}
                  />
                );
              })()
            ) : viewMode === 'compare' && compareItem ? (
              /* CHẾ ĐỘ SO SÁNH 2 ẢNH (C) — ZOOM SÂU TỚI 800% + CLICK-AND-DRAG PAN ĐỒNG BỘ */
              <div
                style={{ contain: 'strict', isolation: 'isolate' }}
                className="w-full h-full grid grid-cols-2 gap-2 p-2.5 relative"
                onWheel={handleStageWheel}
              >
                {/* v2.5.19: Nút Zoom thu gọn có thể mở / đóng dãy Fit..800% */}
                <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[#121215]/92 border border-white/[0.12] text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => setZoomMenuOpen((v) => !v)}
                    title="Bấm để mở / đóng dãy chọn nhanh mức Zoom"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold transition ${
                      zoomMenuOpen || zoomed ? 'bg-[#F05A1A] text-white' : 'text-zinc-200 hover:text-white'
                    }`}
                  >
                    🔍 {formatZoomBadge(zoomScale)}
                    <ChevronDown className={`w-3 h-3 transition-transform ${zoomMenuOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {zoomMenuOpen &&
                    ZOOM_PRESETS.map((z) => {
                      const active = Math.abs(zoomScale - z.scale) < 0.12;
                      return (
                        <button
                          key={z.label}
                          type="button"
                          onClick={() => {
                            applyZoomLevel(z.scale, undefined, undefined, undefined, true, true);
                            setZoomMenuOpen(false);
                          }}
                          className={`px-2 py-0.5 rounded-full font-bold transition ${
                            active ? 'bg-[#F05A1A] text-white' : 'text-zinc-300 hover:text-white'
                          }`}
                        >
                          {z.label}
                        </button>
                      );
                    })}
                  <button
                    type="button"
                    onClick={() => setSyncComparePan((v) => !v)}
                    className={`ml-0.5 px-2 py-0.5 rounded-full font-bold inline-flex items-center gap-1 transition ${
                      syncComparePan ? 'bg-emerald-600/90 text-white' : 'bg-zinc-800 text-zinc-300 hover:text-white'
                    }`}
                    title="Bật/tắt Khóa đồng bộ Zoom & Pan 1:1 giữa 2 ảnh"
                  >
                    <Link2 className="w-3 h-3" /> {syncComparePan ? 'Đã khóa' : 'Rời'}
                  </button>
                </div>
                {[
                  { item: activeItem, url: activeUrl, side: 'left' as const, title: 'TRÁI · ĐANG CHỌN', offset: panOffset },
                  {
                    item: compareItem,
                    url: compareUrl,
                    side: 'right' as const,
                    title: 'PHẢI · SO SÁNH',
                    offset: syncComparePan ? panOffset : rightPanOffset,
                  },
                ].map(({ item, url, side, title, offset }) => (
                  <div
                    key={side}
                    onContextMenu={(e) => openPhotoContextMenu(e, item)}
                    onPointerDown={(e) => handleZoomPointerDown(e, side)}
                    onPointerMove={handleZoomPointerMove}
                    onPointerUp={(e) => handleZoomPointerUp(e, Boolean(url))}
                    className={`relative flex items-center justify-center bg-black rounded-xl overflow-hidden border transition ${
                      item.flag === 'pick'
                        ? 'border-emerald-500/70'
                        : item.flag === 'reject'
                          ? 'border-red-500/60'
                          : 'border-white/[0.1]'
                    } ${zoomed ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'}`}
                  >
                    <div className="absolute top-2.5 left-2.5 right-2.5 z-10 flex items-center justify-between gap-2 pointer-events-none">
                      <span className="px-2.5 py-1 rounded-lg bg-black/80 border border-white/15 text-[11px] font-bold text-orange-300 truncate pointer-events-auto">
                        {title} · {item.name}
                        {bestInBurstSet.has(item.path) ? ' ⭐' : ''}
                      </span>
                      {side === 'right' && (
                        <div className="flex items-center gap-1 pointer-events-auto">
                          <button
                            type="button"
                            onClick={() => setCompareOffset((o) => Math.max(-activeIndex, o - 1))}
                            className="p-1 rounded-md bg-black/80 hover:bg-zinc-800 border border-white/15 text-zinc-200"
                            title="Đổi ảnh so sánh trước ([)"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setCompareOffset((o) => Math.min(filteredItems.length - 1 - activeIndex, o + 1))}
                            className="p-1 rounded-md bg-black/80 hover:bg-zinc-800 border border-white/15 text-zinc-200"
                            title="Đổi ảnh so sánh kế tiếp (])"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {url ? (
                      <RetinaLoupeCanvas
                        photoKey={item.path}
                        thumbSrc={
                          sourceMode === 'local'
                            ? buildCullProtocolUrl(item, 'thumb')
                            : thumbCacheRef.current.get(item.path)
                        }
                        fitSrc={side === 'left' ? activeFitSrc : compareFitSrc}
                        fullSrc={side === 'left' ? activeFullSrc : compareFullSrc}
                        getPreloadedImage={getPreloadedLoupeImage}
                        fullResTick={fullResTick}
                        alt={item.name}
                        zoom={zoomScale}
                        panX={offset.x}
                        panY={offset.y}
                        animated={zoomAnimated && !isDragging}
                        orientation={item.orientation}
                        applyOrientation={sourceMode !== 'local'}
                        preset={null}
                        intensity={1}
                        bypass={false}
                        rejected={item.flag === 'reject'}
                        focusPoint={exifMap[item.path]?.focusPoint ?? null}
                        showFocusPoint={showFocusPoint}
                        preserveZoomOnSwitch={true}
                        onLoadError={() => void handleSelfHealLoupe(item)}
                      />
                    ) : (
                      <Loader2 className="w-6 h-6 animate-spin text-[#F05A1A]" />
                    )}

                    <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-10 px-3 py-1 rounded-full bg-black/85 border border-white/15 flex items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          const nextFlag = item.flag === 'pick' ? 'none' : 'pick';
                          patchItem(item, nextFlag === 'pick' && pickStar > 0 ? { flag: nextFlag, rating: pickStar } : { flag: nextFlag });
                        }}
                        className={`px-2 py-0.5 rounded-full font-bold transition ${
                          item.flag === 'pick'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-zinc-800 hover:bg-emerald-600/40 text-zinc-200'
                        }`}
                      >
                        {item.flag === 'pick' ? '✓ Đã chọn' : 'Chọn tấm này'}
                      </button>
                      <button
                        type="button"
                        onClick={() => patchItem(item, { flag: item.flag === 'reject' ? 'none' : 'reject' })}
                        className={`px-2 py-0.5 rounded-full font-bold transition ${
                          item.flag === 'reject' ? 'bg-red-600 text-white' : 'bg-zinc-800 hover:bg-red-600/40 text-zinc-300'
                        }`}
                      >
                        Loại
                      </button>
                      <div className="flex items-center gap-0.5">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button key={n} type="button" onClick={() => patchItem(item, { rating: item.rating === n ? 0 : n })}>
                            <Star
                              className={`w-3 h-3 ${item.rating >= n ? 'text-[#F05A1A] fill-[#F05A1A]' : 'text-zinc-600'}`}
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              /* CHẾ ĐỘ XEM LỚN (E) — ZOOM SÂU TỚI 800% + CÁCH LY LAYER (contain: strict) + WEBGL PRESET 60FPS */
              <div
                style={{ contain: 'strict', isolation: 'isolate' }}
                className={`w-full h-full relative flex items-center justify-center overflow-hidden ${
                  zoomed ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
                }`}
                onContextMenu={(e) => activeItem && openPhotoContextMenu(e, activeItem)}
                onWheel={handleStageWheel}
                onPointerDown={(e) => handleZoomPointerDown(e, 'main')}
                onPointerMove={handleZoomPointerMove}
                onPointerUp={(e) => handleZoomPointerUp(e, Boolean(activeUrl))}
              >
                {/* v2.5.28: Khi ở Full màn hình (F), dịch cụm nút sang phải 84px để không đè lên 3 nút đèn giao thông macOS 🔴🟡🟢 */}
                <div className={`absolute top-3 ${fullscreen ? 'left-[84px]' : 'left-3'} z-20 flex items-center gap-1.5`}>
                  <div className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#121215]/92 border border-white/[0.12] text-[10.5px] shadow-lg">
                    <button
                      type="button"
                      onClick={() => setZoomMenuOpen((v) => !v)}
                      title="Bấm để mở / đóng dãy chọn nhanh mức Zoom (cuộn chuột hoặc click ảnh để zoom như cũ)"
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold transition ${
                        zoomMenuOpen || zoomed ? 'bg-[#F05A1A] text-white' : 'text-zinc-200 hover:text-white'
                      }`}
                    >
                      🔍 <span ref={zoomBadgeRef}>{formatZoomBadge(zoomScale)}</span>
                      <ChevronDown className={`w-3 h-3 transition-transform ${zoomMenuOpen ? 'rotate-180' : ''}`} />
                    </button>
                    {zoomMenuOpen &&
                      ZOOM_PRESETS.map((z) => {
                        const active = Math.abs(zoomScale - z.scale) < 0.12;
                        return (
                          <button
                            key={z.label}
                            type="button"
                            onClick={() => {
                              applyZoomLevel(z.scale, undefined, undefined, undefined, true, true);
                              setZoomMenuOpen(false);
                            }}
                            className={`px-2 py-0.5 rounded-full font-bold transition ${
                              active ? 'bg-[#F05A1A] text-white' : 'text-zinc-300 hover:text-white'
                            }`}
                          >
                            {z.label}
                          </button>
                        );
                      })}
                    {((sourceMode === 'drive' && activeUrl && !activeLoupeReady) || zoomHdLoading) && (
                      <span className="px-1.5 py-0.5 rounded-full bg-orange-500/20 text-orange-200 text-[9.5px] font-bold">
                        HD…
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowAiOverlay((v) => !v)}
                    title="Bật/tắt vẽ khung AI nhận diện chủ thể chính, điểm nét, trạng thái mắt & khách nền bị bỏ qua"
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[10.5px] font-bold shadow-lg transition ${
                      showAiOverlay
                        ? 'bg-[#F05A1A] border-orange-400 text-white'
                        : 'bg-[#121215]/92 border-white/[0.12] text-zinc-300 hover:text-white'
                    }`}
                  >
                    <Eye className="w-3 h-3" /> Khung AI
                  </button>
                  <button
                    type="button"
                    onClick={toggleShowFocusPoint}
                    title="Bật/tắt hiển thị Điểm lấy nét AF của máy Sony (Shift+F)"
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[10.5px] font-bold shadow-lg transition ${
                      showFocusPoint
                        ? 'bg-[#EF4444] border-red-400 text-white'
                        : 'bg-[#121215]/92 border-white/[0.12] text-zinc-300 hover:text-white'
                    }`}
                  >
                    🎯 Điểm nét
                  </button>
                  <button
                    type="button"
                    onClick={toggleShowAiReason}
                    title="Bật/tắt nhãn giải thích lý do AI báo lỗi cho ảnh đang xem"
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[10.5px] font-bold shadow-lg transition ${
                      showAiReason
                        ? 'bg-[#F05A1A] border-orange-400 text-white'
                        : 'bg-[#121215]/92 border-white/[0.12] text-zinc-300 hover:text-white'
                    }`}
                  >
                    💬 Lý do AI
                  </button>
                  <button
                    type="button"
                    onClick={toggleShowHistogram}
                    title="Bật/tắt biểu đồ Histogram RGB/Luma (0ms khi tắt)"
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-full border text-[10.5px] font-bold shadow-lg transition ${
                      showHistogram
                        ? 'bg-[#F05A1A] border-orange-400 text-white'
                        : 'bg-[#121215]/92 border-white/[0.12] text-zinc-300 hover:text-white'
                    }`}
                  >
                    📊
                  </button>
                </div>
                {/* v2.2.0: Retina Canvas cố định + Monotonic Tier (1<2<3) + Pre-warm Full-Res RAM -> 0ms nét căng! */}
                {(() => {
                  const appliedStraighten = straightenByPath[activeItem.path] ?? 0;
                  const rad = (Math.abs(appliedStraighten) * Math.PI) / 180;
                  const autoCropScale = Math.abs(appliedStraighten) >= 0.05 ? Math.cos(rad) + Math.sin(rad) * 1.52 : 1;

                  return (
                <div className="relative w-full h-full min-w-0 min-h-0 overflow-hidden pointer-events-none">
                  <div
                    className="w-full h-full"
                    style={
                      Math.abs(appliedStraighten) >= 0.05
                        ? {
                            transform: `rotate(${appliedStraighten}deg) scale(${autoCropScale.toFixed(4)})`,
                            transition: 'transform 180ms ease-out',
                          }
                        : undefined
                    }
                  >
                  <RetinaLoupeCanvas
                    ref={loupeCanvasRef}
                    photoKey={activeItem.path}
                    thumbSrc={activeThumbFallback}
                    fitSrc={activeFitSrc}
                    fullSrc={activeFullSrc}
                    getPreloadedImage={getPreloadedLoupeImage}
                    fullResTick={fullResTick}
                    alt={activeItem.name}
                    zoom={zoomScale}
                    panX={panOffset.x}
                    panY={panOffset.y}
                    animated={zoomAnimated && !isDragging}
                    orientation={activeItem.orientation}
                    applyOrientation={sourceMode !== 'local'}
                    preset={null}
                    intensity={1}
                    bypass={false}
                    rejected={activeItem.flag === 'reject'}
                    focusPoint={activeExif?.focusPoint ?? null}
                    showFocusPoint={showFocusPoint}
                    onLoadError={() => void handleSelfHealLoupe(activeItem)}
                    onUpgradeLoadingChange={setZoomHdLoading}
                  />
                  </div>
                  {!activeUrl && (
                    <div className="absolute bottom-14 left-1/2 -translate-x-1/2 z-10 px-3 py-1 rounded-full bg-black/75 border border-white/15 flex items-center gap-1.5 text-[11px] text-zinc-300">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F05A1A]" />
                      <span>Đang tải {activeItem.name}…</span>
                    </div>
                  )}
                  {showAiOverlay && activeAi?.overlayBoxes && activeAi.overlayBoxes.length > 0 && (
                    <div
                      style={buildZoomStyle(activeItem.orientation, panOffset)}
                      className="absolute inset-0 pointer-events-none z-10"
                    >
                      {activeAi.overlayBoxes.map((box, bi) => {
                        const isBg = box.kind === 'bg_ignored';
                        const isClosed = Boolean(box.eyesClosed);
                        const boxCls = isBg
                          ? 'border-2 border-dashed border-zinc-400/75 bg-zinc-900/15'
                          : isClosed
                            ? 'border-2 border-amber-400 bg-amber-400/10'
                            : box.kind === 'primary_face'
                              ? 'border-2 border-[#F05A1A] bg-orange-500/5'
                              : 'border-2 border-emerald-400 bg-emerald-400/5';
                        return (
                          <div
                            key={bi}
                            style={{ left: `${box.x}%`, top: `${box.y}%`, width: `${box.w}%`, height: `${box.h}%` }}
                            className={`absolute rounded-md ${boxCls}`}
                          >
                            <span
                              className={`absolute -top-5 left-0 px-1.5 py-0.5 rounded text-[9.5px] font-bold whitespace-nowrap shadow ${
                                isBg
                                  ? 'bg-zinc-800/90 text-zinc-300'
                                  : isClosed
                                    ? 'bg-amber-400 text-black'
                                    : 'bg-[#F05A1A] text-white'
                              }`}
                            >
                              {box.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                  );
                })()}

                {/* Huy hiệu AI chọn / AI đề xuất + Hợp gu + Preset gốc góc trên phải */}
                <div className="absolute top-3 right-3 z-10 flex items-center gap-1.5 flex-wrap justify-end pointer-events-none">
                  {smartStacks.aiBadgeByPath.get(activeItem.path) === 'pick' && (
                    <span className="px-2.5 py-1 rounded-full bg-[#F05A1A] text-white text-xs font-extrabold shadow">
                      ★ AI chọn
                    </span>
                  )}
                  {smartStacks.aiBadgeByPath.get(activeItem.path) === 'suggest' && (
                    <span className="px-2.5 py-1 rounded-full bg-sky-500 text-white text-xs font-extrabold shadow">
                      AI đề xuất
                    </span>
                  )}
                  {smartStacks.tasteScoreByPath.get(activeItem.path) !== undefined && (
                    <span className="px-2.5 py-1 rounded-full bg-[#121215]/92 border border-orange-400/50 text-orange-200 text-xs font-bold">
                      ✨ Hợp gu: {smartStacks.tasteScoreByPath.get(activeItem.path)}%
                    </span>
                  )}
                  {bestInBurstSet.has(activeItem.path) && (
                    <span className="px-2.5 py-1 rounded-full bg-amber-400/90 text-black text-xs font-extrabold shadow">
                      ⭐ Tốt nhất nhóm
                    </span>
                  )}
                  {(() => {
                    const eff = defectsByPath.get(activeItem.path);
                    if (!eff || eff.blurType === 'none') return null;
                    const bt = eff.blurType;
                    const label =
                      bt === 'backdrop_focus'
                        ? 'Out nét (Nét nhầm nền)'
                        : bt === 'motion_blur'
                          ? 'Rung / Nhòe'
                          : 'Out nét';
                    return (
                      <span className="px-2.5 py-1 rounded-full bg-[#241214]/95 border border-red-400/60 text-red-100 text-xs font-semibold inline-flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" /> {label} ({Math.round(activeAi?.sharpnessScore || 0)})
                      </span>
                    );
                  })()}
                  {defectsByPath.get(activeItem.path)?.isClosedEyes && (
                    <span className="px-2.5 py-1 rounded-full bg-[#221a10]/95 border border-amber-400/60 text-amber-100 text-xs font-semibold inline-flex items-center gap-1">
                      <EyeOff className="w-3.5 h-3.5" /> Nhắm mắt
                    </span>
                  )}
                  {defectsByPath.get(activeItem.path)?.isBadExposure && activeAi && activeAi.exposureIssue !== 'none' && (
                    <span className="px-2.5 py-1 rounded-full bg-[#221e10]/95 border border-yellow-400/60 text-yellow-100 text-xs font-semibold inline-flex items-center gap-1">
                      <Sun className="w-3.5 h-3.5" />
                      {activeAi.exposureIssue === 'underexposed' ? 'Quá tối' : 'Cháy sáng'}
                    </span>
                  )}
                </div>

                {/* v2.4.0: Mini Histogram RGB/Luma (chỉ mount khi bật nút 📊 -> 0ms khi tắt) */}
                {showHistogram && <MiniHistogram imageUrl={activeThumbFallback} />}

                {/* v2.4.0: Nhãn giải thích rõ "Lý do AI báo lỗi" (chỉ hiện khi bật 💬 Lý do AI và ảnh có lỗi) */}
                {showAiReason && (() => {
                  const reasons = buildAiRejectReasons(activeAi ?? undefined, defectsByPath.get(activeItem.path), activeExif);
                  if (reasons.length === 0) return null;
                  return (
                    <div
                      className="absolute top-12 left-3 z-20 px-3 py-1 rounded-full text-[11px] font-bold text-amber-100 shadow-lg pointer-events-none"
                      style={{
                        backgroundColor: 'rgba(24, 18, 16, 0.92)',
                        border: '1px solid rgba(240, 90, 26, 0.55)',
                      }}
                    >
                      💬 {reasons.join(' · ')}
                    </div>
                  );
                })()}

                {/* Floating HUD đậm nét (v2.5.16: gom thanh Cân thẳng + thanh tên file vào chung 1 flex stack -> tuyệt đối không đè chữ!) */}
                {!fullscreen && (() => {
                  const appliedStraighten = straightenByPath[activeItem.path] ?? 0;
                  const suggestedHorizon = horizonByPath[activeItem.path] ?? activeAi?.horizonAngleDeg;
                  const showHorizonPill =
                    !zoomed &&
                    (Math.abs(appliedStraighten) >= 0.05 ||
                      (typeof suggestedHorizon === 'number' && Math.abs(suggestedHorizon) >= 0.4 && Math.abs(suggestedHorizon) <= 8.0));
                  const displayDeg =
                    Math.abs(appliedStraighten) >= 0.05
                      ? appliedStraighten
                      : typeof suggestedHorizon === 'number'
                        ? Math.round(-suggestedHorizon * 10) / 10
                        : 0;
                  return (
                    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 pointer-events-none">
                      {showHorizonPill && (
                        <div className="pointer-events-auto inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#121215]/92 border border-white/15 shadow-xl text-xs whitespace-nowrap">
                          {Math.abs(appliedStraighten) >= 0.05 ? (
                            <>
                              <span className="font-semibold text-emerald-300">
                                ✓ Đã cân thẳng {displayDeg > 0 ? `+${displayDeg.toFixed(1)}` : displayDeg.toFixed(1)}°
                              </span>
                              <button
                                type="button"
                                disabled={straightenBusy}
                                onClick={() => void handleToggleStraighten()}
                                className="px-2.5 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-zinc-100 font-bold transition"
                              >
                                Hoàn tác (N)
                              </button>
                            </>
                          ) : (
                            <>
                              <span className="font-semibold text-zinc-200">
                                📐 Cân thẳng tự động: {displayDeg > 0 ? `+${displayDeg.toFixed(1)}` : displayDeg.toFixed(1)}°
                              </span>
                              <button
                                type="button"
                                disabled={straightenBusy}
                                onClick={() => void handleToggleStraighten()}
                                className="px-2.5 py-0.5 rounded-full bg-[#F05A1A] hover:bg-orange-500 text-white font-extrabold transition"
                              >
                                Cân thẳng (N)
                              </button>
                            </>
                          )}
                        </div>
                      )}
                      <div
                        style={{
                          background: 'rgba(18, 18, 21, 0.92)',
                          border: '1px solid rgba(255, 255, 255, 0.08)',
                        }}
                        className="pointer-events-auto px-4 py-1.5 rounded-full flex items-center gap-3 text-xs shadow-2xl whitespace-nowrap"
                      >
                    <span className="font-mono text-zinc-300 font-semibold">
                      {activeIndex + 1}/{filteredItems.length}
                    </span>
                    <span className="font-bold text-white">{activeItem.name}</span>
                    <div className="flex items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => patchActive({ rating: activeItem.rating === n ? 0 : n })}
                          className="p-0.5"
                        >
                          <Star
                            className={`w-3.5 h-3.5 ${
                              activeItem.rating >= n ? 'text-[#F05A1A] fill-[#F05A1A]' : 'text-zinc-600'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const nextFlag = activeItem.flag === 'pick' ? 'none' : 'pick';
                        patchActive(nextFlag === 'pick' && pickStar > 0 ? { flag: nextFlag, rating: pickStar } : { flag: nextFlag });
                      }}
                      className={`p-1 rounded ${
                        activeItem.flag === 'pick' ? 'bg-emerald-500/25 text-emerald-300' : 'text-zinc-400 hover:text-white'
                      }`}
                      title={`Chọn (P${pickStar > 0 ? ` = ${pickStar}★` : ''})`}
                    >
                      <Flag className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => patchActive({ flag: activeItem.flag === 'reject' ? 'none' : 'reject' })}
                      className={`p-1 rounded ${
                        activeItem.flag === 'reject' ? 'bg-red-500/25 text-red-300' : 'text-zinc-400 hover:text-white'
                      }`}
                      title="Loại (X)"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                    <div className="flex items-center gap-1">
                      {LABEL_COLORS.map((c) => (
                        <button
                          key={c.label}
                          type="button"
                          onClick={() => patchActive({ label: activeItem.label === c.label ? null : c.label })}
                          title={`${c.vi} (${c.key})`}
                          className={`w-3 h-3 rounded-full ${c.bg} ${
                            activeItem.label === c.label ? 'ring-2 ring-white scale-110' : 'opacity-40 hover:opacity-85'
                          }`}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        zoomed
                          ? resetZoom(true)
                          : applyZoomLevel(preferredZoom >= 1.2 ? preferredZoom : DEFAULT_CLICK_ZOOM, undefined, undefined, undefined, false, true)
                      }
                      className="text-zinc-300 hover:text-white"
                      title="Zoom / Fit (Z / Space, +/- hoặc cuộn chuột tới 800%)"
                    >
                      {zoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
                  );
                })()}
              </div>
            )}
          </div>

          {/* DẢI FILMSTRIP (hiện ở Xem lớn & So sánh — có thanh kéo đổi chiều cao 64–160px + thanh cuộn cam nổi bật) */}
          {!fullscreen && viewMode !== 'grid' && (
            <div className="relative shrink-0 bg-[#121215] border-t border-white/[0.08]">
              {/* Thanh kéo viền trên để đổi chiều cao Filmstrip (64px–160px) */}
              <div
                onMouseDown={handleStartFilmstripResize}
                title="Kéo lên/xuống để thay đổi chiều cao dải Filmstrip"
                className="h-1.5 w-full cursor-row-resize hover:bg-[#F05A1A]/50 transition-colors flex items-center justify-center group"
              >
                <span className="w-10 h-0.5 rounded-full bg-zinc-700 group-hover:bg-[#F05A1A] transition-colors" />
              </div>

              {/* Nút - / + nhỏ chỉnh nhanh chiều cao Filmstrip ở góc phải */}
              <div className="absolute top-1 right-2 z-10 inline-flex items-center gap-0.5 rounded bg-[#09090b]/90 border border-white/[0.1] px-1 py-0.5">
                <button
                  type="button"
                  onClick={() => updateFilmstripHeight(filmstripHeight - 16)}
                  title="Thu thấp Filmstrip"
                  className="p-0.5 text-zinc-400 hover:text-white"
                >
                  <Minus className="w-2.5 h-2.5" />
                </button>
                <button
                  type="button"
                  onClick={() => updateFilmstripHeight(filmstripHeight + 16)}
                  title="Tăng chiều cao Filmstrip"
                  className="p-0.5 text-zinc-400 hover:text-white"
                >
                  <Plus className="w-2.5 h-2.5" />
                </button>
              </div>

              {/* Dòng trạng thái gọn mép trên Filmstrip: 89 / 1510 · Nhóm liên tiếp 7 tấm · 2 ✓ */}
              <div className="px-3 pt-0.5 flex items-center justify-between text-[10.5px] text-zinc-400 pr-16">
                <span className="font-mono font-semibold truncate">
                  {filteredItems.length > 0 ? `${activeIndex + 1} / ${filteredItems.length}` : '0 / 0'}
                  {(() => {
                    const stk = activeItem ? smartStacks.stackByPath.get(activeItem.path) : undefined;
                    if (!stk) return ' · Ảnh đơn';
                    const pickedInStk = stk.members.filter((p) => {
                      const m = itemsByPath.get(p);
                      return m ? isItemSelected(m) : false;
                    }).length;
                    return ` · Nhóm liên tiếp ${stk.size} tấm · ${pickedInStk} ✓`;
                  })()}
                </span>
                {activeStackId && (
                  <button
                    type="button"
                    onClick={() => setActiveStackId(null)}
                    className="text-[10px] font-bold text-[#F05A1A] hover:underline"
                  >
                    ✕ Thoát lọc nhóm
                  </button>
                )}
              </div>

              <VirtualizedFilmstrip
                items={filteredItems}
                activeIndex={activeIndex}
                compareIndex={viewMode === 'compare' ? compareIndex : -1}
                heightPx={filmstripHeight}
                cacheVersion={cacheVersion}
                getThumb={getThumbByPath}
                aiMap={aiMap}
                sharpnessSensitivity={sharpnessSensitivity}
                smartStacks={smartStacks}
                defectsByPath={defectsByPath}
                canDrag={sourceMode === 'local'}
                onSelectIndex={(i) => {
                  navDirRef.current = i >= activeIndex ? 1 : -1;
                  setActiveIndex(i);
                }}
                onToggleStack={(sid) => {
                  setActiveStackId((prev) => (prev === sid ? null : sid));
                  setActiveIndex(0);
                }}
                onDragStartPath={(e, p) => handleStartNativeDrag(e, [p])}
                onContextMenuItem={(e, it) => openPhotoContextMenu(e, it)}
                onEnsureThumbs={handleEnsureVisibleThumbs}
              />
            </div>
          )}
        </div>

        {/* CỘT DỌC "CÁC ẢNH TRONG CÙNG 1 NHÓM" (~108px) nằm giữa ảnh lớn (Loupe) và cột THÔNG TIN */}
        {!fullscreen && viewMode === 'loupe' && activeItem && smartStacks.stackByPath.get(activeItem.path) && (
          <VerticalGroupStrip
            stack={smartStacks.stackByPath.get(activeItem.path)!}
            totalStacks={smartStacks.stackCount}
            itemsByPath={itemsByPath}
            activePath={activeItem.path}
            getThumb={getThumbByPath}
            aiBadgeByPath={smartStacks.aiBadgeByPath}
            tasteScoreByPath={smartStacks.tasteScoreByPath}
            onSelectPath={(p) => {
              const targetIdx = filteredItems.findIndex((x) => x.path === p);
              if (targetIdx >= 0) {
                setActiveIndex(targetIdx);
                resetZoom();
              }
            }}
            onJumpNextGroup={jumpToNextGroup}
            collapsed={groupStripCollapsed}
            onToggleCollapse={() => setGroupStripCollapsed((v) => !v)}
          />
        )}

        {/* CỘT PHẢI — INSPECTOR v2.5.24: chỉ hiện THÔNG SỐ CHỤP (EXIF) khi bật nút ⓘ Thông tin (I) */}
        {!fullscreen && inspectorOpen && (
          <CullInspectorPanel
            current={deferredActiveItem ?? undefined}
            exif={activeExif}
            exifLoading={exifLoading}
            showExif={true}
            showCtv={false}
            photographer={activePhotographer}
            photographerStore={photographerStore}
            photographerStats={photographerStats}
            onAssignPhotographer={handleAssignPhotographer}
            onSavePhotographersStore={handleSavePhotographersStore}
          />
        )}
      </div>
      )}

      {/* v2.5.16: Chỉ mount AiDeckSuggestorModal khi mở (0ms overhead khi đóng!) */}
      {deckSuggestOpen && (
        <AiDeckSuggestorModal
          open={deckSuggestOpen}
          onClose={() => setDeckSuggestOpen(false)}
          items={items}
          aiMap={aiMap}
          stackByPath={smartStacks.stackByPath}
          getThumbUrl={(it) => getThumbByPath(it.path) || (sourceMode === 'local' ? buildCullProtocolUrl(it, 'thumb') : '')}
          onApplyPicks={(paths) => void handleApplyDeckPicks(paths)}
          canUndo={Boolean(deckUndoSnapshot && deckUndoSnapshot.length > 0)}
          onUndo={() => void handleUndoDeckPicks()}
          onOpenCompareForPath={(p) => {
            const idx = filteredItems.findIndex((x) => x.path === p);
            if (idx >= 0) setActiveIndex(idx);
            setViewMode('compare');
            setCompareSubMode('faces');
          }}
        />
      )}

      {/* Modal Auto Loại (✕) ảnh lỗi an toàn */}
      <AutoRejectModal
        open={autoRejectOpen}
        onClose={() => setAutoRejectOpen(false)}
        countForOptions={(opts) => getAutoRejectTargets(opts).length}
        onApply={(opts) => void handleApplyAutoReject(opts)}
      />

      {/* Modal ⏱ Đồng bộ giờ chụp (Timecode) an toàn qua .xmp */}
      <TimecodeSyncModal
        open={timecodeModalOpen}
        onClose={() => setTimecodeModalOpen(false)}
        anchorPhotoName={activeItem?.name || items[0]?.name || ''}
        anchorTakenAtMs={activeItem?.takenAtMs ?? activeItem?.mtimeMs ?? items[0]?.takenAtMs ?? items[0]?.mtimeMs ?? Date.now()}
        photographerStats={photographerStats}
        totalCount={items.length}
        filteredCount={filteredItems.length}
        busy={timecodeBusy}
        onApplyShift={(opts) => void handleApplyTimecodeShift(opts)}
      />
    </div>
  );
}
