import { FolderPlus, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';

export const DEFAULT_SHOW_FOLDERS = ['01_RAW', '02_VIDEO', '00_DELOG', '03_SELECTS', '04_AUDIO'];

interface ShowStructureModalProps {
  open: boolean;
  folders: string[];
  onSave: (next: string[]) => void;
  onClose: () => void;
}

/** Popup chỉnh sửa mẫu danh sách thư mục con cho nút "Tạo cấu trúc thư mục Show". */
export function ShowStructureModal({ open, folders, onSave, onClose }: ShowStructureModalProps) {
  const [items, setItems] = useState<string[]>(folders);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (open) {
      setItems(folders.length > 0 ? [...folders] : [...DEFAULT_SHOW_FOLDERS]);
      setDraft('');
    }
  }, [open, folders]);

  if (!open) return null;

  const sanitize = (s: string) =>
    s
      .replace(/\\/g, '/')
      .split('/')
      .map((seg) => seg.replace(/[<>:"|?*]/g, '').trim())
      .filter((seg) => seg && seg !== '.' && seg !== '..')
      .join('/');

  const handleAdd = () => {
    const clean = sanitize(draft);
    if (!clean) return;
    if (!items.some((x) => x.toLowerCase() === clean.toLowerCase())) {
      setItems((prev) => [...prev, clean]);
    }
    setDraft('');
  };

  const handleSave = () => {
    const cleaned = Array.from(new Set(items.map(sanitize).filter(Boolean)));
    onSave(cleaned.length > 0 ? cleaned : [...DEFAULT_SHOW_FOLDERS]);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[115] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#121215] border border-white/[0.08] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-[#09090b] border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-[13px] text-white">
            <FolderPlus className="w-4 h-4 text-orange-400" />
            <span>Tùy chỉnh cấu trúc thư mục Show</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
            {items.map((name, idx) => (
              <div key={idx} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => {
                    const val = e.target.value.replace(/[<>:"|?*]/g, '');
                    setItems((prev) => prev.map((x, i) => (i === idx ? val : x)));
                  }}
                  placeholder="vd: 01_RAW/Cam_A"
                  className="flex-1 h-8 rounded-lg bg-[#18181c] border border-white/[0.08] px-2.5 text-[12px] text-zinc-100 outline-none focus:border-orange-500/70"
                />
                <button
                  type="button"
                  onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-white/[0.04] hover:bg-red-500/20 border border-white/[0.06] text-zinc-400 hover:text-red-300"
                  title="Xóa dòng này"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-1.5 pt-1 border-t border-white/[0.06]">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAdd();
              }}
              placeholder="Thêm thư mục (hỗ trợ lồng nhau vd: 01_RAW/Cam_A)..."
              className="flex-1 h-8 rounded-lg bg-[#18181c] border border-white/[0.08] px-2.5 text-[12px] text-zinc-100 outline-none focus:border-orange-500/70"
            />
            <button
              type="button"
              onClick={handleAdd}
              className="h-8 px-3 inline-flex items-center gap-1 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/35 text-orange-200 text-[11.5px] font-bold shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> Thêm
            </button>
          </div>
        </div>

        <div className="px-4 py-3 bg-[#09090b] border-t border-white/[0.08] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setItems([...DEFAULT_SHOW_FOLDERS])}
            className="h-8 px-2.5 inline-flex items-center gap-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-zinc-300 text-[11px] font-semibold"
            title="Khôi phục 5 thư mục mặc định"
          >
            <RotateCcw className="w-3 h-3" /> Mặc định
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-lg bg-[#1a1d24] hover:bg-white/[0.1] text-zinc-200 text-[11.5px] font-semibold"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="h-8 px-4 rounded-lg bg-gradient-to-r from-[#F05A1A] to-[#D9480F] hover:brightness-110 text-white text-[11.5px] font-bold"
            >
              Lưu mẫu
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
