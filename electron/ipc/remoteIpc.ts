import fs from 'node:fs/promises';
import path from 'node:path';
import { app, ipcMain, shell } from 'electron';
import { generateQrDataUrl } from '../lib/qrSvg';
import {
  autoPickClientCover,
  clearRemotePreviewCache,
  collectClientLinkPicks,
  copyActiveClientPicksToDrive,
  createManagedClientLink,
  deleteManagedClientLink,
  getClientCoverThumb,
  getClientLinksOverview,
  getFaceModelsBaseUrl,
  getFaceScanThumb,
  getRemoteServerStatus,
  handleRemoteAutoSleepIfNeeded,
  listClientCoverCandidates,
  listPhotosForFaceScan,
  pickCustomCoverImage,
  reportFaceScanProgress,
  saveAlbumFaceIndex,
  startClientTunnel,
  startRemoteServer,
  startSharedClientTunnel,
  stopClientTunnel,
  stopRemoteServer,
  updateManagedClientLink,
  updateRemoteServerConfig,
} from '../services/remoteServerService';
import { getFooterProfiles, saveFooterProfiles } from '../services/footerProfilesStore';
import {
  attachCloud247Domain,
  deployAndEnableCloud247,
  disableCloud247,
  getCloud247Status,
  pullClientPicksFromCloudKv,
  syncAllDriveAlbumsToCloud,
  syncFooterProfilesToCloudKv,
  syncVideoNotesToCloudKv,
} from '../services/cloudflareCloudService';
import { toggleClientVideoNoteResolved } from '../services/clientLinksStore';
import {
  browseDriveForVideos,
  cancel720pProxies,
  deleteCustomLut,
  generateAndUpload720pProxies,
  importCustomLut,
  inspectDriveVideoMeta,
  listCustomLuts,
  listDriveVideoClips,
} from '../services/videoProxyService';
import { IPC, IPC_EVENTS } from '../shared/ipcChannels';
import type {
  ClientTunnelRequest,
  Cloud247DeployInput,
  CreateClientLinkInput,
  DriveAccountId,
  FaceIndexPhotoRecord,
  FooterProfilesMap,
  RemoteServerConfig,
  UpdateClientLinkPatch,
} from '../shared/types';

export function registerRemoteIpc() {
  ipcMain.handle(IPC.remote.getStatus, () => getRemoteServerStatus());
  ipcMain.handle(IPC.remote.start, (_ev, cfg?: Partial<RemoteServerConfig>) => startRemoteServer(cfg));
  ipcMain.handle(IPC.remote.stop, () => stopRemoteServer());
  ipcMain.handle(IPC.remote.updateConfig, (_ev, cfg: Partial<RemoteServerConfig>) => updateRemoteServerConfig(cfg));
  ipcMain.handle(IPC.remote.clearCache, () => clearRemotePreviewCache());
  ipcMain.handle(IPC.remote.notifyJobDone, (_ev, summary?: string) => handleRemoteAutoSleepIfNeeded(summary));
  ipcMain.handle(IPC.remote.generateQr, (_ev, text: string) => generateQrDataUrl(String(text || '')));
  ipcMain.handle(IPC.remote.saveQrPng, async (_ev, dataUrl: string, fileName?: string) => {
    try {
      const raw = String(dataUrl || '');
      const comma = raw.indexOf(',');
      if (!raw.startsWith('data:image/png;base64,') || comma < 0) {
        return { ok: false, error: 'Dữ liệu ảnh PNG không hợp lệ.' };
      }
      const buf = Buffer.from(raw.slice(comma + 1), 'base64');
      const safeName = (String(fileName || 'QR-TAHY.png').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').trim() || 'QR-TAHY.png').replace(/\.png$/i, '') + '.png';
      const downloadsDir = app.getPath('downloads');
      await fs.mkdir(downloadsDir, { recursive: true });
      const targetPath = path.join(downloadsDir, safeName);
      await fs.writeFile(targetPath, buf);
      shell.showItemInFolder(targetPath);
      return { ok: true, filePath: targetPath };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle(IPC.remote.startClientTunnel, (_ev, req: ClientTunnelRequest | string, maxPicks?: number) =>
    startClientTunnel(req, maxPicks)
  );
  ipcMain.handle(IPC.remote.stopClientTunnel, () => stopClientTunnel());
  ipcMain.handle(IPC.remote.copyClientPicksToDrive, () => copyActiveClientPicksToDrive());
  ipcMain.handle(
    IPC.remote.listClientCovers,
    (_ev, req: { source: 'local' | 'drive'; albumDir?: string; driveAccountId?: DriveAccountId; driveFolderId?: string }) =>
      listClientCoverCandidates(req)
  );
  ipcMain.handle(
    IPC.remote.getClientCoverThumb,
    (_ev, req: { source: 'local' | 'drive'; id: string; driveAccountId?: DriveAccountId; driveFolderId?: string }) =>
      getClientCoverThumb(req)
  );
  ipcMain.handle(IPC.remote.pickCustomCoverImage, () => pickCustomCoverImage());
  ipcMain.handle(
    IPC.remote.autoPickClientCover,
    (
      _ev,
      req: {
        source: 'local' | 'drive';
        albumName: string;
        albumDir?: string;
        driveAccountId?: DriveAccountId;
        driveFolderId?: string;
      }
    ) => autoPickClientCover(req)
  );

  // v1.5.5: Multi-Album Client Links
  ipcMain.handle(IPC.remote.listClientLinks, () => getClientLinksOverview());
  ipcMain.handle(IPC.remote.createClientLink, (_ev, input: CreateClientLinkInput) => createManagedClientLink(input));
  ipcMain.handle(IPC.remote.updateClientLink, (_ev, token: string, patch: UpdateClientLinkPatch) =>
    updateManagedClientLink(token, patch)
  );
  ipcMain.handle(IPC.remote.deleteClientLink, (_ev, token: string) => deleteManagedClientLink(token));
  ipcMain.handle(IPC.remote.collectClientLinkPicks, (_ev, token: string, mode: 'folder' | 'xmp5' | 'drive') =>
    collectClientLinkPicks(token, mode)
  );
  ipcMain.handle(
    IPC.remote.startSharedClientTunnel,
    (_ev, opts?: { customDomain?: string; cloudflareTunnelToken?: string }) => startSharedClientTunnel(opts)
  );
  ipcMain.handle(IPC.remote.stopSharedClientTunnel, async () => {
    await stopClientTunnel();
    return { ok: true };
  });
  ipcMain.handle(IPC.remote.getFooterProfiles, () => getFooterProfiles());
  ipcMain.handle(IPC.remote.saveFooterProfiles, (_ev, profiles: Partial<FooterProfilesMap>) => {
    const saved = saveFooterProfiles(profiles);
    void syncFooterProfilesToCloudKv().catch(() => {});
    return saved;
  });
  ipcMain.handle(IPC.remote.listPhotosForFaceScan, (_ev, token: string) => listPhotosForFaceScan(token));
  ipcMain.handle(
    IPC.remote.getFaceScanThumb,
    (_ev, req: { source: 'local' | 'drive'; id: string; driveAccountId?: DriveAccountId; driveFolderId?: string }) =>
      getFaceScanThumb(req)
  );
  ipcMain.handle(
    IPC.remote.saveFaceIndex,
    (_ev, token: string, records: FaceIndexPhotoRecord[], isCheckpoint?: boolean) =>
      saveAlbumFaceIndex(token, records, Boolean(isCheckpoint))
  );
  ipcMain.handle(
    IPC.remote.reportFaceScanProgress,
    (_ev, token: string, state: { scanning: boolean; done: number; total: number }) => {
      reportFaceScanProgress(token, state);
    }
  );
  ipcMain.handle(IPC.remote.getFaceModelsBaseUrl, () => getFaceModelsBaseUrl());

  // v1.7.0: Cloud 24/7 (Cloudflare Workers + KV)
  ipcMain.handle(IPC.remote.getCloud247Status, () => getCloud247Status());
  ipcMain.handle(IPC.remote.deployCloud247, (_ev, input: Cloud247DeployInput) => deployAndEnableCloud247(input || {}));
  ipcMain.handle(IPC.remote.attachCloud247Domain, (_ev, customDomain?: string) => attachCloud247Domain(customDomain));
  ipcMain.handle(IPC.remote.disableCloud247, () => disableCloud247());
  ipcMain.handle(IPC.remote.syncCloud247All, () => syncAllDriveAlbumsToCloud());
  ipcMain.handle(IPC.remote.pullCloud247Picks, () => pullClientPicksFromCloudKv());

  // v2.5.0: Video Thành Phẩm & Source Gốc
  ipcMain.handle(
    IPC.remote.listDriveVideoClips,
    async (_ev, accountId: DriveAccountId, folderId: string) => {
      try {
        const res = await listDriveVideoClips(accountId, folderId);
        return { ok: res.ok, clips: res.clips, proxyCount: res.previewCount, error: res.error };
      } catch (err) {
        return { ok: false, clips: [], proxyCount: 0, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );
  ipcMain.handle(
    IPC.remote.browseDriveForVideos,
    async (_ev, accountId: DriveAccountId, parentFolderId?: string) => {
      try {
        return await browseDriveForVideos(accountId, parentFolderId);
      } catch (err) {
        return { ok: false, folders: [], files: [], error: err instanceof Error ? err.message : String(err) };
      }
    }
  );
  ipcMain.handle(
    IPC.remote.inspectDriveVideoMeta,
    async (_ev, accountId: DriveAccountId, fileId: string) => {
      try {
        return await inspectDriveVideoMeta(accountId, fileId);
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );
  ipcMain.handle(
    IPC.remote.generate720pProxies,
    async (
      ev,
      opts: { localSourceDir?: string; driveAccountId: DriveAccountId; driveFolderId: string; applyLut?: boolean; lutId?: string; lutPath?: string }
    ) => {
      try {
        return await generateAndUpload720pProxies({
          localSourceDir: opts.localSourceDir,
          driveAccountId: opts.driveAccountId,
          driveFolderId: opts.driveFolderId,
          applyLut: Boolean(opts.applyLut),
          lutId: opts.lutId,
          lutPath: opts.lutPath,
          onProgress: (p) => {
            try {
              ev.sender.send(IPC_EVENTS.videoProxyProgress, p);
            } catch {
              // ignore closed window
            }
          },
        });
      } catch (err) {
        return {
          ok: false,
          created: 0,
          skipped: 0,
          failed: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  );
  ipcMain.handle(IPC.remote.cancel720pProxies, () => {
    cancel720pProxies();
    return { ok: true };
  });
  ipcMain.handle(IPC.remote.listCustomLuts, () => listCustomLuts());
  ipcMain.handle(IPC.remote.importCustomLut, () => importCustomLut());
  ipcMain.handle(IPC.remote.deleteCustomLut, (_ev, lutId: string) => deleteCustomLut(lutId));
  ipcMain.handle(
    IPC.remote.toggleVideoNoteResolved,
    async (_ev, token: string, noteId: string, resolved: boolean) => {
      try {
        const notes = toggleClientVideoNoteResolved(token, noteId, resolved);
        if (!notes) return { ok: false, error: 'Không tìm thấy ghi chú.' };
        void syncVideoNotesToCloudKv(token, notes).catch(() => {});
        return { ok: true, notes };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  );
}

export async function stopRemoteJobs() {
  await stopClientTunnel();
  await stopRemoteServer();
}
