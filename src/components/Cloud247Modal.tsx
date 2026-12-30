import {
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  Power,
  RefreshCw,
  Rocket,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { Cloud247Status } from '../types/framebackup';

interface Cloud247ModalProps {
  open: boolean;
  onClose: () => void;
  onUpdated: () => void;
  onNotify: (msg: string) => void;
}

export function Cloud247Modal({ open, onClose, onUpdated, onNotify }: Cloud247ModalProps) {
  const [status, setStatus] = useState<Cloud247Status | null>(null);
  const [apiToken, setApiToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [customDomain, setCustomDomain] = useState('album.tahymedia.com');
  const [deploying, setDeploying] = useState(false);
  const [domainBusy, setDomainBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    const st = await window.frameBackup?.getCloud247Status?.();
    if (!st) return;
    setStatus(st);
    setCustomDomain(st.customDomain || 'album.tahymedia.com');
    if (st.lastError) setError(st.lastError);
  }, []);

  useEffect(() => {
    if (!open) return;
    setNote(null);
    setError(null);
    setApiToken('');
    void loadStatus();
  }, [open, loadStatus]);

  if (!open) return null;

  const handleDeploy = async () => {
    setDeploying(true);
    setError(null);
    setNote(null);
    try {
      const res = await window.frameBackup?.deployCloud247?.({
        apiToken: apiToken.trim() || undefined,
        customDomain: customDomain.trim() || 'album.tahymedia.com',
      });
      if (res?.status) setStatus(res.status);
      if (res?.ok) {
        setApiToken('');
        if (res.note) setNote(res.note);
        onNotify(`☁️ Đã bật Cloud 24/7 tại ${res.status.activeOrigin || 'Cloudflare Workers'}!`);
        onUpdated();
      } else {
        setError(res?.error || 'Không khởi tạo được Cloud 24/7.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeploying(false);
    }
  };

  const handleAttachDomain = async () => {
    setDomainBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await window.frameBackup?.attachCloud247Domain?.(customDomain.trim() || 'album.tahymedia.com');
      if (res?.status) setStatus(res.status);
      if (res?.ok) {
        onNotify(`🌐 Đã gắn tên miền https://${res.status.customDomain} cho Cloud 24/7!`);
        onUpdated();
      } else {
        setError(res?.error || 'Zone chưa Active — thử lại sau ít phút.');
      }
    } finally {
      setDomainBusy(false);
    }
  };

  const handleSyncAll = async () => {
    setSyncing(true);
    setError(null);
    try {
      const [pushRes, pullRes] = await Promise.all([
        window.frameBackup?.syncCloud247All?.(),
        window.frameBackup?.pullCloud247Picks?.(),
      ]);
      await loadStatus();
      onUpdated();
      onNotify(
        `☁️ Đã đồng bộ ${pushRes?.synced ?? 0}/${pushRes?.total ?? 0} album Drive lên Cloud` +
          (pullRes?.updated ? ` · cập nhật ${pullRes.updated} lượt chọn mới!` : '.')
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleDisable = async () => {
    const st = await window.frameBackup?.disableCloud247?.();
    if (st) setStatus(st);
    onNotify('Đã tắt chế độ Cloud 24/7 (các album sẽ dùng Local Tunnel).');
    onUpdated();
  };

  const isRunning = Boolean(status?.enabled && status?.activeOrigin);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[600px] rounded-2xl bg-[#121215] border border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-orange-500/15 border border-orange-500/35 flex items-center justify-center shrink-0">
              <Cloud className="w-5 h-5 text-[#F05A1A]" />
            </div>
            <div className="min-w-0">
              <div className="text-base font-extrabold text-white flex items-center gap-2 flex-wrap">
                Cloud 24/7 (Cloudflare Workers + KV)
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    isRunning
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-zinc-800 text-zinc-400 border border-white/10'
                  }`}
                >
                  {isRunning ? '● Đang chạy 24/7' : '○ Chưa bật'}
                </span>
              </div>
              <div className="text-xs text-zinc-400">
                Link album nguồn Google Drive hoạt động 24/7 (miễn phí $0) ngay cả khi tắt máy Mac
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-[#18181c] hover:bg-white/10 text-zinc-400 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {isRunning && status?.activeOrigin && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Đang hoạt động 24/7 tại:
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(status.activeOrigin || '');
                      onNotify('📋 Đã copy địa chỉ Cloud 24/7');
                    }}
                    className="h-7 px-2.5 rounded-lg bg-[#18181c] hover:bg-white/10 text-xs font-bold text-zinc-200 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" /> Copy
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.frameBackup?.openExternalUrl?.(`${status.activeOrigin}/health`)}
                    className="h-7 px-2.5 rounded-lg bg-[#18181c] hover:bg-white/10 text-xs font-bold text-zinc-200 inline-flex items-center gap-1"
                  >
                    <ExternalLink className="w-3 h-3" /> Kiểm tra
                  </button>
                </div>
              </div>
              <div className="font-mono text-xs text-white bg-black/30 rounded-lg px-3 py-2 truncate">
                {status.activeOrigin}
              </div>
              {status.lastSyncAt && (
                <div className="text-[11px] text-zinc-400">
                  Đồng bộ gần nhất: {new Date(status.lastSyncAt).toLocaleString('vi-VN')}
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-zinc-300 flex items-center justify-between">
              <span>Cloudflare API Token</span>
              {status?.hasToken && (
                <span className="text-[11px] font-mono text-emerald-400">Đã lưu: {status.maskedToken}</span>
              )}
            </label>
            <div className="flex items-center gap-2 h-10 bg-[#18181c] border border-white/10 focus-within:border-[#F05A1A] rounded-xl px-3">
              <input
                type={showToken ? 'text' : 'password'}
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
                placeholder={
                  status?.hasToken
                    ? 'Để trống để dùng lại Token đã lưu, hoặc dán Token mới...'
                    : 'Dán Cloudflare API Token (Edit Cloudflare Workers + KV + Zone)...'
                }
                className="flex-1 min-w-0 bg-transparent text-xs font-mono text-white outline-none"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className="text-zinc-400 hover:text-white"
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <div className="text-[11px] text-zinc-500">
              Token chỉ lưu cục bộ trên máy Mac. App gọi trực tiếp Cloudflare REST API để tự tạo KV{' '}
              <code className="text-zinc-300">TAHY_ALBUMS_KV</code> và Worker{' '}
              <code className="text-zinc-300">tahy-album-cloud</code>.
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-zinc-300">Tên miền Cloud (Custom Domain)</label>
            <input
              type="text"
              value={customDomain}
              onChange={(e) => setCustomDomain(e.target.value)}
              placeholder="album.tahymedia.com"
              className="w-full h-10 bg-[#18181c] border border-white/10 focus:border-[#F05A1A] rounded-xl px-3 text-sm font-mono text-white outline-none"
            />
            <div className="text-[11px] text-zinc-500">
              Nếu zone <code className="text-zinc-300">tahymedia.com</code> đã Active trên Cloudflare, app sẽ tự gắn tên
              miền này. Nếu đang chờ Active, app chạy ngay bằng link <code className="text-zinc-300">workers.dev</code>.
            </div>
          </div>

          {note && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200">
              ℹ️ {note}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/35 text-xs text-red-200">
              ⚠️ {error}
            </div>
          )}

          {/* Actions */}
          <div className="pt-2 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={deploying}
              onClick={() => void handleDeploy()}
              className="flex-1 min-w-[210px] h-11 px-4 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-50 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-orange-950/60 transition"
            >
              {deploying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />}
              {deploying
                ? 'Đang khởi tạo & deploy...'
                : isRunning
                ? 'Cập nhật Worker & Đồng bộ'
                : 'Khởi tạo & Bật Cloud 24/7'}
            </button>

            {isRunning && !status?.customDomainActive && customDomain.trim() && (
              <button
                type="button"
                disabled={domainBusy}
                onClick={() => void handleAttachDomain()}
                className="h-11 px-3.5 rounded-xl bg-[#18181c] hover:bg-white/10 border border-orange-500/45 text-xs font-bold text-orange-200 inline-flex items-center gap-1.5"
              >
                {domainBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
                Gắn tên miền {customDomain.trim()}
              </button>
            )}

            {isRunning && (
              <>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => void handleSyncAll()}
                  className="h-11 px-3.5 rounded-xl bg-[#18181c] hover:bg-white/10 border border-white/10 text-xs font-bold text-zinc-200 inline-flex items-center gap-1.5"
                  title="Đồng bộ toàn bộ album Drive lên Cloud và kéo lượt chọn khách mới nhất về Mac"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  Đồng bộ
                </button>
                <button
                  type="button"
                  onClick={() => void handleDisable()}
                  className="h-11 px-3.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-xs font-bold text-red-200 inline-flex items-center gap-1.5"
                >
                  <Power className="w-3.5 h-3.5" />
                  Tắt
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
