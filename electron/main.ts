import { app, BrowserWindow, Menu, protocol } from 'electron';
import path from 'node:path';
import { createIpcContext, registerIpcHandlers, shutdownBackgroundJobs } from './ipc';
import { initGoogleDriveStorage } from './services/googleDriveService';
import { fetchDriveThumbnailBuffer } from './services/googleDrive/folders';
import { flushShotDateCache, initShotDateCache } from './services/shotDateCache';
import { stopDriveWatcher } from './services/driveWatcher';
import { cleanupOrphanPackTempDirs } from './services/packagingService';
import { cleanupOrphanUploadCompressDirs } from './services/googleDrive/uploadCompressor';
import { getCullPreviewBuffer, initCullingService } from './services/cullingService';
import { initProToolsService } from './services/proToolsService';
import { initXmpColorSyncService } from './services/xmpColorSyncService';

// v2.1.5: Custom Protocol Zero-Copy `tahy-cull://` truyền thẳng JPEG 3 mức (300px / 1600px / zoom) — CẤM Base64 IPC!
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'tahy-cull',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);
import { initCullAiCacheStore } from './services/cullAiCacheStore';
import { initCullSessionStore } from './services/cullSessionStore';
import { initCullPresetsStore } from './services/cullPresetsStore';
import { initTasteProfileStore } from './services/tasteProfileStore';
import { initPhotographersStore } from './services/photographersStore';
import { initLutService } from './services/lutService';
import { initTelegramService } from './services/telegramService';
import { initRemoteServerService, startRemoteServerIfAutoStart } from './services/remoteServerService';
import { initStudioManager } from './services/studioManagerService';
import { initVerifyLedger } from './services/verifyLedger';

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  const iconPath = path.join(__dirname, '../build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  const isMac = process.platform === 'darwin';
  mainWindow = new BrowserWindow({
    width: 1540,
    height: 920,
    minWidth: 1180,
    minHeight: 720,
    show: false,
    backgroundColor: '#09090b',
    icon: iconPath,
    title: 'TAHY MEDIA — Backup, Multi-Drive, RAW Culling & S-Log3 Delog',
    autoHideMenuBar: true,
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 14, y: 15 },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
  if (!app.isPackaged) {
    mainWindow.loadURL(devUrl).catch(() => {
      mainWindow?.loadFile(path.join(__dirname, '../dist/index.html'));
    });
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // Chuột phải vào ô nhập chữ (link Drive, tên Show, đường dẫn...): Cắt / Sao chép / Dán / Chọn hết
  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (!params.isEditable) return;
    const f = params.editFlags;
    Menu.buildFromTemplate([
      { label: 'Undo', role: 'undo', enabled: f.canUndo },
      { type: 'separator' },
      { label: 'Cut', role: 'cut', enabled: f.canCut },
      { label: 'Copy', role: 'copy', enabled: f.canCopy },
      { label: 'Paste', role: 'paste', enabled: f.canPaste },
      { type: 'separator' },
      { label: 'Select all', role: 'selectAll', enabled: f.canSelectAll },
    ]).popup({ window: mainWindow ?? undefined });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  // Another instance of TAHY MEDIA is already running — quit immediately to avoid black screen / cache lock
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    initVerifyLedger(app.getPath('userData'));
    initCullingService(app.getPath('userData'));
    initProToolsService(app.getPath('userData'));
    initXmpColorSyncService(app.getPath('userData'));
    protocol.handle('tahy-cull', async (request) => {
      try {
        const u = new URL(request.url);
        // v2.5.21: Authenticated Google Drive Thumbnail Proxy + Cache (không bao giờ lỗi 403/CORS/link hết hạn)
        if (u.hostname === 'drive-thumb') {
          const fileId = u.searchParams.get('id') || '';
          const accountId = u.searchParams.get('acc') || 'primary';
          const thumbnailLink = u.searchParams.get('u') || undefined;
          const szRaw = Number(u.searchParams.get('sz') || '400');
          const size = Number.isFinite(szRaw) ? szRaw : 400;
          const res = await fetchDriveThumbnailBuffer({ accountId, fileId, thumbnailLink, size });
          if (!res) return new Response('Not Found', { status: 404 });
          return new Response(new Uint8Array(res.buf), {
            status: 200,
            headers: {
              'Content-Type': res.contentType,
              'Content-Length': String(res.buf.length),
              'Cache-Control': 'public, max-age=86400',
              'Access-Control-Allow-Origin': '*',
            },
          });
        }
        const filePath = u.searchParams.get('p') || '';
        const sidecarJpgPath = u.searchParams.get('s') || undefined;
        const qRaw = u.searchParams.get('q') || 'fit';
        const quality: 'thumb' | 'fit' | 'zoom' =
          qRaw === 'thumb' ? 'thumb' : qRaw === 'zoom' ? 'zoom' : 'fit';
        const forceRegenerate = u.searchParams.get('force') === '1';
        const buf = await getCullPreviewBuffer({
          filePath,
          sidecarJpgPath,
          quality,
          forceRegenerate,
          signal: request.signal,
        });
        if (!buf) return new Response('Not Found', { status: 404 });
        const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
        return new Response(new Uint8Array(buf), {
          status: 200,
          headers: {
            'Content-Type': isPng ? 'image/png' : 'image/jpeg',
            'Content-Length': String(buf.length),
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Access-Control-Allow-Origin': '*',
          },
        });
      } catch {
        return new Response('Error', { status: 500 });
      }
    });
    initCullAiCacheStore(app.getPath('userData'));
    initCullSessionStore(app.getPath('userData'));
    initCullPresetsStore(app.getPath('userData'));
    initTasteProfileStore(app.getPath('userData'));
    initPhotographersStore(app.getPath('userData'));
    initLutService(app.getPath('userData'));
    initTelegramService(app.getPath('userData'));
    initStudioManager(app.getPath('userData'));
    initRemoteServerService(app.getPath('userData'), [
      path.join(__dirname, '../build/icon.png'),
      path.join(app.getAppPath(), 'build/icon.png'),
      path.join(app.getAppPath(), 'src/assets/tahy-logo.png'),
    ]);
    void startRemoteServerIfAutoStart();
    initShotDateCache(app.getPath('userData'));
    initGoogleDriveStorage(app.getPath('userData'), [
      process.resourcesPath, // bản đã đóng gói: resources/google-oauth-client.json
      path.join(app.getAppPath(), 'build'), // npm run dev: build/google-oauth-client.json
    ]);
    registerIpcHandlers(createIpcContext(() => mainWindow));
    void cleanupOrphanPackTempDirs();
    void cleanupOrphanUploadCompressDirs();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      } else if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      }
    });
  });
}

let shutdownPromise: Promise<void> | null = null;
function runShutdownOnce(): Promise<void> {
  if (!shutdownPromise) {
    shutdownPromise = shutdownBackgroundJobs().finally(() => {
      shutdownPromise = null;
    });
  }
  return shutdownPromise;
}

app.on('before-quit', () => {
  stopDriveWatcher();
  flushShotDateCache();
  void runShutdownOnce();
});

app.on('window-all-closed', async () => {
  flushShotDateCache();
  await runShutdownOnce();
  if (process.platform !== 'darwin') {
    stopDriveWatcher();
    app.quit();
  }
});
