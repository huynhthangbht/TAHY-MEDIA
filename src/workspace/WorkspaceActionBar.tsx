import { Check, Clock, CloudUpload, Eye, FolderOpen, Play, Plus, X, Zap } from 'lucide-react';
import type { CardMode } from '../components/columns/CardColumn';
import { baseNameOf, trimTrailingSeparators } from '../lib/paths';
import type { DriveCompressPreset, PackMode } from '../types/framebackup';
import type { CardTab, UploadPackChoice, WorkspaceStatus } from './shared';

const tabLetter = (i: number) => String.fromCharCode(65 + (i % 26));

export interface WorkspaceActionBarProps {
  tabs: CardTab[];
  activeTabId: string;
  tabStatuses: Record<string, WorkspaceStatus | undefined>;
  onSelectTab: (id: string) => void;
  onAddTab: () => void;
  onCloseTab: (id: string) => void;
  camFolder: string;
  onCamFolderChange: (value: string) => void;
  drive1View: string;
  d1SelectedCount: number;
  busy: boolean;
  isRunning: boolean;
  waitingSlot: boolean;
  watching: boolean;
  cardMode: CardMode;
  includeDrive2: boolean;
  onToggleIncludeDrive2: () => void;
  copyingCardToD1: boolean;
  autoUploadAfterD1: boolean;
  onToggleAutoUploadAfterD1: () => void;
  uploadPack: UploadPackChoice;
  onUploadPackChange: (v: UploadPackChoice) => void;
  driveCompressPreset?: DriveCompressPreset;
  onDriveCompressPresetChange?: (v: DriveCompressPreset) => void;
  packMode: PackMode;
  packOutputDir: string;
  onPackOutputDirChange: (dir: string) => void;
  deletePackAfterUpload: boolean;
  onDeletePackAfterUploadChange: (v: boolean) => void;
  queueCount: number;
  onAddToQueue: () => void;
  onCreateShowStructure: () => void;
  onEditShowStructure: () => void;
  onOpenProTools?: () => void;
  autoSafeEject?: boolean;
  onToggleAutoSafeEject?: () => void;
  onUploadOnly: () => void;
  onTriggerWatchNow: () => void;
  onRunFullPipeline: () => void;
  /** true khi đang ở tab DRIVE: đổi Thẻ A/B -> Ổ 1/2/3..., đổi nút Ổ 1 ➔ Drive -> Ổ ➔ Drive, ẩn Ổ 2 & CHẠY CẢ CHUỖI. */
  isDriveMode?: boolean;
}

/** Dòng 2 gọn (flex-nowrap): [Thẻ A | +] — [Có nén | Không nén] [Ổ 1 ➔ Drive] [• Ổ 2] [▶ CHẠY CẢ CHUỖI]. */
export function WorkspaceActionBar(p: WorkspaceActionBarProps) {
  return (
    <div className="h-13 py-1.5 bg-[#0e0e11] border-b border-white/[0.08] px-3.5 flex items-center gap-2.5 flex-nowrap shrink-0">
      {/* Trái: Tab thẻ lớn (`h-10`, `px-4`, nút `+` vuông `w-10 h-10`) — v2.5.20: Ẩn hẳn ở tab DRIVE vì 2 khung đã có bộ chọn ổ riêng */}
      {!p.isDriveMode && (
      <div className="flex items-center gap-2.5 shrink-0">
        {p.tabs.map((t, i) => {
          const st = p.tabStatuses[t.id];
          const isActive = t.id === p.activeTabId;
          const dotCls = st?.running
            ? 'bg-orange-400 animate-pulse'
            : st?.watching
            ? 'bg-amber-300 animate-pulse'
            : st?.verdict === 'ok'
            ? 'bg-emerald-400'
            : st?.verdict === 'warn'
            ? 'bg-red-400'
            : 'bg-zinc-600';
          const canClose = p.tabs.length > 1 && !st?.running && !st?.watching;
          const tabDisplay = `Thẻ ${tabLetter(i)}`;
          return (
            <div
              key={t.id}
              role="tab"
              aria-selected={isActive}
              onClick={() => p.onSelectTab(t.id)}
              title={t.camFolder ? `${tabDisplay} · ${t.camFolder}` : tabDisplay}
              className={`group h-10 inline-flex items-center gap-2 px-4 rounded-xl border text-sm font-bold cursor-pointer transition whitespace-nowrap ${
                isActive
                  ? 'bg-[#18181c] border-orange-500/55 text-white'
                  : 'bg-[#121215] border-white/[0.08] text-zinc-400 hover:text-white hover:bg-[#18181c]'
              }`}
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${dotCls}`} />
              <span>{tabDisplay}</span>
              {canClose && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    p.onCloseTab(t.id);
                  }}
                  className="p-0.5 rounded text-zinc-500 hover:text-white hover:bg-white/10"
                  title="Đóng thẻ này"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
        <button
          type="button"
          onClick={p.onAddTab}
          className="h-10 w-10 inline-flex items-center justify-center rounded-xl border border-dashed border-white/[0.15] hover:border-orange-500/60 text-zinc-300 hover:text-white text-lg transition shrink-0"
          title="Thêm tab thẻ nhớ khác (chạy song song)"
        >
          <Plus className="w-5 h-5" />
        </button>
      </div>
      )}

      <span className="flex-1 min-w-[8px]" />

      {/* Phải: Phóng to đồng bộ h-10, rounded-xl, text-sm font-bold, px-4, gap-2.5 */}
      <div
        className="h-10 inline-flex items-center rounded-xl overflow-hidden border border-white/[0.08] bg-[#18181c] text-sm shrink-0"
        title="Chọn chế độ đóng gói khi upload Google Drive"
      >
        {(['pack', 'none'] as const).map((v) => (
          <button
            key={v}
            onClick={() => p.onUploadPackChange(v)}
            className={`h-full px-4 font-bold transition whitespace-nowrap ${
              p.uploadPack === v
                ? 'bg-[#F05A1A] text-white'
                : 'text-zinc-400 hover:text-white hover:bg-white/5'
            } ${v === 'none' ? 'border-l border-white/[0.08]' : ''}`}
          >
            {v === 'pack' ? 'Có nén' : 'Không nén'}
          </button>
        ))}
      </div>

      {p.isDriveMode && p.uploadPack === 'pack' && p.onDriveCompressPresetChange && (
        <select
          disabled={p.busy}
          value={p.driveCompressPreset || 'photo-4k'}
          onChange={(e) => p.onDriveCompressPresetChange?.(e.target.value as DriveCompressPreset)}
          title="Chọn mức nén thực tế trước khi đẩy lên Google Drive (không đụng file gốc trên máy Mac)"
          className="h-10 rounded-xl border border-orange-500/40 bg-[#18181c] px-3 text-xs font-bold text-orange-200 outline-none cursor-pointer disabled:opacity-50 shrink-0"
        >
          <option value="photo-4k" className="bg-[#121215] text-zinc-100">Ảnh 4K nét (3840px · 82%)</option>
          <option value="photo-2k" className="bg-[#121215] text-zinc-100">Ảnh Web nhẹ (2048px · 80%)</option>
          <option value="photo-orig" className="bg-[#121215] text-zinc-100">Ảnh Gốc nén JPEG (100% pixel · 78%)</option>
          <option value="photo-video" className="bg-[#121215] text-zinc-100">Ảnh 4K + Video 1080p (H.264)</option>
          <option value="archive" className="bg-[#121215] text-zinc-100">Gom file nén .7z (Archive)</option>
        </select>
      )}

      {p.uploadPack === 'pack' &&
        (!p.isDriveMode ? p.packMode !== 'none' : p.driveCompressPreset === 'archive') && (
        <div className="h-10 inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#18181c] px-3 text-xs shrink-0">
          <button
            type="button"
            disabled={p.busy}
            onClick={async () => {
              const picked = await window.frameBackup?.pickDirectory('Chọn thư mục lưu file nén (.zip / .7z)');
              if (picked) p.onPackOutputDirChange(picked);
            }}
            className="inline-flex items-center gap-1.5 text-zinc-200 hover:text-white font-semibold disabled:opacity-50 whitespace-nowrap"
            title={p.packOutputDir ? `Nơi lưu file nén: ${p.packOutputDir}` : 'Chọn nơi lưu file nén (mặc định: tạm)'}
          >
            <FolderOpen className="w-3.5 h-3.5 text-orange-400" />
            <span className="max-w-[96px] truncate">
              {p.packOutputDir ? baseNameOf(trimTrailingSeparators(p.packOutputDir)) ?? 'Lưu nén' : 'Lưu nén'}
            </span>
          </button>
          {p.packOutputDir && (
            <>
              <button
                type="button"
                disabled={p.busy}
                onClick={() => p.onPackOutputDirChange('')}
                className="text-zinc-400 hover:text-red-300"
                title="Đặt lại về thư mục tạm mặc định"
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <label
                className="inline-flex items-center gap-1 pl-1.5 border-l border-white/[0.08] text-zinc-300 cursor-pointer select-none whitespace-nowrap"
                title="Upload Drive xong tự xóa file nén"
              >
                <input
                  type="checkbox"
                  disabled={p.busy}
                  checked={p.deletePackAfterUpload}
                  onChange={(e) => p.onDeletePackAfterUploadChange(e.target.checked)}
                  className="accent-orange-500 w-3.5 h-3.5"
                />
                <span>Xóa sau</span>
              </label>
            </>
          )}
        </div>
      )}

      {/* Nút chính (Primary cam TAHY): Ổ 1 ➔ Drive (COPY) hoặc Ổ ➔ Drive (DRIVE) */}
      {p.copyingCardToD1 ? (
        <button
          onClick={p.onToggleAutoUploadAfterD1}
          className={`h-10 inline-flex items-center gap-2 px-4 rounded-xl border font-bold text-sm transition whitespace-nowrap shrink-0 ${
            p.autoUploadAfterD1
              ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400/70 text-white'
              : 'bg-orange-500/20 hover:bg-orange-500/30 border-orange-400/60 text-orange-200'
          }`}
        >
          {p.autoUploadAfterD1 ? <><Check className="w-4 h-4" /> Xong Ổ 1 ➔ Drive</> : <><Clock className="w-4 h-4" /> Hẹn Up Drive</>}
        </button>
      ) : (
        <button
          disabled={p.busy}
          onClick={p.onUploadOnly}
          className="h-10 inline-flex items-center gap-2 px-4 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-50 border border-orange-400/50 text-white font-bold text-sm shadow-md shadow-orange-950/50 transition whitespace-nowrap shrink-0"
          title={
            p.d1SelectedCount > 0
              ? `Chỉ upload ${p.d1SelectedCount} mục đang chọn lên Google Drive`
              : `Upload cả thư mục đang mở lên Google Drive`
          }
        >
          <CloudUpload className="w-4 h-4" />{' '}
          {p.isDriveMode
            ? p.d1SelectedCount > 0
              ? `Ổ ➔ Drive (${p.d1SelectedCount})`
              : 'Ổ ➔ Drive'
            : p.d1SelectedCount > 0
            ? `Ổ 1 ➔ Drive (${p.d1SelectedCount})`
            : 'Ổ 1 ➔ Drive'}
        </button>
      )}

      {/* Nút phụ: [• Ổ 2] + ▶ CHẠY CẢ CHUỖI (chỉ hiện ở tab COPY, ẩn hoàn toàn ở tab DRIVE) */}
      {!p.isDriveMode && (p.watching ? (
        <button
          onClick={p.onTriggerWatchNow}
          className="h-10 inline-flex items-center gap-2 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-amber-950 font-extrabold text-sm transition whitespace-nowrap shrink-0"
        >
          <Zap className="w-4 h-4 fill-current" /> CHẠY NGAY
        </button>
      ) : (
        <div className="inline-flex items-center gap-2.5 shrink-0">
          {p.cardMode !== 'watch' && (
            <button
              type="button"
              disabled={p.busy}
              onClick={p.onToggleIncludeDrive2}
              className={`h-10 inline-flex items-center gap-2 px-4 rounded-xl border text-sm font-bold transition disabled:opacity-50 whitespace-nowrap ${
                p.includeDrive2
                  ? 'bg-orange-500/15 border-orange-500/55 text-orange-200 hover:bg-orange-500/25'
                  : 'bg-[#18181c] border-white/[0.08] text-zinc-400 hover:text-white'
              }`}
              title={p.includeDrive2 ? 'Đang hiện Cột 3 (Ổ 2) — bấm để ẩn hoàn toàn' : 'Đang ẩn Cột 3 (Ổ 2) — bấm để bật (Cmd/Ctrl+2)'}
            >
              <span className={`w-2 h-2 rounded-full ${p.includeDrive2 ? 'bg-[#F05A1A]' : 'bg-zinc-600'}`} />
              Ổ 2
            </button>
          )}
          <button
            disabled={p.busy}
            onClick={p.onRunFullPipeline}
            className="h-10 inline-flex items-center gap-2 px-4 rounded-xl bg-[#18181c] hover:bg-white/[0.1] disabled:opacity-50 border border-white/[0.12] text-zinc-100 font-bold text-sm transition whitespace-nowrap"
            title={
              p.includeDrive2
                ? 'Chạy tự động trọn gói: Thẻ nhớ ➔ Ổ 1 ➔ Ổ 2 ➔ Google Drive'
                : 'Chạy 1-click: Thẻ nhớ ➔ Ổ 1 ➔ Google Drive (bỏ qua Ổ 2)'
            }
          >
            {p.cardMode === 'watch' ? <Eye className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current text-orange-400" />}
            {p.waitingSlot
              ? 'CHỜ LƯỢT...'
              : p.isRunning
              ? 'ĐANG CHẠY...'
              : p.cardMode === 'watch'
              ? 'CANH Ổ 1'
              : 'CHẠY CẢ CHUỖI'}
          </button>
        </div>
      ))}
    </div>
  );
}
