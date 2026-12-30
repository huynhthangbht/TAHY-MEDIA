import { app, ipcMain, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { RAW_EXT_SET } from '../shared/mediaExtensions';
import { listDirectoryEntries, listSystemDrives, scanFilesRecursive, VIEW_SCAN_OPTIONS } from '../services/diskService';
import { deletePartFiles } from '../services/copyVerifyService';
import { safeEjectDrive } from '../services/ejectService';
import { startDriveWatcher } from '../services/driveWatcher';
import { getMediaThumbnail, initMediaInfo, probeMediaInfo } from '../services/mediaInfoService';
import { cancelShotDates, createFolder, getPathProperties, readShotDates, renamePath } from '../services/fileOpsService';
import { IPC, IPC_EVENTS } from '../shared/ipcChannels';
import type { MediaThumbRequest, ShotDateRequestItem, SpecialFolder } from '../shared/types';
import type { IpcContext } from './context';

export function registerDiskIpc(ctx: IpcContext) {
  ipcMain.handle(IPC.disk.listDrives, async () => listSystemDrives());
  // v1.4 kiểu xem: thông tin clip, hình thu nhỏ, dải hình tua nhanh
  initMediaInfo(app.getPath('userData'));
  ipcMain.handle(IPC.mediaView.probe, async (_e, paths: string[]) => probeMediaInfo(Array.isArray(paths) ? paths.map(String) : []));
  ipcMain.handle(IPC.mediaView.thumbnail, async (_e, req: MediaThumbRequest) => getMediaThumbnail({ path: String(req?.path ?? '') }));
  // Cắm / rút thẻ, ổ cứng => báo giao diện danh sách ổ mới
  startDriveWatcher((drives) => ctx.send(IPC_EVENTS.drivesChanged, drives));
  ipcMain.handle(IPC.disk.listDirectory, async (_event, dirPath: string) => listDirectoryEntries(dirPath, true));
  ipcMain.handle(IPC.disk.scanRecursive, async (_event, dirPath: string) => scanFilesRecursive(dirPath, true, VIEW_SCAN_OPTIONS));
  // Quét nhanh (hiện danh sách ngay), ngày chụp đọc ngầm sau
  ipcMain.handle(IPC.disk.scanRecursiveQuick, async (_event, dirPath: string) => scanFilesRecursive(dirPath, 'cached', VIEW_SCAN_OPTIONS));
  ipcMain.handle(IPC.disk.readShotDates, async (_event, key: string, items: ShotDateRequestItem[]) => {
    if (typeof key !== 'string' || !Array.isArray(items)) return;
    await readShotDates(key, items, (ev) => ctx.send(IPC_EVENTS.shotDates, ev));
  });
  ipcMain.handle(IPC.disk.cancelShotDates, (_event, key: string) => cancelShotDates(String(key)));
  ipcMain.handle(IPC.disk.createFolder, async (_event, parentDir: string, name: string) => createFolder(parentDir, name));
  ipcMain.handle(IPC.disk.rename, async (_event, fullPath: string, name: string) => renamePath(fullPath, name));
  ipcMain.handle(IPC.disk.trashPaths, async (_event, rawPaths: string[]) => {
    const list = Array.isArray(rawPaths) ? rawPaths.filter((p): p is string => typeof p === 'string' && p.length > 0) : [];
    if (list.length === 0) return { ok: true, trashed: 0, trashedXmp: 0 };
    // v2.5.23: Bảo vệ tuyệt đối thẻ nhớ nguồn SD/CFexpress — cấm xóa file trên thẻ nhớ
    const allDrives = await listSystemDrives().catch(() => []);
    const removableRoots = allDrives
      .filter((d) => d.isRemovable && d.mountPath && d.mountPath !== '/')
      .map((d) => d.mountPath.replace(/\/+$/, ''));
    const isProtectedCardPath = async (target: string): Promise<boolean> => {
      const norm = target.replace(/\/+$/, '');
      for (const root of removableRoots) {
        if (norm === root || norm.startsWith(`${root}/`)) return true;
      }
      const m = norm.match(/^(\/Volumes\/[^/]+)/);
      if (m) {
        const volRoot = m[1];
        for (const marker of ['DCIM', 'PRIVATE/M4ROOT', 'AVCHD', 'XDROOT']) {
          try {
            await fs.access(path.join(volRoot, marker));
            return true;
          } catch {
            // not a camera card marker
          }
        }
      }
      return false;
    };
    let trashed = 0;
    let trashedXmp = 0;
    const errors: string[] = [];
    const seen = new Set<string>();
    for (const p of list) {
      const key = p.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (await isProtectedCardPath(p)) {
        errors.push(`${path.basename(p)}: An toàn — không cho phép xóa file trên thẻ nhớ nguồn.`);
        continue;
      }
      try {
        await shell.trashItem(p);
        trashed += 1;
        // Nếu xóa ảnh RAW có sidecar .xmp cùng tên gốc -> đưa luôn .xmp vào Thùng rác
        const ext = path.extname(p).toLowerCase();
        if (RAW_EXT_SET.has(ext)) {
          const stem = p.slice(0, p.length - ext.length);
          for (const xmpExt of ['.xmp', '.XMP']) {
            const xmpPath = `${stem}${xmpExt}`;
            const xmpKey = xmpPath.toLowerCase();
            if (seen.has(xmpKey)) continue;
            try {
              await fs.access(xmpPath);
              await shell.trashItem(xmpPath);
              seen.add(xmpKey);
              trashedXmp += 1;
              break;
            } catch {
              // không có sidecar .xmp
            }
          }
        }
      } catch (err) {
        errors.push(`${path.basename(p)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return {
      ok: errors.length === 0,
      trashed,
      trashedXmp,
      error: errors.length > 0 ? errors.slice(0, 3).join('; ') : undefined,
    };
  });
  ipcMain.handle(IPC.disk.properties, async (_event, fullPath: string) => getPathProperties(fullPath));
  ipcMain.handle(IPC.disk.specialFolders, async (): Promise<SpecialFolder[]> => {
    const list: Array<[SpecialFolder['id'], string, Parameters<typeof app.getPath>[0]]> = [
      ['desktop', 'Desktop', 'desktop'],
      ['documents', 'Tài liệu', 'documents'],
      ['downloads', 'Tải về', 'downloads'],
      ['pictures', 'Ảnh', 'pictures'],
      ['videos', 'Video', 'videos'],
    ];
    const out: SpecialFolder[] = [];
    for (const [id, label, key] of list) {
      try {
        out.push({ id, label, path: app.getPath(key) });
      } catch {
        // thư mục không có trên máy này
      }
    }
    return out;
  });
  ipcMain.handle(IPC.disk.ensureDir, async (_event, dirPath: string) => {
    await fs.mkdir(dirPath, { recursive: true });
    return dirPath;
  });
  ipcMain.handle(IPC.disk.deletePartFiles, async (_event, paths: string[]) =>
    deletePartFiles(Array.isArray(paths) ? paths.filter((p) => typeof p === 'string') : [])
  );
  ipcMain.handle(IPC.disk.safeEject, async (_event, mountPath: string) => safeEjectDrive(mountPath));
}
