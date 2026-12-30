import {
  Copy,
  FolderOpen,
  Globe,
  Moon,
  Power,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatBytes, type RemoteServerStatus } from '../types/framebackup';

interface RemoteControlModalProps {
  open: boolean;
  defaultRootDir: string;
  onClose: () => void;
  onStatusChange?: (running: boolean) => void;
  onOpenClientTab?: () => void;
  onNotify: (msg: string) => void;
}

/**
 * v1.5.5: Modal Remote thu gọn — chỉ giữ phần kết nối điều khiển điện thoại của chủ studio
 * (bật/tắt Server port 3847, LAN/Tailscale URL, QR code, PIN cố định, Auto-Sleep, Xóa cache).
 * Toàn bộ phần Link Khách tự chọn đã chuyển sang tab chính GỬI KHÁCH.
 */
export function RemoteControlModal({
  open,
  defaultRootDir,
  onClose,
  onStatusChange,
  onOpenClientTab,
  onNotify,
}: RemoteControlModalProps) {
  const [status, setStatus] = useState<RemoteServerStatus | null>(null);
  const [pin, setPin] = useState('');
  const [rootDir, setRootDir] = useState(defaultRootDir);
  const [inactivityMinutes, setInactivityMinutes] = useState(120);
  const [autoSleep, setAutoSleep] = useState(false);
  const [autoStartRemote, setAutoStartRemote] = useState(true);
  const [autoStartTunnel, setAutoStartTunnel] = useState(true);
  const [openAtLogin, setOpenAtLogin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [qrTab, setQrTab] = useState<'lan' | 'tailscale'>('lan');

  const hydrateInitial = async () => {
    const [st, loginSt] = await Promise.all([
      window.frameBackup?.getRemoteStatus?.(),
      window.frameBackup?.getAutoLaunchStatus?.(),
    ]);
    if (loginSt) setOpenAtLogin(Boolean(loginSt.openAtLogin));
    if (!st) return;
    setStatus(st);
    setPin(st.pin);
    setRootDir(st.rootDir || defaultRootDir);
    setInactivityMinutes(st.inactivityMinutes);
    setAutoSleep(st.autoSleep);
    setAutoStartRemote(st.autoStartRemote !== false);
    setAutoStartTunnel(st.autoStartTunnel !== false);
    onStatusChange?.(st.running);
  };

  const pollStatusOnly = async () => {
    const st = await window.frameBackup?.getRemoteStatus?.();
    if (!st) return;
    setStatus(st);
    onStatusChange?.(st.running);
  };

  useEffect(() => {
    if (!open) return;
    void hydrateInitial();
    const tm = setInterval(() => void pollStatusOnly(), 5000);
    return () => clearInterval(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const handleToggleServer = async () => {
    const api = window.frameBackup;
    if (!api) return;
    setBusy(true);
    try {
      if (status?.running) {
        const st = await api.stopRemoteServer?.();
        if (st) {
          setStatus(st);
          onStatusChange?.(false);
        }
        onNotify('📱 Đã tắt Remote server (0% tài nguyên).');
      } else {
        const targetDir = rootDir || defaultRootDir;
        if (!targetDir) {
          onNotify('Hãy chọn thư mục ảnh/show trên Ổ 1 trước khi bật Remote.');
          return;
        }
        const st = await api.startRemoteServer?.({
          rootDir: targetDir,
          pin: /^\d{4,8}$/.test(pin.trim()) ? pin.trim() : undefined,
          inactivityMinutes,
          autoSleep,
        });
        if (st) {
          setStatus(st);
          setPin(st.pin);
          onStatusChange?.(st.running);
          onNotify(`📱 Đã bật Remote! Mã PIN: ${st.pin}`);
        }
      }
    } catch (err) {
      onNotify(`❌ Lỗi Remote server: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async (
    override?: Partial<{
      rootDir: string;
      pin: string;
      inactivityMinutes: number;
      autoSleep: boolean;
      autoStartRemote: boolean;
      autoStartTunnel: boolean;
    }>
  ) => {
    const nextPin = (override?.pin ?? pin).trim();
    if (!/^\d{4,8}$/.test(nextPin)) {
      onNotify('Mã PIN chủ máy phải gồm 4 đến 8 chữ số.');
      return;
    }
    const st = await window.frameBackup?.updateRemoteConfig?.({
      rootDir: override?.rootDir ?? rootDir,
      pin: nextPin,
      inactivityMinutes: override?.inactivityMinutes ?? inactivityMinutes,
      autoSleep: override?.autoSleep ?? autoSleep,
      autoStartRemote: override?.autoStartRemote ?? autoStartRemote,
      autoStartTunnel: override?.autoStartTunnel ?? autoStartTunnel,
    });
    if (st) {
      setStatus(st);
      setPin(st.pin);
      onNotify('✅ Đã lưu cấu hình Remote.');
    }
  };

  const handleToggleAutoLaunch = async (next: boolean) => {
    setOpenAtLogin(next);
    const res = await window.frameBackup?.setAutoLaunch?.(next);
    if (res?.ok) {
      setOpenAtLogin(res.openAtLogin);
      onNotify(
        res.openAtLogin
          ? '🚀 Đã bật: Tự khởi động TAHY MEDIA khi mở máy.'
          : 'Đã tắt tự khởi động TAHY MEDIA khi mở máy.'
      );
    } else if (res?.error) {
      setOpenAtLogin(Boolean(res.openAtLogin));
      onNotify(`⚠️ Không đổi được Login Items: ${res.error}`);
    }
  };

  const handleRandomPin = () => {
    const rnd = String(Math.floor(100000 + Math.random() * 900000));
    setPin(rnd);
    void handleSaveConfig({ pin: rnd });
  };

  const handlePickFolder = async () => {
    const picked = await window.frameBackup?.pickDirectory('Chọn thư mục gốc trên SSD cho Remote');
    if (picked) {
      setRootDir(picked);
      if (status?.running) await handleSaveConfig({ rootDir: picked });
    }
  };

  const handleClearCache = async () => {
    const res = await window.frameBackup?.clearRemoteCache?.();
    if (res?.ok) {
      onNotify(`🧹 Đã xóa ${res.deletedFiles} ảnh cache (${formatBytes(res.freedBytes)}).`);
    }
  };

  const activeUrl = qrTab === 'lan' ? status?.lanUrl : status?.tailscaleUrl;
  const activeQr = qrTab === 'lan' ? status?.lanQr : status?.tailscaleQr;

  const copyText = (text: string, label: string) => {
    void navigator.clipboard.writeText(text);
    onNotify(`📋 Đã copy ${label}`);
  };

  return (
    <div className="fixed inset-0 z-[130] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-[92vw] max-w-[700px] rounded-2xl bg-[#121215] border border-white/[0.12] shadow-2xl overflow-hidden flex flex-col max-h-[92vh] text-sm">
        {/* Header */}
        <div className="px-6 py-4 bg-[#18181c] border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Smartphone className="w-6 h-6 text-[#F05A1A] shrink-0" />
            <div>
              <div className="text-base font-extrabold text-white flex items-center gap-2.5 flex-wrap">
                Remote Studio (Điều khiển trên điện thoại)
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                    status?.running
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-zinc-800 text-zinc-400 border border-white/10'
                  }`}
                >
                  {status?.running ? `● BẬT · PORT ${status.port}` : '○ ĐANG TẮT (0% CPU)'}
                </span>
              </div>
              <div className="text-xs text-zinc-400">
                Lọc ảnh, điều khiển copy & quản lý nhanh Link Khách từ iPhone/iPad qua Wi-Fi hoặc Tailscale 5G
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-[#121215] hover:bg-white/10 text-zinc-300 hover:text-white flex items-center justify-center transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4">
          {/* Master Toggle + Root Folder */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-4 rounded-xl bg-[#18181c] border border-white/[0.08]">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-zinc-400 mb-1.5">Thư mục Show mặc định trên SSD</div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={rootDir}
                  onChange={(e) => setRootDir(e.target.value)}
                  placeholder="Chọn thư mục trên Ổ 1..."
                  className="flex-1 min-w-0 bg-[#121215] border border-white/[0.1] rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#F05A1A]"
                />
                <button
                  type="button"
                  onClick={() => void handlePickFolder()}
                  className="h-10 px-3.5 rounded-lg bg-[#121215] hover:bg-white/10 border border-white/10 text-sm font-bold text-zinc-200 inline-flex items-center gap-1.5 shrink-0"
                >
                  <FolderOpen className="w-4 h-4 text-orange-400" /> Chọn
                </button>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleToggleServer()}
              className={`h-11 px-5 rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-2 shrink-0 transition ${
                status?.running
                  ? 'bg-red-500/20 hover:bg-red-500/30 border border-red-500/45 text-red-200'
                  : 'bg-[#F05A1A] hover:bg-orange-500 text-white shadow-lg shadow-orange-950/60'
              }`}
            >
              <Power className="w-4 h-4" />
              {status?.running ? 'Tắt Remote' : 'Bật Remote'}
            </button>
          </div>

          {/* Host PIN + Timeout + Auto-Sleep */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-[#18181c] border border-white/[0.08] space-y-2 sm:col-span-2">
              <div className="text-xs font-bold text-zinc-400 flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-orange-400" /> Mã PIN chủ máy cố định (4–8 số)
                </span>
                <button
                  type="button"
                  onClick={handleRandomPin}
                  className="text-xs text-orange-300 hover:text-orange-200 font-semibold"
                >
                  🎲 Ngẫu nhiên
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={8}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="4–8 số"
                  className="w-full bg-[#121215] border border-white/10 rounded-lg px-3 py-1.5 text-lg font-mono font-extrabold tracking-widest text-orange-300 outline-none focus:border-[#F05A1A]"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveConfig()}
                  className="px-4 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white text-sm font-bold shrink-0"
                >
                  Lưu PIN
                </button>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#18181c] border border-white/[0.08] flex flex-col justify-between gap-2">
              <div className="space-y-1">
                <div className="text-xs font-bold text-zinc-400">Tự tắt khi rảnh</div>
                <select
                  value={inactivityMinutes}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setInactivityMinutes(v);
                    void handleSaveConfig({ inactivityMinutes: v });
                  }}
                  className="w-full h-8 bg-[#121215] border border-white/10 rounded-lg px-2 text-xs font-semibold text-white outline-none"
                >
                  <option value={120}>Sau 2 giờ</option>
                  <option value={240}>Sau 4 giờ</option>
                  <option value={0}>Không tự tắt</option>
                </select>
              </div>
              <label className="flex items-center justify-between cursor-pointer text-xs font-semibold text-zinc-300">
                <span className="inline-flex items-center gap-1">
                  <Moon className="w-3.5 h-3.5 text-orange-400" /> Auto-Sleep
                </span>
                <input
                  type="checkbox"
                  checked={autoSleep}
                  onChange={(e) => {
                    setAutoSleep(e.target.checked);
                    void handleSaveConfig({ autoSleep: e.target.checked });
                  }}
                  className="w-4 h-4 accent-[#F05A1A]"
                />
              </label>
            </div>
          </div>

          {/* Tự bật Remote, Tự bật Tunnel & Tự khởi động app khi mở máy */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <label className="p-3 rounded-xl bg-[#18181c] border border-white/[0.08] flex items-center justify-between gap-2.5 cursor-pointer hover:border-orange-500/40 transition">
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-white">Tự bật Remote</div>
                <div className="text-[11px] text-zinc-400">Mở cổng 3847 khi chạy app</div>
              </div>
              <input
                type="checkbox"
                checked={autoStartRemote}
                onChange={(e) => {
                  const v = e.target.checked;
                  setAutoStartRemote(v);
                  void handleSaveConfig({ autoStartRemote: v });
                }}
                className="w-4 h-4 accent-[#F05A1A] shrink-0"
              />
            </label>

            <label className="p-3 rounded-xl bg-[#18181c] border border-white/[0.08] flex items-center justify-between gap-2.5 cursor-pointer hover:border-orange-500/40 transition">
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-white">Tự bật Tunnel</div>
                <div className="text-[11px] text-zinc-400">Sẵn sàng link SSD khi mở app</div>
              </div>
              <input
                type="checkbox"
                checked={autoStartTunnel}
                onChange={(e) => {
                  const v = e.target.checked;
                  setAutoStartTunnel(v);
                  void handleSaveConfig({ autoStartTunnel: v });
                }}
                className="w-4 h-4 accent-[#F05A1A] shrink-0"
              />
            </label>

            <label className="p-3 rounded-xl bg-[#18181c] border border-white/[0.08] flex items-center justify-between gap-2.5 cursor-pointer hover:border-orange-500/40 transition">
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-white">Tự mở khi bật máy</div>
                <div className="text-[11px] text-zinc-400">Chạy cùng macOS / Windows</div>
              </div>
              <input
                type="checkbox"
                checked={openAtLogin}
                onChange={(e) => void handleToggleAutoLaunch(e.target.checked)}
                className="w-4 h-4 accent-[#F05A1A] shrink-0"
              />
            </label>
          </div>

          {/* QR Code LAN / Tailscale */}
          {status?.running && (
            <div className="p-4 rounded-xl bg-[#18181c] border border-white/[0.1] space-y-3.5">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setQrTab('lan')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                    qrTab === 'lan'
                      ? 'bg-[#F05A1A] border-orange-400 text-white'
                      : 'bg-[#121215] border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  📶 Wi-Fi nội bộ (LAN)
                </button>
                <button
                  type="button"
                  onClick={() => setQrTab('tailscale')}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold border transition ${
                    qrTab === 'tailscale'
                      ? 'bg-[#F05A1A] border-orange-400 text-white'
                      : 'bg-[#121215] border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  🌐 4G/5G (Tailscale)
                </button>
                <button
                  type="button"
                  onClick={() => void pollStatusOnly()}
                  className="ml-auto p-1.5 rounded-lg bg-[#121215] hover:bg-white/10 text-zinc-400 hover:text-white"
                  title="Làm mới"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-5">
                <div className="w-[200px] h-[200px] rounded-2xl bg-white p-2.5 shrink-0 flex items-center justify-center shadow-xl">
                  {activeQr ? (
                    <img src={activeQr} alt="QR Code" className="w-full h-full object-contain" />
                  ) : (
                    <span className="text-xs text-zinc-500 text-center px-3">
                      {qrTab === 'tailscale' ? 'Chưa phát hiện IP Tailscale (100.x.x.x)' : 'Không có địa chỉ mạng'}
                    </span>
                  )}
                </div>
                <div className="flex-1 min-w-0 space-y-3 w-full">
                  <div className="text-xs text-zinc-300 leading-relaxed">
                    {qrTab === 'tailscale'
                      ? 'Mở trên iPhone/iPad khi đang bật Tailscale 5G ở ngoài đường.'
                      : 'Giơ Camera iPhone/iPad quét mã QR bên trái (cùng mạng Wi-Fi).'}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={activeUrl || '(Chưa có)'}
                      className="flex-1 min-w-0 bg-[#121215] border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-orange-200 outline-none"
                    />
                    {activeUrl && (
                      <button
                        type="button"
                        onClick={() => copyText(activeUrl, 'link Remote')}
                        className="h-9 px-3.5 rounded-xl bg-[#F05A1A] hover:bg-orange-500 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" /> Copy
                      </button>
                    )}
                  </div>
                  <div className="text-xs text-zinc-300">
                    Mã PIN chủ máy:{' '}
                    <strong className="font-mono text-orange-400 text-base tracking-widest">{status.pin}</strong>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Footer: Link tới tab GỬI KHÁCH + Xóa cache */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {onOpenClientTab && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenClientTab();
                }}
                className="px-3.5 py-2 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/40 text-xs font-bold text-orange-200 inline-flex items-center gap-1.5"
              >
                <Globe className="w-3.5 h-3.5 text-[#F05A1A]" /> Mở tab GỬI KHÁCH (Link nhiều Album)
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleClearCache()}
              className="ml-auto px-3.5 py-2 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-300 inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5 text-zinc-400" /> Xóa cache ảnh preview
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
