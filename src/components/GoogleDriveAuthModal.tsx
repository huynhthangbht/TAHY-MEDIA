import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Cloud,
  FileKey2,
  Globe,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { loadSavedString, saveToStorage, STORAGE_KEYS } from '../lib/storage';
import {
  formatBytes,
  type BrowserOption,
  type DriveAccountId,
  type DriveAuthScope,
  type DriveAuthStatus,
} from '../types/framebackup';

interface GoogleDriveAuthModalProps {
  open: boolean;
  onClose: () => void;
  authStatus: DriveAuthStatus;
  onAuthChanged: (status: DriveAuthStatus) => void;
  accounts: DriveAuthStatus[];
  onAccountsChanged: (accounts: DriveAuthStatus[]) => void;
  onNotify: (msg: string) => void;
}

const DEFAULT_BROWSERS: BrowserOption[] = [{ id: 'system', name: 'Trình duyệt mặc định của máy' }];

/**
 * v1.7: Kết nối KHÔNG GIỚI HẠN tài khoản Google Drive song song.
 * Tự đặt tên từng Drive (Drive Chính, Drive Backup, Drive Khách A...) để tải link, share quyền & sao lưu Drive↔Drive.
 */
export function GoogleDriveAuthModal({
  open,
  onClose,
  authStatus,
  onAuthChanged,
  accounts,
  onAccountsChanged,
  onNotify,
}: GoogleDriveAuthModalProps) {
  const [busy, setBusy] = useState(false);
  const [waitingAccount, setWaitingAccount] = useState<DriveAccountId | null>(null);
  const [browsers, setBrowsers] = useState<BrowserOption[]>(DEFAULT_BROWSERS);
  const [browserId, setBrowserId] = useState(() => loadSavedString(STORAGE_KEYS.loginBrowser, 'system'));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [scopes, setScopes] = useState<Record<string, DriveAuthScope>>({});

  useEffect(() => {
    if (!open || !window.frameBackup) return;
    void window.frameBackup.listBrowsers().then((list) => {
      if (list.length > 0) setBrowsers(list);
    });
  }, [open]);

  if (!open) return null;

  const list = accounts.length > 0 ? accounts : [authStatus];
  const noClient = authStatus.clientSource === 'none' || !authStatus.hasCredentials;
  const selectedBrowser = browsers.find((b) => b.id === browserId) ?? browsers[0];

  const getScopeFor = (a: DriveAuthStatus): DriveAuthScope =>
    scopes[a.accountId || 'primary'] ?? a.scope ?? 'drive';

  const setScopeFor = (id: string, sc: DriveAuthScope) => {
    setScopes((prev) => ({ ...prev, [id]: sc }));
  };

  const refreshAll = async () => {
    const api = window.frameBackup;
    if (!api) return;
    if (api.listDriveAccounts) {
      const next = await api.listDriveAccounts();
      onAccountsChanged(next);
      const primary = next.find((a) => a.accountId === 'primary') ?? next[0];
      if (primary) onAuthChanged(primary);
    } else {
      const primary = await api.getDriveAuthStatus('primary');
      onAuthChanged(primary);
      onAccountsChanged([primary]);
    }
  };

  const chooseBrowser = (id: string) => {
    setBrowserId(id);
    saveToStorage({ [STORAGE_KEYS.loginBrowser]: id });
  };

  const run = async (fn: () => Promise<void>) => {
    if (!window.frameBackup) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const handleAddAccount = () =>
    run(async () => {
      const api = window.frameBackup;
      if (!api?.addDriveAccount) return;
      const label = newLabel.trim() || `Drive ${list.length + 1}`;
      await api.addDriveAccount(label);
      setNewLabel('');
      await refreshAll();
      onNotify(`✅ Đã thêm tài khoản "${label}". Bấm Đăng nhập để kết nối Google.`);
    });

  const handleRemoveAccount = (id: string, label: string) =>
    run(async () => {
      const api = window.frameBackup;
      if (!api?.removeDriveAccount) return;
      await api.removeDriveAccount(id);
      await refreshAll();
      onNotify(`Đã gỡ "${label}".`);
    });

  const handleSignIn = (accountId: DriveAccountId, label: string, scope: DriveAuthScope) =>
    run(async () => {
      setWaitingAccount(accountId);
      try {
        onNotify(`Đang mở ${selectedBrowser.name} để đăng nhập ${label}...`);
        const status = await window.frameBackup!.signInGoogleDrive(selectedBrowser.id, accountId, scope);
        await refreshAll();
        if (status.signedIn) onNotify(`✅ Đã kết nối ${label}: ${status.email}`);
        else if (status.error) onNotify(`❌ ${status.error}`);
      } finally {
        setWaitingAccount(null);
      }
    });

  const handleSignOut = (accountId: DriveAccountId, label: string) =>
    run(async () => {
      await window.frameBackup!.signOutGoogleDrive(accountId);
      await refreshAll();
      onNotify(`Đã đăng xuất ${label}.`);
    });

  const handleImportCreds = () =>
    run(async () => {
      const res = await window.frameBackup!.importDriveCredentials();
      onNotify(res.message);
      await refreshAll();
    });

  const handleUseBuiltIn = () =>
    run(async () => {
      await window.frameBackup!.useBuiltInGoogleClient();
      await refreshAll();
      onNotify('Đã quay về cấu hình Google mặc định của app. Hãy đăng nhập lại.');
    });

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !waitingAccount) onClose();
      }}
    >
      <div className="bg-[#1e1e24] border border-[#3e3e4b] rounded-xl w-[820px] max-w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-5 py-4 border-b border-[#2b2b34] flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-lg text-zinc-100">
            <Cloud className="w-5 h-5 text-purple-400" />
            Tài khoản Google Drive ({list.filter((a) => a.signedIn).length}/{list.length} đang kết nối)
          </div>
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#272730] hover:bg-[#32323e] text-zinc-300 text-sm"
          >
            <X className="w-3.5 h-3.5" /> Đóng
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-sm">
          {/* Trình duyệt & Thêm tài khoản mới */}
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-zinc-300 text-[12px] flex-1 min-w-[260px]">
              <Globe className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
              <span className="shrink-0">Mở bằng:</span>
              <select
                value={selectedBrowser.id}
                onChange={(e) => chooseBrowser(e.target.value)}
                className="flex-1 min-w-0 bg-[#101013] border border-[#2b2b34] rounded px-2 py-1.5 text-[12px] text-zinc-100 outline-none"
              >
                {browsers.map((b) => (
                  <option key={b.id} value={b.id} className="bg-[#202024]">
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleAddAccount();
                }}
                placeholder="Tên Drive mới (vd: Khách A)..."
                className="bg-[#101013] border border-[#2b2b34] rounded px-2.5 py-1.5 text-[12px] text-zinc-100 outline-none w-48"
              />
              <button
                disabled={busy}
                onClick={() => void handleAddAccount()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-[12px] font-semibold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> Thêm Drive
              </button>
            </div>
          </div>

          {/* Danh sách động tất cả tài khoản */}
          <div className="space-y-3">
            {list.map((acct) => {
              const id = acct.accountId || 'primary';
              const label = acct.label || (id === 'primary' ? 'Drive 1 (Chính)' : id);
              const isPrimary = id === 'primary';
              const isWaiting = waitingAccount === id;
              const reqScope = getScopeFor(acct);
              const freeBytes =
                acct.quotaLimitBytes && acct.quotaUsageBytes !== undefined
                  ? Math.max(0, acct.quotaLimitBytes - acct.quotaUsageBytes)
                  : undefined;

              return (
                <div
                  key={id}
                  className={`p-4 rounded-lg border space-y-2.5 ${
                    acct.signedIn ? 'bg-emerald-500/10 border-emerald-500/35' : 'bg-[#141418] border-[#2b2b34]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold text-zinc-100 text-[13.5px] flex items-center gap-2 min-w-0">
                      <span className="truncate">{label}</span>
                      {acct.signedIn && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10.5px] font-semibold shrink-0">
                          <CheckCircle2 className="w-3 h-3" /> Đã kết nối
                        </span>
                      )}
                      {isPrimary && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-200 text-[10px] font-semibold shrink-0">
                          Mặc định Cột 4
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {acct.signedIn && (
                        <span className="px-2 py-0.5 rounded bg-[#202028] border border-[#343440] text-[10.5px] text-zinc-300">
                          {acct.scope === 'drive' ? 'Toàn quyền Drive' : 'Cơ bản (drive.file)'}
                        </span>
                      )}
                      {!isPrimary && (
                        <button
                          disabled={busy}
                          onClick={() => void handleRemoveAccount(id, label)}
                          title="Gỡ tài khoản này"
                          className="p-1 rounded hover:bg-red-600/30 text-zinc-400 hover:text-red-300 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {acct.signedIn ? (
                    <div className="space-y-2 text-[12px]">
                      <div className="text-zinc-200">
                        👤 {acct.displayName} <span className="text-zinc-400">({acct.email})</span>
                        {freeBytes !== undefined && acct.quotaLimitBytes && (
                          <span className="ml-2 text-zinc-300">
                            · Trống <strong className="text-emerald-300">{formatBytes(freeBytes)}</strong> /{' '}
                            {formatBytes(acct.quotaLimitBytes)}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={reqScope}
                          onChange={(e) => setScopeFor(id, e.target.value as DriveAuthScope)}
                          className="bg-[#101013] border border-[#2b2b34] rounded px-2 py-1 text-[11.5px] text-zinc-200 outline-none"
                        >
                          <option value="drive">Toàn quyền Drive (khuyên dùng)</option>
                          <option value="drive.file">Cơ bản (drive.file)</option>
                        </select>
                        <button
                          disabled={busy}
                          onClick={() => void handleSignIn(id, label, reqScope)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#25252f] hover:bg-[#31313e] border border-[#3f3f4e] text-zinc-100 text-[11.5px] font-semibold"
                        >
                          <RefreshCw className="w-3 h-3" /> Đổi / Cấp lại quyền
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => void handleSignOut(id, label)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600/20 hover:bg-red-600/35 border border-red-500/40 text-red-200 text-[11.5px] font-semibold"
                        >
                          <LogOut className="w-3 h-3" /> Đăng xuất
                        </button>
                      </div>
                    </div>
                  ) : isWaiting ? (
                    <div className="flex items-center justify-between gap-2 py-1 text-[12px]">
                      <div className="flex items-center gap-2 text-purple-200">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Đang chờ đăng nhập {label} trên {selectedBrowser.name}...
                      </div>
                      <button
                        onClick={() => void window.frameBackup?.cancelGoogleSignIn()}
                        className="px-2.5 py-1 rounded bg-[#2a2a32] hover:bg-[#34343e] text-zinc-300 text-[11px]"
                      >
                        Huỷ
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1.5 text-[11.5px] flex-1 min-w-[240px]">
                        <ShieldCheck className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                        <select
                          value={reqScope}
                          onChange={(e) => setScopeFor(id, e.target.value as DriveAuthScope)}
                          className="flex-1 min-w-0 bg-[#101013] border border-[#2b2b34] rounded px-2 py-1.5 text-[11.5px] text-zinc-100 outline-none"
                        >
                          <option value="drive">Toàn quyền Drive — tải link, share quyền & Drive↔Drive</option>
                          <option value="drive.file">Cơ bản (drive.file) — chỉ upload thư mục đã chọn</option>
                        </select>
                      </div>
                      <button
                        disabled={busy || noClient}
                        onClick={() => void handleSignIn(id, label, reqScope)}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-bold text-[12px]"
                      >
                        <LogIn className="w-3.5 h-3.5" /> Đăng nhập {label}
                      </button>
                      {acct.error && (
                        <div className="w-full p-2 rounded bg-red-500/15 border border-red-500/40 text-red-200 text-[11px]">
                          {acct.error}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="text-[11.5px] text-zinc-400 leading-relaxed px-1">
            Mẹo: Bấm <strong>+ Thêm Drive</strong> để kết nối bao nhiêu tài khoản Google tùy thích (không giới hạn).
            Chọn quyền <strong>Toàn quyền Drive</strong> để tải link bất kỳ, bật quyền xem công khai & sao lưu Drive↔Drive.
          </div>

          {noClient && (
            <div className="p-2.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[12px]">
              Bản app này chưa được nhúng sẵn cấu hình Google. Người build app cần đặt file{' '}
              <code>build/google-oauth-client.json</code> rồi build lại — hoặc dùng mục Nâng cao bên dưới.
            </div>
          )}

          {/* Nâng cao: Google Cloud riêng */}
          <div className="rounded-lg border border-[#2b2b34]">
            <button
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full flex items-center justify-between px-3 py-2 text-zinc-400 hover:text-zinc-200 text-[12.5px]"
            >
              <span>Nâng cao: dùng Google Cloud riêng (credentials.json)</span>
              <ChevronDown className={`w-4 h-4 transition ${showAdvanced || noClient ? 'rotate-180' : ''}`} />
            </button>
            {(showAdvanced || noClient) && (
              <div className="px-3 pb-3 space-y-2 text-zinc-400 text-[12px]">
                <div>
                  Đang dùng:{' '}
                  <strong className="text-zinc-200">
                    {authStatus.clientSource === 'custom'
                      ? 'credentials.json tự nạp'
                      : authStatus.clientSource === 'built-in'
                      ? 'cấu hình mặc định của app'
                      : 'chưa có'}
                  </strong>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    disabled={busy}
                    onClick={handleImportCreds}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#25252f] hover:bg-[#31313e] border border-[#3f3f4e] text-zinc-100"
                  >
                    <FileKey2 className="w-3.5 h-3.5 text-amber-400" /> Chọn file credentials.json
                  </button>
                  {authStatus.clientSource === 'custom' && (
                    <button
                      disabled={busy}
                      onClick={handleUseBuiltIn}
                      className="px-3 py-1.5 rounded-lg bg-[#25252f] hover:bg-[#31313e] border border-[#3f3f4e] text-zinc-100"
                    >
                      Quay về cấu hình mặc định
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
