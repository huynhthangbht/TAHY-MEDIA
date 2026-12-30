import { useEffect, useState } from 'react';
import { formatBytes, type DriveConflictAction, type DriveConflictItem, type DriveConflictResolution } from '../types/framebackup';

export interface DriveConflictPromptState {
  conflicts: DriveConflictItem[];
  index: number;
  perKey: Record<string, DriveConflictAction>;
  resolve: (res: DriveConflictResolution | null) => void;
}

interface Props {
  prompt: DriveConflictPromptState | null;
  onDecide: (action: DriveConflictAction, applyToAll: boolean) => void;
}

/**
 * Hộp thoại xác nhận xử lý trùng tên file / thư mục trên Google Drive (Obsidian Black + TAHY Orange).
 * Dùng chung cho cả Mac → Drive và Drive ↔ Drive.
 */
export function DriveConflictModal({ prompt, onDecide }: Props) {
  const [applyToAll, setApplyToAll] = useState(true);

  useEffect(() => {
    if (prompt) setApplyToAll(true);
  }, [prompt?.conflicts]);

  if (!prompt || prompt.index >= prompt.conflicts.length) return null;

  const current = prompt.conflicts[prompt.index];
  const remaining = prompt.conflicts.length - prompt.index;
  const othersCount = remaining - 1;

  return (
    <div className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-white/[0.12] bg-[#121215] shadow-2xl shadow-black/90 overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#18181c] border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-[#F05A1A]/20 border border-[#F05A1A]/45 flex items-center justify-center text-base shrink-0">
              ⚠️
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-white truncate">Phát hiện trùng tên trên Google Drive</h3>
              <p className="text-[11px] text-zinc-400">
                {remaining > 1
                  ? `Mục ${prompt.index + 1} / ${prompt.conflicts.length} mục bị trùng trong thư mục đích`
                  : '1 mục bị trùng trong thư mục đích'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onDecide('cancel', true)}
            className="w-7 h-7 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] text-zinc-400 hover:text-white text-xs font-bold transition"
            title="Hủy toàn bộ"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          <div className="p-3.5 rounded-xl bg-[#09090b] border border-white/[0.08] space-y-1.5">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <span>{current.isFolder ? '📁' : '📄'}</span>
              <span className="truncate" title={current.name}>
                {current.name}
              </span>
              {!current.isFolder && typeof current.existingSizeBytes === 'number' && current.existingSizeBytes > 0 && (
                <span className="ml-auto text-[11px] font-mono text-zinc-400 shrink-0">
                  {formatBytes(current.existingSizeBytes)}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              <strong className="text-orange-300">{current.name}</strong>
              {othersCount > 0 ? (
                <>
                  {' '}
                  và <strong className="text-white">{othersCount} mục khác</strong>
                </>
              ) : null}{' '}
              đã tồn tại trong thư mục này trên Google Drive.
            </p>
            {current.relativePath && (
              <p className="text-[11px] text-zinc-500 truncate">Thư mục con: {current.relativePath}</p>
            )}
          </div>

          {remaining > 1 && (
            <label className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#18181c] border border-white/[0.08] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyToAll}
                onChange={(e) => setApplyToAll(e.target.checked)}
                className="w-4 h-4 accent-[#F05A1A] rounded cursor-pointer"
              />
              <span className="text-xs font-semibold text-zinc-200">
                Áp dụng lựa chọn này cho tất cả <strong className="text-orange-300">{remaining}</strong> mục bị trùng còn lại
              </span>
            </label>
          )}

          {/* 4 Action Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onDecide('replace', applyToAll)}
              className="px-3.5 py-2.5 rounded-xl bg-[#F05A1A] hover:bg-orange-500 border border-orange-400 text-white text-left transition shadow-md shadow-orange-950/50"
            >
              <div className="text-xs font-extrabold">🔄 Ghi đè (Replace)</div>
              <div className="text-[10.5px] text-orange-100/90 mt-0.5">
                {current.isFolder
                  ? 'Gộp vào đúng thư mục cũ, không tạo trùng'
                  : 'Cập nhật đè vào đúng file cũ (giữ nguyên link)'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onDecide('keep-both', applyToAll)}
              className="px-3.5 py-2.5 rounded-xl bg-[#18181c] hover:bg-white/[0.09] border border-white/[0.12] text-zinc-100 text-left transition"
            >
              <div className="text-xs font-extrabold">📑 Giữ cả hai (Keep Both)</div>
              <div className="text-[10.5px] text-zinc-400 mt-0.5">
                Tự đổi tên bản mới thành (1), (2)...
              </div>
            </button>

            <button
              type="button"
              onClick={() => onDecide('skip', applyToAll)}
              className="px-3.5 py-2.5 rounded-xl bg-[#18181c] hover:bg-white/[0.09] border border-white/[0.1] text-zinc-200 text-left transition"
            >
              <div className="text-xs font-extrabold">⏭ Bỏ qua (Skip)</div>
              <div className="text-[10.5px] text-zinc-400 mt-0.5">
                Giữ nguyên file cũ, chỉ up file chưa có
              </div>
            </button>

            <button
              type="button"
              onClick={() => onDecide('cancel', true)}
              className="px-3.5 py-2.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-red-200 text-left transition"
            >
              <div className="text-xs font-extrabold">✕ Hủy toàn bộ (Cancel)</div>
              <div className="text-[10.5px] text-red-300/80 mt-0.5">
                Dừng ngay đợt tải lên này
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Helper quản lý trạng thái hộp thoại xử lý trùng tên Google Drive theo kiểu Promise (await).
 * Trả về `null` nếu người dùng bấm "Hủy toàn bộ".
 */
export function useDriveConflictPrompt() {
  const [prompt, setPrompt] = useState<DriveConflictPromptState | null>(null);

  const askConflicts = (conflicts: DriveConflictItem[]): Promise<DriveConflictResolution | null> => {
    if (!conflicts.length) return Promise.resolve({});
    return new Promise<DriveConflictResolution | null>((resolve) => {
      setPrompt({
        conflicts,
        index: 0,
        perKey: {},
        resolve,
      });
    });
  };

  const handleDecide = (action: DriveConflictAction, applyToAll: boolean) => {
    setPrompt((prev) => {
      if (!prev) return null;
      if (action === 'cancel') {
        prev.resolve(null);
        return null;
      }
      const cur = prev.conflicts[prev.index];
      const nextPerKey = { ...prev.perKey, [cur.key]: action };
      if (applyToAll || prev.index + 1 >= prev.conflicts.length) {
        const res: DriveConflictResolution = {
          perKey: nextPerKey,
          defaultAction: applyToAll ? action : undefined,
        };
        prev.resolve(res);
        return null;
      }
      return {
        ...prev,
        index: prev.index + 1,
        perKey: nextPerKey,
      };
    });
  };

  return { driveConflictPrompt: prompt, askDriveConflicts: askConflicts, handleDriveConflictDecide: handleDecide };
}
