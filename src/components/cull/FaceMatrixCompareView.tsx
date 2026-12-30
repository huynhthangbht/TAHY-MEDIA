import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Eye, EyeOff, Sparkles, Users, X } from 'lucide-react';
import type { CullAiEntry, CullAiFaceDetail, CullItem } from '../../../electron/shared/types';

type EyeState = 'open' | 'squint' | 'closed';

function classifyFaceEyeState(fd: CullAiFaceDetail): EyeState {
  const absYaw = Math.abs(fd.yawDeg || 0);
  if (absYaw > 48) {
    return fd.sharpness < 52 ? 'squint' : 'open';
  }
  const yawRelax = absYaw > 20 ? Math.min(0.025, ((absYaw - 20) * Math.PI) / 180 * 0.05) : 0;
  const ear = fd.minEAR ?? 0.25;
  if (ear < 0.155 - yawRelax) return 'closed';
  if (ear < 0.205 - yawRelax || fd.sharpness < 55) return 'squint';
  return 'open';
}

interface FaceCropCanvasProps {
  src: string;
  face: CullAiFaceDetail;
  eyeState: EyeState;
  onClick?: () => void;
}

function FaceCropCanvas({ src, face, eyeState, onClick }: FaceCropCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!src) return;
    let cancelled = false;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (cancelled) return;
      const cv = canvasRef.current;
      if (!cv) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const size = 160;
      cv.width = size * dpr;
      cv.height = size * dpr;
      const ctx = cv.getContext('2d');
      if (!ctx) return;

      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      // Square crop centered on face with generous 45% padding around head/chin
      const fx = face.x * iw;
      const fy = face.y * ih;
      const fw = face.w * iw;
      const fh = face.h * ih;
      const side = Math.max(fw, fh) * 1.65;
      const cx = fx + fw / 2;
      const cy = fy + fh / 2;
      const sx = Math.max(0, Math.min(iw - side, cx - side / 2));
      const sy = Math.max(0, Math.min(ih - side, cy - side / 2));
      const sSize = Math.max(16, Math.min(side, iw - sx, ih - sy));

      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, sSize, sSize, 0, 0, cv.width, cv.height);
      setLoaded(true);
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src, face.x, face.y, face.w, face.h]);

  const borderCls =
    eyeState === 'closed'
      ? 'border-2 border-[#EF4444] shadow-[0_0_0_1px_rgba(239,68,68,0.35)]'
      : eyeState === 'squint'
        ? 'border-2 border-[#F59E0B] shadow-[0_0_0_1px_rgba(245,158,11,0.3)]'
        : 'border border-white/10';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative aspect-square w-full rounded-xl overflow-hidden bg-[#121215] transition hover:brightness-110 ${borderCls}`}
      title={
        eyeState === 'closed'
          ? `Nhắm mắt (EAR ${face.minEAR.toFixed(2)} · Nét ${Math.round(face.sharpness)})`
          : eyeState === 'squint'
            ? `Nghi ngờ chớp mắt / hơi mờ (EAR ${face.minEAR.toFixed(2)} · Nét ${Math.round(face.sharpness)})`
            : `Mở mắt rõ nét (EAR ${face.minEAR.toFixed(2)} · Nét ${Math.round(face.sharpness)})`
      }
    >
      <canvas ref={canvasRef} className={`w-full h-full block ${loaded ? 'opacity-100' : 'opacity-0'}`} />
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center text-[10px] text-zinc-600">
          ...
        </div>
      )}
      {eyeState === 'closed' && (
        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-[#EF4444]/90 text-[9.5px] font-extrabold text-white inline-flex items-center gap-0.5">
          <EyeOff className="w-2.5 h-2.5" /> Nhắm
        </span>
      )}
      {eyeState === 'squint' && (
        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-[#F59E0B]/90 text-[9.5px] font-extrabold text-black">
          Híp/Mờ
        </span>
      )}
      <span className="absolute top-1 left-1 px-1 py-0.5 rounded bg-black/65 text-[9px] font-mono text-zinc-200">
        {Math.round(face.sharpness)}
      </span>
    </button>
  );
}

interface FaceMatrixCompareViewProps {
  groupItems: CullItem[];
  activePath: string;
  aiMap: Record<string, CullAiEntry>;
  getThumbUrl: (item: CullItem) => string;
  getPreviewUrl: (item: CullItem) => string;
  onPick: (item: CullItem) => void;
  onReject: (item: CullItem) => void;
  onSelectColumn: (item: CullItem) => void;
}

interface PersonRow {
  rowIndex: number;
  refCx: number;
  refCy: number;
  refSize: number;
  cells: Record<string, { face: CullAiFaceDetail; eyeState: EyeState } | null>;
}

export function FaceMatrixCompareView({
  groupItems,
  activePath,
  aiMap,
  getThumbUrl,
  getPreviewUrl,
  onPick,
  onReject,
  onSelectColumn,
}: FaceMatrixCompareViewProps) {
  const columns = useMemo(() => groupItems.slice(0, 12), [groupItems]);

  const { rows, colStats, bestColPath } = useMemo(() => {
    // 1. Extract primary faces per column
    const colFaces = new Map<string, CullAiFaceDetail[]>();
    let refColPath = '';
    let maxFaceCount = -1;

    for (const item of columns) {
      const entry = aiMap[item.path];
      const primaries = (entry?.faceDetails || []).filter((f) => f.isPrimary !== false);
      colFaces.set(item.path, primaries);
      if (primaries.length > maxFaceCount) {
        maxFaceCount = primaries.length;
        refColPath = item.path;
      }
    }

    // 2. Seed rows left-to-right from the reference column (most faces)
    const refFaces = [...(colFaces.get(refColPath) || [])].sort(
      (a, b) => a.x + a.w / 2 - (b.x + b.w / 2)
    );
    const builtRows: PersonRow[] = refFaces.map((f, idx) => ({
      rowIndex: idx,
      refCx: f.x + f.w / 2,
      refCy: f.y + f.h / 2,
      refSize: Math.max(f.w, f.h),
      cells: {
        [refColPath]: { face: f, eyeState: classifyFaceEyeState(f) },
      },
    }));

    // 3. Match faces in every other column by relative (cx, cy) + face size
    for (const item of columns) {
      if (item.path === refColPath) continue;
      const faces = colFaces.get(item.path) || [];
      const usedRows = new Set<number>();

      for (const f of faces) {
        const cx = f.x + f.w / 2;
        const cy = f.y + f.h / 2;
        const fSize = Math.max(f.w, f.h);
        let bestRow: PersonRow | null = null;
        let bestDist = 0.28;

        for (const r of builtRows) {
          if (usedRows.has(r.rowIndex)) continue;
          const spatial = Math.hypot(cx - r.refCx, cy - r.refCy);
          const sizeDiff = Math.abs(fSize - r.refSize) / Math.max(0.02, Math.max(fSize, r.refSize));
          const dist = spatial + sizeDiff * 0.22;
          if (dist < bestDist) {
            bestDist = dist;
            bestRow = r;
          }
        }

        if (bestRow) {
          usedRows.add(bestRow.rowIndex);
          bestRow.cells[item.path] = { face: f, eyeState: classifyFaceEyeState(f) };
        } else {
          const newRow: PersonRow = {
            rowIndex: builtRows.length,
            refCx: cx,
            refCy: cy,
            refSize: fSize,
            cells: { [item.path]: { face: f, eyeState: classifyFaceEyeState(f) } },
          };
          usedRows.add(newRow.rowIndex);
          builtRows.push(newRow);
        }
      }
    }

    // Re-sort rows left-to-right by refCx
    builtRows.sort((a, b) => a.refCx - b.refCx);
    builtRows.forEach((r, idx) => {
      r.rowIndex = idx;
    });

    // 4. Compute per-column open-eye count & AI recommendation score
    const stats = new Map<
      string,
      { openCount: number; totalFaces: number; avgSharpness: number; score: number }
    >();
    let bestPath = '';
    let bestScore = -1;

    for (const item of columns) {
      const faces = colFaces.get(item.path) || [];
      let openCount = 0;
      let closedCount = 0;
      let sharpSum = 0;
      for (const f of faces) {
        const st = classifyFaceEyeState(f);
        if (st === 'open') openCount++;
        if (st === 'closed') closedCount++;
        sharpSum += f.sharpness || 0;
      }
      const avgSharp = faces.length > 0 ? sharpSum / faces.length : aiMap[item.path]?.sharpnessScore || 0;
      const openRatio = faces.length > 0 ? openCount / faces.length : 0;
      const score = openCount * 40 + openRatio * 35 + Math.min(120, avgSharp) * 0.45 - closedCount * 30;
      stats.set(item.path, {
        openCount,
        totalFaces: faces.length,
        avgSharpness: Math.round(avgSharp),
        score,
      });
      if (score > bestScore) {
        bestScore = score;
        bestPath = item.path;
      }
    }

    return { rows: builtRows, colStats: stats, bestColPath: bestPath };
  }, [columns, aiMap]);

  if (columns.length === 0) {
    return (
      <div className="w-full h-full flex items-center justify-center text-sm text-zinc-400">
        Chưa có ảnh trong nhóm để so sánh khuôn mặt.
      </div>
    );
  }

  return (
    <div className="w-full h-full flex flex-col bg-[#09090b] overflow-hidden">
      {/* Legend strip */}
      <div className="px-4 py-2 bg-[#121215] border-b border-white/[0.08] flex items-center justify-between gap-3 flex-wrap shrink-0">
        <div className="flex items-center gap-2 text-xs font-bold text-zinc-200">
          <Users className="w-4 h-4 text-[#F05A1A]" />
          <span>
            Ma trận khuôn mặt ({columns.length} ảnh · {rows.length} nhân vật)
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm border-2 border-[#EF4444]" /> Nhắm mắt
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm border-2 border-[#F59E0B]" /> Híp mắt / Hơi mờ
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm border border-white/25" /> Mở mắt rõ nét
          </span>
        </div>
      </div>

      {/* Scrollable matrix */}
      <div className="flex-1 overflow-auto p-3">
        <div className="inline-flex flex-col gap-3 min-w-full">
          {/* Header Row: 1 column per photo */}
          <div className="flex items-stretch gap-3">
            <div className="w-[82px] shrink-0 flex flex-col justify-end pb-2 text-[11px] font-bold text-zinc-500">
              NHÂN VẬT
            </div>
            {columns.map((item) => {
              const st = colStats.get(item.path);
              const isBest = item.path === bestColPath && (st?.totalFaces || 0) > 0;
              const isActive = item.path === activePath;
              const thumb = getThumbUrl(item);

              return (
                <div
                  key={item.path}
                  className={`w-[172px] shrink-0 rounded-2xl p-2 bg-[#121215] border transition flex flex-col gap-2 ${
                    isBest
                      ? 'border-[#F05A1A] ring-1 ring-[#F05A1A]/50 bg-[#171312]'
                      : isActive
                        ? 'border-sky-500/60'
                        : 'border-white/[0.08]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectColumn(item)}
                    className="relative w-full aspect-[3/2] rounded-xl overflow-hidden bg-black group"
                    title={`Bấm để xem toàn ảnh ${item.name}`}
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={item.name}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition"
                      />
                    ) : null}
                    {isBest && (
                      <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full bg-[#F05A1A] text-white text-[10px] font-extrabold inline-flex items-center gap-1 shadow">
                        <Sparkles className="w-2.5 h-2.5" /> AI đề xuất
                      </span>
                    )}
                    {item.flag === 'pick' && (
                      <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                    {item.flag === 'reject' && (
                      <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-red-500 text-white flex items-center justify-center shadow">
                        <X className="w-3 h-3" />
                      </span>
                    )}
                  </button>

                  <div className="space-y-0.5 px-0.5">
                    <div className="text-[11.5px] font-bold text-zinc-100 truncate" title={item.name}>
                      {item.name}
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span
                        className={`font-bold inline-flex items-center gap-1 ${
                          st && st.totalFaces > 0 && st.openCount === st.totalFaces
                            ? 'text-emerald-400'
                            : st && st.openCount < (st.totalFaces || 0)
                              ? 'text-amber-300'
                              : 'text-zinc-400'
                        }`}
                      >
                        <Eye className="w-3 h-3" />
                        Mở mắt: {st ? `${st.openCount}/${st.totalFaces}` : '0/0'}
                      </span>
                      {st ? (
                        <span className="text-zinc-500 font-mono text-[10px]">
                          Nét {st.avgSharpness}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* Quick Pick / Reject buttons */}
                  <div className="grid grid-cols-2 gap-1.5 mt-auto">
                    <button
                      type="button"
                      onClick={() => onPick(item)}
                      className={`py-1.5 rounded-lg text-[11px] font-extrabold border inline-flex items-center justify-center gap-1 transition ${
                        item.flag === 'pick'
                          ? 'bg-emerald-500 border-emerald-400 text-white'
                          : 'bg-[#18181c] hover:bg-emerald-500/20 border-white/10 text-zinc-200'
                      }`}
                    >
                      <Check className="w-3 h-3" /> Pick
                    </button>
                    <button
                      type="button"
                      onClick={() => onReject(item)}
                      className={`py-1.5 rounded-lg text-[11px] font-extrabold border inline-flex items-center justify-center gap-1 transition ${
                        item.flag === 'reject'
                          ? 'bg-red-500 border-red-400 text-white'
                          : 'bg-[#18181c] hover:bg-red-500/20 border-white/10 text-zinc-300'
                      }`}
                    >
                      <X className="w-3 h-3" /> Loại
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Person Rows */}
          {rows.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#121215] border border-white/[0.08] text-center text-sm text-zinc-400">
              Nhóm ảnh này chưa được quét khuôn mặt AI hoặc không có khuôn mặt nào. Hãy bấm <b>Quét AI</b> trên thanh công cụ để bật Ma trận khuôn mặt.
            </div>
          ) : (
            rows.map((row) => (
              <div key={row.rowIndex} className="flex items-center gap-3">
                <div className="w-[82px] shrink-0 text-xs font-bold text-zinc-400 pr-1">
                  Người {row.rowIndex + 1}
                </div>
                {columns.map((item) => {
                  const cell = row.cells[item.path];
                  return (
                    <div key={`${row.rowIndex}-${item.path}`} className="w-[172px] shrink-0">
                      {cell ? (
                        <FaceCropCanvas
                          src={getPreviewUrl(item)}
                          face={cell.face}
                          eyeState={cell.eyeState}
                          onClick={() => onSelectColumn(item)}
                        />
                      ) : (
                        <div className="aspect-square w-full rounded-xl bg-[#121215]/60 border border-dashed border-white/[0.08] flex items-center justify-center text-[11px] text-zinc-600">
                          Không thấy mặt
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
