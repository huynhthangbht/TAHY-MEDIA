// Domain types: Electron Preload IPC Bridge (window.frameBackup)
import type {
  ActionResult,
  CopyEngineOption,
  DriveInfo,
  FileEntry,
  SystemInfo,
  CopyVerifyRequest,
  CopyPreflightResult,
  CopyProgressEvent,
  CopyVerifySummary,
  WatchStatusEvent,
  WatchExpectedFile,
  MediaReportResult,
  InspectReportRequest,
  PackageRequest,
  PackageProgressEvent,
  PackageResult,
  ShowLedgerInfo,
  BuildReportRequest,
  BackupReport,
  PowerActionType,
  ShotDatesEvent,
  ShotDateRequestItem,
  PathProperties,
  SpecialFolder,
  FileOpResult,
  MediaInfo,
  MediaThumbRequest,
  LutConfig,
  LutProxyRequest,
  LutProxyProgressEvent,
  LutProxyResult,
  LutPreviewRequest,
  LutPreviewResult,
} from "./copy";
import type {
  DriveAccountId,
  DriveAccountProfile,
  DriveAuthScope,
  DriveAuthStatus,
  BrowserOption,
  DriveFolderCheckResult,
  DrivePickResult,
  DriveConflictCheckResult,
  DriveUploadRequest,
  PendingUploadCheckpoint,
  DriveUploadProgressEvent,
  DriveUploadSummary,
  DriveLinkInspectRequest,
  DriveLinkInspectResult,
  DriveDownloadRequest,
  DriveToDriveCopyRequest,
  DriveTransferProgressEvent,
  DriveTransferSummary,
  DriveShareRequest,
  DriveShareResult,
  DriveListFoldersResult,
  DriveCreateFolderResult,
  DriveQueueSnapshot,
} from "./drive";
import type {
  CullScanResult,
  CullPreviewRequest,
  CullSaveXmpRequest,
  CullSaveXmpResult,
  CullCopySelectsRequest,
  CullCopySelectsResult,
  PhotoExifInfo,
  PhotographersStoreData,
  LensStatsResult,
  BlurScanResult,
  CullAiEntry,
  CullSessionData,
  TasteSample,
  TasteProfileData,
  DriveCullScanResult,
  DriveCullCopyRequest,
  DriveCullCopyResult,
  DriveCullDownloadRequest,
  DriveCullDownloadResult,
  LocalClientPicksMatchRequest,
  LocalClientPicksMatchResult,
  CullColorPresetMeta,
  ColorSyncAnalyzeRequest,
  ColorSyncAnalyzeResult,
  ColorSyncApplyRequest,
  ColorSyncApplyResult,
  ColorSyncUndoResult,
  XmpTasteProfileData,
  ColorSyncLearnResult,
  QuickXmpDevelopParams,
} from "./cull";
import type {
  FooterProfilesMap,
  FaceIndexPhotoRecord,
  ClientAlbumLink,
  CreateClientLinkInput,
  UpdateClientLinkPatch,
  ClientLinksOverview,
  Cloud247DeployInput,
  Cloud247Status,
  CollectClientPicksResult,
  VideoAspectMode,
  ClientVideoNote,
  ClientSourceClip,
} from "./clientLinks";
import type {
  TelegramConfig,
  TelegramSendResult,
  RemoteServerConfig,
  ClientTunnelRequest,
  ClientCoverCandidate,
  RemoteServerStatus,
  BatchRenameItem,
  BatchRenameResult,
  ContactSheetRequest,
  ContactSheetResult,
  QuickTrimRequest,
  QuickTrimResult,
  QuickReelRequest,
  QuickReelResult,
  AudioCheckResult,
  CreativeAppId,
  StudioShowRecord,
  CardHealthRecord,
  OfflineCatalogDrive,
  OfflineCatalogSearchHit,
  SmartCleanResult,
  DeliveryLogRecord,
} from "./remote";
export interface FrameBackupBridge {
  getSystemInfo: () => Promise<SystemInfo>;
  setPreventSleep: (enabled: boolean) => Promise<boolean>;
  listDrives: () => Promise<DriveInfo[]>;
  listDirectory: (dirPath: string) => Promise<FileEntry[]>;
  scanRecursive: (dirPath: string) => Promise<FileEntry[]>;
  /** Quét nhanh: chỉ tên / dung lượng / loại; ngày chụp lấy từ bộ nhớ, chưa có thì 'pending'. */
  scanRecursiveQuick: (dirPath: string) => Promise<FileEntry[]>;
  /** Đọc ngày chụp ngầm, kết quả gửi dần qua onShotDates. */
  readShotDates: (key: string, items: ShotDateRequestItem[]) => Promise<void>;
  cancelShotDates: (key: string) => Promise<void>;
  onShotDates: (cb: (ev: ShotDatesEvent) => void) => () => void;
  /** Cắm / rút thẻ hoặc ổ cứng: danh sách ổ mới. */
  onDrivesChanged?: (cb: (drives: DriveInfo[]) => void) => () => void;
  createFolder: (parentDir: string, name: string) => Promise<FileOpResult>;
  renamePath: (fullPath: string, newName: string) => Promise<FileOpResult>;
  getPathProperties: (fullPath: string) => Promise<PathProperties>;
  getSpecialFolders: () => Promise<SpecialFolder[]>;
  ensureDirectory: (dirPath: string) => Promise<string>;
  pickDirectory: (title?: string) => Promise<string | null>;
  openExternalUrl: (url: string) => Promise<void>;
  listCopyEngines: () => Promise<CopyEngineOption[]>;
  preflightCopy: (req: CopyVerifyRequest) => Promise<CopyPreflightResult>;
  startCopyVerify: (req: CopyVerifyRequest) => Promise<CopyVerifySummary>;
  /** Xoá file .fbpart sót lại (chỉ nhận đường dẫn kết thúc bằng .fbpart). */
  deletePartFiles: (paths: string[]) => Promise<ActionResult>;
  /** Mở file bằng app mặc định / hiện file trong Explorer–Finder. */
  openPath: (fullPath: string) => Promise<ActionResult>;
  showInFolder: (fullPath: string) => Promise<void>;
  /** jobId bỏ trống = hủy tất cả. */
  cancelCopy: (jobId?: string) => Promise<boolean>;
  onCopyProgress: (cb: (ev: CopyProgressEvent) => void) => () => void;
  startWatch: (dirPath: string, debounceSec: number, expected?: WatchExpectedFile[], jobId?: string) => Promise<void>;
  stopWatch: (jobId?: string) => Promise<void>;
  triggerWatchNow: (jobId?: string) => Promise<void>;
  onWatchStatus: (cb: (ev: WatchStatusEvent) => void) => () => void;
  safeEject: (mountPath: string) => Promise<ActionResult>;
  inspectAndBuildReport: (req: InspectReportRequest) => Promise<MediaReportResult>;
  packageForDrive: (req: PackageRequest) => Promise<PackageResult>;
  cancelPackaging: (jobId?: string) => Promise<boolean>;
  /** Tạo báo cáo cuối (txt + PDF) sau khi up xong. */
  buildBackupReport: (req: BuildReportRequest) => Promise<BackupReport>;
  /** Thẻ / Ổ 2 đã verify cho thư mục Show này (sổ verify). */
  getShowLedger: (showDir: string) => Promise<ShowLedgerInfo>;
  onPackageProgress: (cb: (ev: PackageProgressEvent) => void) => () => void;
  getDriveAuthStatus: (accountId?: DriveAccountId) => Promise<DriveAuthStatus>;
  importDriveCredentials: () => Promise<ActionResult>;
  /** browserId: id từ listBrowsers(); accountId: 'primary' | 'secondary'; scope: 'drive.file' | 'drive'. */
  signInGoogleDrive: (browserId?: string, accountId?: DriveAccountId, scope?: DriveAuthScope) => Promise<DriveAuthStatus>;
  cancelGoogleSignIn: () => Promise<boolean>;
  listBrowsers: () => Promise<BrowserOption[]>;
  /** Bỏ credentials.json tự nạp, quay về cấu hình Google nhúng sẵn. */
  useBuiltInGoogleClient: () => Promise<DriveAuthStatus>;
  signOutGoogleDrive: (accountId?: DriveAccountId) => Promise<DriveAuthStatus>;
  checkDriveFolder: (urlOrId: string, accountId?: DriveAccountId) => Promise<DriveFolderCheckResult>;
  /** v1.4: mở Google Picker trong trình duyệt để cấp quyền / chọn thư mục Drive. */
  pickDriveFolder?: (startFolderId?: string, browserId?: string) => Promise<DrivePickResult>;
  /** v1.4: kiểu xem — thông tin clip/ảnh, hình thu nhỏ. */
  probeMediaInfo?: (paths: string[]) => Promise<Record<string, MediaInfo>>;
  getMediaThumbnail?: (req: MediaThumbRequest) => Promise<string | null>;
  cancelDrivePick?: () => Promise<boolean>;
  uploadToGoogleDrive: (req: DriveUploadRequest) => Promise<DriveUploadSummary>;
  cancelDriveUpload: (jobId?: string) => Promise<boolean>;
  onDriveUploadProgress: (cb: (ev: DriveUploadProgressEvent) => void) => () => void;
  inspectDriveLink?: (req: DriveLinkInspectRequest) => Promise<DriveLinkInspectResult>;
  downloadDriveToLocal?: (req: DriveDownloadRequest) => Promise<DriveTransferSummary>;
  copyDriveToDrive?: (req: DriveToDriveCopyRequest) => Promise<DriveTransferSummary>;
  cancelDriveTransfer?: (jobId?: string) => Promise<boolean>;
  onDriveTransferProgress?: (cb: (ev: DriveTransferProgressEvent) => void) => () => void;
  // v1.7: Không giới hạn tài khoản, Share link mở quyền xem, Pause/Resume upload
  listDriveAccounts?: () => Promise<DriveAuthStatus[]>;
  addDriveAccount?: (label: string) => Promise<DriveAccountProfile>;
  removeDriveAccount?: (accountId: DriveAccountId) => Promise<boolean>;
  renameDriveAccount?: (accountId: DriveAccountId, label: string) => Promise<boolean>;
  shareDriveItem?: (req: DriveShareRequest) => Promise<DriveShareResult>;
  pauseDriveUpload?: (jobId?: string) => Promise<boolean>;
  // v1.8: Lọc ảnh RAW siêu nhẹ & xuất .xmp chuẩn Lightroom
  scanCullFolder?: (dirPath: string) => Promise<CullScanResult>;
  getCullPreview?: (req: CullPreviewRequest) => Promise<string | null>;
  // v2.3.0: AI Đồng Bộ Màu .xmp Thông Minh
  colorSyncAnalyze?: (req: ColorSyncAnalyzeRequest) => Promise<ColorSyncAnalyzeResult>;
  colorSyncCheckAnchors?: (paths: string[]) => Promise<Record<string, { hasXmp: boolean; hasDevelop: boolean }>>;
  colorSyncApply?: (req: ColorSyncApplyRequest) => Promise<ColorSyncApplyResult>;
  colorSyncUndo?: (dirPath: string) => Promise<ColorSyncUndoResult>;
  colorSyncLearn?: (dirPath: string) => Promise<ColorSyncLearnResult>;
  colorSyncGetProfile?: () => Promise<XmpTasteProfileData>;
  colorSyncResetProfile?: () => Promise<XmpTasteProfileData>;
  colorSyncSaveQuickXmp?: (req: { filePath: string; params: QuickXmpDevelopParams }) => Promise<{ ok: boolean; error?: string }>;
  /** v2.5.15: Ghi non-destructive góc cân thẳng chân trời (`crs:StraightenAngle`) vào file `.xmp` mà giữ nguyên toàn bộ thông số màu cũ. */
  colorSyncSaveStraightenXmp?: (req: { filePath: string; angleDeg: number }) => Promise<{ ok: boolean; angleDeg: number; error?: string }>;
  // v2.2.3: Full-Folder Background Pre-Extractor (1616×1080)
  startCullPreExtract?: (req: {
    dirPath: string;
    items: Array<{ path: string; sidecarJpgPath?: string }>;
    focusIndex?: number;
  }) => Promise<{ ok: boolean; jobId: number }>;
  updateCullPreExtractFocus?: (index: number) => Promise<{ ok: boolean }>;
  cancelCullPreExtract?: () => Promise<{ ok: boolean }>;
  onCullPreExtractProgress?: (
    cb: (ev: { jobId: number; dirPath: string; done: number; total: number }) => void
  ) => () => void;
  saveCullMeta?: (req: CullSaveXmpRequest) => Promise<CullSaveXmpResult>;
  copyCullSelects?: (req: CullCopySelectsRequest) => Promise<CullCopySelectsResult>;
  // v1.9: Sony S-Log3 / S-Gamut3.Cine Delog LUT (.cube)
  getLutConfig?: () => Promise<LutConfig>;
  saveLutConfig?: (next: Partial<LutConfig>) => Promise<LutConfig>;
  pickLutFile?: () => Promise<string | null>;
  pickVideoFile?: () => Promise<string | null>;
  renderDelogProxies?: (req: LutProxyRequest) => Promise<LutProxyResult>;
  cancelDelogProxies?: () => Promise<boolean>;
  onLutProxyProgress?: (cb: (ev: LutProxyProgressEvent) => void) => () => void;
  previewLutComparison?: (req: LutPreviewRequest) => Promise<LutPreviewResult>;
  listDriveFolders?: (accountId?: DriveAccountId, parentId?: string) => Promise<DriveListFoldersResult>;
  searchDriveFolders?: (accountId?: DriveAccountId, query?: string) => Promise<DriveListFoldersResult>;
  createDriveFolder?: (accountId?: DriveAccountId, parentId?: string, name?: string) => Promise<DriveCreateFolderResult>;
  /** Chuyển 1 hoặc nhiều file/thư mục Google Drive vào Thùng rác Drive (trashed: true — KHÔNG xóa vĩnh viễn). */
  trashDriveItems?: (
    accountId: DriveAccountId | undefined,
    fileIds: string[]
  ) => Promise<{ ok: boolean; trashed: number; failed: number; error?: string }>;
  /** v2.5.22: Đổi tên file/thư mục trực tiếp trên Google Drive */
  renameDriveItem?: (
    accountId: DriveAccountId | undefined,
    fileId: string,
    newName: string
  ) => Promise<{ ok: boolean; name?: string; error?: string }>;
  /** v2.5.22: Đánh dấu sao / Bỏ sao trên Google Drive */
  setDriveStarred?: (
    accountId: DriveAccountId | undefined,
    fileId: string,
    starred: boolean
  ) => Promise<{ ok: boolean; starred?: boolean; error?: string }>;
  listUploadCheckpoints?: () => Promise<PendingUploadCheckpoint[]>;
  discardUploadCheckpoint?: (checkpointId: string) => Promise<boolean>;
  // v2.5.9: Bảng Hàng đợi từng file Google Drive (Upload / Download / Drive↔Drive)
  getDriveQueueSnapshot?: () => Promise<DriveQueueSnapshot>;
  setDriveQueueConcurrency?: (maxConc: number) => Promise<DriveQueueSnapshot>;
  setDriveQueuePaused?: (paused: boolean) => Promise<DriveQueueSnapshot>;
  cancelDriveQueueItem?: (itemId: string) => Promise<DriveQueueSnapshot>;
  retryDriveQueueErrors?: (itemId?: string) => Promise<DriveQueueSnapshot>;
  clearCompletedDriveQueue?: () => Promise<DriveQueueSnapshot>;
  onDriveQueueSnapshot?: (cb: (snap: DriveQueueSnapshot) => void) => () => void;
  // v2.5.11: Kiểm tra trùng tên file / thư mục trên Google Drive trước khi đẩy lên
  checkDriveUploadConflicts?: (req: DriveUploadRequest) => Promise<DriveConflictCheckResult>;
  checkDriveToDriveConflicts?: (req: DriveToDriveCopyRequest) => Promise<DriveConflictCheckResult>;
  /** v1.4.3: Đưa file/thư mục vào Thùng rác (kèm .xmp sidecar nếu là RAW). Chỉ dùng trên Ổ 1 / Ổ 2. */
  trashPaths?: (paths: string[]) => Promise<{ ok: boolean; trashed: number; trashedXmp: number; error?: string }>;
  getTelegramConfig?: () => Promise<TelegramConfig>;
  saveTelegramConfig?: (next: Partial<TelegramConfig>) => Promise<TelegramConfig>;
  sendTelegramMessage?: (text: string, override?: Partial<TelegramConfig>) => Promise<TelegramSendResult>;
  // v1.5.0: Remote & Lọc ảnh RAW từ xa (LAN / Tailscale / Client Pick Mode)
  getRemoteStatus?: () => Promise<RemoteServerStatus>;
  startRemoteServer?: (cfg?: Partial<RemoteServerConfig>) => Promise<RemoteServerStatus>;
  stopRemoteServer?: () => Promise<RemoteServerStatus>;
  updateRemoteConfig?: (cfg: Partial<RemoteServerConfig>) => Promise<RemoteServerStatus>;
  clearRemoteCache?: () => Promise<{ ok: boolean; freedBytes: number; deletedFiles: number }>;
  notifyRemoteJobDone?: (summary?: string) => Promise<void>;
  generateQrDataUrl?: (text: string) => Promise<string>;
  saveQrPng?: (dataUrl: string, fileName?: string) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  startClientTunnel?: (req: ClientTunnelRequest | string, maxPicks?: number) => Promise<{ ok: boolean; status?: RemoteServerStatus; error?: string }>;
  stopClientTunnel?: () => Promise<RemoteServerStatus>;
  copyClientPicksToDrive?: () => Promise<{ ok: boolean; copied: number; destWebViewLink?: string; error?: string }>;
  listClientCoverCandidates?: (req: {
    source: 'local' | 'drive';
    albumDir?: string;
    driveAccountId?: DriveAccountId;
    driveFolderId?: string;
  }) => Promise<{ ok: boolean; items: ClientCoverCandidate[]; error?: string }>;
  getClientCoverThumb?: (req: {
    source: 'local' | 'drive';
    id: string;
    driveAccountId?: DriveAccountId;
    driveFolderId?: string;
  }) => Promise<string | null>;
  pickCustomCoverImage?: () => Promise<string | null>;
  autoPickClientCover?: (req: {
    source: 'local' | 'drive';
    albumName: string;
    albumDir?: string;
    driveAccountId?: DriveAccountId;
    driveFolderId?: string;
  }) => Promise<{ ok: boolean; id?: string; name?: string; method?: 'gemini' | 'fallback'; category?: string; error?: string }>;
  // v1.5.2: Bộ công cụ Pro Ảnh, Video & Âm thanh
  readPhotoExif?: (filePath: string) => Promise<PhotoExifInfo>;
  // v2.2.0: Batch EXIF Header Indexer siêu tốc (128KB header + cache đĩa + stream theo cụm 200 ảnh)
  startExifIndex?: (req: {
    dirPath: string;
    items: Array<{ path: string; sizeBytes: number; mtimeMs: number }>;
    priorityIndex?: number;
  }) => Promise<{ ok: boolean; jobId: number }>;
  cancelExifIndex?: () => Promise<{ ok: boolean }>;
  onExifIndexBatch?: (
    cb: (ev: { jobId: number; dirPath: string; entries: Record<string, PhotoExifInfo>; done: boolean }) => void
  ) => () => void;
  getPhotographers?: () => Promise<PhotographersStoreData>;
  savePhotographers?: (next: PhotographersStoreData) => Promise<PhotographersStoreData>;
  getCullAiCache?: (dirPath: string) => Promise<Record<string, CullAiEntry>>;
  saveCullAiCache?: (
    dirPath: string,
    entries: Record<string, CullAiEntry>
  ) => Promise<{ ok: boolean; count: number; error?: string }>;
  // v1.8.3: Lọc ảnh trực tiếp từ Google Drive & Lọc ảnh khách chọn
  scanDriveForCull?: (accountId: DriveAccountId, folderId: string) => Promise<DriveCullScanResult>;
  getDriveCullPreview?: (
    accountId: DriveAccountId,
    fileId: string,
    thumbnailLink: string | undefined,
    quality: 'thumb' | 'loupe'
  ) => Promise<string | null>;
  copyDrivePickedFiles?: (req: DriveCullCopyRequest) => Promise<DriveCullCopyResult>;
  downloadDrivePickedFiles?: (req: DriveCullDownloadRequest) => Promise<DriveCullDownloadResult>;
  matchLocalClientPicks?: (req: LocalClientPicksMatchRequest) => Promise<LocalClientPicksMatchResult>;
  findLocalClientPickPaths?: (
    sourceDir: string,
    pickNames: string[]
  ) => Promise<{ ok: boolean; matchedPaths: string[]; matchedStems: number; totalRequested: number; missingNames: string[]; error?: string }>;
  // v1.9.1: Photo Mechanic native drag/copy/open & WebGL Color Presets
  startNativeFilesDrag?: (filePaths: string[]) => void;
  copyRealFilesToClipboard?: (filePaths: string[]) => Promise<{ ok: boolean; count: number; error?: string }>;
  openFilesInAdobeApp?: (
    filePaths: string[],
    appKind: 'lightroom' | 'photoshop'
  ) => Promise<{ ok: boolean; appName?: string; count: number; error?: string }>;
  listCullPresets?: () => Promise<CullColorPresetMeta[]>;
  pickAndImportCullPreset?: () => Promise<{ ok: boolean; preset?: CullColorPresetMeta; error?: string }>;
  renameCullPreset?: (id: string, name: string) => Promise<CullColorPresetMeta[]>;
  deleteCullPreset?: (id: string) => Promise<CullColorPresetMeta[]>;
  readCullPresetContent?: (id: string) => Promise<{ ok: boolean; kind?: 'cube' | 'xmp'; content?: string; error?: string }>;
  // v2.0.0: Apple Vision Native AI Batch & XMP Timecode Sync
  analyzeVisionBatch?: (
    items: Array<{
      id: string;
      filePath?: string;
      sidecarJpgPath?: string;
      dataUrl?: string;
      mtimeMs: number;
      orientation?: number;
    }>
  ) => Promise<{ ok: boolean; results: Record<string, CullAiEntry>; error?: string }>;
  /** v2.5.16: Đo góc nghiêng chân trời on-demand cho đúng 1 tấm ảnh đang xem trên Loupe (~20ms). */
  detectHorizonAngle?: (req: { filePath: string; sidecarJpgPath?: string }) => Promise<{ angleDeg: number | null; confidence?: number }>;
  applyCullTimecodeShift?: (req: {
    dirPath: string;
    entries: Array<{ filePath: string; newTakenAtMs: number; originalTakenAtMs: number }>;
    resetToOriginal?: boolean;
  }) => Promise<{ ok: boolean; updated: number; error?: string }>;
  // v2.1.0: Offline Taste Profile Learning
  getTasteProfile?: () => Promise<TasteProfileData>;
  learnTasteFromShow?: (req: { picked: TasteSample[]; skipped: TasteSample[] }) => Promise<TasteProfileData>;
  resetTasteProfile?: () => Promise<TasteProfileData>;
  // v2.3.1: Auto-Save / Restore phiên lọc dở (last-cull-session.json)
  getCullSession?: () => Promise<CullSessionData | null>;
  saveCullSession?: (data: Omit<CullSessionData, 'version' | 'updatedAt'>) => Promise<{ ok: boolean; error?: string }>;
  clearCullSession?: () => Promise<{ ok: boolean }>;
  analyzeLensStats?: (dirPath: string) => Promise<LensStatsResult>;
  detectBlurScores?: (filePaths: string[], threshold?: number) => Promise<BlurScanResult>;
  shiftExifTime?: (filePaths: string[], deltaSeconds: number) => Promise<{ ok: boolean; updated: number; error?: string }>;
  batchRenameWithXmp?: (items: BatchRenameItem[]) => Promise<BatchRenameResult>;
  generateContactSheet?: (req: ContactSheetRequest) => Promise<ContactSheetResult>;
  trimVideoWithLut?: (req: QuickTrimRequest) => Promise<QuickTrimResult>;
  createQuickReel?: (req: QuickReelRequest) => Promise<QuickReelResult>;
  checkAudioClipping?: (filePath: string) => Promise<AudioCheckResult>;
  openInCreativeApp?: (targetPath: string, appId: CreativeAppId) => Promise<{ ok: boolean; error?: string }>;
  pickAudioFile?: () => Promise<string | null>;
  // v1.5.3: Quản trị Studio, Sức khỏe thẻ, Sổ ngoại tuyến, Smart Clean & Nhật ký bàn giao
  listStudioShows?: () => Promise<StudioShowRecord[]>;
  upsertStudioShow?: (input: Partial<StudioShowRecord> & { name: string }) => Promise<StudioShowRecord[]>;
  deleteStudioShow?: (id: string) => Promise<StudioShowRecord[]>;
  checkStudioDeadlines?: () => Promise<{ notified: number }>;
  listCardHealthLogs?: () => Promise<CardHealthRecord[]>;
  recordCardHealth?: (entry: Omit<CardHealthRecord, 'id' | 'recordedAt' | 'warning'>) => Promise<CardHealthRecord>;
  listOfflineCatalog?: () => Promise<OfflineCatalogDrive[]>;
  indexDriveIntoCatalog?: (driveLabel: string, rootDir: string) => Promise<OfflineCatalogDrive[]>;
  searchOfflineCatalog?: (query: string) => Promise<OfflineCatalogSearchHit[]>;
  scanSmartClean?: (rootDir: string) => Promise<SmartCleanResult>;
  compressShowArchive?: (sourceDir: string, outputDir?: string) => Promise<{ ok: boolean; archivePath?: string; archiveBytes?: number; error?: string }>;
  listDeliveryLogs?: (monthYm?: string) => Promise<DeliveryLogRecord[]>;
  addDeliveryLog?: (entry: Omit<DeliveryLogRecord, 'id' | 'timestamp' | 'dateStr'>) => Promise<DeliveryLogRecord>;
  exportDeliveryCsv?: (monthYm?: string) => Promise<{ ok: boolean; filePath?: string; count: number; error?: string }>;
  // v1.5.5: Multi-Album Client Links (tab GỬI KHÁCH)
  listClientLinks?: () => Promise<ClientLinksOverview>;
  createClientLink?: (input: CreateClientLinkInput) => Promise<{ ok: boolean; link?: ClientAlbumLink; error?: string }>;
  updateClientLink?: (token: string, patch: UpdateClientLinkPatch) => Promise<{ ok: boolean; link?: ClientAlbumLink; photoCount?: number; error?: string }>;
  deleteClientLink?: (token: string) => Promise<{ ok: boolean }>;
  collectClientLinkPicks?: (
    token: string,
    mode: 'folder' | 'xmp5' | 'drive'
  ) => Promise<CollectClientPicksResult>;
  startSharedClientTunnel?: (opts?: { customDomain?: string; cloudflareTunnelToken?: string }) => Promise<{
    ok: boolean;
    tunnelOrigin?: string | null;
    error?: string;
  }>;
  stopSharedClientTunnel?: () => Promise<{ ok: boolean }>;
  // v1.5.8: Footer & Nhận diện thương hiệu động theo 3 phân loại (EVENT | WEDDING | OTHER)
  getFooterProfiles?: () => Promise<FooterProfilesMap>;
  saveFooterProfiles?: (profiles: Partial<FooterProfilesMap>) => Promise<FooterProfilesMap>;
  // v1.6.0: Quét khuôn mặt Offline (100% cục bộ)
  listPhotosForFaceScan?: (token: string) => Promise<{ ok: boolean; source: 'local' | 'drive'; driveAccountId?: string; driveFolderId?: string; items: { id: string; name: string }[]; alreadyScannedIds?: string[]; error?: string }>;
  getFaceScanThumb?: (req: { source: 'local' | 'drive'; id: string; driveAccountId?: DriveAccountId; driveFolderId?: string }) => Promise<string | null>;
  saveFaceIndex?: (token: string, records: FaceIndexPhotoRecord[], isCheckpoint?: boolean) => Promise<{ ok: boolean; totalPhotos: number; totalFaces: number }>;
  reportFaceScanProgress?: (token: string, state: { scanning: boolean; done: number; total: number }) => Promise<void>;
  getFaceModelsBaseUrl?: () => Promise<string>;
  // v1.7.0: Cloud 24/7 (Cloudflare Workers + KV) cho album Google Drive
  getCloud247Status?: () => Promise<Cloud247Status>;
  deployCloud247?: (input: Cloud247DeployInput) => Promise<{ ok: boolean; status: Cloud247Status; note?: string; error?: string }>;
  attachCloud247Domain?: (customDomain?: string) => Promise<{ ok: boolean; status: Cloud247Status; error?: string }>;
  disableCloud247?: () => Promise<Cloud247Status>;
  syncCloud247All?: () => Promise<{ synced: number; total: number }>;
  pullCloud247Picks?: () => Promise<{ updated: number }>;
  // v2.5.0: Video Thành Phẩm & Source Gốc trong GỬI KHÁCH (cách ly hoàn toàn phần ảnh)
  listDriveVideoClips?: (
    accountId: DriveAccountId,
    folderId: string
  ) => Promise<{ ok: boolean; clips: ClientSourceClip[]; proxyCount: number; error?: string }>;
  browseDriveForVideos?: (
    accountId: DriveAccountId,
    parentFolderId?: string
  ) => Promise<{
    ok: boolean;
    folders: Array<{ id: string; name: string }>;
    files: Array<{
      id: string;
      name: string;
      sizeBytes: number;
      mimeType: string;
      thumbnailLink?: string;
      width?: number;
      height?: number;
      aspect: VideoAspectMode;
    }>;
    error?: string;
  }>;
  inspectDriveVideoMeta?: (
    accountId: DriveAccountId,
    fileId: string
  ) => Promise<{ ok: boolean; name?: string; width?: number; height?: number; aspect?: VideoAspectMode; error?: string }>;
  generate720pProxies?: (opts: {
    localSourceDir?: string;
    driveAccountId: DriveAccountId;
    driveFolderId: string;
    applyLut?: boolean;
    lutId?: string;
    lutPath?: string;
  }) => Promise<{ ok: boolean; created: number; skipped: number; failed: number; cancelled?: boolean; error?: string }>;
  cancel720pProxies?: () => Promise<{ ok: boolean }>;
  listCustomLuts?: () => Promise<Array<{ id: string; name: string; isBuiltIn: boolean; path: string }>>;
  importCustomLut?: () => Promise<{ ok: boolean; lut?: { id: string; name: string; isBuiltIn: boolean; path: string }; error?: string }>;
  deleteCustomLut?: (lutId: string) => Promise<{ ok: boolean; error?: string }>;
  onVideoProxyProgress?: (cb: (p: { done: number; total: number; currentName: string; phase: string }) => void) => () => void;
  toggleVideoNoteResolved?: (
    token: string,
    noteId: string,
    resolved: boolean
  ) => Promise<{ ok: boolean; notes?: ClientVideoNote[]; error?: string }>;
  // v1.7.6: Tự khởi động app khi mở máy (macOS/Windows Login Items)
  getAutoLaunchStatus?: () => Promise<{ openAtLogin: boolean }>;
  setAutoLaunch?: (enabled: boolean) => Promise<{ ok: boolean; openAtLogin: boolean; error?: string }>;
  executePowerAction: (action: PowerActionType) => Promise<ActionResult>;
}

// ---------------------------------------------------------------------------
// v1.8: Lọc ảnh RAW siêu nhẹ & Xuất .xmp chuẩn Adobe Lightroom
// ---------------------------------------------------------------------------