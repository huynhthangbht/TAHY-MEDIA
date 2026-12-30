import { dialog, ipcMain } from 'electron';
import {
  applyCullTimecodeShift,
  cancelFullFolderPreExtract,
  copyCullSelects,
  getCullPreview,
  saveCullMetadata,
  scanFolderForCulling,
  startFullFolderPreExtract,
  updatePreExtractFocus,
} from '../services/cullingService';
import { analyzeBatchWithAppleVision, detectHorizonAngleForPhoto, type VisionBatchInput } from '../services/appleVisionService';
import { loadCullAiCache, saveCullAiCache } from '../services/cullAiCacheStore';
import {
  deleteCullPreset,
  importCullPreset,
  listCullPresets,
  readCullPresetContent,
  renameCullPreset,
} from '../services/cullPresetsStore';
import {
  copyDrivePickedFiles,
  downloadDrivePickedFiles,
  findLocalClientPickPaths,
  getDriveCullPreview,
  matchAndCopyLocalClientPicks,
  scanDriveFolderForCulling,
} from '../services/googleDrive/cullDrive';
import {
  copyRealFilesToClipboard,
  openFilesInAdobeApp,
  startNativeFilesDrag,
} from '../services/nativeFileActions';
import { loadPhotographersStore, savePhotographersStore } from '../services/photographersStore';
import { learnTasteFromShow, loadTasteProfile, resetTasteProfile } from '../services/tasteProfileStore';
import { clearCullSession, loadCullSession, saveCullSession } from '../services/cullSessionStore';
import { IPC } from '../shared/ipcChannels';
import type {
  CullAiEntry,
  CullCopySelectsRequest,
  CullPreviewRequest,
  CullSaveXmpRequest,
  DriveCullCopyRequest,
  DriveCullDownloadRequest,
  LocalClientPicksMatchRequest,
  PhotographersStoreData,
} from '../shared/types';

/** v1.9.1: Lọc ảnh (Ổ cứng + Drive), AI Studio offline, Photo Mechanic workflow & WebGL Color Presets. */
export function registerCullIpc() {
  ipcMain.handle(IPC.cull.scan, async (_event, dirPath: string) => scanFolderForCulling(String(dirPath || '')));
  ipcMain.handle(IPC.cull.preview, async (_event, req: CullPreviewRequest) => getCullPreview(req));
  ipcMain.handle(
    IPC.cull.startPreExtract,
    (ev, req: { dirPath: string; items: Array<{ path: string; sidecarJpgPath?: string }>; focusIndex?: number }) =>
      startFullFolderPreExtract(ev.sender, req)
  );
  ipcMain.handle(IPC.cull.updatePreExtractFocus, (_ev, index: number) => updatePreExtractFocus(Number(index) || 0));
  ipcMain.handle(IPC.cull.cancelPreExtract, () => cancelFullFolderPreExtract());
  ipcMain.handle(IPC.cull.saveMeta, async (_event, req: CullSaveXmpRequest) => saveCullMetadata(req));
  ipcMain.handle(IPC.cull.copySelects, async (_event, req: CullCopySelectsRequest) => copyCullSelects(req));
  ipcMain.handle(IPC.cull.getPhotographers, () => loadPhotographersStore());
  ipcMain.handle(IPC.cull.savePhotographers, (_event, next: PhotographersStoreData) => savePhotographersStore(next));
  ipcMain.handle(IPC.cull.getAiCache, (_event, dirPath: string) => loadCullAiCache(String(dirPath || '')));
  ipcMain.handle(IPC.cull.saveAiCache, (_event, dirPath: string, entries: Record<string, CullAiEntry>) =>
    saveCullAiCache(String(dirPath || ''), entries || {})
  );
  // Lọc ảnh trực tiếp trên Google Drive & Lọc ảnh khách chọn
  ipcMain.handle(IPC.cull.scanDrive, (_event, accountId: string, folderId: string) =>
    scanDriveFolderForCulling(String(accountId || 'primary'), String(folderId || ''))
  );
  ipcMain.handle(
    IPC.cull.drivePreview,
    (_event, accountId: string, fileId: string, thumbnailLink: string | undefined, quality: 'thumb' | 'loupe') =>
      getDriveCullPreview(String(accountId || 'primary'), String(fileId || ''), thumbnailLink, quality === 'loupe' ? 'loupe' : 'thumb')
  );
  ipcMain.handle(IPC.cull.copyDrivePicks, (_event, req: DriveCullCopyRequest) => copyDrivePickedFiles(req));
  ipcMain.handle(IPC.cull.downloadDrivePicks, (_event, req: DriveCullDownloadRequest) => downloadDrivePickedFiles(req));
  ipcMain.handle(IPC.cull.matchLocalClientPicks, (_event, req: LocalClientPicksMatchRequest) =>
    matchAndCopyLocalClientPicks(req)
  );
  ipcMain.handle(IPC.cull.findLocalClientPickPaths, (_event, sourceDir: string, pickNames: string[]) =>
    findLocalClientPickPaths(String(sourceDir || ''), Array.isArray(pickNames) ? pickNames : [])
  );

  // v1.9.1: Native drag-out, macOS real-file clipboard, Open in Lightroom/Photoshop & Color Presets
  ipcMain.on(IPC.cull.startNativeDrag, (event, filePaths: string[]) => {
    if (Array.isArray(filePaths) && filePaths.length > 0) {
      startNativeFilesDrag(event.sender, filePaths);
    }
  });
  ipcMain.handle(IPC.cull.copyRealFiles, (_event, filePaths: string[]) =>
    copyRealFilesToClipboard(Array.isArray(filePaths) ? filePaths : [])
  );
  ipcMain.handle(IPC.cull.openInAdobe, (_event, filePaths: string[], appKind: 'lightroom' | 'photoshop') =>
    openFilesInAdobeApp(Array.isArray(filePaths) ? filePaths : [], appKind === 'photoshop' ? 'photoshop' : 'lightroom')
  );
  ipcMain.handle(IPC.cull.listPresets, () => listCullPresets());
  ipcMain.handle(IPC.cull.pickAndImportPreset, async () => {
    const res = await dialog.showOpenDialog({
      title: 'Chọn file Preset màu (.cube hoặc .xmp Lightroom)',
      filters: [{ name: 'Color Presets (.cube, .xmp)', extensions: ['cube', 'xmp'] }],
      properties: ['openFile'],
    });
    if (res.canceled || res.filePaths.length === 0) return { ok: false, error: 'Đã hủy chọn file.' };
    return importCullPreset(res.filePaths[0]);
  });
  ipcMain.handle(IPC.cull.renamePreset, (_event, id: string, name: string) =>
    renameCullPreset(String(id || ''), String(name || ''))
  );
  ipcMain.handle(IPC.cull.deletePreset, (_event, id: string) => deleteCullPreset(String(id || '')));
  ipcMain.handle(IPC.cull.readPresetContent, (_event, id: string) => readCullPresetContent(String(id || '')));
  // v2.0.0: Apple Vision Native AI Batch & Safe XMP Timecode Shift
  ipcMain.handle(IPC.cull.analyzeVisionBatch, (_event, items: VisionBatchInput[]) =>
    analyzeBatchWithAppleVision(Array.isArray(items) ? items : [])
  );
  ipcMain.handle(IPC.cull.detectHorizon, (_event, req: { filePath: string; sidecarJpgPath?: string }) =>
    detectHorizonAngleForPhoto(req)
  );
  ipcMain.handle(
    IPC.cull.applyTimecodeShift,
    (
      _event,
      req: {
        dirPath: string;
        entries: Array<{ filePath: string; newTakenAtMs: number; originalTakenAtMs: number }>;
        resetToOriginal?: boolean;
      }
    ) => applyCullTimecodeShift(req)
  );
  // v2.1.0: Offline Taste Profile Learning
  ipcMain.handle(IPC.cull.getTasteProfile, () => loadTasteProfile());
  ipcMain.handle(IPC.cull.learnTasteFromShow, (_event, req) => learnTasteFromShow(req));
  ipcMain.handle(IPC.cull.resetTasteProfile, () => resetTasteProfile());
  // v2.3.1: Auto-Save / Restore phiên lọc dở
  ipcMain.handle(IPC.cull.getSession, () => loadCullSession());
  ipcMain.handle(IPC.cull.saveSession, (_event, data) => saveCullSession(data));
  ipcMain.handle(IPC.cull.clearSession, () => clearCullSession());
}
