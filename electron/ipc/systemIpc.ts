import { app, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executePowerAction } from '../services/powerService';
import { IPC } from '../shared/ipcChannels';
import type { PowerActionType, SystemInfo } from '../shared/types';
import type { IpcContext } from './context';
import { isPreventSleepActive, releasePreventSleep, setPreventSleep } from './powerSave';

export function registerSystemIpc(ctx: IpcContext) {
  ipcMain.handle(IPC.system.getInfo, (): SystemInfo => ({
    platform: process.platform,
    arch: process.arch,
    hostname: os.hostname(),
    preventSleepActive: isPreventSleepActive(),
    appVersion: app.getVersion(),
  }));

  ipcMain.handle(IPC.system.setPreventSleep, (_event, enabled: boolean) => setPreventSleep(enabled));

  ipcMain.handle(IPC.dialog.pickDirectory, async (_event, title?: string) => {
    const win = ctx.getWindow();
    if (!win) return null;
    const result = await dialog.showOpenDialog(win, {
      title: title || 'Chọn thư mục',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(IPC.system.openExternal, async (_event, url: string) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      await shell.openExternal(url);
    }
  });

  // Mở file / thư mục bằng Finder / Explorer (tự fallback lên thư mục cha gần nhất nếu thư mục con chưa tồn tại)
  ipcMain.handle(IPC.system.openPath, async (_event, fullPath: string) => {
    if (typeof fullPath !== 'string' || !fullPath.trim()) return { ok: false, message: 'Đường dẫn trống' };
    let target = fullPath.trim();
    if (!fs.existsSync(target)) {
      let cur = path.dirname(target);
      let guard = 0;
      while (cur && cur !== path.dirname(cur) && !fs.existsSync(cur) && guard < 12) {
        cur = path.dirname(cur);
        guard++;
      }
      if (cur && fs.existsSync(cur)) {
        target = cur;
      } else {
        return { ok: false, message: `Thư mục không tồn tại: ${fullPath}` };
      }
    }
    const err = await shell.openPath(target);
    return err ? { ok: false, message: err } : { ok: true, message: 'Đã mở' };
  });
  ipcMain.handle(IPC.system.showInFolder, (_event, fullPath: string) => {
    if (typeof fullPath === 'string' && fullPath) shell.showItemInFolder(fullPath);
  });

  // v1.7.6: Tự khởi động TAHY MEDIA khi mở máy (macOS / Windows Login Items)
  ipcMain.handle(IPC.system.getAutoLaunch, () => {
    try {
      return { openAtLogin: Boolean(app.getLoginItemSettings().openAtLogin) };
    } catch {
      return { openAtLogin: false };
    }
  });
  ipcMain.handle(IPC.system.setAutoLaunch, (_event, enabled: boolean) => {
    try {
      app.setLoginItemSettings({
        openAtLogin: Boolean(enabled),
        openAsHidden: false,
      });
      const actual = Boolean(app.getLoginItemSettings().openAtLogin);
      return { ok: true, openAtLogin: actual };
    } catch (err) {
      return {
        ok: false,
        openAtLogin: Boolean(app.getLoginItemSettings().openAtLogin),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // Phase 5: Power Management (Sleep / Shutdown)
  ipcMain.handle(IPC.system.powerAction, async (_event, action: PowerActionType) => {
    releasePreventSleep();
    return executePowerAction(action);
  });
}
