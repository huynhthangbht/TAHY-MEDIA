import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ContextMenuItem {
  label: string;
  /** Gợi ý phím tắt hiển thị bên phải (vd. "Ctrl+A"). */
  hint?: string;
  disabled?: boolean;
  /** Đường kẻ phân cách phía trên mục này. */
  separatorBefore?: boolean;
  /** Dấu ✓ (mục chọn kiểu xem...). */
  checked?: boolean;
  /** Tiêu đề nhóm (không bấm được). */
  heading?: boolean;
  /** Tô màu cảnh báo đỏ (vd. Xóa vào Thùng rác). */
  danger?: boolean;
  onSelect: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

/**
 * Menu chuột phải kiểu Explorer — render qua Portal trực tiếp vào document.body (position: fixed; z-index: 9999)
 * để không bao giờ bị lệch tọa độ khi nằm trong container có CSS `contain: content` hoặc `transform`.
 */
export function ContextMenu({ menu, onClose }: { menu: ContextMenuState | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!menu || !ref.current) {
      setPos(null);
      return;
    }
    const { width, height } = ref.current.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(pad, Math.min(menu.x, window.innerWidth - width - pad));
    const top =
      menu.y + height > window.innerHeight - pad
        ? Math.max(pad, Math.min(menu.y - height, window.innerHeight - height - pad))
        : Math.max(pad, menu.y);
    setPos({ left, top });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    document.addEventListener('scroll', onClose, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
      document.removeEventListener('scroll', onClose, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;
  const hasChecks = menu.items.some((i) => i.checked !== undefined);
  const node = (
    <div
      ref={ref}
      role="menu"
      style={{
        position: 'fixed',
        left: pos?.left ?? menu.x,
        top: pos?.top ?? menu.y,
        visibility: pos ? 'visible' : 'hidden',
        zIndex: 9999,
      }}
      className="min-w-[230px] max-h-[82vh] overflow-y-auto py-1.5 rounded-xl bg-[#18181c] border border-white/[0.12] shadow-2xl shadow-black/80 text-[12.5px] text-zinc-200"
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {menu.items.map((item, i) => (
        <div key={`${item.label}-${i}`}>
          {item.separatorBefore && <div className="my-1 border-t border-white/[0.08]" />}
          {item.heading ? (
            <div className="px-3 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500">{item.label}</div>
          ) : (
            <button
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
              className={`w-full flex items-center justify-between gap-6 px-3 py-1.5 text-left transition disabled:opacity-40 disabled:hover:bg-transparent ${
                item.danger
                  ? 'text-red-400 hover:bg-red-500/20 hover:text-red-200 font-semibold'
                  : 'hover:bg-[#F05A1A]/25 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2">
                {hasChecks && <span className="w-3 text-orange-400 text-[11px] font-bold">{item.checked ? '✓' : ''}</span>}
                {item.label}
              </span>
              {item.hint && <span className="text-[10.5px] text-zinc-500">{item.hint}</span>}
            </button>
          )}
        </div>
      ))}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(node, document.body) : node;
}
