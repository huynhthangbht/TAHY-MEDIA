import { dialog, ipcMain, shell } from 'electron';
import {
  addDriveAccountProfile,
  cancelDrivePick,
  cancelDriveTransfer,
  cancelDriveUpload,
  cancelGoogleSignIn,
  checkDriveFolderAccess,
  listAllDriveAuthStatuses,
  pauseDriveUpload,
  removeDriveAccountProfile,
  renameDriveAccountProfile,
  shareDriveItem,
  copyDriveToDrive,
  downloadDriveToLocal,
  getDriveAuthStatus,
  importOAuthCredentials,
  inspectDriveLink,
  pickDriveFolder,
  removeCustomClient,
  signInGoogleDrive,
  signOutGoogleDrive,
  uploadProjectToDrive,
} from '../services/googleDriveService';
import { detectBrowsers, openUrlInBrowser } from '../services/browserService';
import { IPC, IPC_EVENTS } from '../shared/ipcChannels';
import type {
  DriveAccountId,
  DriveAuthScope,
  DriveDownloadRequest,
  DriveLinkInspectRequest,
  DriveShareRequest,
  DriveToDriveCopyRequest,
  DriveUploadRequest,
} from '../shared/types';
import type { IpcContext } from './context';

function normalizeAccountId(val?: unknown): DriveAccountId {
  return typeof val === 'string' && val.trim() ? val.trim() : 'primary';
}

function normalizeScope(val?: unknown): DriveAuthScope {
  return val === 'drive' ? 'drive' : 'drive.file';
}

/** Phase 4 + v1.6: Google Drive OAuth (2 tài khoản), Folder Check, Resumable Upload & Drive↔Drive Transfer. */
export function registerDriveIpc(ctx: IpcContext) {
  ipcMain.handle(IPC.drive.getAuthStatus, async (_event, accountId?: unknown) =>
    getDriveAuthStatus(normalizeAccountId(accountId))
  );

  ipcMain.handle(IPC.drive.importCredentials, async () => {
    const win = ctx.getWindow();
    if (!win) return { ok: false, message: 'Cửa sổ chính chưa sẵn sàng.' };
    const picked = await dialog.showOpenDialog(win, {
      title: 'Chọn file Google OAuth credentials.json',
      filters: [{ name: 'JSON Files', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { ok: false, message: 'Đã hủy chọn file.' };
    }
    return importOAuthCredentials(picked.filePaths[0]);
  });

  ipcMain.handle(
    IPC.drive.signIn,
    async (_event, browserId?: string, accountId?: unknown, scope?: unknown) =>
      signInGoogleDrive(
        (url) =>
          openUrlInBrowser(url, typeof browserId === 'string' ? browserId : undefined, (u) => shell.openExternal(u)),
        normalizeAccountId(accountId),
        normalizeScope(scope)
      )
  );
  ipcMain.handle(IPC.drive.cancelSignIn, () => cancelGoogleSignIn());
  ipcMain.handle(IPC.drive.listBrowsers, () => detectBrowsers());
  ipcMain.handle(IPC.drive.useBuiltInClient, async () => {
    await removeCustomClient();
    return getDriveAuthStatus('primary');
  });
  ipcMain.handle(IPC.drive.signOut, async (_event, accountId?: unknown) =>
    signOutGoogleDrive(normalizeAccountId(accountId))
  );
  ipcMain.handle(IPC.drive.checkFolder, async (_event, urlOrId: string) => checkDriveFolderAccess(urlOrId));
  ipcMain.handle(IPC.drive.pickFolder, async (_event, startFolderId?: string, browserId?: string) =>
    pickDriveFolder(
      (url) => openUrlInBrowser(url, typeof browserId === 'string' ? browserId : undefined, (u) => shell.openExternal(u)),
      typeof startFolderId === 'string' ? startFolderId : undefined
    )
  );
  ipcMain.handle(IPC.drive.cancelPick, () => cancelDrivePick());
  ipcMain.handle(IPC.drive.upload, async (_event, req: DriveUploadRequest) =>
    uploadProjectToDrive(req, (progress) => ctx.send(IPC_EVENTS.driveUploadProgress, { ...progress, jobId: req.jobId }))
  );
  ipcMain.handle(IPC.drive.cancelUpload, (_event, jobId?: string) =>
    cancelDriveUpload(typeof jobId === 'string' && jobId ? jobId : undefined)
  );

  // v1.6: Link bất kỳ, tải không nén & sao lưu Drive↔Drive
  ipcMain.handle(IPC.drive.inspectLink, async (_event, req: DriveLinkInspectRequest) => inspectDriveLink(req));
  ipcMain.handle(IPC.drive.downloadToLocal, async (_event, req: DriveDownloadRequest) =>
    downloadDriveToLocal(req, (progress) => ctx.send(IPC_EVENTS.driveTransferProgress, { ...progress, jobId: req.jobId }))
  );
  ipcMain.handle(IPC.drive.copyToDrive, async (_event, req: DriveToDriveCopyRequest) =>
    copyDriveToDrive(req, (progress) => ctx.send(IPC_EVENTS.driveTransferProgress, { ...progress, jobId: req.jobId }))
  );
  ipcMain.handle(IPC.drive.cancelTransfer, (_event, jobId?: string) =>
    cancelDriveTransfer(typeof jobId === 'string' && jobId ? jobId : undefined)
  );

  // v1.7: Không giới hạn tài khoản Drive, Share link mở quyền xem, Pause/Resume upload
  ipcMain.handle(IPC.drive.listAccounts, async () => listAllDriveAuthStatuses());
  ipcMain.handle(IPC.drive.addAccount, async (_event, label: string) => addDriveAccountProfile(String(label || '')));
  ipcMain.handle(IPC.drive.removeAccount, async (_event, accountId: string) => removeDriveAccountProfile(normalizeAccountId(accountId)));
  ipcMain.handle(IPC.drive.renameAccount, async (_event, accountId: string, label: string) =>
    renameDriveAccountProfile(normalizeAccountId(accountId), String(label || ''))
  );
  ipcMain.handle(IPC.drive.shareItem, async (_event, req: DriveShareRequest) => shareDriveItem(req));
  ipcMain.handle(IPC.drive.pauseUpload, (_event, jobId?: string) =>
    pauseDriveUpload(typeof jobId === 'string' && jobId ? jobId : undefined)
  );
}

export function stopDriveJobs() {
  cancelDriveUpload();
  cancelDriveTransfer();
  cancelGoogleSignIn();
  cancelDrivePick();
}
