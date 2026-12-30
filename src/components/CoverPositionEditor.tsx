import React, { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, Loader2, Move, RotateCcw } from 'lucide-react';
import type { CoverPositionCoords, CoverPositionValue } from '../../electron/shared/types';

export function toCoverPositionCoords(pos?: CoverPositionValue): CoverPositionCoords {
  if (pos && typeof pos === 'object') {
    const nx = Number(pos.x);
    const ny = Number(pos.y);
    return {
      x: Number.isFinite(nx) ? Math.round(Math.max(0, Math.min(100, nx))) : 50,
      y: Number.isFinite(ny) ? Math.round(Math.max(0, Math.min(100, ny))) : 50,
    };
  }
  if (pos === 'top') return { x: 50, y: 0 };
  if (pos === 'bottom') return { x: 50, y: 100 };
  return { x: 50, y: 50 };
}

interface CoverPositionEditorProps {
  sourceType: 'ssd' | 'drive';
  coverPhoto: string;
  driveAccountId?: string;
  driveFolderId?: string;
  albumTitle?: string;
  value: CoverPositionCoords;
  onChange: (next: CoverPositionCoords) => void;
  compact?: boolean;
}

/**
 * v2.5.14: Khung xem trước trực tiếp (Live Hero Preview) + kéo chuột lên/xuống/trái/phải
 * + thanh trượt dọc/ngang + nút chọn nhanh Trên (20%) | Giữa (50%) | Dưới (80%) | Đặt lại.
 */
export function CoverPositionEditor({
  sourceType,
  coverPhoto,
  driveAccountId = 'primary',
  driveFolderId,
  albumTitle,
  value,
  onChange,
  compact = false,
}: CoverPositionEditorProps) {
  const [imgSrc, setImgSrc] = useState('');
  const [loadingImg, setLoadingImg] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [showHorizSlider, setShowHorizSlider] = useState(value.x !== 50);

  const previewRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    startX: number;
    startY: number;
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    if (value.x !== 50) setShowHorizSlider(true);
  }, [value.x]);

  useEffect(() => {
    let cancelled = false;
    const id = (coverPhoto || '').trim();
    if (!id) {
      setImgSrc('');
      setLoadingImg(false);
      return;
    }
    setLoadingImg(true);
    const isLocalPath = id.includes('/') || id.includes('\\');
    void window.frameBackup
      ?.getClientCoverThumb?.({
        source: isLocalPath ? 'local' : sourceType === 'drive' ? 'drive' : 'local',
        id,
        driveAccountId: driveAccountId || 'primary',
        driveFolderId,
      })
      .then((url) => {
        if (!cancelled) {
          setImgSrc(url || '');
          setLoadingImg(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setImgSrc('');
          setLoadingImg(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [coverPhoto, sourceType, driveAccountId, driveFolderId]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!imgSrc) return;
    const rect = previewRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    dragStartRef.current = {
      pointerX: e.clientX,
      pointerY: e.clientY,
      startX: value.x,
      startY: value.y,
      width: rect.width,
      height: rect.height,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStartRef.current;
    if (!drag) return;
    e.preventDefault();
    const dx = e.clientX - drag.pointerX;
    const dy = e.clientY - drag.pointerY;
    // Direct manipulation: kéo ảnh xuống -> xem phần trên (giảm y%), kéo lên -> xem phần dưới (tăng y%)
    const sensitivity = 1.25;
    const nextX = Math.round(Math.max(0, Math.min(100, drag.startX - (dx / drag.width) * 100 * sensitivity)));
    const nextY = Math.round(Math.max(0, Math.min(100, drag.startY - (dy / drag.height) * 100 * sensitivity)));
    if (nextX !== value.x || nextY !== value.y) {
      onChange({ x: nextX, y: nextY });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    dragStartRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
  };

  const posX = Math.round(Math.max(0, Math.min(100, value.x)));
  const posY = Math.round(Math.max(0, Math.min(100, value.y)));
  const previewTitle = (albumTitle || '').trim() || 'Tên Album Gửi Khách';

  return (
    <div className={`rounded-2xl bg-[#121215] border border-white/10 ${compact ? 'p-3 space-y-2.5' : 'p-3.5 space-y-3'}`}>
      {/* Live Hero Preview — tỷ lệ banner Hero của Web Gửi Khách */}
      <div
        ref={previewRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`relative w-full ${compact ? 'h-[168px]' : 'h-[196px]'} rounded-xl overflow-hidden bg-[#18181c] border border-white/10 select-none touch-none ${
          imgSrc ? (dragging ? 'cursor-grabbing ring-2 ring-[#F05A1A]/70' : 'cursor-grab') : ''
        }`}
      >
        {imgSrc ? (
          <>
            <img
              src={imgSrc}
              alt={previewTitle}
              draggable={false}
              className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none will-change-transform"
              style={{
                objectPosition: `${posX}% ${posY}%`,
                filter: 'brightness(0.86)',
              }}
            />
            {/* Lớp phủ tối nhẹ giống hệt Hero Web Gửi Khách */}
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                background:
                  'linear-gradient(to top, rgba(0,0,0,0.74) 0%, rgba(0,0,0,0.40) 55%, rgba(0,0,0,0.20) 100%)',
              }}
            />
            {/* Chữ tên Album mô phỏng ở giữa để dễ canh tránh che mặt */}
            <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center pointer-events-none">
              <div className="w-8 h-8 rounded-lg bg-white/15 border border-white/25 backdrop-blur-sm mb-1.5 flex items-center justify-center text-[10px] font-black text-white/90">
                T▶
              </div>
              <div className="text-[14px] font-extrabold text-white tracking-wide drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)] line-clamp-1 max-w-full">
                {previewTitle}
              </div>
              <div className="text-[10px] font-medium text-white/75 mt-0.5">
                Xem trước khung bìa Hero
              </div>
            </div>

            {/* Chú thích kéo ảnh góc trên trái */}
            <div className="absolute top-2 left-2 px-2 py-1 rounded-lg bg-black/65 backdrop-blur-sm border border-white/15 text-[11px] font-semibold text-zinc-100 inline-flex items-center gap-1 pointer-events-none">
              <Move className="w-3 h-3 text-[#F05A1A]" />
              ✥ Kéo ảnh để canh vị trí
            </div>

            {/* Tọa độ trực tiếp góc trên phải */}
            <div className="absolute top-2 right-2 px-2 py-1 rounded-lg bg-black/65 backdrop-blur-sm border border-white/15 text-[11px] font-mono font-bold text-orange-300 pointer-events-none">
              {posX}% · {posY}%
            </div>
          </>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-zinc-500 px-4 text-center">
            {loadingImg ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin text-[#F05A1A]" />
                <span className="text-xs text-zinc-400">Đang tải xem trước ảnh bìa...</span>
              </>
            ) : (
              <>
                <ImageIcon className="w-6 h-6 text-zinc-600" />
                <span className="text-xs text-zinc-400">
                  Chọn ảnh bìa để xem trước &amp; kéo canh vị trí trực tiếp
                </span>
              </>
            )}
          </div>
        )}
      </div>

      {/* Thanh trượt tinh chỉnh dọc / ngang */}
      <div className="space-y-2">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-zinc-300 w-[96px] shrink-0">
            Vị trí dọc
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={posY}
            onChange={(e) => onChange({ x: posX, y: Number(e.target.value) })}
            className="flex-1 accent-[#F05A1A] h-1.5 cursor-pointer"
          />
          <span className="text-xs font-mono font-bold text-orange-300 w-10 text-right shrink-0">
            {posY}%
          </span>
        </div>

        {showHorizSlider ? (
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-zinc-400 w-[96px] shrink-0">
              Vị trí ngang
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={posX}
              onChange={(e) => onChange({ x: Number(e.target.value), y: posY })}
              className="flex-1 accent-[#F05A1A] h-1.5 cursor-pointer"
            />
            <span className="text-xs font-mono font-bold text-zinc-300 w-10 text-right shrink-0">
              {posX}%
            </span>
          </div>
        ) : null}
      </div>

      {/* 3 nút chọn nhanh 1 chạm + Đặt lại + bật/tắt thanh ngang */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { label: 'Trên (20%)', y: 20 },
            { label: 'Giữa (50%)', y: 50 },
            { label: 'Dưới (80%)', y: 80 },
          ].map((preset) => {
            const active = posY === preset.y && posX === 50;
            return (
              <button
                key={preset.y}
                type="button"
                onClick={() => onChange({ x: 50, y: preset.y })}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition ${
                  active
                    ? 'bg-[#F05A1A]/20 border-[#F05A1A] text-orange-200'
                    : 'bg-[#18181c] hover:bg-white/10 border-white/10 text-zinc-300'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onChange({ x: 50, y: 50 })}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-400 hover:text-white inline-flex items-center gap-1 transition"
            title="Đặt lại về 50% 50%"
          >
            <RotateCcw className="w-3 h-3" />
            Đặt lại
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowHorizSlider((v) => !v)}
          className="text-[11px] font-semibold text-zinc-400 hover:text-orange-300 transition"
        >
          {showHorizSlider ? 'Ẩn chỉnh ngang' : '+ Chỉnh ngang'}
        </button>
      </div>
    </div>
  );
}
