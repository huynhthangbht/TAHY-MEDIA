import { Bell, Filter, History, LayoutDashboard, Moon, RefreshCw, Send, Settings2, Smartphone, AlertTriangle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ActivityLogEntry } from '../PipelineBar';
import type { ViewMode } from '../../hooks/useColumnLayout';
import tahyLogo from '../../assets/tahy-logo.png';
import type { CopyEngineId, CopyEngineOption, PackMode, SystemInfo, TelegramConfig } from '../../types/framebackup';
import type { PostAction } from '../../workspace/shared';

interface TopStatusBarProps {
  sysInfo: SystemInfo;
  driveSignedIn?: boolean;
  driveEmail?: string;
  logs: ActivityLogEntry[];
  unread: number;
  onMarkRead: () => void;
  historyCount: number;
  driveCount: number;
  onTogglePreventSleep: () => void;
  onOpenHistory: () => void;
  onRescanDrives: () => void;
  remoteRunning?: boolean;
  onOpenRemote?: () => void;
  onOpenStudio?: () => void;
  // v1.2.0: hợp nhất Show + Preset + Chế độ màn hình + Cài đặt lên Dòng 1 duy nhất
  projectName: string;
  onProjectNameChange: (value: string) => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
  targetDate: string;
  overnightMode: boolean;
  visibleExtCount: number;
  copyEngines: CopyEngineOption[];
  copyEngine: CopyEngineId;
  packMode: PackMode;
  postAction: PostAction;
  postDelayMin: number;
  onTargetDateChange: (value: string) => void;
  onOvernightModeChange: (value: boolean) => void;
  onOpenFileFilter: () => void;
  onCopyEngineChange: (value: CopyEngineId) => void;
  onPackModeChange: (value: PackMode) => void;
  onPostActionChange: (value: PostAction) => void;
  onPostDelayMinChange: (value: number) => void;
  onLoadDemoMismatch: () => void;
}

const LEVEL_ICON: Record<ActivityLogEntry['level'], string> = { info: 'ℹ️', success: '✅', warn: '⚠️', error: '❌' };

function NotificationBell({ logs, unread, onMarkRead }: { logs: ActivityLogEntry[]; unread: number; onMarkRead: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => {
          setOpen((v) => !v);
          onMarkRead();
        }}
        className="h-7 inline-flex items-center gap-1 px-2 rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-100 text-[11.5px] font-semibold transition"
        title="Xem lại các thông báo"
      >
        <Bell className="w-3.5 h-3.5 text-orange-400" />
        {unread > 0 && <span className="px-1 rounded-full bg-[#F05A1A] text-white text-[9.5px] font-bold leading-tight">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-9 z-[95] w-[420px] max-h-[60vh] overflow-auto rounded-xl border border-white/[0.08] bg-[#121215] shadow-2xl shadow-black/80 p-1.5 text-[12px] text-zinc-200">
          {logs.length === 0 ? (
            <div className="px-2 py-3 text-zinc-500">Chưa có thông báo nào.</div>
          ) : (
            logs.map((l) => (
              <div key={l.id} className="flex gap-2 px-2 py-1.5 border-b border-white/5 last:border-0">
                <span className="font-mono text-[10.5px] text-zinc-500 shrink-0 pt-px">{l.time}</span>
                <span className="min-w-0 break-words">
                  {/^[❌✅⚠⛔👁ℹ]/u.test(l.text) ? '' : `${LEVEL_ICON[l.level]} `}
                  {l.text}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/** Dòng 1 duy nhất: Logo + v1.2.0 + Show + Preset + [Đầy đủ | Ổ 1 ↔ Drive] + Tiện ích + Popover Cài đặt. */
export function TopStatusBar(p: TopStatusBarProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tg, setTg] = useState<TelegramConfig>({ enabled: false, botToken: '', chatId: '' });
  const [tgStatus, setTgStatus] = useState<string>('');
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void window.frameBackup?.getTelegramConfig?.().then((c) => c && setTg(c));
  }, []);

  useEffect(() => {
    if (!settingsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) setSettingsOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [settingsOpen]);

  const handleSaveTg = async (test = false) => {
    const api = window.frameBackup;
    if (!api?.saveTelegramConfig) return;
    const saved = await api.saveTelegramConfig(tg);
    setTg(saved);
    if (test && api.sendTelegramMessage) {
      setTgStatus('Đang gửi...');
      const res = await api.sendTelegramMessage(`✅ TAHY MEDIA kết nối Telegram thành công! (Show: ${p.projectName})`, saved);
      setTgStatus(res.ok ? '✓ Đã gửi tin nhắn thử!' : `Lỗi: ${res.error}`);
    } else {
      setTgStatus('✓ Đã lưu Telegram');
    }
  };

  const isMac = p.sysInfo.platform === 'darwin';
  return (
    <header
      className={`h-14 py-1.5 bg-[#09090b] border-b border-orange-500/20 pr-3 ${
        isMac ? 'pl-[88px]' : 'pl-3'
      } grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-xs text-zinc-200 shrink-0 studio-drag`}
    >
      {/* Trái: Logo + TAHY MEDIA + ô Show (chỉ hiện ở tab COPY) */}
      <div className="flex items-center gap-3 min-w-0 flex-nowrap studio-no-drag">
        <div className="flex items-center gap-2 font-extrabold text-white shrink-0">
          <img src={tahyLogo} alt="TAHY MEDIA" className="w-7 h-7 rounded-lg shrink-0 object-cover border border-white/15" />
          <span className="text-lg font-extrabold tracking-wide whitespace-nowrap">
            TAHY <span className="text-[#F05A1A]">MEDIA</span>{' '}
            <span className="text-zinc-500 font-semibold text-xs">v{p.sysInfo.appVersion || '2.5.29'}</span>
          </span>
        </div>

        {p.viewMode === 'full' && (
          <div className="flex items-center gap-2 bg-[#18181c] border border-white/[0.1] px-3.5 py-1.5 rounded-xl min-w-[240px] max-w-[360px] flex-1 focus-within:border-orange-500/60">
            <span className="text-xs text-zinc-400 font-bold shrink-0">Show:</span>
            <input
              type="text"
              value={p.projectName}
              onChange={(e) => p.onProjectNameChange(e.target.value)}
              className="bg-transparent text-base text-white outline-none flex-1 min-w-[140px] font-semibold"
              placeholder="Tên show..."
            />
          </div>
        )}
      </div>

      {/* Giữa: 4 tab chính ngang hàng COPY | LỌC ẢNH | DRIVE | GỬI KHÁCH nổi bật màu Cam TAHY */}
      <div
        className="inline-flex items-center rounded-xl p-1 bg-[#141418] border border-white/10 shrink-0 studio-no-drag"
        title="Chuyển nhanh chế độ: COPY (Chép thẻ 3-2-1), LỌC ẢNH (Lọc ổ cứng & Drive + AI), DRIVE (Upload & 2 Drive), GỬI KHÁCH (Link Album khách chọn)"
      >
        <button
          type="button"
          onClick={() => p.onViewModeChange('full')}
          className={`px-4 py-2 rounded-lg text-[14.5px] font-bold tracking-wide transition whitespace-nowrap ${
            p.viewMode === 'full'
              ? 'bg-[#F05A1A] text-white shadow-md shadow-orange-950/60'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          CHÉP FILE
        </button>
        <button
          type="button"
          onClick={() => p.onViewModeChange('cull')}
          className={`px-4 py-2 rounded-lg text-[14.5px] font-bold tracking-wide transition whitespace-nowrap ${
            p.viewMode === 'cull'
              ? 'bg-[#F05A1A] text-white shadow-md shadow-orange-950/60'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          LỌC ẢNH
        </button>
        <button
          type="button"
          onClick={() => p.onViewModeChange('d1-drive')}
          className={`px-4 py-2 rounded-lg text-[14.5px] font-bold tracking-wide transition whitespace-nowrap ${
            p.viewMode === 'd1-drive'
              ? 'bg-[#F05A1A] text-white shadow-md shadow-orange-950/60'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          DRIVE
        </button>
        <button
          type="button"
          onClick={() => p.onViewModeChange('client')}
          className={`px-4 py-2 rounded-lg text-[14.5px] font-bold tracking-wide transition whitespace-nowrap ${
            p.viewMode === 'client'
              ? 'bg-[#F05A1A] text-white shadow-md shadow-orange-950/60'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          GỬI KHÁCH
        </button>
      </div>

      {/* Phải: Badge Drive nhỏ gọn + cụm icon tinh gọn (căn phải trong grid 3 cột) */}
      <div className="flex items-center justify-end gap-1.5 shrink-0 flex-nowrap studio-no-drag">
        {p.driveSignedIn !== undefined && (
          <span
            title={p.driveSignedIn ? `Đã kết nối Google Drive: ${p.driveEmail || ''}` : 'Chưa đăng nhập Google Drive'}
            className={`hidden xl:inline-flex items-center gap-1.5 h-6 px-2 rounded-full text-[10px] font-semibold border whitespace-nowrap ${
              p.driveSignedIn
                ? 'bg-[#18181c] border-white/[0.08] text-zinc-200'
                : 'bg-orange-500/10 border-orange-500/30 text-orange-300'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${p.driveSignedIn ? 'bg-emerald-400' : 'bg-orange-400'}`} />
            {p.driveSignedIn ? 'Drive OK' : 'Chưa login'}
          </span>
        )}
        <NotificationBell logs={p.logs} unread={p.unread} onMarkRead={p.onMarkRead} />

        {p.onOpenStudio && (
          <button
            type="button"
            onClick={p.onOpenStudio}
            title="Quản trị Studio: Tiến độ Show, Nhắc Deadline Telegram, Sức khỏe thẻ nhớ, Sổ ổ cứng ngoại tuyến, Smart Clean & Nhật ký CSV"
            className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.1] text-zinc-100 text-xs font-bold transition whitespace-nowrap"
          >
            <LayoutDashboard className="w-3.5 h-3.5 text-orange-400" />
            <span>Studio</span>
          </button>
        )}

        {p.onOpenRemote && (
          <button
            type="button"
            onClick={p.onOpenRemote}
            title={
              p.remoteRunning
                ? 'Remote & Lọc ảnh từ xa: ĐANG BẬT — bấm để xem mã QR / PIN / Link Khách'
                : 'Remote & Lọc ảnh từ xa (đang tắt, 0% tài nguyên) — bấm để bật'
            }
            className={`h-10 inline-flex items-center gap-2 px-5 rounded-xl border text-sm font-bold transition whitespace-nowrap ${
              p.remoteRunning
                ? 'bg-[#F05A1A] border-orange-400 text-white shadow-lg shadow-orange-950/60'
                : 'bg-[#18181c] hover:bg-white/[0.1] border-orange-500/45 text-white'
            }`}
          >
            <Smartphone className={`w-4 h-4 ${p.remoteRunning ? 'text-white' : 'text-[#F05A1A]'}`} />
            <span>Remote</span>
            {p.remoteRunning && <span className="w-2 h-2 rounded-full bg-emerald-300 animate-pulse" />}
          </button>
        )}

        <button
          onClick={p.onTogglePreventSleep}
          title={
            p.sysInfo.preventSleepActive
              ? 'Giữ máy thức: ĐANG BẬT (chống Sleep khi chạy) — bấm để tắt'
              : 'Giữ máy thức: ĐANG TẮT — bấm để bật chống Sleep'
          }
          className={`h-7 w-7 inline-flex items-center justify-center rounded-lg border transition ${
            p.sysInfo.preventSleepActive
              ? 'bg-orange-500/20 border-orange-500/50 text-orange-300'
              : 'bg-[#18181c] border-white/[0.08] text-zinc-400 hover:text-white hover:bg-white/[0.08]'
          }`}
        >
          <Moon className="w-3.5 h-3.5" />
        </button>

        <button
          onClick={p.onOpenHistory}
          className="relative h-7 w-7 inline-flex items-center justify-center rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-300 hover:text-white transition"
          title={`Lịch sử sao lưu & link Drive (${p.historyCount})`}
        >
          <History className="w-3.5 h-3.5" />
          {p.historyCount > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-zinc-600 text-white text-[9px] font-bold flex items-center justify-center leading-none">
              {p.historyCount > 99 ? '99+' : p.historyCount}
            </span>
          )}
        </button>

        <button
          onClick={p.onRescanDrives}
          className="relative h-7 w-7 inline-flex items-center justify-center rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-300 hover:text-white transition"
          title={`Quét lại ổ đĩa & thẻ nhớ (${p.driveCount} ổ)`}
        >
          <RefreshCw className="w-3.5 h-3.5 text-orange-400" />
          {p.driveCount > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#F05A1A] text-white text-[9px] font-bold flex items-center justify-center leading-none">
              {p.driveCount}
            </span>
          )}
        </button>

        <div ref={popRef} className="relative">
          <button
            onClick={() => setSettingsOpen((v) => !v)}
            className={`h-7 inline-flex items-center gap-1 px-2.5 rounded-lg border text-[11px] font-bold transition whitespace-nowrap ${
              settingsOpen
                ? 'bg-[#F05A1A] border-orange-400 text-white'
                : 'bg-[#18181c] hover:bg-white/[0.08] border-white/[0.08] text-zinc-200'
            }`}
            title="Cài đặt phiên: Ngày quay, Lọc đuôi file, Copy engine, Đóng gói Drive, Telegram, Chế độ Test"
          >
            <Settings2 className="w-3.5 h-3.5 text-orange-400" />
            <span>Cài đặt</span>
          </button>

          {settingsOpen && (
            <div className="absolute right-0 top-9 z-[95] w-[360px] rounded-xl border border-white/[0.08] bg-[#121215] shadow-2xl shadow-black/85 p-3.5 space-y-3 text-[12px] text-zinc-200">
              <div className="font-bold text-orange-300 text-[12.5px] flex items-center justify-between">
                <span>⚙ Cài đặt phiên sao lưu</span>
                <span className="text-[10.5px] text-zinc-500">TAHY MEDIA v{p.sysInfo.appVersion || '2.5.29'}</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">Ngày quay</span>
                  <input
                    type="date"
                    value={p.targetDate}
                    onChange={(e) => p.onTargetDateChange(e.target.value)}
                    className="w-full h-8 bg-[#18181c] border border-white/[0.08] px-2 rounded-lg text-[11.5px] text-white outline-none"
                  />
                </label>
                <label className="flex items-end pb-1.5 gap-2 text-[11.5px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={p.overnightMode}
                    onChange={(e) => p.onOvernightModeChange(e.target.checked)}
                    className="accent-orange-500 w-4 h-4"
                  />
                  Quay xuyên đêm
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Trình Copy & Verify</span>
                <select
                  value={p.copyEngine}
                  onChange={(e) => p.onCopyEngineChange(e.target.value as CopyEngineId)}
                  className="w-full h-8 bg-[#18181c] border border-white/[0.08] px-2 rounded-lg text-[11.5px] text-white outline-none"
                >
                  {p.copyEngines.map((eng) => (
                    <option key={eng.id} value={eng.id} disabled={!eng.available} className="bg-[#121215]">
                      {eng.name}{!eng.available ? ' (Chưa cài)' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Chế độ nén khi Up Drive</span>
                <select
                  value={p.packMode}
                  onChange={(e) => p.onPackModeChange(e.target.value as PackMode)}
                  className="w-full h-8 bg-[#18181c] border border-white/[0.08] px-2 rounded-lg text-[11.5px] text-white outline-none"
                >
                  <option value="none" className="bg-[#121215]">Không nén tất cả</option>
                  <option value="video-raw-smart" className="bg-[#121215]">Video lẻ | Ảnh: Zip Store</option>
                  <option value="zip-store" className="bg-[#121215]">Zip Store tất cả</option>
                  <option value="7z" className="bg-[#121215]">Nén 7z Tiêu chuẩn</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Sau khi hoàn tất</span>
                <select
                  value={p.postAction}
                  onChange={(e) => p.onPostActionChange(e.target.value as PostAction)}
                  className="w-full h-8 bg-[#18181c] border border-white/[0.08] px-2 rounded-lg text-[11.5px] text-white outline-none"
                >
                  <option value="upload-only-no-report" className="bg-[#121215]">Chỉ Up Drive (không Report/First/Last)</option>
                  <option value="drive-report-only" className="bg-[#121215]">Hoàn tất (giữ máy bật)</option>
                  <option value="drive-report-sleep" className="bg-[#121215]">Tự Sleep sau khi xong</option>
                  <option value="drive-report-shutdown" className="bg-[#121215]">Tự Shutdown sau khi xong</option>
                </select>
              </label>

              {p.postAction !== 'drive-report-only' && p.postAction !== 'upload-only-no-report' && (
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="text-zinc-400">Chờ trước khi tắt máy</span>
                  <div className="inline-flex items-center rounded-lg overflow-hidden border border-white/[0.08] bg-[#18181c]">
                    <button
                      type="button"
                      onClick={() => p.onPostDelayMinChange(Math.max(1, p.postDelayMin - 1))}
                      className="w-7 h-7 font-bold hover:bg-white/[0.08]"
                    >−</button>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={p.postDelayMin}
                      onChange={(e) => p.onPostDelayMinChange(Math.max(1, Math.min(120, Number(e.target.value) || 1)))}
                      className="w-10 h-7 bg-transparent text-center text-orange-300 font-bold outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => p.onPostDelayMinChange(Math.min(120, p.postDelayMin + 1))}
                      className="w-7 h-7 font-bold hover:bg-white/[0.08]"
                    >+</button>
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-white/[0.08] flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    p.onOpenFileFilter();
                  }}
                  className="flex-1 h-8 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#18181c] hover:bg-white/[0.08] border border-white/[0.08] text-zinc-200 text-[11px] font-semibold transition"
                >
                  <Filter className="w-3.5 h-3.5 text-orange-400" /> Lọc đuôi file ({p.visibleExtCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    p.onLoadDemoMismatch();
                  }}
                  className="h-8 px-2.5 inline-flex items-center justify-center gap-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/35 text-red-200 text-[11px] font-semibold transition"
                  title="Chế độ Test/Demo cảnh báo lệch ngày quay"
                >
                  <AlertTriangle className="w-3.5 h-3.5" /> Test/Demo
                </button>
              </div>

              <div className="pt-2 border-t border-white/[0.08] space-y-2">
                <label className="flex items-center justify-between text-[11.5px] font-semibold text-zinc-200 cursor-pointer">
                  <span className="inline-flex items-center gap-1.5"><Send className="w-3.5 h-3.5 text-orange-400" /> Báo qua Telegram khi xong</span>
                  <input
                    type="checkbox"
                    checked={tg.enabled}
                    onChange={(e) => setTg((s) => ({ ...s, enabled: e.target.checked }))}
                    className="accent-orange-500 w-4 h-4"
                  />
                </label>
                <input
                  type="password"
                  value={tg.botToken}
                  onChange={(e) => setTg((s) => ({ ...s, botToken: e.target.value }))}
                  placeholder="Bot Token (từ @BotFather)"
                  className="w-full h-7 bg-[#18181c] border border-white/[0.08] px-2 rounded-lg text-[11px] text-white outline-none"
                />
                <input
                  type="text"
                  value={tg.chatId}
                  onChange={(e) => setTg((s) => ({ ...s, chatId: e.target.value }))}
                  placeholder="Chat ID của bạn"
                  className="w-full h-7 bg-[#18181c] border border-white/[0.08] px-2 rounded-lg text-[11px] text-white outline-none"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSaveTg(false)}
                    className="flex-1 py-1 rounded-lg bg-[#18181c] hover:bg-white/[0.1] border border-white/[0.08] text-white text-[11px] font-semibold"
                  >Lưu</button>
                  <button
                    type="button"
                    onClick={() => void handleSaveTg(true)}
                    className="flex-1 py-1 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white text-[11px] font-semibold"
                  >Gửi thử</button>
                </div>
                {tgStatus && <div className="text-[10.5px] text-orange-300">{tgStatus}</div>}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
