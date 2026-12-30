import type { DriveAccountId } from "./drive";
// Domain types: Telegram, Mobile Remote, Pro Tools, Studio Manager

export interface TelegramConfig {
  enabled: boolean;
  botToken: string;
  chatId: string;
}

export interface TelegramSendResult {
  ok: boolean;
  error?: string;
}

// ---------------------------------------------------------------------------
// v1.5.0: Remote & Lọc ảnh RAW từ xa (LAN / Tailscale / Client Pick Mode)
// ---------------------------------------------------------------------------

export interface RemoteServerConfig {
  port: number;
  pin: string;
  rootDir: string;
  /** Tự tắt server sau N phút không hoạt động (0 = không tự tắt). */
  inactivityMinutes: number;
  /** Khi job hoàn tất, tự gửi Telegram và tắt giữ thức để Mac nghỉ. */
  autoSleep: boolean;
  /** v1.7.6: Tự động bật Remote server (port 3847) ngay khi mở app TAHY MEDIA (mặc định true). */
  autoStartRemote?: boolean;
  /** Tự động bật Local Tunnel khi mở app để các link SSD sẵn sàng ngay (mặc định true). */
  autoStartTunnel?: boolean;
  /** v1.5.2: Công tắc bật/tắt Watermark mảnh TAHY MEDIA đồng bộ Mac <-> Mobile (Giao nóng & Link Khách). */
  watermarkEnabled?: boolean;
  /** v1.5.3: Giới hạn số ảnh khách chọn (0 = không giới hạn). */
  clientMaxPicks?: number;
  /** v1.5.4: Mã PIN riêng cho trang Khách chọn (tách biệt PIN chủ máy). */
  clientPinEnabled?: boolean;
  clientPin?: string;
  clientSource?: 'local' | 'drive';
  clientDriveAccountId?: string;
  clientDriveFolderId?: string;
  clientDriveFolderName?: string;
  /** Cho phép khách tải ảnh gốc 100% (mặc định false). */
  clientAllowDownload?: boolean;
  /** Tên miền riêng & Cloudflare Tunnel Token (để trống = dùng Quick Tunnel miễn phí). */
  customDomain?: string;
  cloudflareTunnelToken?: string;
  /** Ảnh bìa (Hero Cover) cho trang Khách chọn (rỗng = tự chọn thông minh / ảnh đầu tiên). */
  clientCoverPhotoPath?: string;
  /** Tên Album hiển thị trên Hero Cover & Header trang Khách (tự lấy theo tên thư mục, cho sửa tay). */
  clientAlbumTitle?: string;
  /** Gemini API Key tùy chọn cho tính năng AI tự chọn ảnh bìa theo loại tiệc. */
  geminiApiKey?: string;
}

export interface ClientTunnelRequest {
  source: 'local' | 'drive';
  albumDir?: string;
  driveAccountId?: DriveAccountId;
  driveFolderId?: string;
  driveFolderName?: string;
  maxPicks?: number;
  clientPinEnabled?: boolean;
  clientPin?: string;
  clientAllowDownload?: boolean;
  customDomain?: string;
  cloudflareTunnelToken?: string;
  clientCoverPhotoPath?: string;
  clientAlbumTitle?: string;
}

export interface ClientCoverCandidate {
  id: string;
  name: string;
  rating?: number;
  thumbDataUrl?: string;
}

export interface RemoteServerStatus extends RemoteServerConfig {
  running: boolean;
  watermarkEnabled: boolean;
  clientMaxPicks: number;
  clientPinEnabled: boolean;
  clientPin: string;
  clientAllowDownload: boolean;
  customDomain: string;
  cloudflareTunnelToken: string;
  clientCoverPhotoPath: string;
  clientAlbumTitle: string;
  geminiApiKey: string;
  clientSource: 'local' | 'drive';
  clientDriveAccountId: string;
  clientDriveFolderId: string;
  clientDriveFolderName: string;
  lanUrl: string | null;
  tailscaleUrl: string | null;
  clientUrl: string | null;
  tailscaleClientUrl: string | null;
  /** v1.5.2: Link Cloudflare Quick Tunnel công khai cho Khách tự chọn từ xa. */
  clientTunnelRunning: boolean;
  clientAlbumDir: string;
  clientPublicUrl: string | null;
  clientPublicQr: string | null;
  lanQr: string | null;
  tailscaleQr: string | null;
  clientQr: string | null;
  clientPicks: string[];
}

// ---------------------------------------------------------------------------
// v1.5.2: Bộ công cụ Pro Ảnh, Video & Âm thanh
// ---------------------------------------------------------------------------

export interface BatchRenameItem {
  oldPath: string;
  newName: string;
}

export interface BatchRenameResult {
  ok: boolean;
  renamed: number;
  xmpRenamed: number;
  error?: string;
}

export interface ContactSheetRequest {
  filePaths: string[];
  outputDir: string;
  title?: string;
  grid?: '4x5' | '5x6';
  format?: 'pdf' | 'jpg';
}

export interface ContactSheetResult {
  ok: boolean;
  outputPaths: string[];
  error?: string;
}

export interface QuickTrimRequest {
  videoPath: string;
  startSec: number;
  endSec: number;
  lutPath?: string;
  outputDir?: string;
}

export interface QuickTrimResult {
  ok: boolean;
  outputPath?: string;
  error?: string;
}

export interface QuickReelRequest {
  imagePaths: string[];
  audioPath?: string;
  outputDir: string;
  secondsPerPhoto?: number;
}

export interface QuickReelResult {
  ok: boolean;
  outputPath?: string;
  error?: string;
}

export interface AudioCheckResult {
  ok: boolean;
  durationSec?: number;
  sampleRate?: number;
  maxVolumeDb?: number;
  meanVolumeDb?: number;
  isClipping?: boolean;
  isSilent?: boolean;
  summary?: string;
  error?: string;
}

export type CreativeAppId = 'lightroom' | 'photoshop' | 'premiere' | 'davinci';

// ---------------------------------------------------------------------------
// v1.5.3: Quản trị Studio, Sức khỏe thẻ, Sổ ngoại tuyến, Smart Clean & Nhật ký
// ---------------------------------------------------------------------------

export interface ShowCameraSummary {
  camName: string;
  files: number;
  bytes: number;
  durationSec?: number;
}

export interface StudioShowRecord {
  id: string;
  name: string;
  monthYm: string;
  drive1Path: string;
  drive2Path: string;
  driveLink: string;
  driveAccount: string;
  deadlineDate: string;
  lastReminderDate?: string;
  totalBytes: number;
  status: {
    drive1: boolean;
    drive2: boolean;
    drive: boolean;
    culled: boolean;
    delivered: boolean;
  };
  cameras: ShowCameraSummary[];
  updatedAt: number;
}

export interface CardHealthRecord {
  id: string;
  cardLabel: string;
  showName: string;
  totalFiles: number;
  totalBytes: number;
  avgSpeedMBs: number;
  corruptFiles: number;
  recordedAt: number;
  warning?: string;
}

export interface OfflineCatalogDrive {
  driveLabel: string;
  rootPath: string;
  indexedAt: number;
  shows: {
    name: string;
    path: string;
    totalFiles: number;
    totalBytes: number;
    driveLink: string;
    driveAccount: string;
  }[];
}

export interface OfflineCatalogSearchHit {
  driveLabel: string;
  showName: string;
  showPath: string;
  totalFiles: number;
  totalBytes: number;
  driveLink: string;
  driveAccount: string;
  indexedAt: number;
}

export interface SmartCleanResult {
  ok: boolean;
  duplicates: { keepPath: string; extraPaths: string[]; sizeBytes: number }[];
  backedUpShows: { name: string; path: string; sizeBytes: number; driveLink: string }[];
  reclaimableBytes: number;
  error?: string;
}

export interface DeliveryLogRecord {
  id: string;
  timestamp: number;
  dateStr: string;
  showName: string;
  totalBytes: number;
  driveAccount: string;
  driveLink: string;
  note?: string;
}

// ---------------------------------------------------------------------------
// v1.5.5: Multi-Album Client Links (Tab GỬI KHÁCH + 1 Cloudflare Tunnel chung)
// ---------------------------------------------------------------------------
