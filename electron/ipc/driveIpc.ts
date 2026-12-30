import { dialog, ipcMain, shell } from 'electron';
import {
  addDriveAccountProfile,
  buildDriveQueueSnapshot,
  cancelDrivePick,
  cancelDriveQueueItem,
  cancelDriveTransfer,
  cancelDriveUpload,
  cancelGoogleSignIn,
  checkDriveFolderAccess,
  checkDriveToDriveConflicts,
  checkDriveUploadConflicts,
  clearCompletedDriveQueue,
  createDriveFolder,
  discardPendingUploadCheckpoint,
  listDriveFolders,
  renameDriveItem,
  setDriveStarred,
  listPendingUploadCheckpoints,
  listAllDriveAuthStatuses,
  pauseDriveUpload,
  removeDriveAccountProfile,
  renameDriveAccountProfile,
  retryDriveQueueErrors,
  searchDriveFolders,
  setDriveQueueBroadcaster,
  setDriveQueueMaxConcurrency,
  setDriveQueuePaused,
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
  trashDriveItems,
  uploadProjectToDrive,
} from '../services/googleDriveService';
import { detectBrowsers, openUrlInBrowser } from '../services/browserService';
import { IPC, IPC_EVENTS } from '../shared/ipcChannels';
import { setRemoteUploadSpeed } from '../services/remoteServerService';
import { sendDriveTelegramReport } from '../services/telegramService';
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
  setDriveQueueBroadcaster((snap) => {
    ctx.send(IPC_EVENTS.driveQueueSnapshot, snap);
  });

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
  ipcMain.handle(IPC.drive.checkFolder, async (_event, urlOrId: string, accountId?: unknown) =>
    checkDriveFolderAccess(urlOrId, normalizeAccountId(accountId))
  );
  ipcMain.handle(IPC.drive.pickFolder, async (_event, startFolderId?: string, browserId?: string) =>
    pickDriveFolder(
      (url) => openUrlInBrowser(url, typeof browserId === 'string' ? browserId : undefined, (u) => shell.openExternal(u)),
      typeof startFolderId === 'string' ? startFolderId : undefined
    )
  );
  ipcMain.handle(IPC.drive.cancelPick, () => cancelDrivePick());
  ipcMain.handle(IPC.drive.upload, async (_event, req: DriveUploadRequest) => {
    const startedAt = Date.now();
    const res = await uploadProjectToDrive(req, (progress) => {
      setRemoteUploadSpeed(progress.status === 'uploading' ? progress.speedMBs ?? 0 : 0);
      ctx.send(IPC_EVENTS.driveUploadProgress, { ...progress, jobId: req.jobId });
    });
    if (!req.skipAutoTelegram) {
      const isCancelledOrPaused = Boolean(
        !res.success &&
          res.error &&
          (res.error.includes('Đã hủy') || res.error.includes('Đã tạm dừng') || res.error === 'CANCELLED')
      );
      if (!isCancelledOrPaused) {
        const auth = await getDriveAuthStatus(normalizeAccountId(req.accountId)).catch(() => null);
        const emailPrefix = auth?.email ? `${auth.email} / ` : '';
        const folderPath = [req.folderName || 'Google Drive', req.createProjectSubfolder].filter(Boolean).join(' / ');
        const destText = req.destLabel || `${emailPrefix}${folderPath}`;
        const firstLocal = req.items?.[0]?.localPath || '';
        const fallbackSrc = firstLocal ? firstLocal.replace(/[\\/][^\\/]+$/, '') : 'Ổ cứng máy Mac';
        const destLink =
          res.webViewLink ||
          (res.targetFolderId ? `https://drive.google.com/drive/folders/${res.targetFolderId}` : undefined) ||
          (req.parentFolderId ? `https://drive.google.com/drive/folders/${req.parentFolderId}` : undefined);
        const skipped = res.dedupedFiles || 0;
        const total = req.items?.length || res.filesUploaded || 0;
        const failed = res.success ? 0 : Math.max(1, total - (res.filesUploaded || 0));
        void sendDriveTelegramReport({
          status: !res.success ? 'failed' : failed > 0 ? 'partial' : 'success',
          taskLabel: req.taskLabel || 'Up Ổ → Drive',
          origin: req.origin || 'desktop',
          sourceText: req.sourceLabel || fallbackSrc,
          destText,
          destLink,
          filesSuccess: Math.max(0, (res.filesUploaded || 0) - skipped),
          filesSkipped: skipped,
          filesFailed: failed,
          filesTotal: total,
          bytesTransferred: res.totalBytes || 0,
          durationMs: Date.now() - startedAt,
          errors: res.error ? [res.error] : undefined,
        });
      }
    }
    return res;
  });
  ipcMain.handle(IPC.drive.cancelUpload, (_event, jobId?: string) =>
    cancelDriveUpload(typeof jobId === 'string' && jobId ? jobId : undefined)
  );

  // v1.6: Link bất kỳ, tải không nén & sao lưu Drive↔Drive
  ipcMain.handle(IPC.drive.inspectLink, async (_event, req: DriveLinkInspectRequest) => inspectDriveLink(req));
  ipcMain.handle(IPC.drive.downloadToLocal, async (_event, req: DriveDownloadRequest) => {
    const startedAt = Date.now();
    const res = await downloadDriveToLocal(req, (progress) =>
      ctx.send(IPC_EVENTS.driveTransferProgress, { ...progress, jobId: req.jobId })
    );
    if (!req.skipAutoTelegram && !(res.error && res.error.includes('Đã hủy'))) {
      void sendDriveTelegramReport({
        status: !res.success ? 'failed' : res.failedFiles > 0 ? 'partial' : 'success',
        taskLabel: req.taskLabel || 'Tải Link Drive thợ phụ',
        origin: req.origin || 'desktop',
        sourceText: req.sourceLabel || req.urlOrId,
        destText: req.destLabel || res.destPathOrLink || req.destDir,
        filesSuccess: res.filesDone,
        filesSkipped: res.skippedFiles,
        filesFailed: res.failedFiles,
        filesTotal: res.totalFiles,
        bytesTransferred: res.totalBytes,
        durationMs: Date.now() - startedAt,
        errors: res.errors?.length ? res.errors : res.error ? [res.error] : undefined,
      });
    }
    return res;
  });
  ipcMain.handle(IPC.drive.copyToDrive, async (_event, req: DriveToDriveCopyRequest) => {
    const startedAt = Date.now();
    const res = await copyDriveToDrive(req, (progress) =>
      ctx.send(IPC_EVENTS.driveTransferProgress, { ...progress, jobId: req.jobId })
    );
    if (!req.skipAutoTelegram && !(res.error && res.error.includes('Đã hủy'))) {
      const [srcAuth, dstAuth] = await Promise.all([
        getDriveAuthStatus(normalizeAccountId(req.sourceAccountId)).catch(() => null),
        getDriveAuthStatus(normalizeAccountId(req.destAccountId)).catch(() => null),
      ]);
      const srcPrefix = srcAuth?.email ? `${srcAuth.email} · ` : '';
      const dstPrefix = dstAuth?.email ? `${dstAuth.email} · ` : '';
      const destLink =
        res.destPathOrLink && /^https?:\/\//i.test(res.destPathOrLink)
          ? res.destPathOrLink
          : `https://drive.google.com/drive/folders/${req.destFolderUrlOrId}`;
      void sendDriveTelegramReport({
        status: !res.success ? 'failed' : res.failedFiles > 0 ? 'partial' : 'success',
        taskLabel: req.taskLabel || 'Drive ↔ Drive',
        origin: req.origin || 'desktop',
        sourceText: req.sourceLabel || `${srcPrefix}${req.sourceUrlOrId}`,
        destText: req.destLabel || `${dstPrefix}${res.destPathOrLink || req.destFolderUrlOrId}`,
        destLink,
        filesSuccess: res.filesDone,
        filesSkipped: res.skippedFiles,
        filesFailed: res.failedFiles,
        filesTotal: res.totalFiles,
        bytesTransferred: res.totalBytes,
        durationMs: Date.now() - startedAt,
        errors: res.errors?.length ? res.errors : res.error ? [res.error] : undefined,
      });
    }
    return res;
  });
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
  ipcMain.handle(IPC.drive.listFolders, async (_event, accountId?: unknown, parentId?: unknown) =>
    listDriveFolders(normalizeAccountId(accountId), typeof parentId === 'string' && parentId ? parentId : 'root')
  );
  ipcMain.handle(IPC.drive.searchFolders, async (_event, accountId?: unknown, query?: unknown) =>
    searchDriveFolders(normalizeAccountId(accountId), typeof query === 'string' ? query : '')
  );
  ipcMain.handle(IPC.drive.createFolder, async (_event, accountId?: unknown, parentId?: unknown, name?: unknown) =>
    createDriveFolder(normalizeAccountId(accountId), typeof parentId === 'string' && parentId ? parentId : 'root', String(name || ''))
  );
  ipcMain.handle(IPC.drive.trashItems, async (_event, accountId?: unknown, fileIds?: unknown) =>
    trashDriveItems(
      normalizeAccountId(accountId),
      Array.isArray(fileIds) ? fileIds.map((x) => String(x || '')).filter(Boolean) : []
    )
  );
  ipcMain.handle(IPC.drive.renameItem, async (_event, accountId?: unknown, fileId?: unknown, newName?: unknown) =>
    renameDriveItem(normalizeAccountId(accountId), String(fileId || ''), String(newName || ''))
  );
  ipcMain.handle(IPC.drive.setStarred, async (_event, accountId?: unknown, fileId?: unknown, starred?: unknown) =>
    setDriveStarred(normalizeAccountId(accountId), String(fileId || ''), Boolean(starred))
  );
  ipcMain.handle(IPC.drive.listUploadCheckpoints, async () => listPendingUploadCheckpoints());
  ipcMain.handle(IPC.drive.discardUploadCheckpoint, async (_event, id: string) => discardPendingUploadCheckpoint(String(id || '')));
  ipcMain.handle(IPC.drive.pauseUpload, (_event, jobId?: string) =>
    pauseDriveUpload(typeof jobId === 'string' && jobId ? jobId : undefined)
  );

  // v2.5.9: Bảng Hàng đợi từng file (Upload / Download / Drive↔Drive)
  ipcMain.handle(IPC.drive.getQueueSnapshot, () => buildDriveQueueSnapshot());
  ipcMain.handle(IPC.drive.setQueueConcurrency, (_event, maxConcurrency: unknown) =>
    setDriveQueueMaxConcurrency(Number(maxConcurrency))
  );
  ipcMain.handle(IPC.drive.setQueuePaused, (_event, paused: unknown) =>
    setDriveQueuePaused(Boolean(paused))
  );
  ipcMain.handle(IPC.drive.cancelQueueItem, (_event, itemId: unknown) =>
    cancelDriveQueueItem(String(itemId || ''))
  );
  ipcMain.handle(IPC.drive.retryQueueErrors, (_event, itemId?: unknown) =>
    retryDriveQueueErrors(typeof itemId === 'string' && itemId ? itemId : undefined)
  );
  ipcMain.handle(IPC.drive.clearCompletedQueue, () => clearCompletedDriveQueue());
  ipcMain.handle(IPC.drive.checkUploadConflicts, async (_event, req: DriveUploadRequest) =>
    checkDriveUploadConflicts(req)
  );
  ipcMain.handle(IPC.drive.checkCopyConflicts, async (_event, req: DriveToDriveCopyRequest) =>
    checkDriveToDriveConflicts(req)
  );
}

export function stopDriveJobs() {
  cancelDriveUpload();
  cancelDriveTransfer();
  cancelGoogleSignIn();
  cancelDrivePick();
}
