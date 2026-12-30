import { ipcMain } from 'electron';
import {
  analyzeLensStats,
  batchRenameWithXmp,
  cancelBatchExifIndex,
  checkAudioClipping,
  createQuickReel,
  detectBlurScores,
  generateContactSheet,
  openInCreativeApp,
  pickAudioFile,
  readPhotoExif,
  shiftExifTime,
  startBatchExifIndex,
  trimVideoWithLut,
} from '../services/proToolsService';
import { IPC } from '../shared/ipcChannels';
import type {
  BatchRenameItem,
  ContactSheetRequest,
  CreativeAppId,
  QuickReelRequest,
  QuickTrimRequest,
} from '../shared/types';

export function registerProToolsIpc() {
  ipcMain.handle(IPC.proTools.readExif, (_ev, filePath: string) => readPhotoExif(filePath));
  ipcMain.handle(
    IPC.proTools.startExifIndex,
    (ev, req: { dirPath: string; items: Array<{ path: string; sizeBytes: number; mtimeMs: number }>; priorityIndex?: number }) =>
      startBatchExifIndex(ev.sender, req)
  );
  ipcMain.handle(IPC.proTools.cancelExifIndex, () => cancelBatchExifIndex());
  ipcMain.handle(IPC.proTools.lensStats, (_ev, dirPath: string) => analyzeLensStats(dirPath));
  ipcMain.handle(IPC.proTools.detectBlur, (_ev, filePaths: string[], threshold?: number) =>
    detectBlurScores(filePaths, threshold)
  );
  ipcMain.handle(IPC.proTools.shiftTime, (_ev, filePaths: string[], deltaSeconds: number) =>
    shiftExifTime(filePaths, deltaSeconds)
  );
  ipcMain.handle(IPC.proTools.batchRename, (_ev, items: BatchRenameItem[]) => batchRenameWithXmp(items));
  ipcMain.handle(IPC.proTools.contactSheet, (_ev, req: ContactSheetRequest) => generateContactSheet(req));
  ipcMain.handle(IPC.proTools.trimVideo, (_ev, req: QuickTrimRequest) => trimVideoWithLut(req));
  ipcMain.handle(IPC.proTools.quickReel, (_ev, req: QuickReelRequest) => createQuickReel(req));
  ipcMain.handle(IPC.proTools.checkAudio, (_ev, filePath: string) => checkAudioClipping(filePath));
  ipcMain.handle(IPC.proTools.openInApp, (_ev, targetPath: string, appId: CreativeAppId) =>
    openInCreativeApp(targetPath, appId)
  );
  ipcMain.handle(IPC.proTools.pickAudio, () => pickAudioFile());
}
