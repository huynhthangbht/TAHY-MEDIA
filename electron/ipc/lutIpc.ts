import { dialog, ipcMain } from 'electron';
import {
  cancelLutProxy,
  getLutConfig,
  previewLutComparison,
  renderDelogProxies,
  saveLutConfig,
} from '../services/lutService';
import { IPC, IPC_EVENTS } from '../shared/ipcChannels';
import type { LutConfig, LutPreviewRequest, LutProxyRequest } from '../shared/types';
import type { IpcContext } from './context';

/** v1.9: Cấu hình LUT (.cube) delog Sony S-Log3 / S-Gamut3.Cine & tạo Proxy MP4 nhẹ. */
export function registerLutIpc(ctx: IpcContext) {
  ipcMain.handle(IPC.lut.getConfig, () => getLutConfig());
  ipcMain.handle(IPC.lut.saveConfig, async (_event, next: Partial<LutConfig>) => saveLutConfig(next));
  ipcMain.handle(IPC.lut.pickFile, async () => {
    const win = ctx.getWindow();
    if (!win) return null;
    const picked = await dialog.showOpenDialog(win, {
      title: 'Chọn file LUT (.cube) delog cho Sony S-Log3 / S-Gamut3.Cine',
      filters: [{ name: 'LUT Files (*.cube)', extensions: ['cube'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || picked.filePaths.length === 0) return null;
    return picked.filePaths[0];
  });
  ipcMain.handle(IPC.lut.pickVideo, async () => {
    const win = ctx.getWindow();
    if (!win) return null;
    const picked = await dialog.showOpenDialog(win, {
      title: 'Chọn file video để xem thử LUT Trước / Sau',
      filters: [{ name: 'Video Files', extensions: ['mp4', 'mov', 'mxf', 'mts', 'avi', 'mkv'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || picked.filePaths.length === 0) return null;
    return picked.filePaths[0];
  });
  ipcMain.handle(IPC.lut.renderProxy, async (_event, req: LutProxyRequest) =>
    renderDelogProxies(req, (progress) => ctx.send(IPC_EVENTS.lutProxyProgress, progress))
  );
  ipcMain.handle(IPC.lut.cancelProxy, () => cancelLutProxy());
  ipcMain.handle(IPC.lut.preview, async (_event, req: LutPreviewRequest) => previewLutComparison(req));
}

export function stopLutJobs() {
  cancelLutProxy();
}
