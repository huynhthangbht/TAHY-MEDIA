import { contextBridge, ipcRenderer } from 'electron';
import { IPC, IPC_EVENTS, type IpcEventChannel } from './shared/ipcChannels';
import type { FrameBackupBridge } from './shared/types';

// Lưu ý: preload `require` được ./shared/ipcChannels vì BrowserWindow đang chạy với sandbox: false.

export type { SystemInfo } from './shared/types';

/** Gọi 1 handler ipcMain.handle. */
const invoke =
  <T>(channel: string) =>
  (...args: unknown[]): Promise<T> =>
    ipcRenderer.invoke(channel, ...args);

/** Đăng ký nghe 1 kênh tiến trình, trả về hàm hủy đăng ký. */
const subscribe =
  <T>(channel: IpcEventChannel) =>
  (callback: (ev: T) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: T) => callback(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  };

const api: FrameBackupBridge = {
  getSystemInfo: invoke(IPC.system.getInfo),
  setPreventSleep: invoke(IPC.system.setPreventSleep),
  listDrives: invoke(IPC.disk.listDrives),
  listDirectory: invoke(IPC.disk.listDirectory),
  scanRecursive: invoke(IPC.disk.scanRecursive),
  scanRecursiveQuick: invoke(IPC.disk.scanRecursiveQuick),
  readShotDates: invoke(IPC.disk.readShotDates),
  cancelShotDates: invoke(IPC.disk.cancelShotDates),
  onShotDates: subscribe(IPC_EVENTS.shotDates),
  onDrivesChanged: subscribe(IPC_EVENTS.drivesChanged),
  createFolder: invoke(IPC.disk.createFolder),
  renamePath: invoke(IPC.disk.rename),
  getPathProperties: invoke(IPC.disk.properties),
  getSpecialFolders: invoke(IPC.disk.specialFolders),
  ensureDirectory: invoke(IPC.disk.ensureDir),
  pickDirectory: invoke(IPC.dialog.pickDirectory),
  openExternalUrl: invoke(IPC.system.openExternal),
  openPath: invoke(IPC.system.openPath),
  showInFolder: invoke(IPC.system.showInFolder),

  // Phase 2: Copy & Verify (XXHash64 + External Engines)
  listCopyEngines: invoke(IPC.copy.listEngines),
  startCopyVerify: invoke(IPC.copy.start),
  cancelCopy: invoke(IPC.copy.cancel),
  preflightCopy: invoke(IPC.copy.preflight),
  deletePartFiles: invoke(IPC.disk.deletePartFiles),
  onCopyProgress: subscribe(IPC_EVENTS.copyProgress),

  // Phase 2: Watch Mode (Explorer / TeraCopy / Finder)
  startWatch: invoke(IPC.watch.start),
  stopWatch: invoke(IPC.watch.stop),
  triggerWatchNow: invoke(IPC.watch.triggerNow),
  onWatchStatus: subscribe(IPC_EVENTS.watchStatus),

  // Phase 2: Safe Eject
  safeEject: invoke(IPC.disk.safeEject),

  // Phase 3: Media Inspector, Thumbnails & Packaging
  inspectAndBuildReport: invoke(IPC.media.inspectAndReport),
  packageForDrive: invoke(IPC.pack.start),
  cancelPackaging: invoke(IPC.pack.cancel),
  buildBackupReport: invoke(IPC.media.buildReport),
  getShowLedger: invoke(IPC.media.showLedger),
  onPackageProgress: subscribe(IPC_EVENTS.packageProgress),

  // Phase 4: Google Drive API v3
  getDriveAuthStatus: invoke(IPC.drive.getAuthStatus),
  importDriveCredentials: invoke(IPC.drive.importCredentials),
  signInGoogleDrive: invoke(IPC.drive.signIn),
  signOutGoogleDrive: invoke(IPC.drive.signOut),
  cancelGoogleSignIn: invoke(IPC.drive.cancelSignIn),
  listBrowsers: invoke(IPC.drive.listBrowsers),
  useBuiltInGoogleClient: invoke(IPC.drive.useBuiltInClient),
  checkDriveFolder: invoke(IPC.drive.checkFolder),
  pickDriveFolder: invoke(IPC.drive.pickFolder),
  probeMediaInfo: invoke(IPC.mediaView.probe),
  getMediaThumbnail: invoke(IPC.mediaView.thumbnail),
  cancelDrivePick: invoke(IPC.drive.cancelPick),
  uploadToGoogleDrive: invoke(IPC.drive.upload),
  cancelDriveUpload: invoke(IPC.drive.cancelUpload),
  onDriveUploadProgress: subscribe(IPC_EVENTS.driveUploadProgress),

  // v1.6: Link bất kỳ, tải không nén & sao lưu Drive↔Drive
  inspectDriveLink: invoke(IPC.drive.inspectLink),
  downloadDriveToLocal: invoke(IPC.drive.downloadToLocal),
  copyDriveToDrive: invoke(IPC.drive.copyToDrive),
  cancelDriveTransfer: invoke(IPC.drive.cancelTransfer),
  onDriveTransferProgress: subscribe(IPC_EVENTS.driveTransferProgress),

  // v1.7: Không giới hạn tài khoản, Share link mở quyền xem, Pause/Resume upload
  listDriveAccounts: invoke(IPC.drive.listAccounts),
  addDriveAccount: invoke(IPC.drive.addAccount),
  removeDriveAccount: invoke(IPC.drive.removeAccount),
  renameDriveAccount: invoke(IPC.drive.renameAccount),
  shareDriveItem: invoke(IPC.drive.shareItem),
  pauseDriveUpload: invoke(IPC.drive.pauseUpload),

  // v1.8: Lọc ảnh RAW siêu nhẹ & xuất .xmp chuẩn Lightroom
  scanCullFolder: invoke(IPC.cull.scan),
  getCullPreview: invoke(IPC.cull.preview),
  startCullPreExtract: invoke(IPC.cull.startPreExtract),
  updateCullPreExtractFocus: invoke(IPC.cull.updatePreExtractFocus),
  cancelCullPreExtract: invoke(IPC.cull.cancelPreExtract),
  onCullPreExtractProgress: subscribe(IPC_EVENTS.cullPreExtractProgress),
  // v2.3.0: AI Đồng Bộ Màu .xmp Thông Minh
  colorSyncAnalyze: invoke(IPC.colorSync.analyze),
  colorSyncCheckAnchors: invoke(IPC.colorSync.checkAnchors),
  colorSyncApply: invoke(IPC.colorSync.apply),
  colorSyncUndo: invoke(IPC.colorSync.undo),
  colorSyncLearn: invoke(IPC.colorSync.learn),
  colorSyncGetProfile: invoke(IPC.colorSync.getProfile),
  colorSyncResetProfile: invoke(IPC.colorSync.resetProfile),
  colorSyncSaveQuickXmp: invoke(IPC.colorSync.saveQuickXmp),
  colorSyncSaveStraightenXmp: invoke(IPC.colorSync.saveStraightenXmp),
  saveCullMeta: invoke(IPC.cull.saveMeta),
  copyCullSelects: invoke(IPC.cull.copySelects),
  getPhotographers: invoke(IPC.cull.getPhotographers),
  savePhotographers: invoke(IPC.cull.savePhotographers),
  getCullAiCache: invoke(IPC.cull.getAiCache),
  saveCullAiCache: invoke(IPC.cull.saveAiCache),
  scanDriveForCull: invoke(IPC.cull.scanDrive),
  getDriveCullPreview: invoke(IPC.cull.drivePreview),
  copyDrivePickedFiles: invoke(IPC.cull.copyDrivePicks),
  downloadDrivePickedFiles: invoke(IPC.cull.downloadDrivePicks),
  matchLocalClientPicks: invoke(IPC.cull.matchLocalClientPicks),
  findLocalClientPickPaths: invoke(IPC.cull.findLocalClientPickPaths),
  startNativeFilesDrag: (filePaths: string[]) => ipcRenderer.send(IPC.cull.startNativeDrag, filePaths),
  copyRealFilesToClipboard: invoke(IPC.cull.copyRealFiles),
  openFilesInAdobeApp: invoke(IPC.cull.openInAdobe),
  listCullPresets: invoke(IPC.cull.listPresets),
  pickAndImportCullPreset: invoke(IPC.cull.pickAndImportPreset),
  renameCullPreset: invoke(IPC.cull.renamePreset),
  deleteCullPreset: invoke(IPC.cull.deletePreset),
  readCullPresetContent: invoke(IPC.cull.readPresetContent),
  analyzeVisionBatch: invoke(IPC.cull.analyzeVisionBatch),
  detectHorizonAngle: invoke(IPC.cull.detectHorizon),
  applyCullTimecodeShift: invoke(IPC.cull.applyTimecodeShift),
  getTasteProfile: invoke(IPC.cull.getTasteProfile),
  learnTasteFromShow: invoke(IPC.cull.learnTasteFromShow),
  resetTasteProfile: invoke(IPC.cull.resetTasteProfile),
  getCullSession: invoke(IPC.cull.getSession),
  saveCullSession: invoke(IPC.cull.saveSession),
  clearCullSession: invoke(IPC.cull.clearSession),

  // v1.9: Sony S-Log3 / S-Gamut3.Cine Delog LUT (.cube)
  getLutConfig: invoke(IPC.lut.getConfig),
  saveLutConfig: invoke(IPC.lut.saveConfig),
  pickLutFile: invoke(IPC.lut.pickFile),
  pickVideoFile: invoke(IPC.lut.pickVideo),
  renderDelogProxies: invoke(IPC.lut.renderProxy),
  cancelDelogProxies: invoke(IPC.lut.cancelProxy),
  onLutProxyProgress: subscribe(IPC_EVENTS.lutProxyProgress),
  previewLutComparison: invoke(IPC.lut.preview),
  listDriveFolders: invoke(IPC.drive.listFolders),
  searchDriveFolders: invoke(IPC.drive.searchFolders),
  createDriveFolder: invoke(IPC.drive.createFolder),
  trashDriveItems: invoke(IPC.drive.trashItems),
  renameDriveItem: invoke(IPC.drive.renameItem),
  setDriveStarred: invoke(IPC.drive.setStarred),
  listUploadCheckpoints: invoke(IPC.drive.listUploadCheckpoints),
  discardUploadCheckpoint: invoke(IPC.drive.discardUploadCheckpoint),
  getDriveQueueSnapshot: invoke(IPC.drive.getQueueSnapshot),
  setDriveQueueConcurrency: invoke(IPC.drive.setQueueConcurrency),
  setDriveQueuePaused: invoke(IPC.drive.setQueuePaused),
  cancelDriveQueueItem: invoke(IPC.drive.cancelQueueItem),
  retryDriveQueueErrors: invoke(IPC.drive.retryQueueErrors),
  clearCompletedDriveQueue: invoke(IPC.drive.clearCompletedQueue),
  onDriveQueueSnapshot: subscribe(IPC_EVENTS.driveQueueSnapshot),
  checkDriveUploadConflicts: invoke(IPC.drive.checkUploadConflicts),
  checkDriveToDriveConflicts: invoke(IPC.drive.checkCopyConflicts),
  trashPaths: invoke(IPC.disk.trashPaths),
  getTelegramConfig: invoke(IPC.telegram.getConfig),
  saveTelegramConfig: invoke(IPC.telegram.saveConfig),
  sendTelegramMessage: invoke(IPC.telegram.send),

  // v1.5.0: Remote & Lọc ảnh RAW từ xa
  getRemoteStatus: invoke(IPC.remote.getStatus),
  startRemoteServer: invoke(IPC.remote.start),
  stopRemoteServer: invoke(IPC.remote.stop),
  updateRemoteConfig: invoke(IPC.remote.updateConfig),
  clearRemoteCache: invoke(IPC.remote.clearCache),
  notifyRemoteJobDone: invoke(IPC.remote.notifyJobDone),
  generateQrDataUrl: invoke(IPC.remote.generateQr),
  saveQrPng: invoke(IPC.remote.saveQrPng),
  startClientTunnel: invoke(IPC.remote.startClientTunnel),
  stopClientTunnel: invoke(IPC.remote.stopClientTunnel),
  copyClientPicksToDrive: invoke(IPC.remote.copyClientPicksToDrive),
  listClientCoverCandidates: invoke(IPC.remote.listClientCovers),
  getClientCoverThumb: invoke(IPC.remote.getClientCoverThumb),
  pickCustomCoverImage: invoke(IPC.remote.pickCustomCoverImage),
  autoPickClientCover: invoke(IPC.remote.autoPickClientCover),

  // v1.5.5: Multi-Album Client Links (Tab GỬI KHÁCH)
  listClientLinks: invoke(IPC.remote.listClientLinks),
  createClientLink: invoke(IPC.remote.createClientLink),
  updateClientLink: invoke(IPC.remote.updateClientLink),
  deleteClientLink: invoke(IPC.remote.deleteClientLink),
  collectClientLinkPicks: invoke(IPC.remote.collectClientLinkPicks),
  startSharedClientTunnel: invoke(IPC.remote.startSharedClientTunnel),
  stopSharedClientTunnel: invoke(IPC.remote.stopSharedClientTunnel),
  getFooterProfiles: invoke(IPC.remote.getFooterProfiles),
  saveFooterProfiles: invoke(IPC.remote.saveFooterProfiles),
  listPhotosForFaceScan: invoke(IPC.remote.listPhotosForFaceScan),
  getFaceScanThumb: invoke(IPC.remote.getFaceScanThumb),
  saveFaceIndex: invoke(IPC.remote.saveFaceIndex),
  reportFaceScanProgress: invoke(IPC.remote.reportFaceScanProgress),
  getFaceModelsBaseUrl: invoke(IPC.remote.getFaceModelsBaseUrl),

  // v1.7.0: Cloud 24/7 (Cloudflare Workers + KV)
  getCloud247Status: invoke(IPC.remote.getCloud247Status),
  deployCloud247: invoke(IPC.remote.deployCloud247),
  attachCloud247Domain: invoke(IPC.remote.attachCloud247Domain),
  disableCloud247: invoke(IPC.remote.disableCloud247),
  syncCloud247All: invoke(IPC.remote.syncCloud247All),
  pullCloud247Picks: invoke(IPC.remote.pullCloud247Picks),
  // v2.5.0: Video Thành Phẩm & Source Gốc
  listDriveVideoClips: invoke(IPC.remote.listDriveVideoClips),
  browseDriveForVideos: invoke(IPC.remote.browseDriveForVideos),
  inspectDriveVideoMeta: invoke(IPC.remote.inspectDriveVideoMeta),
  generate720pProxies: invoke(IPC.remote.generate720pProxies),
  cancel720pProxies: invoke(IPC.remote.cancel720pProxies),
  listCustomLuts: invoke(IPC.remote.listCustomLuts),
  importCustomLut: invoke(IPC.remote.importCustomLut),
  deleteCustomLut: invoke(IPC.remote.deleteCustomLut),
  onVideoProxyProgress: subscribe(IPC_EVENTS.videoProxyProgress),
  toggleVideoNoteResolved: invoke(IPC.remote.toggleVideoNoteResolved),

  // v1.5.2: Bộ công cụ Pro Ảnh, Video & Âm thanh
  readPhotoExif: invoke(IPC.proTools.readExif),
  startExifIndex: invoke(IPC.proTools.startExifIndex),
  cancelExifIndex: invoke(IPC.proTools.cancelExifIndex),
  onExifIndexBatch: subscribe(IPC_EVENTS.exifIndexBatch),
  analyzeLensStats: invoke(IPC.proTools.lensStats),
  detectBlurScores: invoke(IPC.proTools.detectBlur),
  shiftExifTime: invoke(IPC.proTools.shiftTime),
  batchRenameWithXmp: invoke(IPC.proTools.batchRename),
  generateContactSheet: invoke(IPC.proTools.contactSheet),
  trimVideoWithLut: invoke(IPC.proTools.trimVideo),
  createQuickReel: invoke(IPC.proTools.quickReel),
  checkAudioClipping: invoke(IPC.proTools.checkAudio),
  openInCreativeApp: invoke(IPC.proTools.openInApp),
  pickAudioFile: invoke(IPC.proTools.pickAudio),

  // v1.5.3: Quản trị Studio, Sức khỏe thẻ, Sổ ngoại tuyến, Smart Clean & Nhật ký bàn giao
  listStudioShows: invoke(IPC.studio.listShows),
  upsertStudioShow: invoke(IPC.studio.upsertShow),
  deleteStudioShow: invoke(IPC.studio.deleteShow),
  checkStudioDeadlines: invoke(IPC.studio.checkDeadlines),
  listCardHealthLogs: invoke(IPC.studio.listCardHealth),
  recordCardHealth: invoke(IPC.studio.recordCardHealth),
  listOfflineCatalog: invoke(IPC.studio.listCatalog),
  indexDriveIntoCatalog: invoke(IPC.studio.indexDrive),
  searchOfflineCatalog: invoke(IPC.studio.searchCatalog),
  scanSmartClean: invoke(IPC.studio.scanSmartClean),
  compressShowArchive: invoke(IPC.studio.compressArchive),
  listDeliveryLogs: invoke(IPC.studio.listDeliveryLogs),
  addDeliveryLog: invoke(IPC.studio.addDeliveryLog),
  exportDeliveryCsv: invoke(IPC.studio.exportDeliveryCsv),

  // v1.7.6: Tự khởi động app khi mở máy
  getAutoLaunchStatus: invoke(IPC.system.getAutoLaunch),
  setAutoLaunch: invoke(IPC.system.setAutoLaunch),

  // Phase 5: Power Management
  executePowerAction: invoke(IPC.system.powerAction),
};

contextBridge.exposeInMainWorld('frameBackup', api);
