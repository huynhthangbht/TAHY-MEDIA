/**
 * Google Drive API v3 — barrel giữ nguyên đường dẫn import cũ.
 * Code thật nằm trong ./googleDrive/:
 * - storage (credentials/token cho 2 tài khoản song song)
 * - auth (OAuth loopback + PKCE, drive.file / drive)
 * - picker (Google Picker)
 * - folders (kiểm tra / tạo thư mục / batch list)
 * - upload (Resumable 32/64 MB, 3 luồng)
 * - transfer (v1.6: kiểm tra link bất kỳ, tải không nén, copy Drive↔Drive 0 tốn ổ cứng)
 */
export type {
  DriveAccountId,
  DriveAccountProfile,
  DriveShareMode,
  DriveShareRequest,
  DriveShareResult,
  DriveAuthScope,
  DriveAuthStatus,
  DriveDownloadRequest,
  DriveFolderCheckResult,
  DriveLinkInspectRequest,
  DriveLinkInspectResult,
  DriveQueueDirection,
  DriveQueueFileItem,
  DriveQueueItemStatus,
  DriveQueueSnapshot,
  DriveRemoteFile,
  DriveToDriveCopyRequest,
  DriveTransferProgressEvent,
  DriveTransferSummary,
  DriveUploadItem,
  DriveUploadProgressEvent,
  DriveUploadRequest,
  DriveUploadSummary,
} from '../shared/types';
export { addDriveAccountProfile, importOAuthCredentials, initGoogleDriveStorage, removeCustomClient, removeDriveAccountProfile, renameDriveAccountProfile } from './googleDrive/storage';
export { cancelGoogleSignIn, exportDriveOAuthForCloud, getDriveAuthStatus, listAllDriveAuthStatuses, signInGoogleDrive, signOutGoogleDrive } from './googleDrive/auth';
export { checkDriveFolderAccess, createDriveFolder, listDriveFolders, renameDriveItem, searchDriveFolders, setDriveStarred, shareDriveItem, trashDriveItems } from './googleDrive/folders';
export { cancelDrivePick, pickDriveFolder } from './googleDrive/picker';
export { cancelDriveUpload, discardPendingUploadCheckpoint, listPendingUploadCheckpoints, pauseDriveUpload, uploadProjectToDrive } from './googleDrive/upload';
export { cancelDriveTransfer, copyDriveToDrive, downloadDriveToLocal, inspectDriveLink } from './googleDrive/transfer';
export { checkDriveToDriveConflicts, checkDriveUploadConflicts } from './googleDrive/conflicts';
export {
  buildDriveQueueSnapshot,
  cancelDriveQueueItem,
  clearCompletedDriveQueue,
  retryDriveQueueErrors,
  setDriveQueueBroadcaster,
  setDriveQueueMaxConcurrency,
  setDriveQueuePaused,
} from './googleDrive/driveQueueTracker';
