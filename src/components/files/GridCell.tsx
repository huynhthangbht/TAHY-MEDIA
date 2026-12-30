import { Check, CloudUpload, Eye, Folder } from 'lucide-react';
import type { ViewLayout } from '../../hooks/useFilePane';
import { formatDuration, formatResolution, getMediaInfo, useThumbnail } from '../../lib/mediaStore';
import { formatBytes, formatShortDate, type FileEntry } from '../../types/framebackup';
import { FileIcon } from '../FileIcon';
import { TONES, type Tone } from './FilePaneView';

export interface GridGeometry {
  cols: number;
  cellW: number;
  cellH: number;
  pad: number;
  thumbW: number;
  thumbH: number;
}

const XMP_LABEL_COLOR: Record<string, string> = {
  Red: 'bg-red-500',
  Yellow: 'bg-yellow-400',
  Green: 'bg-emerald-400',
  Blue: 'bg-sky-400',
  Purple: 'bg-purple-400',
};

/** Kích thước ô theo kiểu xem & bề rộng vùng danh sách (khoảng cách thoáng gap-3). */
export function gridGeometry(layout: ViewLayout, iconSize: number, viewW: number): GridGeometry {
  const pad = 10;
  const avail = Math.max(120, viewW - pad * 2);
  if (layout === 'tiles') {
    const cols = Math.max(1, Math.floor(avail / 256));
    return { cols, cellW: avail / cols, cellH: 76, pad, thumbW: 100, thumbH: 60 };
  }
  const cols = Math.max(1, Math.floor(avail / (iconSize + 20)));
  const thumbH = Math.round(iconSize * 0.66);
  return { cols, cellW: avail / cols, cellH: thumbH + 46, pad, thumbW: iconSize, thumbH };
}

interface GridCellProps {
  entry: FileEntry;
  layout: ViewLayout;
  geo: GridGeometry;
  left: number;
  top: number;
  rowProps: Record<string, unknown>;
  selected: boolean;
  focused: boolean;
  mismatch: boolean;
  selectable: boolean;
  canDrag: boolean;
  tone: Tone;
  showDate?: boolean;
  uploaded?: boolean;
  hasXmp?: boolean;
  hasPairedJpg?: boolean;
  onCheck: (e: React.MouseEvent) => void;
  onDragStart: (e: React.DragEvent) => void;
  onQuickLook?: (entry: FileEntry) => void;
  onQuickUploadOne?: (entry: FileEntry) => void;
}

function exifOrientationTransform(ori?: number): string | undefined {
  switch (ori) {
    case 2: return 'scaleX(-1)';
    case 3: return 'rotate(180deg)';
    case 4: return 'scaleY(-1)';
    case 5: return 'rotate(90deg) scaleX(-1)';
    case 6: return 'rotate(90deg)';
    case 7: return 'rotate(-90deg) scaleX(-1)';
    case 8: return 'rotate(-90deg)';
    default: return undefined;
  }
}

/** Khung hình thu nhỏ (rounded-xl, object-cover, xoay đúng chiều EXIF cho ảnh dọc RAW/JPG). */
export function Thumb({ entry, w, h, big }: { entry: FileEntry; w: number; h: number; big: boolean }) {
  const thumb = useThumbnail(entry, true);
  const info = getMediaInfo(entry.fullPath);
  const isVideo = entry.mediaType === 'video';
  const dur = isVideo ? formatDuration(info?.durationSec) : '';
  const ori = entry.isDirectory || isVideo ? undefined : info?.orientation;
  const swap = ori === 5 || ori === 6 || ori === 7 || ori === 8;
  const extBadge = !entry.isDirectory ? (entry.extension || '').replace(/^\./, '').toUpperCase().slice(0, 4) : '';

  return (
    <div
      className="relative shrink-0 rounded-xl overflow-hidden bg-black/55 flex items-center justify-center"
      style={{ width: w, height: h }}
      data-thumb
    >
      {entry.isDirectory ? (
        <Folder className="text-amber-400" style={{ width: h * 0.62, height: h * 0.62 }} />
      ) : thumb ? (
        <img
          src={thumb}
          alt=""
          draggable={false}
          className={swap ? 'object-contain' : 'w-full h-full object-cover'}
          style={
            swap
              ? {
                  maxWidth: `${h}px`,
                  maxHeight: `${w}px`,
                  transform: exifOrientationTransform(ori),
                }
              : ori && ori !== 1
              ? { transform: exifOrientationTransform(ori) }
              : undefined
          }
        />
      ) : (
        <div className="flex flex-col items-center gap-1 text-zinc-500">
          <div style={{ transform: `scale(${big ? 2.1 : 1.5})` }}>
            <FileIcon type={entry.mediaType} />
          </div>
          {big && <span className="text-[9px] uppercase mt-2">{thumb === undefined && entry.mediaType !== 'other' ? '…' : entry.extension}</span>}
        </div>
      )}
      {extBadge && (
        <span className="absolute left-1.5 bottom-1.5 px-1.5 py-px rounded-md bg-black/70 backdrop-blur-sm text-[8.5px] font-bold text-teal-100 tracking-wide">
          {extBadge}
        </span>
      )}
      {dur && (
        <span className="absolute right-1.5 bottom-1.5 px-1.5 py-px rounded-md bg-black/75 backdrop-blur-sm text-[9.5px] font-semibold text-white tabular-nums">
          {dur}
        </span>
      )}
    </div>
  );
}

export function GridCell(p: GridCellProps) {
  const { entry: f, geo, layout } = p;
  const t = TONES[p.tone];
  const info = getMediaInfo(f.fullPath);
  const tiles = layout === 'tiles';
  const state = p.selected
    ? 'bg-orange-500/10 ring-2 ring-orange-500'
    : p.mismatch
    ? 'bg-red-500/15 ring-1 ring-inset ring-red-500/70 hover:bg-red-500/25'
    : f.isCorrupt
    ? 'bg-red-950/35 ring-1 ring-inset ring-red-500/70'
    : 'bg-white/[0.02] hover:bg-white/[0.05] hover:ring-1 hover:ring-orange-400/60';
  const meta = [
    f.mediaType === 'video' ? formatDuration(info?.durationSec) : '',
    formatResolution(info),
    info?.fps ? `${Math.round(info.fps * 100) / 100}p` : '',
  ]
    .filter(Boolean)
    .join(' • ');

  const rating = f.xmpRating && f.xmpRating > 0 ? Math.min(5, f.xmpRating) : 0;
  const labelDot = f.xmpLabel ? XMP_LABEL_COLOR[f.xmpLabel] : undefined;

  // Dấu tick tròn cam góc phải khi ảnh được chọn
  const check = p.selectable && (
    <div
      data-row-check
      onClick={(e) => {
        e.stopPropagation();
        p.onCheck(e);
      }}
      className={`absolute left-2 top-2 z-[2] w-5 h-5 rounded-full flex items-center justify-center cursor-pointer transition ${
        p.selected
          ? 'bg-gradient-to-br from-[#F05A1A] to-[#D9480F] text-white shadow-md'
          : 'bg-black/55 border border-white/30 text-transparent opacity-0 group-hover:opacity-100'
      }`}
    >
      <Check className="w-3 h-3 stroke-[3]" />
    </div>
  );

  return (
    <div
      {...p.rowProps}
      className={`group absolute rounded-xl cursor-default transition-all duration-150 ${state} ${p.focused && !p.selected ? t.focus : ''}`}
      style={{
        left: p.left,
        top: p.top,
        width: geo.cellW - 10,
        height: geo.cellH - 10,
      }}
      title={f.isCorrupt ? `LỖI: ${f.corruptReason || 'File hỏng'} — ${f.name}` : f.relativePath || f.name}
    >
      {check}

      {/* Badges góc trên phải: LỖI / RAW+JPG / XMP + chấm màu / ☁✓ */}
      <div className="absolute right-2 top-2 z-[2] flex items-center gap-1 pointer-events-none">
        {f.isCorrupt && (
          <span className="px-1.5 py-px rounded-md bg-red-600 text-white text-[8.5px] font-extrabold shadow">
            LỖI
          </span>
        )}
        {p.hasPairedJpg && (
          <span className="px-1.5 py-px rounded-md bg-black/75 border border-white/20 text-zinc-200 text-[8px] font-bold">
            RAW+JPG
          </span>
        )}
        {p.hasXmp && (
          <span className="inline-flex items-center gap-1 px-1.5 py-px rounded-md bg-black/70 backdrop-blur-sm border border-orange-400/50 text-orange-200 text-[8.5px] font-extrabold">
            {labelDot && <span className={`w-1.5 h-1.5 rounded-full ${labelDot}`} />}
            XMP
          </span>
        )}
        {p.uploaded && (
          <span
            className="px-1.5 py-px rounded-md bg-teal-600/90 text-white text-[9px] font-bold shadow"
            title="Đã upload Google Drive thành công"
          >
            ☁✓
          </span>
        )}
      </div>

      {/* Hover kính mờ + 2 nút thao tác nhanh (👁 Xem nhanh & ☁ Up lẻ lên Drive) */}
      {!f.isDirectory && (p.onQuickLook || p.onQuickUploadOne) && (
        <div
          className={`absolute ${tiles ? 'right-2 bottom-2' : 'left-2'} z-[3] flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-150`}
          style={!tiles ? { top: `${geo.thumbH - 22}px` } : undefined}
        >
          {p.onQuickLook && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                p.onQuickLook!(f);
              }}
              title="Xem nhanh (Space)"
              className="w-6 h-6 inline-flex items-center justify-center rounded-lg backdrop-blur-md bg-black/65 hover:bg-teal-600/80 border border-white/15 text-white transition"
            >
              <Eye className="w-3.5 h-3.5" />
            </button>
          )}
          {p.onQuickUploadOne && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                p.onQuickUploadOne!(f);
              }}
              title="Up lẻ file này lên Drive (tự kèm .xmp nếu có)"
              className="w-6 h-6 inline-flex items-center justify-center rounded-lg backdrop-blur-md bg-black/65 hover:bg-[#E84F0E] border border-white/15 text-white transition"
            >
              <CloudUpload className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      <div
        data-drag-handle={p.canDrag ? '' : undefined}
        draggable={p.canDrag}
        onDragStart={p.onDragStart}
        className={`h-full ${tiles ? 'flex items-center gap-2.5 px-2' : 'flex flex-col items-center pt-1.5 px-1.5'} ${p.canDrag ? 'cursor-grab' : ''}`}
      >
        <div className="relative shrink-0">
          <Thumb entry={f} w={tiles ? geo.thumbW : geo.thumbW - 6} h={geo.thumbH} big={!tiles && geo.thumbW >= 120} />
          {rating > 0 && !tiles && (
            <span className="absolute right-1.5 top-1.5 px-1 py-px rounded-md bg-black/70 backdrop-blur-sm text-[9px] text-amber-300 leading-none tracking-tighter pointer-events-none">
              {'★'.repeat(rating)}
            </span>
          )}
        </div>
        {tiles ? (
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[11.5px] font-semibold" title={f.name}>{f.name}</div>
            <div className="truncate text-[10.5px] text-teal-100/60 flex items-center gap-1.5">
              <span>{f.isDirectory ? 'Folder' : meta || f.extension.toUpperCase()}</span>
              {rating > 0 && <span className="text-amber-300 tracking-tighter">{'★'.repeat(rating)}</span>}
            </div>
            <div className="truncate text-[10px] text-teal-100/45">
              {!f.isDirectory && formatBytes(f.sizeBytes)}
              {p.showDate && f.shotTimeMs > 0 && (
                <span className={p.mismatch ? 'ml-1.5 px-1 rounded bg-red-500 text-white font-bold' : 'ml-1.5'}>
                  {formatShortDate(f.shotTimeMs)}
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="w-full mt-1.5 px-0.5 text-center leading-tight min-w-0">
            <div className="text-[11px] font-medium truncate text-zinc-200" title={f.name}>{f.name}</div>
            {p.mismatch && f.shotTimeMs > 0 && (
              <span className="inline-block mt-0.5 px-1 rounded bg-red-500 text-white text-[9.5px] font-bold">{formatShortDate(f.shotTimeMs)}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
