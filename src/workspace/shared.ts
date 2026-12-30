import type { useColumnLayout } from '../hooks/useColumnLayout';
import type {
  BackupHistoryItem,
  CopyEngineId,
  DriveAuthStatus,
  DriveFolderCheckResult,
  DriveInfo,
  PackMode,
} from '../types/framebackup';

/** "Nén" = theo kiểu đóng gói ở thanh trên; "Không nén" = up nguyên file, giữ cấu trúc thư mục. */
export type PostAction = 'drive-report-sleep' | 'drive-report-shutdown' | 'drive-report-only' | 'upload-only-no-report';

export type UploadPackChoice = 'pack' | 'none';

export interface CardTab {
  id: string;
  /** Tên máy của thẻ này (vd. "Cam B"): thư mục con trên Google Drive + tên trong báo cáo. Không tạo thư mục trên ổ. */
  camFolder: string;
}

/** Trạng thái 1 khu vực thẻ báo lên thanh tab. */
export interface WorkspaceStatus {
  label: string;
  cardPath: string;
  running: boolean;
  waiting: boolean;
  watching: boolean;
  verdict?: 'ok' | 'warn';
}

/** Cài đặt & dịch vụ dùng chung mọi khu vực thẻ (1 Show). */
export interface SharedWorkspace {
  drives: DriveInfo[];
  projectName: string;
  targetDate: string;
  overnightMode: boolean;
  copyEngine: CopyEngineId;
  packMode: PackMode;
  postAction: PostAction;
  visibleExtensions: string[];
  includeSidecarXml: boolean;
  setIncludeSidecarXml: (v: boolean) => void;
  drive1Root: string;
  drive2Root: string;
  setDrive1Root: (p: string) => void;
  setDrive2Root: (p: string) => void;
  driveLink: string;
  setDriveLink: (v: string) => void;
  driveAuth: DriveAuthStatus;
  /** v1.4.2: hỗ trợ đổi nhiều tài khoản Google Drive ngay trên Cột 4. */
  driveAccounts: DriveAuthStatus[];
  selectedDriveAccountId: import('../types/framebackup').DriveAccountId;
  setSelectedDriveAccountId: (id: import('../types/framebackup').DriveAccountId) => void;
  driveFolderCheck: DriveFolderCheckResult | null;
  checkingDriveLink: boolean;
  checkDriveLink: (link?: string, silent?: boolean) => Promise<DriveFolderCheckResult | null>;
  /** v1.4: chọn / cấp quyền thư mục Drive bằng Google Picker. */
  pickDriveFolder: () => Promise<void>;
  /** Nút Check: kiểm tra, chưa có quyền ghi thì tự mở bảng chọn thư mục. */
  checkDriveAccess: () => Promise<void>;
  pickingDriveFolder: boolean;
  openDriveAuth: () => void;
  /** v1.6: mở cửa sổ tải từ link Drive bất kỳ & sao lưu Drive 1 ↔ Drive 2. */
  openDriveTransfer?: () => void;
  openDriveShare?: (urlOrId: string, name?: string) => void;
  openPhotoCull?: (dirPath: string) => void;
  openDriveCull?: (accountId: import('../types/framebackup').DriveAccountId, folderId: string, folderName?: string) => void;
  openLutDelog?: (dirPath: string) => void;
  /** v1.6: tải nhanh 1 file đang thấy trên Cột 4 về máy (không nén). */
  quickDownloadDriveFile?: (file: { id: string; name: string }) => void;
  uploadPack: UploadPackChoice;
  setUploadPack: (v: UploadPackChoice) => void;
  packOutputDir: string;
  setPackOutputDir: (v: string) => void;
  deletePackAfterUpload: boolean;
  setDeletePackAfterUpload: (v: boolean) => void;
  layout: ReturnType<typeof useColumnLayout>;
  activityLogs: { id: number; time: string; text: string; level: 'info' | 'success' | 'warn' | 'error' }[];
  showToast: (msg: string) => void;
  reloadSystem: () => Promise<void>;
  setTargetDate: (v: string) => void;
  /** Ghi lịch sử; `allowPowerAction` = được tự Sleep/Shutdown nếu không còn thẻ nào chạy. */
  finishJob: (tabId: string, entry: Omit<BackupHistoryItem, 'id' | 'completedAt'>, allowPowerAction: boolean) => void;
  /** Chạy lần lượt (nếu bật): chờ tới lượt rồi trả về hàm nhả lượt. */
  /** Xin lượt chạy (hỏi song song / xếp hàng nếu có thẻ khác đang chạy). null = người dùng Hủy. */
  acquireRunSlot: (tabId: string) => Promise<(() => void) | null>;
  parallelChoice: 'ask' | 'parallel' | 'queue';
  setParallelChoice: (v: 'ask' | 'parallel' | 'queue') => void;
  /** Thẻ đã chép & verify trong phiên này (để Eject không hỏi lại). */
  verifiedCardRoots: Set<string>;
  /** v1.2.0: điều khiển tab thẻ gọn ngay trong Dòng 2 (Action Bar). */
  tabs: CardTab[];
  activeTabId: string;
  tabStatuses: Record<string, WorkspaceStatus | undefined>;
  onSelectTab: (id: string) => void;
  onAddTab: () => void;
  onCloseTab: (id: string) => void;
  /** v1.2.0: đăng ký hàm kích hoạt Test/Demo lệch ngày cho tab đang mở. */
  registerDemoMismatch?: (fn: (() => void) | null) => void;
}

export const BACKUP_HISTORY_LIMIT = 100;
export type { BackupHistoryItem };
