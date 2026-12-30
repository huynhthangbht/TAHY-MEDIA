import { useEffect, useRef, useState } from 'react';
import { Eye, Film, FolderOpen, Loader2, Palette, Play, Square, X } from 'lucide-react';
import type { LutConfig, LutPreviewResult, LutProxyProgressEvent, LutProxyResult } from '../types/framebackup';

interface LutDelogModalProps {
  open: boolean;
  initialDir?: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function LutDelogModal({ open, initialDir = '', onClose, onNotify }: LutDelogModalProps) {
  const [config, setConfig] = useState<LutConfig>({
    enabled: false,
    lutPath: '',
    lutName: '',
    autoDetectSonyLog: true,
  });
  const [sourceDir, setSourceDir] = useState(initialDir);
  const [videoList, setVideoList] = useState<Array<{ name: string; fullPath: string }>>([]);
  const [selectedVideoPath, setSelectedVideoPath] = useState('');
  const [qualityMode, setQualityMode] = useState<'original' | 'prores' | '1080p'>('original');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<LutProxyProgressEvent | null>(null);
  const [result, setResult] = useState<LutProxyResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<LutPreviewResult | null>(null);

  const lastInitialDirRef = useRef('');
  useEffect(() => {
    if (!open || !window.frameBackup) return;
    if (initialDir && initialDir !== lastInitialDirRef.current) {
      lastInitialDirRef.current = initialDir;
      setSourceDir(initialDir);
      setPreview(null);
    }
    void window.frameBackup.getLutConfig?.().then((cfg) => {
      if (cfg) setConfig(cfg);
    });
    return window.frameBackup.onLutProxyProgress?.((ev) => setProgress(ev));
  }, [open, initialDir]);

  // v1.4.2: Quét danh sách clip video hợp lệ trong thư mục nguồn để chọn clip Preview Trước / Sau
  useEffect(() => {
    if (!open || !sourceDir || !window.frameBackup?.scanRecursive) {
      setVideoList([]);
      return;
    }
    let cancelled = false;
    void window.frameBackup
      .scanRecursive(sourceDir)
      .then((items) => {
        if (cancelled) return;
        const vids = items
          .filter((f) => !f.isDirectory && f.mediaType === 'video' && !f.name.startsWith('.') && !f.name.startsWith('._'))
          .map((f) => ({ name: f.relativePath || f.name, fullPath: f.fullPath }));
        setVideoList(vids);
        setSelectedVideoPath((prev) => {
          if (prev && vids.some((v) => v.fullPath === prev)) return prev;
          return vids[0]?.fullPath || '';
        });
      })
      .catch(() => {
        if (!cancelled) setVideoList([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, sourceDir]);

  if (!open) return null;

  const handlePickLut = async () => {
    const picked = await window.frameBackup?.pickLutFile?.();
    if (!picked) return;
    const saved = await window.frameBackup?.saveLutConfig?.({ lutPath: picked, enabled: true });
    if (saved) {
      setConfig(saved);
      setPreview(null);
      onNotify(`Đã chọn LUT: ${saved.lutName}`);
    }
  };

  const handleToggle = async (patch: Partial<LutConfig>) => {
    const saved = await window.frameBackup?.saveLutConfig?.(patch);
    if (saved) setConfig(saved);
  };

  const handlePickFolder = async () => {
    const dir = await window.frameBackup?.pickDirectory?.('Chọn thư mục chứa video S-Log3');
    if (dir) {
      setSourceDir(dir);
      setPreview(null);
    }
  };

  const handlePickSingleVideo = async () => {
    const picked = await window.frameBackup?.pickVideoFile?.();
    if (!picked) return;
    setSelectedVideoPath(picked);
    setVideoList((prev) => {
      if (prev.some((v) => v.fullPath === picked)) return prev;
      const name = picked.split(/[\\/]/).pop() || picked;
      return [{ name, fullPath: picked }, ...prev];
    });
    setPreview(null);
  };

  const handlePreviewLut = async (overrideVideo?: string, overrideLut?: string) => {
    const vid = overrideVideo ?? selectedVideoPath;
    const lut = overrideLut ?? config.lutPath;
    if (!sourceDir && !vid) {
      onNotify('Hãy chọn thư mục chứa video hoặc chọn 1 file video lẻ để xem thử LUT.');
      return;
    }
    if (!lut) {
      onNotify('Hãy chọn file LUT (.cube) trước.');
      return;
    }
    setPreviewing(true);
    setPreview(null);
    try {
      const res = await window.frameBackup?.previewLutComparison?.({
        sourceDir,
        videoPath: vid || undefined,
        lutPath: lut,
        onlySLog3: config.autoDetectSonyLog,
      });
      if (res) {
        setPreview(res);
        if (!res.ok && res.error) onNotify(res.error);
      }
    } finally {
      setPreviewing(false);
    }
  };

  const handleStartBatch = async () => {
    if (!sourceDir) {
      onNotify('Hãy chọn thư mục chứa video cần áp LUT.');
      return;
    }
    if (!config.lutPath) {
      onNotify('Hãy chọn file LUT (.cube) trước khi xuất hàng loạt.');
      return;
    }
    setRunning(true);
    setResult(null);
    setProgress({ status: 'running', currentFile: 'Đang quét danh sách video...', done: 0, total: 0, percent: 0 });
    try {
      const res = await window.frameBackup?.renderDelogProxies?.({
        sourceDir,
        lutPath: config.lutPath,
        qualityMode,
        onlySLog3: config.autoDetectSonyLog,
      });
      if (res) {
        setResult(res);
        if (res.ok) onNotify(`Hoàn tất xuất ${res.rendered} video đã áp LUT (giữ nguyên chất lượng) vào ${res.outputDir}`);
        else if (res.error) onNotify(res.error);
      }
    } finally {
      setRunning(false);
    }
  };

  const handleCancel = async () => {
    await window.frameBackup?.cancelDelogProxies?.();
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-[#121215] border border-white/[0.08] shadow-2xl p-5 space-y-4 text-zinc-100">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-base">
            <Palette className="w-5 h-5 text-[#F05A1A]" />
            Sony S-Log3 / S-Gamut3.Cine — Xuất video đã áp LUT (.cube)
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-semibold"
          >
            <X className="w-3.5 h-3.5" /> Đóng
          </button>
        </div>

        <div className="rounded-xl bg-[#18181c] border border-white/[0.08] p-3 text-xs text-zinc-300 leading-relaxed">
          <b className="text-orange-300">Giữ nguyên chất lượng gốc:</b> Video xuất ra thư mục con <b className="text-white">00_DELOG</b> giữ nguyên độ phân giải, FPS và âm thanh gốc (chỉ áp màu LUT hàng loạt). File quay gốc S-Log3 vẫn giữ nguyên 100% không bị ghi đè.
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-zinc-300">File LUT .cube (vd: Sony SLog3SGamut3.CineToLC-709.cube)</label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={config.lutPath || ''}
              placeholder="Chưa chọn file LUT .cube..."
              className="flex-1 h-9 px-3 rounded-lg bg-[#18181c] border border-white/[0.08] text-xs text-zinc-100 outline-none"
            />
            <button
              onClick={() => void handlePickLut()}
              className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white text-xs font-bold shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5" /> Chọn .cube
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-1.5 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => void handleToggle({ enabled: e.target.checked })}
              className="accent-orange-500 w-4 h-4"
            />
            Tự áp LUT khi tạo <b>thumbnail xem trước video</b>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.autoDetectSonyLog}
              onChange={(e) => void handleToggle({ autoDetectSonyLog: e.target.checked })}
              className="accent-orange-500 w-4 h-4"
            />
            Chỉ tự áp cho clip <b>Sony S-Log3 / S-Gamut3.Cine</b> (đọc file XML sidecar)
          </label>
        </div>

        <div className="rounded-xl bg-[#09090b] border border-white/[0.08] p-3.5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-orange-300">
            <Film className="w-4 h-4 text-[#F05A1A]" /> Xuất hàng loạt video giữ nguyên chất lượng (00_DELOG)
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={sourceDir}
              onChange={(e) => setSourceDir(e.target.value)}
              placeholder="Chọn thư mục video trên Ổ 1..."
              className="flex-1 h-9 px-3 rounded-lg bg-[#18181c] border border-white/[0.08] text-xs text-white outline-none"
            />
            <button
              onClick={() => void handlePickFolder()}
              className="h-9 px-2.5 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-200"
              title="Chọn thư mục video"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
            <select
              value={qualityMode}
              onChange={(e) => setQualityMode(e.target.value as 'original' | 'prores' | '1080p')}
              className="h-9 px-2.5 rounded-lg bg-[#18181c] border border-white/[0.08] text-xs text-zinc-200 outline-none font-semibold"
            >
              <option value="original" className="bg-[#121215]">MP4 H.264 8-bit cao (CRF 16)</option>
              <option value="prores" className="bg-[#121215]">ProRes 422 10-bit (.mov)</option>
              <option value="1080p" className="bg-[#121215]">MP4 1080p nhẹ (CRF 20)</option>
            </select>
          </div>

          {/* v1.4.2: Chọn clip nguồn để xem thử Preview Trước / Sau */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-zinc-400 shrink-0">Clip xem thử:</span>
            <select
              value={selectedVideoPath}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedVideoPath(next);
                if (preview && next && config.lutPath) void handlePreviewLut(next, config.lutPath);
                else setPreview(null);
              }}
              className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-[#18181c] border border-white/[0.08] text-xs text-zinc-200 outline-none truncate"
              title="Chọn clip video để trích khung hình xem thử Trước / Sau"
            >
              {videoList.length === 0 ? (
                <option value="" className="bg-[#121215]">(Tự chọn clip đầu tiên trong thư mục)</option>
              ) : (
                videoList.map((v) => (
                  <option key={v.fullPath} value={v.fullPath} className="bg-[#121215]">
                    {v.name}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={() => void handlePickSingleVideo()}
              className="h-8 px-2.5 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-200 text-[11px] font-semibold shrink-0"
              title="Chọn nhanh 1 file video bất kỳ trên máy để xem thử LUT"
            >
              Chọn file lẻ...
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => void handlePreviewLut()}
              disabled={previewing || running || (!sourceDir && !selectedVideoPath) || !config.lutPath}
              className="h-9 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-lg bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/40 disabled:opacity-45 text-orange-100 text-xs font-bold shrink-0"
            >
              {previewing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
              Xem thử Trước / Sau
            </button>

            {running ? (
              <button
                onClick={() => void handleCancel()}
                className="flex-1 h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-bold"
              >
                <Square className="w-3.5 h-3.5 fill-current" /> Dừng xuất LUT
              </button>
            ) : (
              <button
                onClick={() => void handleStartBatch()}
                disabled={!sourceDir || !config.lutPath}
                className="flex-1 h-9 inline-flex items-center justify-center gap-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 disabled:opacity-45 text-white text-xs font-bold"
              >
                <Play className="w-3.5 h-3.5" /> Xuất hàng loạt (giữ chất lượng gốc)
              </button>
            )}
          </div>

          {preview?.ok && preview.beforeDataUrl && preview.afterDataUrl && (
            <div className="space-y-1.5 pt-1">
              <div className="text-[11px] text-teal-200/80">
                Mẫu xem thử: <b className="text-white">{preview.sampleFile}</b>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg overflow-hidden border border-[#1d4b4e] bg-black">
                  <div className="px-2 py-0.5 text-[10px] font-bold bg-[#0d2426] text-zinc-300">TRƯỚC (Gốc S-Log3)</div>
                  <img src={preview.beforeDataUrl} alt="Before LUT" className="w-full aspect-video object-contain bg-black" />
                </div>
                <div className="rounded-lg overflow-hidden border border-orange-500/60 bg-black">
                  <div className="px-2 py-0.5 text-[10px] font-bold bg-orange-950/80 text-orange-200">SAU (Đã áp {config.lutName})</div>
                  <img src={preview.afterDataUrl} alt="After LUT" className="w-full aspect-video object-contain bg-black" />
                </div>
              </div>
            </div>
          )}

          {preview && !preview.ok && preview.error && (
            <div className="text-xs text-red-300 bg-red-950/40 border border-red-700/40 rounded-lg px-3 py-2">{preview.error}</div>
          )}

          {progress && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-zinc-300">
                <span className="truncate">{progress.currentFile}</span>
                <span className="font-mono">{progress.done}/{progress.total} ({progress.percent}%)</span>
              </div>
              <div className="h-2 rounded-full bg-[#0f2c2f] overflow-hidden">
                <div
                  className={`h-full transition-all ${progress.status === 'error' ? 'bg-red-500' : progress.status === 'completed' ? 'bg-emerald-500' : 'bg-orange-500'}`}
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          {result && (
            <div className={`text-xs rounded-lg px-3 py-2 border ${result.ok ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-200' : 'bg-red-950/40 border-red-700/50 text-red-200'}`}>
              {result.ok
                ? `✓ Hoàn tất: ${result.rendered} xuất mới, ${result.skipped} bỏ qua (đã có). Lưu tại: ${result.outputDir}`
                : result.error || `Lỗi: ${result.failed} file thất bại.`}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
