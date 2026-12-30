import { ChevronLeft, ChevronRight, ExternalLink, Loader2, Scissors, Sparkles, Volume2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatBytes,
  formatShortDate,
  type AudioCheckResult,
  type CreativeAppId,
  type FileEntry,
  type PhotoExifInfo,
} from '../types/framebackup';

function toFileSrc(fullPath: string): string {
  const normalized = fullPath.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(normalized)) {
    return `file:///${encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
  }
  return `file://${encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
}

/** URL Zero-Copy tahy-cull:// (Tier 2 = 1600px upright Embedded Preview JPEG, KHÔNG lấy nhầm thumb 160x120 / 300px). */
function buildQuickLookUrl(fullPath: string, quality: 'thumb' | 'fit'): string {
  const params = new URLSearchParams({ p: fullPath, q: quality });
  return `tahy-cull://preview?${params.toString()}`;
}

type PreviewLook = 'orig' | 'clean' | 'film' | 'bw';
const LOOK_FILTERS: Record<PreviewLook, { label: string; css: string }> = {
  orig: { label: 'Gốc', css: 'none' },
  clean: { label: 'Trong trẻo', css: 'contrast(1.08) saturate(1.12) brightness(1.04)' },
  film: { label: 'Film', css: 'contrast(1.06) saturate(0.88) sepia(0.16) brightness(0.98)' },
  bw: { label: 'Đen trắng', css: 'grayscale(1) contrast(1.18) brightness(1.02)' },
};

interface QuickLookModalProps {
  entry: FileEntry | null;
  entries?: FileEntry[];
  onSelectEntry?: (entry: FileEntry) => void;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

/**
 * Popup xem nhanh (Space / Esc) v2.2.2:
 * - Khung gần full màn hình 94vw × 92vh, nền đen thuần rgba(0,0,0,0.88) (0 backdrop-blur -> bật/tắt tức thì).
 * - Ảnh bung tối đa object-fit: contain (không bao giờ teo nhỏ), dùng bản nét lớn 1600px (tahy-cull:// q=fit).
 * - Double-buffer 2 lớp <img> cố định (0ms nháy đen khi lướt ← / →) + Preload +1..+4 / -1..-2 ảnh kế cận.
 */
export function QuickLookModal({ entry, entries, onSelectEntry, onClose, onNotify }: QuickLookModalProps) {
  const [look, setLook] = useState<PreviewLook>('orig');
  const [exif, setExif] = useState<PhotoExifInfo | null>(null);
  const [audioCheck, setAudioCheck] = useState<AudioCheckResult | null>(null);
  const [audioBusy, setAudioBusy] = useState(false);

  // Double-buffer 2 lớp <img> cố định (0ms zero black flash)
  const layerARef = useRef<HTMLImageElement>(null);
  const layerBRef = useRef<HTMLImageElement>(null);
  const frontSlotRef = useRef<0 | 1>(0);
  const [frontSlot, setFrontSlot] = useState<0 | 1>(0);
  const [hasImagePainted, setHasImagePainted] = useState(false);
  const renderedTierRef = useRef<{ path: string; tier: 0 | 1 | 2 }>({ path: '', tier: 0 });
  const swapSeqRef = useRef(0);
  const preloadCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());

  // Quick Trim & Delog (#13)
  const videoRef = useRef<HTMLVideoElement>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(15);
  const [trimLut, setTrimLut] = useState('');
  const [trimBusy, setTrimBusy] = useState(false);

  const navList = useMemo(
    () => (entries || []).filter((f) => !f.isDirectory),
    [entries]
  );
  const currentIdx = useMemo(
    () => (entry ? navList.findIndex((f) => f.fullPath === entry.fullPath) : -1),
    [entry, navList]
  );

  useEffect(() => {
    if (!entry) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'ArrowRight' && onSelectEntry && currentIdx >= 0 && currentIdx < navList.length - 1) {
        e.preventDefault();
        e.stopPropagation();
        onSelectEntry(navList[currentIdx + 1]);
        return;
      }
      if (e.key === 'ArrowLeft' && onSelectEntry && currentIdx > 0) {
        e.preventDefault();
        e.stopPropagation();
        onSelectEntry(navList[currentIdx - 1]);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [entry, onClose, onSelectEntry, currentIdx, navList]);

  // Nạp ảnh Tier 2 (1600px) với Double-Buffer 0ms nháy đen + EXIF / Video / Audio
  useEffect(() => {
    setExif(null);
    setAudioCheck(null);
    setTrimStart(0);
    setTrimEnd(15);
    if (!entry) {
      setLook('orig');
      setHasImagePainted(false);
      renderedTierRef.current = { path: '', tier: 0 };
      return;
    }

    let alive = true;
    const api = window.frameBackup;
    const ext = (entry.extension || '').toLowerCase();
    const isAudio = ext === '.wav' || ext === '.mp3' || ext === '.m4a' || ext === '.aac' || ext === '.flac';
    const isImg = entry.mediaType === 'photo' || entry.mediaType === 'raw';

    if (entry.mediaType === 'video') {
      void api?.getLutConfig?.().then((c) => {
        if (alive && c?.lutPath) setTrimLut(c.lutPath);
      });
    } else if (isAudio) {
      setAudioBusy(true);
      void api?.checkAudioClipping?.(entry.fullPath)
        .then((res) => {
          if (alive && res) setAudioCheck(res);
        })
        .finally(() => {
          if (alive) setAudioBusy(false);
        });
    } else if (isImg) {
      const targetPath = entry.fullPath;
      const mySeq = ++swapSeqRef.current;
      const fitUrl = buildQuickLookUrl(targetPath, 'fit');
      const thumbUrl = buildQuickLookUrl(targetPath, 'thumb');

      const commitUrlToBackAndSwap = (url: string, tier: 1 | 2, allowRetry: boolean) => {
        if (!alive || mySeq !== swapSeqRef.current) return;
        const cur = renderedTierRef.current;
        if (cur.path === targetPath && tier <= cur.tier) return;

        const backSlot: 0 | 1 = frontSlotRef.current === 0 ? 1 : 0;
        const backEl = backSlot === 0 ? layerARef.current : layerBRef.current;
        if (!backEl) return;

        const finishSwap = () => {
          if (!alive || mySeq !== swapSeqRef.current) return;
          const latest = renderedTierRef.current;
          if (latest.path === targetPath && tier <= latest.tier) return;
          renderedTierRef.current = { path: targetPath, tier };
          frontSlotRef.current = backSlot;
          setFrontSlot(backSlot);
          setHasImagePainted(true);
        };

        if (backEl.src === url && backEl.complete && backEl.naturalWidth > 0) {
          finishSwap();
          return;
        }

        backEl.onload = () => {
          if (!alive || mySeq !== swapSeqRef.current) return;
          if (typeof backEl.decode === 'function') {
            backEl.decode().then(finishSwap, finishSwap);
          } else {
            finishSwap();
          }
        };
        backEl.onerror = () => {
          if (!alive || mySeq !== swapSeqRef.current) return;
          if (tier === 2 && allowRetry) {
            // Fallback 1 lần sang retry=1 hoặc file:// nếu là JPG/PNG
            const nextUrl = entry.mediaType === 'photo' ? toFileSrc(targetPath) : `${fitUrl}&retry=1`;
            commitUrlToBackAndSwap(nextUrl, 2, false);
          }
        };
        backEl.src = url;
        if (backEl.complete && backEl.naturalWidth > 0) {
          if (typeof backEl.decode === 'function') {
            backEl.decode().then(finishSwap, finishSwap);
          } else {
            finishSwap();
          }
        }
      };

      // Nếu đã pre-decode sẵn 1600px trong RAM -> swap thẳng bản 1600px (0ms, không qua thumb!)
      const cached = preloadCacheRef.current.get(targetPath);
      if (cached && cached.complete && cached.naturalWidth > 0) {
        commitUrlToBackAndSwap(fitUrl, 2, true);
      } else {
        // Hiện nhanh thumb tạm nếu chưa có ảnh nào, đồng thời LUÔN nạp bản 1600px nét lớn
        const probe = new Image();
        probe.decoding = 'async';
        probe.src = fitUrl;
        if (probe.complete && probe.naturalWidth > 0) {
          commitUrlToBackAndSwap(fitUrl, 2, true);
        } else {
          if (renderedTierRef.current.path !== targetPath) {
            commitUrlToBackAndSwap(thumbUrl, 1, false);
          }
          probe.onload = () => {
            if (!alive || mySeq !== swapSeqRef.current) return;
            probe.decode().then(
              () => {
                if (alive && mySeq === swapSeqRef.current) {
                  preloadCacheRef.current.set(targetPath, probe);
                  commitUrlToBackAndSwap(fitUrl, 2, true);
                }
              },
              () => {
                if (alive && mySeq === swapSeqRef.current) commitUrlToBackAndSwap(fitUrl, 2, true);
              }
            );
          };
          probe.onerror = () => {
            if (alive && mySeq === swapSeqRef.current) {
              const fallback = entry.mediaType === 'photo' ? toFileSrc(targetPath) : `${fitUrl}&retry=1`;
              commitUrlToBackAndSwap(fallback, 2, false);
            }
          };
        }
      }

      void api?.readPhotoExif?.(targetPath).then((ex) => {
        if (alive && ex?.ok) setExif(ex);
      });
    }

    return () => {
      alive = false;
    };
  }, [entry]);

  // Preload + decode sẵn +1..+4 ảnh phía trước và -1..-2 ảnh phía sau (1600px) để lướt ← / → tức thì 0ms!
  useEffect(() => {
    if (!entry || currentIdx < 0 || navList.length <= 1) return;
    let cancelled = false;
    const neighbors: FileEntry[] = [];
    for (let step = 1; step <= 4; step++) {
      const nxt = navList[currentIdx + step];
      if (nxt && (nxt.mediaType === 'photo' || nxt.mediaType === 'raw')) neighbors.push(nxt);
      if (step <= 2) {
        const prv = navList[currentIdx - step];
        if (prv && (prv.mediaType === 'photo' || prv.mediaType === 'raw')) neighbors.push(prv);
      }
    }

    const cache = preloadCacheRef.current;
    const queue = neighbors.filter((f) => !cache.has(f.fullPath));
    let cursor = 0;
    const worker = async () => {
      while (!cancelled) {
        const idx = cursor++;
        if (idx >= queue.length) break;
        const item = queue[idx];
        const im = new Image();
        im.decoding = 'async';
        im.src = buildQuickLookUrl(item.fullPath, 'fit');
        await im.decode().catch(() => {});
        if (cancelled) break;
        if (im.naturalWidth > 0) {
          cache.set(item.fullPath, im);
          if (cache.size > 14) {
            const oldest = cache.keys().next().value;
            if (oldest) cache.delete(oldest);
          }
        }
      }
    };
    void Promise.all(Array.from({ length: Math.min(2, queue.length) }, () => worker()));
    return () => {
      cancelled = true;
    };
  }, [entry, currentIdx, navList]);

  if (!entry) return null;

  const ext = (entry.extension || '').toLowerCase();
  const isVideo = entry.mediaType === 'video';
  const isImage = entry.mediaType === 'photo' || entry.mediaType === 'raw';
  const isAudio = ext === '.wav' || ext === '.mp3' || ext === '.m4a' || ext === '.aac' || ext === '.flac';
  const canPrev = Boolean(onSelectEntry && currentIdx > 0);
  const canNext = Boolean(onSelectEntry && currentIdx >= 0 && currentIdx < navList.length - 1);

  const handleOpenIn = async (appId: CreativeAppId) => {
    const res = await window.frameBackup?.openInCreativeApp?.(entry.fullPath, appId);
    if (res && !res.ok) onNotify?.(`⚠️ ${res.error}`);
  };

  const handleTrimExport = async () => {
    if (!window.frameBackup?.trimVideoWithLut) return;
    if (trimEnd <= trimStart) {
      onNotify?.('Điểm Out phải lớn hơn điểm In.');
      return;
    }
    setTrimBusy(true);
    try {
      const res = await window.frameBackup.trimVideoWithLut({
        videoPath: entry.fullPath,
        startSec: trimStart,
        endSec: trimEnd,
        lutPath: trimLut || undefined,
      });
      if (res.ok && res.outputPath) {
        onNotify?.(`✂️ Đã xuất clip demo: ${res.outputPath.split('/').pop()}`);
        void window.frameBackup.showInFolder(res.outputPath);
      } else {
        onNotify?.(`❌ Lỗi cắt clip: ${res.error || 'Không rõ'}`);
      }
    } finally {
      setTrimBusy(false);
    }
  };

  const imgBaseStyle: React.CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    objectFit: 'contain',
    objectPosition: 'center center',
    backgroundColor: '#09090b',
    filter: LOOK_FILTERS[look].css,
    transition: 'none',
    display: 'block',
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center"
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.88)' }}
      onClick={onClose}
    >
      <div
        style={{ width: '94vw', height: '92vh', maxWidth: 'none', maxHeight: 'none' }}
        className="rounded-2xl bg-[#121215] border border-white/[0.1] shadow-2xl shadow-black/90 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header 1 dòng siêu gọn dành ~90% diện tích cho ảnh */}
        <div className="px-4 py-2 bg-[#09090b] border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 flex items-center gap-2.5 overflow-hidden">
            <div className="text-[13px] font-bold text-white truncate shrink-0 max-w-[260px]">{entry.name}</div>
            {currentIdx >= 0 && navList.length > 1 && (
              <span className="text-[11px] font-mono text-zinc-400 shrink-0">
                {currentIdx + 1}/{navList.length}
              </span>
            )}
            <div className="text-[11px] text-zinc-400 truncate">
              <span>{formatBytes(entry.sizeBytes)}</span>
              {entry.shotTimeMs > 0 && <span> · {formatShortDate(entry.shotTimeMs)}</span>}
              {exif?.ok && (
                <span className="text-orange-300 font-semibold">
                  {' · '}
                  {[exif.iso ? `ISO ${exif.iso}` : '', exif.aperture, exif.shutter, exif.focalLength, exif.camera, exif.lens]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isImage && (
              <div className="inline-flex items-center rounded-lg bg-[#18181c] border border-white/[0.08] p-0.5 mr-1">
                <Sparkles className="w-3 h-3 text-orange-400 mx-1.5" />
                {(['orig', 'clean', 'film', 'bw'] as PreviewLook[]).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setLook(k)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition ${
                      look === k ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {LOOK_FILTERS[k].label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleOpenIn(isVideo ? 'premiere' : 'lightroom')}
              className="h-7 px-2 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-200 text-[11px] font-semibold"
              title={isVideo ? 'Mở thẳng vào Premiere Pro' : 'Mở thẳng vào Lightroom Classic'}
            >
              {isVideo ? 'Pr' : 'LrC'}
            </button>
            <button
              type="button"
              onClick={() => void handleOpenIn(isVideo ? 'davinci' : 'photoshop')}
              className="h-7 px-2 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-200 text-[11px] font-semibold"
              title={isVideo ? 'Mở thẳng vào DaVinci Resolve' : 'Mở thẳng vào Photoshop'}
            >
              {isVideo ? 'DaVinci' : 'Ps'}
            </button>

            <button
              type="button"
              onClick={() => void window.frameBackup?.openPath(entry.fullPath)}
              className="h-7 px-2.5 inline-flex items-center gap-1 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-200 text-[11px] font-semibold"
            >
              <ExternalLink className="w-3.5 h-3.5 text-orange-400" /> Mở ngoài
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-7 w-7 inline-flex items-center justify-center rounded-lg bg-[#18181c] hover:bg-red-600/30 border border-white/[0.08] text-zinc-200"
              title="Đóng (Space / Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Viewer — chiếm toàn bộ phần còn lại (~90% màn hình), ảnh bung tối đa object-fit: contain */}
        <div
          className="relative flex-1 min-w-0 min-h-0 w-full h-full bg-[#09090b] flex items-center justify-center overflow-hidden"
          style={{ contain: 'strict', isolation: 'isolate' }}
        >
          {isVideo ? (
            <video
              ref={videoRef}
              key={entry.fullPath}
              src={toFileSrc(entry.fullPath)}
              controls
              autoPlay
              onLoadedMetadata={(e) => {
                const dur = Math.floor(e.currentTarget.duration || 30);
                setTrimEnd(Math.min(dur, 20));
              }}
              className="w-full h-full object-contain outline-none"
            />
          ) : isAudio ? (
            <div className="w-full max-w-lg rounded-2xl bg-[#121215] border border-white/[0.1] p-6 space-y-4 text-center">
              <Volume2 className="w-10 h-10 text-[#F05A1A] mx-auto" />
              <div className="text-sm font-bold text-white">{entry.name}</div>
              <audio src={toFileSrc(entry.fullPath)} controls className="w-full" />
              {audioBusy ? (
                <div className="text-xs text-zinc-400 inline-flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-orange-400" /> Đang quét mức âm thanh (volumedetect)...
                </div>
              ) : audioCheck?.ok ? (
                <div
                  className={`p-3 rounded-xl border text-xs font-semibold space-y-1 ${
                    audioCheck.isClipping || audioCheck.isSilent
                      ? 'bg-red-500/15 border-red-500/45 text-red-200'
                      : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                  }`}
                >
                  <div>{audioCheck.summary}</div>
                  <div className="text-[11px] text-zinc-300">
                    {audioCheck.durationSec ? `Thời lượng: ${Math.round(audioCheck.durationSec)}s` : ''}
                    {audioCheck.sampleRate ? ` · ${audioCheck.sampleRate} Hz` : ''}
                    {audioCheck.meanVolumeDb !== undefined ? ` · Trung bình: ${audioCheck.meanVolumeDb.toFixed(1)} dB` : ''}
                  </div>
                </div>
              ) : null}
            </div>
          ) : isImage ? (
            <>
              <img
                ref={layerARef}
                alt={entry.name}
                draggable={false}
                decoding="async"
                style={{ ...imgBaseStyle, zIndex: frontSlot === 0 ? 2 : 1 }}
              />
              <img
                ref={layerBRef}
                alt={entry.name}
                draggable={false}
                decoding="async"
                style={{ ...imgBaseStyle, zIndex: frontSlot === 1 ? 2 : 1 }}
              />
              {!hasImagePainted && (
                <div className="relative z-10 flex flex-col items-center gap-2 text-zinc-300 text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-orange-400" />
                  Đang đọc ảnh preview nét lớn...
                </div>
              )}
            </>
          ) : (
            <div className="text-center text-zinc-400 text-xs space-y-1">
              <div className="font-semibold text-zinc-200">Không hỗ trợ xem nhanh định dạng {entry.extension || 'này'}</div>
              <div>Bấm &ldquo;Mở ngoài&rdquo; để xem bằng ứng dụng hệ thống.</div>
            </div>
          )}

          {/* Nút lướt ← / → mượt 0ms ngay trên khung Quick-Look */}
          {canPrev && (
            <button
              type="button"
              onClick={() => onSelectEntry?.(navList[currentIdx - 1])}
              title="Ảnh trước (←)"
              className="absolute left-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/70 hover:bg-[#F05A1A] border border-white/15 text-white flex items-center justify-center transition"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          {canNext && (
            <button
              type="button"
              onClick={() => onSelectEntry?.(navList[currentIdx + 1])}
              title="Ảnh kế tiếp (→)"
              className="absolute right-3 top-1/2 -translate-y-1/2 z-10 w-10 h-10 rounded-full bg-black/70 hover:bg-[#F05A1A] border border-white/15 text-white flex items-center justify-center transition"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* #13: Quick Trim & Delog Bar for Video */}
        {isVideo && (
          <div className="px-4 py-2.5 bg-[#09090b] border-t border-white/[0.08] flex items-center justify-between gap-2 flex-wrap text-xs shrink-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-orange-300 inline-flex items-center gap-1">
                <Scissors className="w-3.5 h-3.5" /> Cắt nhanh Demo:
              </span>
              <button
                type="button"
                onClick={() => setTrimStart(Math.floor(videoRef.current?.currentTime || 0))}
                className="px-2 py-1 rounded bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-200 font-semibold"
              >
                Đặt In ({trimStart}s)
              </button>
              <button
                type="button"
                onClick={() => setTrimEnd(Math.ceil(videoRef.current?.currentTime || trimStart + 15))}
                className="px-2 py-1 rounded bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-200 font-semibold"
              >
                Đặt Out ({trimEnd}s)
              </button>
              <button
                type="button"
                onClick={async () => {
                  const picked = await window.frameBackup?.pickLutFile?.();
                  if (picked) setTrimLut(picked);
                }}
                className="px-2 py-1 rounded bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-300 max-w-[180px] truncate"
                title={trimLut || 'Chọn file LUT .cube (không bắt buộc)'}
              >
                LUT: {trimLut ? trimLut.split('/').pop() : 'Không áp'}
              </button>
            </div>
            <button
              type="button"
              disabled={trimBusy}
              onClick={() => void handleTrimExport()}
              className="px-3.5 py-1.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white font-bold inline-flex items-center gap-1.5"
            >
              {trimBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Scissors className="w-3.5 h-3.5" />}
              Xuất clip {Math.max(1, trimEnd - trimStart)}s (MP4)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
