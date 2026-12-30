import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NameDialog, PropertiesDialog, type NamePrompt } from '../components/files/FileDialogs';
import { CardColumn, type CardMode } from '../components/columns/CardColumn';
import { DriveColumn } from '../components/columns/DriveColumn';
import { GoogleDriveColumn } from '../components/columns/GoogleDriveColumn';
const AirExplorerDualPane = lazy(() => import('../components/AirExplorerDualPane').then((m) => ({ default: m.AirExplorerDualPane })));
import { CloudDriveWarningModal, type CloudWarning } from '../components/CloudDriveWarningModal';
import { ConflictModal, type ConflictPrompt } from '../components/ConflictModal';
import { DriveConflictModal, useDriveConflictPrompt } from '../components/DriveConflictModal';
import { BottomPanelSplitter, CopyArrowSplitter } from '../components/layout/Splitters';
import { InfoStrip } from '../components/layout/ColumnParts';
import { PipelineBar } from '../components/PipelineBar';
import { DriveQueuePanel } from '../components/DriveQueuePanel';
import { ClientListFilterModal } from '../components/ClientListFilterModal';
import { DEFAULT_SHOW_FOLDERS, ShowStructureModal } from '../components/ShowStructureModal';
import { TransferRouteInfo, type TransferRouteData } from '../components/TransferRouteInfo';
import { QuickLookModal } from '../components/QuickLookModal';
import { ProToolsModal } from '../components/ProToolsModal';
import { joinPath } from '../lib/paths';
import { useDropZone } from '../hooks/useDropZone';
import type { ListCommand } from '../hooks/useExplorerList';
import { useFolderNav } from '../hooks/useFolderNav';
import { useLatestRef } from '../hooks/useLatestRef';
import { isStringArray, loadSavedJson, saveToStorage, STORAGE_KEYS } from '../lib/storage';
import { buildDateGroups, countExtensions, countMismatchFiles, countSidecarXml, filterCardFiles, sumBytes } from '../lib/cardAnalysis';
import { createDemoCardFiles } from '../lib/demo';
import { DRAG_TYPES } from '../lib/dragData';
import { baseNameOf, folderCopyTarget, isDemoPath, isDriveRoot, isSameOrInside, parentDirOf, trimTrailingSeparators } from '../lib/paths';
import { openContextMenu, type PathMenuActions } from '../lib/globalMenu';
import type { ProgressStore } from '../lib/progressStore';
import { formatElapsedDuration } from '../lib/time';
import {
  calcSpeedMBs,
  CANCELLED,
  detectCloudStorage,
  formatBytes,
  formatDateTime,
  formatErrorMessage,
  parseGoogleDriveFolderId,
  statsOf,
  toShowFolderName,
  type BackupReport,
  type CardIngestRecord,
  type ConflictPolicy,
  type CopyVerifyRequest,
  type CopyVerifySummary,
  type DateFilterMode,
  type DriveCompressPreset,
  type DriveInfo,
  type DriveUploadCompressConfig,
  type FileEntry,
  type PackMode,
  type PendingUploadCheckpoint,
  type ShotDatesEvent,
} from '../types/framebackup';
import { buildDriveUploadCompressConfig, resolveEffectivePackMode, runPackUploadAndReport } from './driveUploadFlow';
import { WorkspaceActionBar } from './WorkspaceActionBar';
import { createWorkspaceMenus } from './workspaceMenus';
import type { CardTab, SharedWorkspace, WorkspaceStatus } from './shared';

const errorText = formatErrorMessage;

interface CardWorkspaceProps {
  tab: CardTab;
  active: boolean;
  /** Số khu vực thẻ đang mở (hiện ô "Thư mục máy" khi có từ 2 thẻ). */
  tabCount: number;
  shared: SharedWorkspace;
  progress: ProgressStore;
  /** Thẻ gợi ý cho khu vực mới (ổ rời chưa có khu vực nào dùng). */
  initialSource?: string;
  /** Thẻ vừa cắm vào máy, giao cho khu vực này (v1.4). */
  cardInsert?: { path: string; seq: number };
  onCamFolderChange: (value: string) => void;
  onStatus: (tabId: string, status: WorkspaceStatus) => void;
}

type ColumnId = 'card' | 'd1' | 'd2';
const COL_NAME: Record<ColumnId, string> = { card: 'Thẻ nhớ', d1: 'Ổ 1', d2: 'Ổ 2' };
/** Tên cột trong menu chuột phải (tiếng Anh). */
const COL_EN: Record<ColumnId, string> = { card: 'Card', d1: 'Drive 1', d2: 'Drive 2' };

interface RunOpts {
  skipStep2?: boolean;
  /** Ghi đè thư mục Ổ 1 / Ổ 2 trong báo cáo (vd. khi upload trực tiếp từ Ổ 2). */
  reportDrive1Dir?: string;
  reportDrive2Dir?: string;
  card?: CardIngestRecord;
  notes?: string[];
  allowPowerAction?: boolean;
  packMode?: PackMode;
  compressConfig?: DriveUploadCompressConfig;
  skippedOldFiles?: number;
  keptMismatchFiles?: number;
}

/** 1 khu vực làm việc cho 1 thẻ nhớ: 4 cột Thẻ ➔ Ổ 1 ➔ Ổ 2 ➔ Drive + thanh tiến trình riêng. */
/** Nơi ổ ảo anh đã bấm "Tôi hiểu" trong lần mở app này (dùng chung mọi tab thẻ). */
const cloudWarningAcked = new Set<string>();

export function CardWorkspace({ tab, active, tabCount: _tabCount, shared, progress, initialSource, cardInsert, onCamFolderChange, onStatus }: CardWorkspaceProps) {
  const jobId = tab.id;
  const { showToast, layout } = shared;

  const [cardPath, setCardPath] = useState('');
  const [cardFiles, setCardFiles] = useState<FileEntry[]>([]);
  const [cardScanning, setCardScanning] = useState(false);
  const [cardMode, setCardMode] = useState<CardMode>('ingest');
  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>('all');
  const [alertDismissed, setAlertDismissed] = useState(false);
  const [quickExtFilter, setQuickExtFilter] = useState<string>('all');

  const [drive1Files, setDrive1Files] = useState<FileEntry[]>([]);
  const [drive2Files, setDrive2Files] = useState<FileEntry[]>([]);
  /** Đọc ngày chụp ngầm: đã đọc / tổng (null = xong hoặc không cần). */
  const [shotDateProgress, setShotDateProgress] = useState<{ done: number; total: number } | null>(null);
  /** "Clipboard" của app: Sao chép ở 1 cột rồi Dán ở cột khác (chép có verify). */
  const [clip, setClip] = useState<{ from: ColumnId; paths: string[] } | null>(null);
  const [namePrompt, setNamePrompt] = useState<NamePrompt | null>(null);
  const [propsPath, setPropsPath] = useState<string | null>(null);

  const [cardSelected, setCardSelected] = useState<Set<string>>(new Set());
  const [d1Selected, setD1Selected] = useState<Set<string>>(new Set());
  const [d2Selected, setD2Selected] = useState<Set<string>>(new Set());
  const { driveConflictPrompt, askDriveConflicts, handleDriveConflictDecide } = useDriveConflictPrompt();
  const [driveCompressPreset, setDriveCompressPreset] = useState<DriveCompressPreset>(() => {
    try {
      const saved = localStorage.getItem('tahy_drive_compress_preset');
      if (
        saved === 'photo-4k' ||
        saved === 'photo-2k' ||
        saved === 'photo-orig' ||
        saved === 'photo-video' ||
        saved === 'archive'
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return 'photo-4k';
  });
  const handleDriveCompressPresetChange = (next: DriveCompressPreset) => {
    setDriveCompressPreset(next);
    try {
      localStorage.setItem('tahy_drive_compress_preset', next);
    } catch {
      // ignore
    }
  };

  const [conflictPrompt, setConflictPrompt] = useState<ConflictPrompt | null>(null);
  const conflictResolverRef = useRef<((policy: ConflictPolicy | null) => void) | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [waitingSlot, setWaitingSlot] = useState(false);
  const [watching, setWatching] = useState(false);
  // v1.4.1: Đồng bộ công tắc `• Ổ 2` với trạng thái hiển thị Cột 3 (tắt = ẩn hoàn toàn Cột 3, lưu localStorage)
  const includeDrive2 = !layout.drive2Collapsed;
  const toggleIncludeDrive2 = useCallback(() => {
    layout.toggleDrive2Collapsed();
  }, [layout]);
  const [copyingCardToD1, setCopyingCardToD1] = useState(false);
  const [autoUploadAfterD1, setAutoUploadAfterD1] = useState(false);
  const autoUploadAfterD1Ref = useRef(false);
  const setAutoUploadQueued = useCallback((v: boolean) => {
    autoUploadAfterD1Ref.current = v;
    setAutoUploadAfterD1(v);
  }, []);
  const [backupReport, setBackupReport] = useState<BackupReport | null>(null);

  const cardScanSeqRef = useRef(0);
  const watchCardRef = useRef<CardIngestRecord | undefined>(undefined);

  const showName = toShowFolderName(shared.projectName);

  /** v1.4.1: Khi chép từ Thẻ nhớ ➔ Ổ 1, tự tạo thư mục con theo tên Show (tránh lồng 2 lớp Show/Show). */
  const resolveCardDestOnDrive1 = (baseDir: string): string => {
    const cleanBase = trimTrailingSeparators(baseDir) || baseDir;
    const baseTail = (baseNameOf(cleanBase) || '').trim().toLowerCase();
    const showTail = showName.trim().toLowerCase();
    let dest = baseTail === showTail ? cleanBase : joinPath(cleanBase, showName);
    const camSub = tab.camFolder.trim();
    if (camSub) {
      const destTail = (baseNameOf(dest) || '').trim().toLowerCase();
      if (destTail !== camSub.toLowerCase()) {
        dest = joinPath(dest, camSub);
      }
    }
    return dest;
  };

  const [showStructureFolders, setShowStructureFolders] = useState<string[]>(() =>
    loadSavedJson(STORAGE_KEYS.showStructureTemplate, isStringArray, () => [...DEFAULT_SHOW_FOLDERS])
  );
  const [showStructureModalOpen, setShowStructureModalOpen] = useState(false);
  const [proToolsOpen, setProToolsOpen] = useState(false);
  const [autoSafeEject, setAutoSafeEject] = useState(false);

  const playDoneChime = () => {
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.16);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.36);
    } catch {
      // silent
    }
  };

  // v1.1 + v1.4.2: Tạo nhanh cấu trúc thư mục chuẩn theo mẫu tùy chỉnh (hỗ trợ cả đường dẫn lồng nhau vd 01_RAW/Cam_A)
  const handleCreateShowStructure = async () => {
    const api = window.frameBackup;
    if (!api?.createFolder || !drive1View || isDemoPath(drive1View)) {
      showToast('Hãy mở thư mục Show ở Ổ 1 (Cột 2) trước khi tạo cấu trúc.');
      return;
    }
    const list = showStructureFolders.length > 0 ? showStructureFolders : DEFAULT_SHOW_FOLDERS;
    let created = 0;
    for (const rel of list) {
      const segs = rel.split('/').filter(Boolean);
      let cur = drive1View;
      for (const seg of segs) {
        try {
          const r = await api.createFolder(cur, seg);
          if (r.ok) created++;
        } catch {
          // ignore existing
        }
        cur = joinPath(cur, seg);
      }
    }
    await refreshDrive1View();
    showToast(`📁 Đã tạo cấu trúc show chuẩn (${created}/${list.length} thư mục) trong Ổ 1!`);
  };

  // v1.1.1: Bắn thông báo Telegram khi xong việc hoặc gặp lỗi (tự kiểm tra enabled ở backend)
  const notifyTelegram = (text: string) => {
    try {
      void window.frameBackup?.sendTelegramMessage?.(text);
    } catch {
      // silent
    }
  };

  const notifyTelegramError = (stageLabel: string, contextLabel: string, errMessage: string) => {
    notifyTelegram(
      `❌ TAHY MEDIA — LỖI ${stageLabel}\n` +
        `• Show/Thẻ: ${contextLabel}\n` +
        `• Chi tiết: ${errMessage}`
    );
  };

  // ---- Đọc thư mục ----
  const refreshDirectory = useCallback(
    async (pathStr: string, setter: (items: FileEntry[]) => void) => {
      if (!pathStr || !window.frameBackup) {
        setter([]);
        return;
      }
      try {
        setter(await window.frameBackup.listDirectory(pathStr));
      } catch (err) {
        setter([]);
        showToast(`Lỗi đọc thư mục: ${errorText(err)}`);
      }
    },
    [showToast]
  );

  // Ổ 1 / Ổ 2: duyệt kiểu Explorer (Lùi / Tiến / Lên). Thư mục đang mở = nơi chép vào. Nhớ thư mục cuối cho lần mở app sau.
  const drive1Nav = useFolderNav(shared.drive1Root, (dir) => {
    void refreshDirectory(dir, setDrive1Files);
    shared.setDrive1Root(dir);
  });
  const drive2Nav = useFolderNav(shared.drive2Root, (dir) => {
    void refreshDirectory(dir, setDrive2Files);
    shared.setDrive2Root(dir);
  });
  const drive1View = drive1Nav.path;
  const drive2View = drive2Nav.path;
  useEffect(() => {
    void refreshDirectory(drive1View, setDrive1Files);
    void refreshDirectory(drive2View, setDrive2Files);
    // Chỉ lần đầu: sau đó mỗi lần đổi thư mục đã tự đọc lại
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Giá trị mới nhất cho các callback đăng ký 1 lần (Watch, tiến trình)
  const latest = useLatestRef({ shared, drive2View, showName, tab, isRunning });

  // ---- Báo trạng thái lên thanh tab ----
  const driveOf = (p: string): DriveInfo | undefined => {
    if (!p) return undefined;
    const n = p.toLowerCase();
    return shared.drives.find((d) => n.startsWith(d.mountPath.toLowerCase()));
  };
  const cardDriveInfo = driveOf(cardPath);
  // Thẻ đã rút: trước đó thấy ổ của thẻ, giờ không còn
  const seenCardDriveRef = useRef<string | null>(null);
  if (cardDriveInfo) seenCardDriveRef.current = cardDriveInfo.mountPath.toLowerCase();
  const cardRemoved =
    Boolean(cardPath) && !isDemoPath(cardPath) && !cardDriveInfo && seenCardDriveRef.current !== null && cardPath.toLowerCase().startsWith(seenCardDriveRef.current);
  const cardLabel = isDemoPath(cardPath) ? 'Thẻ demo' : cardDriveInfo?.label ?? (cardPath ? cardPath.split(/[\\/]/).filter(Boolean).pop() ?? cardPath : '');
  useEffect(() => {
    onStatus(tab.id, {
      label: cardLabel,
      cardPath,
      running: isRunning,
      waiting: waitingSlot,
      watching,
      verdict: backupReport?.verdict,
    });
  }, [tab.id, cardLabel, cardPath, isRunning, waitingSlot, watching, backupReport, onStatus]);

  // ---- Cột 1: dữ liệu suy ra ----
  const dateGroups = useMemo(
    () => buildDateGroups(cardFiles, shared.targetDate, shared.overnightMode),
    [cardFiles, shared.targetDate, shared.overnightMode]
  );
  void alertDismissed;
  const showBigAlert = false;
  const cardExtensionCounts = useMemo(() => countExtensions(cardFiles), [cardFiles]);
  const displayedCardFiles = useMemo(
    () =>
      filterCardFiles(cardFiles, {
        dateFilterMode,
        targetDate: shared.targetDate,
        overnightMode: shared.overnightMode,
        quickExtFilter,
        visibleExtensions: shared.visibleExtensions,
      }),
    [cardFiles, dateFilterMode, shared.targetDate, shared.overnightMode, quickExtFilter, shared.visibleExtensions]
  );
  const displayedFileList = useMemo(() => displayedCardFiles.filter((f) => !f.isDirectory), [displayedCardFiles]);
  const totalCardBytes = useMemo(() => sumBytes(displayedFileList), [displayedFileList]);
  const selectedCardBytes = useMemo(() => {
    if (cardSelected.size === 0) return 0;
    let s = 0;
    for (const f of cardFiles) if (cardSelected.has(f.fullPath)) s += f.sizeBytes;
    return s;
  }, [cardFiles, cardSelected]);

  const handlePickFolderRef = useRef<((col: 1 | 2 | 3) => Promise<void>) | null>(null);
  // ---- v1.4 mục 5: Ổ 1 / Ổ 2 là ổ ảo đám mây => cảnh báo to giữa màn hình (1 lần / nơi / lần mở app) ----
  const [cloudWarning, setCloudWarning] = useState<CloudWarning | null>(null);
  useEffect(() => {
    if (cloudWarning || !active) return;
    for (const [column, p] of [['Ổ 1', drive1View], ['Ổ 2', drive2View]] as const) {
      const hit = detectCloudStorage(p, shared.drives);
      const lower = p.toLowerCase();
      // So theo tiền tố: gốc có thể đổi từ "g:\\my drive" sang "g:\\" khi danh sách ổ đọc xong
      if (hit && ![...cloudWarningAcked].some((k) => lower.startsWith(k))) {
        setCloudWarning({ column, path: p, hit });
        return;
      }
    }
  }, [drive1View, drive2View, shared.drives, cloudWarning, active]);
  const acceptCloudWarning = () => {
    if (cloudWarning) cloudWarningAcked.add(cloudWarning.hit.rootKey);
    setCloudWarning(null);
  };
  const chooseOtherThanCloud = () => {
    if (!cloudWarning) return;
    cloudWarningAcked.add(cloudWarning.hit.rootKey);
    const col = cloudWarning.column === 'Ổ 1' ? 2 : 3;
    setCloudWarning(null);
    void handlePickFolderRef.current?.(col);
  };

  const d1DriveInfo = driveOf(drive1View);
  const d2DriveInfo = driveOf(drive2View);
  const d1Insufficient = Boolean(d1DriveInfo && totalCardBytes > 0 && d1DriveInfo.freeBytes < totalCardBytes);
  const d2Insufficient = Boolean(d2DriveInfo && totalCardBytes > 0 && d2DriveInfo.freeBytes < totalCardBytes);

  const drive1ViewRef = useLatestRef(drive1View);
  const drive2ViewRef = useLatestRef(drive2View);
  const refreshDrive1View = () => {
    void shared.reloadSystem();
    return refreshDirectory(drive1ViewRef.current, setDrive1Files);
  };
  const refreshDrive2View = () => {
    void shared.reloadSystem();
    return refreshDirectory(drive2ViewRef.current, setDrive2Files);
  };

  // v2.1.1: Tự đo lại dung lượng trống live khi đổi đường dẫn đích Ổ 1 / Ổ 2
  useEffect(() => {
    if (drive1View || drive2View) void shared.reloadSystem();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drive1View, drive2View]);

  const cardNav = useFolderNav('', (dir) => {
    setCardPath(dir);
    void refreshCardSmart(dir);
  });

  const refreshCardSmart = async (pathStr: string, forceRecursive = false) => {
    const seq = ++cardScanSeqRef.current;
    if (!pathStr || !window.frameBackup) {
      setCardFiles([]);
      setCardScanning(false);
      return;
    }
    const matchedDrive = shared.drives.find((d) => d.mountPath.toLowerCase() === pathStr.toLowerCase());
    const isFixedRoot = Boolean(matchedDrive && !matchedDrive.isRemovable);
    setCardScanning(true);
    const api = window.frameBackup;
    void api.cancelShotDates?.(jobId);
    setShotDateProgress(null);
    try {
      // Hiện danh sách NGAY (ngày chụp lấy từ bộ nhớ nếu đã đọc trước đó), đọc ngày chụp còn thiếu ngầm phía sau
      const items =
        isFixedRoot && !forceRecursive
          ? await api.listDirectory(pathStr)
          : api.scanRecursiveQuick
          ? await api.scanRecursiveQuick(pathStr)
          : await api.scanRecursive(pathStr);
      if (seq !== cardScanSeqRef.current) return;
      setCardFiles(items);
      const pending = items.filter((f) => !f.isDirectory && f.dateSource === 'pending');
      if (pending.length > 0 && api.readShotDates) {
        setShotDateProgress({ done: 0, total: pending.length });
        void api.readShotDates(
          jobId,
          pending.map((f) => ({ fullPath: f.fullPath, sizeBytes: f.sizeBytes, mtimeMs: f.mtimeMs }))
        );
      }
    } catch (err) {
      if (seq === cardScanSeqRef.current) showToast(`Lỗi đọc thư mục nguồn: ${errorText(err)}`);
    } finally {
      if (seq === cardScanSeqRef.current) setCardScanning(false);
    }
  };

  const selectCardSource = (val: string) => {
    cardNav.reset(val);
    setAlertDismissed(false);
    setDateFilterMode('all');
    setQuickExtFilter('all');
    setBackupReport(null);
  };

  // Cắm lại đúng thẻ vừa rút => đọc lại danh sách
  const wasRemovedRef = useRef(false);
  useEffect(() => {
    if (wasRemovedRef.current && !cardRemoved && cardPath) void refreshCardSmart(cardPath);
    wasRemovedRef.current = cardRemoved;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardRemoved]);

  // Cắm thẻ mới khi khu vực này đang trống => tự mở thẻ
  useEffect(() => {
    if (cardInsert && !cardPath) selectCardSource(cardInsert.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardInsert?.seq]);

  // Ngày chụp đọc ngầm về từng đợt => cập nhật danh sách thẻ
  useEffect(() => {
    const api = window.frameBackup;
    if (!api?.onShotDates) return;
    const unsub = api.onShotDates((ev: ShotDatesEvent) => {
      if (ev.key !== jobId) return;
      if (ev.items.length > 0) {
        const map = new Map(ev.items.map((it) => [it.fullPath, it]));
        setCardFiles((prev) =>
          prev.map((f) => {
            const it = map.get(f.fullPath);
            return it ? { ...f, shotTimeMs: it.shotTimeMs, dateSource: it.dateSource } : f;
          })
        );
      }
      setShotDateProgress(ev.finished ? null : { done: ev.done, total: ev.total });
    });
    return () => {
      unsub();
      void api.cancelShotDates?.(jobId);
    };
  }, [jobId]);

  // Khu vực mới: tự chọn thẻ gợi ý
  useEffect(() => {
    if (initialSource && !cardPath) selectCardSource(initialSource);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Sự kiện tiến trình của RIÊNG khu vực này (jobId) ----
  useEffect(() => {
    const api = window.frameBackup;
    if (!api) return;
    const mine = (id?: string) => (id ?? 'main') === jobId;
    const unsubCopy = api.onCopyProgress((ev) => {
      if (!mine(ev.jobId)) return;
      progress.set(ev.stage === 'card-to-drive1' ? { step1: ev } : { step2: ev });
    });
    const unsubPack = api.onPackageProgress((ev) => {
      if (mine(ev.jobId)) progress.set({ step3: ev });
    });
    const unsubDrive = api.onDriveUploadProgress((ev) => {
      if (mine(ev.jobId)) progress.set({ step4: ev });
    });
    const unsubWatch = api.onWatchStatus((st) => {
      if (!mine(st.jobId)) return;
      progress.set({ watch: st });
      setWatching(['watching', 'receiving', 'stabilizing'].includes(st.state));
      if (st.state === 'ready') {
        if (latest.current.isRunning) {
          latest.current.shared.showToast('⚠️ Watch báo đủ file nhưng thẻ này đang chạy việc khác — bấm "Chạy ngay" khi xong.');
          return;
        }
        const notes = [
          st.incomplete
            ? `Chế độ Watch: mới thấy ${st.matchedFiles ?? 0}/${st.expectedFiles ?? 0} file của thẻ trong thư mục Ổ 1 đang canh khi bấm "Chạy ngay". Máy không tự Sleep / Shutdown.`
            : 'Ổ 1 được chép ngoài app (chế độ Watch): app so tên + dung lượng với thẻ, chưa so XXHash64 với thẻ.',
        ];
        void runAfterDrive1(st.watchDir, { card: watchCardRef.current, notes, allowPowerAction: !st.incomplete });
      }
    });
    return () => {
      unsubCopy();
      unsubPack();
      unsubDrive();
      unsubWatch();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, progress]);

  // v2.3.3: Chép thẻ thông minh (Incremental Ingest — mặc định BẬT, chỉ chép file mới & file chép dở khác dung lượng)
  const [smartIncrementalCopy, setSmartIncrementalCopy] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('tahy_smart_incremental_copy');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const toggleSmartIncrementalCopy = () => {
    setSmartIncrementalCopy((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('tahy_smart_incremental_copy', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  // ---- Kiểm tra trước khi chép ----
  const confirmCopyPlan = async (req: CopyVerifyRequest, routeLabel: string): Promise<CopyVerifyRequest | null> => {
    if (!window.frameBackup) return null;
    const enrichedReq: CopyVerifyRequest = { ...req, smartSkipExisting: smartIncrementalCopy };
    const pre = await window.frameBackup.preflightCopy(enrichedReq);
    if (!pre.ok) {
      showToast(`❌ ${routeLabel}: ${pre.error ?? 'Không kiểm tra được nguồn/đích'}`);
      return null;
    }
    if (pre.totalFiles === 0) {
      showToast(`Không có file nào để chép (${routeLabel}).`);
      return null;
    }
    if (pre.freeBytes >= 0 && pre.requiredBytes > pre.freeBytes) {
      showToast(`❌ ${routeLabel}: ổ đích không đủ chỗ — cần thêm ${formatBytes(pre.requiredBytes)}, chỉ còn ${formatBytes(pre.freeBytes)}.`);
      return null;
    }
    const sameSizeCount = pre.conflicts.filter((c) => c.sameSize).length;
    const newOrChangedCount = Math.max(0, pre.totalFiles - sameSizeCount);
    if (smartIncrementalCopy && sameSizeCount > 0) {
      showToast(
        `⚡ ${routeLabel}: ${newOrChangedCount} file mới cần chép (${formatBytes(pre.requiredBytes)}) · Bỏ qua ${sameSizeCount} file đã có.`
      );
    }
    const differing = pre.conflicts.filter((c) => !c.sameSize);
    if (differing.length === 0) return { ...enrichedReq, conflictPolicy: 'keep-both' };
    if (smartIncrementalCopy) {
      // File khác kích thước (chép dở / rút thẻ ngang) -> tự chép lại đầy đủ & verify XXHash64
      return { ...enrichedReq, conflictPolicy: 'overwrite' };
    }
    const policy = await new Promise<ConflictPolicy | null>((resolve) => {
      conflictResolverRef.current = resolve;
      setConflictPrompt({ routeLabel, preflight: pre });
    });
    if (!policy) {
      showToast('Đã hủy lượt chép.');
      return null;
    }
    return { ...enrichedReq, conflictPolicy: policy };
  };

  const resolveConflictPrompt = (policy: ConflictPolicy | null) => {
    setConflictPrompt(null);
    conflictResolverRef.current?.(policy);
    conflictResolverRef.current = null;
  };

  const handleCopyAftermath = async (res: CopyVerifySummary) => {
    if (!window.frameBackup) return;
    const notes: string[] = [];
    const newlyCopied = Math.max(0, res.verifiedFiles - (res.resumedFiles || 0));
    if (res.resumedFiles > 0) {
      notes.push(`⚡ Chép mới ${newlyCopied} file · Bỏ qua ${res.resumedFiles} file đã có`);
    }
    if (res.renamedFiles) notes.push(`${res.renamedFiles} file trùng tên đã lưu thành "tên (2)"`);
    if (res.skippedConflicts) notes.push(`bỏ qua ${res.skippedConflicts} file trùng tên`);
    if (res.ledgerHits) notes.push(`${res.ledgerHits} file đã verify trước đó nên không phải đọc lại`);
    if (notes.length > 0) showToast(`ℹ️ ${notes.join(', ')}.`);
    const parts = res.orphanPartFiles ?? [];
    if (parts.length > 0) {
      const ok = window.confirm(
        `Tìm thấy ${parts.length} file tạm .fbpart sót lại ở đích (do lần chép trước bị ngắt).\n` +
          'Đây là file chép dở, không dùng được. Xoá chúng để giải phóng dung lượng?'
      );
      if (ok) showToast((await window.frameBackup.deletePartFiles(parts)).message);
    }
  };

  /** Yêu cầu chép Thẻ ➔ Ổ 1: chép đúng những file đang hiện (chip lọc đuôi), hoặc những file đang chọn. */
  const buildCardCopyRequest = (destDir: string, selectedPaths: string[]): CopyVerifyRequest => ({
    jobId,
    stage: 'card-to-drive1',
    sourceDir: cardPath,
    destDir,
    targetDate: shared.targetDate,
    overnightMode: shared.overnightMode,
    dateFilterMode,
    engine: shared.copyEngine,
    selectedFilePaths: selectedPaths.length > 0 ? selectedPaths : undefined,
    allowedExtensions:
      quickExtFilter === 'all' ? undefined : quickExtFilter === 'preset' ? shared.visibleExtensions : [quickExtFilter],
    includeSidecarXml: shared.includeSidecarXml,
  });

  /** Đích là gốc ổ (J:\\) => hỏi trước, gợi ý tạo thư mục mới. true = chép tiếp. */
  const confirmDest = (dir: string, col: ColumnId): boolean => {
    if (!isDriveRoot(dir)) return true;
    const ok = window.confirm(
      `Thư mục đang mở ở ${COL_NAME[col]} là GỐC ổ (${dir}).\nChép thẳng vào gốc ổ?\n\nBấm Cancel để tạo Thư mục mới trước (chuột phải > Thư mục mới).`
    );
    if (!ok) openNewFolder(col);
    return ok;
  };

  const markCardVerified = (res: CopyVerifySummary) => {
    if (!res.success || isDemoPath(cardPath)) return;
    shared.verifiedCardRoots.add((cardDriveInfo?.mountPath ?? cardPath).toLowerCase());
  };

  const cardRecordFrom = (res: CopyVerifySummary): CardIngestRecord => ({
    files: res.totalFiles,
    bytes: res.totalBytes,
    byType: res.byType ?? statsOf([]).byType,
    at: Date.now(),
    sourceDir: cardPath,
    hashVerified: true,
  });

  const isBusy = () => {
    if (isRunning || waitingSlot) {
      showToast('Thẻ này đang có tiến trình chạy, vui lòng chờ xong hoặc bấm Dừng.');
      return true;
    }
    return false;
  };

  const keepAwake = async () => {
    await window.frameBackup?.setPreventSleep(true);
  };

  /** Chờ tới lượt (nếu bật "chạy lần lượt"), rồi đánh dấu đang chạy. Trả về hàm kết thúc. */
  // Cả chuỗi Thẻ ➔ Ổ 1 ➔ Ổ 2 ➔ Drive giữ 1 lượt xuyên suốt (không nhả giữa các bước => thẻ khác không chen vào giữa)
  const holdRef = useRef<(() => void) | null>(null);
  const releaseHold = () => {
    const h = holdRef.current;
    holdRef.current = null;
    h?.();
  };
  const beginRun = async (keepForPipeline = false): Promise<(() => void) | null> => {
    if (holdRef.current) {
      // Đã giữ lượt từ đầu chuỗi: chỉ bật cờ đang chạy
      setIsRunning(true);
      return () => setIsRunning(false);
    }
    setWaitingSlot(true);
    const release = await shared.acquireRunSlot(tab.id);
    setWaitingSlot(false);
    if (!release) {
      showToast('Đã hủy chạy thẻ này.');
      return null;
    }
    setIsRunning(true);
    if (keepForPipeline) {
      holdRef.current = release;
      return () => setIsRunning(false);
    }
    return () => {
      setIsRunning(false);
      release();
    };
  };

  // ---- Bước 2 ➔ 4 sau khi Ổ 1 đã có dữ liệu ----
  const runAfterDrive1 = async (sourceOnDrive1: string, opts: RunOpts = {}) => {
    const api = window.frameBackup;
    if (!api) return;
    const { shared: sh, drive2View: d2View, showName: show, tab: t } = latest.current;
    // Ổ 2: chép cả thư mục nguồn vào thư mục đang mở ở Ổ 2 (giống dán thư mục trong Explorer)
    const d2Dir = d2View ? folderCopyTarget(sourceOnDrive1, d2View) : '';
    const folderNameOnDisk = baseNameOf(trimTrailingSeparators(sourceOnDrive1)) || show;
    const camSub = t.camFolder.trim();
    const stagingName = camSub ? `${folderNameOnDisk}_${camSub}` : folderNameOnDisk;
    const reportProjectName = camSub ? `${folderNameOnDisk} · ${camSub}` : folderNameOnDisk;
    const end = await beginRun();
    if (!end) return;
    try {
      const notes = [...(opts.notes ?? [])];
      let drive2VerifiedNow = false;

      // Bước 2: Ổ 1 ➔ Ổ 2 (file đã verify trước đó không phải đọc lại — sổ verify)
      if (d2Dir && !opts.skipStep2) {
        const req2 = await confirmCopyPlan(
          { jobId, stage: 'drive1-to-drive2', sourceDir: sourceOnDrive1, destDir: d2Dir, engine: sh.copyEngine },
          'Ổ 1 ➔ Ổ 2'
        );
        if (!req2) return;
        const d2StartedAt = Date.now();
        const res2 = await api.startCopyVerify(req2);
        if (!res2.success) {
          if (res2.error !== CANCELLED) {
            const errMsg = res2.error || 'Lỗi không xác định';
            showToast(`❌ Lỗi Sao lưu Ổ 2: ${errMsg}`);
            notifyTelegramError('Sao lưu Ổ 1 ➔ Ổ 2', reportProjectName, errMsg);
          }
          return;
        }
        drive2VerifiedNow = true;
        setLastCopiedDrive2Dir(d2Dir);
        const d2ElapsedMs = Date.now() - d2StartedAt;
        const d2AvgSpeed = calcSpeedMBs(res2.totalBytes, d2StartedAt);
        notifyTelegram(
          `✅ TAHY MEDIA — Xong Sao lưu Ổ 1 ➔ Ổ 2\n` +
            `• Show: ${reportProjectName}\n` +
            `• File: ${res2.verifiedFiles} (${formatBytes(res2.totalBytes)})\n` +
            `• Tốc độ TB: ${d2AvgSpeed} MB/s · Thời gian: ${formatElapsedDuration(d2ElapsedMs)}`
        );
        await handleCopyAftermath(res2);
        await refreshDrive2View();
        void api.upsertStudioShow?.({
          name: showName,
          drive2Path: d2Dir,
          status: { drive1: true, drive2: true, drive: false, culled: false, delivered: false },
        });
      }

      // Bước 3 & 4: Thumbnail ➔ Đóng gói ➔ Upload Google Drive ➔ Báo cáo PDF/TXT (dùng chung)
      if (parseGoogleDriveFolderId(sh.driveLink) && sh.driveAuth.signedIn) {
        setActiveDriveRoute(buildDriveRoute(sourceOnDrive1));
      }
      const flow = await runPackUploadAndReport({
        jobId,
        sourceDir: sourceOnDrive1,
        reportDrive1Dir: opts.reportDrive1Dir ?? sourceOnDrive1,
        reportDrive2Dir: opts.reportDrive2Dir ?? (d2Dir || undefined),
        stagingName,
        reportProjectName,
        camFolder: t.camFolder,
        packMode: opts.packMode ?? sh.packMode,
        compressConfig: opts.compressConfig,
        shared: sh,
        progress,
        card: opts.card,
        drive2VerifiedNow,
        notes: [
          ...(opts.skippedOldFiles ? [`Date Guard: đã bỏ ${opts.skippedOldFiles} file lệch ngày quay.`] : []),
          ...(opts.keptMismatchFiles ? [`Date Guard: đã xác nhận chép cả ${opts.keptMismatchFiles} file từ máy sai ngày/giờ.`] : []),
          ...notes,
        ],
        onBackupReport: setBackupReport,
        onTelegramError: (stageLabel, errMsg) => notifyTelegramError(stageLabel, reportProjectName, errMsg),
        onResolveDriveConflicts: askDriveConflicts,
      });
      if (flow.aborted || !flow.packRes || !flow.driveInfo) return;

      await sh.reloadSystem();
      await refreshDrive1View();
      if (flow.webLink) {
        setActiveDriveRoute((prev) => (prev ? { ...prev, toDriveLink: flow.webLink } : buildDriveRoute(sourceOnDrive1)));
      }
      if (!flow.report) {
        showToast(
          flow.driveInfo.status === 'uploaded'
            ? `✅ Đã upload ${flow.packRes.sourceFiles ?? 0} file lên Google Drive (không tạo Report, không Sleep/Shutdown).`
            : `ℹ️ Chưa up Drive${flow.canUpload ? '' : ': hãy đăng nhập & dán link ở Cột 4'}`
        );
        if (flow.driveInfo.status === 'failed' || flow.driveInfo.status === 'cancelled') return;
        sh.finishJob(
          jobId,
          {
            projectName: reportProjectName,
            totalFiles: flow.packRes.sourceFiles ?? 0,
            totalBytes: flow.packRes.sourceBytes ?? 0,
            drive1Path: opts.reportDrive1Dir ?? sourceOnDrive1,
            drive2BackedUp: drive2VerifiedNow,
            driveUploaded: flow.driveInfo.status === 'uploaded',
            driveWebLink: flow.webLink,
            verdict: 'ok',
          },
          false
        );
        return;
      }
      const ok = flow.report.verdict === 'ok';
      showToast(
        flow.driveInfo.status === 'uploaded'
          ? `${ok ? '✅' : '⚠️'} ${flow.report.headline} — đã up ${flow.packRes.sourceFiles ?? 0} file + báo cáo PDF lên Drive.`
          : `${ok ? '✅' : '⚠️'} ${flow.report.headline}${flow.canUpload ? '' : ' (chưa up Drive: đăng nhập & dán link ở Cột 4)'}`
      );
      if (flow.driveInfo.status === 'failed' || flow.driveInfo.status === 'cancelled') return;
      if (flow.driveInfo.status === 'uploaded') {
        void window.frameBackup?.notifyRemoteJobDone?.(`Hoàn tất upload Show "${reportProjectName}"`);
        const accEmail =
          sh.driveAccounts.find((a) => a.accountId === sh.selectedDriveAccountId)?.email || sh.driveAuth.email || '';
        void window.frameBackup?.upsertStudioShow?.({
          name: showName,
          driveLink: flow.webLink || '',
          driveAccount: accEmail,
          totalBytes: flow.packRes.sourceBytes ?? 0,
          status: {
            drive1: true,
            drive2: Boolean(drive2VerifiedNow || flow.report.boxes[2]?.state === 'ok'),
            drive: true,
            culled: false,
            delivered: false,
          },
        });
        void window.frameBackup?.addDeliveryLog?.({
          showName: reportProjectName,
          totalBytes: flow.packRes.sourceBytes ?? 0,
          driveAccount: accEmail,
          driveLink: flow.webLink || '',
          note: `Up ${flow.packRes.sourceFiles ?? 0} file lên Drive`,
        });
      }
      sh.finishJob(
        jobId,
        {
          projectName: reportProjectName,
          totalFiles: flow.media?.totalFiles ?? flow.packRes.sourceFiles ?? 0,
          totalBytes: flow.media?.totalBytes ?? flow.packRes.sourceBytes ?? 0,
          drive1Path: opts.reportDrive1Dir ?? sourceOnDrive1,
          drive2BackedUp: drive2VerifiedNow || flow.report.boxes[2]?.state === 'ok',
          driveUploaded: flow.driveInfo.status === 'uploaded',
          driveWebLink: flow.webLink,
          verdict: flow.report.verdict,
        },
        (opts.allowPowerAction ?? true) && ok
      );
    } catch (err) {
      const msg = errorText(err);
      showToast(`❌ Lỗi xử lý Bước 2–4: ${msg}`);
      notifyTelegramError('Xử lý Bước 2–4 (Ổ 2 / Đóng gói / Drive)', reportProjectName, msg);
    } finally {
      end();
    }
  };

  // ---- Nút chính: chạy cả chuỗi cho thẻ này ----
  const handleRunFullPipeline = async () => {
    try {
      await runFullPipelineInner();
    } finally {
      releaseHold();
    }
  };

  const runFullPipelineInner = async () => {
    const api = window.frameBackup;
    if (!api) {
      showToast('Hãy mở app bằng Electron (npm run dev) để chạy Copy & Verify thật.');
      return;
    }
    const d1Dir = drive1View;
    if (!d1Dir) {
      showToast('Vui lòng mở thư mục đích ở Ổ 1 (Cột 2) trước khi chạy.');
      return;
    }
    if (isBusy()) return;

    if (cardMode === 'watch') {
      await keepAwake();
      const realCard = cardPath && !isDemoPath(cardPath);
      const expectedSource = realCard
        ? cardSelected.size > 0
          ? cardFiles.filter((f) => cardSelected.has(f.fullPath))
          : displayedFileList.filter((f) => f.sizeBytes > 0)
        : [];
      watchCardRef.current =
        expectedSource.length > 0
          ? { ...statsOf(expectedSource), at: Date.now(), sourceDir: cardPath, hashVerified: false }
          : undefined;
      progress.set({ step1: null, step2: null, step3: null, step4: null });
      setBackupReport(null);
      await api.startWatch(
        d1Dir,
        20,
        expectedSource.map((f) => ({ name: f.name, sizeBytes: f.sizeBytes })),
        jobId
      );
      showToast(
        expectedSource.length > 0
          ? `👁 Đang canh "${d1Dir}" — chờ đủ ${expectedSource.length} file từ thẻ (tính cả file đã có sẵn).`
          : `👁 Đang canh "${d1Dir}" — Hãy chép file từ thẻ vào thư mục này!`
      );
      return;
    }

    if (!cardPath || isDemoPath(cardPath)) {
      showToast('Vui lòng chọn thư mục Thẻ nhớ / Nguồn thật ở Cột 1.');
      return;
    }

    // v2.1.1: Đo lại dung lượng trống LIVE ngay tại thời điểm bấm Copy (không dùng cache cũ & không khóa chết oan khi APFS chưa nhả purgeable space)
    const freshDrives = (await api.listDrives().catch(() => shared.drives)) || shared.drives;
    void shared.reloadSystem();
    const findFreshDrive = (p: string) => {
      if (!p) return null;
      const lower = p.toLowerCase();
      return (
        [...freshDrives]
          .sort((a, b) => b.mountPath.length - a.mountPath.length)
          .find((d) => lower.startsWith(d.mountPath.toLowerCase())) || null
      );
    };
    const freshD1 = findFreshDrive(drive1View);
    if (freshD1 && totalCardBytes > 0 && freshD1.freeBytes < totalCardBytes) {
      if (freshD1.freeBytes <= 0) {
        showToast('❌ Ổ 1 hiện còn 0 MB trống! Hãy dọn ổ hoặc chọn ổ khác.');
        return;
      }
      const goOn = window.confirm(
        `⚠️ Dung lượng trống đo được trên Ổ 1 (${freshD1.label}): ${formatBytes(freshD1.freeBytes)} / Cần: ${formatBytes(totalCardBytes)}.\n\nNếu bạn vừa dọn ổ (macOS APFS có thể chưa kịp nhả purgeable space), bấm OK để "Vẫn tiếp tục chép" hoặc Hủy để chọn ổ khác.`
      );
      if (!goOn) return;
    }
    if (includeDrive2 && drive2View) {
      const freshD2 = findFreshDrive(drive2View);
      if (freshD2 && totalCardBytes > 0 && freshD2.freeBytes < totalCardBytes) {
        if (freshD2.freeBytes <= 0) {
          showToast('❌ Ổ 2 (Sao lưu) hiện còn 0 MB trống! Hãy dọn ổ hoặc chọn ổ khác.');
          return;
        }
        const goOn2 = window.confirm(
          `⚠️ Dung lượng trống đo được trên Ổ 2 (${freshD2.label}): ${formatBytes(freshD2.freeBytes)} / Cần: ${formatBytes(totalCardBytes)}.\n\nBấm OK để "Vẫn tiếp tục chép" hoặc Hủy.`
        );
        if (!goOn2) return;
      }
    }

    if (!confirmDest(drive1View, 'd1')) return;
    const d1TargetDir = resolveCardDestOnDrive1(drive1View);
    const selectedPaths = Array.from(cardSelected);
    const req1 = await confirmCopyPlan(buildCardCopyRequest(d1TargetDir, selectedPaths), 'Thẻ nhớ ➔ Ổ 1');
    if (!req1) return;

    progress.set({ step1: null, step2: null, step3: null, step4: null, watch: null });
    setBackupReport(null);
    const end = await beginRun(true);
    if (!end) return;
    let res1: CopyVerifySummary;
    const step1Label = [cardLabel || baseNameOf(trimTrailingSeparators(cardPath)), baseNameOf(trimTrailingSeparators(d1TargetDir)) || showName]
      .filter(Boolean)
      .join(' → ');
    const d1StartedAt = Date.now();
    try {
      await keepAwake();
      res1 = await api.startCopyVerify(req1);
      if (!res1.success) {
        if (res1.error !== CANCELLED) {
          const errMsg = res1.error || 'Lỗi không xác định';
          showToast(`❌ Lỗi Ingest Ổ 1: ${errMsg}`);
          notifyTelegramError('Copy Thẻ ➔ Ổ 1', step1Label, errMsg);
        }
        return;
      }
      if (selectedPaths.length === 0) markCardVerified(res1);
      const d1ElapsedMs = Date.now() - d1StartedAt;
      const d1AvgSpeed = calcSpeedMBs(res1.totalBytes, d1StartedAt);
      notifyTelegram(
        `✅ TAHY MEDIA — Xong Ingest Thẻ ➔ Ổ 1 (XXHash64)\n` +
          `• Thẻ/Show: ${step1Label}\n` +
          `• File: ${res1.verifiedFiles} (${formatBytes(res1.totalBytes)})\n` +
          `• Tốc độ TB: ${d1AvgSpeed} MB/s · Thời gian: ${formatElapsedDuration(d1ElapsedMs)}`
      );
      await handleCopyAftermath(res1);
      // v1.5.3: Tự ghi Card Health Log + Show Status + Tổng kết máy + Auto Safe Eject
      const cardName = cardLabel || baseNameOf(trimTrailingSeparators(cardPath)) || 'Thẻ nhớ';
      const corruptCnt = cardFiles.filter((f) => f.isCorrupt).length;
      void api.recordCardHealth?.({
        cardLabel: cardName,
        showName,
        totalFiles: res1.verifiedFiles,
        totalBytes: res1.totalBytes,
        avgSpeedMBs: Number(d1AvgSpeed) || 0,
        corruptFiles: corruptCnt,
      });
      void api.upsertStudioShow?.({
        name: showName,
        drive1Path: d1TargetDir,
        totalBytes: res1.totalBytes,
        status: { drive1: true, drive2: false, drive: false, culled: false, delivered: false },
        cameras: [{ camName: tab.camFolder.trim() || cardName, files: res1.verifiedFiles, bytes: res1.totalBytes }],
      });
      if (autoSafeEject && cardDriveInfo?.isRemovable && cardDriveInfo.mountPath) {
        playDoneChime();
        void api.safeEject(cardDriveInfo.mountPath).then((ej) => {
          if (ej.ok) showToast(`⏏ Auto Safe Eject: Đã ngắt thẻ ${cardName} an toàn!`);
        });
      }
      setLastCopiedDrive1Dir(d1TargetDir);
      if (d1TargetDir !== drive1View) drive1Nav.go(d1TargetDir);
      else await refreshDrive1View();
      showToast(`✅ Xong Ổ 1 (${res1.verifiedFiles} file, bỏ ${res1.skippedFiles} file theo bộ lọc) — đang chạy tiếp...`);
    } catch (err) {
      const msg = errorText(err);
      showToast(`❌ Lỗi chuỗi sao lưu: ${msg}`);
      notifyTelegramError('Copy Thẻ ➔ Ổ 1', step1Label, msg);
      return;
    } finally {
      end();
    }
    await runAfterDrive1(d1TargetDir, {
      skipStep2: !includeDrive2,
      card: cardRecordFrom(res1),
      skippedOldFiles: dateFilterMode === 'target-only' ? res1.skippedFiles : 0,
      keptMismatchFiles: dateFilterMode === 'all' ? countMismatchFiles(dateGroups) : 0,
      notes: [
        ...(selectedPaths.length > 0 ? [`Chỉ chép ${selectedPaths.length} mục đang chọn trên thẻ.`] : []),
        ...(!includeDrive2 ? ['Chạy thẳng Thẻ ➔ Ổ 1 ➔ Google Drive (bỏ qua Ổ 2).'] : []),
      ],
    });
  };

  /** Up Drive / sao lưu: thư mục đang mở ở Ổ 1. */
  const resolveDrive1Source = (): string => trimTrailingSeparators(drive1View) || drive1View;

  /** Helper quy đổi chế độ nén thực thi: ở tab DRIVE dùng nén thật từng file (trừ khi chọn Archive .7z); ở tab COPY giữ nguyên 100%. */
  const resolveUploadCompressionOptions = (): {
    packMode: PackMode;
    compressConfig?: DriveUploadCompressConfig;
    isCompressedLabel: string;
  } => {
    if (layout.viewMode === 'd1-drive') {
      if (shared.uploadPack === 'none') {
        return { packMode: 'none', compressConfig: undefined, isCompressedLabel: 'không nén' };
      }
      if (driveCompressPreset === 'archive') {
        return { packMode: '7z', compressConfig: undefined, isCompressedLabel: 'có nén .7z' };
      }
      const cfg = buildDriveUploadCompressConfig(driveCompressPreset);
      return { packMode: 'none', compressConfig: cfg, isCompressedLabel: `có nén (${driveCompressPreset})` };
    }
    const pm = resolveEffectivePackMode(shared.uploadPack, shared.packMode);
    return { packMode: pm, compressConfig: undefined, isCompressedLabel: pm === 'none' ? 'không nén' : 'có nén' };
  };

  /** Helper dùng chung để upload danh sách mục chọn lọc từ Ổ 1 hoặc Ổ 2 lên Google Drive. */
  const uploadSelectedItemsToDrive = async (opts: {
    sourceLabel: 'Ổ 1' | 'Ổ 2';
    sourceDir: string;
    reportDrive1Dir: string;
    reportDrive2Dir?: string;
    pathsToUse: string[];
    packMode: PackMode;
    compressConfig?: DriveUploadCompressConfig;
    taskLabel?: string;
  }) => {
    const end = await beginRun();
    if (!end) return;
    progress.set({ step1: null, step2: null, step3: null, step4: null, watch: null });
    setBackupReport(null);
    const hasCompress = opts.packMode !== 'none' || Boolean(opts.compressConfig?.enabled);
    try {
      await keepAwake();
      const diskTarget = opts.pathsToUse.length === 1 ? opts.pathsToUse[0] : opts.sourceDir;
      const folderNameOnDisk = baseNameOf(trimTrailingSeparators(diskTarget)) || showName;
      const camSub = tab.camFolder.trim();
      const stagingName = camSub ? `${folderNameOnDisk}_${camSub}` : folderNameOnDisk;
      const reportProjectName = camSub ? `${folderNameOnDisk} · ${camSub}` : folderNameOnDisk;
      setActiveDriveRoute(buildDriveRoute(diskTarget));
      const flow = await runPackUploadAndReport({
        jobId,
        sourceDir: opts.sourceDir,
        reportDrive1Dir: opts.reportDrive1Dir,
        reportDrive2Dir: opts.reportDrive2Dir,
        stagingName,
        reportProjectName,
        camFolder: tab.camFolder,
        packMode: opts.packMode,
        compressConfig: opts.compressConfig,
        selectedFilePaths: opts.pathsToUse,
        taskLabel: opts.taskLabel || `Up ${opts.sourceLabel} → Drive`,
        shared,
        progress,
        drive2VerifiedNow: false,
        notes: [
          `Upload trực tiếp ${opts.pathsToUse.length} mục đã chọn từ ${opts.sourceLabel} (${opts.sourceDir}, ${
            hasCompress ? 'có nén' : 'không nén'
          }) lên Google Drive.`,
        ],
        onBackupReport: setBackupReport,
        onTelegramError: (stageLabel, errMsg) => notifyTelegramError(stageLabel, `${reportProjectName} (${opts.sourceLabel})`, errMsg),
        onResolveDriveConflicts: askDriveConflicts,
      });
      if (flow.emptySelection) {
        showToast(`Không có file nào trong các mục đang chọn ở ${opts.sourceLabel} để upload.`);
        return;
      }
      if (flow.aborted || !flow.driveInfo || !flow.packRes) return;
      if (flow.driveInfo.status === 'uploaded') {
        if (flow.webLink) {
          setActiveDriveRoute((prev) => (prev ? { ...prev, toDriveLink: flow.webLink } : buildDriveRoute(diskTarget)));
        }
        await shared.reloadSystem();
        showToast(
          flow.report
            ? `✅ Đã upload ${flow.packRes.sourceFiles ?? 0} file từ ${opts.sourceLabel} (${
                hasCompress ? 'có nén' : 'không nén'
              }) lên Google Drive!`
            : `✅ Đã upload ${flow.packRes.sourceFiles ?? 0} file từ ${opts.sourceLabel} (${
                hasCompress ? 'có nén' : 'không nén'
              }) lên Google Drive.`
        );
        const ok = !flow.report || flow.report.verdict === 'ok';
        shared.finishJob(
          jobId,
          {
            projectName: reportProjectName,
            totalFiles: flow.media?.totalFiles ?? flow.packRes.sourceFiles ?? 0,
            totalBytes: flow.media?.totalBytes ?? flow.packRes.sourceBytes ?? 0,
            drive1Path: opts.reportDrive1Dir,
            drive2BackedUp: opts.sourceLabel === 'Ổ 2',
            driveUploaded: true,
            driveWebLink: flow.webLink,
            verdict: flow.report?.verdict ?? 'ok',
          },
          Boolean(flow.report) && ok
        );
      }
    } catch (err) {
      const msg = errorText(err);
      showToast(`❌ Lỗi Upload từ ${opts.sourceLabel} lên Drive: ${msg}`);
      notifyTelegramError(`Upload Drive từ ${opts.sourceLabel}`, showName, msg);
    } finally {
      end();
    }
  };

  // ---- ☁ Chỉ Up Drive: không chép thẻ, không đụng Ổ 2 ----
  const handleUploadOnly = async (overrideSelectedPaths?: string[], overrideSourceDir?: string, taskLabel?: string) => {
    const api = window.frameBackup;
    if (!api) return;
    const effectiveDir = overrideSourceDir || drive1View;
    if (!effectiveDir) {
      showToast('Hãy mở thư mục cần up ở Ổ 1 (Cột 2).');
      return;
    }
    if (!shared.driveAuth.signedIn || !parseGoogleDriveFolderId(shared.driveLink)) {
      showToast('Hãy đăng nhập Google Drive và dán link thư mục Drive ở Cột 4 trước.');
      return;
    }
    if (isBusy()) return;

    const source = overrideSourceDir ? (trimTrailingSeparators(overrideSourceDir) || overrideSourceDir) : resolveDrive1Source();
    const pathsToUse = overrideSelectedPaths ?? Array.from(d1Selected);
    const { packMode, compressConfig, isCompressedLabel } = resolveUploadCompressionOptions();

    if (pathsToUse.length > 0) {
      await uploadSelectedItemsToDrive({
        sourceLabel: 'Ổ 1',
        sourceDir: source,
        reportDrive1Dir: pathsToUse.length === 1 ? pathsToUse[0] : source,
        pathsToUse,
        packMode,
        compressConfig,
        taskLabel,
      });
      return;
    }

    // Không tích chọn gì => up cả thư mục đang mở ở Ổ 1
    const ledger = await api.getShowLedger(source);
    const skipNote = (at: number) => `✓ Đã verify lúc ${formatDateTime(at)} — bỏ qua`;
    progress.set({
      step1: ledger.card
        ? { jobId, stage: 'card-to-drive1', status: 'completed', currentFile: skipNote(ledger.card.at), filesCompleted: ledger.card.files, totalFiles: ledger.card.files, skippedFiles: 0, resumedFiles: 0, verifiedFiles: ledger.card.files, bytesCopied: ledger.card.bytes, totalBytes: ledger.card.bytes, percent: 100, speedMBs: 0 }
        : null,
      step2: ledger.drive2
        ? { jobId, stage: 'drive1-to-drive2', status: 'completed', currentFile: skipNote(ledger.drive2.at), filesCompleted: ledger.drive2.files, totalFiles: ledger.drive2.files, skippedFiles: 0, resumedFiles: 0, verifiedFiles: ledger.drive2.files, bytesCopied: 0, totalBytes: 0, percent: 100, speedMBs: 0 }
        : null,
      step3: null,
      step4: null,
      watch: null,
    });
    setBackupReport(null);
    await keepAwake();
    await runAfterDrive1(source, {
      skipStep2: true,
      packMode,
      compressConfig,
      notes: [`Chạy "Ổ 1 ➔ Drive" từ ${source} (${isCompressedLabel}), không chép lại Ổ 2.`],
    });
  };

  // ---- ☁ Upload từ Ổ 2 lên Google Drive (nút dọc cam, kéo thả, chuột phải) ----
  const handleUploadFromDrive2 = async (overrideSelectedPaths?: string[]) => {
    const api = window.frameBackup;
    if (!api) return;
    if (!drive2View) {
      showToast('Hãy mở thư mục cần up ở Ổ 2 (Cột 3).');
      return;
    }
    const folderId = parseGoogleDriveFolderId(shared.driveLink);
    if (!shared.driveAuth.signedIn || !folderId) {
      showToast('Hãy đăng nhập Google Drive và dán link thư mục Drive ở Cột 4 trước.');
      return;
    }
    if (isBusy()) return;

    const pathsToUse = overrideSelectedPaths ?? Array.from(d2Selected);
    const { packMode, compressConfig, isCompressedLabel } = resolveUploadCompressionOptions();
    const baseRoot = trimTrailingSeparators(drive2View) || drive2View;

    if (pathsToUse.length === 0) {
      progress.set({ step1: null, step2: null, step3: null, step4: null, watch: null });
      setBackupReport(null);
      await keepAwake();
      await runAfterDrive1(baseRoot, {
        skipStep2: true,
        reportDrive1Dir: drive1View || baseRoot,
        reportDrive2Dir: baseRoot,
        packMode,
        compressConfig,
        notes: [`Upload thẳng từ Ổ 2 (${baseRoot}, ${isCompressedLabel}) lên Google Drive.`],
      });
      return;
    }

    await uploadSelectedItemsToDrive({
      sourceLabel: 'Ổ 2',
      sourceDir: baseRoot,
      reportDrive1Dir: drive1View || baseRoot,
      reportDrive2Dir: baseRoot,
      pathsToUse,
      packMode,
      compressConfig,
    });
  };

  // ---- Chép lẻ: Thẻ ➔ Ổ 1, Ổ 1 ➔ Ổ 2 (nút ➔, kéo thả, chuột phải) ----
  const handleCopyCardToDrive1Only = async (overrideSelectedPaths?: string[]) => {
    const api = window.frameBackup;
    if (!api || isBusy()) return;
    if (!cardPath || isDemoPath(cardPath)) {
      showToast('Hãy chọn thư mục Thẻ nhớ / Nguồn thật ở Cột 1.');
      return;
    }
    if (!drive1View) {
      showToast('Hãy mở thư mục đích ở Ổ 1 (Cột 2) trước khi copy.');
      return;
    }
    if (!confirmDest(drive1View, 'd1')) return;
    const d1Dir = resolveCardDestOnDrive1(drive1View);
    const pathsToUse = overrideSelectedPaths ?? Array.from(cardSelected);
    const req1 = await confirmCopyPlan(buildCardCopyRequest(d1Dir, pathsToUse), 'Thẻ nhớ ➔ Ổ 1');
    if (!req1) return;
    progress.set({ step1: null });
    const end = await beginRun();
    if (!end) return;
    let shouldChainUpload = false;
    let res1Summary: CopyVerifySummary | null = null;
    setCopyingCardToD1(true);
    setAutoUploadQueued(false);
    const d1Label = [cardLabel || baseNameOf(trimTrailingSeparators(cardPath)), baseNameOf(trimTrailingSeparators(d1Dir)) || showName]
      .filter(Boolean)
      .join(' → ');
    const startedAt = Date.now();
    try {
      await keepAwake();
      const res1 = await api.startCopyVerify(req1);
      if (res1.success) {
        if (pathsToUse.length === 0) markCardVerified(res1);
        const elapsedMs = Date.now() - startedAt;
        const avgSpeed = calcSpeedMBs(res1.totalBytes, startedAt);
        notifyTelegram(
          `✅ TAHY MEDIA — Xong Chép & Verify Thẻ ➔ Ổ 1 (XXHash64)\n` +
            `• Thẻ/Show: ${d1Label}\n` +
            `• File: ${res1.verifiedFiles} (${formatBytes(res1.totalBytes)})\n` +
            `• Tốc độ TB: ${avgSpeed} MB/s · Thời gian: ${formatElapsedDuration(elapsedMs)}`
        );
        setLastCopiedDrive1Dir(d1Dir);
        await handleCopyAftermath(res1);
        if (d1Dir !== drive1View) drive1Nav.go(d1Dir);
        else await refreshDrive1View();
        await shared.reloadSystem();
        if (autoUploadAfterD1Ref.current) {
          shouldChainUpload = true;
          res1Summary = res1;
          showToast(`✅ Xong Ổ 1 (${res1.verifiedFiles} file) — đang tự động Up thẳng lên Google Drive (bỏ qua Ổ 2)...`);
        } else {
          showToast(`✅ Đã copy & Verify ${res1.verifiedFiles} file sang Ổ 1 (${d1Dir})!`);
        }
      } else if (res1.error !== CANCELLED) {
        const errMsg = res1.error || 'Lỗi không xác định';
        showToast(`❌ Lỗi copy sang Ổ 1: ${errMsg}`);
        notifyTelegramError('Copy Thẻ ➔ Ổ 1', d1Label, errMsg);
      }
    } catch (err) {
      const msg = errorText(err);
      showToast(`❌ Lỗi copy sang Ổ 1: ${msg}`);
      notifyTelegramError('Copy Thẻ ➔ Ổ 1', d1Label, msg);
    } finally {
      setCopyingCardToD1(false);
      setAutoUploadQueued(false);
      end();
    }
    if (shouldChainUpload && res1Summary) {
      const sh = latest.current.shared;
      if (!sh.driveAuth.signedIn || !parseGoogleDriveFolderId(sh.driveLink)) {
        showToast('⚠️ Chưa đăng nhập Google Drive hoặc thiếu link thư mục ở Cột 4 — đã bỏ qua tự động Up Drive.');
        return;
      }
      const packMode = resolveEffectivePackMode(sh.uploadPack, sh.packMode);
      await runAfterDrive1(d1Dir, {
        skipStep2: true,
        packMode,
        card: cardRecordFrom(res1Summary),
        skippedOldFiles: dateFilterMode === 'target-only' ? res1Summary.skippedFiles : 0,
        keptMismatchFiles: dateFilterMode === 'all' ? countMismatchFiles(dateGroups) : 0,
        notes: [
          ...(pathsToUse.length > 0 ? [`Chỉ chép ${pathsToUse.length} mục đang chọn trên thẻ.`] : []),
          `Tự động Up thẳng Google Drive sau khi chép xong Thẻ ➔ Ổ 1 (${packMode === 'none' ? 'không nén' : 'có nén'}), bỏ qua Ổ 2.`,
        ],
      });
    }
  };

  // v1.7: tự kiểm tra chuẩn 3-2-1 từ verify-ledger.json để hiển thị huy hiệu "An toàn để format thẻ"
  // v1.2.0: chỉ báo đúng thành phần thật sự chưa sẵn sàng (bỏ qua Ổ 2 khi công tắc tắt; không báo thiếu Ổ 1 khi Ổ 1 đã mở)
  const [formatSafeStatus, setFormatSafeStatus] = useState<{ safe: boolean; missing: string[] } | null>(null);
  const [uploadedPaths, setUploadedPaths] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const api = window.frameBackup;
    if (!api || !drive1View || isDemoPath(drive1View)) {
      setFormatSafeStatus(null);
      setUploadedPaths(new Set());
      return;
    }
    let cancelled = false;
    void api.getShowLedger(drive1View).then((ledger) => {
      if (cancelled) return;
      const missing: string[] = [];
      if (!drive1View && (!ledger.card || !ledger.card.hashVerified)) missing.push('Ổ 1');
      if (includeDrive2 && !layout.drive2Collapsed && !ledger.drive2) missing.push('Ổ 2');
      if (!ledger.drive) missing.push('Drive');
      setFormatSafeStatus({ safe: missing.length === 0, missing });
      if (ledger.drive) {
        // Đánh dấu mọi file đang hiển thị trong thư mục đã upload Drive thành công
        const next = new Set<string>();
        for (const f of drive1Files) {
          if (!f.isDirectory) next.add(f.fullPath);
        }
        setUploadedPaths(next);
      } else {
        setUploadedPaths(new Set());
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [drive1View, drive1Files, includeDrive2, layout.drive2Collapsed, isRunning, waitingSlot]);

  // v1.2.1: Lọc file theo danh sách mã khách gửi trên Cột 2 (Ổ 1)
  const [pipelineCollapsed, setPipelineCollapsed] = useState(true);
  const [pendingCheckpoints, setPendingCheckpoints] = useState<PendingUploadCheckpoint[]>([]);
  const [clientFilterOpen, setClientFilterOpen] = useState(false);
  const [lastCopiedDrive1Dir, setLastCopiedDrive1Dir] = useState<string>('');
  const [lastCopiedDrive2Dir, setLastCopiedDrive2Dir] = useState<string>('');
  const [activeDriveRoute, setActiveDriveRoute] = useState<TransferRouteData | null>(null);

  const buildDriveRoute = (sourcePath: string, overrideFolderId?: string, overrideFolderName?: string): TransferRouteData => {
    const fId = overrideFolderId || parseGoogleDriveFolderId(shared.driveLink) || '';
    const accEmail =
      shared.driveAccounts.find((a) => (a.accountId || 'primary') === (shared.selectedDriveAccountId || 'primary'))?.email ||
      shared.driveAuth.email ||
      shared.selectedDriveAccountId ||
      'Google Drive';
    const fName = overrideFolderName || shared.driveFolderCheck?.folderName || (fId ? `Thư mục (${fId.slice(0, 8)}…)` : 'Chưa chọn thư mục Drive');
    const camSub = tab.camFolder.trim();
    const toText = [accEmail, fName, camSub].filter(Boolean).join(' / ');
    const toDriveLink =
      shared.driveFolderCheck?.webViewLink ||
      (fId ? `https://drive.google.com/drive/folders/${fId}` : undefined);
    return {
      fromText: sourcePath,
      fromLocalPath: sourcePath || undefined,
      toText,
      toDriveLink,
    };
  };

  // v1.4.3: Tự phát hiện phiên upload Google Drive chưa hoàn tất khi mở lại app
  useEffect(() => {
    if (!active || !window.frameBackup?.listUploadCheckpoints) return;
    void window.frameBackup.listUploadCheckpoints().then((list) => {
      if (Array.isArray(list)) setPendingCheckpoints(list);
    }).catch(() => {});
  }, [active, isRunning]);

  const handleResumeCheckpoint = async (cp: PendingUploadCheckpoint) => {
    const api = window.frameBackup;
    if (!api || isBusy()) return;
    const end = await beginRun();
    if (!end) return;
    progress.set({ step4: null });
    try {
      await keepAwake();
      showToast(`▶ Đang tiếp tục upload ${cp.totalCount} file (Smart Skip + Resume)...`);
      const firstCpLocal = cp.items[0]?.localPath ? parentDirOf(cp.items[0].localPath) : drive1View;
      setActiveDriveRoute(buildDriveRoute(firstCpLocal || 'Ổ cứng', cp.parentFolderId, cp.folderName));
      const res = await api.uploadToGoogleDrive({
        accountId: cp.accountId || 'primary',
        jobId,
        parentFolderId: cp.parentFolderId,
        folderName: cp.folderName,
        createProjectSubfolder: cp.createProjectSubfolder,
        items: cp.items,
        compressConfig: cp.compressConfig,
        checkpointId: cp.id,
        taskLabel: 'Tiếp tục Up Ổ → Drive (Resume)',
        origin: 'desktop',
        sourceLabel: firstCpLocal || undefined,
      });
      if (res.success) {
        showToast(`✅ Tiếp tục upload hoàn tất (${res.filesUploaded} file${res.dedupedFiles ? `, bỏ qua ${res.dedupedFiles} file đã lên đủ` : ''})!`);
        setPendingCheckpoints((prev) => prev.filter((x) => x.id !== cp.id));
        if (shared.driveLink) void shared.checkDriveLink(shared.driveLink, true);
      } else if (res.error && res.error !== CANCELLED) {
        showToast(`❌ Lỗi tiếp tục upload: ${res.error}`);
      }
    } finally {
      end();
    }
  };

  const handleDiscardCheckpoint = async (cpId: string) => {
    await window.frameBackup?.discardUploadCheckpoint?.(cpId);
    setPendingCheckpoints((prev) => prev.filter((x) => x.id !== cpId));
  };

  // v1.4.3: Đưa file/thư mục vào Thùng rác (CHỈ cho Ổ 1 / Ổ 2; tuyệt đối không cho Cột 1 Thẻ nhớ)
  const handleTrashPaths = async (col: 'd1' | 'd2', paths: string[]) => {
    const api = window.frameBackup;
    if (!api?.trashPaths || paths.length === 0) return;
    const list = col === 'd1' ? drive1Files : drive2Files;
    const hasDir = paths.some((p) => list.find((f) => f.fullPath === p)?.isDirectory);
    if (paths.length > 1 || hasDir) {
      const ok = window.confirm(
        `Đưa ${paths.length} mục${hasDir ? ' (có chứa thư mục)' : ''} trên ${col === 'd1' ? 'Ổ 1' : 'Ổ 2'} vào Thùng rác?\n(Ảnh RAW có .xmp đi kèm cũng sẽ được đưa vào Thùng rác.)`
      );
      if (!ok) return;
    }
    const res = await api.trashPaths(paths);
    if (res.ok) {
      showToast(`🗑 Đã đưa ${res.trashed} mục${res.trashedXmp > 0 ? ` (+${res.trashedXmp} XMP)` : ''} vào Thùng rác.`);
    } else {
      showToast(`⚠️ Đưa vào Thùng rác: ${res.trashed} xong, lỗi: ${res.error || 'không rõ'}`);
    }
    if (col === 'd1') void refreshDrive1View();
    else void refreshDrive2View();
  };
  const [clientFilterPaths, setClientFilterPaths] = useState<Set<string> | null>(null);
  const [externalSelectedD1, setExternalSelectedD1] = useState<Set<string> | null>(null);
  useEffect(() => {
    setClientFilterPaths(null);
    setExternalSelectedD1(null);
  }, [drive1View]);

  const displayedDrive1Files = useMemo(() => {
    if (!clientFilterPaths) return drive1Files;
    return drive1Files.filter((f) => clientFilterPaths.has(f.fullPath));
  }, [drive1Files, clientFilterPaths]);

  const handleCopyClientSelects = async (matchedPaths: string[], sidecarPaths: string[], folderName: string) => {
    const api = window.frameBackup;
    if (!api || !drive1View || isBusy()) return;
    const allPaths = Array.from(new Set([...matchedPaths, ...sidecarPaths]));
    if (allPaths.length === 0) return;
    const destDir = joinPath(drive1View, folderName);
    setIsRunning(true);
    try {
      const res = await api.startCopyVerify({
        jobId,
        stage: 'drive1-to-drive2',
        sourceDir: drive1View,
        destDir,
        engine: shared.copyEngine,
        targetDate: shared.targetDate,
        overnightMode: shared.overnightMode,
        conflictPolicy: 'skip',
        selectedFilePaths: allPaths,
      });
      if (res.success) {
        showToast(`✅ Đã copy ${matchedPaths.length} file${sidecarPaths.length > 0 ? ` (+${sidecarPaths.length} XMP)` : ''} vào "${folderName}"`);
        void refreshDrive1View();
      } else {
        showToast(`❌ Lỗi copy selects: ${res.error || 'Không rõ nguyên nhân'}`);
      }
    } catch (err) {
      showToast(`❌ Lỗi copy selects: ${errorText(err)}`);
    } finally {
      setIsRunning(false);
    }
  };

  // v1.2.0: Quick Look (Space), Show gần đây ở Ổ 1 (8 thư mục), ref ô tìm kiếm Ổ 1, hàng đợi nhiều thư mục
  const [quickLookEntry, setQuickLookEntry] = useState<FileEntry | null>(null);
  const [quickLookSource, setQuickLookSource] = useState<'card' | 'd1'>('card');
  const drive1SearchRef = useRef<HTMLInputElement>(null);
  const [recentDrive1Dirs, setRecentDrive1Dirs] = useState<string[]>(() =>
    loadSavedJson(STORAGE_KEYS.recentDrive1Dirs, isStringArray, () => [])
  );
  useEffect(() => {
    if (!drive1View || isDemoPath(drive1View)) return;
    setRecentDrive1Dirs((prev) => {
      const next = [drive1View, ...prev.filter((p) => p.toLowerCase() !== drive1View.toLowerCase())].slice(0, 8);
      saveToStorage({ [STORAGE_KEYS.recentDrive1Dirs]: next });
      return next;
    });
  }, [drive1View]);

  const [uploadQueue, setUploadQueue] = useState<Array<{ sourceDir: string; selectedPaths: string[]; label: string }>>([]);
  const queueRunningRef = useRef(false);
  const handleAddToQueue = () => {
    if (!drive1View) {
      showToast('Hãy mở thư mục ở Ổ 1 trước khi thêm vào hàng đợi.');
      return;
    }
    const sel = d1Selected.size > 0 ? Array.from(d1Selected) : [];
    const label = sel.length > 0
      ? `${baseNameOf(trimTrailingSeparators(drive1View)) || drive1View} (${sel.length} mục)`
      : baseNameOf(trimTrailingSeparators(drive1View)) || drive1View;
    setUploadQueue((prev) => [...prev, { sourceDir: drive1View, selectedPaths: sel, label }]);
    showToast(`➕ Đã thêm "${label}" vào hàng đợi Drive.`);
  };
  useEffect(() => {
    if (isRunning || waitingSlot || queueRunningRef.current || uploadQueue.length === 0) return;
    if (!shared.driveAuth.signedIn || !parseGoogleDriveFolderId(shared.driveLink)) return;
    const [nextJob, ...rest] = uploadQueue;
    queueRunningRef.current = true;
    setUploadQueue(rest);
    showToast(`▶️ Đang chạy hàng đợi: "${nextJob.label}" (còn ${rest.length} job chờ)`);
    void handleUploadOnly(nextJob.selectedPaths, nextJob.sourceDir).finally(() => {
      queueRunningRef.current = false;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRunning, waitingSlot, uploadQueue.length, shared.driveAuth.signedIn, shared.driveLink]);

  useEffect(() => {
    if (!active) return;
    shared.registerDemoMismatch?.(() => handleLoadDemoMismatch());
    return () => shared.registerDemoMismatch?.(null);
  });

  // v1.2.0: Phím tắt toàn app (Cmd/Ctrl+L, Cmd/Ctrl+R, Cmd/Ctrl+2, Cmd/Ctrl+K)
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (k === 'l') {
        e.preventDefault();
        shared.openLutDelog?.(drive1View || '');
      } else if (k === 'r') {
        e.preventDefault();
        shared.openPhotoCull?.(drive1View || '');
      } else if (k === '2') {
        e.preventDefault();
        layout.toggleDrive2Collapsed();
      } else if (k === 'k') {
        e.preventDefault();
        drive1SearchRef.current?.focus();
        drive1SearchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, drive1View, shared, layout]);

  const handleToggleAutoUploadAfterD1 = () => {
    if (!autoUploadAfterD1Ref.current) {
      if (!shared.driveAuth.signedIn || !parseGoogleDriveFolderId(shared.driveLink)) {
        showToast('Hãy đăng nhập Google Drive và dán link thư mục ở Cột 4 trước khi bật tự Up Drive.');
        return;
      }
      setAutoUploadQueued(true);
      showToast('⏳ Đã hẹn: chép xong Ổ 1 sẽ tự động Up thẳng lên Google Drive (bỏ qua Ổ 2).');
    } else {
      setAutoUploadQueued(false);
      showToast('Đã hủy hẹn tự động Up Drive sau khi chép xong Ổ 1.');
    }
  };

  /**
   * Chép giữa 2 ổ (verify XXHash64, có sổ verify). Có `paths`: chép các mục đó (từ thư mục chứa chúng) vào `destDir`.
   * Không có: chép cả thư mục `sourceDir` vào `destDir` (thành destDir\\<tên thư mục>).
   */
  const copyDriveToDrive = async (sourceDir: string, destView: string, paths: string[], to: 'd1' | 'd2') => {
    const api = window.frameBackup;
    if (!api || isBusy()) return;
    const from = to === 'd2' ? 'Ổ 1' : 'Ổ 2';
    if (!sourceDir || !destView) {
      showToast(`Hãy mở thư mục ở cả ${from} và ${COL_NAME[to]}.`);
      return;
    }
    if (!confirmDest(destView, to)) return;
    const src = trimTrailingSeparators(sourceDir) || sourceDir;
    const destDir = paths.length > 0 ? destView : folderCopyTarget(src, destView);
    if (paths.length === 0 && src.toLowerCase() === (trimTrailingSeparators(destDir) || destDir).toLowerCase()) {
      showToast('Nguồn và đích là cùng 1 thư mục.');
      return;
    }
    const route = `${from} ➔ ${COL_NAME[to]}`;
    const req2 = await confirmCopyPlan(
      {
        jobId,
        stage: 'drive1-to-drive2',
        sourceDir: src,
        destDir,
        engine: shared.copyEngine,
        selectedFilePaths: paths.length > 0 ? paths : undefined,
      },
      route
    );
    if (!req2) return;
    progress.set({ step2: null });
    const end = await beginRun();
    if (!end) return;
    const startedAt = Date.now();
    const folderLabel = baseNameOf(trimTrailingSeparators(src)) || showName;
    try {
      await keepAwake();
      const res2 = await api.startCopyVerify(req2);
      if (res2.success) {
        const elapsedMs = Date.now() - startedAt;
        const avgSpeed = calcSpeedMBs(res2.totalBytes, startedAt);
        notifyTelegram(
          `✅ TAHY MEDIA — Xong Sao lưu ${route} (XXHash64)\n` +
            `• Show/Thư mục: ${folderLabel}\n` +
            `• File: ${res2.verifiedFiles} (${formatBytes(res2.totalBytes)})\n` +
            `• Tốc độ TB: ${avgSpeed} MB/s · Thời gian: ${formatElapsedDuration(elapsedMs)}`
        );
        if (to === 'd2') setLastCopiedDrive2Dir(destDir);
        else setLastCopiedDrive1Dir(destDir);
        await handleCopyAftermath(res2);
        await (to === 'd2' ? refreshDrive2View() : refreshDrive1View());
        await shared.reloadSystem();
        showToast(`✅ Đã chép & Verify ${res2.verifiedFiles} file (${route}) vào ${destDir}`);
      } else if (res2.error !== CANCELLED) {
        const errMsg = res2.error || 'Lỗi không xác định';
        showToast(`❌ Lỗi chép ${route}: ${errMsg}`);
        notifyTelegramError(`Sao lưu ${route}`, folderLabel, errMsg);
      }
    } catch (err) {
      const msg = errorText(err);
      showToast(`❌ Lỗi chép ${route}: ${msg}`);
      notifyTelegramError(`Sao lưu ${route}`, folderLabel, msg);
    } finally {
      end();
    }
  };

  const handleCopyDrive1ToDrive2Only = async (overrideSelectedPaths?: string[]) => {
    const pathsToUse = overrideSelectedPaths ?? Array.from(d1Selected);
    const src = pathsToUse.length > 0 ? parentDirOf(pathsToUse[0]) : resolveDrive1Source();
    await copyDriveToDrive(src, drive2View, pathsToUse, 'd2');
  };

  // ---- Sao chép / Dán giữa các cột (Ctrl+C / Ctrl+V / chuột phải) ----
  const isDriveMode = layout.viewMode === 'd1-drive';
  const activeDriveTabNum = Math.max(0, shared.tabs.findIndex((t) => t.id === shared.activeTabId)) + 1;
  const isMacOs = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);

  const copyToClip = (from: ColumnId, paths: string[]) => {
    if (paths.length === 0) return;
    setClip({ from, paths });
    if (isDriveMode && from === 'd1') {
      showToast(
        `📋 Đã copy ${paths.length} mục — qua khung Google Drive bấm ${isMacOs ? 'Cmd+V' : 'Ctrl+V'} (hoặc chuột phải → Dán) để tải lên`
      );
      return;
    }
    showToast(`📋 Đã sao chép ${paths.length} mục ở ${COL_NAME[from]} — mở cột đích, chuột phải > Dán (Ctrl+V).`);
  };

  const pasteIntoDrive = () => {
    if (!clip || clip.paths.length === 0) {
      showToast(`Chưa copy mục nào (chọn file/thư mục rồi bấm ${isMacOs ? 'Cmd+C' : 'Ctrl+C'}).`);
      return;
    }
    if (!shared.driveAuth.signedIn) {
      showToast('Hãy đăng nhập tài khoản Google Drive trước khi dán.');
      return;
    }
    if (!parseGoogleDriveFolderId(shared.driveLink)) {
      showToast('Hãy chọn hoặc mở thư mục Google Drive đích trước khi dán.');
      return;
    }
    const srcDir = parentDirOf(clip.paths[0]) || drive1View;
    void handleUploadOnly(clip.paths, srcDir, 'Copy/Paste → Drive');
  };
  const pasteLabel = (to: ColumnId): { label: string; disabled: boolean } => {
    if (!clip) return { label: 'Paste', disabled: true };
    const ok = (clip.from === 'card' && to === 'd1') || (clip.from === 'd1' && to === 'd2') || (clip.from === 'd2' && to === 'd1');
    return { label: `Paste ${clip.paths.length} item${clip.paths.length > 1 ? 's' : ''} from ${COL_EN[clip.from]} (verify)`, disabled: !ok || busy };
  };
  const pasteInto = (to: ColumnId) => {
    if (!clip) {
      showToast('Chưa sao chép mục nào (chọn file rồi Ctrl+C hoặc chuột phải > Sao chép).');
      return;
    }
    const { from, paths } = clip;
    if (from === 'card' && to === 'd1') void handleCopyCardToDrive1Only(paths);
    else if (from === 'd1' && to === 'd2') void copyDriveToDrive(parentDirOf(paths[0]), drive2View, paths, 'd2');
    else if (from === 'd2' && to === 'd1') void copyDriveToDrive(parentDirOf(paths[0]), drive1View, paths, 'd1');
    else if (from === to) showToast('Không dán vào chính cột đã sao chép (app không chép trùng trong cùng thư mục).');
    else if (to === 'card') showToast('Không dán vào Thẻ nhớ — thẻ chỉ là nguồn, app không ghi lên thẻ.');
    else showToast('Thẻ nhớ chỉ chép sang Ổ 1 (Ổ 2 là bản sao lưu của Ổ 1).');
  };

  // ---- Thư mục mới / Đổi tên / Thuộc tính ----
  const colDir = (col: ColumnId) => (col === 'card' ? cardPath : col === 'd1' ? drive1View : drive2View);
  const refreshCol = (col: ColumnId) =>
    col === 'card' ? refreshCardSmart(cardPath) : col === 'd1' ? refreshDrive1View() : refreshDrive2View();
  function openNewFolder(col: ColumnId, parentOverride?: string) {
    const parent = parentOverride ?? colDir(col);
    if (col === 'card') {
      showToast('App không ghi lên thẻ nhớ (thẻ chỉ là nguồn) — tạo thư mục ở Ổ 1 hoặc Ổ 2.');
      return;
    }
    if (!parent || isDemoPath(parent) || !window.frameBackup?.createFolder) {
      showToast('Hãy mở 1 thư mục trước.');
      return;
    }
    setNamePrompt({
      title: `Thư mục mới trong ${COL_NAME[col]}`,
      label: parent,
      initial: showName || 'Thư mục mới',
      confirmLabel: 'Tạo',
      onSubmit: async (name) => {
        const r = await window.frameBackup!.createFolder(parent, name);
        if (!r.ok) return r.message;
        showToast(`📁 ${r.message}`);
        await refreshCol(col);
        return null;
      },
    });
  }
  const openRenamePath = (col: ColumnId, fullPath: string) => {
    if (col === 'card' || isDemoPath(fullPath) || !window.frameBackup?.renamePath) return;
    const oldName = baseNameOf(trimTrailingSeparators(fullPath)) ?? fullPath;
    setNamePrompt({
      title: 'Đổi tên',
      label: fullPath,
      initial: oldName,
      confirmLabel: 'Đổi tên',
      onSubmit: async (name) => {
        const r = await window.frameBackup!.renamePath(fullPath, name);
        if (!r.ok) return r.message;
        showToast(r.message);
        // Đang mở chính thư mục đó (hoặc bên trong) => đi theo tên mới
        const nav = col === 'd1' ? drive1Nav : drive2Nav;
        const old = trimTrailingSeparators(fullPath);
        if (r.path && isSameOrInside(nav.path, old)) nav.reset(r.path + nav.path.slice(old.length));
        else await refreshCol(col);
        return null;
      },
    });
  };
  const openRename = (col: ColumnId, file: FileEntry) => openRenamePath(col, file.fullPath);
  const openProperties = (fullPath: string) => {
    if (!fullPath || isDemoPath(fullPath)) return;
    setPropsPath(fullPath);
  };

  const commandFor =
    (col: ColumnId) =>
    (cmd: ListCommand, targets: string[], focused: FileEntry | null) => {
      if (cmd === 'copy') copyToClip(col, targets);
      else if (cmd === 'paste') pasteInto(col);
      else if (cmd === 'newFolder') openNewFolder(col);
      else if (cmd === 'rename' && focused && col !== 'card') openRename(col, focused);
      else if (cmd === 'trash' && col !== 'card' && targets.length > 0) void handleTrashPaths(col, targets);
      else if (cmd === 'properties') openProperties(focused?.fullPath ?? colDir(col));
    };

  // Chuột phải trên ổ đĩa / cây thư mục / thanh địa chỉ của từng cột
  const pathActionsFor = (col: ColumnId): PathMenuActions => ({
    open: (p) => (col === 'card' ? cardNav.go(p) : col === 'd1' ? drive1Nav.go(p) : drive2Nav.go(p)),
    reveal: (p) => void window.frameBackup?.openPath(p),
    newFolderIn: col === 'card' ? undefined : (parent) => openNewFolder(col, parent),
    rename: col === 'card' ? undefined : (p) => openRenamePath(col, p),
    properties: openProperties,
    eject: (mount) => {
      if (cardPath && cardPath.toLowerCase().startsWith(mount.toLowerCase())) void handleSafeEject();
      else void window.frameBackup?.safeEject(mount).then((r) => showToast(r.message));
    },
    refresh: () => void refreshCol(col),
  });

  const handleCancel = async () => {
    const api = window.frameBackup;
    if (!api) return;
    setAutoUploadQueued(false);
    await api.cancelCopy(jobId);
    await api.cancelPackaging(jobId);
    await api.cancelDriveUpload(jobId);
    await api.stopWatch(jobId);
    progress.set({ watch: null });
    setWatching(false);
    showToast('Đã dừng chuỗi sao lưu của thẻ này.');
  };

  const handleSafeEject = async () => {
    const api = window.frameBackup;
    if (!api || !cardPath) return;
    if (isRunning || watching) {
      showToast('⛔ Đang chép / Watch — không Eject thẻ lúc này. Bấm Dừng hoặc chờ xong.');
      return;
    }
    const cardRoot = (cardDriveInfo?.mountPath ?? cardPath).toLowerCase();
    if (!shared.verifiedCardRoots.has(cardRoot)) {
      const ok = window.confirm(
        'Thẻ này CHƯA được chép & verify xong trong phiên làm việc này.\nVẫn Eject thẻ? (Chỉ format thẻ sau khi đã chắc chắn có bản sao.)'
      );
      if (!ok) return;
    }
    const res = await api.safeEject(cardPath);
    showToast(res.message);
    if (res.ok) {
      cardNav.reset('');
      setCardFiles([]);
      await shared.reloadSystem();
    }
  };

  const handleLoadDemoMismatch = () => {
    setCardPath('DEMO_SD_CARD (Dữ liệu mô phỏng)');
    setCardFiles(createDemoCardFiles(shared.targetDate));
    setDateFilterMode('all');
    setAlertDismissed(false);
  };

  handlePickFolderRef.current = (col) => handlePickFolder(col);
  const handlePickFolder = async (col: 1 | 2 | 3) => {
    const api = window.frameBackup;
    if (!api) {
      showToast('Chức năng chọn thư mục hệ thống hoạt động khi chạy bằng Electron (npm run dev).');
      return;
    }
    const titles = {
      1: 'Chọn Thẻ nhớ / Thư mục Nguồn (Cột 1)',
      2: 'Chọn thư mục đích Ổ 1 — Làm việc (app chép thẳng vào thư mục này)',
      3: 'Chọn thư mục đích Ổ 2 — Sao lưu (app chép thẳng vào thư mục này)',
    };
    const picked = await api.pickDirectory(titles[col]);
    if (!picked) return;
    if (col === 1) selectCardSource(picked);
    else if (col === 2) drive1Nav.go(picked);
    else drive2Nav.go(picked);
  };

  // Kéo & thả: Thẻ -> Ổ 1, Ổ 1 -> Ổ 2 (tự bung Cột 3 nếu đang thu gọn), Ổ 2 -> Drive
  const drive1Drop = useDropZone(DRAG_TYPES.cardFiles, (paths) => void handleCopyCardToDrive1Only(paths));
  const drive2Drop = useDropZone(DRAG_TYPES.drive1Files, (paths) => {
    layout.setDrive2Collapsed(false);
    void handleCopyDrive1ToDrive2Only(paths);
  });
  const driveDropFromD2 = useDropZone(DRAG_TYPES.drive2Files, (paths) => void handleUploadFromDrive2(paths));
  const driveDropFromD1 = useDropZone(DRAG_TYPES.drive1Files, (paths) => void handleUploadOnly(paths, drive1View, 'Kéo thả → Drive'));
  const driveDrop = layout.viewMode === 'd1-drive' ? driveDropFromD1 : driveDropFromD2;

  // Tự động bung Cột 3 khi kéo file rê qua thanh thu gọn
  useEffect(() => {
    if (drive2Drop.isOver && layout.drive2Collapsed) {
      layout.setDrive2Collapsed(false);
    }
  }, [drive2Drop.isOver, layout]);

  // ---- Menu chuột phải / mở file ----
  const busy = isRunning || waitingSlot;
  const { cardMenuActions, drive1MenuActions, drive2MenuActions, buildDriveColumnMenu } = createWorkspaceMenus({
    busy,
    cardPath,
    drive1View,
    drive2View,
    d1SelectedCount: d1Selected.size,
    d2SelectedCount: d2Selected.size,
    shared,
    navigateCard: cardNav.go,
    navigateDrive1: drive1Nav.go,
    navigateDrive2: drive2Nav.go,
    refreshCardSmart,
    refreshDrive1View,
    refreshDrive2View,
    onCopyCardToDrive1: (paths) => void handleCopyCardToDrive1Only(paths),
    onCopyDrive1ToDrive2: (paths) => void handleCopyDrive1ToDrive2Only(paths),
    onUploadFromDrive2: (paths) => void handleUploadFromDrive2(paths),
    onUploadOnly: () => void handleUploadOnly(),
    copyToClip,
    pasteLabel,
    pasteInto,
    openNewFolder,
    openRename,
    onTrash: (col, paths) => void handleTrashPaths(col, paths),
    openProperties,
    isDriveMode,
    drivePasteCount: isDriveMode && clip?.from === 'd1' ? clip.paths.length : 0,
    onPasteToDrive: pasteIntoDrive,
  });

  const copyCount = cardSelected.size > 0 ? cardSelected.size : displayedFileList.length;
  const copyBytes = cardSelected.size > 0 ? selectedCardBytes : totalCardBytes;
  const copySet = useMemo(
    () => (cardSelected.size > 0 ? cardFiles.filter((f) => cardSelected.has(f.fullPath)) : displayedFileList),
    [cardSelected, cardFiles, displayedFileList]
  );
  const xmlExtra = useMemo(
    () => (shared.includeSidecarXml ? countSidecarXml(copySet, cardFiles) : 0),
    [shared.includeSidecarXml, copySet, cardFiles]
  );
  const d2Target = drive2View ? (d1Selected.size > 0 ? drive2View : folderCopyTarget(drive1View, drive2View)) : '';

  return (
    <div className={active ? 'flex-1 min-h-0 flex flex-col' : 'hidden'}>
      {/* v2.5.21: Ẩn hoàn toàn thanh WorkspaceActionBar (và khoảng đen trống) khi đang ở tab DRIVE */}
      {!isDriveMode && (
      <WorkspaceActionBar
        tabs={shared.tabs}
        activeTabId={shared.activeTabId}
        tabStatuses={shared.tabStatuses}
        onSelectTab={shared.onSelectTab}
        onAddTab={shared.onAddTab}
        onCloseTab={shared.onCloseTab}
        camFolder={tab.camFolder}
        onCamFolderChange={onCamFolderChange}
        drive1View={drive1View}
        d1SelectedCount={d1Selected.size}
        busy={busy}
        isRunning={isRunning}
        waitingSlot={waitingSlot}
        watching={watching}
        cardMode={cardMode}
        includeDrive2={includeDrive2}
        onToggleIncludeDrive2={toggleIncludeDrive2}
        copyingCardToD1={copyingCardToD1}
        autoUploadAfterD1={autoUploadAfterD1}
        onToggleAutoUploadAfterD1={handleToggleAutoUploadAfterD1}
        uploadPack={shared.uploadPack}
        onUploadPackChange={shared.setUploadPack}
        driveCompressPreset={driveCompressPreset}
        onDriveCompressPresetChange={handleDriveCompressPresetChange}
        packMode={shared.packMode}
        packOutputDir={shared.packOutputDir}
        onPackOutputDirChange={shared.setPackOutputDir}
        deletePackAfterUpload={shared.deletePackAfterUpload}
        onDeletePackAfterUploadChange={shared.setDeletePackAfterUpload}
        queueCount={uploadQueue.length}
        onAddToQueue={handleAddToQueue}
        onCreateShowStructure={() => void handleCreateShowStructure()}
        onEditShowStructure={() => setShowStructureModalOpen(true)}
        onOpenProTools={() => setProToolsOpen(true)}
        autoSafeEject={autoSafeEject}
        onToggleAutoSafeEject={() => setAutoSafeEject((v) => !v)}
        onUploadOnly={() => void handleUploadOnly()}
        onTriggerWatchNow={() => void window.frameBackup?.triggerWatchNow(jobId)}
        onRunFullPipeline={() => void handleRunFullPipeline()}
        isDriveMode={false}
      />
      )}

      {/* v2.5.9 (Mục 4): Đã tắt hoàn toàn bảng đỏ Cảnh báo lệch ngày trong tab COPY — mặc định chép thẳng toàn bộ file */}

      {/* v1.4.3: Banner tự phát hiện phiên upload Google Drive chưa hoàn tất (Resume sau khi tắt máy / rớt mạng) */}
      {pendingCheckpoints.length > 0 && !busy && (
        <div className="mx-2.5 mt-2 px-3.5 py-2 rounded-xl bg-orange-500/15 border border-orange-500/40 flex items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-orange-100 min-w-0 truncate">
            <strong className="text-orange-300">Phát hiện phiên Upload Drive chưa hoàn tất:</strong>{' '}
            {pendingCheckpoints[0].folderName || pendingCheckpoints[0].parentFolderId} ({pendingCheckpoints[0].completedCount}/{pendingCheckpoints[0].totalCount} file · {formatBytes(pendingCheckpoints[0].totalBytes)})
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleResumeCheckpoint(pendingCheckpoints[0])}
              className="px-3 py-1 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white text-xs font-bold transition"
            >
              ▶ Tiếp tục upload (Resume)
            </button>
            <button
              type="button"
              onClick={() => void handleDiscardCheckpoint(pendingCheckpoints[0].id)}
              className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 text-xs font-semibold transition"
            >
              Bỏ qua
            </button>
          </div>
        </div>
      )}

      {/* v2.5.19: Tab DRIVE gọn về duy nhất 1 màn hình 2 khung 50/50 kiểu Air Explorer (Tải từ link nằm ngay trong dropdown Khung Trái) */}
      {isDriveMode ? (
        <Suspense fallback={<div className="flex-1 flex items-center justify-center bg-[#09090b] text-xs text-zinc-400">Đang tải giao diện Drive 2 khung...</div>}>
          <AirExplorerDualPane
            isActive={active && isDriveMode}
            drives={shared.drives}
            initialLocalDir={drive1View || shared.drives[0]?.mountPath || '/'}
            driveAccounts={shared.driveAccounts}
            selectedDriveAccountId={shared.selectedDriveAccountId}
            uploadPack={shared.uploadPack}
            onToggleUploadPack={() => shared.setUploadPack(shared.uploadPack === 'none' ? 'pack' : 'none')}
            driveCompressPreset={driveCompressPreset}
            onDriveCompressPresetChange={handleDriveCompressPresetChange}
            busy={busy}
            onOpenAuth={shared.openDriveAuth}
            onOpenLocalCull={(dir) => shared.openPhotoCull?.(dir)}
            onOpenDriveCull={shared.openDriveCull}
            onOpenShare={shared.openDriveShare}
            onUploadLocalToDrive={async (localPaths, sourceDir, destAccountId, destFolderId) => {
              shared.setSelectedDriveAccountId(destAccountId);
              shared.setDriveLink(`https://drive.google.com/drive/folders/${destFolderId}`);
              await handleUploadOnly(
                localPaths.length > 0 ? localPaths : undefined,
                sourceDir,
                'Air Explorer → Drive'
              );
            }}
            onCopyLocalToLocal={async (sourceDir, destDir, paths) => {
              await copyDriveToDrive(sourceDir, destDir, paths, 'd2');
            }}
            onNotify={showToast}
          />
        </Suspense>
      ) : (
      <>
      {!isDriveMode && (
        <div className="px-2.5 pt-2 flex items-center justify-between gap-2 flex-wrap shrink-0">
          <button
            type="button"
            onClick={toggleSmartIncrementalCopy}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11.5px] font-bold transition ${
              smartIncrementalCopy
                ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200 hover:bg-emerald-500/25'
                : 'bg-[#121215] border-white/[0.08] text-zinc-400 hover:text-white'
            }`}
            title="Bật để tự bỏ qua file cùng tên & đúng dung lượng đã có ở ổ đích; tự chép lại file chép dở khác dung lượng (kiểm tra độc lập cho Ổ 1 & Ổ 2)"
          >
            <span>⚡ Chép thông minh (Bỏ qua file đã có):</span>
            <span className={smartIncrementalCopy ? 'text-emerald-300' : 'text-zinc-500'}>
              {smartIncrementalCopy ? 'BẬT' : 'TẮT'}
            </span>
          </button>

          {smartIncrementalCopy && cardPath && !isDemoPath(cardPath) && drive1View && (() => {
            const destSizeByName = new Map<string, number>();
            for (const df of drive1Files) {
              if (!df.isDirectory) destSizeByName.set(df.name.toLowerCase(), df.sizeBytes);
            }
            const candidateFiles =
              cardSelected.size > 0
                ? displayedCardFiles.filter((f) => !f.isDirectory && cardSelected.has(f.fullPath))
                : displayedCardFiles.filter((f) => !f.isDirectory);
            if (candidateFiles.length === 0) return null;
            let skipCnt = 0;
            let newCnt = 0;
            let newBytes = 0;
            for (const cf of candidateFiles) {
              const dstSz = destSizeByName.get(cf.name.toLowerCase());
              if (dstSz !== undefined && dstSz === cf.sizeBytes) {
                skipCnt++;
              } else {
                newCnt++;
                newBytes += cf.sizeBytes;
              }
            }
            return (
              <span className="text-[11.5px] font-semibold text-zinc-300">
                ⚡ <span className="text-orange-300 font-bold">{newCnt} file mới cần chép</span> ({formatBytes(newBytes)}) ·{' '}
                <span className="text-emerald-300 font-bold">Bỏ qua {skipCnt} file đã có</span>
              </span>
            );
          })()}
        </div>
      )}
      {isDriveMode && drive1View && parseGoogleDriveFolderId(shared.driveLink) && (
        <div className="px-2.5 pt-2 shrink-0">
          <TransferRouteInfo
            compact
            route={buildDriveRoute(
              d1Selected.size === 1 ? Array.from(d1Selected)[0] : drive1View
            )}
          />
        </div>
      )}
      <div
        ref={active ? layout.workspaceRef : undefined}
        className="flex-1 flex min-h-0 p-2.5 gap-0"
      >
        <CardColumn
          formatSafeStatus={formatSafeStatus}
          style={layout.columnStyle(1)}
          expanded={layout.expandedCol === 1}
          onToggleExpand={() => layout.toggleExpandCol(1)}
          collapsed={layout.cardCollapsed}
          onToggleCollapse={layout.toggleCardCollapsed}
          onQuickLook={(ent) => {
            setQuickLookSource('card');
            setQuickLookEntry(ent);
          }}
          alertBorder={showBigAlert}
          cardPath={cardPath}
          drives={shared.drives}
          driveInfo={cardDriveInfo}
          cardMode={cardMode}
          onToggleCardMode={() => setCardMode(cardMode === 'ingest' ? 'watch' : 'ingest')}
          dateFilterMode={dateFilterMode}
          allFilesCount={cardFiles.filter((f) => !f.isDirectory).length}
          displayedFiles={displayedCardFiles}
          extensionCounts={cardExtensionCounts}
          quickExtFilter={quickExtFilter}
          onQuickExtFilter={setQuickExtFilter}
          scanning={cardScanning}
          cardRemoved={cardRemoved}
          shotDateProgress={shotDateProgress}
          nav={cardNav}
          includeSidecarXml={shared.includeSidecarXml}
          onIncludeSidecarXml={shared.setIncludeSidecarXml}
          onRefresh={() => cardPath && !isDemoPath(cardPath) && void refreshCardSmart(cardPath)}
          onCommand={commandFor('card')}
          pathActions={pathActionsFor('card')}
          onSelectedChange={setCardSelected}
          totalBytes={totalCardBytes}
          targetDate={shared.targetDate}
          overnightMode={shared.overnightMode}
          onEject={handleSafeEject}
          onSelectSource={selectCardSource}
          onPickFolder={() => handlePickFolder(1)}
          menuActions={cardMenuActions}
        />

        {layout.viewMode === 'full' && (
          <CopyArrowSplitter
            tone="blue"
            title="Bấm nút ➔ để Copy từ Thẻ nhớ sang Ổ 1 • Kéo thanh này để chỉnh độ rộng cột"
            label="Chép sang Ổ 1"
            detail={`${copyCount} file${xmlExtra > 0 ? ` +${xmlExtra} XML` : ''}`}
            sub={formatBytes(copyBytes)}
            buttonTitle={`Chép ${copyCount} file${xmlExtra > 0 ? ` (+${xmlExtra} XML kèm theo)` : ''} · ${formatBytes(copyBytes)} ${cardSelected.size > 0 ? '(đang chọn)' : '(đang hiện)'} vào ${drive1View || 'thư mục đang mở ở Ổ 1'}`}
            disabled={busy || !cardPath || isDemoPath(cardPath) || !drive1View}
            onResizeStart={(e) => layout.startHorizontalResize(0, e)}
            onReset={layout.resetColumns}
            onCopy={() => void handleCopyCardToDrive1Only()}
          />
        )}

        <DriveColumn
          onOpenCull={shared.openPhotoCull}
          onOpenLut={shared.openLutDelog}
          onOpenClientFilter={() => setClientFilterOpen(true)}
          clientFilterCount={clientFilterPaths?.size ?? 0}
          onClearClientFilter={() => {
            setClientFilterPaths(null);
            setExternalSelectedD1(null);
          }}
          externalSelected={externalSelectedD1}
          onExternalSelectedApplied={() => setExternalSelectedD1(null)}
          onQuickUploadOne={(entry) => {
            const stem = entry.name.replace(/\.[^.]+$/, '').toLowerCase();
            const xmp = drive1Files.find(
              (x) => !x.isDirectory && x.extension.toLowerCase() === '.xmp' && x.name.replace(/\.[^.]+$/, '').toLowerCase() === stem
            );
            const paths = xmp ? [entry.fullPath, xmp.fullPath] : [entry.fullPath];
            void handleUploadOnly(paths, drive1View);
          }}
          index={2}
          customTitle={isDriveMode ? `Ổ ${activeDriveTabNum}` : undefined}
          hideMediaToolsBar={isDriveMode}
          lastCopiedDir={lastCopiedDrive1Dir || undefined}
          style={layout.columnStyle(2)}
          expanded={layout.expandedCol === 2}
          onToggleExpand={() => layout.toggleExpandCol(2)}
          nav={drive1Nav}
          drives={shared.drives}
          files={displayedDrive1Files}
          driveInfo={d1DriveInfo}
          insufficient={d1Insufficient}
          isDragOver={drive1Drop.isOver}
          dragCount={cardSelected.size}
          dropHandlers={drive1Drop.handlers}
          onRefresh={() => void refreshDrive1View()}
          onCommand={commandFor('d1')}
          pathActions={pathActionsFor('d1')}
          onPickFolder={() => handlePickFolder(2)}
          menuActions={drive1MenuActions}
          onSelectedChange={setD1Selected}
          dragType={DRAG_TYPES.drive1Files}
          recentDirs={recentDrive1Dirs}
          onQuickLook={(ent) => {
            setQuickLookSource('d1');
            setQuickLookEntry(ent);
          }}
          searchInputRef={drive1SearchRef}
          uploadedPaths={uploadedPaths}
          infoStrip={
            drive1View && isDriveRoot(drive1View) ? (
              <InfoStrip>
                <button
                  className="truncate text-amber-300 hover:text-amber-200 text-left"
                  onClick={() => openNewFolder('d1')}
                  title="Đang mở gốc ổ: nên tạo thư mục cho buổi quay rồi mở nó"
                >
                  ⚠ Đang ở gốc ổ — bấm để tạo Thư mục mới
                </button>
              </InfoStrip>
            ) : undefined
          }
          footerRight={<span className="text-teal-400">Primary</span>}
        />

        {layout.viewMode === 'full' && !layout.drive2Collapsed && (
          <CopyArrowSplitter
            tone="emerald"
            title="Bấm nút ➔ để Sao lưu từ Ổ 1 sang Ổ 2 • Kéo thanh này để chỉnh độ rộng cột"
            label="Sao lưu sang Ổ 2"
            detail={d1Selected.size > 0 ? `${d1Selected.size} mục` : 'Cả thư mục'}
            sub={drive1View ? baseNameOf(trimTrailingSeparators(drive1View)) ?? '' : ''}
            buttonTitle={
              d1Selected.size > 0
                ? `Sao lưu ${d1Selected.size} mục đã chọn vào ${drive2View || 'Ổ 2'}`
                : `Sao lưu cả thư mục đang mở ở Ổ 1 vào ${d2Target || '(chưa mở thư mục Ổ 2)'}`
            }
            disabled={busy || !drive1View || !drive2View}
            onResizeStart={(e) => layout.startHorizontalResize(1, e)}
            onReset={layout.resetColumns}
            onCopy={() => void handleCopyDrive1ToDrive2Only()}
          />
        )}

        <DriveColumn
          index={3}
          lastCopiedDir={lastCopiedDrive2Dir || undefined}
          style={layout.columnStyle(3)}
          expanded={layout.expandedCol === 3}
          onToggleExpand={() => layout.toggleExpandCol(3)}
          collapsed={layout.drive2Collapsed}
          onToggleCollapse={layout.toggleDrive2Collapsed}
          nav={drive2Nav}
          drives={shared.drives}
          files={drive2Files}
          driveInfo={d2DriveInfo}
          insufficient={d2Insufficient}
          isDragOver={drive2Drop.isOver}
          dragCount={d1Selected.size}
          dropHandlers={drive2Drop.handlers}
          onRefresh={() => void refreshDrive2View()}
          onCommand={commandFor('d2')}
          pathActions={pathActionsFor('d2')}
          onPickFolder={() => handlePickFolder(3)}
          menuActions={drive2MenuActions}
          onSelectedChange={setD2Selected}
          dragType={DRAG_TYPES.drive2Files}
          footerRight={<span className="text-emerald-400">Backup</span>}
        />

        <CopyArrowSplitter
          tone="purple"
          title={
            layout.viewMode === 'd1-drive' || layout.drive2Collapsed
              ? 'Bấm nút ➔ để Upload từ Ổ 1 lên Google Drive • Kéo thanh này để chỉnh độ rộng cột'
              : 'Bấm nút ➔ để Upload từ Ổ 2 lên Google Drive • Kéo thanh này để chỉnh độ rộng cột'
          }
          label="Up lên Drive"
          detail={
            layout.viewMode === 'd1-drive' || layout.drive2Collapsed
              ? d1Selected.size > 0
                ? `${d1Selected.size} mục`
                : 'Cả thư mục'
              : d2Selected.size > 0
              ? `${d2Selected.size} mục`
              : 'Cả thư mục'
          }
          sub={shared.uploadPack === 'none' ? 'Không nén' : 'Có nén'}
          buttonTitle={
            layout.viewMode === 'd1-drive' || layout.drive2Collapsed
              ? d1Selected.size > 0
                ? `Upload ${d1Selected.size} mục đang chọn ở Ổ 1 lên Google Drive (${shared.uploadPack === 'none' ? 'Không nén' : 'Có nén'})`
                : `Upload cả thư mục đang mở ở Ổ 1 (${drive1View || 'chưa chọn'}) lên Google Drive (${shared.uploadPack === 'none' ? 'Không nén' : 'Có nén'})`
              : d2Selected.size > 0
              ? `Upload ${d2Selected.size} mục đang chọn ở Ổ 2 lên Google Drive (${shared.uploadPack === 'none' ? 'Không nén' : 'Có nén'})`
              : `Upload cả thư mục đang mở ở Ổ 2 (${drive2View || 'chưa chọn'}) lên Google Drive (${shared.uploadPack === 'none' ? 'Không nén' : 'Có nén'})`
          }
          disabled={
            busy ||
            !(layout.viewMode === 'd1-drive' || layout.drive2Collapsed ? drive1View : drive2View) ||
            !shared.driveAuth.signedIn ||
            !parseGoogleDriveFolderId(shared.driveLink)
          }
          onResizeStart={(e) => layout.startHorizontalResize(2, e)}
          onReset={layout.resetColumns}
          onCopy={() =>
            void (layout.viewMode === 'd1-drive' || layout.drive2Collapsed ? handleUploadOnly() : handleUploadFromDrive2())
          }
        />

        <GoogleDriveColumn
          isActive={active}
          style={layout.columnStyle(4)}
          expanded={layout.expandedCol === 4}
          onToggleExpand={() => layout.toggleExpandCol(4)}
          driveAuth={shared.driveAuth}
          driveAccounts={shared.driveAccounts}
          selectedAccountId={shared.selectedDriveAccountId}
          onSelectAccount={(id) => {
            shared.setSelectedDriveAccountId(id);
            shared.setDriveLink('');
          }}
          driveLink={shared.driveLink}
          parsedFolderId={parseGoogleDriveFolderId(shared.driveLink)}
          folderCheck={shared.driveFolderCheck}
          checkingLink={shared.checkingDriveLink}
          skipReport={shared.postAction === 'upload-only-no-report'}
          onOpenAuth={shared.openDriveAuth}
          onQuickDownload={shared.quickDownloadDriveFile}
          onOpenShare={shared.openDriveShare}
          onOpenDriveCull={shared.openDriveCull}
          onDriveLinkChange={shared.setDriveLink}
          onCheckLink={() => void shared.checkDriveAccess()}
          onRefresh={() => void shared.checkDriveLink(shared.driveLink, false)}
          picking={shared.pickingDriveFolder}
          isDragOver={driveDrop.isOver}
          dragCount={layout.viewMode === 'd1-drive' ? d1Selected.size : d2Selected.size}
          dropHandlers={driveDrop.handlers}
          onContextMenu={(e) => openContextMenu(e, buildDriveColumnMenu())}
          pasteCount={isDriveMode && clip?.from === 'd1' ? clip.paths.length : 0}
          pasteDisabled={busy}
          onPasteToDrive={isDriveMode ? pasteIntoDrive : undefined}
        />
      </div>
      </>
      )}

      {isDriveMode ? (
        <DriveQueuePanel onCancelAll={handleCancel} />
      ) : (
        <>
          {!pipelineCollapsed && (
            <BottomPanelSplitter onResizeStart={layout.startVerticalResize} onReset={layout.resetBottomHeight} />
          )}

          <PipelineBar
            projectName={tab.camFolder.trim() ? `${shared.projectName} · ${tab.camFolder.trim()}` : shared.projectName}
            heightPx={layout.bottomHeight}
            progress={progress}
            activityLogs={shared.activityLogs}
            isRunning={busy || watching}
            includeDrive2={includeDrive2}
            queueCount={uploadQueue.length}
            onCollapsedChange={setPipelineCollapsed}
            onCancel={handleCancel}
            lastCopiedDrive1Dir={lastCopiedDrive1Dir || undefined}
            lastCopiedDrive2Dir={lastCopiedDrive2Dir || undefined}
            activeDriveRoute={activeDriveRoute}
            onPauseDriveUpload={() => {
              void window.frameBackup?.pauseDriveUpload?.(jobId);
              showToast('⏸️ Đang tạm dừng upload Drive (phiên đã lưu để tiếp tục sau)...');
            }}
          />
        </>
      )}

      <ShowStructureModal
        open={showStructureModalOpen}
        folders={showStructureFolders}
        onSave={(next) => {
          setShowStructureFolders(next);
          saveToStorage({ [STORAGE_KEYS.showStructureTemplate]: next });
          showToast(`✅ Đã lưu mẫu cấu trúc (${next.length} thư mục).`);
        }}
        onClose={() => setShowStructureModalOpen(false)}
      />
      <QuickLookModal
        entry={quickLookEntry}
        entries={quickLookSource === 'd1' ? displayedDrive1Files : displayedCardFiles}
        onSelectEntry={setQuickLookEntry}
        onClose={() => setQuickLookEntry(null)}
        onNotify={showToast}
      />
      <ProToolsModal
        open={proToolsOpen}
        dirPath={drive1View}
        showName={showName}
        files={drive1Files}
        onClose={() => setProToolsOpen(false)}
        onRefreshDir={() => void refreshDrive1View()}
        onNotify={showToast}
      />
      <ClientListFilterModal
        open={clientFilterOpen}
        dirPath={drive1View}
        files={drive1Files}
        onClose={() => setClientFilterOpen(false)}
        onSelectOnDrive1={(matchedPaths) => {
          const nextSet = new Set(matchedPaths);
          setClientFilterPaths(nextSet);
          setExternalSelectedD1(nextSet);
          showToast(`📋 Đang lọc & chọn ${matchedPaths.length} file khớp danh sách khách gửi.`);
        }}
        onCopyToFolder={(matchedPaths, sidecarPaths, folderName) => {
          void handleCopyClientSelects(matchedPaths, sidecarPaths, folderName);
        }}
      />

      <CloudDriveWarningModal warning={cloudWarning} onAccept={acceptCloudWarning} onChooseOther={chooseOtherThanCloud} />
      <ConflictModal prompt={conflictPrompt} onChoose={resolveConflictPrompt} />
      <DriveConflictModal prompt={driveConflictPrompt} onDecide={handleDriveConflictDecide} />
      <NameDialog prompt={namePrompt} onClose={() => setNamePrompt(null)} />
      <PropertiesDialog path={propsPath} drives={shared.drives} onClose={() => setPropsPath(null)} />
    </div>
  );
}
