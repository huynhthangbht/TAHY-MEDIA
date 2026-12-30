import { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Loader2,
  Plus,
  Settings,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { ResolvedPhotographer } from '../../lib/photographerResolver';
import {
  formatBytes,
  type CullItem,
  type PhotoExifInfo,
  type PhotographerProfile,
  type PhotographersStoreData,
} from '../../types/framebackup';

export interface PhotographerStatRow {
  key: string;
  name: string;
  total: number;
  picked: number;
}

interface CullInspectorPanelProps {
  current: CullItem | undefined;
  exif: PhotoExifInfo | null;
  exifLoading: boolean;
  /** v2.5.18: Bật/tắt độc lập panel EXIF & CTV từ 2 nút nhỏ trên thanh công cụ */
  showExif?: boolean;
  showCtv?: boolean;
  photographer: ResolvedPhotographer;
  photographerStore: PhotographersStoreData;
  photographerStats: PhotographerStatRow[];
  onAssignPhotographer: (photographerId: string, scope: 'folder' | 'serial' | 'file') => void;
  onSavePhotographersStore: (next: PhotographersStoreData) => void;
}

/** Cột Inspector bên phải (~252px) v2.5.18: bỏ hẳn khối Khuôn mặt; chỉ hiện EXIF và/hoặc CTV khi người dùng bật. */
export function CullInspectorPanel({
  current,
  exif,
  exifLoading,
  showExif = true,
  showCtv = true,
  photographer,
  photographerStore,
  photographerStats,
  onAssignPhotographer,
  onSavePhotographersStore,
}: CullInspectorPanelProps) {
  const [assignScope, setAssignScope] = useState<'folder' | 'serial' | 'file'>('folder');
  const [manageOpen, setManageOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newSerials, setNewSerials] = useState('');
  const [newPrefixes, setNewPrefixes] = useState('');

  const handleAddPhotographer = () => {
    const clean = newName.trim();
    if (!clean) return;
    const nextProfile: PhotographerProfile = {
      id: `ctv_${Date.now().toString(36)}`,
      name: clean,
      serials: newSerials
        .split(/[,;\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      prefixes: newPrefixes
        .split(/[,;\s]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean),
    };
    onSavePhotographersStore({
      ...photographerStore,
      photographers: [...photographerStore.photographers, nextProfile],
    });
    setNewName('');
    setNewSerials('');
    setNewPrefixes('');
  };

  const handleRemovePhotographer = (id: string) => {
    const nextFolder = { ...photographerStore.folderOverrides };
    for (const [k, v] of Object.entries(nextFolder)) if (v === id) delete nextFolder[k];
    const nextSerial = { ...photographerStore.serialOverrides };
    for (const [k, v] of Object.entries(nextSerial)) if (v === id) delete nextSerial[k];
    const nextFile = { ...photographerStore.fileOverrides };
    for (const [k, v] of Object.entries(nextFile)) if (v === id) delete nextFile[k];
    onSavePhotographersStore({
      photographers: photographerStore.photographers.filter((p) => p.id !== id),
      folderOverrides: nextFolder,
      serialOverrides: nextSerial,
      fileOverrides: nextFile,
    });
  };

  const mainExposure = [
    exif?.shutter,
    exif?.aperture,
    exif?.iso ? `ISO ${exif.iso}` : undefined,
    exif?.focalLength,
  ]
    .filter(Boolean)
    .join(' · ');

  if (!showExif && !showCtv) return null;

  return (
    <aside className="w-[252px] shrink-0 bg-[#101014] border-l border-white/[0.08] flex flex-col overflow-y-auto text-[12.5px] text-zinc-200 select-none">
      {/* KHỐI 1 — THỢ / CTV CHỤP (chỉ hiện khi bật nút CTV) */}
      {showCtv && (
      <div className="p-3 border-b border-white/[0.08] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11.5px] font-extrabold tracking-wider text-zinc-400 uppercase inline-flex items-center gap-1.5">
            <User className="w-3.5 h-3.5 text-[#F05A1A]" />
            Thợ / CTV chụp
          </div>
          <button
            type="button"
            onClick={() => setManageOpen(true)}
            className="px-2 py-0.5 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/10 text-[11px] font-bold text-zinc-300 inline-flex items-center gap-1"
            title="Thêm / sửa / xóa danh sách Thợ / CTV của studio"
          >
            <Settings className="w-3 h-3 text-[#F05A1A]" /> Quản lý
          </button>
        </div>

        <div className="p-2.5 rounded-xl bg-[#16161b] border border-white/[0.08] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-[13px] text-white truncate">{photographer.name}</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400 shrink-0">
              {photographer.source === 'manual'
                ? 'Thủ công'
                : photographer.source === 'folder'
                ? 'Thư mục'
                : photographer.source === 'serial'
                ? 'Serial'
                : photographer.source === 'prefix'
                ? 'Tiền tố'
                : photographer.source === 'exif'
                ? 'EXIF'
                : 'Chưa gán'}
            </span>
          </div>

          {photographerStore.photographers.length > 0 && current && (
            <div className="space-y-1.5 pt-0.5">
              <select
                value={photographerStore.photographers.some((p) => p.id === photographer.key) ? photographer.key : ''}
                onChange={(e) => {
                  if (e.target.value) onAssignPhotographer(e.target.value, assignScope);
                }}
                className="w-full h-8 rounded-lg bg-[#101014] border border-white/10 px-2 text-[12px] font-semibold text-zinc-100 outline-none focus:border-[#F05A1A]"
              >
                <option value="" className="bg-[#121215]">— Chọn / Đổi nhanh CTV —</option>
                {photographerStore.photographers.map((p) => (
                  <option key={p.id} value={p.id} className="bg-[#121215]">
                    {p.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    ['folder', 'Thư mục'],
                    ['serial', 'Cùng máy'],
                    ['file', 'Ảnh này'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    disabled={k === 'serial' && !exif?.serialNumber}
                    onClick={() => setAssignScope(k)}
                    className={`h-6 rounded-md text-[10.5px] font-bold border transition disabled:opacity-35 ${
                      assignScope === k
                        ? 'bg-orange-500/20 border-orange-500/50 text-orange-200'
                        : 'bg-[#101014] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Thống kê CTV trong show */}
        {photographerStats.length > 0 && (
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-zinc-500">Thống kê CTV trong show</div>
            <div className="space-y-1 max-h-32 overflow-y-auto pr-0.5">
              {photographerStats.map((st) => {
                const pct = st.total > 0 ? Math.round((st.picked / st.total) * 100) : 0;
                return (
                  <div
                    key={st.key}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-[#16161b] text-[11.5px]"
                  >
                    <span className="truncate text-zinc-200 font-medium">{st.name}</span>
                    <span className="shrink-0 font-mono text-zinc-400">
                      <b className="text-orange-300">{st.picked}</b>/{st.total} ({pct}%)
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
      )}

      {/* KHỐI 2 — THÔNG SỐ CHỤP (EXIF) (chỉ hiện khi bật nút EXIF) */}
      {showExif && (
      <div className="p-3 space-y-2.5 flex-1">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11.5px] font-extrabold tracking-wider text-zinc-400 uppercase inline-flex items-center gap-1.5">
            <Camera className="w-3.5 h-3.5 text-[#F05A1A]" />
            Thông số chụp (EXIF)
          </div>
          {exifLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F05A1A]" />}
        </div>

        {current ? (
          <div className="space-y-1.5">
            {/* Dòng chính nổi bật — luôn gọn đúng 1 hàng duy nhất */}
            <div
              className="px-2 py-1.5 rounded-lg bg-[#18181c] border border-orange-500/30 text-[11px] font-extrabold text-orange-300 font-mono text-center whitespace-nowrap overflow-hidden text-ellipsis"
              title={mainExposure || ''}
            >
              {mainExposure || 'Đang đọc thông số...'}
            </div>

            <div className="space-y-1 text-[11.5px]">
              <InfoRow label="Giờ chụp" value={exif?.shotDateLabel || '—'} />
              <InfoRow label="White Balance" value={exif?.whiteBalance || '—'} />
              <InfoRow label="Flash" value={exif?.flash || '—'} />
              <InfoRow
                label="EV / Chế độ"
                value={[exif?.exposureBias, exif?.exposureProgram ? `Mode ${exif.exposureProgram}` : undefined].filter(Boolean).join(' · ') || '—'}
              />
              <InfoRow label="Máy ảnh" value={exif?.camera || '—'} />
              <InfoRow label="Ống kính" value={exif?.lens || '—'} />
              <InfoRow
                label="Kích thước"
                value={[
                  exif?.width && exif?.height ? `${exif.width}×${exif.height}px` : undefined,
                  formatBytes(exif?.sizeBytes || current.sizeBytes || 0),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              />
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
                <span className="text-zinc-500">Trạng thái .xmp</span>
                <span
                  className={`font-bold inline-flex items-center gap-1 ${
                    exif?.hasXmp ? 'text-emerald-400' : 'text-zinc-400'
                  }`}
                >
                  {exif?.hasXmp && <CheckCircle2 className="w-3.5 h-3.5" />}
                  {exif?.hasXmp ? 'Đã ghi .xmp' : 'Chưa ghi'}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="text-[12px] text-zinc-500">Chưa chọn ảnh</div>
        )}
      </div>
      )}

      {/* Popup Quản lý danh sách Thợ / CTV studio (lưu vào photographers.json) */}
      {manageOpen && (
        <div
          className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setManageOpen(false);
          }}
        >
          <div className="w-[92vw] max-w-[480px] rounded-2xl bg-[#121215] border border-white/12 overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-[#18181c] border-b border-white/10 flex items-center justify-between">
              <span className="text-sm font-extrabold text-white">Quản lý Thợ / CTV Studio</span>
              <button
                type="button"
                onClick={() => setManageOpen(false)}
                className="h-8 w-8 rounded-lg bg-[#121215] hover:bg-white/10 text-zinc-400 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="space-y-2 p-3 rounded-xl bg-[#18181c] border border-white/10">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Tên Thợ / CTV (vd: Nguyễn Văn Bình)"
                  className="w-full h-9 rounded-lg bg-[#121215] border border-white/10 px-3 text-xs text-white outline-none focus:border-[#F05A1A]"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={newPrefixes}
                    onChange={(e) => setNewPrefixes(e.target.value)}
                    placeholder="Tiền tố file (vd: AHT, BNM)"
                    className="h-9 rounded-lg bg-[#121215] border border-white/10 px-3 text-xs text-white outline-none focus:border-[#F05A1A]"
                  />
                  <input
                    type="text"
                    value={newSerials}
                    onChange={(e) => setNewSerials(e.target.value)}
                    placeholder="Serial máy (tùy chọn)"
                    className="h-9 rounded-lg bg-[#121215] border border-white/10 px-3 text-xs text-white outline-none focus:border-[#F05A1A]"
                  />
                </div>
                <button
                  type="button"
                  disabled={!newName.trim()}
                  onClick={handleAddPhotographer}
                  className="w-full h-9 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Thêm Thợ / CTV
                </button>
              </div>

              <div className="space-y-1.5 max-h-56 overflow-y-auto">
                {photographerStore.photographers.length === 0 ? (
                  <div className="text-center text-xs text-zinc-500 py-6">
                    Chưa có Thợ / CTV nào. Thêm tên + tiền tố file (vd AHT) để app tự nhận diện.
                  </div>
                ) : (
                  photographerStore.photographers.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#18181c] border border-white/[0.08]"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">{p.name}</div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          {[
                            p.prefixes.length ? `Tiền tố: ${p.prefixes.join(', ')}` : '',
                            p.serials.length ? `Serial: ${p.serials.join(', ')}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ') || 'Chọn thủ công / theo thư mục'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemovePhotographer(p.id)}
                        className="p-1.5 rounded-lg hover:bg-red-500/20 text-zinc-400 hover:text-red-300 shrink-0"
                        title="Xóa CTV"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <span className="text-zinc-500 shrink-0">{label}</span>
      <span className="text-zinc-100 font-medium text-right break-words min-w-0">{value}</span>
    </div>
  );
}
