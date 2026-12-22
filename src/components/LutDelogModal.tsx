import { useEffect, useState } from 'react';
import { FolderOpen, Film, Loader2, Palette, Play, Square, X } from 'lucide-react';
import type { LutConfig, LutProxyProgressEvent, LutProxyResult } from '../types/framebackup';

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
  const [resolution, setResolution] = useState<'720p' | '1080p'>('1080p');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<LutProxyProgressEvent | null>(null);
  const [result, setResult] = useState<LutProxyResult | null>(null);

  useEffect(() => {
    if (!open || !window.frameBackup) return;
    if (initialDir && !sourceDir) setSourceDir(initialDir);
    void window.frameBackup.getLutConfig?.().then((cfg) => {
      if (cfg) setConfig(cfg);
    });
    return window.frameBackup.onLutProxyProgress?.((ev) => setProgress(ev));
  }, [open, initialDir, sourceDir]);

  if (!open) return null;

  const updateConfig = async (patch: Partial<LutConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    if (window.frameBackup?.saveLutConfig) {
      const saved = await window.frameBackup.saveLutConfig(patch);
      setConfig(saved);
    }
  };

  const handlePickLut = async () => {
    const picked = await window.frameBackup?.pickLutFile?.();
    if (!picked) return;
    const saved = await window.frameBackup?.saveLutConfig?.({ lutPath: picked, enabled: true });
    if (saved) setConfig(saved);
    onNotify(`✅ Đã nạp file LUT: ${picked.split(/[\\/]/).pop()}`);
  };

  const handlePickSourceDir = async () => {
    const picked = await window.frameBackup?.pickDirectory('Chọn thư mục video S-Log3 trên Ổ 1');
    if (picked) setSourceDir(picked);
  };

  const handleRenderProxy = async () => {
    const api = window.frameBackup;
    if (!api?.renderDelogProxies) return;
    if (!sourceDir.trim()) {
      onNotify('Hãy chọn thư mục chứa clip quay trên Ổ 1.');
      return;
    }
    setRunning(true);
    setResult(null);
    setProgress(null);
    try {
      const res = await api.renderDelogProxies({
        sourceDir: sourceDir.trim(),
        lutPath: config.lutPath || undefined,
        resolution,
        onlySLog3: config.autoDetectSonyLog,
      });
      setResult(res);
      if (res.ok) {
        onNotify(`✅ Đã tạo ${res.rendered} proxy delog tại "${res.outputDir}"!`);
      } else if (res.error) {
        onNotify(`⚠️ ${res.error}`);
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
    >
      <div className="bg-[#1e1e24] border border-[#3e3e4b] rounded-xl w-[620px] max-w-full overflow-hidden shadow-2xl">
        <div className="px-5 py-3.5 border-b border-[#2b2b34] flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-base text-zinc-100">
            <Palette className="w-4 h-4 text-sky-400" />
            Sony S-Log3 / S-Gamut3.Cine — Delog LUT (.cube)
          </div>
          <button
            disabled={running}
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#272730] hover:bg-[#32323e] disabled:opacity-40 text-zinc-300 text-xs"
          >
            <X className="w-3.5 h-3.5" /> Đóng
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="p-3 rounded-lg bg-sky-950/30 border border-sky-700/40 text-sky-100 leading-relaxed">
            <strong>An toàn tuyệt đối:</strong> File quay gốc S-Log3 luôn được giữ nguyên 100%. LUT chỉ áp lên{' '}
            <strong>ảnh thumbnail báo cáo</strong> và <strong>bản Proxy MP4 nhẹ</strong> trong thư mục <code>00_PROXY</code>.
          </div>

          <div className="space-y-2">
            <label className="font-semibold text-zinc-300 block">
              File LUT <code>.cube</code> (vd: Sony <code>SLog3SGamut3.CineToLC-709.cube</code>)
            </label>
            <div className="flex gap-2">
              <input
                readOnly
                value={config.lutPath || ''}
                placeholder="Chưa chọn file LUT .cube..."
                className="flex-1 min-w-0 bg-[#101013] border border-[#2b2b34] rounded-lg px-2.5 py-2 text-zinc-200 outline-none"
              />
              <button
                onClick={() => void handlePickLut()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" /> Chọn .cube
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => void updateConfig({ enabled: e.target.checked })}
                className="accent-sky-500"
              />
              <span>Tự áp LUT khi tạo <strong>thumbnail video & báo cáo Drive</strong></span>
            </label>
            <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoDetectSonyLog}
                onChange={(e) => void updateConfig({ autoDetectSonyLog: e.target.checked })}
                className="accent-sky-500"
              />
              <span>Chỉ tự áp cho clip <strong>Sony S-Log3 / S-Gamut3.Cine</strong> (đọc file XML sidecar)</span>
            </label>
          </div>

          <div className="p-3.5 rounded-lg bg-[#141418] border border-[#2b2b34] space-y-3">
            <div className="font-bold text-zinc-100 flex items-center gap-1.5">
              <Film className="w-4 h-4 text-emerald-400" />
              Xuất hàng loạt Proxy MP4 nhẹ đã Delog (00_PROXY)
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={sourceDir}
                onChange={(e) => setSourceDir(e.target.value)}
                placeholder="Chọn thư mục video trên Ổ 1..."
                className="flex-1 min-w-0 bg-[#101013] border border-[#2b2b34] rounded px-2.5 py-1.5 text-zinc-100 outline-none"
              />
              <button
                onClick={() => void handlePickSourceDir()}
                className="px-2.5 py-1.5 rounded bg-[#272730] hover:bg-[#343440] text-zinc-200 shrink-0"
              >
                <FolderOpen className="w-4 h-4" />
              </button>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value as '720p' | '1080p')}
                className="bg-[#101013] border border-[#2b2b34] rounded px-2 py-1.5 text-zinc-200 outline-none"
              >
                <option value="1080p">1080p</option>
                <option value="720p">720p</option>
              </select>
            </div>
            <div className="flex gap-2">
              <button
                disabled={running || !sourceDir.trim()}
                onClick={() => void handleRenderProxy()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold"
              >
                {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                {running ? 'Đang xuất Proxy...' : 'Tạo Proxy MP4 delog'}
              </button>
              {running && (
                <button
                  onClick={() => void window.frameBackup?.cancelDelogProxies?.()}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-red-600/30 hover:bg-red-600/50 border border-red-500/40 text-red-200 font-semibold"
                >
                  <Square className="w-3.5 h-3.5" /> Dừng
                </button>
              )}
            </div>
          </div>

          {progress && (
            <div className="space-y-1.5 text-[11px] text-zinc-300">
              <div className="flex justify-between gap-2">
                <span className="truncate">{progress.currentFile}</span>
                <span className="shrink-0">{progress.done}/{progress.total} ({progress.percent}%)</span>
              </div>
              <div className="w-full h-1.5 rounded bg-[#272730] overflow-hidden">
                <div className="h-full bg-sky-500 transition-all" style={{ width: `${progress.percent}%` }} />
              </div>
            </div>
          )}

          {result && (
            <div
              className={`p-3 rounded-lg border text-[11.5px] ${
                result.ok
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100'
                  : 'bg-red-500/10 border-red-500/35 text-red-200'
              }`}
            >
              {result.ok
                ? `✅ Xong: tạo mới ${result.rendered} proxy, bỏ qua ${result.skipped} file đã có.`
                : `⚠️ ${result.error || `Có ${result.failed} file lỗi.`}`}
              {result.outputDir && (
                <button
                  onClick={() => void window.frameBackup?.openPath(result.outputDir)}
                  className="block mt-1 underline text-sky-200 hover:text-white"
                >
                  Mở thư mục {result.outputDir}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
