import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Flag,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Star,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatBytes, type CullFlag, type CullItem, type CullLabelColor } from '../types/framebackup';

interface PhotoCullModalProps {
  open: boolean;
  initialDir?: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

type FilterMode = 'all' | 'pick' | 'unflagged' | 'reject' | 'star1' | 'star3' | 'star5' | 'unrated';

const LABEL_COLORS: { key: string; label: CullLabelColor; bg: string; vi: string }[] = [
  { key: '6', label: 'Red', bg: 'bg-red-500', vi: 'Đỏ' },
  { key: '7', label: 'Yellow', bg: 'bg-amber-400', vi: 'Vàng' },
  { key: '8', label: 'Green', bg: 'bg-emerald-500', vi: 'Xanh lá' },
  { key: '9', label: 'Blue', bg: 'bg-sky-500', vi: 'Xanh dương' },
];

const MAX_RAM_PREVIEWS = 40; // Giữ tối đa ~40 preview trong RAM để app luôn nhẹ

export function PhotoCullModal({ open, initialDir = '', onClose, onNotify }: PhotoCullModalProps) {
  const [dirPath, setDirPath] = useState(initialDir);
  const [items, setItems] = useState<CullItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<FilterMode>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [autoWriteXmp, setAutoWriteXmp] = useState(true);
  const [loupeSrc, setLoupeSrc] = useState<string | null>(null);
  const [loupeLoading, setLoupeLoading] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [panOrigin, setPanOrigin] = useState({ x: 50, y: 50 });
  const [busyAction, setBusyAction] = useState(false);

  const [thumbMap, setThumbMap] = useState<Record<string, string>>({});
  const loupeCacheRef = useRef<Map<string, string>>(new Map());
  const thumbCacheRef = useRef<Set<string>>(new Set());

  const loadFolder = useCallback(async (targetDir: string) => {
    const api = window.frameBackup;
    if (!api?.scanCullFolder || !targetDir) return;
    setLoading(true);
    setDirPath(targetDir);
    loupeCacheRef.current.clear();
    thumbCacheRef.current.clear();
    setThumbMap({});
    setSelectedIndex(0);
    setLoupeSrc(null);
    setZoomed(false);
    try {
      const res = await api.scanCullFolder(targetDir);
      if (res.ok) {
        setItems(res.items);
        if (res.items.length === 0) onNotify('Không tìm thấy ảnh RAW/JPG nào trong thư mục này.');
      } else {
        onNotify(`⚠️ ${res.error || 'Không quét được thư mục ảnh.'}`);
      }
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (open && initialDir && initialDir !== dirPath) {
      void loadFolder(initialDir);
    } else if (open && initialDir && items.length === 0 && !loading) {
      void loadFolder(initialDir);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialDir]);

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      switch (filter) {
        case 'pick': return it.flag === 'pick';
        case 'reject': return it.flag === 'reject';
        case 'unflagged': return it.flag === 'none';
        case 'star1': return it.rating >= 1;
        case 'star3': return it.rating >= 3;
        case 'star5': return it.rating === 5;
        case 'unrated': return it.rating === 0;
        default: return true;
      }
    });
  }, [items, filter]);

  const safeIndex = Math.min(Math.max(0, selectedIndex), Math.max(0, filteredItems.length - 1));
  const current = filteredItems[safeIndex] ?? null;

  // Fetch loupe preview + prefetch kế cận
  const fetchLoupe = useCallback(async (item: CullItem): Promise<string | null> => {
    const cached = loupeCacheRef.current.get(item.path);
    if (cached) return cached;
    const api = window.frameBackup;
    if (!api?.getCullPreview) return null;
    const src = await api.getCullPreview({
      filePath: item.path,
      sidecarJpgPath: item.sidecarJpgPath,
      quality: 'loupe',
    });
    if (src) {
      if (loupeCacheRef.current.size >= MAX_RAM_PREVIEWS) {
        const firstKey = loupeCacheRef.current.keys().next().value;
        if (firstKey) loupeCacheRef.current.delete(firstKey);
      }
      loupeCacheRef.current.set(item.path, src);
    }
    return src;
  }, []);

  useEffect(() => {
    if (!open || !current) {
      setLoupeSrc(null);
      return;
    }
    let cancelled = false;
    const cached = loupeCacheRef.current.get(current.path);
    if (cached) {
      setLoupeSrc(cached);
      setLoupeLoading(false);
    } else {
      setLoupeLoading(true);
      void fetchLoupe(current).then((src) => {
        if (!cancelled) {
          setLoupeSrc(src);
          setLoupeLoading(false);
        }
      });
    }

    // Prefetch 2 ảnh tiếp theo & 1 ảnh trước để lướt cực mượt
    const neighbors = [filteredItems[safeIndex + 1], filteredItems[safeIndex + 2], filteredItems[safeIndex - 1]].filter(
      Boolean
    ) as CullItem[];
    for (const nb of neighbors) {
      if (!loupeCacheRef.current.has(nb.path)) {
        void fetchLoupe(nb);
      }
    }
    return () => {
      cancelled = true;
    };
  }, [open, current, safeIndex, filteredItems, fetchLoupe]);

  // Filmstrip window (chỉ tải thumb xung quanh ảnh đang xem)
  const stripStart = Math.max(0, safeIndex - 6);
  const stripEnd = Math.min(filteredItems.length, safeIndex + 10);
  const visibleStrip = useMemo(() => filteredItems.slice(stripStart, stripEnd), [filteredItems, stripStart, stripEnd]);

  useEffect(() => {
    if (!open || !window.frameBackup?.getCullPreview) return;
    let cancelled = false;
    for (const it of visibleStrip) {
      if (thumbCacheRef.current.has(it.path)) continue;
      thumbCacheRef.current.add(it.path);
      void window.frameBackup
        .getCullPreview({ filePath: it.path, sidecarJpgPath: it.sidecarJpgPath, quality: 'thumb' })
        .then((src) => {
          if (!cancelled && src) {
            setThumbMap((prev) => ({ ...prev, [it.path]: src }));
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [open, visibleStrip]);

  const updateItemMeta = useCallback(
    (item: CullItem, patch: Partial<{ rating: number; label: CullLabelColor | null; flag: CullFlag }>) => {
      const next = {
        rating: patch.rating !== undefined ? patch.rating : item.rating,
        label: patch.label !== undefined ? patch.label : item.label,
        flag: patch.flag !== undefined ? patch.flag : item.flag,
      };
      setItems((prev) =>
        prev.map((x) => (x.path === item.path ? { ...x, ...next, hasXmp: x.hasXmp || autoWriteXmp } : x))
      );
      if (window.frameBackup?.saveCullMeta) {
        void window.frameBackup.saveCullMeta({
          dirPath,
          entries: [{ filePath: item.path, ...next }],
          writeXmp: autoWriteXmp,
        });
      }
    },
    [dirPath, autoWriteXmp]
  );

  // Phím tắt kiểu Lightroom
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        if (zoomed) setZoomed(false);
        else onClose();
        return;
      }
      if (!current) return;

      if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(filteredItems.length - 1, i + 1));
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(0, i - 1));
      } else if (e.key >= '0' && e.key <= '5') {
        e.preventDefault();
        updateItemMeta(current, { rating: Number(e.key) });
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        updateItemMeta(current, { flag: 'pick' });
      } else if (e.key.toLowerCase() === 'x') {
        e.preventDefault();
        updateItemMeta(current, { flag: 'reject' });
      } else if (e.key.toLowerCase() === 'u') {
        e.preventDefault();
        updateItemMeta(current, { flag: 'none' });
      } else if (e.key === ' ') {
        e.preventDefault();
        setZoomed((z) => !z);
      } else {
        const colorMatch = LABEL_COLORS.find((c) => c.key === e.key);
        if (colorMatch) {
          e.preventDefault();
          updateItemMeta(current, { label: current.label === colorMatch.label ? null : colorMatch.label });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, current, filteredItems.length, zoomed, onClose, updateItemMeta]);

  if (!open) return null;

  const stats = {
    total: items.length,
    picks: items.filter((i) => i.flag === 'pick').length,
    star3: items.filter((i) => i.rating >= 3).length,
    rejects: items.filter((i) => i.flag === 'reject').length,
  };

  const handlePickFolder = async () => {
    const picked = await window.frameBackup?.pickDirectory('Chọn thư mục ảnh RAW/JPG trên Ổ 1 để lọc');
    if (picked) void loadFolder(picked);
  };

  const handleExportAllXmp = async () => {
    const api = window.frameBackup;
    if (!api?.saveCullMeta || items.length === 0) return;
    setBusyAction(true);
    try {
      const rated = items.filter((i) => i.rating > 0 || i.label || i.flag !== 'none');
      const targetList = rated.length > 0 ? rated : items;
      const res = await api.saveCullMeta({
        dirPath,
        entries: targetList.map((i) => ({ filePath: i.path, rating: i.rating, label: i.label, flag: i.flag })),
        writeXmp: true,
      });
      if (res.ok) onNotify(`✅ ${res.message}`);
      else onNotify(`⚠️ ${res.error || 'Lỗi xuất .xmp'}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleCopySelects = async () => {
    const api = window.frameBackup;
    if (!api?.copyCullSelects || filteredItems.length === 0) return;
    setBusyAction(true);
    try {
      const res = await api.copyCullSelects({
        sourceDir: dirPath,
        filePaths: filteredItems.map((i) => i.path),
      });
      if (res.ok) {
        onNotify(`✅ ${res.message}`);
        void api.openPath(res.destDir);
      } else {
        onNotify(`⚠️ ${res.error || 'Lỗi copy Selects'}`);
      }
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0d0d10] flex flex-col text-zinc-100">
      {/* Top Toolbar */}
      <div className="px-4 py-2.5 bg-[#18181d] border-b border-[#2b2b34] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <ImageIcon className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="font-bold text-sm shrink-0">Lọc ảnh RAW → Lightroom</span>
          <button
            onClick={() => void handlePickFolder()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#272730] hover:bg-[#343440] text-zinc-200 shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5" /> Chọn thư mục
          </button>
          <span className="text-zinc-400 truncate max-w-[260px]" title={dirPath}>
            {dirPath || 'Chưa chọn thư mục'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label className="inline-flex items-center gap-1.5 text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoWriteXmp}
              onChange={(e) => setAutoWriteXmp(e.target.checked)}
              className="accent-emerald-500"
            />
            Tự ghi <code>.xmp</code>
          </label>
          <button
            disabled={busyAction || items.length === 0}
            onClick={() => void handleExportAllXmp()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-purple-600/80 hover:bg-purple-500 disabled:opacity-40 text-white font-semibold"
          >
            <Check className="w-3.5 h-3.5" /> Xuất .xmp
          </button>
          <button
            disabled={busyAction || filteredItems.length === 0}
            onClick={() => void handleCopySelects()}
            title="Copy toàn bộ ảnh đang hiển thị theo bộ lọc (+ file .xmp) sang thư mục 01_SELECTS"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold"
          >
            <Copy className="w-3.5 h-3.5" /> Copy {filteredItems.length} → 01_SELECTS
          </button>
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#272730] hover:bg-[#343440] text-zinc-200"
          >
            <X className="w-3.5 h-3.5" /> Đóng
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="px-4 py-1.5 bg-[#141418] border-b border-[#25252d] flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ['all', `Tất cả (${stats.total})`],
              ['pick', `Pick (${stats.picks})`],
              ['star1', '≥ 1★'],
              ['star3', `≥ 3★ (${stats.star3})`],
              ['star5', '5★'],
              ['unrated', 'Chưa chấm'],
              ['reject', `Loại (${stats.rejects})`],
            ] as [FilterMode, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => {
                setFilter(id);
                setSelectedIndex(0);
              }}
              className={`px-2 py-0.5 rounded border transition ${
                filter === id
                  ? 'bg-amber-500/25 border-amber-400 text-amber-200 font-semibold'
                  : 'bg-[#1e1e25] border-[#2e2e38] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="text-zinc-500">
          Phím tắt: <b>←/→</b> chuyển · <b>1–5</b> sao · <b>P</b> Pick · <b>X</b> Loại · <b>6–9</b> màu · <b>Space</b> zoom
        </div>
      </div>

      {/* Main Loupe View */}
      <div
        className="flex-1 min-h-0 relative flex items-center justify-center overflow-hidden bg-[#0a0a0c] select-none"
        onClick={() => current && setZoomed((z) => !z)}
        onMouseMove={(e) => {
          if (!zoomed) return;
          const rect = e.currentTarget.getBoundingClientRect();
          setPanOrigin({
            x: Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)),
            y: Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)),
          });
        }}
      >
        {loading ? (
          <div className="flex items-center gap-2 text-zinc-400 text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-amber-400" /> Đang quét ảnh RAW...
          </div>
        ) : !current ? (
          <div className="text-zinc-500 text-sm">Không có ảnh nào khớp bộ lọc.</div>
        ) : loupeLoading ? (
          <Loader2 className="w-7 h-7 animate-spin text-zinc-500" />
        ) : loupeSrc ? (
          <img
            src={loupeSrc}
            alt={current.name}
            draggable={false}
            className={`transition-transform duration-150 ${
              zoomed ? 'scale-[2.2] cursor-zoom-out' : 'max-w-full max-h-full object-contain cursor-zoom-in'
            }`}
            style={zoomed ? { transformOrigin: `${panOrigin.x}% ${panOrigin.y}%` } : undefined}
          />
        ) : (
          <div className="text-zinc-500 text-sm">Không trích xuất được ảnh xem trước cho {current.name}</div>
        )}

        {/* Overlay Info & Quick Rating Bar */}
        {current && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-black/80 border border-white/15 backdrop-blur flex items-center gap-4 text-xs shadow-xl"
          >
            <span className="font-mono text-zinc-200 max-w-[200px] truncate" title={current.name}>
              {safeIndex + 1}/{filteredItems.length} · {current.name}
            </span>
            <span className="text-zinc-400 shrink-0">
              {current.isRaw ? current.ext.toUpperCase() : 'IMG'} · {formatBytes(current.sizeBytes)}
            </span>

            {/* Stars */}
            <div className="flex items-center gap-0.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  onClick={() => updateItemMeta(current, { rating: current.rating === n ? 0 : n })}
                  className="p-0.5 hover:scale-110 transition"
                >
                  <Star
                    className={`w-4 h-4 ${
                      n <= current.rating ? 'text-amber-400 fill-amber-400' : 'text-zinc-600'
                    }`}
                  />
                </button>
              ))}
            </div>

            {/* Pick / Reject */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => updateItemMeta(current, { flag: current.flag === 'pick' ? 'none' : 'pick' })}
                title="Chọn (P)"
                className={`p-1 rounded ${
                  current.flag === 'pick' ? 'bg-emerald-600 text-white' : 'text-zinc-400 hover:bg-zinc-800'
                }`}
              >
                <Flag className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => updateItemMeta(current, { flag: current.flag === 'reject' ? 'none' : 'reject' })}
                title="Loại (X)"
                className={`p-1 rounded ${
                  current.flag === 'reject' ? 'bg-red-600 text-white' : 'text-zinc-400 hover:bg-zinc-800'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Color Labels */}
            <div className="flex items-center gap-1">
              {LABEL_COLORS.map((c) => (
                <button
                  key={c.label}
                  onClick={() => updateItemMeta(current, { label: current.label === c.label ? null : c.label })}
                  title={`${c.vi} (${c.key})`}
                  className={`w-3.5 h-3.5 rounded-full ${c.bg} ${
                    current.label === c.label ? 'ring-2 ring-white scale-110' : 'opacity-45 hover:opacity-100'
                  } transition`}
                />
              ))}
            </div>

            <button
              onClick={() => setZoomed((z) => !z)}
              title="Phóng to soi nét (Space)"
              className="p-1 rounded hover:bg-zinc-800 text-zinc-300"
            >
              {zoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
            </button>
          </div>
        )}
      </div>

      {/* Bottom Filmstrip */}
      <div className="h-[92px] bg-[#141418] border-t border-[#2b2b34] px-3 py-2 flex items-center gap-2 overflow-x-auto">
        {visibleStrip.map((it, offset) => {
          const idx = stripStart + offset;
          const active = idx === safeIndex;
          const thumb = thumbMap[it.path];
          const labelColor = LABEL_COLORS.find((c) => c.label === it.label)?.bg;
          return (
            <button
              key={it.path}
              onClick={() => setSelectedIndex(idx)}
              className={`relative h-full aspect-[3/2] rounded overflow-hidden shrink-0 border-2 transition ${
                active
                  ? 'border-amber-400 scale-[1.03]'
                  : it.flag === 'reject'
                  ? 'border-red-500/50 opacity-45'
                  : 'border-transparent hover:border-zinc-500'
              } bg-[#1e1e24]`}
            >
              {thumb ? (
                <img src={thumb} alt={it.name} className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[9px] text-zinc-500 font-mono">
                  {it.ext.toUpperCase()}
                </div>
              )}
              {it.rating > 0 && (
                <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/75 text-amber-300 text-[9px] font-bold">
                  {it.rating}★
                </span>
              )}
              {it.flag === 'pick' && (
                <span className="absolute top-0.5 left-0.5 w-2 h-2 rounded-full bg-emerald-400" />
              )}
              {labelColor && (
                <span className={`absolute top-0.5 right-0.5 w-2 h-2 rounded-full ${labelColor}`} />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
