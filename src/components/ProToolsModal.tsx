import { BarChart3, Clock, Film, Grid3X3, Loader2, Music, Pencil, Volume2, Wrench, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getLocalTodayCompact } from '../lib/time';
import type { AudioCheckResult, FileEntry, LensStatsResult } from '../types/framebackup';

interface ProToolsModalProps {
  open: boolean;
  dirPath: string;
  showName: string;
  files: FileEntry[];
  onClose: () => void;
  onRefreshDir: () => void;
  onNotify: (msg: string) => void;
}

type ToolTab = 'rename' | 'timesync' | 'contact' | 'reel' | 'stats';

export function ProToolsModal({ open, dirPath, showName, files, onClose, onRefreshDir, onNotify }: ProToolsModalProps) {
  const [tab, setTab] = useState<ToolTab>('rename');
  const [busy, setBusy] = useState(false);

  // #11 Batch Rename
  const [renamePattern, setRenamePattern] = useState<'seq' | 'keep-tail'>('seq');
  const [renamePrefix, setRenamePrefix] = useState(() => `${getLocalTodayCompact()}_${showName.replace(/\s+/g, '_')}`);

  // #10 Time Sync
  const [deltaH, setDeltaH] = useState(0);
  const [deltaM, setDeltaM] = useState(0);
  const [deltaS, setDeltaS] = useState(0);

  // #12 Contact Sheet
  const [sheetGrid, setSheetGrid] = useState<'4x5' | '5x6'>('4x5');
  const [sheetFormat, setSheetFormat] = useState<'pdf' | 'jpg'>('pdf');

  // #14 Quick Reel 9:16
  const [reelAudio, setReelAudio] = useState('');
  const [reelSec, setReelSec] = useState(1.6);

  // #8 Lens Stats & #15 Audio Clipping
  const [lensStats, setLensStats] = useState<LensStatsResult | null>(null);
  const [audioResults, setAudioResults] = useState<{ name: string; res: AudioCheckResult }[]>([]);

  const mediaFiles = useMemo(
    () => files.filter((f) => !f.isDirectory && f.extension.toLowerCase() !== '.xmp' && f.extension.toLowerCase() !== '.xml'),
    [files]
  );
  const photoFiles = useMemo(
    () => mediaFiles.filter((f) => f.mediaType === 'photo' || f.mediaType === 'raw'),
    [mediaFiles]
  );
  const audioFiles = useMemo(
    () => mediaFiles.filter((f) => ['.wav', '.mp3', '.m4a', '.aac'].includes(f.extension.toLowerCase())),
    [mediaFiles]
  );

  useEffect(() => {
    if (open) {
      setRenamePrefix(`${getLocalTodayCompact()}_${showName.replace(/[^\p{L}\p{N}_-]+/gu, '_')}`);
    }
  }, [open, showName]);

  const renamePreview = useMemo(() => {
    const cleanPref = renamePrefix.trim() || 'TAHY';
    return mediaFiles.map((f, i) => {
      const ext = f.extension;
      const stem = f.name.slice(0, f.name.length - ext.length);
      const tailMatch = stem.match(/(\d{3,6})$/);
      const suffix = renamePattern === 'keep-tail' && tailMatch ? tailMatch[1] : String(i + 1).padStart(4, '0');
      return { oldPath: f.fullPath, oldName: f.name, newName: `${cleanPref}_${suffix}${ext}` };
    });
  }, [mediaFiles, renamePrefix, renamePattern]);

  if (!open) return null;

  const handleBatchRename = async () => {
    if (!renamePreview.length || !window.frameBackup?.batchRenameWithXmp) return;
    setBusy(true);
    try {
      const res = await window.frameBackup.batchRenameWithXmp(
        renamePreview.map((x) => ({ oldPath: x.oldPath, newName: x.newName }))
      );
      if (res.ok) {
        onNotify(`✅ Đã đổi tên ${res.renamed} file (+ ${res.xmpRenamed} file .xmp khớp tên).`);
        onRefreshDir();
      } else {
        onNotify(`⚠️ ${res.error || 'Lỗi đổi tên hàng loạt'}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTimeSync = async () => {
    const totalSec = deltaH * 3600 + deltaM * 60 + deltaS;
    if (!totalSec || !photoFiles.length || !window.frameBackup?.shiftExifTime) {
      onNotify('Hãy nhập độ lệch khác 0 và đảm bảo thư mục có ảnh.');
      return;
    }
    setBusy(true);
    try {
      const res = await window.frameBackup.shiftExifTime(
        photoFiles.map((f) => f.fullPath),
        totalSec
      );
      if (res.ok) {
        onNotify(`🕒 Đã bù lệch giờ (${totalSec > 0 ? '+' : ''}${totalSec}s) cho ${res.updated} ảnh.`);
        onRefreshDir();
      } else {
        onNotify(`⚠️ ${res.error || 'Lỗi bù giờ'}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleContactSheet = async () => {
    if (!photoFiles.length || !window.frameBackup?.generateContactSheet) {
      onNotify('Thư mục hiện tại không có ảnh để xuất Contact Sheet.');
      return;
    }
    setBusy(true);
    try {
      const res = await window.frameBackup.generateContactSheet({
        filePaths: photoFiles.map((f) => f.fullPath),
        outputDir: dirPath,
        title: showName,
        grid: sheetGrid,
        format: sheetFormat,
      });
      if (res.ok && res.outputPaths[0]) {
        onNotify(`🗂 Đã xuất Contact Sheet (${sheetFormat.toUpperCase()}): ${res.outputPaths[0].split('/').pop()}`);
        void window.frameBackup.showInFolder(res.outputPaths[0]);
        onRefreshDir();
      } else {
        onNotify(`❌ ${res.error || 'Lỗi xuất Contact Sheet'}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleQuickReel = async () => {
    const picked = photoFiles.filter((f) => (f.xmpRating || 0) >= 3);
    const pool = picked.length >= 5 ? picked.slice(0, 15) : photoFiles.slice(0, 12);
    if (pool.length < 3 || !window.frameBackup?.createQuickReel) {
      onNotify('Cần ít nhất 3 ảnh trong thư mục để tạo Quick Reel 9:16.');
      return;
    }
    setBusy(true);
    try {
      const res = await window.frameBackup.createQuickReel({
        imagePaths: pool.map((f) => f.fullPath),
        audioPath: reelAudio || undefined,
        outputDir: dirPath,
        secondsPerPhoto: reelSec,
      });
      if (res.ok && res.outputPath) {
        onNotify(`📱 Đã tạo Quick Reel 9:16 (${pool.length} ảnh): ${res.outputPath.split('/').pop()}`);
        void window.frameBackup.showInFolder(res.outputPath);
        onRefreshDir();
      } else {
        onNotify(`❌ ${res.error || 'Lỗi tạo Quick Reel'}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAnalyzeLensAndAudio = async () => {
    setBusy(true);
    try {
      const st = await window.frameBackup?.analyzeLensStats?.(dirPath);
      if (st) setLensStats(st);
      const auds: { name: string; res: AudioCheckResult }[] = [];
      for (const a of audioFiles.slice(0, 20)) {
        const r = await window.frameBackup?.checkAudioClipping?.(a.fullPath);
        if (r) auds.push({ name: a.name, res: r });
      }
      setAudioResults(auds);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[125] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[90vh] rounded-2xl bg-[#121215] border border-white/[0.1] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#18181c] border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Wrench className="w-5 h-5 text-[#F05A1A]" />
            <div>
              <div className="text-base font-extrabold text-white">Bộ công cụ Pro — Ảnh, Video & Âm thanh</div>
              <div className="text-xs text-zinc-400 truncate max-w-md">{dirPath || 'Chưa mở thư mục ở Ổ 1'}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[#121215] hover:bg-white/10 text-zinc-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 flex items-center gap-2 flex-wrap border-b border-white/[0.06] pb-3 bg-[#0e0e11]">
          {(
            [
              ['rename', 'Đổi tên (.xmp)', Pencil],
              ['timesync', 'Bù lệch giờ', Clock],
              ['contact', 'Contact Sheet', Grid3X3],
              ['reel', 'Quick Reel 9:16', Film],
              ['stats', 'Lens & Audio WAV', BarChart3],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition ${
                tab === id
                  ? 'bg-[#F05A1A] border-orange-400 text-white'
                  : 'bg-[#18181c] border-white/[0.08] text-zinc-300 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs text-zinc-200">
          {tab === 'rename' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-zinc-400 font-semibold">Tiền tố tên mới</span>
                  <input
                    value={renamePrefix}
                    onChange={(e) => setRenamePrefix(e.target.value)}
                    className="w-full bg-[#18181c] border border-white/10 rounded-lg px-3 py-2 text-white outline-none focus:border-[#F05A1A]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400 font-semibold">Kiểu đánh số</span>
                  <select
                    value={renamePattern}
                    onChange={(e) => setRenamePattern(e.target.value as 'seq' | 'keep-tail')}
                    className="w-full h-[34px] bg-[#18181c] border border-white/10 rounded-lg px-2.5 text-white outline-none"
                  >
                    <option value="seq">Số thứ tự liên tiếp (_0001, _0002...)</option>
                    <option value="keep-tail">Giữ nguyên số đuôi máy ảnh gốc</option>
                  </select>
                </label>
              </div>
              <div className="rounded-xl bg-[#09090b] border border-white/[0.08] max-h-56 overflow-y-auto divide-y divide-white/[0.05]">
                {renamePreview.slice(0, 40).map((it) => (
                  <div key={it.oldPath} className="px-3 py-1.5 flex items-center justify-between gap-2 font-mono text-[11px]">
                    <span className="text-zinc-400 truncate">{it.oldName}</span>
                    <span className="text-orange-400 shrink-0">→</span>
                    <span className="text-emerald-300 truncate">{it.newName}</span>
                  </div>
                ))}
                {renamePreview.length > 40 && (
                  <div className="px-3 py-1.5 text-center text-zinc-500">... và {renamePreview.length - 40} file nữa</div>
                )}
              </div>
              <button
                type="button"
                disabled={busy || !renamePreview.length}
                onClick={() => void handleBatchRename()}
                className="px-5 py-2.5 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white font-bold inline-flex items-center gap-2"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Đổi tên {renamePreview.length} file (tự khớp .xmp)
              </button>
            </div>
          )}

          {tab === 'timesync' && (
            <div className="space-y-4">
              <p className="text-zinc-400">
                Cộng hoặc trừ bù lệch thời gian cho <strong>{photoFiles.length} ảnh</strong> trong thư mục hiện tại (hữu ích khi 2 máy ảnh đặt lệch giờ nhau). Không chỉnh sửa byte gốc file RAW.
              </p>
              <div className="grid grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="text-zinc-400 font-semibold">± Giờ</span>
                  <input type="number" value={deltaH} onChange={(e) => setDeltaH(Number(e.target.value) || 0)} className="w-full bg-[#18181c] border border-white/10 rounded-lg px-3 py-2 text-white font-bold" />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400 font-semibold">± Phút</span>
                  <input type="number" value={deltaM} onChange={(e) => setDeltaM(Number(e.target.value) || 0)} className="w-full bg-[#18181c] border border-white/10 rounded-lg px-3 py-2 text-white font-bold" />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400 font-semibold">± Giây</span>
                  <input type="number" value={deltaS} onChange={(e) => setDeltaS(Number(e.target.value) || 0)} className="w-full bg-[#18181c] border border-white/10 rounded-lg px-3 py-2 text-white font-bold" />
                </label>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTimeSync()}
                className="px-5 py-2.5 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white font-bold inline-flex items-center gap-2"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Áp dụng bù lệch giờ cho {photoFiles.length} ảnh
              </button>
            </div>
          )}

          {tab === 'contact' && (
            <div className="space-y-4">
              <p className="text-zinc-400">
                Xuất bảng ảnh tổng hợp có in rõ mã số file dưới từng tấm ({photoFiles.length} ảnh) để gửi khách khoanh mã qua Zalo.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-zinc-400 font-semibold">Bố cục lưới / trang</span>
                  <select value={sheetGrid} onChange={(e) => setSheetGrid(e.target.value as '4x5' | '5x6')} className="w-full h-9 bg-[#18181c] border border-white/10 rounded-lg px-2.5 text-white">
                    <option value="4x5">4 × 5 (20 ảnh / trang — ảnh to rõ)</option>
                    <option value="5x6">5 × 6 (30 ảnh / trang — gọn ít trang)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400 font-semibold">Định dạng xuất</span>
                  <select value={sheetFormat} onChange={(e) => setSheetFormat(e.target.value as 'pdf' | 'jpg')} className="w-full h-9 bg-[#18181c] border border-white/10 rounded-lg px-2.5 text-white">
                    <option value="pdf">PDF nhiều trang (A4 sắc nét)</option>
                    <option value="jpg">Ảnh JPG (gửi nhanh Zalo)</option>
                  </select>
                </label>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleContactSheet()}
                className="px-5 py-2.5 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white font-bold inline-flex items-center gap-2"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Xuất Contact Sheet ({sheetGrid}, {sheetFormat.toUpperCase()})
              </button>
            </div>
          )}

          {tab === 'reel' && (
            <div className="space-y-4">
              <p className="text-zinc-400">
                Tự lấy tối đa 15 ảnh đẹp nhất (ưu tiên ảnh đã chấm ≥ 3★) ghép thành video dọc <strong>9:16 (1080×1920)</strong> sẵn sàng đăng Reels / TikTok.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <span className="text-zinc-400 font-semibold block">Nhạc nền (.mp3 / .wav)</span>
                  <div className="flex gap-2">
                    <input readOnly value={reelAudio ? reelAudio.split('/').pop() || '' : 'Không nhạc nền'} className="flex-1 bg-[#18181c] border border-white/10 rounded-lg px-3 py-2 text-zinc-300" />
                    <button
                      type="button"
                      onClick={async () => {
                        const p = await window.frameBackup?.pickAudioFile?.();
                        if (p) setReelAudio(p);
                      }}
                      className="px-3 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/10 text-orange-300 font-bold inline-flex items-center gap-1"
                    >
                      <Music className="w-3.5 h-3.5" /> Chọn nhạc
                    </button>
                  </div>
                </div>
                <label className="space-y-1">
                  <span className="text-zinc-400 font-semibold">Thời lượng mỗi ảnh (giây)</span>
                  <input type="number" step="0.2" min="0.6" max="4" value={reelSec} onChange={(e) => setReelSec(Number(e.target.value) || 1.6)} className="w-full bg-[#18181c] border border-white/10 rounded-lg px-3 py-2 text-white font-bold" />
                </label>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleQuickReel()}
                className="px-5 py-2.5 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white font-bold inline-flex items-center gap-2"
              >
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Tạo Quick Reel 9:16 (MP4)
              </button>
            </div>
          )}

          {tab === 'stats' && (
            <div className="space-y-4">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleAnalyzeLensAndAudio()}
                className="px-4 py-2 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white font-bold inline-flex items-center gap-2"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <BarChart3 className="w-4 h-4" />}
                Quét thống kê Lens ({photoFiles.length} ảnh) & Audio ({audioFiles.length} file)
              </button>

              {lensStats && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl bg-[#18181c] border border-white/[0.08] space-y-1.5">
                    <div className="font-bold text-orange-300">Tỷ lệ dùng Ống kính (Lens)</div>
                    {lensStats.byLens.map((x) => (
                      <div key={x.name} className="flex justify-between text-[11.5px]">
                        <span className="truncate">{x.name}</span>
                        <span className="font-bold text-white shrink-0">
                          {x.count} ({Math.round((x.count / Math.max(1, lensStats.totalScanned)) * 100)}%)
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="p-3 rounded-xl bg-[#18181c] border border-white/[0.08] space-y-1.5">
                    <div className="font-bold text-orange-300">Tiêu cự & Thân máy</div>
                    {lensStats.byFocal.slice(0, 8).map((x) => (
                      <div key={x.name} className="flex justify-between text-[11.5px]">
                        <span>{x.name}</span>
                        <span className="font-bold text-white">{x.count} ảnh</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {audioResults.length > 0 && (
                <div className="p-3 rounded-xl bg-[#18181c] border border-white/[0.08] space-y-2">
                  <div className="font-bold text-orange-300 flex items-center gap-1.5">
                    <Volume2 className="w-4 h-4" /> Kiểm tra file thu âm rời (Audio Clipping Check)
                  </div>
                  {audioResults.map((a) => (
                    <div key={a.name} className="flex items-center justify-between gap-2 text-[11.5px] border-b border-white/[0.05] pb-1 last:border-0">
                      <span className="truncate font-semibold">{a.name}</span>
                      <span className={a.res.isClipping || a.res.isSilent ? 'text-red-300 font-bold' : 'text-emerald-300 font-semibold'}>
                        {a.res.summary || a.res.error}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
