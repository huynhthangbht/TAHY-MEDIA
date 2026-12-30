// Domain types: RAW Culling, EXIF, AI Vision, Taste Profile, Drive Cull, Color Sync
import type { DriveAccountId } from "./drive";


export type CullLabelColor = 'Red' | 'Yellow' | 'Green' | 'Blue' | 'Purple';
export type CullFlag = 'none' | 'pick' | 'reject';

export interface CullMeta {
  rating: number;
  label: CullLabelColor | null;
  flag: CullFlag;
  takenAtOverrideMs?: number;
}

export interface CullItem extends CullMeta {
  path: string;
  name: string;
  ext: string;
  isRaw: boolean;
  sizeBytes: number;
  mtimeMs: number;
  sidecarJpgPath?: string;
  hasXmp: boolean;
  orientation?: number;
  /** Thời gian chụp thực tế (ms) từ EXIF DateTimeOriginal hoặc đã đồng bộ Timecode. */
  takenAtMs?: number;
  /** Thời gian chụp gốc ban đầu (ms) để hỗ trợ Hoàn tác về giờ gốc. */
  originalTakenAtMs?: number;
  /** Lưu giờ đã chỉnh vào cull-meta khi đồng bộ Timecode. */
  takenAtOverrideMs?: number;
}

export interface CullScanResult {
  ok: boolean;
  dirPath: string;
  items: CullItem[];
  error?: string;
}

export interface CullPreviewRequest {
  filePath: string;
  sidecarJpgPath?: string;
  quality: 'thumb' | 'loupe';
  /** v2.1.1: Xóa cache hỏng & trích xuất lại (kèm fallback sips/qlmanage trên macOS). */
  forceRegenerate?: boolean;
}

export interface CullSaveXmpEntry extends CullMeta {
  filePath: string;
}

export interface CullSaveXmpRequest {
  dirPath: string;
  entries: CullSaveXmpEntry[];
  writeXmp: boolean;
}

export interface CullSaveXmpResult {
  ok: boolean;
  updatedCount: number;
  xmpWritten: number;
  message?: string;
  error?: string;
}

export interface CullCopySelectsRequest {
  sourceDir: string;
  destDir?: string;
  filePaths: string[];
}

export interface CullCopySelectsResult {
  ok: boolean;
  copiedCount: number;
  destDir: string;
  message?: string;
  error?: string;
}

// ---------------------------------------------------------------------------
// v1.9: Sony S-Log3 / S-Gamut3.Cine Delog LUT (.cube) & Proxy MP4 nhẹ
// ---------------------------------------------------------------------------


export interface PhotoExifInfo {
  ok: boolean;
  iso?: number;
  aperture?: string;
  shutter?: string;
  focalLength?: string;
  camera?: string;
  lens?: string;
  shotTimeMs?: number;
  shotDateLabel?: string;
  whiteBalance?: string;
  flash?: string;
  exposureBias?: string;
  exposureProgram?: string;
  serialNumber?: string;
  artist?: string;
  copyright?: string;
  width?: number;
  height?: number;
  sizeBytes?: number;
  hasXmp?: boolean;
  /** v2.3.3: Điểm lấy nét AF Sony (Tag 0x2027 FocusLocation đã xoay đúng EXIF Orientation, 0..1). */
  focusPoint?: { u: number; v: number } | null;
}

export interface PhotographerProfile {
  id: string;
  name: string;
  serials: string[];
  prefixes: string[];
}

export interface PhotographersStoreData {
  photographers: PhotographerProfile[];
  folderOverrides: Record<string, string>;
  serialOverrides: Record<string, string>;
  fileOverrides: Record<string, string>;
}

export interface LensStatsResult {
  ok: boolean;
  totalScanned: number;
  byLens: { name: string; count: number }[];
  byFocal: { name: string; count: number }[];
  byCamera: { name: string; count: number }[];
}

export interface BlurScanResult {
  ok: boolean;
  scores: Record<string, { score: number; isBlurry: boolean }>;
  blurryCount: number;
  totalScanned: number;
}


// v1.9.0: AI Auto Lọc & Phân loại chuẩn Studio 100% offline (MediaPipe FaceLandmarker + EfficientDet Person)
export type AiPersonCategory = 'decor' | 'solo' | 'couple' | 'group';
export type AiExposureIssue = 'none' | 'underexposed' | 'overexposed';
export type AiSharpnessSensitivity = 'light' | 'medium' | 'strict';
export type AiBlurType = 'none' | 'out_of_focus' | 'backdrop_focus' | 'motion_blur';

export interface CullAiOverlayBox {
  kind: 'primary_face' | 'primary_person' | 'bg_ignored';
  /** Tọa độ % (0..100) trên ảnh chuẩn hóa orientation */
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  sharpness?: number;
  eyesClosed?: boolean;
}

export interface CullAiFaceDetail {
  /** Tọa độ chuẩn hóa 0..1 gốc trên-trái (đã quy đổi từ Vision) */
  x: number;
  y: number;
  w: number;
  h: number;
  quality: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  leftEAR: number;
  rightEAR: number;
  minEAR: number;
  sharpness: number;
  avgLuma: number;
  clippedWhitePct: number;
  isPrimary: boolean;
  /** Vector đặc trưng 64-dim từ VNGenerateImageFeaturePrintRequest để gom Nhân vật chính */
  feature?: number[];
}

export interface CullAiEntry {
  mtimeMs: number;
  personCategory: AiPersonCategory;
  faceCount: number;
  /** Tổng số chủ thể chính (gồm cả người quay lưng/toàn thân từ VNDetectHumanRectanglesRequest). */
  personCount?: number;
  /** Số người mờ ở hậu cảnh đã tự động loại khi đếm chủ thể chính. */
  bgPersonCount?: number;
  /** Điểm độ sắc nét chuẩn hóa trên mặt/mắt chủ thể chính (Tenengrad + Laplacian, cao hơn = nét hơn). */
  sharpnessScore: number;
  /** Độ nét vùng nền/backdrop ngoài hộp người (dùng bắt lỗi nét nhầm backdrop). */
  backgroundSharpness?: number;
  /** Phân loại lỗi mờ: none | out_of_focus | backdrop_focus | motion_blur */
  blurType?: AiBlurType;
  hasClosedEyes: boolean;
  closedEyeCount: number;
  /** Điểm blink (0..1) hoặc EAR từng mặt chính để lọc động theo mức nhạy & Burst Baseline. */
  blinkScores?: number[];
  /** Tỷ lệ mở mắt EAR từng mặt chính trực diện (dùng Burst Relative Comparison cho mắt 1 mí). */
  faceEARs?: number[];
  /** Điểm chất lượng khuôn mặt từ VNDetectFaceCaptureQualityRequest (0..1). */
  faceCaptureQuality?: number;
  exposureIssue: AiExposureIssue;
  avgLuma: number;
  clippedWhitePct: number;
  /** Điểm tổng hợp (0..100) dùng chọn Top 1 / Top 2 đẹp nhất trong cụm. */
  qualityScore: number;
  /** Độ nét riêng của từng khuôn mặt chính (cùng thứ tự lớn -> nhỏ). */
  faceSharpness?: number[];
  /** Chi tiết từng khuôn mặt phát hiện bởi Apple Vision Native (crop chuẩn + điểm + feature). */
  faceDetails?: CullAiFaceDetail[];
  /** Vector đặc trưng 64-dim toàn ảnh từ VNGenerateImageFeaturePrintRequest để gom cụm Smart Stack. */
  imageFeature?: number[];
  /** Khung overlay trực quan cho nút `👁 Khung AI`. */
  overlayBoxes?: CullAiOverlayBox[];
  /** v2.3.1: Điểm số thô lưu trên RAM/cache để lọc lại tức thì (<0.3s) không cần quét AI lại. */
  rawScores?: CullAiRawScores;
  /** v2.5.15: Góc nghiêng chân trời phát hiện bởi VNDetectHorizonRequest (chỉ xuất khi 0.4° <= |angle| <= 8.0° và độ tin cậy cao). */
  horizonAngleDeg?: number;
  horizonConfidence?: number;
}

export interface CullAiRawScores {
  eyeSharpness: number;
  blinkScore: number;
  headYaw: number;
  exposureScore: number;
  groupRankScore: number;
}

export interface InstantAiFilterSettings {
  /** Độ nhạy Out nét: 0 (Thoáng) .. 100 (Chặt), mặc định 50 */
  blurSensitivity: number;
  /** Độ nhạy Nhắm mắt: 0 (Thoáng) .. 100 (Chặt), mặc định 50 */
  blinkSensitivity: number;
  /** Tỉ lệ giữ Ảnh đẹp: 5 .. 100 (%), mặc định 100 */
  keepRatioPct: number;
  /** v2.4.0: Giới hạn số khuôn mặt lớn nhất kiểm tra nhắm mắt (2 | 4 | 6 | 0 = tất cả). Mặc định 4. */
  maxBlinkFaces?: 0 | 2 | 4 | 6;
}

export interface CullSessionData {
  version: number;
  dirPath: string;
  folderName: string;
  activePhotoId: string;
  activeIndex: number;
  totalPhotos: number;
  aiFilterSettings?: InstantAiFilterSettings;
  updatedAt: number;
}

export interface CullAiCacheData {
  version: number;
  dirPath: string;
  updatedAt: number;
  entries: Record<string, CullAiEntry>;
}

export interface TasteSample {
  imageFeature?: number[];
  faceCaptureQuality: number;
  sharpnessScore: number;
  avgLuma: number;
  personCount: number;
}

export interface TasteProfileData {
  version: number;
  learnedShows: number;
  totalPicked: number;
  totalSkipped: number;
  pickedCentroid: number[];
  skippedCentroid: number[];
  avgFaceQuality: number;
  avgSharpness: number;
  avgLuma: number;
  avgPersonCount: number;
  updatedAt: number;
}

// v1.8.3: Lọc ảnh trực tiếp từ Google Drive & Lọc ảnh khách chọn
export interface DriveCullItem {
  id: string;
  name: string;
  ext: string;
  sizeBytes: number;
  mtimeMs: number;
  isRaw: boolean;
  thumbnailLink?: string;
  exif?: PhotoExifInfo;
}

export interface DriveCullScanResult {
  ok: boolean;
  folderId: string;
  folderName: string;
  webViewLink?: string;
  items: DriveCullItem[];
  error?: string;
}

export interface DriveCullCopyRequest {
  accountId: DriveAccountId;
  sourceFolderId: string;
  sourceFolderName?: string;
  sourceLabel?: string;
  destParentFolderId?: string;
  destParentName?: string;
  destSubfolderName?: string;
  fileIds: string[];
  taskLabel?: string;
}

export interface DriveCullCopyResult {
  ok: boolean;
  copied: number;
  failed: number;
  total: number;
  destFolderId?: string;
  destFolderName?: string;
  webViewLink?: string;
  errors?: string[];
  error?: string;
}

export interface DriveCullDownloadRequest {
  accountId: DriveAccountId;
  sourceFolderName?: string;
  sourceLabel?: string;
  destDir: string;
  files: Array<{ id: string; name: string; sizeBytes?: number }>;
  taskLabel?: string;
}

export interface DriveCullDownloadResult {
  ok: boolean;
  downloaded: number;
  skipped: number;
  failed: number;
  total: number;
  totalBytes: number;
  destDir: string;
  errors?: string[];
  error?: string;
}

export interface LocalClientPicksMatchRequest {
  sourceDir: string;
  pickNames: string[];
  /** Thư mục đích tùy chọn trên SSD/Máy Mac (bỏ trống = tạo thư mục con ngay trong sourceDir). */
  destBaseDir?: string;
  destSubfolderName?: string;
}

export interface LocalClientPicksMatchResult {
  ok: boolean;
  matchedFiles: number;
  matchedStems: number;
  totalRequested: number;
  missingNames: string[];
  destDir: string;
  error?: string;
}

export interface CullColorPresetMeta {
  id: string;
  name: string;
  kind: 'cube' | 'xmp';
  fileName: string;
  createdAt: number;
}

// === v2.3.0: AI Đồng Bộ Màu .xmp Thông Minh (cách ly hoàn toàn) ===
export type ColorSyncSceneType = 'outdoor' | 'indoor_warm' | 'flash' | 'stage_led' | 'backlit';

export interface ColorSyncAnalyzeInputItem {
  path: string;
  name: string;
  sidecarJpgPath?: string;
  iso?: number;
  aperture?: string;
  shutter?: string;
  flash?: string;
  shotTimeMs?: number;
  faceBox?: { x: number; y: number; w: number; h: number } | null;
  sharpnessScore?: number;
  hasClosedEyes?: boolean;
}

export interface ColorSyncAnalyzeRequest {
  dirPath: string;
  items: ColorSyncAnalyzeInputItem[];
}

export interface ColorSyncPhotoMetrics {
  path: string;
  name: string;
  meanLuma: number;
  faceLuma: number | null;
  p5: number;
  p50: number;
  p95: number;
  highlightClipPct: number;
  shadowCrushPct: number;
  avgA: number;
  avgB: number;
  bgFaceColorDiff: number;
  ev: number | null;
  iso?: number;
  hasFlash: boolean;
  shotTimeMs: number;
  sceneType: ColorSyncSceneType;
  hasXmp: boolean;
  hasDevelopXmp: boolean;
  sharpnessScore?: number;
  hasClosedEyes?: boolean;
}

export interface ColorSyncGroup {
  id: string;
  name: string;
  sceneType: ColorSyncSceneType;
  photoPaths: string[];
  anchorPaths: string[];
  avgLuma: number;
  avgTempTintHint: string;
}

export interface ColorSyncAnalyzeResult {
  ok: boolean;
  dirPath: string;
  groups: ColorSyncGroup[];
  metricsByPath: Record<string, ColorSyncPhotoMetrics>;
  error?: string;
}

export interface ColorSyncApplyRequest {
  dirPath: string;
  groups: ColorSyncGroup[];
  metricsByPath: Record<string, ColorSyncPhotoMetrics>;
  markOutliersRed?: boolean;
}

export interface ColorSyncOutlierEntry {
  path: string;
  outlierScore: number;
  reasons: string[];
  deltaEV: number;
  deltaTemp: number;
  deltaTint: number;
}

export interface ColorSyncApplyResult {
  ok: boolean;
  syncedCount: number;
  skippedGroups: number;
  backupId?: string;
  reviewOutliers: ColorSyncOutlierEntry[];
  error?: string;
}

export interface ColorSyncUndoResult {
  ok: boolean;
  restored: number;
  removed: number;
  error?: string;
}

export interface XmpSceneTasteBias {
  biasEV: number;
  biasTemp: number;
  biasTint: number;
  samples: number;
}

export interface XmpTasteProfileData {
  version: 1;
  showsLearned: number;
  editedPhotosLearned: number;
  updatedAt: number;
  byScene: Record<ColorSyncSceneType, XmpSceneTasteBias>;
}

export interface ColorSyncLearnResult {
  ok: boolean;
  editedCount: number;
  profile: XmpTasteProfileData;
  message?: string;
  error?: string;
}

export interface QuickXmpDevelopParams {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  temperature: number;
  tint: number;
  saturation: number;
}

