import { ipcMain } from 'electron';
import {
  analyzeLightingAndCluster,
  applyColorSyncXmp,
  checkAnchorXmpStatus,
  learnFromLightroomEdits,
  loadXmpTasteProfile,
  resetXmpTasteProfile,
  saveAnchorQuickXmp,
  saveStraightenXmp,
  undoLastColorSync,
} from '../services/xmpColorSyncService';
import { IPC } from '../shared/ipcChannels';
import type { ColorSyncAnalyzeRequest, ColorSyncApplyRequest, QuickXmpDevelopParams } from '../shared/types';

/** v2.3.0: IPC cách ly hoàn toàn cho AI Đồng Bộ Màu `.xmp` Thông Minh. */
export function registerXmpColorSyncIpc() {
  ipcMain.handle(IPC.colorSync.analyze, (_ev, req: ColorSyncAnalyzeRequest) => analyzeLightingAndCluster(req));
  ipcMain.handle(IPC.colorSync.checkAnchors, (_ev, paths: string[]) => checkAnchorXmpStatus(Array.isArray(paths) ? paths : []));
  ipcMain.handle(IPC.colorSync.apply, (_ev, req: ColorSyncApplyRequest) => applyColorSyncXmp(req));
  ipcMain.handle(IPC.colorSync.undo, (_ev, dirPath: string) => undoLastColorSync(String(dirPath || '')));
  ipcMain.handle(IPC.colorSync.learn, (_ev, dirPath: string) => learnFromLightroomEdits(String(dirPath || '')));
  ipcMain.handle(IPC.colorSync.getProfile, () => loadXmpTasteProfile());
  ipcMain.handle(IPC.colorSync.resetProfile, () => resetXmpTasteProfile());
  ipcMain.handle(IPC.colorSync.saveQuickXmp, (_ev, req: { filePath: string; params: QuickXmpDevelopParams }) =>
    saveAnchorQuickXmp(req)
  );
  ipcMain.handle(IPC.colorSync.saveStraightenXmp, (_ev, req: { filePath: string; angleDeg: number }) =>
    saveStraightenXmp(req)
  );
}
