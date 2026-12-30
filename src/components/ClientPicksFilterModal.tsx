import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Loader2,
  X,
  Zap,
} from 'lucide-react';
import { joinPath } from '../lib/paths';
import type {
  ClientAlbumLink,
  DriveAccountId,
  DriveAuthStatus,
} from '../types/framebackup';
import { DriveFolderBrowser } from './DriveFolderBrowser';
import { TransferRouteInfo } from './TransferRouteInfo';

interface ClientPicksFilterModalProps {
  album: ClientAlbumLink | null;
  defaultRootDir: string;
  driveAccounts: DriveAuthStatus[];
  onClose: () => void;
  onNotify: (msg: string) => void;
}

/**
 * v1.8.4: Modal `⚡ Lọc ảnh khách chọn` tích hợp ngay trong từng Album ở tab GỬI KHÁCH.
 * Tự động nạp 100% danh sách ảnh khách chọn từ album, cho chọn tự do cả Nguồn (SSD / Drive) lẫn Đích xuất chi tiết:
 * - Đích 1: Xuất về SSD / Máy Mac (chọn chính xác thư mục đích + tên thư mục con KHACH_CHON, hiển thị full path + Mở Finder).
 * - Đích 2: Xuất lên Google Drive (chọn tài khoản + chọn chính xác thư mục đích + tên thư mục con KHACH_CHON, hiển thị Từ → Đến + Mở Drive + Telegram).
 */
export function ClientPicksFilterModal({
  album,
  defaultRootDir,
  driveAccounts,
  onClose,
  onNotify,
}: ClientPicksFilterModalProps) {
  const hasDriveSource = Boolean(album?.sourceType === 'drive' && album.driveFolderId);
  const signedInAccounts = useMemo(() => driveAccounts.filter((a) => a.signedIn), [driveAccounts]);

  // Nguồn ảnh gốc
  const [sourceType, setSourceType] = useState<'local' | 'drive'>('local');
  const [localSourceDir, setLocalSourceDir] = useState('');

  // Đích xuất linh hoạt: SSD / Máy Mac hoặc Google Drive
  const [destType, setDestType] = useState<'ssd' | 'drive'>('ssd');
  const [destSsdBaseDir, setDestSsdBaseDir] = useState('');
  const [destSubfolder, setDestSubfolder] = useState('KHACH_CHON');

  const [destDriveAccountId, setDestDriveAccountId] = useState<DriveAccountId>('primary');
  const [destDriveFolderId, setDestDriveFolderId] = useState('');
  const [destDriveFolderName, setDestDriveFolderName] = useState('');
  const [driveBrowserOpen, setDriveBrowserOpen] = useState(false);

  const [busy, setBusy] = useState(false);
  const [statusLine, setStatusLine] = useState('');
  const [resultMsg, setResultMsg] = useState('');
  const [resultError, setResultError] = useState('');
  const [resultMissing, setResultMissing] = useState<string[]>([]);
  const [resultLocalDir, setResultLocalDir] = useState('');
  const [resultDriveLink, setResultDriveLink] = useState('');

  useEffect(() => {
    if (!album) return;
    const isDriveAlbum = album.sourceType === 'drive' && Boolean(album.driveFolderId);
    setSourceType(isDriveAlbum ? 'drive' : 'local');
    const initLocal = album.sourceType === 'ssd' && album.albumDir ? album.albumDir : defaultRootDir || '';
    setLocalSourceDir(initLocal);
    setDestType(isDriveAlbum ? 'drive' : 'ssd');
    setDestSsdBaseDir(initLocal);
    setDestSubfolder('KHACH_CHON');

    const acc = album.driveAccountId || signedInAccounts[0]?.accountId || 'primary';
    setDestDriveAccountId(acc);
    setDestDriveFolderId(album.driveFolderId || '');
    setDestDriveFolderName(isDriveAlbum ? album.title : '');
    setDriveBrowserOpen(false);
    setStatusLine('');
    setResultMsg('');
    setResultError('');
    setResultMissing([]);
    setResultLocalDir('');
    setResultDriveLink('');
  }, [album, defaultRootDir, signedInAccounts]);

  const picks = useMemo(() => album?.pickedFiles || [], [album]);
  const pickNames = useMemo(() => picks.map((p) => p.name).filter(Boolean), [picks]);

  if (!album) return null;

  const srcDriveAccId: DriveAccountId = album.driveAccountId || 'primary';
  const srcDriveEmail =
    driveAccounts.find((a) => (a.accountId || 'primary') === srcDriveAccId)?.email || srcDriveAccId;
  const dstDriveEmail =
    driveAccounts.find((a) => (a.accountId || 'primary') === destDriveAccountId)?.email || destDriveAccountId;
  const cleanSub = destSubfolder.trim() || 'KHACH_CHON';

  const fullDestSsdPath = destSsdBaseDir.trim() ? joinPath(destSsdBaseDir.trim(), cleanSub) : '';
  const srcDriveUrl = album.driveFolderId ? `https://drive.google.com/drive/folders/${album.driveFolderId}` : undefined;
  const dstDriveUrl =
    resultDriveLink || (destDriveFolderId ? `https://drive.google.com/drive/folders/${destDriveFolderId}` : undefined);

  const routeFromText =
    sourceType === 'drive'
      ? `${srcDriveEmail} / ${album.title}`
      : localSourceDir.trim() || '(Chưa chọn thư mục ảnh gốc)';
  const routeToText =
    destType === 'ssd'
      ? fullDestSsdPath || '(Chưa chọn thư mục đích SSD)'
      : `${dstDriveEmail} / ${destDriveFolderName || '(Chưa chọn thư mục Drive)'} / ${cleanSub}`;

  const resolveDrivePickedFiles = async (): Promise<Array<{ id: string; name: string; sizeBytes?: number }>> => {
    if (!album.driveFolderId) return [];
    const api = window.frameBackup;
    const direct = picks.filter((p) => p.id && !p.id.includes('/') && !p.id.includes('\\'));
    if (direct.length === picks.length && direct.length > 0) {
      return direct.map((p) => ({ id: p.id, name: p.name }));
    }
    const scanned = await api?.scanDriveForCull?.(srcDriveAccId, album.driveFolderId);
    if (!scanned?.ok) return direct.map((p) => ({ id: p.id, name: p.name }));
    const stemSet = new Set(pickNames.map((n) => n.replace(/\.[^.]+$/, '').toLowerCase()));
    return scanned.items
      .filter((it) => stemSet.has(it.name.replace(/\.[^.]+$/, '').toLowerCase()))
      .map((it) => ({ id: it.id, name: it.name, sizeBytes: it.sizeBytes }));
  };

  const handleRunExport = async () => {
    const api = window.frameBackup;
    if (!api || picks.length === 0) return;

    setResultMsg('');
    setResultError('');
    setResultMissing([]);
    setResultLocalDir('');
    setResultDriveLink('');

    // === ĐÍCH 1: XUẤT VỀ SSD / MÁY MAC ===
    if (destType === 'ssd') {
      if (!destSsdBaseDir.trim()) {
        onNotify('Hãy chọn thư mục đích trên SSD / Máy Mac.');
        return;
      }
      setBusy(true);
      try {
        if (sourceType === 'local') {
          if (!localSourceDir.trim()) {
            setResultError('Hãy chọn thư mục chứa ảnh gốc (RAW / JPG) trên máy.');
            return;
          }
          setStatusLine(`Đang so khớp & copy ${picks.length} mã ảnh vào ${fullDestSsdPath}...`);
          const res = await api.matchLocalClientPicks?.({
            sourceDir: localSourceDir.trim(),
            pickNames,
            destBaseDir: destSsdBaseDir.trim(),
            destSubfolderName: cleanSub,
          });
          if (!res) return;
          if (res.ok) {
            setResultMissing(res.missingNames || []);
            setResultLocalDir(res.destDir);
            setResultMsg(
              `Khớp ${res.matchedStems}/${res.totalRequested} mã ảnh — đã copy ${res.matchedFiles} file (RAW/JPG/XMP) vào ${res.destDir}`
            );
            onNotify(`✅ Đã lọc & copy ${res.matchedFiles} file khách chọn vào ${res.destDir}`);
          } else {
            setResultError(res.error || 'Lỗi lọc ảnh từ thư mục gốc.');
          }
        } else {
          // Nguồn Google Drive -> Tải về thư mục đích chi tiết trên SSD
          setStatusLine(`Đang tải ${picks.length} ảnh khách chọn từ Drive về ${fullDestSsdPath}...`);
          const resolved = await resolveDrivePickedFiles();
          if (resolved.length === 0) {
            setResultError('Không tìm thấy file khớp trên thư mục Google Drive của album.');
            return;
          }
          const res = await api.downloadDrivePickedFiles?.({
            accountId: srcDriveAccId,
            sourceFolderName: album.title,
            destDir: fullDestSsdPath,
            files: resolved,
            taskLabel: 'Lọc ảnh khách chọn (Drive → SSD)',
          });
          if (!res) return;
          if (res.ok) {
            setResultLocalDir(res.destDir);
            setResultMsg(
              `Đã tải ${res.downloaded}/${res.total} ảnh khách chọn${res.skipped ? ` (bỏ qua trùng ${res.skipped})` : ''} về ${res.destDir}`
            );
            onNotify(`✅ Đã tải ${res.downloaded} ảnh khách chọn về ${res.destDir}`);
          } else {
            setResultError(res.error || 'Tải ảnh khách chọn về SSD thất bại.');
          }
        }
      } finally {
        setBusy(false);
        setStatusLine('');
      }
      return;
    }

    // === ĐÍCH 2: XUẤT LÊN GOOGLE DRIVE ===
    if (!destDriveFolderId) {
      onNotify('Hãy chọn thư mục đích trên Google Drive.');
      return;
    }
    setBusy(true);
    try {
      if (sourceType === 'drive') {
        setStatusLine(`Đang gom ${picks.length} ảnh khách chọn sang ${routeToText}...`);
        const resolved = await resolveDrivePickedFiles();
        if (resolved.length === 0) {
          setResultError('Không tìm thấy file khớp trên thư mục Google Drive của album.');
          return;
        }
        if (srcDriveAccId === destDriveAccountId) {
          const res = await api.copyDrivePickedFiles?.({
            accountId: destDriveAccountId,
            sourceFolderId: album.driveFolderId!,
            sourceFolderName: album.title,
            destParentFolderId: destDriveFolderId,
            destParentName: destDriveFolderName || album.title,
            destSubfolderName: cleanSub,
            fileIds: resolved.map((f) => f.id),
            taskLabel: `Lọc ảnh khách chọn → ${cleanSub} (Drive)`,
          });
          if (!res) return;
          if (res.ok) {
            if (res.webViewLink) setResultDriveLink(res.webViewLink);
            setResultMsg(`Đã gom ${res.copied}/${res.total} ảnh khách chọn vào "${cleanSub}" trên Google Drive!`);
            onNotify(`✅ Đã gom ${res.copied}/${res.total} ảnh khách chọn lên Google Drive!`);
          } else {
            setResultError(res.error || 'Gom ảnh khách chọn lên Drive thất bại.');
          }
        } else {
          // Khác tài khoản Drive: tải tạm hoặc dùng copyDrivePickedFiles nếu đã share chéo
          const res = await api.copyDrivePickedFiles?.({
            accountId: destDriveAccountId,
            sourceFolderId: album.driveFolderId!,
            sourceFolderName: album.title,
            destParentFolderId: destDriveFolderId,
            destParentName: destDriveFolderName || album.title,
            destSubfolderName: cleanSub,
            fileIds: resolved.map((f) => f.id),
            taskLabel: `Lọc ảnh khách chọn → ${cleanSub} (Drive)`,
          });
          if (!res) return;
          if (res.ok) {
            if (res.webViewLink) setResultDriveLink(res.webViewLink);
            setResultMsg(`Đã gom ${res.copied}/${res.total} ảnh khách chọn vào "${cleanSub}" trên Google Drive!`);
            onNotify(`✅ Đã gom ${res.copied}/${res.total} ảnh khách chọn lên Google Drive!`);
          } else {
            setResultError(res.error || 'Không copy chéo tài khoản được (hãy chọn cùng tài khoản nguồn hoặc bật quyền xem link).');
          }
        }
      } else {
        // Nguồn SSD (RAW/JPG) -> Upload đúng các ảnh khớp lên thư mục Google Drive đích!
        if (!localSourceDir.trim()) {
          setResultError('Hãy chọn thư mục chứa ảnh gốc trên SSD / Máy Mac.');
          return;
        }
        setStatusLine(`Đang quét khớp ${picks.length} mã ảnh trên SSD...`);
        const found = await api.findLocalClientPickPaths?.(localSourceDir.trim(), pickNames);
        if (!found?.ok || found.matchedPaths.length === 0) {
          setResultError(found?.error || 'Không tìm thấy file khớp nào trong thư mục gốc trên máy.');
          setResultMissing(found?.missingNames || []);
          return;
        }
        setResultMissing(found.missingNames || []);
        setStatusLine(`Đang upload ${found.matchedPaths.length} file khớp lên ${routeToText}...`);
        const upRes = await api.uploadToGoogleDrive({
          accountId: destDriveAccountId,
          jobId: `client-picks-${Date.now()}`,
          parentFolderId: destDriveFolderId,
          folderName: destDriveFolderName || 'Google Drive',
          createProjectSubfolder: cleanSub,
          items: found.matchedPaths.map((fp) => ({
            localPath: fp,
            remoteName: fp.split(/[\\/]/).pop() || 'file',
          })),
          taskLabel: `Lọc ảnh khách chọn (SSD → ${cleanSub})`,
          origin: 'desktop',
          sourceLabel: localSourceDir.trim(),
          destLabel: routeToText,
        });
        if (upRes.success) {
          if (upRes.webViewLink) setResultDriveLink(upRes.webViewLink);
          setResultMsg(
            `Đã khớp ${found.matchedStems}/${found.totalRequested} mã ảnh & upload ${upRes.filesUploaded} file lên "${cleanSub}" trên Google Drive!`
          );
          onNotify(`✅ Đã upload ${upRes.filesUploaded} ảnh khách chọn lên Google Drive!`);
        } else {
          setResultError(upRes.error || 'Upload ảnh khách chọn lên Google Drive thất bại.');
        }
      }
    } finally {
      setBusy(false);
      setStatusLine('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[150] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => !busy && onClose()}
    >
      <div
        className="w-[94vw] max-w-[720px] max-h-[90vh] rounded-2xl bg-[#121215] border border-white/[0.14] shadow-2xl flex flex-col overflow-hidden text-zinc-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#18181c] border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="text-[15px] font-extrabold text-white flex items-center gap-2">
              <Zap className="w-4 h-4 text-[#F05A1A]" />
              Lọc ảnh khách chọn — {album.title}
            </div>
            <div className="text-xs text-zinc-400 mt-0.5">
              Đã nạp sẵn <strong className="text-[#F05A1A]">{picks.length} ảnh</strong> khách tích chọn (không cần copy-paste mã)
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="h-8 w-8 rounded-lg bg-[#121215] hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {picks.length === 0 ? (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-sm">
              Khách chưa tích chọn ảnh nào trong album này. Khi khách chọn xong, mở lại bảng này sẽ tự đồng bộ ngay.
            </div>
          ) : (
            <>
              {/* Bước 1: Chọn Nguồn ảnh gốc */}
              <div className="p-3.5 rounded-xl bg-[#16161a] border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-zinc-400">
                    1. Nguồn ảnh gốc
                  </span>
                  <div className="inline-flex items-center rounded-lg bg-[#09090b] p-0.5 border border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => setSourceType('local')}
                      className={`px-2.5 py-1 rounded-md text-[11.5px] font-bold inline-flex items-center gap-1 transition ${
                        sourceType === 'local' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      <HardDrive className="w-3 h-3" /> Ổ cứng / SSD (RAW/JPG)
                    </button>
                    <button
                      type="button"
                      disabled={!hasDriveSource}
                      onClick={() => setSourceType('drive')}
                      className={`px-2.5 py-1 rounded-md text-[11.5px] font-bold inline-flex items-center gap-1 transition disabled:opacity-35 ${
                        sourceType === 'drive' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      <Cloud className="w-3 h-3" /> Google Drive album
                    </button>
                  </div>
                </div>

                {sourceType === 'local' ? (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={localSourceDir}
                      onChange={(e) => setLocalSourceDir(e.target.value)}
                      placeholder="Chọn thư mục chứa ảnh gốc RAW / JPG trên máy..."
                      className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#121215] border border-white/[0.1] text-xs text-white outline-none focus:border-[#F05A1A]"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const dir = await window.frameBackup?.pickDirectory('Chọn thư mục chứa ảnh gốc (RAW / JPG)');
                        if (dir) {
                          setLocalSourceDir(dir);
                          if (!destSsdBaseDir) setDestSsdBaseDir(dir);
                        }
                      }}
                      className="px-3 h-9 rounded-lg bg-[#232329] hover:bg-white/[0.12] border border-white/[0.1] text-zinc-100 inline-flex items-center gap-1 text-xs font-bold shrink-0"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-[#F05A1A]" /> Chọn nguồn
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-zinc-300 font-medium truncate">
                    ☁ <span className="text-zinc-400">{srcDriveEmail} /</span> <strong className="text-white">{album.title}</strong>
                  </div>
                )}
              </div>

              {/* Bước 2: Chọn Đích xuất chi tiết (SSD hoặc Google Drive) */}
              <div className="p-3.5 rounded-xl bg-[#16161a] border border-white/[0.08] space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-zinc-400">
                    2. Nơi xuất kết quả
                  </span>
                  <div className="inline-flex items-center rounded-lg bg-[#09090b] p-0.5 border border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => setDestType('ssd')}
                      className={`px-3 py-1 rounded-md text-[11.5px] font-bold inline-flex items-center gap-1 transition ${
                        destType === 'ssd' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      <HardDrive className="w-3 h-3" /> Xuất về SSD / Máy Mac
                    </button>
                    <button
                      type="button"
                      disabled={signedInAccounts.length === 0}
                      onClick={() => setDestType('drive')}
                      className={`px-3 py-1 rounded-md text-[11.5px] font-bold inline-flex items-center gap-1 transition disabled:opacity-35 ${
                        destType === 'drive' ? 'bg-[#F05A1A] text-white' : 'text-zinc-400 hover:text-white'
                      }`}
                    >
                      <Cloud className="w-3 h-3" /> Xuất lên Google Drive
                    </button>
                  </div>
                </div>

                {destType === 'ssd' ? (
                  <div className="space-y-2.5">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={destSsdBaseDir}
                        onChange={(e) => setDestSsdBaseDir(e.target.value)}
                        placeholder="Chọn thư mục đích trên SSD / Máy Mac..."
                        className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-[#121215] border border-white/[0.1] text-xs text-white outline-none focus:border-[#F05A1A]"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const dir = await window.frameBackup?.pickDirectory('Chọn thư mục đích xuất ảnh khách chọn');
                          if (dir) setDestSsdBaseDir(dir);
                        }}
                        className="px-3 h-9 rounded-lg bg-[#232329] hover:bg-white/[0.12] border border-white/[0.1] text-zinc-100 inline-flex items-center gap-1 text-xs font-bold shrink-0"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-[#F05A1A]" /> Chọn thư mục đích...
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex gap-2 flex-wrap">
                      <select
                        value={destDriveAccountId}
                        onChange={(e) => {
                          setDestDriveAccountId(e.target.value as DriveAccountId);
                          setDestDriveFolderId('');
                          setDestDriveFolderName('');
                        }}
                        className="flex-1 min-w-[200px] h-9 px-3 rounded-lg bg-[#121215] border border-white/[0.1] text-xs font-semibold text-white outline-none"
                      >
                        {signedInAccounts.map((a) => (
                          <option key={a.accountId || 'primary'} value={a.accountId || 'primary'} className="bg-[#121215]">
                            {a.email || a.label || a.accountId}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setDriveBrowserOpen((v) => !v)}
                        className="px-3 h-9 rounded-lg bg-[#232329] hover:bg-white/[0.12] border border-white/[0.1] text-orange-200 inline-flex items-center gap-1.5 text-xs font-bold shrink-0"
                      >
                        <Cloud className="w-3.5 h-3.5 text-[#F05A1A]" />
                        {destDriveFolderName ? `📁 ${destDriveFolderName}` : 'Chọn thư mục Drive đích...'}
                      </button>
                    </div>

                    {driveBrowserOpen && (
                      <div className="h-56 rounded-xl bg-[#09090b] border border-white/[0.1] p-2 flex flex-col">
                        <DriveFolderBrowser
                          accountId={destDriveAccountId}
                          signedIn={signedInAccounts.some((a) => (a.accountId || 'primary') === destDriveAccountId)}
                          pickerId="client-picks-dest"
                          selectedFolderId={destDriveFolderId || null}
                          onSelectFolder={(f) => {
                            setDestDriveFolderId(f.id);
                            setDestDriveFolderName(f.name);
                            setDriveBrowserOpen(false);
                          }}
                          onNotify={onNotify}
                          fullHeight
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-zinc-400 shrink-0">Thư mục con:</label>
                  <input
                    type="text"
                    value={destSubfolder}
                    onChange={(e) => setDestSubfolder(e.target.value)}
                    className="flex-1 min-w-0 h-8 px-3 rounded-lg bg-[#121215] border border-white/[0.1] text-xs font-bold text-white outline-none focus:border-[#F05A1A]"
                    placeholder="KHACH_CHON"
                  />
                </div>
              </div>

              {/* Tuyến Từ → Đến đầy đủ chi tiết (hiển thị trước, trong và sau khi xuất) */}
              <TransferRouteInfo
                route={{
                  fromText: routeFromText,
                  fromLocalPath: sourceType === 'local' && localSourceDir.trim() ? localSourceDir.trim() : undefined,
                  fromDriveLink: sourceType === 'drive' ? srcDriveUrl : undefined,
                  toText: routeToText,
                  toLocalPath: destType === 'ssd' && (resultLocalDir || fullDestSsdPath) ? resultLocalDir || fullDestSsdPath : undefined,
                  toDriveLink: destType === 'drive' ? dstDriveUrl : undefined,
                }}
              />

              {/* Trạng thái đang chạy */}
              {busy && statusLine && (
                <div className="p-3 rounded-xl bg-[#F05A1A]/10 border border-[#F05A1A]/40 text-orange-200 text-xs font-semibold flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[#F05A1A] shrink-0" />
                  <span className="truncate">{statusLine}</span>
                </div>
              )}

              {/* Nút thực thi chính */}
              <button
                type="button"
                disabled={
                  busy ||
                  (sourceType === 'local' && !localSourceDir.trim()) ||
                  (destType === 'ssd' && !destSsdBaseDir.trim()) ||
                  (destType === 'drive' && !destDriveFolderId)
                }
                onClick={() => void handleRunExport()}
                className="w-full py-3 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-orange-950/50 transition"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                {destType === 'ssd'
                  ? `Xuất ${picks.length} ảnh khách chọn về SSD (${cleanSub})`
                  : `Xuất ${picks.length} ảnh khách chọn lên Drive (${cleanSub})`}
              </button>

              {/* Kết quả sau khi xuất */}
              {(resultMsg || resultError) && (
                <div
                  className={`p-3.5 rounded-xl border space-y-2 text-xs ${
                    resultError
                      ? 'bg-red-500/10 border-red-500/35 text-red-100'
                      : 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5 text-sm">
                    {!resultError && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                    <span>{resultError || resultMsg}</span>
                  </div>
                  {resultMissing.length > 0 && (
                    <div className="text-amber-200">
                      Không tìm thấy ({resultMissing.length}):{' '}
                      <span className="font-mono">{resultMissing.slice(0, 8).join(', ')}</span>
                      {resultMissing.length > 8 ? ` ... (+${resultMissing.length - 8})` : ''}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {resultLocalDir && (
                      <button
                        type="button"
                        onClick={() => void window.frameBackup?.openPath(resultLocalDir)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/15 text-orange-200 font-bold"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-[#F05A1A]" /> 📂 Mở Finder
                      </button>
                    )}
                    {resultDriveLink && (
                      <button
                        type="button"
                        onClick={() => void window.frameBackup?.openExternalUrl(resultDriveLink)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F05A1A]/20 hover:bg-[#F05A1A]/35 border border-[#F05A1A]/50 text-orange-100 font-bold"
                      >
                        <ExternalLink className="w-3.5 h-3.5" /> ↗ Mở Drive
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
