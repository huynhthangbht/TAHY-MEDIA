import { Check, Copy, ExternalLink, FolderOpen } from 'lucide-react';
import { useState } from 'react';

export interface TransferRouteData {
  /** Nhãn / đường dẫn nguồn (ổ cứng hoặc Email / Thư mục Drive / Link thợ phụ). */
  fromText: string;
  /** Đường dẫn cục bộ nguồn (nếu có -> hiện nút Mở Finder). */
  fromLocalPath?: string;
  /** Link Google Drive nguồn (nếu có -> hiện nút Copy / Mở Drive). */
  fromDriveLink?: string;
  /** Nhãn / đường dẫn đích (Email / Thư mục Drive hoặc đường dẫn SSD). */
  toText: string;
  /** Đường dẫn cục bộ đích (nếu có -> hiện nút Mở Finder). */
  toLocalPath?: string;
  /** Link Google Drive đích (nếu có -> hiện nút Copy / Mở Drive). */
  toDriveLink?: string;
}

interface TransferRouteInfoProps {
  route: TransferRouteData;
  compact?: boolean;
  className?: string;
}

/**
 * Thẻ hiển thị tuyến đường chuyển file rõ ràng: Từ → Đến.
 * Hỗ trợ tooltip xem full path, nút Mở Finder (ổ cứng), và nút Copy link / Mở Drive (Google Drive).
 */
export function TransferRouteInfo({ route, compact = false, className = '' }: TransferRouteInfoProps) {
  const [copiedKey, setCopiedKey] = useState<'from' | 'to' | null>(null);

  const handleCopy = (key: 'from' | 'to', text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  };

  const renderActions = (key: 'from' | 'to', localPath?: string, driveLink?: string) => (
    <div className="flex items-center gap-1 shrink-0">
      {localPath && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void window.frameBackup?.openPath(localPath);
          }}
          title={`Mở trên Finder: ${localPath}`}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.1] text-[10.5px] font-semibold text-zinc-200 transition"
        >
          <FolderOpen className="w-3 h-3 text-[#F05A1A]" />
          {!compact && <span>Mở Finder</span>}
        </button>
      )}
      {driveLink && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleCopy(key, driveLink);
            }}
            title={`Copy link Drive: ${driveLink}`}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.1] text-[10.5px] font-semibold text-zinc-200 transition"
          >
            {copiedKey === key ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-zinc-400" />}
            {!compact && <span>{copiedKey === key ? 'Đã copy' : 'Copy link'}</span>}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void window.frameBackup?.openExternalUrl(driveLink);
            }}
            title={`Mở Google Drive: ${driveLink}`}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F05A1A]/15 hover:bg-[#F05A1A]/30 border border-[#F05A1A]/40 text-[10.5px] font-bold text-orange-200 transition"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Mở Drive</span>
          </button>
        </>
      )}
    </div>
  );

  return (
    <div
      className={`rounded-xl bg-[#121215] border border-white/[0.08] ${
        compact ? 'px-2.5 py-1.5 space-y-1 text-[11px]' : 'px-3 py-2 space-y-1.5 text-xs'
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span className="shrink-0 font-bold text-zinc-400">Từ:</span>
          <span className="truncate text-zinc-200 font-medium" title={route.fromText}>
            {route.fromText}
          </span>
        </div>
        {renderActions('from', route.fromLocalPath, route.fromDriveLink)}
      </div>

      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span className="shrink-0 font-bold text-[#F05A1A]">Đến:</span>
          <span className="truncate text-white font-semibold" title={route.toText}>
            {route.toText}
          </span>
        </div>
        {renderActions('to', route.toLocalPath, route.toDriveLink)}
      </div>
    </div>
  );
}
