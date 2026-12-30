// Domain types: Google Drive Auth, Transfer, Compress, Conflicts, Queue

/** v1.7: hỗ trợ đăng nhập KHÔNG GIỚI HẠN tài khoản Google Drive song song ('primary', 'secondary', 'acct-...'). */
export type DriveAccountId = string;

export interface DriveAccountProfile {
  id: DriveAccountId;
  label: string;
  createdAt: number;
}

/** drive.file = cơ bản (không cảnh báo Google); drive = toàn quyền (tải link chia sẻ & sao lưu Drive↔Drive). */
export type DriveAuthScope = 'drive.file' | 'drive';

export interface DriveAuthStatus {
  hasCredentials: boolean;
  signedIn: boolean;
  accountId?: DriveAccountId;
  label?: string;
  scope?: DriveAuthScope;
  /** built-in = cấu hình Google nhúng sẵn trong app; custom = credentials.json tự nạp (nâng cao). */
  clientSource?: 'built-in' | 'custom' | 'none';
  email?: string;
  displayName?: string;
  quotaLimitBytes?: number;
  quotaUsageBytes?: number;
  error?: string;
}

/** Trình duyệt dùng để mở trang đăng nhập Google. id 'system' = mặc định của máy. */
export interface BrowserOption {
  id: string;
  name: string;
  path?: string;
}

export interface DriveRemoteFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  modifiedTime: string;
  isFolder: boolean;
  /** v2.5.15: Link thumbnail ảnh/video từ Google Drive để hiển thị chế độ Lưới */
  thumbnailLink?: string;
  /** v2.5.16: Thời lượng video (giây) từ Google Drive videoMediaMetadata */
  durationSec?: number;
  /** v2.5.18: Google Drive Shortcut (application/vnd.google-apps.shortcut) */
  isShortcut?: boolean;
  shortcutTargetId?: string;
  /** v2.5.9: Quyền thêm file/thư mục con (false = chỉ có quyền Xem trên thư mục được chia sẻ) */
  canAddChildren?: boolean;
  /** v2.5.22: Trạng thái Đánh dấu sao trên Google Drive */
  starred?: boolean;
}

export interface DriveFolderCheckResult {
  ok: boolean;
  folderId?: string;
  folderName?: string;
  canEdit: boolean;
  webViewLink?: string;
  files: DriveRemoteFile[];
  error?: string;
  /** v1.4: app chưa được cấp quyền vào thư mục này (drive.file) — cần chọn 1 lần bằng Google Picker. */
  needsPick?: boolean;
}

/** Kết quả chọn thư mục Google Drive bằng Google Picker. */
export interface DrivePickResult {
  ok: boolean;
  folderId?: string;
  folderName?: string;
  cancelled?: boolean;
  error?: string;
}

export interface DriveUploadItem {
  localPath: string;
  remoteName: string;
  relativeSubdir?: string; // e.g. "DCIM/100MSDCF" for loose files
}

export type DriveCompressPreset = 'photo-4k' | 'photo-2k' | 'photo-orig' | 'photo-video' | 'archive';

export interface DriveUploadCompressConfig {
  enabled: boolean;
  preset: Exclude<DriveCompressPreset, 'archive'>;
  /** Giới hạn cạnh dài ảnh (px). 0 = giữ nguyên 100% độ phân giải pixel gốc. */
  maxPhotoPx: number;
  /** Chất lượng JPEG (1..100), vd 82 / 80 / 78. */
  photoQuality: number;
  /** Có nén cả video sang MP4 H.264 1080p hay không. */
  compressVideo: boolean;
  /** Tự đổi file RAW (.ARW/.CR3/.NEF...) sang .jpg khi nén. */
  convertRawToJpg: boolean;
}

export type DriveConflictAction = 'replace' | 'keep-both' | 'skip' | 'cancel';

export interface DriveConflictItem {
  key: string;
  name: string;
  isFolder: boolean;
  relativePath?: string;
  existingId: string;
  existingSizeBytes?: number;
}

export interface DriveConflictResolution {
  defaultAction?: DriveConflictAction;
  perKey?: Record<string, DriveConflictAction>;
}

export interface DriveConflictCheckResult {
  ok: boolean;
  conflicts: DriveConflictItem[];
  error?: string;
}

export interface DriveUploadRequest {
  accountId?: DriveAccountId;
  jobId?: string;
  parentFolderId: string;
  folderName?: string;
  createProjectSubfolder?: string;
  items: DriveUploadItem[];
  cleanupArchivePaths?: string[];
  checkpointId?: string;
  /** v2.5.10: Cấu hình nén thật từng file ảnh/RAW/video trong thư mục tạm trước khi đẩy lên Google Drive. */
  compressConfig?: DriveUploadCompressConfig;
  /** v2.5.11: Cách xử lý khi trùng tên file / thư mục trên Google Drive */
  conflictResolution?: DriveConflictResolution;
  /** v1.8.2: Metadata cho báo cáo Telegram chi tiết */
  taskLabel?: string;
  origin?: 'desktop' | 'mobile';
  sourceLabel?: string;
  destLabel?: string;
  skipAutoTelegram?: boolean;
}

/** v1.4.3: Checkpoint phiên upload chưa hoàn tất (lưu ở userData/upload-sessions.json để Resume sau khi tắt máy/rớt mạng). */
export interface PendingUploadCheckpoint {
  id: string;
  accountId: DriveAccountId;
  parentFolderId: string;
  folderName?: string;
  createProjectSubfolder?: string;
  items: DriveUploadItem[];
  compressConfig?: DriveUploadCompressConfig;
  totalBytes: number;
  uploadedBytes: number;
  completedCount: number;
  totalCount: number;
  updatedAt: number;
}

export interface DriveUploadProgressEvent {
  jobId?: string;
  status: 'preparing' | 'uploading' | 'paused' | 'completed' | 'cancelled' | 'error';
  currentFile: string;
  filesUploaded: number;
  totalFiles: number;
  bytesUploaded: number;
  totalBytes: number;
  percent: number;
  speedMBs: number;
  error?: string;
}

export interface DriveUploadSummary {
  success: boolean;
  targetFolderId: string;
  webViewLink?: string;
  filesUploaded: number;
  totalFiles: number;
  totalBytes: number;
  /** File đã có sẵn trên Drive (cùng tên + MD5) nên không up lại. */
  dedupedFiles?: number;
  error?: string;
}

// ---------------------------------------------------------------------------
// v1.6: Tải từ link Google Drive bất kỳ (không nén) & Drive↔Drive (0 tốn ổ cứng)
// ---------------------------------------------------------------------------

export interface DriveLinkInspectRequest {
  urlOrId: string;
  /** Tài khoản dùng để kiểm tra; bỏ trống = primary (hoặc thử API key công khai nếu chưa đăng nhập). */
  accountId?: DriveAccountId;
}

export interface DriveLinkInspectResult {
  ok: boolean;
  id?: string;
  name?: string;
  isFolder?: boolean;
  mimeType?: string;
  totalFiles?: number;
  totalBytes?: number;
  /** Số file Google Docs/Sheets/Slides không có dung lượng nhị phân. */
  googleDocsCount?: number;
  /** Danh sách preview (tối đa 200 mục đầu). */
  files: DriveRemoteFile[];
  /** Có cắt bớt khi quét thư mục quá lớn. */
  truncated?: boolean;
  /** Nguồn xác thực đã dùng thành công. */
  authUsed?: 'oauth' | 'api-key';
  webViewLink?: string;
  needsFullScope?: boolean;
  error?: string;
}

export interface DriveDownloadRequest {
  jobId?: string;
  urlOrId: string;
  destDir: string;
  /** Tài khoản dùng để tải; bỏ trống = thử primary, nếu chưa đăng nhập thì tải link công khai qua HTTP. */
  accountId?: DriveAccountId;
  /** true (mặc định) = tạo thư mục con theo tên thư mục Drive gốc khi tải cả thư mục. */
  createRootSubfolder?: boolean;
  /** v2.5.11: Cách xử lý khi trùng tên file / thư mục trên Google Drive đích */
  conflictResolution?: DriveConflictResolution;
  /** v1.8.2: Metadata cho báo cáo Telegram chi tiết */
  taskLabel?: string;
  origin?: 'desktop' | 'mobile';
  sourceLabel?: string;
  destLabel?: string;
  skipAutoTelegram?: boolean;
}

export interface DriveToDriveCopyRequest {
  jobId?: string;
  /** Link hoặc ID file/thư mục nguồn. */
  sourceUrlOrId: string;
  sourceAccountId: DriveAccountId;
  /** Link hoặc ID thư mục đích. */
  destFolderUrlOrId: string;
  destAccountId: DriveAccountId;
  /** true (mặc định) = tạo thư mục con trùng tên thư mục nguồn trong thư mục đích. */
  createRootSubfolder?: boolean;
  /** v2.5.11: Cách xử lý khi trùng tên file / thư mục trên Google Drive đích */
  conflictResolution?: DriveConflictResolution;
  /** v1.8.2: Metadata cho báo cáo Telegram chi tiết */
  taskLabel?: string;
  origin?: 'desktop' | 'mobile';
  sourceLabel?: string;
  destLabel?: string;
  skipAutoTelegram?: boolean;
}

export type DriveTransferMode = 'download' | 'drive-copy' | 'drive-stream';

export interface DriveTransferProgressEvent {
  jobId?: string;
  kind: 'download' | 'drive-to-drive';
  status: 'preparing' | 'running' | 'completed' | 'cancelled' | 'error';
  mode?: DriveTransferMode;
  currentFile: string;
  filesDone: number;
  totalFiles: number;
  bytesDone: number;
  totalBytes: number;
  percent: number;
  speedMBs: number;
  error?: string;
}

export interface DriveTransferSummary {
  success: boolean;
  kind: 'download' | 'drive-to-drive';
  filesDone: number;
  totalFiles: number;
  totalBytes: number;
  skippedFiles: number;
  failedFiles: number;
  /** Số file copy trực tiếp trên máy chủ Google (0 byte qua máy tính). */
  serverCopiedFiles?: number;
  /** Số file truyền qua RAM stream giữa 2 tài khoản (0 byte ghi xuống ổ cứng). */
  streamCopiedFiles?: number;
  /** File Google Docs/Sheets/Slides bỏ qua vì không phải file nhị phân gốc. */
  skippedGoogleDocs?: number;
  destPathOrLink?: string;
  errors?: string[];
  error?: string;
}

// ---------------------------------------------------------------------------
// v1.7: Share link mở quyền xem trực tiếp trong app
// ---------------------------------------------------------------------------

export type DriveShareMode = 'anyone-reader' | 'anyone-writer' | 'email-reader' | 'email-writer' | 'revoke-anyone';

export interface DriveShareRequest {
  urlOrId: string;
  accountId?: DriveAccountId;
  mode: DriveShareMode;
  email?: string;
  sendNotification?: boolean;
}

export interface DriveShareResult {
  ok: boolean;
  fileId?: string;
  name?: string;
  webViewLink?: string;
  permissionId?: string;
  mode?: DriveShareMode;
  message?: string;
  error?: string;
}

// ---------------------------------------------------------------------------
// Báo cáo sao lưu (4 ô Thẻ / Ổ 1 / Ổ 2 / Drive)
// ---------------------------------------------------------------------------

export interface DriveListFoldersResult {
  ok: boolean;
  parentId: string;
  parentName?: string;
  folders: DriveRemoteFile[];
  error?: string;
}

export interface DriveCreateFolderResult {
  ok: boolean;
  folder?: DriveRemoteFile;
  webViewLink?: string;
  error?: string;
}


// === v2.5.9: Bảng Hàng đợi từng file Google Drive (Upload / Download / Drive↔Drive) ===
export type DriveQueueDirection = 'upload' | 'download' | 'drive-to-drive';
export type DriveQueueItemStatus = 'running' | 'queued' | 'completed' | 'error' | 'cancelled';

export interface DriveQueueFileItem {
  id: string;
  jobId: string;
  direction: DriveQueueDirection;
  name: string;
  sourcePath: string;
  destPath: string;
  doneBytes: number;
  totalBytes: number;
  percent: number;
  speedMBs: number;
  status: DriveQueueItemStatus;
  error?: string;
  canRetry?: boolean;
  /** v2.5.10: Minh bạch dung lượng gốc -> dung lượng đã nén trên từng dòng Hàng đợi */
  originalBytes?: number;
  compressedBytes?: number;
  compressStage?: 'compressing' | 'compressed';
}

export interface DriveQueueSnapshot {
  items: DriveQueueFileItem[];
  runningCount: number;
  queuedCount: number;
  completedCount: number;
  errorCount: number;
  totalDoneBytes: number;
  totalBytes: number;
  overallPercent: number;
  overallSpeedMBs: number;
  etaSeconds: number;
  paused: boolean;
  maxConcurrency: number;
  updatedAt: number;
}

