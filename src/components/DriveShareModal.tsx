import { useEffect, useState } from 'react';
import { Check, Copy, Globe, Link2, Loader2, Lock, Mail, QrCode, Share2, X } from 'lucide-react';
import { QrPreviewModal } from './QrPreviewModal';
import type { DriveAccountId, DriveAuthStatus, DriveShareMode, DriveShareResult } from '../types/framebackup';

interface DriveShareModalProps {
  open: boolean;
  onClose: () => void;
  initialUrlOrId?: string;
  initialName?: string;
  accounts: DriveAuthStatus[];
  onNotify: (msg: string) => void;
}

export function DriveShareModal({
  open,
  onClose,
  initialUrlOrId = '',
  initialName,
  accounts,
  onNotify,
}: DriveShareModalProps) {
  const [urlOrId, setUrlOrId] = useState(initialUrlOrId);
  const [accountId, setAccountId] = useState<DriveAccountId>('primary');
  const [email, setEmail] = useState('');
  const [emailRole, setEmailRole] = useState<'email-reader' | 'email-writer'>('email-reader');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DriveShareResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrUrl, setQrUrl] = useState('');

  useEffect(() => {
    if (open) {
      setUrlOrId(initialUrlOrId);
      setResult(null);
      setCopied(false);
      const firstSignedIn = accounts.find((a) => a.signedIn);
      if (firstSignedIn?.accountId) setAccountId(firstSignedIn.accountId);
    }
  }, [open, initialUrlOrId, accounts]);

  if (!open) return null;

  const copyLink = async (link: string, withZaloMessage = false) => {
    const label = initialName || result?.name || 'Bộ ảnh/video';
    const text = withZaloMessage
      ? `TAHY MEDIA gửi anh/chị link xem & tải ${label}:\n${link}\nChúc anh/chị nhiều niềm vui!`
      : link;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onNotify(withZaloMessage ? '✅ Đã copy Link + tin nhắn Zalo cho khách!' : '✅ Đã copy link chia sẻ vào clipboard!');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('⚠️ Không copy tự động được — hãy bôi đen link để copy thủ công.');
    }
  };

  const handleOpenQrModal = () => {
    const raw = (result?.webViewLink || urlOrId).trim();
    if (!raw) {
      onNotify('Hãy dán link hoặc mở quyền xem thư mục Google Drive trước.');
      return;
    }
    const targetUrl = raw.startsWith('http') ? raw : `https://drive.google.com/drive/folders/${raw}`;
    setQrUrl(targetUrl);
    setQrOpen(true);
  };

  const applyShare = async (mode: DriveShareMode) => {
    const api = window.frameBackup;
    if (!api?.shareDriveItem) return;
    if (!urlOrId.trim()) {
      onNotify('Hãy dán link hoặc ID file/thư mục Google Drive cần chia sẻ.');
      return;
    }
    setBusy(true);
    setResult(null);
    setCopied(false);
    try {
      const res = await api.shareDriveItem({
        urlOrId: urlOrId.trim(),
        accountId,
        mode,
        email: mode.startsWith('email-') ? email.trim() : undefined,
        sendNotification: false,
      });
      setResult(res);
      if (res.ok) {
        onNotify(`✅ ${res.message || 'Đã cập nhật quyền chia sẻ.'}`);
        if (res.webViewLink && mode === 'anyone-reader') {
          await copyLink(res.webViewLink, true);
        }
      } else if (res.error) {
        onNotify(`⚠️ ${res.error}`);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="bg-[#1e1e24] border border-[#3e3e4b] rounded-xl w-[560px] max-w-full overflow-hidden shadow-2xl">
        <div className="px-5 py-3.5 border-b border-[#2b2b34] flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-base text-zinc-100">
            <Share2 className="w-4 h-4 text-emerald-400" />
            Share Link & Mở Quyền Xem Google Drive
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#272730] hover:bg-[#32323e] text-zinc-300 text-xs"
          >
            <X className="w-3.5 h-3.5" /> Đóng
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {initialName && (
            <div className="text-zinc-300">
              Mục đang chọn: <strong className="text-zinc-100">{initialName}</strong>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-zinc-300 font-semibold block">Link hoặc ID file / thư mục</label>
            <div className="flex items-center gap-2 bg-[#101013] border border-[#2b2b34] rounded-lg px-2.5 py-2">
              <Link2 className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              <input
                type="text"
                value={urlOrId}
                onChange={(e) => setUrlOrId(e.target.value)}
                placeholder="https://drive.google.com/drive/folders/..."
                className="w-full bg-transparent text-zinc-100 outline-none"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-zinc-300 font-semibold block">Tài khoản sở hữu / quản trị</label>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full bg-[#101013] border border-[#2b2b34] rounded-lg px-2.5 py-2 text-zinc-200 outline-none"
            >
              {accounts.map((a) => (
                <option key={a.accountId || 'primary'} value={a.accountId || 'primary'}>
                  {a.label || a.accountId} {a.signedIn && a.email ? `(${a.email})` : '(chưa đăng nhập)'}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              disabled={busy || !urlOrId.trim()}
              onClick={() => void applyShare('anyone-reader')}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white font-bold"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
              Mở Xem & Copy Zalo
            </button>
            <button
              disabled={busy || !urlOrId.trim()}
              onClick={handleOpenQrModal}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-[#18181c] hover:bg-white/10 border border-orange-500/40 disabled:opacity-40 text-orange-200 font-bold"
            >
              <QrCode className="w-3.5 h-3.5 text-[#F05A1A]" />
              Xem & Tải mã QR
            </button>
          </div>
          <button
            disabled={busy || !urlOrId.trim()}
            onClick={() => void applyShare('revoke-anyone')}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-red-600/15 hover:bg-red-600/30 border border-red-500/35 disabled:opacity-40 text-red-200 font-semibold"
          >
            <Lock className="w-3.5 h-3.5" />
            Tắt quyền công khai
          </button>

          <div className="p-3 rounded-lg bg-[#141418] border border-[#2b2b34] space-y-2">
            <div className="text-zinc-300 font-semibold flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-sky-400" /> Chia sẻ riêng theo email
            </div>
            <div className="flex gap-2">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="khachhang@gmail.com"
                className="flex-1 min-w-0 bg-[#101013] border border-[#2b2b34] rounded px-2.5 py-1.5 text-zinc-100 outline-none"
              />
              <select
                value={emailRole}
                onChange={(e) => setEmailRole(e.target.value as 'email-reader' | 'email-writer')}
                className="bg-[#101013] border border-[#2b2b34] rounded px-2 py-1.5 text-zinc-200 outline-none"
              >
                <option value="email-reader">Chỉ xem</option>
                <option value="email-writer">Chỉnh sửa</option>
              </select>
              <button
                disabled={busy || !email.trim() || !urlOrId.trim()}
                onClick={() => void applyShare(emailRole)}
                className="px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-semibold shrink-0"
              >
                Cấp quyền
              </button>
            </div>
          </div>

          {result && (
            <div
              className={`p-3 rounded-lg border space-y-2 ${
                result.ok
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100'
                  : 'bg-red-500/10 border-red-500/35 text-red-200'
              }`}
            >
              <div>{result.ok ? result.message : result.error}</div>
              {result.webViewLink && (
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={result.webViewLink}
                    className="flex-1 min-w-0 bg-[#101013] border border-[#2b2b34] rounded px-2 py-1 text-[11px] text-zinc-200"
                  />
                  <button
                    onClick={() => void copyLink(result.webViewLink!)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold shrink-0"
                  >
                    {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copied ? 'Đã copy' : 'Copy'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <QrPreviewModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        url={qrUrl}
        title={initialName || result?.name || 'TAHY MEDIA'}
        onNotify={onNotify}
      />
    </div>
  );
}
