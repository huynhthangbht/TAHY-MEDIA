import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  FileVideo,
  Film,
  FolderOpen,
  LayoutGrid,
  List,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ClientSourceClip,
  ClientVideoDeliverable,
  ClientVideoDeliveryConfig,
  ClientVideoNote,
  DriveAccountId,
  DriveAuthStatus,
  VideoAspectMode,
} from '../../electron/shared/types';

function parseYouTubeInfo(raw: string): { id: string; isShort: boolean } | null {
  const s = (raw || '').trim();
  if (!s) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return { id: s, isShort: false };
  const shortM = s.match(/youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/i);
  if (shortM) return { id: shortM[1], isShort: true };
  const m =
    s.match(/[?&]v=([a-zA-Z0-9_-]{11})/) ||
    s.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/) ||
    s.match(/youtube\.com\/(?:embed|live)\/([a-zA-Z0-9_-]{11})/);
  return m ? { id: m[1], isShort: false } : null;
}

function parseDriveId(raw: string): string | null {
  const s = (raw || '').trim();
  if (!s) return null;
  if (/^[a-zA-Z0-9_-]{18,}$/.test(s)) return s;
  const m =
    s.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    s.match(/\/folders\/([a-zA-Z0-9_-]+)/) ||
    s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : null;
}

function formatSizeMb(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

/** Nút gạt Toggle Switch đồng bộ 100% style với tab 📸 Hình ảnh */
function VideoToggleSwitch({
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
      className={`w-full py-3 px-4 rounded-xl border inline-flex items-center justify-between gap-3 transition select-none ${
        checked
          ? 'bg-[#18181c] border-white/15 text-white'
          : 'bg-[#121215] border-white/[0.08] text-[#71717a] hover:text-zinc-300'
      }`}
    >
      <span className="text-[14px] font-semibold text-left leading-snug">{label}</span>
      <span
        className={`relative inline-flex items-center w-11 h-6 rounded-full transition-colors shrink-0 ${trackBg}`}
      >
        <span
          className={`inline-block w-5 h-5 rounded-full bg-white shadow transform transition-transform ${
            checked ? 'translate-x-[22px]' : 'translate-x-[2px]'
          }`}
        />
      </span>
    </button>
  );
}

function defaultVideoConfig(accountId: DriveAccountId = 'primary'): ClientVideoDeliveryConfig {
  return {
    enableDeliverables: false,
    enableSource: false,
    deliverables: [],
    allowVideoDownload: true,
    allowVideoNotes: false,
    sourceDriveAccountId: accountId,
    sourceDriveFolderId: '',
    sourceDriveFolderName: '',
    sourceClips: [],
    allowSourceDownload: true,
    allowSourceSelection: false,
    applyLut: false,
    lutId: 'builtin-sony-slog3',
  };
}

interface DrivePickerState {
  mode: 'watch' | 'download' | 'sourceFolder';
  deliverableId?: string;
  accountId: DriveAccountId;
  stack: Array<{ id: string; name: string }>;
  folders: Array<{ id: string; name: string }>;
  files: Array<{
    id: string;
    name: string;
    sizeBytes: number;
    mimeType: string;
    thumbnailLink?: string;
    width?: number;
    height?: number;
    aspect: VideoAspectMode;
  }>;
  loading: boolean;
  error?: string;
}

interface VideoDeliverySectionProps {
  value: ClientVideoDeliveryConfig | undefined;
  onChange: (next: ClientVideoDeliveryConfig) => void;
  defaultDriveAccountId?: DriveAccountId;
  driveAccounts?: DriveAuthStatus[];
  /** Khi đặt trực tiếp trong Tab 🎬 Video của Cài đặt Album -> bỏ khung accordion bọc ngoài */
  embeddedInTab?: boolean;
  /** Chỉ truyền khi đang mở trong modal Cài đặt của album đã tồn tại */
  albumToken?: string;
  videoNotes?: ClientVideoNote[];
  pickedSourceClips?: Array<{ id: string; name: string }>;
  onNotesUpdated?: () => void;
  onNotify: (msg: string) => void;
}

export const VideoDeliverySection: React.FC<VideoDeliverySectionProps> = ({
  value,
  onChange,
  defaultDriveAccountId = 'primary',
  driveAccounts = [],
  embeddedInTab = false,
  albumToken,
  videoNotes = [],
  pickedSourceClips = [],
  onNotesUpdated,
  onNotify,
}) => {
  const rawCfg: ClientVideoDeliveryConfig = value || defaultVideoConfig(defaultDriveAccountId);
  const enableDeliverables =
    rawCfg.enableDeliverables !== undefined
      ? Boolean(rawCfg.enableDeliverables)
      : (rawCfg.deliverables?.length || 0) > 0;
  const enableSource =
    rawCfg.enableSource !== undefined
      ? Boolean(rawCfg.enableSource)
      : (rawCfg.sourceClips?.length || 0) > 0 || Boolean(rawCfg.sourceDriveFolderId);

  const cfg: ClientVideoDeliveryConfig = {
    ...rawCfg,
    enableDeliverables,
    enableSource,
    allowVideoDownload: rawCfg.allowVideoDownload !== false,
    allowVideoNotes: Boolean(rawCfg.allowVideoNotes),
    allowSourceDownload: rawCfg.allowSourceDownload !== false,
    allowSourceSelection: Boolean(rawCfg.allowSourceSelection),
  };

  const hasAny = enableDeliverables || enableSource || videoNotes.length > 0 || pickedSourceClips.length > 0;

  const [expanded, setExpanded] = useState<boolean>(embeddedInTab || hasAny);
  const [activeSubTab, setActiveSubTab] = useState<'deliverables' | 'source'>(
    enableDeliverables ? 'deliverables' : 'source'
  );
  const [sourceFolderInput, setSourceFolderInput] = useState<string>(cfg.sourceDriveFolderId || '');
  const [scanningSource, setScanningSource] = useState(false);
  const [enableProxy720, setEnableProxy720] = useState(true);
  const [proxyBusy, setProxyBusy] = useState(false);
  const [proxyError, setProxyError] = useState<string | null>(null);
  const [proxyProgress, setProxyProgress] = useState<{ done: number; total: number; currentName: string; phase?: string } | null>(null);
  const [availableLuts, setAvailableLuts] = useState<Array<{ id: string; name: string; isBuiltIn: boolean; path: string }>>([
    { id: 'builtin-sony-slog3', name: 'Mặc định: Sony S-Log3 / S-Gamut3.Cine → Rec.709', isBuiltIn: true, path: '' },
  ]);
  const [localNotes, setLocalNotes] = useState<ClientVideoNote[]>(videoNotes);
  const [drivePicker, setDrivePicker] = useState<DrivePickerState | null>(null);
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
      // ignore storage errors
    }
  };

  const signedInAccounts = driveAccounts.filter((a) => a.signedIn);

  useEffect(() => {
    setLocalNotes(videoNotes);
  }, [videoNotes]);

  useEffect(() => {
    setSourceFolderInput(cfg.sourceDriveFolderId || '');
  }, [cfg.sourceDriveFolderId]);

  useEffect(() => {
    if (enableDeliverables && !enableSource) setActiveSubTab('deliverables');
    else if (!enableDeliverables && enableSource) setActiveSubTab('source');
  }, [enableDeliverables, enableSource]);

  useEffect(() => {
    void window.frameBackup?.listCustomLuts?.().then((list) => {
      if (Array.isArray(list) && list.length > 0) setAvailableLuts(list);
    });
  }, []);

  useEffect(() => {
    const unsub = window.frameBackup?.onVideoProxyProgress?.((p) => {
      setProxyProgress({ done: p.done, total: p.total, currentName: p.currentName, phase: p.phase });
    });
    return () => {
      unsub?.();
    };
  }, []);

  const update = (patch: Partial<ClientVideoDeliveryConfig>) => {
    onChange({ ...cfg, ...patch });
  };

  const addDeliverable = () => {
    const nextItem: ClientVideoDeliverable = {
      id: `vid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title: `Video ${(cfg.deliverables?.length || 0) + 1}`,
      aspect: 'auto',
      watchType: 'youtube',
      watchUrl: '',
      youtubeId: '',
      driveFileId: '',
      downloadDriveFileId: '',
    };
    update({ enableDeliverables: true, deliverables: [...(cfg.deliverables || []), nextItem] });
  };

  const updateDeliverable = (id: string, patch: Partial<ClientVideoDeliverable>) => {
    let inspectDriveId: string | null = null;
    const list = (cfg.deliverables || []).map((item) => {
      if (item.id !== id) return item;
      const merged = { ...item, ...patch };
      if (patch.watchUrl !== undefined) {
        const yt = parseYouTubeInfo(patch.watchUrl);
        if (yt) {
          merged.watchType = 'youtube';
          merged.youtubeId = yt.id;
          merged.driveFileId = '';
          merged.aspect = yt.isShort ? '9:16' : '16:9';
        } else {
          const drv = parseDriveId(patch.watchUrl);
          if (drv) {
            merged.watchType = 'drive';
            merged.driveFileId = drv;
            merged.youtubeId = '';
            merged.downloadDriveFileId = drv;
            inspectDriveId = drv;
          } else if (!patch.watchUrl.trim()) {
            merged.youtubeId = '';
            merged.driveFileId = '';
            merged.driveFileName = '';
          }
        }
      }
      if (patch.downloadDriveFileId !== undefined) {
        merged.downloadDriveFileId = parseDriveId(patch.downloadDriveFileId) || patch.downloadDriveFileId.trim();
      }
      return merged;
    });
    update({ deliverables: list });

    // Nếu dán link Google Drive thủ công -> tự gọi Drive API đọc width/height để nhận diện 9:16 / 16:9
    if (inspectDriveId) {
      const targetId = inspectDriveId;
      const accId = cfg.sourceDriveAccountId || defaultDriveAccountId || 'primary';
      void window.frameBackup?.inspectDriveVideoMeta?.(accId, targetId).then((meta) => {
        if (meta?.ok && meta.aspect) {
          onChange({
            ...cfg,
            deliverables: list.map((d) =>
              d.id === id
                ? {
                    ...d,
                    aspect: meta.aspect || d.aspect,
                    driveFileName: meta.name || d.driveFileName,
                  }
                : d
            ),
          });
        }
      });
    }
  };

  const removeDeliverable = (id: string) => {
    update({ deliverables: (cfg.deliverables || []).filter((d) => d.id !== id) });
  };

  const handleScanDriveSource = async (overrideFolderId?: string, overrideAccountId?: DriveAccountId, overrideName?: string) => {
    const folderId = parseDriveId(overrideFolderId ?? sourceFolderInput) || '';
    if (!folderId) {
      onNotify('⚠️ Hãy chọn hoặc dán link thư mục Source Gốc trên Google Drive.');
      return;
    }
    setScanningSource(true);
    try {
      const accountId = overrideAccountId || cfg.sourceDriveAccountId || defaultDriveAccountId || 'primary';
      const res = await window.frameBackup?.listDriveVideoClips?.(accountId, folderId);
      if (res?.ok) {
        update({
          enableSource: true,
          sourceDriveAccountId: accountId,
          sourceDriveFolderId: folderId,
          sourceDriveFolderName: overrideName ?? cfg.sourceDriveFolderName,
          sourceClips: res.clips || [],
        });
        onNotify(`📁 Đã quét ${res.clips.length} clip Source Gốc (${res.proxyCount} bản xem trước 720p).`);
      } else {
        onNotify(`⚠️ ${res?.error || 'Không quét được thư mục Source trên Drive.'}`);
      }
    } finally {
      setScanningSource(false);
    }
  };

  const handleGenerate720pProxies = async (fromLocal: boolean) => {
    const folderId = parseDriveId(sourceFolderInput) || cfg.sourceDriveFolderId || '';
    if (!folderId) {
      onNotify('⚠️ Hãy chọn thư mục Source trên Google Drive trước khi tạo bản xem trước 720p.');
      return;
    }
    let localDir: string | undefined;
    if (fromLocal) {
      const picked = await window.frameBackup?.pickDirectory?.('Chọn thư mục Source Gốc trên máy Mac để nén 720p áp LUT');
      if (!picked) return;
      localDir = picked;
    }
    setProxyBusy(true);
    setProxyError(null);
    setProxyProgress({
      done: 0,
      total: Math.max(1, cfg.sourceClips?.length || 1),
      currentName: 'Đang chuẩn bị...',
      phase: cfg.applyLut ? 'Đang tạo bản xem trước áp LUT' : 'Đang nén 720p',
    });
    try {
      const accountId = cfg.sourceDriveAccountId || defaultDriveAccountId || 'primary';
      const res = await window.frameBackup?.generate720pProxies?.({
        localSourceDir: localDir,
        driveAccountId: accountId,
        driveFolderId: folderId,
        applyLut: Boolean(cfg.applyLut),
        lutId: cfg.lutId || 'builtin-sony-slog3',
      });
      if (res?.ok) {
        if (res.error) setProxyError(res.error);
        onNotify(
          res.cancelled
            ? `⏹ Đã hủy tạo bản xem trước: +${res.created} đã hoàn tất, ${res.skipped} bỏ qua.`
            : `⚡ Tạo bản xem trước 720p${cfg.applyLut ? ' áp LUT' : ''} xong: +${res.created} mới, ${res.skipped} đã khớp LUT${res.failed ? `, ${res.failed} lỗi` : ''}. Bấm "Lưu cài đặt" để cập nhật lên Web Khách!`
        );
        await handleScanDriveSource(folderId, accountId);
      } else {
        const msg = res?.error || 'Lỗi tạo bản xem trước 720p.';
        setProxyError(msg);
        onNotify(`⚠️ ${msg}`);
      }
    } finally {
      setProxyBusy(false);
      setProxyProgress(null);
    }
  };

  const handleToggleNoteResolved = async (note: ClientVideoNote) => {
    if (!albumToken) return;
    const nextVal = !note.resolved;
    setLocalNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, resolved: nextVal } : n)));
    const res = await window.frameBackup?.toggleVideoNoteResolved?.(albumToken, note.id, nextVal);
    if (res?.ok && res.notes) {
      setLocalNotes(res.notes);
      onNotesUpdated?.();
    } else {
      onNotify(`⚠️ ${res?.error || 'Không cập nhật được trạng thái note.'}`);
    }
  };

  // === Trình chọn trực tiếp từ Google Drive (cho cả Link Xem, Link Tải gốc, Thư mục Source) ===
  const loadDrivePickerFolder = async (
    accountId: DriveAccountId,
    folderId: string,
    nextStack: Array<{ id: string; name: string }>,
    mode: DrivePickerState['mode'],
    deliverableId?: string
  ) => {
    setDrivePicker({
      mode,
      deliverableId,
      accountId,
      stack: nextStack,
      folders: [],
      files: [],
      loading: true,
    });
    const res = await window.frameBackup?.browseDriveForVideos?.(accountId, folderId);
    setDrivePicker((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        loading: false,
        folders: res?.folders || [],
        files: res?.files || [],
        error: res?.ok ? undefined : res?.error || 'Không đọc được Google Drive.',
      };
    });
  };

  const openDrivePicker = (mode: DrivePickerState['mode'], deliverableId?: string) => {
    const accId = cfg.sourceDriveAccountId || signedInAccounts[0]?.accountId || defaultDriveAccountId || 'primary';
    void loadDrivePickerFolder(accId, 'root', [{ id: 'root', name: 'My Drive' }], mode, deliverableId);
  };

  const clipsCount = cfg.sourceClips?.length || 0;
  const proxyCount = (cfg.sourceClips || []).filter((c: ClientSourceClip) => Boolean(c.previewFileId)).length;
  const unresolvedNotes = localNotes.filter((n) => !n.resolved).length;
  const showBothSubTabs = enableDeliverables && enableSource;
  const showDeliverablesBody = enableDeliverables && (!showBothSubTabs || activeSubTab === 'deliverables');
  const showSourceBody = enableSource && (!showBothSubTabs || activeSubTab === 'source');

  const innerContent = (
    <div className="space-y-4">
      {/* 2 Nút gạt bật/tắt độc lập Video Thành Phẩm & Source Gốc */}
      <div className="p-4 rounded-2xl bg-[#16161a] border border-white/10 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[15px] font-semibold text-white">Chọn loại Video gửi khách</div>
          <span className="text-xs text-zinc-400">Bật 1 mục hoặc cả 2 mục cùng lúc</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <VideoToggleSwitch
            label="🎬 Video Thành Phẩm"
            checked={enableDeliverables}
            accent="orange"
            onToggle={() => {
              const nextOn = !enableDeliverables;
              const nextDelivs =
                nextOn && (cfg.deliverables?.length || 0) === 0
                  ? [
                      {
                        id: `vid_${Date.now().toString(36)}`,
                        title: 'Video 1',
                        aspect: 'auto' as VideoAspectMode,
                        watchType: 'youtube' as const,
                        watchUrl: '',
                        youtubeId: '',
                        driveFileId: '',
                        downloadDriveFileId: '',
                      },
                    ]
                  : cfg.deliverables;
              update({ enableDeliverables: nextOn, deliverables: nextDelivs });
              if (nextOn) setActiveSubTab('deliverables');
            }}
          />
          <VideoToggleSwitch
            label="📁 Source Gốc"
            checked={enableSource}
            accent="orange"
            onToggle={() => {
              const nextOn = !enableSource;
              update({ enableSource: nextOn });
              if (nextOn) setActiveSubTab('source');
            }}
          />
        </div>
      </div>

      {/* Thanh 2 Tab con thông minh: CHỈ hiện khi bật CẢ 2 (Video Thành Phẩm + Source Gốc) */}
      {showBothSubTabs && (
        <div className="flex items-center gap-2 p-1 rounded-xl bg-[#16161a] border border-white/10">
          <button
            type="button"
            onClick={() => setActiveSubTab('deliverables')}
            className={`flex-1 h-10 rounded-lg text-[13.5px] font-bold inline-flex items-center justify-center gap-2 transition ${
              activeSubTab === 'deliverables'
                ? 'bg-[#F05A1A] text-white shadow'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Film className="w-4 h-4" /> Video Thành Phẩm ({cfg.deliverables?.length || 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('source')}
            className={`flex-1 h-10 rounded-lg text-[13.5px] font-bold inline-flex items-center justify-center gap-2 transition ${
              activeSubTab === 'source'
                ? 'bg-[#F05A1A] text-white shadow'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <FileVideo className="w-4 h-4" /> Source Gốc ({clipsCount})
          </button>
        </div>
      )}

      {/* === PHẦN A: VIDEO THÀNH PHẨM === */}
      {showDeliverablesBody && (
        <div className="p-4 rounded-2xl bg-[#16161a] border border-white/10 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[14.5px] font-bold text-white flex items-center gap-2">
              <Film className="w-4 h-4 text-[#F05A1A]" /> Video Thành Phẩm
              <span className="text-xs font-normal text-zinc-400">(tự động nhận diện khung Ngang / Dọc)</span>
            </div>
            <button
              type="button"
              onClick={addDeliverable}
              className="h-9 px-3.5 rounded-xl bg-[#F05A1A]/15 hover:bg-[#F05A1A]/25 border border-[#F05A1A]/45 text-orange-200 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Thêm Video
            </button>
          </div>

          <div className="space-y-3">
            {(cfg.deliverables || []).map((item, idx) => (
              <div
                key={item.id}
                className="p-3.5 rounded-xl bg-[#121215] border border-white/10 space-y-2.5"
              >
                <div className="flex items-center gap-2">
                  <span className="text-xs font-extrabold text-[#F05A1A] w-6">#{idx + 1}</span>
                  <input
                    type="text"
                    value={item.title}
                    onChange={(e) => updateDeliverable(item.id, { title: e.target.value })}
                    placeholder="Tên video (VD: Video 1, Phim Lễ, Video Dọc...)"
                    className="flex-1 h-9 px-3 rounded-xl bg-[#18181c] border border-white/10 focus:border-[#F05A1A] text-sm font-semibold text-white outline-none"
                  />
                  <span className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-[11px] font-semibold text-zinc-300 whitespace-nowrap">
                    {item.aspect === '9:16'
                      ? 'Tự động: Dọc 9:16'
                      : item.aspect === '16:9'
                      ? 'Tự động: Ngang 16:9'
                      : 'Tự động khung'}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeDeliverable(item.id)}
                    className="h-9 w-9 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 inline-flex items-center justify-center shrink-0"
                    title="Xóa video này"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {/* Ô Link Xem + nút Chọn từ Google Drive */}
                <div className="space-y-1">
                  <div className="text-[11.5px] font-semibold text-zinc-400">
                    Link Xem (YouTube / Google Drive)
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={item.watchUrl}
                      onChange={(e) => updateDeliverable(item.id, { watchUrl: e.target.value })}
                      placeholder="Dán link YouTube Unlisted hoặc link Google Drive..."
                      className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#18181c] border border-white/10 focus:border-[#F05A1A] text-xs text-zinc-100 outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => openDrivePicker('watch', item.id)}
                      className="h-9 px-3 rounded-xl bg-[#18181c] hover:bg-white/10 border border-orange-500/40 text-orange-200 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[#F05A1A]" /> Chọn từ Google Drive
                    </button>
                  </div>
                </div>

                {/* Mục 3: Chỉ hiện ô Link Tải xuống bản gốc khi Link Xem là YouTube; nếu là Drive thì tự tải thẳng */}
                {item.youtubeId ? (
                  <div className="space-y-1">
                    <div className="text-[11.5px] font-semibold text-zinc-400">
                      Link Tải xuống bản gốc (Google Drive)
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={item.downloadDriveFileId || ''}
                        onChange={(e) =>
                          updateDeliverable(item.id, { downloadDriveFileId: e.target.value })
                        }
                        placeholder="Dán link / ID Google Drive file gốc hoặc bấm nút chọn bên phải..."
                        className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#18181c] border border-white/10 focus:border-[#F05A1A] text-xs text-zinc-100 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => openDrivePicker('download', item.id)}
                        className="h-9 px-3 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/15 text-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-sky-400" /> Chọn từ Google Drive
                      </button>
                    </div>
                    {item.downloadDriveFileName && (
                      <div className="text-[11px] text-sky-300 truncate">
                        File gốc tải xuống: {item.downloadDriveFileName}
                      </div>
                    )}
                  </div>
                ) : item.driveFileId ? (
                  <div className="text-[11.5px] text-emerald-400 font-semibold">
                    ✓ Tự động tải thẳng từ file Google Drive này{item.driveFileName ? ` (${item.driveFileName})` : ''}
                  </div>
                ) : null}

                <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                  {item.youtubeId ? (
                    <span className="text-emerald-400 font-semibold">
                      ✓ YouTube ID: {item.youtubeId}
                    </span>
                  ) : item.driveFileId ? null : (
                    <span className="text-zinc-500">Chưa gắn nguồn xem YouTube hoặc Google Drive</span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* 2 Nút gạt Toggle Switch đồng bộ */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <VideoToggleSwitch
              label="Cho phép tải Video Thành Phẩm"
              checked={cfg.allowVideoDownload !== false}
              accent="emerald"
              onToggle={() => update({ allowVideoDownload: !(cfg.allowVideoDownload !== false) })}
            />
            <VideoToggleSwitch
              label="Cho phép khách ghi chú chỉnh sửa"
              checked={Boolean(cfg.allowVideoNotes)}
              accent="orange"
              onToggle={() => update({ allowVideoNotes: !cfg.allowVideoNotes })}
            />
          </div>

          {/* Bảng quản lý Note sửa video từ khách */}
          {localNotes.length > 0 && (
            <div className="p-3.5 rounded-xl bg-[#121215] border border-amber-500/25 space-y-2">
              <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" /> Ghi chú chỉnh sửa từ khách ({localNotes.length})
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {localNotes.map((n) => (
                  <div
                    key={n.id}
                    className={`flex items-start justify-between gap-2 p-2.5 rounded-lg border text-xs ${
                      n.resolved
                        ? 'bg-emerald-500/5 border-emerald-500/20 opacity-65'
                        : 'bg-[#18181c] border-white/10'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-[#F05A1A]/20 text-[#F05A1A] font-mono font-extrabold text-[11px]">
                          {n.timeLabel}
                        </span>
                        <span className="font-bold text-zinc-200 truncate">{n.videoTitle || 'Video'}</span>
                        {n.authorName && <span className="text-zinc-400">· {n.authorName}</span>}
                      </div>
                      <div className={n.resolved ? 'line-through text-zinc-400' : 'text-zinc-100'}>
                        {n.text}
                      </div>
                    </div>
                    {albumToken && (
                      <button
                        type="button"
                        onClick={() => void handleToggleNoteResolved(n)}
                        className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 border ${
                          n.resolved
                            ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                            : 'bg-white/5 hover:bg-emerald-500/15 border-white/15 text-zinc-300'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {n.resolved ? 'Đã sửa' : 'Đánh dấu xong'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* === PHẦN B: SOURCE GỐC === */}
      {showSourceBody && (
        <div className="p-4 rounded-2xl bg-[#16161a] border border-white/10 space-y-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="text-[14.5px] font-bold text-white flex items-center gap-2">
              <FileVideo className="w-4 h-4 text-sky-400" /> Source Gốc trên Google Drive
            </div>
            {clipsCount > 0 && (
              <span className="text-xs text-emerald-400 font-semibold">
                {clipsCount} clip · {proxyCount}/{clipsCount} bản xem trước 720p
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {signedInAccounts.length > 1 && (
              <select
                value={cfg.sourceDriveAccountId || defaultDriveAccountId}
                onChange={(e) => update({ sourceDriveAccountId: e.target.value })}
                className="h-9 px-2.5 rounded-xl bg-[#121215] border border-white/10 text-xs font-bold text-zinc-200 outline-none"
              >
                {signedInAccounts.map((acc) => {
                  const id = acc.accountId || 'primary';
                  return (
                    <option key={id} value={id}>
                      {acc.label || acc.email || id}
                    </option>
                  );
                })}
              </select>
            )}
            <input
              type="text"
              value={sourceFolderInput}
              onChange={(e) => setSourceFolderInput(e.target.value)}
              placeholder="Dán link / ID thư mục Source Gốc hoặc bấm Chọn từ Google Drive..."
              className="flex-1 min-w-[180px] h-9 px-3 rounded-xl bg-[#121215] border border-white/10 focus:border-[#F05A1A] text-xs text-white outline-none"
            />
            <button
              type="button"
              onClick={() => openDrivePicker('sourceFolder')}
              className="h-9 px-3 rounded-xl bg-[#121215] hover:bg-white/10 border border-orange-500/40 text-orange-200 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#F05A1A]" /> Chọn từ Google Drive
            </button>
            <button
              type="button"
              disabled={scanningSource}
              onClick={() => void handleScanDriveSource()}
              className="h-9 px-3.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 border border-sky-500/40 text-sky-200 text-xs font-bold inline-flex items-center gap-1.5"
            >
              {scanningSource ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              Quét clip
            </button>
          </div>

          {cfg.sourceDriveFolderName && (
            <div className="text-xs text-zinc-400">
              Thư mục đã chọn: <span className="text-zinc-100 font-semibold">{cfg.sourceDriveFolderName}</span>
            </div>
          )}

          {/* 4 Nút gạt Toggle Switch đồng bộ cho Source Gốc */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <VideoToggleSwitch
              label="Tạo bản xem trước mượt 720p"
              checked={enableProxy720}
              accent="orange"
              onToggle={() => setEnableProxy720((v) => !v)}
            />
            <VideoToggleSwitch
              label="Áp LUT xem trước (Delog)"
              checked={Boolean(cfg.applyLut)}
              accent="orange"
              onToggle={() =>
                update({
                  applyLut: !cfg.applyLut,
                  lutId: cfg.lutId || 'builtin-sony-slog3',
                })
              }
            />
            <VideoToggleSwitch
              label="Cho phép tải Source Gốc"
              checked={cfg.allowSourceDownload !== false}
              accent="emerald"
              onToggle={() => update({ allowSourceDownload: !(cfg.allowSourceDownload !== false) })}
            />
            <VideoToggleSwitch
              label="Cho phép khách chọn Source Gốc"
              checked={Boolean(cfg.allowSourceSelection)}
              accent="orange"
              onToggle={() => update({ allowSourceSelection: !cfg.allowSourceSelection })}
            />
          </div>

          {/* v2.5.3: Bộ chọn LUT mặc định Sony S-Log3 & Custom LUT (.cube) khi bật Delog */}
          {Boolean(cfg.applyLut) && (
            <div className="p-3.5 rounded-xl bg-[#121215] border border-orange-500/35 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold text-orange-300">
                  🎨 LUT áp cho bản xem trước 720p (giữ nguyên 100% file Source Gốc khi tải)
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await window.frameBackup?.importCustomLut?.();
                    if (res?.ok && res.lut) {
                      const list = await window.frameBackup?.listCustomLuts?.();
                      if (Array.isArray(list) && list.length > 0) setAvailableLuts(list);
                      update({ applyLut: true, lutId: res.lut.id });
                      onNotify(`🎨 Đã nạp LUT "${res.lut.name}.cube" và chọn làm LUT xem trước.`);
                    } else if (res?.error) {
                      onNotify(`⚠️ ${res.error}`);
                    }
                  }}
                  className="h-8 px-3 rounded-lg bg-[#F05A1A]/15 hover:bg-[#F05A1A]/25 border border-[#F05A1A]/45 text-orange-200 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Thêm LUT (.cube)
                </button>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={cfg.lutId || 'builtin-sony-slog3'}
                  onChange={(e) => update({ lutId: e.target.value })}
                  className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#18181c] border border-white/15 text-xs font-semibold text-white outline-none focus:border-[#F05A1A]"
                >
                  {availableLuts.map((lut) => (
                    <option key={lut.id} value={lut.id} className="bg-[#121215]">
                      {lut.name}
                    </option>
                  ))}
                </select>
                {cfg.lutId && cfg.lutId.startsWith('custom:') && (
                  <button
                    type="button"
                    onClick={async () => {
                      const targetId = cfg.lutId!;
                      const res = await window.frameBackup?.deleteCustomLut?.(targetId);
                      if (res?.ok) {
                        const list = await window.frameBackup?.listCustomLuts?.();
                        if (Array.isArray(list) && list.length > 0) setAvailableLuts(list);
                        update({ lutId: 'builtin-sony-slog3' });
                        onNotify('🗑 Đã xóa LUT custom.');
                      }
                    }}
                    className="h-9 px-3 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 text-xs font-bold inline-flex items-center gap-1 shrink-0"
                    title="Xóa file LUT custom này"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Xóa
                  </button>
                )}
              </div>
            </div>
          )}

          {enableProxy720 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={proxyBusy}
                onClick={() => void handleGenerate720pProxies(false)}
                className="h-9 px-4 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow"
              >
                {proxyBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {cfg.applyLut ? '⚡ Tạo bản xem trước 720p áp LUT (từ Drive)' : '⚡ Tạo bản xem trước 720p (từ Drive)'}
              </button>
              <button
                type="button"
                disabled={proxyBusy}
                onClick={() => void handleGenerate720pProxies(true)}
                className="h-9 px-3.5 rounded-xl bg-[#121215] hover:bg-white/10 disabled:opacity-40 border border-orange-500/40 text-orange-200 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#F05A1A]" /> Chọn thư mục SSD trên máy (nhanh hơn)
              </button>
            </div>
          )}

          {proxyError && (
            <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/35 rounded-xl px-3.5 py-2.5">
              <b>⚠️ Chi tiết lỗi tạo bản xem trước:</b> {proxyError}
            </div>
          )}

          {proxyProgress && (
            <div className="text-xs text-orange-200 bg-orange-500/10 border border-orange-500/35 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#F05A1A]" />
                <span className="truncate font-semibold">
                  {proxyProgress.phase || 'Đang tạo bản xem trước'}: {Math.min(proxyProgress.done + 1, proxyProgress.total)} / {proxyProgress.total} clip · {proxyProgress.currentName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void window.frameBackup?.cancel720pProxies?.()}
                className="px-2.5 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/35 border border-red-500/40 text-red-200 text-[11px] font-bold shrink-0"
              >
                ⏹ Hủy
              </button>
            </div>
          )}

          {pickedSourceClips.length > 0 && (
            <div className="p-3 rounded-xl bg-[#121215] border border-rose-500/25 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-rose-300">
                  ♥ Khách đã chọn {pickedSourceClips.length} clip Source Gốc
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const txt = pickedSourceClips.map((c) => c.name).join('\n');
                    void navigator.clipboard.writeText(txt);
                    onNotify(`📋 Đã copy danh sách ${pickedSourceClips.length} clip Source Gốc.`);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-bold text-zinc-200 inline-flex items-center gap-1"
                >
                  <Copy className="w-3 h-3" /> Copy mã clip
                </button>
              </div>
              <div className="text-[11px] text-zinc-300 font-mono leading-relaxed break-all">
                {pickedSourceClips.map((c) => c.name).join(', ')}
              </div>
            </div>
          )}
        </div>
      )}

      {/* === MODAL CHỌN TRỰC TIẾP TỪ GOOGLE DRIVE (Mục 5: 88vw x 84vh + Lưới | Danh sách) === */}
      {drivePicker && (
        <div className="fixed inset-0 z-[180] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-[88vw] max-w-[1280px] h-[84vh] min-h-[620px] max-h-[90vh] flex flex-col rounded-2xl bg-[#121215] border border-white/15 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#18181c] border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
              <div className="text-base font-extrabold text-white flex items-center gap-2.5">
                <FolderOpen className="w-5 h-5 text-[#F05A1A]" />
                {drivePicker.mode === 'sourceFolder'
                  ? 'Chọn thư mục Source Gốc trên Google Drive'
                  : drivePicker.mode === 'download'
                  ? 'Chọn file gốc để tải xuống từ Google Drive'
                  : 'Chọn file Video từ Google Drive'}
              </div>
              <div className="flex items-center gap-2">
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
                <button
                  type="button"
                  onClick={() => setDrivePicker(null)}
                  className="h-9 w-9 rounded-xl bg-[#121215] hover:bg-white/10 text-zinc-300 flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Chọn tài khoản Drive + 3 mục nguồn (Drive của tôi | Được chia sẻ | Đánh dấu sao) + Breadcrumb */}
            <div className="px-5 py-2.5 bg-[#16161a] border-b border-white/10 flex flex-wrap items-center gap-2">
              {signedInAccounts.length > 0 && (
                <select
                  value={drivePicker.accountId}
                  onChange={(e) => {
                    const nextAcc = e.target.value;
                    const rootNode = drivePicker.stack[0] || { id: 'root', name: 'Drive của tôi' };
                    void loadDrivePickerFolder(
                      nextAcc,
                      rootNode.id,
                      [rootNode],
                      drivePicker.mode,
                      drivePicker.deliverableId
                    );
                  }}
                  className="h-8 px-2.5 rounded-lg bg-[#121215] border border-white/10 text-xs font-bold text-orange-300 outline-none"
                >
                  {signedInAccounts.map((acc) => {
                    const id = acc.accountId || 'primary';
                    return (
                      <option key={id} value={id}>
                        {acc.label || acc.email || id}
                      </option>
                    );
                  })}
                </select>
              )}

              <div className="inline-flex items-center gap-1">
                {(
                  [
                    { id: 'root', label: '📁 Drive của tôi', rootName: 'Drive của tôi' },
                    { id: 'sharedWithMe', label: '👥 Được chia sẻ', rootName: 'Được chia sẻ' },
                    { id: 'starred', label: '⭐ Đánh dấu sao', rootName: 'Đánh dấu sao' },
                  ] as const
                ).map((src) => {
                  const active = (drivePicker.stack[0]?.id || 'root') === src.id;
                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() =>
                        void loadDrivePickerFolder(
                          drivePicker.accountId,
                          src.id,
                          [{ id: src.id, name: src.rootName }],
                          drivePicker.mode,
                          drivePicker.deliverableId
                        )
                      }
                      className={`h-8 px-2.5 rounded-lg text-xs font-bold border transition ${
                        active
                          ? 'bg-[#F05A1A] border-orange-400 text-white'
                          : 'bg-[#121215] border-white/10 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {src.label}
                    </button>
                  );
                })}
              </div>

              {drivePicker.stack.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const parentStack = drivePicker.stack.slice(0, -1);
                    const top = parentStack[parentStack.length - 1];
                    void loadDrivePickerFolder(
                      drivePicker.accountId,
                      top.id,
                      parentStack,
                      drivePicker.mode,
                      drivePicker.deliverableId
                    );
                  }}
                  className="h-8 px-2.5 rounded-lg bg-[#121215] hover:bg-white/10 border border-white/10 text-xs font-bold text-zinc-200 inline-flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Lùi lại
                </button>
              )}

              <div className="text-xs text-zinc-400 truncate flex-1">
                {drivePicker.stack.map((n) => n.name).join(' › ')}
              </div>

              {drivePicker.mode === 'sourceFolder' && drivePicker.stack.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const cur = drivePicker.stack[drivePicker.stack.length - 1];
                    const fullPath = drivePicker.stack.map((n) => n.name).join(' › ');
                    const acc = drivePicker.accountId;
                    setSourceFolderInput(cur.id);
                    setDrivePicker(null);
                    void handleScanDriveSource(cur.id, acc, fullPath);
                  }}
                  className="h-8 px-3 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white text-xs font-extrabold"
                >
                  ✓ Chọn thư mục này
                </button>
              )}
            </div>

            {/* Danh sách / Lưới thư mục & file video */}
            <div className="p-4 overflow-y-auto flex-1 min-h-0">
              {drivePicker.loading ? (
                <div className="py-16 text-center text-sm text-zinc-400 inline-flex items-center justify-center gap-2 w-full">
                  <Loader2 className="w-5 h-5 animate-spin text-[#F05A1A]" /> Đang tải Google Drive...
                </div>
              ) : drivePicker.error ? (
                <div className="py-12 text-center text-sm text-red-400">{drivePicker.error}</div>
              ) : drivePicker.folders.length === 0 &&
                (drivePicker.mode === 'sourceFolder' || drivePicker.files.length === 0) ? (
                <div className="py-12 text-center text-sm text-zinc-500">
                  Không có thư mục / file video nào trong mục này.
                </div>
              ) : driveViewMode === 'grid' ? (
                <div className="grid grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3.5">
                  {drivePicker.folders.map((f) => (
                    <div
                      key={f.id}
                      onClick={() =>
                        void loadDrivePickerFolder(
                          drivePicker.accountId,
                          f.id,
                          [...drivePicker.stack, { id: f.id, name: f.name }],
                          drivePicker.mode,
                          drivePicker.deliverableId
                        )
                      }
                      className="group rounded-xl bg-[#18181c] hover:bg-white/[0.08] border border-white/10 hover:border-[#F05A1A]/50 p-3 flex flex-col items-center justify-between gap-2.5 cursor-pointer transition"
                    >
                      <div className="w-full aspect-video rounded-lg bg-[#121215] flex items-center justify-center">
                        <FolderOpen className="w-11 h-11 text-[#F05A1A] group-hover:scale-105 transition" />
                      </div>
                      <div className="w-full text-center text-xs font-bold text-zinc-100 line-clamp-2 min-h-[2rem]">
                        {f.name}
                      </div>
                      {drivePicker.mode === 'sourceFolder' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const fullPath = [...drivePicker.stack, f].map((n) => n.name).join(' › ');
                            const acc = drivePicker.accountId;
                            setSourceFolderInput(f.id);
                            setDrivePicker(null);
                            void handleScanDriveSource(f.id, acc, fullPath);
                          }}
                          className="w-full py-1.5 rounded-lg bg-[#F05A1A]/20 hover:bg-[#F05A1A] text-orange-200 hover:text-white text-xs font-bold"
                        >
                          ✓ Chọn thư mục
                        </button>
                      )}
                    </div>
                  ))}
                  {drivePicker.mode !== 'sourceFolder' &&
                    drivePicker.files.map((file) => (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => {
                          if (!drivePicker.deliverableId) return;
                          const targetId = drivePicker.deliverableId;
                          const cleanTitle = file.name.replace(/\.[^.]+$/, '');
                          if (drivePicker.mode === 'watch') {
                            const driveUrl = `https://drive.google.com/file/d/${file.id}/view`;
                            const nextList = (cfg.deliverables || []).map((d) =>
                              d.id === targetId
                                ? {
                                    ...d,
                                    title:
                                      !d.title || /^(Video|Video Thành Phẩm) \d+$/i.test(d.title)
                                        ? cleanTitle
                                        : d.title,
                                    watchType: 'drive' as const,
                                    watchUrl: driveUrl,
                                    driveFileId: file.id,
                                    driveFileName: file.name,
                                    youtubeId: '',
                                    aspect: file.aspect,
                                    downloadDriveFileId: file.id,
                                    downloadDriveFileName: file.name,
                                  }
                                : d
                            );
                            update({ deliverables: nextList, sourceDriveAccountId: drivePicker.accountId });
                            onNotify(
                              `🎬 Đã chọn video "${file.name}" (${file.aspect === '9:16' ? 'Dọc 9:16' : 'Ngang 16:9'}).`
                            );
                          } else {
                            const nextList = (cfg.deliverables || []).map((d) =>
                              d.id === targetId
                                ? {
                                    ...d,
                                    downloadDriveFileId: file.id,
                                    downloadDriveFileName: file.name,
                                  }
                                : d
                            );
                            update({ deliverables: nextList, sourceDriveAccountId: drivePicker.accountId });
                            onNotify(`⬇ Đã gắn file tải xuống gốc: "${file.name}".`);
                          }
                          setDrivePicker(null);
                        }}
                        className="group rounded-xl bg-[#16161a] hover:bg-orange-500/15 border border-white/10 hover:border-[#F05A1A] p-2.5 flex flex-col gap-2 text-left transition"
                      >
                        <div className="relative w-full aspect-video rounded-lg bg-[#09090b] overflow-hidden flex items-center justify-center">
                          {file.thumbnailLink ? (
                            <img
                              src={file.thumbnailLink}
                              alt={file.name}
                              className="w-full h-full object-cover group-hover:scale-105 transition"
                            />
                          ) : (
                            <FileVideo className="w-9 h-9 text-sky-400" />
                          )}
                          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-bold text-white">
                            {file.aspect === '9:16' ? '9:16' : '16:9'}
                          </span>
                        </div>
                        <div className="text-xs font-bold text-white line-clamp-2 leading-snug">{file.name}</div>
                        <div className="text-[11px] text-zinc-400 mt-auto">
                          {formatSizeMb(file.sizeBytes)}
                          {file.width && file.height ? ` · ${file.width}×${file.height}` : ''}
                        </div>
                      </button>
                    ))}
                </div>
              ) : (
                <div className="space-y-1.5">
                  {drivePicker.folders.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/5 cursor-pointer"
                      onClick={() =>
                        void loadDrivePickerFolder(
                          drivePicker.accountId,
                          f.id,
                          [...drivePicker.stack, { id: f.id, name: f.name }],
                          drivePicker.mode,
                          drivePicker.deliverableId
                        )
                      }
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FolderOpen className="w-4 h-4 text-[#F05A1A] shrink-0" />
                        <span className="text-sm font-bold text-zinc-100 truncate">{f.name}</span>
                      </div>
                      {drivePicker.mode === 'sourceFolder' ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const fullPath = [...drivePicker.stack, f].map((n) => n.name).join(' › ');
                            const acc = drivePicker.accountId;
                            setSourceFolderInput(f.id);
                            setDrivePicker(null);
                            void handleScanDriveSource(f.id, acc, fullPath);
                          }}
                          className="px-3 py-1 rounded-lg bg-[#F05A1A]/20 hover:bg-[#F05A1A] text-orange-200 hover:text-white text-xs font-bold shrink-0"
                        >
                          Chọn
                        </button>
                      ) : (
                        <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                      )}
                    </div>
                  ))}

                  {drivePicker.mode !== 'sourceFolder' &&
                    drivePicker.files.map((file) => (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => {
                          if (!drivePicker.deliverableId) return;
                          const targetId = drivePicker.deliverableId;
                          const cleanTitle = file.name.replace(/\.[^.]+$/, '');
                          if (drivePicker.mode === 'watch') {
                            const driveUrl = `https://drive.google.com/file/d/${file.id}/view`;
                            const nextList = (cfg.deliverables || []).map((d) =>
                              d.id === targetId
                                ? {
                                    ...d,
                                    title:
                                      !d.title || /^(Video|Video Thành Phẩm) \d+$/i.test(d.title)
                                        ? cleanTitle
                                        : d.title,
                                    watchType: 'drive' as const,
                                    watchUrl: driveUrl,
                                    driveFileId: file.id,
                                    driveFileName: file.name,
                                    youtubeId: '',
                                    aspect: file.aspect,
                                    downloadDriveFileId: file.id,
                                    downloadDriveFileName: file.name,
                                  }
                                : d
                            );
                            update({ deliverables: nextList, sourceDriveAccountId: drivePicker.accountId });
                            onNotify(
                              `🎬 Đã chọn video "${file.name}" (${file.aspect === '9:16' ? 'Dọc 9:16' : 'Ngang 16:9'}).`
                            );
                          } else {
                            const nextList = (cfg.deliverables || []).map((d) =>
                              d.id === targetId
                                ? {
                                    ...d,
                                    downloadDriveFileId: file.id,
                                    downloadDriveFileName: file.name,
                                  }
                                : d
                            );
                            update({ deliverables: nextList, sourceDriveAccountId: drivePicker.accountId });
                            onNotify(`⬇ Đã gắn file tải xuống gốc: "${file.name}".`);
                          }
                          setDrivePicker(null);
                        }}
                        className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-[#16161a] hover:bg-orange-500/15 border border-white/10 hover:border-[#F05A1A]/50 text-left"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {file.thumbnailLink ? (
                            <img
                              src={file.thumbnailLink}
                              alt={file.name}
                              className="w-12 h-8 rounded object-cover shrink-0 bg-black"
                            />
                          ) : (
                            <FileVideo className="w-5 h-5 text-sky-400 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-white truncate">{file.name}</div>
                            <div className="text-xs text-zinc-400">
                              {formatSizeMb(file.sizeBytes)}
                              {file.width && file.height ? ` · ${file.width}×${file.height}` : ''}
                              {` · ${file.aspect === '9:16' ? 'Dọc 9:16' : 'Ngang 16:9'}`}
                            </div>
                          </div>
                        </div>
                        <span className="px-3 py-1.5 rounded-lg bg-[#F05A1A] text-white text-xs font-bold shrink-0">
                          Chọn
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (embeddedInTab) {
    return innerContent;
  }

  return (
    <div className="rounded-2xl bg-[#16161a] border border-white/10 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-white/[0.03] transition-colors"
      >
        <div className="flex items-center gap-2.5 flex-wrap">
          {expanded ? (
            <ChevronDown className="w-4 h-4 text-[#F05A1A]" />
          ) : (
            <ChevronRight className="w-4 h-4 text-zinc-400" />
          )}
          <Film className="w-4 h-4 text-[#F05A1A]" />
          <span className="text-[14px] font-bold text-white">Video Thành Phẩm &amp; Source Gốc</span>
          <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/5 text-zinc-400 font-semibold">
            Tùy chọn
          </span>
          {enableDeliverables && (cfg.deliverables?.length || 0) > 0 && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-orange-500/15 text-orange-300 font-bold">
              {cfg.deliverables.length} Video Thành Phẩm
            </span>
          )}
          {enableSource && clipsCount > 0 && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 font-bold">
              {clipsCount} Source Gốc
            </span>
          )}
          {unresolvedNotes > 0 && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-bold">
              {unresolvedNotes} Note chưa sửa
            </span>
          )}
        </div>
        <span className="text-xs text-zinc-400">{expanded ? 'Thu gọn' : 'Mở cấu hình'}</span>
      </button>
      {expanded && <div className="px-4 pb-4 pt-3 border-t border-white/10">{innerContent}</div>}
    </div>
  );
};
