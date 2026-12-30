// Domain types: Client Links, Footer Profiles, Face Index, Cloud 24/7, Video Delivery
import type { DriveAccountId } from "./drive";


export interface ClientPickedFile {
  id: string;
  name: string;
}

export type ClientAlbumCategory = 'event' | 'wedding' | 'other';

export interface FooterContactProfile {
  brandName: string;
  hotline: string;
  website: string;
  facebook: string;
  youtube: string;
  tiktok: string;
  zalo: string;
}

export interface FooterProfilesMap {
  event: FooterContactProfile;
  wedding: FooterContactProfile;
  other: FooterContactProfile;
}

export interface FaceIndexPhotoRecord {
  id: string;
  descriptors: number[][];
}

export interface FaceSearchMatch {
  id: string;
  distance: number;
}

export interface CoverPositionCoords {
  x: number;
  y: number;
}

export type CoverPositionValue = 'top' | 'center' | 'bottom' | CoverPositionCoords;

export interface ClientAlbumLink {
  token: string;
  /** Đường dẫn gọn đẹp: https://album.tahymedia.com/<slug> */
  slug?: string;
  title: string;
  category: ClientAlbumCategory;
  sourceType: 'ssd' | 'drive';
  albumDir?: string;
  driveAccountId?: DriveAccountId;
  driveFolderId?: string;
  driveFolderPath?: string;
  coverPhoto?: string;
  coverPosition?: CoverPositionValue;
  /** Data URL PNG/WebP/SVG (cạnh dài tối đa 512px, giữ nền trong suốt) cho Logo bìa Hero (tùy chọn). */
  customLogo?: string;
  /** true = thay luôn logo nhỏ trên thanh Topbar (white-label cho đối tác/agency). */
  customLogoTopbar?: boolean;
  watermarkEnabled: boolean;
  allowDownload: boolean;
  allowSelection: boolean;
  notesEnabled?: boolean;
  faceSearchEnabled?: boolean;
  faceScannedCount?: number;
  faceScannedAt?: number | null;
  pin?: string;
  pickLimit?: number;
  expiresAt?: number | null;
  isActive: boolean;
  settingsVersion: number;
  pickedFiles: ClientPickedFile[];
  notes: Record<string, string>;
  submittedAt?: number | null;
  clientName?: string;
  /** v2.5.0: Cấu hình Video Thành Phẩm & Source Gốc (optional — album chỉ ảnh giữ undefined) */
  videoDelivery?: ClientVideoDeliveryConfig;
  /** v2.5.0: Danh sách ghi chú sửa video theo timestamp của khách */
  videoNotes?: ClientVideoNote[];
  /** v2.5.0: Danh sách clip Source Gốc khách đã chọn */
  pickedSourceClips?: Array<{ id: string; name: string }>;
  createdAt: number;
  updatedAt: number;
}

export interface CreateClientLinkInput {
  title?: string;
  /** Đường dẫn gọn tùy chỉnh (nếu bỏ trống tự sinh <ten-album>-<MM>-<YYYY>). */
  slug?: string;
  category?: ClientAlbumCategory;
  sourceType: 'ssd' | 'drive';
  albumDir?: string;
  driveAccountId?: DriveAccountId;
  driveFolderId?: string;
  driveFolderPath?: string;
  coverPhoto?: string;
  coverPosition?: CoverPositionValue;
  customLogo?: string;
  customLogoTopbar?: boolean;
  watermarkEnabled?: boolean;
  allowDownload?: boolean;
  allowSelection?: boolean;
  notesEnabled?: boolean;
  faceSearchEnabled?: boolean;
  pin?: string;
  pickLimit?: number;
  /** 0 hoặc undefined = không giới hạn; 7 / 14 / 30 = số ngày hết hạn. */
  expiresDays?: number;
  /** v2.5.0: Cấu hình Video Thành Phẩm & Source Gốc (optional) */
  videoDelivery?: ClientVideoDeliveryConfig;
}

export interface UpdateClientLinkPatch {
  title?: string;
  slug?: string;
  category?: ClientAlbumCategory;
  /** v2.5.4: Cho phép đổi thư mục nguồn ảnh (SSD hoặc Google Drive) mà giữ nguyên 100% link/slug cũ */
  albumDir?: string;
  driveAccountId?: DriveAccountId;
  driveFolderId?: string;
  driveFolderPath?: string;
  coverPhoto?: string;
  coverPosition?: CoverPositionValue;
  customLogo?: string;
  customLogoTopbar?: boolean;
  watermarkEnabled?: boolean;
  allowDownload?: boolean;
  allowSelection?: boolean;
  notesEnabled?: boolean;
  faceSearchEnabled?: boolean;
  faceScannedCount?: number;
  faceScannedAt?: number | null;
  isActive?: boolean;
  pin?: string;
  pickLimit?: number;
  expiresDays?: number;
  /** v2.5.0: Cập nhật cấu hình Video Thành Phẩm & Source Gốc */
  videoDelivery?: ClientVideoDeliveryConfig;
}

export interface ClientLinksOverview {
  links: ClientAlbumLink[];
  tunnelRunning: boolean;
  autoStartTunnel?: boolean;
  tunnelOrigin: string | null;
  lanOrigin: string | null;
  serverRunning: boolean;
  customDomain: string;
  cloudflareTunnelToken: string;
  geminiApiKey: string;
  /** v1.7.0: Cloud 24/7 (Cloudflare Workers + KV) cho album Google Drive */
  cloudEnabled?: boolean;
  cloudOrigin?: string | null;
}

export interface Cloud247DeployInput {
  apiToken?: string;
  customDomain?: string;
}

export interface Cloud247Status {
  enabled: boolean;
  hasToken: boolean;
  maskedToken: string;
  customDomain: string;
  accountId?: string;
  subdomain?: string;
  kvNamespaceId?: string;
  workerUrl: string | null;
  customDomainActive: boolean;
  activeOrigin: string | null;
  lastDeployAt: number | null;
  lastSyncAt: number | null;
  lastError: string | null;
}

export interface CollectClientPicksResult {
  ok: boolean;
  count: number;
  destLabel?: string;
  error?: string;
}


// === v2.5.0: Giao Video Thành Phẩm (Frame.io timestamp notes) + Kho Source Gốc (720p Grid) ===
export type VideoAspectMode = 'auto' | '16:9' | '9:16';

export interface ClientVideoDeliverable {
  id: string;
  title: string;
  aspect: VideoAspectMode;
  watchUrl: string;
  watchType: 'youtube' | 'drive';
  youtubeId?: string;
  driveFileId?: string;
  driveFileName?: string;
  downloadDriveFileId?: string;
  downloadDriveFileName?: string;
  thumbnailUrl?: string;
}

export interface ClientVideoNote {
  id: string;
  videoId: string;
  videoTitle?: string;
  timeSec: number;
  timeLabel: string;
  text: string;
  authorName?: string;
  createdAt: number;
  resolved?: boolean;
}

export interface ClientSourceClip {
  fileId: string;
  name: string;
  sizeBytes: number;
  durationSec?: number;
  thumbnailLink?: string;
  previewFileId?: string;
  /** v2.5.5: Thumbnail của bản proxy 720p đã bake LUT (ưu tiên hiện trên lưới Source Gốc) */
  previewThumbUrl?: string;
}

export interface ClientVideoDeliveryConfig {
  /** v2.5.1: Bật/tắt độc lập Video Thành Phẩm & Source Gốc */
  enableDeliverables?: boolean;
  enableSource?: boolean;
  deliverables: ClientVideoDeliverable[];
  allowVideoDownload: boolean;
  allowVideoNotes: boolean;
  sourceDriveFolderId?: string;
  sourceDriveFolderName?: string;
  sourceDriveAccountId?: DriveAccountId;
  sourceClips: ClientSourceClip[];
  allowSourceDownload: boolean;
  allowSourceSelection: boolean;
  /** v2.5.3: Cấu hình áp LUT xem trước (Delog S-Log3 / Custom .cube) lưu bền vững theo album */
  applyLut?: boolean;
  lutId?: string;
}

