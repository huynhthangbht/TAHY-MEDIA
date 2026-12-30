import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { path7za as path7zaRaw } from '7zip-bin';
import { dialog } from 'electron';
import { resolveUnpackedBinary } from '../lib/binaries';
import { errorMessage } from '../lib/errors';
import { hashFileXx64 } from '../lib/hash';
import { formatBytes } from '../shared';
import type {
  CardHealthRecord,
  DeliveryLogRecord,
  OfflineCatalogDrive,
  OfflineCatalogSearchHit,
  SmartCleanResult,
  StudioShowRecord,
} from '../shared/types';
import { sendTelegramMessage } from './telegramService';

const execFileAsync = promisify(execFile);
const path7za = resolveUnpackedBinary(path7zaRaw);

let dataDir = '';
let deadlineTimer: NodeJS.Timeout | null = null;

function fileOf(name: string): string {
  return path.join(dataDir, name);
}

function readJsonSafe<T>(name: string, fallback: T): T {
  if (!dataDir) return fallback;
  try {
    const p = fileOf(name);
    if (!fs.existsSync(p)) return fallback;
    return JSON.parse(fs.readFileSync(p, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonSafe(name: string, data: unknown): Promise<void> {
  if (!dataDir) return;
  try {
    await fsp.mkdir(dataDir, { recursive: true });
    await fsp.writeFile(fileOf(name), JSON.stringify(data, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

export function initStudioManager(userDataDir: string) {
  dataDir = userDataDir;
  // Kiểm tra Deadline nhắc Telegram mỗi 30 phút và sau khi mở app 15 giây
  if (deadlineTimer) clearInterval(deadlineTimer);
  setTimeout(() => void checkDeadlinesAndNotifyTelegram(), 15_000);
  deadlineTimer = setInterval(() => void checkDeadlinesAndNotifyTelegram(), 30 * 60_000);
}

export function stopStudioManager() {
  if (deadlineTimer) {
    clearInterval(deadlineTimer);
    deadlineTimer = null;
  }
}

// ---------------------------------------------------------------------------
// 1. Show Status (#5, #16) & Deadline Reminder Telegram (#22)
// ---------------------------------------------------------------------------

export function listStudioShows(): StudioShowRecord[] {
  return readJsonSafe<StudioShowRecord[]>('studio-shows.json', []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function upsertStudioShow(input: Partial<StudioShowRecord> & { name: string }): Promise<StudioShowRecord[]> {
  const list = listStudioShows();
  const cleanName = input.name.trim();
  if (!cleanName) return list;
  const now = Date.now();
  const existingIdx = list.findIndex((s) =>
    input.id ? s.id === input.id : s.name.toLowerCase() === cleanName.toLowerCase()
  );

  if (existingIdx >= 0) {
    const cur = list[existingIdx];
    const mergedCameras = [...(cur.cameras || [])];
    if (input.cameras?.length) {
      for (const cam of input.cameras) {
        const ci = mergedCameras.findIndex((x) => x.camName.toLowerCase() === cam.camName.toLowerCase());
        if (ci >= 0) mergedCameras[ci] = cam;
        else mergedCameras.push(cam);
      }
    }
    list[existingIdx] = {
      ...cur,
      ...input,
      name: cleanName,
      status: {
        ...cur.status,
        ...(input.status || {}),
      },
      cameras: mergedCameras,
      updatedAt: now,
    };
  } else {
    list.unshift({
      id: `show-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      monthYm: input.monthYm || new Date().toISOString().slice(0, 7),
      drive1Path: input.drive1Path || '',
      drive2Path: input.drive2Path || '',
      driveLink: input.driveLink || '',
      driveAccount: input.driveAccount || '',
      deadlineDate: input.deadlineDate || '',
      totalBytes: input.totalBytes || 0,
      status: {
        drive1: Boolean(input.status?.drive1),
        drive2: Boolean(input.status?.drive2),
        drive: Boolean(input.status?.drive),
        culled: Boolean(input.status?.culled),
        delivered: Boolean(input.status?.delivered),
      },
      cameras: input.cameras || [],
      updatedAt: now,
    });
  }

  await writeJsonSafe('studio-shows.json', list.slice(0, 300));
  return listStudioShows();
}

export async function deleteStudioShow(id: string): Promise<StudioShowRecord[]> {
  const list = listStudioShows().filter((s) => s.id !== id);
  await writeJsonSafe('studio-shows.json', list);
  return list;
}

export async function checkDeadlinesAndNotifyTelegram(): Promise<{ notified: number }> {
  const list = listStudioShows();
  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const tomorrowStr = tomorrow.toISOString().slice(0, 10);

  let notified = 0;
  let dirty = false;
  for (const show of list) {
    if (!show.deadlineDate || show.status.delivered) continue;
    if (show.lastReminderDate === todayStr) continue;
    const isToday = show.deadlineDate === todayStr;
    const isTomorrow = show.deadlineDate === tomorrowStr;
    if (!isToday && !isTomorrow) continue;

    const missing: string[] = [];
    if (!show.status.drive1) missing.push('Ổ 1');
    if (!show.status.drive2) missing.push('Ổ 2');
    if (!show.status.drive) missing.push('Drive');
    if (!show.status.culled) missing.push('Lọc ảnh');
    missing.push('Trả khách');

    const tag = isToday ? '🔴 HÔM NAY LÀ DEADLINE' : '🟡 NGÀY MAI LÀ DEADLINE';
    const res = await sendTelegramMessage(
      `${tag} — TAHY MEDIA\n• Show: ${show.name}\n• Hạn giao: ${show.deadlineDate}\n• Khâu còn thiếu: ${missing.join(', ')}`
    );
    if (res.ok) {
      show.lastReminderDate = todayStr;
      dirty = true;
      notified++;
    }
  }
  if (dirty) await writeJsonSafe('studio-shows.json', list);
  return { notified };
}

// ---------------------------------------------------------------------------
// 2. Card Health Log (#34)
// ---------------------------------------------------------------------------

export function listCardHealthLogs(): CardHealthRecord[] {
  return readJsonSafe<CardHealthRecord[]>('card-health-log.json', []).sort((a, b) => b.recordedAt - a.recordedAt);
}

export async function recordCardHealth(entry: Omit<CardHealthRecord, 'id' | 'recordedAt' | 'warning'>): Promise<CardHealthRecord> {
  const list = listCardHealthLogs();
  const sameCard = list.filter((x) => x.cardLabel.toLowerCase() === entry.cardLabel.toLowerCase() && x.avgSpeedMBs > 0);
  const histAvg = sameCard.length
    ? sameCard.reduce((s, x) => s + x.avgSpeedMBs, 0) / sameCard.length
    : 0;

  let warning: string | undefined;
  if (entry.corruptFiles > 0) {
    warning = `Phát hiện ${entry.corruptFiles} file lỗi / 0-byte trên thẻ!`;
  } else if (histAvg >= 30 && entry.avgSpeedMBs > 0 && entry.avgSpeedMBs < histAvg * 0.5) {
    warning = `Tốc độ đọc rớt bất thường (${entry.avgSpeedMBs.toFixed(1)} MB/s so với TB ${histAvg.toFixed(1)} MB/s)`;
  }

  const record: CardHealthRecord = {
    ...entry,
    id: `card-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    recordedAt: Date.now(),
    warning,
  };
  list.unshift(record);
  await writeJsonSafe('card-health-log.json', list.slice(0, 200));
  return record;
}

// ---------------------------------------------------------------------------
// 3. Offline Catalog (#25)
// ---------------------------------------------------------------------------

export function listOfflineCatalog(): OfflineCatalogDrive[] {
  return readJsonSafe<OfflineCatalogDrive[]>('offline-catalog.json', []).sort((a, b) => b.indexedAt - a.indexedAt);
}

async function quickDirStats(dirPath: string): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  const walk = async (dir: string, depth: number) => {
    if (depth > 3 || files > 5000) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(full, depth + 1);
      } else if (ent.isFile()) {
        const st = await fsp.stat(full).catch(() => null);
        if (st) {
          files++;
          bytes += st.size;
        }
      }
    }
  };
  await walk(dirPath, 0);
  return { files, bytes };
}

export async function indexDriveIntoCatalog(driveLabel: string, rootDir: string): Promise<OfflineCatalogDrive[]> {
  const catalog = listOfflineCatalog();
  if (!rootDir || !fs.existsSync(rootDir)) return catalog;

  const knownShows = listStudioShows();
  const entries = await fsp.readdir(rootDir, { withFileTypes: true }).catch(() => []);
  const shows: OfflineCatalogDrive['shows'] = [];

  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.') || ent.name === '$RECYCLE.BIN' || ent.name === 'System Volume Information') {
      continue;
    }
    const showPath = path.join(rootDir, ent.name);
    const st = await quickDirStats(showPath);
    const matched = knownShows.find((s) => s.name.toLowerCase() === ent.name.toLowerCase());
    shows.push({
      name: ent.name,
      path: showPath,
      totalFiles: st.files,
      totalBytes: st.bytes,
      driveLink: matched?.driveLink || '',
      driveAccount: matched?.driveAccount || '',
    });
  }

  const label = driveLabel.trim() || path.basename(rootDir) || 'Ổ cứng rời';
  const idx = catalog.findIndex((d) => d.driveLabel.toLowerCase() === label.toLowerCase());
  const entry: OfflineCatalogDrive = {
    driveLabel: label,
    rootPath: rootDir,
    indexedAt: Date.now(),
    shows,
  };
  if (idx >= 0) catalog[idx] = entry;
  else catalog.unshift(entry);

  await writeJsonSafe('offline-catalog.json', catalog.slice(0, 60));
  return listOfflineCatalog();
}

export function searchOfflineCatalog(query: string): OfflineCatalogSearchHit[] {
  const q = query.trim().toLowerCase();
  const catalog = listOfflineCatalog();
  const hits: OfflineCatalogSearchHit[] = [];
  for (const drv of catalog) {
    for (const sh of drv.shows) {
      if (!q || sh.name.toLowerCase().includes(q) || drv.driveLabel.toLowerCase().includes(q)) {
        hits.push({
          driveLabel: drv.driveLabel,
          showName: sh.name,
          showPath: sh.path,
          totalFiles: sh.totalFiles,
          totalBytes: sh.totalBytes,
          driveLink: sh.driveLink,
          driveAccount: sh.driveAccount,
          indexedAt: drv.indexedAt,
        });
      }
    }
  }
  return hits.slice(0, 100);
}

// ---------------------------------------------------------------------------
// 4. Smart Clean (#26) & Archive Compress (#42)
// ---------------------------------------------------------------------------

export async function scanSmartClean(rootDir: string): Promise<SmartCleanResult> {
  if (!rootDir || !fs.existsSync(rootDir)) {
    return { ok: false, duplicates: [], backedUpShows: [], reclaimableBytes: 0, error: 'Thư mục không tồn tại.' };
  }

  // (a) Quét file trùng lặp tuyệt đối theo kích thước + XXHash64 (bỏ qua file < 1MB cho nhanh)
  const bySize = new Map<number, string[]>();
  const walk = async (dir: string, depth: number) => {
    if (depth > 4) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(full, depth + 1);
      } else if (ent.isFile()) {
        const st = await fsp.stat(full).catch(() => null);
        if (st && st.size >= 1024 * 1024) {
          const arr = bySize.get(st.size) || [];
          arr.push(full);
          bySize.set(st.size, arr);
        }
      }
    }
  };
  await walk(rootDir, 0);

  const duplicates: SmartCleanResult['duplicates'] = [];
  let reclaimableBytes = 0;

  const ac = new AbortController();
  for (const [sizeBytes, paths] of bySize.entries()) {
    if (paths.length < 2) continue;
    const byHash = new Map<string, string[]>();
    for (const fp of paths) {
      try {
        const h = await hashFileXx64(fp, ac.signal);
        const arr = byHash.get(h) || [];
        arr.push(fp);
        byHash.set(h, arr);
      } catch {
        // skip unreadable
      }
    }
    for (const [, samePaths] of byHash.entries()) {
      if (samePaths.length < 2) continue;
      const [keepPath, ...extraPaths] = samePaths;
      duplicates.push({ keepPath, extraPaths, sizeBytes });
      reclaimableBytes += sizeBytes * extraPaths.length;
    }
  }

  // (b) Show cũ trong rootDir đã đủ backup trên Ổ 2 + Google Drive
  const knownShows = listStudioShows();
  const topEntries = await fsp.readdir(rootDir, { withFileTypes: true }).catch(() => []);
  const backedUpShows: SmartCleanResult['backedUpShows'] = [];
  for (const ent of topEntries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const match = knownShows.find(
      (s) => s.name.toLowerCase() === ent.name.toLowerCase() && s.status.drive2 && s.status.drive
    );
    if (match) {
      const full = path.join(rootDir, ent.name);
      const st = await quickDirStats(full);
      backedUpShows.push({ name: ent.name, path: full, sizeBytes: st.bytes, driveLink: match.driveLink });
      reclaimableBytes += st.bytes;
    }
  }

  return { ok: true, duplicates, backedUpShows, reclaimableBytes };
}

export async function compressShowArchive(
  sourceDir: string,
  outputDir?: string
): Promise<{ ok: boolean; archivePath?: string; archiveBytes?: number; error?: string }> {
  if (!sourceDir || !fs.existsSync(sourceDir)) {
    return { ok: false, error: 'Thư mục Show không tồn tại.' };
  }
  if (!path7za) {
    return { ok: false, error: 'Không tìm thấy công cụ nén 7za.' };
  }
  const parent = outputDir && fs.existsSync(outputDir) ? outputDir : path.dirname(sourceDir);
  const name = path.basename(sourceDir);
  const archivePath = path.join(parent, `${name}_ARCHIVE.zip`);

  try {
    await execFileAsync(path7za, ['a', '-tzip', '-mx=5', '-y', archivePath, sourceDir], {
      windowsHide: true,
      timeout: 30 * 60_000,
    });
    const st = await fsp.stat(archivePath);
    return { ok: true, archivePath, archiveBytes: st.size };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

// ---------------------------------------------------------------------------
// 5. Delivery Log (#49) + Export CSV
// ---------------------------------------------------------------------------

export function listDeliveryLogs(monthYm?: string): DeliveryLogRecord[] {
  const all = readJsonSafe<DeliveryLogRecord[]>('delivery-log.json', []).sort((a, b) => b.timestamp - a.timestamp);
  if (!monthYm) return all;
  return all.filter((x) => x.dateStr.startsWith(monthYm));
}

export async function addDeliveryLog(entry: Omit<DeliveryLogRecord, 'id' | 'timestamp' | 'dateStr'>): Promise<DeliveryLogRecord> {
  const all = listDeliveryLogs();
  const now = Date.now();
  const rec: DeliveryLogRecord = {
    ...entry,
    id: `del-${now}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: now,
    dateStr: new Date(now).toISOString().slice(0, 10),
  };
  all.unshift(rec);
  await writeJsonSafe('delivery-log.json', all.slice(0, 1000));
  return rec;
}

export async function exportDeliveryCsv(monthYm?: string): Promise<{ ok: boolean; filePath?: string; count: number; error?: string }> {
  const rows = listDeliveryLogs(monthYm);
  const defaultName = `TAHY_MEDIA_BanGiao_${monthYm || 'TatCa'}.csv`;
  const save = await dialog.showSaveDialog({
    title: 'Xuất Sổ nhật ký bàn giao (CSV)',
    defaultPath: defaultName,
    filters: [{ name: 'CSV Spreadsheet', extensions: ['csv'] }],
  });
  if (save.canceled || !save.filePath) {
    return { ok: false, count: 0 };
  }
  const esc = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
  const header = ['Ngày', 'Tên Show', 'Dung lượng', 'Tài khoản Drive', 'Link đã giao', 'Ghi chú'];
  const lines = [
    header.map(esc).join(','),
    ...rows.map((r) =>
      [r.dateStr, r.showName, formatBytes(r.totalBytes), r.driveAccount, r.driveLink, r.note || ''].map(esc).join(',')
    ),
  ];
  // UTF-8 BOM để Excel mở tiếng Việt chuẩn 100%
  await fsp.writeFile(save.filePath, '\uFEFF' + lines.join('\r\n'), 'utf8');
  return { ok: true, filePath: save.filePath, count: rows.length };
}
