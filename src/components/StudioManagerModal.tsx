import {
  Activity,
  Archive,
  Bell,
  Calendar,
  Download,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  formatBytes,
  type CardHealthRecord,
  type DeliveryLogRecord,
  type DriveInfo,
  type OfflineCatalogDrive,
  type OfflineCatalogSearchHit,
  type SmartCleanResult,
  type StudioShowRecord,
} from '../types/framebackup';

interface StudioManagerModalProps {
  open: boolean;
  drives: DriveInfo[];
  defaultDrive1Path: string;
  currentShowName: string;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

type StudioTab = 'shows' | 'cards' | 'catalog' | 'clean' | 'delivery';

export function StudioManagerModal({
  open,
  drives,
  defaultDrive1Path,
  currentShowName,
  onClose,
  onNotify,
}: StudioManagerModalProps) {
  const [tab, setTab] = useState<StudioTab>('shows');
  const [busy, setBusy] = useState(false);

  // Shows
  const [shows, setShows] = useState<StudioShowRecord[]>([]);
  const [newShowName, setNewShowName] = useState('');
  const [newDeadline, setNewDeadline] = useState('');

  // Card Health
  const [cardLogs, setCardLogs] = useState<CardHealthRecord[]>([]);

  // Offline Catalog
  const [catalog, setCatalog] = useState<OfflineCatalogDrive[]>([]);
  const [catQuery, setCatQuery] = useState('');
  const [catHits, setCatHits] = useState<OfflineCatalogSearchHit[]>([]);

  // Smart Clean & Archive
  const [cleanDir, setCleanDir] = useState(defaultDrive1Path);
  const [cleanRes, setCleanRes] = useState<SmartCleanResult | null>(null);
  const [archiveDir, setArchiveDir] = useState('');

  // Delivery Log
  const [monthFilter, setMonthFilter] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [deliveryLogs, setDeliveryLogs] = useState<DeliveryLogRecord[]>([]);

  const reloadAll = async () => {
    const api = window.frameBackup;
    if (!api) return;
    const [s, c, cat, del] = await Promise.all([
      api.listStudioShows?.() ?? Promise.resolve([]),
      api.listCardHealthLogs?.() ?? Promise.resolve([]),
      api.listOfflineCatalog?.() ?? Promise.resolve([]),
      api.listDeliveryLogs?.(monthFilter) ?? Promise.resolve([]),
    ]);
    setShows(s);
    setCardLogs(c);
    setCatalog(cat);
    setDeliveryLogs(del);
    const hits = (await api.searchOfflineCatalog?.(catQuery)) ?? [];
    setCatHits(hits);
  };

  useEffect(() => {
    if (!open) return;
    if (!cleanDir && defaultDrive1Path) setCleanDir(defaultDrive1Path);
    if (!newShowName && currentShowName) setNewShowName(currentShowName);
    void reloadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, monthFilter]);

  useEffect(() => {
    if (!open) return;
    void window.frameBackup?.searchOfflineCatalog?.(catQuery).then((h) => h && setCatHits(h));
  }, [open, catQuery]);

  if (!open) return null;

  const handleAddShow = async () => {
    if (!newShowName.trim() || !window.frameBackup?.upsertStudioShow) return;
    const next = await window.frameBackup.upsertStudioShow({
      name: newShowName.trim(),
      deadlineDate: newDeadline,
      drive1Path: defaultDrive1Path,
      status: { drive1: true, drive2: false, drive: false, culled: false, delivered: false },
    });
    setShows(next);
    setNewShowName('');
    onNotify('✅ Đã thêm Show vào Bảng tiến độ.');
  };

  const toggleShowFlag = async (show: StudioShowRecord, key: keyof StudioShowRecord['status']) => {
    const next = await window.frameBackup?.upsertStudioShow?.({
      id: show.id,
      name: show.name,
      status: { ...show.status, [key]: !show.status[key] },
    });
    if (next) setShows(next);
  };

  const updateShowDeadline = async (show: StudioShowRecord, deadlineDate: string) => {
    const next = await window.frameBackup?.upsertStudioShow?.({
      id: show.id,
      name: show.name,
      deadlineDate,
    });
    if (next) setShows(next);
  };

  const handleCheckDeadlines = async () => {
    const res = await window.frameBackup?.checkStudioDeadlines?.();
    onNotify(
      res && res.notified > 0
        ? `🔔 Đã gửi ${res.notified} tin nhắn nhắc Deadline qua Telegram!`
        : '✅ Không có Show nào sắp đến hạn cần nhắc thêm hôm nay.'
    );
  };

  const handleIndexDrive = async (d: DriveInfo) => {
    setBusy(true);
    try {
      const next = await window.frameBackup?.indexDriveIntoCatalog?.(d.label, d.mountPath);
      if (next) {
        setCatalog(next);
        const hits = (await window.frameBackup?.searchOfflineCatalog?.(catQuery)) ?? [];
        setCatHits(hits);
        onNotify(`💾 Đã lập chỉ mục ổ "${d.label}" vào Sổ tra cứu ngoại tuyến!`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleScanClean = async () => {
    if (!cleanDir) {
      onNotify('Hãy chọn ổ đĩa / thư mục để quét Smart Clean.');
      return;
    }
    setBusy(true);
    try {
      const res = await window.frameBackup?.scanSmartClean?.(cleanDir);
      if (res) {
        setCleanRes(res);
        if (res.ok) {
          onNotify(
            `🧹 Quét xong: ${res.duplicates.length} nhóm file trùng, ${res.backedUpShows.length} Show đã đủ backup (giải phóng ~${formatBytes(res.reclaimableBytes)}).`
          );
        } else {
          onNotify(`⚠️ ${res.error}`);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTrashPaths = async (paths: string[], label: string) => {
    if (!paths.length) return;
    if (!window.confirm(`Chuyển ${paths.length} mục (${label}) vào Thùng rác? (Có thể khôi phục từ Trash nếu cần)`)) return;
    const res = await window.frameBackup?.trashPaths?.(paths);
    if (res?.ok) {
      onNotify(`🗑 Đã đưa ${res.trashed} mục vào Thùng rác an toàn.`);
      await handleScanClean();
    }
  };

  const handleCompressArchive = async () => {
    const target = archiveDir || (await window.frameBackup?.pickDirectory('Chọn thư mục Show cũ để nén lưu trữ (.zip)'));
    if (!target) return;
    setArchiveDir(target);
    setBusy(true);
    try {
      const res = await window.frameBackup?.compressShowArchive?.(target);
      if (res?.ok && res.archivePath) {
        onNotify(`📦 Đã nén kho lưu trữ (${formatBytes(res.archiveBytes || 0)})! Bản gốc vẫn được giữ nguyên an toàn.`);
        void window.frameBackup?.showInFolder(res.archivePath);
      } else {
        onNotify(`❌ Lỗi nén kho: ${res?.error || 'Không rõ'}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    const res = await window.frameBackup?.exportDeliveryCsv?.(monthFilter);
    if (res?.ok && res.filePath) {
      onNotify(`📑 Đã xuất báo cáo CSV (${res.count} dòng): ${res.filePath.split('/').pop()}`);
      void window.frameBackup?.showInFolder(res.filePath);
    }
  };

  return (
    <div className="fixed inset-0 z-[130] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-5xl max-h-[92vh] rounded-2xl bg-[#121215] border border-white/[0.12] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-[#18181c] border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Sparkles className="w-5 h-5 text-[#F05A1A]" />
            <div>
              <div className="text-lg font-extrabold text-white">Quản trị Studio & Kho Lưu trữ Dài hạn</div>
              <div className="text-xs text-zinc-400">
                Tiến độ Show · Nhắc Deadline Telegram · Sức khỏe thẻ nhớ · Sổ ổ cứng ngoại tuyến · Smart Clean · Nhật ký CSV
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-[#121215] hover:bg-white/10 text-zinc-300 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 py-3 bg-[#0e0e11] border-b border-white/[0.08] flex items-center gap-2 flex-wrap">
          {(
            [
              ['shows', 'Tiến độ Show & Deadline', Calendar],
              ['cards', 'Sức khỏe Thẻ nhớ', Activity],
              ['catalog', 'Sổ Ổ ngoại tuyến', Search],
              ['clean', 'Smart Clean & Nén RAW', Archive],
              ['delivery', 'Nhật ký Bàn giao (CSV)', FileSpreadsheet],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition ${
                tab === id
                  ? 'bg-[#F05A1A] border-orange-400 text-white'
                  : 'bg-[#18181c] border-white/[0.08] text-zinc-300 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4 text-xs text-zinc-200">
          {tab === 'shows' && (
            <div className="space-y-4">
              {/* Dung lượng trống các ổ đang cắm */}
              <div className="flex items-center gap-2 flex-wrap">
                {drives.map((d) => (
                  <span
                    key={d.mountPath}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 ${
                      d.freeBytes < 50 * 1024 * 1024 * 1024
                        ? 'bg-red-500/15 border-red-500/40 text-red-200'
                        : 'bg-[#18181c] border-white/[0.08] text-zinc-300'
                    }`}
                  >
                    <HardDrive className="w-3.5 h-3.5 text-orange-400" />
                    {d.label}: <strong>Trống {formatBytes(d.freeBytes)}</strong>
                  </span>
                ))}
                <button
                  type="button"
                  onClick={() => void handleCheckDeadlines()}
                  className="ml-auto px-3 py-1.5 rounded-lg bg-[#18181c] hover:bg-white/10 border border-orange-500/40 text-orange-200 font-bold inline-flex items-center gap-1.5"
                >
                  <Bell className="w-3.5 h-3.5 text-[#F05A1A]" /> Kiểm tra nhắc Deadline Telegram
                </button>
              </div>

              {/* Thêm Show mới */}
              <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-[#18181c] border border-white/[0.08]">
                <input
                  value={newShowName}
                  onChange={(e) => setNewShowName(e.target.value)}
                  placeholder="Tên Show (vd: 20261224 - Đám cưới Minh & Lan)..."
                  className="flex-1 min-w-[200px] bg-[#121215] border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-[#F05A1A]"
                />
                <input
                  type="date"
                  value={newDeadline}
                  onChange={(e) => setNewDeadline(e.target.value)}
                  className="h-9 bg-[#121215] border border-white/10 rounded-lg px-2.5 text-zinc-200 outline-none"
                  title="Ngày Deadline trả bài"
                />
                <button
                  type="button"
                  onClick={() => void handleAddShow()}
                  className="h-9 px-4 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white font-bold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Thêm Show
                </button>
              </div>

              {/* Bảng Show */}
              <div className="space-y-2.5">
                {shows.length === 0 ? (
                  <div className="p-8 text-center text-zinc-500 rounded-xl border border-white/[0.06]">
                    Chưa có Show nào. Show sẽ tự động ghi vào đây mỗi khi bạn chép thẻ / upload Drive hoặc thêm thủ công ở trên.
                  </div>
                ) : (
                  shows.map((s) => (
                    <div key={s.id} className="p-4 rounded-xl bg-[#18181c] border border-white/[0.08] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-extrabold text-sm text-white flex items-center gap-2">
                          <span>{s.name}</span>
                          {s.totalBytes > 0 && <span className="text-xs font-normal text-zinc-400">({formatBytes(s.totalBytes)})</span>}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-zinc-400">Deadline:</span>
                          <input
                            type="date"
                            value={s.deadlineDate || ''}
                            onChange={(e) => void updateShowDeadline(s, e.target.value)}
                            className="bg-[#121215] border border-white/10 rounded-lg px-2 py-1 text-xs text-orange-300 font-semibold outline-none"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              const next = await window.frameBackup?.deleteStudioShow?.(s.id);
                              if (next) setShows(next);
                            }}
                            className="p-1.5 rounded-lg hover:bg-red-500/20 text-zinc-500 hover:text-red-300"
                            title="Xóa khỏi bảng theo dõi"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* 5 đèn trạng thái */}
                      <div className="flex items-center gap-2 flex-wrap">
                        {(
                          [
                            ['drive1', 'Ổ 1'],
                            ['drive2', 'Ổ 2'],
                            ['drive', 'Google Drive'],
                            ['culled', 'Lọc ảnh'],
                            ['delivered', 'Đã trả khách'],
                          ] as [keyof StudioShowRecord['status'], string][]
                        ).map(([k, lbl]) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => void toggleShowFlag(s, k)}
                            className={`px-3 py-1 rounded-full text-xs font-bold border transition ${
                              s.status[k]
                                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                : 'bg-[#121215] border-white/10 text-zinc-500 hover:text-zinc-200'
                            }`}
                          >
                            {s.status[k] ? '● ' : '○ '}
                            {lbl}
                          </button>
                        ))}
                      </div>

                      {/* Tổng kết thẻ theo từng máy (#24) */}
                      {s.cameras && s.cameras.length > 0 && (
                        <div className="pt-1.5 border-t border-white/[0.06] flex flex-wrap gap-2">
                          {s.cameras.map((cam) => (
                            <span
                              key={cam.camName}
                              className="px-2.5 py-1 rounded-lg bg-[#121215] border border-white/[0.06] text-[11px] text-zinc-300"
                            >
                              🎥 <strong className="text-orange-300">{cam.camName}</strong>: {cam.files} file · {formatBytes(cam.bytes)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'cards' && (
            <div className="space-y-3">
              <div className="text-zinc-400">
                Tự động ghi lại tốc độ đọc thực tế (MB/s) và lỗi file mỗi lần chép thẻ. Tự cảnh báo khi thẻ rớt tốc độ &lt; 50% bình thường hoặc có file 0-byte.
              </div>
              {cardLogs.length === 0 ? (
                <div className="p-8 text-center text-zinc-500 rounded-xl border border-white/[0.06]">
                  Chưa có lịch sử chép thẻ nào.
                </div>
              ) : (
                <div className="rounded-xl border border-white/[0.08] overflow-hidden divide-y divide-white/[0.06]">
                  {cardLogs.map((c) => (
                    <div key={c.id} className="px-4 py-3 bg-[#18181c] flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-white text-sm">
                          💳 {c.cardLabel} <span className="text-xs font-normal text-zinc-400">· {c.showName}</span>
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          {new Date(c.recordedAt).toLocaleString('vi-VN')} · {c.totalFiles} file · {formatBytes(c.totalBytes)}
                        </div>
                        {c.warning && <div className="text-xs text-red-300 font-bold mt-1">⚠️ {c.warning}</div>}
                      </div>
                      <div className="text-right">
                        <div className={`text-base font-extrabold font-mono ${c.warning ? 'text-red-400' : 'text-emerald-400'}`}>
                          {c.avgSpeedMBs.toFixed(1)} MB/s
                        </div>
                        <div className="text-[11px] text-zinc-500">{c.corruptFiles > 0 ? `${c.corruptFiles} file lỗi` : 'Khỏe mạnh'}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'catalog' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex-1 min-w-[240px] flex items-center gap-2 bg-[#18181c] border border-white/10 rounded-xl px-3 py-2">
                  <Search className="w-4 h-4 text-orange-400 shrink-0" />
                  <input
                    value={catQuery}
                    onChange={(e) => setCatQuery(e.target.value)}
                    placeholder="Gõ tên Show hoặc tên khách (tìm ngay cả khi CHƯA CẮM ổ cứng)..."
                    className="w-full bg-transparent text-sm text-white outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-zinc-400 font-semibold">Lập chỉ mục ổ đang cắm:</span>
                {drives.map((d) => (
                  <button
                    key={d.mountPath}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleIndexDrive(d)}
                    className="px-3 py-1.5 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-200 font-semibold inline-flex items-center gap-1.5"
                  >
                    {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <HardDrive className="w-3.5 h-3.5 text-orange-400" />}
                    Lưu ổ {d.label}
                  </button>
                ))}
              </div>

              <div className="text-[11px] text-zinc-400">
                Đã lưu danh mục của <strong>{catalog.length}</strong> ổ cứng · Tìm thấy <strong>{catHits.length}</strong> Show khớp:
              </div>

              <div className="rounded-xl border border-white/[0.08] overflow-hidden divide-y divide-white/[0.06] max-h-80 overflow-y-auto">
                {catHits.map((h, i) => (
                  <div key={`${h.driveLabel}-${h.showName}-${i}`} className="px-4 py-2.5 bg-[#18181c] flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-white text-sm">{h.showName}</div>
                      <div className="text-[11px] text-zinc-400">
                        {h.totalFiles} file · {formatBytes(h.totalBytes)}
                        {h.driveAccount ? ` · Drive: ${h.driveAccount}` : ''}
                      </div>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-orange-500/15 border border-orange-500/35 text-orange-200 font-bold text-xs">
                      💾 {h.driveLabel}
                    </span>
                  </div>
                ))}
                {catHits.length === 0 && (
                  <div className="p-6 text-center text-zinc-500">Không có kết quả. Bấm &ldquo;Lưu ổ ...&rdquo; phía trên để lưu danh mục ổ cứng vào sổ ngoại tuyến.</div>
                )}
              </div>
            </div>
          )}

          {tab === 'clean' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-[#18181c] border border-white/[0.08] space-y-3">
                <div className="font-bold text-white text-sm">🧹 Smart Clean — Quét file trùng XXHash64 & Show đã đủ backup</div>
                <div className="flex items-center gap-2">
                  <input
                    value={cleanDir}
                    onChange={(e) => setCleanDir(e.target.value)}
                    placeholder="Chọn ổ đĩa / thư mục cần quét..."
                    className="flex-1 bg-[#121215] border border-white/10 rounded-lg px-3 py-2 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const p = await window.frameBackup?.pickDirectory('Chọn ổ / thư mục cần quét Smart Clean');
                      if (p) setCleanDir(p);
                    }}
                    className="h-9 px-3 rounded-lg bg-[#121215] hover:bg-white/10 border border-white/10 text-zinc-200 font-semibold inline-flex items-center gap-1"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-orange-400" /> Chọn
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleScanClean()}
                    className="h-9 px-4 rounded-lg bg-[#F05A1A] hover:bg-orange-500 text-white font-bold inline-flex items-center gap-1.5"
                  >
                    {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Quét ngay
                  </button>
                </div>

                {cleanRes?.ok && (
                  <div className="space-y-3 pt-2">
                    <div className="text-orange-300 font-bold">
                      Có thể giải phóng tổng cộng: {formatBytes(cleanRes.reclaimableBytes)}
                    </div>
                    {cleanRes.duplicates.length > 0 && (
                      <div className="p-3 rounded-lg bg-[#121215] border border-white/[0.06] space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-white">File trùng khớp 100% ({cleanRes.duplicates.length} nhóm)</span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleTrashPaths(
                                cleanRes.duplicates.flatMap((d) => d.extraPaths),
                                'file trùng lặp'
                              )
                            }
                            className="px-3 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/35 border border-red-500/40 text-red-200 font-bold"
                          >
                            🗑 Xóa bản thừa vào Thùng rác
                          </button>
                        </div>
                        {cleanRes.duplicates.slice(0, 12).map((d) => (
                          <div key={d.keepPath} className="text-[11px] text-zinc-400 truncate">
                            Giữ: {d.keepPath.split('/').pop()} · Thừa {d.extraPaths.length} bản ({formatBytes(d.sizeBytes)})
                          </div>
                        ))}
                      </div>
                    )}

                    {cleanRes.backedUpShows.length > 0 && (
                      <div className="p-3 rounded-lg bg-[#121215] border border-white/[0.06] space-y-2">
                        <div className="font-bold text-emerald-300">Show cũ đã đủ backup (Ổ 2 + Google Drive)</div>
                        {cleanRes.backedUpShows.map((sh) => (
                          <div key={sh.path} className="flex items-center justify-between gap-2 text-xs">
                            <span>
                              📁 <strong>{sh.name}</strong> ({formatBytes(sh.sizeBytes)})
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleTrashPaths([sh.path], `Show ${sh.name}`)}
                              className="px-2.5 py-1 rounded bg-red-500/15 hover:bg-red-500/30 border border-red-500/35 text-red-200 font-semibold"
                            >
                              🗑 Đưa vào Thùng rác
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Archive Compress (#42) */}
              <div className="p-4 rounded-xl bg-[#18181c] border border-white/[0.08] space-y-2.5">
                <div className="font-bold text-white text-sm">📦 Nén kho RAW cũ lưu trữ dài hạn (Archive Compress)</div>
                <p className="text-zinc-400">
                  Nén gọn thư mục Show cũ đã bàn giao thành file <code>_ARCHIVE.zip</code>. Bản gốc luôn được giữ nguyên an toàn để bạn tự kiểm tra trước khi xóa.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCompressArchive()}
                  className="px-4 py-2 rounded-xl bg-[#F05A1A] hover:bg-orange-500 disabled:opacity-40 text-white font-bold inline-flex items-center gap-2"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
                  Chọn thư mục Show cũ & Nén lưu trữ (.zip)
                </button>
              </div>
            </div>
          )}

          {tab === 'delivery' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-zinc-400 font-semibold">Lọc tháng:</span>
                  <input
                    type="month"
                    value={monthFilter}
                    onChange={(e) => setMonthFilter(e.target.value)}
                    className="bg-[#18181c] border border-white/10 rounded-lg px-2.5 py-1.5 text-white outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setMonthFilter('')}
                    className="px-2.5 py-1.5 rounded-lg bg-[#18181c] hover:bg-white/10 border border-white/10 text-zinc-300"
                  >
                    Tất cả
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void handleExportCsv()}
                  className="px-4 py-2 rounded-xl bg-[#F05A1A] hover:bg-orange-500 text-white font-bold inline-flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" /> Xuất báo cáo CSV ({deliveryLogs.length})
                </button>
              </div>

              <div className="rounded-xl border border-white/[0.08] overflow-hidden divide-y divide-white/[0.06] max-h-96 overflow-y-auto">
                {deliveryLogs.map((d) => (
                  <div key={d.id} className="px-4 py-2.5 bg-[#18181c] flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-white text-sm truncate">
                        {d.dateStr} · {d.showName}
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate">
                        {formatBytes(d.totalBytes)}
                        {d.driveAccount ? ` · ${d.driveAccount}` : ''}
                        {d.note ? ` · ${d.note}` : ''}
                      </div>
                    </div>
                    {d.driveLink && (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(d.driveLink);
                          onNotify('📋 Đã copy link Drive!');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-[#121215] hover:bg-white/10 border border-white/10 text-orange-300 font-semibold shrink-0"
                      >
                        Copy Link
                      </button>
                    )}
                  </div>
                ))}
                {deliveryLogs.length === 0 && (
                  <div className="p-8 text-center text-zinc-500">Chưa có bản ghi bàn giao nào trong tháng này.</div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
