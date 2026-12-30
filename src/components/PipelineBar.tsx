import { ChevronDown, ChevronUp, FolderOpen, Pause, Square, Terminal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useProgress, type ProgressStore } from '../lib/progressStore';
import { formatEta } from '../lib/time';
import {
  formatBytes,
  type CopyProgressEvent,
  type DriveUploadProgressEvent,
  type PackageProgressEvent,
} from '../types/framebackup';
import { TransferRouteInfo, type TransferRouteData } from './TransferRouteInfo';

export interface ActivityLogEntry {
  id: number;
  time: string;
  text: string;
  level: 'info' | 'success' | 'warn' | 'error';
}

interface PipelineBarProps {
  projectName: string;
  heightPx: number;
  progress: ProgressStore;
  activityLogs: ActivityLogEntry[];
  isRunning: boolean;
  /** v2.1.1: Ẩn hoàn toàn khung tiến trình Ổ 2 (Backup) khi công tắc Ổ 2 đang tắt. */
  includeDrive2?: boolean;
  queueCount?: number;
  onCancel: () => void;
  onPauseDriveUpload?: () => void;
  /** v1.4.0: cho phép CardWorkspace biết thanh tiến trình đang thu gọn dạng pill hay đang mở rộng. */
  onCollapsedChange?: (collapsed: boolean) => void;
  /** v1.8.2: Thư mục vừa copy xong trên Ổ 1 / Ổ 2 để hiện nút Mở Finder nhanh. */
  lastCopiedDrive1Dir?: string;
  lastCopiedDrive2Dir?: string;
  /** v1.8.2: Tuyến Từ → Đến của tác vụ Google Drive đang chạy hoặc vừa xong. */
  activeDriveRoute?: TransferRouteData | null;
}

type AnyStepStatus =
  | CopyProgressEvent['status']
  | PackageProgressEvent['status']
  | DriveUploadProgressEvent['status']
  | undefined;

function getStatusColor(status?: AnyStepStatus) {
  if (status === 'completed') return 'text-emerald-400';
  if (status === 'paused') return 'text-amber-400';
  if (status === 'error' || status === 'cancelled') return 'text-red-400';
  if (
    status === 'copying' ||
    status === 'verifying' ||
    status === 'scanning' ||
    status === 'packing' ||
    status === 'preparing' ||
    status === 'uploading'
  ) {
    return 'text-orange-400';
  }
  return 'text-teal-200/60';
}

function getStepLabel(p: { status: string; percent: number } | null, fallback: string): string {
  if (!p) return fallback;
  if (p.status === 'completed') return '100%';
  if (p.status === 'paused') return 'Tạm dừng';
  if (p.status === 'cancelled') return 'Đã hủy';
  if (p.status === 'error') return 'Lỗi';
  return `${p.percent}%`;
}

function isStepBusyOrAlert(status?: AnyStepStatus): boolean {
  return (
    status === 'scanning' ||
    status === 'copying' ||
    status === 'verifying' ||
    status === 'packing' ||
    status === 'preparing' ||
    status === 'uploading' ||
    status === 'paused' ||
    status === 'error'
  );
}

function StatusChip({
  label,
  status,
  percent,
  fallback,
}: {
  label: string;
  status?: AnyStepStatus;
  percent: number;
  fallback: string;
}) {
  const dotCls =
    status === 'completed'
      ? 'bg-emerald-400'
      : status === 'error' || status === 'cancelled'
      ? 'bg-red-400'
      : status === 'paused'
      ? 'bg-amber-400'
      : status && isStepBusyOrAlert(status)
      ? 'bg-orange-400 animate-pulse'
      : 'bg-teal-500/40';
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#18181c] border border-white/[0.08] text-[11px] font-semibold text-zinc-200 whitespace-nowrap">
      <span className={`w-1.5 h-1.5 rounded-full ${dotCls}`} />
      <span>{label}</span>
      <span className={`font-mono ${getStatusColor(status)}`}>{getStepLabel(status ? { status, percent } : null, fallback)}</span>
    </span>
  );
}

function TransferMetricsCard({
  title,
  fallbackStatus,
  idleHint,
  status,
  percent,
  speedMBs,
  doneBytes,
  totalBytes,
  doneFiles,
  totalFiles,
  currentFile,
  accent,
}: {
  title: string;
  fallbackStatus: string;
  idleHint: string;
  status?: CopyProgressEvent['status'] | DriveUploadProgressEvent['status'];
  percent: number;
  speedMBs: number;
  doneBytes: number;
  totalBytes: number;
  doneFiles: number;
  totalFiles: number;
  currentFile?: string;
  accent: 'blue' | 'emerald' | 'orange';
}) {
  const isActive = status !== undefined && ['scanning', 'copying', 'verifying', 'preparing', 'uploading'].includes(status);
  const borderCls =
    status === 'completed'
      ? 'border-emerald-500/50 bg-emerald-950/15'
      : status === 'paused'
      ? 'border-amber-500/60 bg-amber-950/15'
      : status === 'error'
      ? 'border-red-500/60 bg-red-950/15'
      : isActive
      ? accent === 'blue'
        ? 'border-teal-400 bg-teal-950/25'
        : accent === 'emerald'
        ? 'border-emerald-400 bg-emerald-950/20'
        : 'border-orange-500 bg-orange-950/25'
      : 'border-[#1e3a40]';

  const barColor =
    status === 'completed'
      ? 'bg-emerald-500'
      : status === 'paused'
      ? 'bg-amber-500'
      : status === 'error'
      ? 'bg-red-500'
      : accent === 'blue'
      ? 'bg-teal-400'
      : accent === 'emerald'
      ? 'bg-emerald-500'
      : 'bg-orange-500';

  const speedTextColor =
    accent === 'blue' ? 'text-teal-300' : accent === 'emerald' ? 'text-emerald-300' : 'text-orange-300';

  const eta = isActive ? formatEta(Math.max(0, totalBytes - doneBytes), speedMBs) : '';
  const showBytes = totalBytes > 0;
  const showSpeed = speedMBs > 0 && (isActive || status === 'completed');

  return (
    <div className={`bg-[#18181c] border rounded-xl px-3.5 py-2.5 flex flex-col gap-1.5 ${borderCls}`}>
      <div className="flex justify-between items-baseline gap-2">
        <span className="text-[12.5px] font-bold text-zinc-100 truncate">{title}</span>
        <div className="flex items-baseline gap-2 shrink-0 tabular-nums">
          {showSpeed && (
            <span className={`text-[14.5px] font-extrabold font-mono ${speedTextColor}`}>
              {speedMBs.toFixed(1)} MB/s
            </span>
          )}
          <span className={`text-lg font-extrabold ${getStatusColor(status)}`}>
            {getStepLabel(status ? { status, percent } : null, fallbackStatus)}
          </span>
        </div>
      </div>

      <div className="h-2 bg-[#12272b] rounded-full overflow-hidden">
        <div
          className={`h-full origin-left transition-transform duration-200 ease-out will-change-transform ${barColor}`}
          style={{ transform: `scaleX(${Math.min(100, Math.max(0, percent)) / 100})` }}
        />
      </div>

      <div className="flex items-center justify-between text-[11px] gap-2 min-w-0">
        <span className="truncate text-teal-200/70" title={currentFile}>
          {currentFile || idleHint}
        </span>
        {status && (
          <span className="shrink-0 font-mono font-semibold text-zinc-200 tabular-nums">
            {showBytes ? `${formatBytes(doneBytes)} / ${formatBytes(totalBytes)}` : `${doneFiles}/${totalFiles}`}
          </span>
        )}
      </div>

      {(eta || (status && showBytes)) && (
        <div className="flex items-center justify-between text-[10.5px] text-teal-200/65 gap-2 tabular-nums">
          <span className="font-mono">{totalFiles > 0 ? `${doneFiles}/${totalFiles} file` : ''}</span>
          {eta && <span className={`font-semibold ${speedTextColor}`}>{eta}</span>}
        </div>
      )}
    </div>
  );
}

/** Thanh tiến trình thông minh: tự thu gọn còn 1 dòng mỏng 36px khi rảnh, tự bung full 4 card khi chạy/có lỗi. */
export function PipelineBar({
  projectName,
  heightPx,
  progress,
  activityLogs,
  isRunning,
  includeDrive2 = true,
  queueCount = 0,
  onCancel,
  onPauseDriveUpload,
  onCollapsedChange,
  lastCopiedDrive1Dir,
  lastCopiedDrive2Dir,
  activeDriveRoute,
}: PipelineBarProps) {
  const [manualExpand, setManualExpand] = useState(false);
  const { step1: step1Progress, step2: step2Progress, step3: step3Progress, step4: step4Progress, watch: watchStatus } =
    useProgress(progress);

  const hasActiveOrAlert =
    isRunning ||
    queueCount > 0 ||
    isStepBusyOrAlert(step1Progress?.status) ||
    isStepBusyOrAlert(step2Progress?.status) ||
    isStepBusyOrAlert(step3Progress?.status) ||
    isStepBusyOrAlert(step4Progress?.status) ||
    Boolean(watchStatus && watchStatus.state !== 'idle');

  const isCollapsed = !hasActiveOrAlert && !manualExpand;
  useEffect(() => {
    onCollapsedChange?.(isCollapsed);
  }, [isCollapsed, onCollapsedChange]);
  const showLogPane = !isCollapsed && heightPx >= 235;

  if (isCollapsed) {
    return (
      <div className="shrink-0 py-1.5 flex items-center justify-center pointer-events-none">
        <div
          onClick={() => setManualExpand(true)}
          className="pointer-events-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#121215]/95 backdrop-blur-md border border-white/10 shadow-xl shadow-black/60 cursor-pointer hover:border-orange-500/40 transition"
          title="Bấm để mở rộng thanh tiến trình & Live Log"
        >
          <StatusChip label="① Thẻ→Ổ 1" status={step1Progress?.status} percent={step1Progress?.percent ?? 0} fallback="Sẵn sàng" />
          {includeDrive2 && (
            <StatusChip label="② Ổ 2" status={step2Progress?.status} percent={step2Progress?.percent ?? 0} fallback="Chờ" />
          )}
          <StatusChip label="③ Đóng gói" status={step3Progress?.status} percent={step3Progress?.percent ?? 0} fallback="Chờ" />
          <StatusChip label="④ Drive" status={step4Progress?.status} percent={step4Progress?.percent ?? 0} fallback="Chờ" />
          {lastCopiedDrive1Dir && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void window.frameBackup?.openPath(lastCopiedDrive1Dir);
              }}
              title={`Mở thư mục Ổ 1 vừa copy trên Finder: ${lastCopiedDrive1Dir}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#18181c] hover:bg-[#F05A1A]/20 border border-white/[0.12] hover:border-[#F05A1A]/50 text-[10.5px] font-bold text-orange-200 whitespace-nowrap transition"
            >
              <FolderOpen className="w-3 h-3 text-[#F05A1A]" /> Mở Ổ 1 trên Finder
            </button>
          )}
          {includeDrive2 && lastCopiedDrive2Dir && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void window.frameBackup?.openPath(lastCopiedDrive2Dir);
              }}
              title={`Mở thư mục Ổ 2 vừa copy trên Finder: ${lastCopiedDrive2Dir}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#18181c] hover:bg-emerald-500/20 border border-white/[0.12] hover:border-emerald-500/50 text-[10.5px] font-bold text-emerald-200 whitespace-nowrap transition"
            >
              <FolderOpen className="w-3 h-3 text-emerald-400" /> Mở Ổ 2 trên Finder
            </button>
          )}
          {activeDriveRoute?.toDriveLink && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void window.frameBackup?.openExternalUrl(activeDriveRoute.toDriveLink!);
              }}
              title={`Mở thư mục Drive đích: ${activeDriveRoute.toText}`}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F05A1A]/20 hover:bg-[#F05A1A]/35 border border-[#F05A1A]/50 text-[10.5px] font-bold text-orange-100 whitespace-nowrap transition"
            >
              ↗ Mở Drive
            </button>
          )}
          <span className="w-px h-3.5 bg-white/10 mx-0.5" />
          <button
            type="button"
            className="inline-flex items-center gap-1 px-1.5 text-[10.5px] font-semibold text-zinc-300 hover:text-white whitespace-nowrap"
          >
            <ChevronUp className="w-3.5 h-3.5" /> Mở rộng
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{ height: `${heightPx}px` }}
      className="bg-[#121215] border-t border-white/[0.08] px-4 py-2.5 flex flex-col gap-2.5 shrink-0 overflow-hidden"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0 text-[12.5px]">
          <span className="font-bold text-zinc-100 shrink-0">Tiến trình 4 cột:</span>
          <span className="text-teal-300 font-semibold truncate">{projectName}</span>
          {queueCount > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-orange-500/20 border border-orange-500/50 text-orange-200 text-[11px] font-bold shrink-0">
              +{queueCount} trong hàng đợi
            </span>
          )}
          {watchStatus && watchStatus.state !== 'idle' && (
            <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-medium truncate">
              👁 {watchStatus.message}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {lastCopiedDrive1Dir && (
            <button
              type="button"
              onClick={() => void window.frameBackup?.openPath(lastCopiedDrive1Dir)}
              title={`Mở thư mục Ổ 1 vừa copy trên Finder: ${lastCopiedDrive1Dir}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#18181c] hover:bg-[#F05A1A]/20 border border-white/[0.12] hover:border-[#F05A1A]/50 text-orange-200 text-[11px] font-bold transition"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#F05A1A]" /> Mở Ổ 1 trên Finder
            </button>
          )}
          {includeDrive2 && lastCopiedDrive2Dir && (
            <button
              type="button"
              onClick={() => void window.frameBackup?.openPath(lastCopiedDrive2Dir)}
              title={`Mở thư mục Ổ 2 vừa copy trên Finder: ${lastCopiedDrive2Dir}`}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#18181c] hover:bg-emerald-500/20 border border-white/[0.12] hover:border-emerald-500/50 text-emerald-200 text-[11px] font-bold transition"
            >
              <FolderOpen className="w-3.5 h-3.5 text-emerald-400" /> Mở Ổ 2 trên Finder
            </button>
          )}
          {!hasActiveOrAlert && (
            <button
              type="button"
              onClick={() => setManualExpand(false)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#12272b] hover:bg-[#19383e] border border-[#1e3a40] text-teal-100 text-[11px] font-semibold transition"
              title="Thu gọn còn 1 dòng mỏng"
            >
              <ChevronDown className="w-3.5 h-3.5" /> Thu gọn
            </button>
          )}
          {isRunning && onPauseDriveUpload && step4Progress?.status === 'uploading' && (
            <button
              onClick={onPauseDriveUpload}
              title="Tạm dừng upload Google Drive (phiên đã được lưu — bấm Up lại để tiếp tục đúng đoạn dở)"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 border border-amber-400 text-white text-xs font-extrabold shadow-lg transition"
            >
              <Pause className="w-3.5 h-3.5" /> Tạm dừng
            </button>
          )}
          {isRunning && (
            <button
              onClick={onCancel}
              title="Dừng ngay toàn bộ tiến trình đang chạy của thẻ này"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 border border-red-400 text-white text-xs font-extrabold shadow-lg shadow-red-950/60 transition"
            >
              <Square className="w-3.5 h-3.5 fill-current" /> Dừng khẩn cấp
            </button>
          )}
        </div>
      </div>

      {/* Tuyến Từ → Đến của tác vụ Google Drive (đang chạy hoặc vừa hoàn tất) */}
      {activeDriveRoute && (
        <TransferRouteInfo route={activeDriveRoute} compact className="shrink-0" />
      )}

      {/* Status Cards (tự ẩn hoàn toàn khung Ổ 2 Backup khi công tắc Ổ 2 đang TẮT) */}
      <div className={`grid grid-cols-2 ${includeDrive2 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-2.5 shrink-0`}>
        <TransferMetricsCard
          title="① Thẻ nhớ ➔ Ổ 1"
          fallbackStatus="Sẵn sàng"
          idleHint="Ingest + Date Guard + XXHash64"
          status={step1Progress?.status}
          percent={step1Progress?.percent ?? 0}
          speedMBs={step1Progress?.speedMBs ?? 0}
          doneBytes={step1Progress?.bytesCopied ?? 0}
          totalBytes={step1Progress?.totalBytes ?? 0}
          doneFiles={step1Progress?.verifiedFiles ?? 0}
          totalFiles={step1Progress?.totalFiles ?? 0}
          currentFile={step1Progress?.currentFile}
          accent="blue"
        />

        {includeDrive2 && (
          <TransferMetricsCard
            title="② Ổ 1 ➔ Ổ 2 (Backup)"
            fallbackStatus="Chờ"
            idleHint="Mirror 1:1 & Verify XXHash64"
            status={step2Progress?.status}
            percent={step2Progress?.percent ?? 0}
            speedMBs={step2Progress?.speedMBs ?? 0}
            doneBytes={step2Progress?.bytesCopied ?? 0}
            totalBytes={step2Progress?.totalBytes ?? 0}
            doneFiles={step2Progress?.verifiedFiles ?? 0}
            totalFiles={step2Progress?.totalFiles ?? 0}
            currentFile={step2Progress?.currentFile}
            accent="emerald"
          />
        )}

        {/* Step 3 */}
        <div
          className={`bg-[#0c1b1e] border rounded-xl px-3.5 py-2.5 flex flex-col gap-1.5 ${
            step3Progress?.status === 'completed'
              ? 'border-emerald-500/50 bg-emerald-950/15'
              : step3Progress?.status === 'error'
              ? 'border-red-500/70 bg-red-950/20'
              : step3Progress && ['scanning', 'packing'].includes(step3Progress.status)
              ? 'border-amber-400 bg-amber-950/15'
              : 'border-[#1e3a40]'
          }`}
        >
          <div className="flex justify-between items-baseline gap-2">
            <span className="text-[12.5px] font-bold text-zinc-100 truncate">③ Đóng gói & Thumbnail</span>
            <span className={`text-lg font-extrabold tabular-nums ${getStatusColor(step3Progress?.status)}`}>
              {getStepLabel(step3Progress, 'Chờ')}
            </span>
          </div>
          <div className="h-2 bg-[#12272b] rounded-full overflow-hidden">
            <div
              className={`h-full origin-left transition-transform duration-200 ease-out will-change-transform ${
                step3Progress?.status === 'completed'
                  ? 'bg-emerald-500'
                  : step3Progress?.status === 'error'
                  ? 'bg-red-500'
                  : 'bg-amber-500'
              }`}
              style={{ transform: `scaleX(${(step3Progress?.percent ?? 0) / 100})` }}
            />
          </div>
          <div
            className={`text-[11px] truncate ${step3Progress?.status === 'error' ? 'text-red-300' : 'text-teal-200/70'}`}
            title={step3Progress ? step3Progress.message : undefined}
          >
            {step3Progress ? step3Progress.message : 'Zip Store (Ảnh) + Cắt 2 Thumbnail đầu/cuối'}
          </div>
        </div>

        <TransferMetricsCard
          title="④ Upload Google Drive"
          fallbackStatus="Chờ"
          idleHint="Resumable Upload · 3 luồng · Tự so MD5"
          status={step4Progress?.status}
          percent={step4Progress?.percent ?? 0}
          speedMBs={step4Progress?.speedMBs ?? 0}
          doneBytes={step4Progress?.bytesUploaded ?? 0}
          totalBytes={step4Progress?.totalBytes ?? 0}
          doneFiles={step4Progress?.filesUploaded ?? 0}
          totalFiles={step4Progress?.totalFiles ?? 0}
          currentFile={step4Progress?.currentFile}
          accent="orange"
        />
      </div>

      {/* Expandable Live Activity Log */}
      {showLogPane && (
        <div className="flex-1 min-h-0 bg-[#081416] border border-[#1e3a40] rounded-xl flex flex-col overflow-hidden">
          <div className="px-3 py-1.5 bg-[#0c1b1e] border-b border-[#1e3a40] flex items-center justify-between text-[11px] text-teal-200/70">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-200">
              <Terminal className="w-3.5 h-3.5 text-teal-300" /> Nhật ký hoạt động trực tiếp (Live Log)
            </span>
            <span>{activityLogs.length} sự kiện</span>
          </div>
          <div className="flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] space-y-1">
            {activityLogs.length === 0 ? (
              <div className="text-teal-200/50">Chưa có sự kiện nào. Kéo thanh ngang phía trên để thu gọn/mở rộng vùng này.</div>
            ) : (
              activityLogs.map((log) => (
                <div
                  key={log.id}
                  className={
                    log.level === 'error'
                      ? 'text-red-300'
                      : log.level === 'warn'
                      ? 'text-amber-300'
                      : log.level === 'success'
                      ? 'text-emerald-300'
                      : 'text-teal-100/85'
                  }
                >
                  <span className="text-teal-400/50 mr-2">[{log.time}]</span>
                  <span>{log.text}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
