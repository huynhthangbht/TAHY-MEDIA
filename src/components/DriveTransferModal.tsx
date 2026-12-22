import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Cloud,
  CloudDownload,
  ExternalLink,
  FolderOpen,
  Link2,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import {
  formatBytes,
  type DriveAccountId,
  type DriveAuthStatus,
  type DriveLinkInspectResult,
  type DriveTransferProgressEvent,
  type DriveTransferSummary,
} from '../types/framebackup';
import { FileIcon, remoteFileMediaType } from './FileIcon';

interface DriveTransferModalProps {
  open: boolean;
  onClose: () => void;
  accounts: DriveAuthStatus[];
  defaultDestLink?: string;
  onOpenAuth: () => void;
  onOpenShare?: (urlOrId: string, name?: string) => void;
  onNotify: (msg: string) => void;
}

type ModalTab = 'link' | 'cloud-to-cloud';

export function DriveTransferModal({
  open,
  onClose,
  accounts,
  defaultDestLink = '',
  onOpenAuth,
  onOpenShare,
  onNotify,
}: DriveTransferModalProps) {
  const [tab, setTab] = useState<ModalTab>('link');

  // Tab 1: Từ link bất kỳ -> Tải về máy (không nén) hoặc Copy thẳng sang Drive
  const [sourceLink, setSourceLink] = useState('');
  const [inspectAccount, setInspectAccount] = useState<DriveAccountId>('primary');
  const [inspecting, setInspecting] = useState(false);
  const [inspectResult, setInspectResult] = useState<DriveLinkInspectResult | null>(null);
  const [localDestDir, setLocalDestDir] = useState('');
  const [directDestLink, setDirectDestLink] = useState(defaultDestLink);
  const [directDestAccount, setDirectDestAccount] = useState<DriveAccountId>('primary');

  // Tab 2: Drive A <-> Drive B (bất kỳ cặp nào trong danh sách tài khoản không giới hạn)
  const [c2cSourceAccount, setC2cSourceAccount] = useState<DriveAccountId>('primary');
  const [c2cDestAccount, setC2cDestAccount] = useState<DriveAccountId>('secondary');
  const [c2cSourceLink, setC2cSourceLink] = useState('');
  const [c2cDestLink, setC2cDestLink] = useState('');

  // Tiến trình chung
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<DriveTransferProgressEvent | null>(null);
  const [summary, setSummary] = useState<DriveTransferSummary | null>(null);

  useEffect(() => {
    if (defaultDestLink && !directDestLink) {
      setDirectDestLink(defaultDestLink);
    }
  }, [defaultDestLink, directDestLink]);

  useEffect(() => {
    if (!open || !window.frameBackup?.onDriveTransferProgress) return;
    return window.frameBackup.onDriveTransferProgress((ev) => {
      setProgress(ev);
    });
  }, [open]);

  if (!open) return null;

  const accountList = accounts.length > 0 ? accounts : [{ hasCredentials: false, signedIn: false, accountId: 'primary', label: 'Drive 1 (Chính)' }];
  const formatAccountOption = (a: DriveAuthStatus) =>
    `${a.label || a.accountId || 'Drive'}${a.signedIn && a.email ? ` (${a.email})` : ' (chưa đăng nhập)'}`;
  const isAccountSignedIn = (id: DriveAccountId) => Boolean(accountList.find((a) => (a.accountId || 'primary') === id)?.signedIn);

  const handleInspect = async () => {
    const api = window.frameBackup;
    if (!api?.inspectDriveLink) return;
    if (!sourceLink.trim()) {
      onNotify('Hãy dán link file hoặc thư mục Google Drive cần kiểm tra.');
      return;
    }
    setInspecting(true);
    setInspectResult(null);
    setSummary(null);
    try {
      const res = await api.inspectDriveLink({ urlOrId: sourceLink.trim(), accountId: inspectAccount });
      setInspectResult(res);
      if (res.ok) {
        onNotify(`✅ Đã đọc link "${res.name}" — ${res.totalFiles ?? 0} file (${formatBytes(res.totalBytes ?? 0)})`);
      } else if (res.error) {
        onNotify(`⚠️ ${res.error}`);
      }
    } finally {
      setInspecting(false);
    }
  };

  const handlePickLocalDir = async () => {
    const dir = await window.frameBackup?.pickDirectory('Chọn thư mục lưu file tải từ Google Drive (không nén)');
    if (dir) setLocalDestDir(dir);
  };

  const handleDownloadToLocal = async () => {
    const api = window.frameBackup;
    if (!api?.downloadDriveToLocal) return;
    if (!sourceLink.trim()) {
      onNotify('Hãy dán link file hoặc thư mục Google Drive cần tải.');
      return;
    }
    let dest = localDestDir.trim();
    if (!dest) {
      const picked = await api.pickDirectory('Chọn thư mục lưu file tải về (không nén)');
      if (!picked) return;
      dest = picked;
      setLocalDestDir(picked);
    }
    setRunning(true);
    setSummary(null);
    setProgress(null);
    try {
      const res = await api.downloadDriveToLocal({
        jobId: `dl-${Date.now()}`,
        urlOrId: sourceLink.trim(),
        destDir: dest,
        accountId: inspectAccount,
        createRootSubfolder: true,
      });
      setSummary(res);
      if (res.success) onNotify(`✅ Đã tải ${res.filesDone}/${res.totalFiles} file (không nén) về máy!`);
      else if (res.error) onNotify(`⚠️ ${res.error}`);
    } finally {
      setRunning(false);
    }
  };

  const handleCopyLinkToDrive = async () => {
    const api = window.frameBackup;
    if (!api?.copyDriveToDrive) return;
    if (!sourceLink.trim() || !directDestLink.trim()) {
      onNotify('Hãy nhập cả link nguồn và link thư mục Drive đích.');
      return;
    }
    setRunning(true);
    setSummary(null);
    setProgress(null);
    try {
      const res = await api.copyDriveToDrive({
        jobId: `c2d-${Date.now()}`,
        sourceUrlOrId: sourceLink.trim(),
        sourceAccountId: inspectAccount,
        destFolderUrlOrId: directDestLink.trim(),
        destAccountId: directDestAccount,
        createRootSubfolder: true,
      });
      setSummary(res);
      if (res.success) onNotify(`✅ Đã copy thẳng ${res.filesDone}/${res.totalFiles} file sang Drive (không tốn ổ cứng)!`);
      else if (res.error) onNotify(`⚠️ ${res.error}`);
    } finally {
      setRunning(false);
    }
  };

  const handleCloudToCloud = async () => {
    const api = window.frameBackup;
    if (!api?.copyDriveToDrive) return;
    const srcAcc = c2cSourceAccount;
    const dstAcc = c2cDestAccount;
    if (!isAccountSignedIn(srcAcc) || !isAccountSignedIn(dstAcc)) {
      onNotify('Cần đăng nhập cả tài khoản nguồn và đích để sao lưu qua lại.');
      onOpenAuth();
      return;
    }
    if (!c2cSourceLink.trim() || !c2cDestLink.trim()) {
      onNotify('Hãy dán cả link nguồn và link thư mục đích trên Drive.');
      return;
    }
    setRunning(true);
    setSummary(null);
    setProgress(null);
    try {
      const res = await api.copyDriveToDrive({
        jobId: `c2c-${Date.now()}`,
        sourceUrlOrId: c2cSourceLink.trim(),
        sourceAccountId: srcAcc,
        destFolderUrlOrId: c2cDestLink.trim(),
        destAccountId: dstAcc,
        createRootSubfolder: true,
      });
      setSummary(res);
      if (res.success) onNotify(`✅ Sao lưu Drive↔Drive xong: ${res.filesDone}/${res.totalFiles} file!`);
      else if (res.error) onNotify(`⚠️ ${res.error}`);
    } finally {
      setRunning(false);
    }
  };

  const handleCancel = () => {
    void window.frameBackup?.cancelDriveTransfer?.();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !running) onClose();
      }}
    >
      <div className="bg-[#1e1e24] border border-[#3e3e4b] rounded-xl w-[820px] max-w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#2b2b34] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-bold text-base text-zinc-100">
            <ArrowLeftRight className="w-5 h-5 text-purple-400" />
            Google Drive: Tải Link bất kỳ & Sao lưu 2 Drive
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onOpenAuth}
              className="px-2.5 py-1 rounded-md bg-[#272730] hover:bg-[#32323e] border border-[#3c3c49] text-zinc-200 text-xs"
            >
              Quản lý tài khoản
            </button>
            <button
              disabled={running}
              onClick={onClose}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#272730] hover:bg-[#32323e] disabled:opacity-40 text-zinc-300 text-xs"
            >
              <X className="w-3.5 h-3.5" /> Đóng
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 flex gap-2 border-b border-[#2b2b34]">
          <button
            onClick={() => setTab('link')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition ${
              tab === 'link'
                ? 'border-purple-400 text-purple-200 bg-purple-500/10'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Link Drive bất kỳ → Máy / Drive
          </button>
          <button
            onClick={() => setTab('cloud-to-cloud')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-t-lg border-b-2 transition ${
              tab === 'cloud-to-cloud'
                ? 'border-sky-400 text-sky-200 bg-sky-500/10'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Drive ↔ Drive (Nhiều tài khoản)
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {tab === 'link' ? (
            <>
              <div className="space-y-2">
                <label className="text-zinc-300 font-semibold block">
                  Link file hoặc thư mục Google Drive của người khác gửi
                </label>
                <div className="flex gap-2">
                  <div className="flex-1 flex items-center gap-2 bg-[#101013] border border-[#2b2b34] rounded-lg px-2.5 py-2">
                    <Link2 className="w-4 h-4 text-zinc-500 shrink-0" />
                    <input
                      type="text"
                      value={sourceLink}
                      onChange={(e) => setSourceLink(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleInspect();
                      }}
                      placeholder="https://drive.google.com/drive/folders/... hoặc /file/d/..."
                      className="w-full bg-transparent text-zinc-100 outline-none"
                    />
                  </div>
                  <select
                    value={inspectAccount}
                    onChange={(e) => setInspectAccount(e.target.value as DriveAccountId)}
                    className="bg-[#101013] border border-[#2b2b34] rounded-lg px-2 py-1 text-zinc-200 outline-none max-w-[190px]"
                    title="Tài khoản dùng để đọc link nguồn"
                  >
                    {accountList.map((a) => (
                      <option key={a.accountId || 'primary'} value={a.accountId || 'primary'}>
                        {formatAccountOption(a)}
                      </option>
                    ))}
                  </select>
                  <button
                    disabled={inspecting || running || !sourceLink.trim()}
                    onClick={() => void handleInspect()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-semibold shrink-0"
                  >
                    {inspecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    Kiểm tra
                  </button>
                </div>
              </div>

              {inspectResult && (
                <div
                  className={`p-3 rounded-lg border space-y-2 ${
                    inspectResult.ok
                      ? 'bg-[#141418] border-[#2b2b34]'
                      : 'bg-red-500/10 border-red-500/40 text-red-200'
                  }`}
                >
                  {inspectResult.ok ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-semibold text-zinc-100 truncate">
                          {inspectResult.isFolder ? '📁' : '📄'} {inspectResult.name}
                        </div>
                        <div className="text-zinc-300 shrink-0">
                          {inspectResult.totalFiles ?? 0} file ·{' '}
                          <strong className="text-emerald-300">{formatBytes(inspectResult.totalBytes ?? 0)}</strong>
                        </div>
                      </div>
                      {inspectResult.files.length > 0 && (
                        <div className="max-h-36 overflow-auto border border-[#26262f] rounded bg-[#101014]">
                          <table className="w-full text-left border-collapse text-[11px]">
                            <tbody>
                              {inspectResult.files.slice(0, 50).map((f) => (
                                <tr key={f.id} className="border-b border-white/[0.04]">
                                  <td className="py-1 px-2 flex items-center gap-1.5 truncate max-w-[420px]">
                                    <FileIcon type={remoteFileMediaType(f)} />
                                    <span className="truncate">{f.name}</span>
                                  </td>
                                  <td className="py-1 px-2 text-zinc-400 text-right whitespace-nowrap">
                                    {f.isFolder ? 'Folder' : formatBytes(f.sizeBytes)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {inspectResult.truncated && (
                        <div className="text-amber-300 text-[11px]">
                          Lưu ý: thư mục quá lớn, đã hiển thị/quét tối đa 5.000 file đầu.
                        </div>
                      )}
                      {(inspectResult.googleDocsCount ?? 0) > 0 && (
                        <div className="text-amber-300 text-[11px]">
                          Có {inspectResult.googleDocsCount} file Google Docs/Sheets/Slides sẽ được bỏ qua khi tải/copy gốc.
                        </div>
                      )}
                    </>
                  ) : (
                    <div>{inspectResult.error}</div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Option A: Tải về máy không nén */}
                <div className="p-3.5 rounded-lg bg-[#141418] border border-[#2b2b34] space-y-2.5">
                  <div className="font-bold text-zinc-100 flex items-center gap-1.5">
                    <CloudDownload className="w-4 h-4 text-emerald-400" />
                    Tải về máy (Không nén)
                  </div>
                  <div className="text-zinc-400 text-[11px]">
                    Giữ nguyên tên file, thư mục con & kiểm tra MD5.
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={localDestDir}
                      onChange={(e) => setLocalDestDir(e.target.value)}
                      placeholder="Chọn thư mục lưu trên máy..."
                      className="flex-1 min-w-0 bg-[#101013] border border-[#2b2b34] rounded px-2 py-1.5 text-zinc-100 outline-none"
                    />
                    <button
                      onClick={() => void handlePickLocalDir()}
                      className="px-2 py-1.5 rounded bg-[#272730] hover:bg-[#343440] text-zinc-200 shrink-0"
                    >
                      <FolderOpen className="w-4 h-4" />
                    </button>
                  </div>
                  <button
                    disabled={running || !sourceLink.trim()}
                    onClick={() => void handleDownloadToLocal()}
                    className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold"
                  >
                    Tải thẳng về máy (Không nén)
                  </button>
                </div>

                {/* Option B: Copy thẳng sang Drive không tốn ổ cứng */}
                <div className="p-3.5 rounded-lg bg-[#141418] border border-[#2b2b34] space-y-2.5">
                  <div className="font-bold text-zinc-100 flex items-center gap-1.5">
                    <Cloud className="w-4 h-4 text-purple-400" />
                    Copy thẳng sang Drive (0 ổ cứng)
                  </div>
                  <div className="text-zinc-400 text-[11px]">
                    Copy trực tiếp trên máy chủ Google (hoặc RAM stream nếu khác tài khoản).
                  </div>
                  <select
                    value={directDestAccount}
                    onChange={(e) => setDirectDestAccount(e.target.value as DriveAccountId)}
                    className="w-full bg-[#101013] border border-[#2b2b34] rounded px-2 py-1.5 text-zinc-200 outline-none"
                  >
                    {accountList.map((a) => (
                      <option key={a.accountId || 'primary'} value={a.accountId || 'primary'}>
                        Lưu vào {formatAccountOption(a)}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={directDestLink}
                    onChange={(e) => setDirectDestLink(e.target.value)}
                    placeholder="Dán link thư mục Drive đích của bạn..."
                    className="w-full bg-[#101013] border border-[#2b2b34] rounded px-2 py-1.5 text-zinc-100 outline-none"
                  />
                  <button
                    disabled={running || !sourceLink.trim() || !directDestLink.trim()}
                    onClick={() => void handleCopyLinkToDrive()}
                    className="w-full py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white font-bold"
                  >
                    Copy thẳng sang Drive (Không tải về máy)
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="p-3 rounded-lg bg-sky-950/30 border border-sky-700/40 flex flex-wrap items-center justify-between gap-2">
                <div className="text-sky-100">
                  Đang có <strong>{accountList.filter((a) => a.signedIn).length}/{accountList.length}</strong> tài khoản Google Drive kết nối (không giới hạn số lượng).
                </div>
                <button
                  onClick={onOpenAuth}
                  className="px-2.5 py-1 rounded bg-sky-600/30 hover:bg-sky-600/50 border border-sky-500/40 text-sky-100 font-semibold"
                >
                  Quản lý / Thêm Drive
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-zinc-300 font-semibold block">Từ tài khoản nguồn</label>
                  <select
                    value={c2cSourceAccount}
                    onChange={(e) => setC2cSourceAccount(e.target.value)}
                    className="w-full bg-[#101013] border border-[#2b2b34] rounded-lg px-2.5 py-2 text-zinc-100 outline-none"
                  >
                    {accountList.map((a) => (
                      <option key={a.accountId || 'primary'} value={a.accountId || 'primary'}>
                        {formatAccountOption(a)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-zinc-300 font-semibold block">Sang tài khoản đích</label>
                  <select
                    value={c2cDestAccount}
                    onChange={(e) => setC2cDestAccount(e.target.value)}
                    className="w-full bg-[#101013] border border-[#2b2b34] rounded-lg px-2.5 py-2 text-zinc-100 outline-none"
                  >
                    {accountList.map((a) => (
                      <option key={a.accountId || 'primary'} value={a.accountId || 'primary'}>
                        {formatAccountOption(a)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-zinc-300 font-semibold block">
                  Link file/thư mục nguồn
                </label>
                <input
                  type="text"
                  value={c2cSourceLink}
                  onChange={(e) => setC2cSourceLink(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/..."
                  className="w-full bg-[#101013] border border-[#2b2b34] rounded-lg px-3 py-2 text-zinc-100 outline-none"
                />
              </div>

              <div className="space-y-2">
                <label className="text-zinc-300 font-semibold block">
                  Link thư mục đích
                </label>
                <input
                  type="text"
                  value={c2cDestLink}
                  onChange={(e) => setC2cDestLink(e.target.value)}
                  placeholder="https://drive.google.com/drive/folders/..."
                  className="w-full bg-[#101013] border border-[#2b2b34] rounded-lg px-3 py-2 text-zinc-100 outline-none"
                />
              </div>

              <div className="text-[11px] text-zinc-400 leading-relaxed">
                Hệ thống ưu tiên <strong>copy trực tiếp trên server Google (0 byte qua máy tính)</strong>. Nếu file chưa
                được share chéo giữa 2 tài khoản, app tự chuyển sang <strong>RAM Stream Pipe (0 byte ghi xuống ổ cứng)</strong>{' '}
                và giữ nguyên file gốc (không nén).
              </div>

              <button
                disabled={running || !c2cSourceLink.trim() || !c2cDestLink.trim()}
                onClick={() => void handleCloudToCloud()}
                className="w-full py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-bold text-[13px]"
              >
                Bắt đầu sao lưu trực tiếp Drive → Drive
              </button>
            </div>
          )}

          {/* Progress */}
          {progress && (running || progress.status !== 'completed') && (
            <div className="p-3 rounded-lg bg-[#141418] border border-[#2b2b34] space-y-2">
              <div className="flex items-center justify-between gap-2 text-zinc-200">
                <span className="truncate font-semibold">{progress.currentFile}</span>
                <span className="shrink-0 text-zinc-400">
                  {progress.filesDone}/{progress.totalFiles} · {progress.percent}%
                  {progress.speedMBs > 0 ? ` · ${progress.speedMBs.toFixed(1)} MB/s` : ''}
                </span>
              </div>
              <div className="w-full h-2 rounded bg-[#272730] overflow-hidden">
                <div
                  className="h-full bg-purple-500 transition-all"
                  style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-zinc-400">
                <span>
                  {progress.mode === 'drive-copy'
                    ? 'Server-side copy (0 byte qua máy)'
                    : progress.mode === 'drive-stream'
                    ? 'RAM Stream (0 byte ổ cứng)'
                    : 'Tải trực tiếp (không nén)'}
                </span>
                {running && (
                  <button
                    onClick={handleCancel}
                    className="px-2.5 py-0.5 rounded bg-red-600/30 hover:bg-red-600/50 text-red-200 font-semibold"
                  >
                    Huỷ
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Summary */}
          {summary && (
            <div
              className={`p-3 rounded-lg border space-y-1.5 ${
                summary.success
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100'
                  : 'bg-red-500/10 border-red-500/35 text-red-100'
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                {summary.success && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                {summary.success ? 'Hoàn tất!' : `Chưa hoàn tất: ${summary.error || 'Có lỗi xảy ra'}`}
              </div>
              <div className="text-[11.5px] opacity-90">
                Xong: <strong>{summary.filesDone}/{summary.totalFiles}</strong> file
                {summary.skippedFiles > 0 ? ` · Bỏ qua trùng: ${summary.skippedFiles}` : ''}
                {(summary.serverCopiedFiles ?? 0) > 0 ? ` · Server copy: ${summary.serverCopiedFiles}` : ''}
                {(summary.streamCopiedFiles ?? 0) > 0 ? ` · RAM stream: ${summary.streamCopiedFiles}` : ''}
                {summary.failedFiles > 0 ? ` · Lỗi: ${summary.failedFiles}` : ''}
                {(summary.skippedGoogleDocs ?? 0) > 0 ? ` · Bỏ qua Google Docs: ${summary.skippedGoogleDocs}` : ''}
              </div>
              {summary.destPathOrLink && (
                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  <button
                    onClick={() => {
                      if (summary.kind === 'download') {
                        void window.frameBackup?.openPath(summary.destPathOrLink!);
                      } else {
                        void window.frameBackup?.openExternalUrl(summary.destPathOrLink!);
                      }
                    }}
                    className="inline-flex items-center gap-1 text-[11.5px] underline text-purple-200 hover:text-white"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {summary.kind === 'download' ? 'Mở thư mục vừa tải' : 'Mở thư mục Drive đích'}
                  </button>
                  {summary.kind === 'drive-to-drive' && onOpenShare && (
                    <button
                      onClick={() => onOpenShare(summary.destPathOrLink!)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold"
                    >
                      Share link & mở quyền xem
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
