import { ParallelRunModal, type ParallelChoice, type ParallelPrompt } from './components/ParallelRunModal';
import { GlobalContextMenu } from './lib/globalMenu';
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_VISIBLE_EXTENSIONS, FileFilterModal } from './components/FileFilterModal';
import { HistoryModal } from './components/HistoryModal';

const DriveShareModal = lazy(() => import('./components/DriveShareModal').then((m) => ({ default: m.DriveShareModal })));
const LutDelogModal = lazy(() => import('./components/LutDelogModal').then((m) => ({ default: m.LutDelogModal })));
const PhotoCullModal = lazy(() => import('./components/PhotoCullModal').then((m) => ({ default: m.PhotoCullModal })));
const RemoteControlModal = lazy(() => import('./components/RemoteControlModal').then((m) => ({ default: m.RemoteControlModal })));
const ClientLinksTab = lazy(() => import('./components/ClientLinksTab').then((m) => ({ default: m.ClientLinksTab })));
const StudioManagerModal = lazy(() => import('./components/StudioManagerModal').then((m) => ({ default: m.StudioManagerModal })));
const GoogleDriveAuthModal = lazy(() => import('./components/GoogleDriveAuthModal').then((m) => ({ default: m.GoogleDriveAuthModal })));
import type { PostAction } from './workspace/shared';
import { NotificationTray } from './components/layout/NotificationTray';
import { TopStatusBar } from './components/layout/TopStatusBar';
import { PowerCountdownModal } from './components/PowerCountdownModal';
import { useActivityLog } from './hooks/useActivityLog';
import { useColumnLayout } from './hooks/useColumnLayout';
import { useLatestRef } from './hooks/useLatestRef';
import { createProgressStore, type ProgressStore } from './lib/progressStore';
import {
  isStringArray,
  loadSavedFlag,
  loadSavedJson,
  loadSavedNumber,
  loadSavedString,
  saveToStorage,
  STORAGE_KEYS,
} from './lib/storage';
import { getLocalTodayCompact, getLocalTodayYYYYMMDD } from './lib/time';
import {
  parseGoogleDriveFolderId,
  type BackupHistoryItem,
  type CopyEngineId,
  type CopyEngineOption,
  type DriveAuthStatus,
  type DriveFolderCheckResult,
  type DriveInfo,
  type PackMode,
  type PowerActionType,
  type SystemInfo,
} from './types/framebackup';
import { CardWorkspace } from './workspace/CardWorkspace';
import { BACKUP_HISTORY_LIMIT, type CardTab, type SharedWorkspace, type UploadPackChoice, type WorkspaceStatus } from './workspace/shared';

const isHistoryList = (v: unknown): v is BackupHistoryItem[] => Array.isArray(v);

let tabSeq = 0;
const newTabId = () => `card-${++tabSeq}`;

/**
 * v2.5.16: Keep-Alive Pane dùng `display: none` khi ẩn (0% tốn GPU/layout cho tab đang ẩn)
 * kết hợp lưu & khôi phục chính xác `scrollTop` / `scrollLeft` của mọi danh sách cuộn bên trong.
 */
function KeepAlivePane({ visible, children }: { visible: boolean; children: ReactNode }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const savedScrollsRef = useRef<Map<HTMLElement, { top: number; left: number }>>(new Map());
  const prevVisibleRef = useRef(visible);

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    if (prevVisibleRef.current && !visible) {
      // Snapshot all non-zero scroll positions before display:none hides them
      const map = new Map<HTMLElement, { top: number; left: number }>();
      const nodes = el.querySelectorAll<HTMLElement>('*');
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.scrollTop > 0 || n.scrollLeft > 0) {
          map.set(n, { top: n.scrollTop, left: n.scrollLeft });
        }
      }
      savedScrollsRef.current = map;
    } else if (!prevVisibleRef.current && visible) {
      // Restore scroll positions cleanly on the next animation frame after display:flex
      const map = savedScrollsRef.current;
      if (map.size > 0) {
        const raf = window.requestAnimationFrame(() => {
          map.forEach((pos, node) => {
            if (node.isConnected) {
              node.scrollTop = pos.top;
              node.scrollLeft = pos.left;
            }
          });
        });
        prevVisibleRef.current = visible;
        return () => window.cancelAnimationFrame(raf);
      }
    }
    prevVisibleRef.current = visible;
  }, [visible]);

  return (
    <div
      ref={hostRef}
      aria-hidden={!visible}
      style={{
        display: visible ? 'flex' : 'none',
        flexDirection: 'column',
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        overflow: 'hidden',
      }}
    >
      {children}
    </div>
  );
}

export default function App() {
  const [sysInfo, setSysInfo] = useState<SystemInfo>({ platform: 'win32', arch: 'x64', hostname: 'Local', preventSleepActive: false });
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [copyEngines, setCopyEngines] = useState<CopyEngineOption[]>([
    { id: 'builtin', name: 'TAHY MEDIA Built-in (XXHash64)', description: 'Mặc định', available: true, platform: 'all' },
  ]);
  const [copyEngine, setCopyEngine] = useState<CopyEngineId>(
    () => (loadSavedString(STORAGE_KEYS.copyEngine, 'builtin') as CopyEngineId) || 'builtin'
  );

  const layout = useColumnLayout();
  const { activityLogs, toasts, unread, markRead, dismissToast, showToast } = useActivityLog();

  // Gốc Ổ 1 / Ổ 2 dùng chung cả Show (nhớ theo máy). Mỗi thẻ tự vào <gốc>/<Show>[/<Thư mục máy>].
  const [drive1Root, setDrive1Root] = useState(() => loadSavedString(STORAGE_KEYS.drive1Path, ''));
  const [drive2Root, setDrive2Root] = useState(() => loadSavedString(STORAGE_KEYS.drive2Path, ''));

  const [driveLinks, setDriveLinks] = useState<Record<string, string>>({});
  const [driveAuth, setDriveAuth] = useState<DriveAuthStatus>({ hasCredentials: false, signedIn: false });
  const [driveAccounts, setDriveAccounts] = useState<DriveAuthStatus[]>([]);
  const [selectedDriveAccountId, setSelectedDriveAccountId] = useState<string>('primary');
  const [driveAuthModalOpen, setDriveAuthModalOpen] = useState(false);
  const [driveShareTarget, setDriveShareTarget] = useState<{ open: boolean; urlOrId: string; name?: string }>({ open: false, urlOrId: '' });
  const [photoCullState, setPhotoCullState] = useState<{
    open: boolean;
    dir: string;
    driveAccountId?: string;
    driveFolderId?: string;
    driveFolderName?: string;
    seq: number;
  }>({ open: false, dir: '', seq: 0 });
  const [lutModalState, setLutModalState] = useState<{ open: boolean; dir: string }>({ open: false, dir: '' });
  const [remoteModalOpen, setRemoteModalOpen] = useState(false);
  const [remoteRunning, setRemoteRunning] = useState(false);
  const [studioModalOpen, setStudioModalOpen] = useState(false);
  const [driveFolderChecks, setDriveFolderChecks] = useState<Record<string, DriveFolderCheckResult | null>>({});
  const [checkingDriveLinks, setCheckingDriveLinks] = useState<Record<string, boolean>>({});
  const [projectName, setProjectName] = useState(() => `${getLocalTodayCompact()} - New Show`);

  const [targetDate, setTargetDate] = useState(getLocalTodayYYYYMMDD);
  const lastDefaultDateRef = useRef(getLocalTodayYYYYMMDD());

  // v2.2.2: Tự động cập nhật ngày hôm nay theo giờ địa phương khi app để mở qua đêm / đánh thức máy Mac
  useEffect(() => {
    const syncTodayIfDefault = () => {
      const todayDash = getLocalTodayYYYYMMDD();
      if (todayDash === lastDefaultDateRef.current) return;
      const prevDash = lastDefaultDateRef.current;
      const todayCompact = todayDash.replace(/-/g, '');
      lastDefaultDateRef.current = todayDash;
      setProjectName((cur) => (/^\d{8}\s*-\s*New Show$/i.test(cur.trim()) ? `${todayCompact} - New Show` : cur));
      setTargetDate((cur) => (cur === prevDash ? todayDash : cur));
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') syncTodayIfDefault();
    };
    window.addEventListener('focus', syncTodayIfDefault);
    document.addEventListener('visibilitychange', onVis);
    const interval = window.setInterval(syncTodayIfDefault, 60_000);
    return () => {
      window.removeEventListener('focus', syncTodayIfDefault);
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(interval);
    };
  }, []);
  const [overnightMode, setOvernightMode] = useState(true);
  const [packMode, setPackMode] = useState<PackMode>(
    () => (loadSavedString(STORAGE_KEYS.packMode, 'video-raw-smart') as PackMode) || 'video-raw-smart'
  );
  // v2.5.20: Luôn mặc định "Không nén" khi mở app — chỉ nén khi người dùng chủ động bật
  const [uploadPack, setUploadPack] = useState<UploadPackChoice>('none');
  const [packOutputDir, setPackOutputDir] = useState<string>(() => loadSavedString(STORAGE_KEYS.packOutputDir, ''));
  const [deletePackAfterUpload, setDeletePackAfterUpload] = useState<boolean>(() =>
    loadSavedFlag(STORAGE_KEYS.deletePackAfterUpload, true)
  );
  const [postAction, setPostAction] = useState<PostAction>(
    () => (loadSavedString(STORAGE_KEYS.postAction, 'upload-only-no-report') as PostAction) || 'upload-only-no-report'
  );
  const [postDelayMin, setPostDelayMin] = useState<number>(() => loadSavedNumber(STORAGE_KEYS.postDelayMin, 1, 1, 120));
  const [pendingPowerAction, setPendingPowerAction] = useState<PowerActionType | null>(null);
  const [historyItems, setHistoryItems] = useState<BackupHistoryItem[]>(() =>
    loadSavedJson(STORAGE_KEYS.backupHistory, isHistoryList, () => [])
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [fileFilterOpen, setFileFilterOpen] = useState(false);
  const [visibleExtensions, setVisibleExtensions] = useState<string[]>(() =>
    loadSavedJson(STORAGE_KEYS.visibleExts, isStringArray, () => [...DEFAULT_VISIBLE_EXTENSIONS])
  );
  const [includeSidecarXml, setIncludeSidecarXml] = useState<boolean>(() => loadSavedFlag(STORAGE_KEYS.includeSidecarXml, false));

  // ---- Nhiều thẻ: mỗi thẻ 1 tab ----
  const [tabs, setTabs] = useState<CardTab[]>(() => [{ id: newTabId(), camFolder: '' }]);
  const [activeTabId, setActiveTabId] = useState(() => tabs[0].id);
  // v2.5.15: Keep-Alive 4 tab chính — lazy-mount 1 lần rồi giữ sống trong DOM (không unmount khi đổi tab)
  const [visitedViews, setVisitedViews] = useState<{ cull: boolean; client: boolean }>({
    cull: false,
    client: false,
  });
  useEffect(() => {
    if (layout.viewMode === 'cull' && !visitedViews.cull) {
      setVisitedViews((v) => ({ ...v, cull: true }));
    } else if (layout.viewMode === 'client' && !visitedViews.client) {
      setVisitedViews((v) => ({ ...v, client: true }));
    }
  }, [layout.viewMode, visitedViews.cull, visitedViews.client]);
  const [statuses, setStatuses] = useState<Record<string, WorkspaceStatus | undefined>>({});
  const [initialSources, setInitialSources] = useState<Record<string, string>>({});
  const storesRef = useRef<Record<string, ProgressStore>>({});
  for (const t of tabs) if (!storesRef.current[t.id]) storesRef.current[t.id] = createProgressStore();
  const statusesRef = useLatestRef(statuses);

  const handleStatus = useCallback((tabId: string, st: WorkspaceStatus) => {
    setStatuses((prev) => {
      const old = prev[tabId];
      if (
        old &&
        old.label === st.label &&
        old.cardPath === st.cardPath &&
        old.running === st.running &&
        old.waiting === st.waiting &&
        old.watching === st.watching &&
        old.verdict === st.verdict
      ) {
        return prev;
      }
      return { ...prev, [tabId]: st };
    });
  }, []);

  useEffect(() => {
    saveToStorage({
      [STORAGE_KEYS.drive1Path]: drive1Root,
      [STORAGE_KEYS.drive2Path]: drive2Root,
      [STORAGE_KEYS.copyEngine]: copyEngine,
      [STORAGE_KEYS.packMode]: packMode,
      [STORAGE_KEYS.uploadOnlyPack]: uploadPack,
      [STORAGE_KEYS.packOutputDir]: packOutputDir,
      [STORAGE_KEYS.deletePackAfterUpload]: deletePackAfterUpload,
      [STORAGE_KEYS.postAction]: postAction,
      [STORAGE_KEYS.postDelayMin]: postDelayMin,
      [STORAGE_KEYS.backupHistory]: historyItems.slice(0, BACKUP_HISTORY_LIMIT),
      [STORAGE_KEYS.visibleExts]: visibleExtensions,
      [STORAGE_KEYS.includeSidecarXml]: includeSidecarXml,
    });
  }, [drive1Root, drive2Root, copyEngine, packMode, uploadPack, packOutputDir, deletePackAfterUpload, postAction, postDelayMin, historyItems, visibleExtensions, includeSidecarXml]);

  const loadSystemData = useCallback(async () => {
    if (!window.frameBackup) return;
    const [info, diskList, engineList, allAccounts] = await Promise.all([
      window.frameBackup.getSystemInfo(),
      window.frameBackup.listDrives(),
      window.frameBackup.listCopyEngines(),
      window.frameBackup.listDriveAccounts
        ? window.frameBackup.listDriveAccounts()
        : window.frameBackup.getDriveAuthStatus('primary').then((s) => [s]),
    ]);
    setSysInfo(info);
    setDrives(diskList);
    if (engineList.length > 0) setCopyEngines(engineList);
    setDriveAccounts(allAccounts);
    setDriveAuth(allAccounts.find((x) => x.accountId === 'primary') ?? allAccounts[0] ?? { hasCredentials: false, signedIn: false });
  }, []);

  useEffect(() => {
    void loadSystemData();
  }, [loadSystemData]);

  // v2.1.1: Tự động đo lại dung lượng trống live của mọi ổ đĩa ngay khi quay lại app từ Finder
  useEffect(() => {
    const onFocus = () => {
      void window.frameBackup?.listDrives?.().then((diskList) => {
        if (Array.isArray(diskList)) setDrives(diskList);
      });
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  // ---- v1.4: tự nhận thẻ / ổ khi cắm hoặc rút ----
  const [cardInserts, setCardInserts] = useState<Record<string, { path: string; seq: number }>>({});
  const drivesRef = useLatestRef(drives);
  const tabsRef = useLatestRef(tabs);
  const activeTabRef = useLatestRef(activeTabId);
  useEffect(() => {
    const api = window.frameBackup;
    if (!api?.onDrivesChanged) return;
    let seq = 0;
    return api.onDrivesChanged((next) => {
      const prev = drivesRef.current;
      const key = (d: DriveInfo) => d.mountPath.toLowerCase();
      const before = new Set(prev.map(key));
      const after = new Set(next.map(key));
      setDrives(next);
      const added = next.filter((d) => !before.has(key(d)));
      const removed = prev.filter((d) => !after.has(key(d)));

      // v2.5.18: Rút thẻ nào -> tự gỡ đúng thẻ đó (nếu đang chạy chép thì cảnh báo rõ ràng, không xóa âm thầm)
      for (const d of removed) {
        const mountLower = d.mountPath.toLowerCase();
        const sts = statusesRef.current;
        const matchedTab = tabsRef.current.find((t) =>
          (sts[t.id]?.cardPath || '').toLowerCase().startsWith(mountLower)
        );
        if (matchedTab) {
          if (sts[matchedTab.id]?.running) {
            showToast(`⚠️ CẢNH BÁO: Thẻ "${d.label}" vừa bị rút khi đang chạy chép!`);
          } else {
            showToast(`⏏ Đã rút ${d.isRemovable ? 'thẻ' : 'ổ'} ${d.label}.`);
            if (tabsRef.current.length > 1) {
              setTabs((cur) => {
                const remain = cur.filter((x) => x.id !== matchedTab.id);
                if (activeTabRef.current === matchedTab.id && remain.length > 0) {
                  setActiveTabId(remain[0].id);
                }
                return remain.length > 0 ? remain : cur;
              });
            }
          }
        } else {
          showToast(`⏏ ${d.isRemovable ? 'Thẻ' : 'Ổ'} ${d.label} đã được rút ra.`);
        }
      }

      // v2.5.18: Tự động nhận thẻ nhớ cắm vào & nối tiếp nhãn Thẻ A -> Thẻ B -> Thẻ C... (loại trừ ổ đích Ổ 1 / Ổ 2)
      const dest1Lower = (drive1Root || '').toLowerCase();
      const dest2Lower = (drive2Root || '').toLowerCase();
      const isDestDrive = (mp: string) => {
        const l = mp.toLowerCase();
        return (dest1Lower && dest1Lower.startsWith(l)) || (dest2Lower && dest2Lower.startsWith(l));
      };

      for (const d of added) {
        if (!d.isRemovable || isDestDrive(d.mountPath)) {
          showToast(`🖴 Đã nhận ổ ${d.label}.`);
          continue;
        }
        const sts = statusesRef.current;
        const list = tabsRef.current;
        // Bỏ qua nếu thẻ này đã được gắn ở 1 tab rồi
        if (list.some((t) => (sts[t.id]?.cardPath || '').toLowerCase().startsWith(d.mountPath.toLowerCase()))) {
          continue;
        }
        const free = (id: string) => !sts[id]?.cardPath;
        const target = free(activeTabRef.current) ? activeTabRef.current : list.find((t) => free(t.id))?.id;
        if (target) {
          seq += 1;
          setCardInserts((m) => ({ ...m, [target]: { path: d.mountPath, seq } }));
          const tabIdx = list.findIndex((t) => t.id === target);
          const letter = String.fromCharCode(65 + Math.max(0, tabIdx));
          showToast(`💳 Đã nhận thẻ ${d.label} → tự động gắn vào Thẻ ${letter}.`);
        } else {
          // Tự động thêm tab mới nối tiếp Thẻ B, Thẻ C, Thẻ D...
          const nextLetter = String.fromCharCode(65 + (list.length % 26));
          const newId = `tab_${Date.now().toString(36)}_${nextLetter}`;
          const newTab: CardTab = { id: newId, camFolder: `Thẻ ${nextLetter}` };
          setTabs((cur) => [...cur, newTab]);
          setInitialSources((m) => ({ ...m, [newId]: d.mountPath }));
          seq += 1;
          setCardInserts((m) => ({ ...m, [newId]: { path: d.mountPath, seq } }));
          setActiveTabId(newId);
          showToast(`💳 Đã nhận thêm thẻ ${d.label} → tự động mở Thẻ ${nextLetter}.`);
        }
      }
    });
  }, [drivesRef, tabsRef, activeTabRef, statusesRef, showToast]);

  const driveLinksRef = useLatestRef(driveLinks);
  /** `silent`: tự kiểm tra (dán link / sau khi up) — chỉ đổi trạng thái ở Cột 4, không bật thông báo. */
  const checkDriveLinkForTab = useCallback(
    async (tabId: string, linkOverride?: string, silent = false): Promise<DriveFolderCheckResult | null> => {
      if (!window.frameBackup) return null;
      const target = (linkOverride ?? driveLinksRef.current[tabId] ?? '').trim();
      if (!target) {
        if (!silent) showToast('Hãy dán link thư mục Google Drive trước khi kiểm tra.');
        return null;
      }
      setCheckingDriveLinks((prev) => ({ ...prev, [tabId]: true }));
      try {
        const res = await window.frameBackup.checkDriveFolder(target, selectedDriveAccountId);
        setDriveFolderChecks((prev) => ({ ...prev, [tabId]: res }));
        if (silent) return res;
        if (res.ok) showToast(`✅ Kết nối thư mục Drive "${res.folderName}" — Quyền Editor OK!`);
        else if (res.error) showToast(`⚠️ ${res.error}`);
        return res;
      } finally {
        setCheckingDriveLinks((prev) => ({ ...prev, [tabId]: false }));
      }
    },
    [driveLinksRef, showToast]
  );

  // ---- v1.4: chọn / cấp quyền thư mục Drive bằng Google Picker (quyền drive.file) ----
  const [pickingDriveFolder, setPickingDriveFolder] = useState(false);
  const pickDriveFolderForTab = useCallback(
    async (tabId: string) => {
      const api = window.frameBackup;
      if (!api?.pickDriveFolder) return;
      setPickingDriveFolder(true);
      try {
        const startId = parseGoogleDriveFolderId(driveLinksRef.current[tabId] ?? '') ?? undefined;
        const res = await api.pickDriveFolder(startId, loadSavedString(STORAGE_KEYS.loginBrowser, 'system'));
        if (!res.ok || !res.folderId) {
          if (!res.cancelled && res.error) showToast(`⚠️ ${res.error}`);
          return;
        }
        const link = `https://drive.google.com/drive/folders/${res.folderId}`;
        setDriveLinks((prev) => ({ ...prev, [tabId]: link }));
        setDriveFolderChecks((prev) => ({ ...prev, [tabId]: null }));
        showToast(`✅ Đã cấp quyền thư mục Drive "${res.folderName ?? res.folderId}".`);
        await checkDriveLinkForTab(tabId, link, true);
      } finally {
        setPickingDriveFolder(false);
      }
    },
    [driveLinksRef, checkDriveLinkForTab, showToast]
  );

  // ---- v1.4: 1 nút "Check" — kiểm tra; app chưa có quyền ghi thì tự mở bảng chọn thư mục của Google ----
  const checkDriveAccessForTab = useCallback(
    async (tabId: string) => {
      const link = (driveLinksRef.current[tabId] ?? '').trim();
      if (!link) {
        if (driveAuth.signedIn) await pickDriveFolderForTab(tabId);
        else showToast('Hãy đăng nhập Google và dán link thư mục Drive trước.');
        return;
      }
      const res = await checkDriveLinkForTab(tabId, link, true);
      if (!res) return;
      if (res.ok) showToast(`✅ Kết nối thư mục Drive "${res.folderName}" — Quyền Editor OK!`);
      else if (res.needsPick && driveAuth.signedIn) {
        showToast('🔑 App chưa có quyền ghi vào thư mục này — đang mở bảng chọn của Google, anh bấm "Chọn" 1 lần.');
        await pickDriveFolderForTab(tabId);
      } else if (res.error) showToast(`⚠️ ${res.error}`);
    },
    [driveLinksRef, driveAuth, checkDriveLinkForTab, pickDriveFolderForTab, showToast]
  );

  // Đã đăng nhập + dán link hợp lệ ở tab đang mở => tự kiểm tra thư mục
  const activeDriveLink = driveLinks[activeTabId] ?? '';
  const parsedActiveDriveFolderId = useMemo(() => parseGoogleDriveFolderId(activeDriveLink), [activeDriveLink]);
  useEffect(() => {
    if (!driveAuth.signedIn || !parsedActiveDriveFolderId) return;
    const targetTab = activeTabId;
    const timer = setTimeout(() => void checkDriveLinkForTab(targetTab, driveLinksRef.current[targetTab], true), 600);
    return () => clearTimeout(timer);
  }, [driveAuth.signedIn, parsedActiveDriveFolderId, activeTabId, checkDriveLinkForTab, driveLinksRef]);

  // ---- Chạy nhiều thẻ: song song / xếp hàng / hỏi (v1.4) ----
  const activeRunsRef = useRef<Set<Promise<void>>>(new Set());
  const [parallelChoice, setParallelChoiceState] = useState<'ask' | 'parallel' | 'queue'>(() => {
    const v = loadSavedString(STORAGE_KEYS.parallelChoice, '');
    if (v === 'parallel' || v === 'queue' || v === 'ask') return v;
    // Người dùng cũ đã bật "Chạy lần lượt từng thẻ" => giữ nguyên là xếp hàng
    return loadSavedString(STORAGE_KEYS.sequentialRuns, 'false') === 'true' ? 'queue' : 'ask';
  });
  const parallelChoiceRef = useLatestRef(parallelChoice);
  const drive1RootRef = useLatestRef(drive1Root);
  const setParallelChoice = useCallback((v: 'ask' | 'parallel' | 'queue') => {
    setParallelChoiceState(v);
    saveToStorage({ [STORAGE_KEYS.parallelChoice]: v });
  }, []);
  const [parallelPrompts, setParallelPrompts] = useState<ParallelPrompt[]>([]);
  const askParallel = useCallback(
    (tabLabel: string, others: string[], sharedDrive: string) =>
      new Promise<ParallelChoice>((resolve) => {
        const prompt: ParallelPrompt = {
          tabLabel,
          others,
          sharedDrive,
          resolve: (choice, remember) => {
            if (remember && choice !== 'cancel') setParallelChoice(choice);
            setParallelPrompts((q) => q.filter((x) => x !== prompt));
            resolve(choice);
          },
        };
        setParallelPrompts((q) => [...q, prompt]);
      }),
    [setParallelChoice]
  );

  /** Xin lượt chạy cho 1 thẻ. Trả null nếu anh bấm Hủy. */
  const acquireRunSlot = useCallback(
    async (tabId: string): Promise<(() => void) | null> => {
      const others = Array.from(activeRunsRef.current);
      let release: () => void = () => {};
      const mine = new Promise<void>((r) => {
        release = () => {
          activeRunsRef.current.delete(mine);
          r();
        };
      });
      if (others.length > 0) {
        let choice: ParallelChoice;
        if (parallelChoiceRef.current === 'parallel') choice = 'parallel';
        else if (parallelChoiceRef.current === 'queue') choice = 'queue';
        else {
          const sts = statusesRef.current;
          const names = Object.entries(sts)
            .filter(([id, st]) => id !== tabId && st && (st.running || st.waiting))
            .map(([, st]) => st!.label || 'Thẻ khác');
          const label = sts[tabId]?.label || 'thẻ này';
          const d1 = drive1RootRef.current.match(/^[A-Za-z]:/)?.[0] ?? (drive1RootRef.current.startsWith('/Volumes/') ? drive1RootRef.current.split('/').slice(0, 3).join('/') : '');
          choice = await askParallel(label, names.length > 0 ? names : ['thẻ khác'], d1);
        }
        if (choice === 'cancel') return null;
        activeRunsRef.current.add(mine);
        if (choice === 'queue') await Promise.all(others);
        return release;
      }
      activeRunsRef.current.add(mine);
      return release;
    },
    [parallelChoiceRef, statusesRef, askParallel]
  );

  // ---- Xong 1 thẻ: lịch sử + Sleep/Shutdown khi KHÔNG còn thẻ nào chạy ----
  const postActionRef = useLatestRef(postAction);
  const finishJob = useCallback(
    (tabId: string, entry: Omit<BackupHistoryItem, 'id' | 'completedAt'>, allowPowerAction: boolean) => {
      const item: BackupHistoryItem = { id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, completedAt: Date.now(), ...entry };
      setHistoryItems((prev) => [item, ...prev.slice(0, BACKUP_HISTORY_LIMIT - 1)]);
      const noPowerAction = postActionRef.current === 'drive-report-only' || postActionRef.current === 'upload-only-no-report';
      if (!allowPowerAction) {
        if (!noPowerAction) {
          showToast('⚠️ Báo cáo chưa "AN TOÀN" — không tự Sleep/Shutdown. Hãy xem báo cáo.');
        }
        return;
      }
      const othersBusy = Object.entries(statusesRef.current).some(
        ([id, st]) => id !== tabId && st && (st.running || st.waiting || st.watching)
      );
      if (othersBusy) {
        if (!noPowerAction) showToast('ℹ️ Còn thẻ khác đang chạy — chưa Sleep/Shutdown.');
        return;
      }
      if (postActionRef.current === 'drive-report-sleep') setPendingPowerAction('sleep');
      else if (postActionRef.current === 'drive-report-shutdown') setPendingPowerAction('shutdown');
    },
    [postActionRef, showToast, statusesRef]
  );

  const verifiedCardRootsRef = useRef<Set<string>>(new Set());

  const sharedBase = {
    drives,
    projectName,
    targetDate,
    overnightMode,
    copyEngine,
    packMode,
    postAction,
    visibleExtensions,
    includeSidecarXml,
    setIncludeSidecarXml,
    drive1Root,
    drive2Root,
    setDrive1Root,
    setDrive2Root,
    driveAuth,
    driveAccounts,
    selectedDriveAccountId,
    setSelectedDriveAccountId,
    pickingDriveFolder,
    openDriveAuth: () => setDriveAuthModalOpen(true),
    openDriveShare: (urlOrId: string, name?: string) => setDriveShareTarget({ open: true, urlOrId, name }),
    openPhotoCull: (dir: string) => {
      setPhotoCullState({ open: true, dir, driveAccountId: undefined, driveFolderId: undefined, driveFolderName: undefined, seq: Date.now() });
      layout.setViewMode('cull');
    },
    openDriveCull: (accountId: string, folderId: string, folderName?: string) => {
      setPhotoCullState({ open: true, dir: '', driveAccountId: accountId, driveFolderId: folderId, driveFolderName: folderName, seq: Date.now() });
      layout.setViewMode('cull');
    },
    openLutDelog: (dir: string) => setLutModalState({ open: true, dir }),
    quickDownloadDriveFile: (file: { id: string; name: string }) => {
      void (async () => {
        const api = window.frameBackup;
        if (!api?.downloadDriveToLocal) return;
        const destDir = await api.pickDirectory(`Chọn thư mục lưu "${file.name}" (không nén)`);
        if (!destDir) return;
        showToast(`⬇️ Đang tải "${file.name}" (không nén)...`);
        const res = await api.downloadDriveToLocal({
          jobId: `quick-${Date.now()}`,
          urlOrId: file.id,
          destDir,
          accountId: 'primary',
          createRootSubfolder: false,
        });
        if (res.success) showToast(`✅ Đã tải "${file.name}" về máy!`);
        else showToast(`⚠️ Tải thất bại: ${res.error || 'Lỗi không xác định'}`);
      })();
    },
    uploadPack,
    setUploadPack,
    packOutputDir,
    setPackOutputDir,
    deletePackAfterUpload,
    setDeletePackAfterUpload,
    layout,
    activityLogs,
    showToast,
    reloadSystem: loadSystemData,
    setTargetDate,
    finishJob,
    acquireRunSlot,
    parallelChoice,
    setParallelChoice,
    verifiedCardRoots: verifiedCardRootsRef.current,
  };

  const demoMismatchFnRef = useRef<(() => void) | null>(null);
  const registerDemoMismatch = useCallback((fn: (() => void) | null) => {
    demoMismatchFnRef.current = fn;
  }, []);

  const sharedForTab = (tabId: string): SharedWorkspace => ({
    ...sharedBase,
    driveLink: driveLinks[tabId] ?? '',
    setDriveLink: (v) => {
      setDriveLinks((prev) => ({ ...prev, [tabId]: v }));
      setDriveFolderChecks((prev) => ({ ...prev, [tabId]: null }));
    },
    driveFolderCheck: driveFolderChecks[tabId] ?? null,
    checkingDriveLink: Boolean(checkingDriveLinks[tabId]),
    checkDriveLink: (linkOverride, silent) => checkDriveLinkForTab(tabId, linkOverride, silent),
    pickDriveFolder: () => pickDriveFolderForTab(tabId),
    checkDriveAccess: () => checkDriveAccessForTab(tabId),
    tabs,
    activeTabId,
    tabStatuses: statuses,
    onSelectTab: setActiveTabId,
    onAddTab: addTab,
    onCloseTab: closeTab,
    registerDemoMismatch,
  });

  const addTab = () => {
    const id = newTabId();
    // Gợi ý thẻ: ổ rời chưa có khu vực nào dùng
    const used = new Set(Object.values(statuses).map((s) => s?.cardPath.toLowerCase()));
    const freeCard = drives.find((d) => d.isRemovable && !used.has(d.mountPath.toLowerCase()));
    // Mặc định để trống camFolder để giữ nguyên tên thư mục từ ổ cứng; sao chép sẵn link Drive của tab đang mở (nhưng sửa độc lập)
    setTabs((prev) => [...prev, { id, camFolder: '' }]);
    const currentLink = driveLinks[activeTabId] ?? '';
    if (currentLink) {
      setDriveLinks((prev) => ({ ...prev, [id]: currentLink }));
    }
    if (freeCard) setInitialSources((prev) => ({ ...prev, [id]: freeCard.mountPath }));
    setActiveTabId(id);
    void loadSystemData();
  };

  const closeTab = (id: string) => {
    const st = statuses[id];
    if (st?.running || st?.watching) {
      showToast('Thẻ này đang chạy — bấm Dừng trước khi đóng.');
      return;
    }
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (id === activeTabId && next.length > 0) setActiveTabId(next[Math.max(0, prev.findIndex((t) => t.id === id) - 1)].id);
      return next;
    });
    setStatuses((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setDriveLinks((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setDriveFolderChecks((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setCheckingDriveLinks((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    delete storesRef.current[id];
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-[#09090b] text-zinc-100 overflow-hidden">
      <TopStatusBar
        sysInfo={sysInfo}
        driveSignedIn={driveAuth.signedIn}
        driveEmail={driveAuth.email}
        logs={activityLogs}
        unread={unread}
        onMarkRead={markRead}
        historyCount={historyItems.length}
        driveCount={drives.length}
        onTogglePreventSleep={async () => {
          if (!window.frameBackup) return;
          const active = await window.frameBackup.setPreventSleep(!sysInfo.preventSleepActive);
          setSysInfo((prev) => ({ ...prev, preventSleepActive: active }));
        }}
        onOpenHistory={() => setHistoryOpen(true)}
        onRescanDrives={loadSystemData}
        remoteRunning={remoteRunning}
        onOpenRemote={() => setRemoteModalOpen(true)}
        onOpenStudio={() => setStudioModalOpen(true)}
        projectName={projectName}
        onProjectNameChange={setProjectName}
        viewMode={layout.viewMode}
        onViewModeChange={layout.setViewMode}
        targetDate={targetDate}
        overnightMode={overnightMode}
        visibleExtCount={visibleExtensions.length}
        copyEngines={copyEngines}
        copyEngine={copyEngine}
        packMode={packMode}
        postAction={postAction}
        postDelayMin={postDelayMin}
        onTargetDateChange={setTargetDate}
        onOvernightModeChange={setOvernightMode}
        onOpenFileFilter={() => setFileFilterOpen(true)}
        onCopyEngineChange={setCopyEngine}
        onPackModeChange={setPackMode}
        onPostActionChange={setPostAction}
        onPostDelayMinChange={setPostDelayMin}
        onLoadDemoMismatch={() => demoMismatchFnRef.current?.()}
      />

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {(visitedViews.cull || layout.viewMode === 'cull') && (
          <KeepAlivePane visible={layout.viewMode === 'cull'}>
            <Suspense fallback={<div className="flex-1 flex items-center justify-center bg-[#09090b] text-xs text-zinc-400">Đang tải màn hình Lọc ảnh...</div>}>
              <PhotoCullModal
                inline
                open
                isActive={layout.viewMode === 'cull'}
                initialDir={photoCullState.dir || drive1Root}
                initialDriveTarget={
                  photoCullState.driveFolderId
                    ? {
                        accountId: photoCullState.driveAccountId || selectedDriveAccountId || 'primary',
                        folderId: photoCullState.driveFolderId,
                        folderName: photoCullState.driveFolderName,
                        seq: photoCullState.seq,
                      }
                    : undefined
                }
                driveAccounts={driveAccounts}
                onClose={() => layout.setViewMode('full')}
                onNotify={showToast}
              />
            </Suspense>
          </KeepAlivePane>
        )}

        {(visitedViews.client || layout.viewMode === 'client') && (
          <KeepAlivePane visible={layout.viewMode === 'client'}>
            <Suspense fallback={<div className="flex-1 flex items-center justify-center bg-[#09090b] text-xs text-zinc-400">Đang tải tab Gửi khách...</div>}>
              <ClientLinksTab
                isActive={layout.viewMode === 'client'}
                defaultRootDir={drive1Root}
                driveAccounts={driveAccounts}
                onNotify={showToast}
              />
            </Suspense>
          </KeepAlivePane>
        )}

        <KeepAlivePane visible={layout.viewMode !== 'client' && layout.viewMode !== 'cull'}>
          {tabs.map((t) => (
            <CardWorkspace
              key={t.id}
              tab={t}
              active={t.id === activeTabId && layout.viewMode !== 'client' && layout.viewMode !== 'cull'}
              tabCount={tabs.length}
              shared={sharedForTab(t.id)}
              progress={storesRef.current[t.id]}
              initialSource={initialSources[t.id]}
              cardInsert={cardInserts[t.id]}
              onCamFolderChange={(value) => setTabs((prev) => prev.map((x) => (x.id === t.id ? { ...x, camFolder: value } : x)))}
              onStatus={handleStatus}
            />
          ))}
        </KeepAlivePane>
      </div>

      <Suspense fallback={null}>
        {driveAuthModalOpen && (
          <GoogleDriveAuthModal
            open={driveAuthModalOpen}
            onClose={() => setDriveAuthModalOpen(false)}
            authStatus={driveAuth}
            onAuthChanged={setDriveAuth}
            accounts={driveAccounts}
            onAccountsChanged={setDriveAccounts}
            onNotify={showToast}
          />
        )}

        {driveShareTarget.open && (
          <DriveShareModal
            open={driveShareTarget.open}
            onClose={() => setDriveShareTarget((prev) => ({ ...prev, open: false }))}
            initialUrlOrId={driveShareTarget.urlOrId}
            initialName={driveShareTarget.name}
            accounts={driveAccounts}
            onNotify={showToast}
          />
        )}

        {lutModalState.open && (
          <LutDelogModal
            open={lutModalState.open}
            initialDir={lutModalState.dir || drive1Root}
            onClose={() => setLutModalState((prev) => ({ ...prev, open: false }))}
            onNotify={showToast}
          />
        )}

        {remoteModalOpen && (
          <RemoteControlModal
            open={remoteModalOpen}
            defaultRootDir={drive1Root}
            onClose={() => setRemoteModalOpen(false)}
            onStatusChange={setRemoteRunning}
            onOpenClientTab={() => layout.setViewMode('client')}
            onNotify={showToast}
          />
        )}

        {studioModalOpen && (
          <StudioManagerModal
            open={studioModalOpen}
            drives={drives}
            defaultDrive1Path={drive1Root}
            currentShowName={projectName}
            onClose={() => setStudioModalOpen(false)}
            onNotify={showToast}
          />
        )}
      </Suspense>

      <FileFilterModal
        open={fileFilterOpen}
        onClose={() => setFileFilterOpen(false)}
        visibleExtensions={visibleExtensions}
        onChangeVisibleExtensions={setVisibleExtensions}
        includeSidecarXml={includeSidecarXml}
        onChangeIncludeSidecarXml={setIncludeSidecarXml}
      />

      <HistoryModal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        items={historyItems}
        onClearHistory={() => {
          setHistoryItems([]);
          showToast('Đã xóa lịch sử sao lưu trên máy này.');
        }}
      />

      <NotificationTray toasts={toasts} onDismiss={dismissToast} />
      <GlobalContextMenu />
      <ParallelRunModal prompt={parallelPrompts[0] ?? null} />

      <PowerCountdownModal
        action={pendingPowerAction}
        delayMinutes={postDelayMin}
        onCancel={() => {
          setPendingPowerAction(null);
          showToast('Đã hủy hẹn giờ Sleep/Shutdown — giữ máy thức.');
        }}
        onExecute={async (act) => {
          setPendingPowerAction(null);
          const res = await window.frameBackup?.executePowerAction(act);
          if (res && !res.ok) showToast(`❌ ${res.message}`);
        }}
      />
    </div>
  );
}
