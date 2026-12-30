import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { dialog, powerSaveBlocker } from 'electron';
import exifr from 'exifr';
import { pickSmartAlbumCover } from './aiCoverPicker';
import { errorMessage } from '../lib/errors';
import { TAHY_WEDDING_LOGO_BASE64 } from '../lib/weddingLogoBase64';
import { generateQrDataUrl } from '../lib/qrSvg';
import { ZipStoreStreamWriter } from '../lib/zipStoreStream';
import { formatBytes, parseGoogleDriveFolderId, toShowFolderName } from '../shared';
import { RAW_EXT_SET, VIDEO_EXT_SET } from '../shared/mediaExtensions';
import { getFooterProfileByCategory } from './footerProfilesStore';
import {
  deleteFaceIndex,
  loadFaceIndex,
  mergeFaceIndex,
  resolveFaceModelsDir,
  searchFaceIndex,
} from './faceIndexStore';
import {
  addClientVideoNote,
  createClientLink,
  deleteClientLink,
  getClientLink,
  getClientLinkBySlug,
  listClientLinks,
  markClientLinkSubmitted,
  saveClientSourcePicks,
  setClientLinkNote,
  setClientLinkPick,
  updateClientLink,
} from './clientLinksStore';
import { streamAuthorizedDriveVideoFile } from './videoProxyService';
import type {
  ClientAlbumLink,
  ClientCoverCandidate,
  ClientLinksOverview,
  ClientTunnelRequest,
  CollectClientPicksResult,
  CreateClientLinkInput,
  CullItem,
  CullLabelColor,
  DriveAccountId,
  FaceIndexPhotoRecord,
  RemoteServerConfig,
  RemoteServerStatus,
  UpdateClientLinkPatch,
} from '../shared/types';
import {
  clearDriveThumbCache,
  copyClientPicksOnDrive,
  fetchDriveThumbnailBytes,
  getDriveAlbumPhotoInSandbox,
  initRemoteDriveAlbumCache,
  invalidateDriveAlbumCache,
  listDriveAlbumPhotos,
  openDriveOriginalReadableStream,
  streamDriveOriginalFile,
} from './remoteDriveAlbum';
import { runCopyAndVerify } from './copyVerifyService';
import { clearCullPreviewCache, copyCullSelects, saveCullMetadata, scanFolderForCulling } from './cullingService';
import { listSystemDrives } from './diskService';
import {
  copyDriveToDrive,
  createDriveFolder,
  downloadDriveToLocal,
  getDriveAuthStatus,
  listAllDriveAuthStatuses,
  listDriveFolders,
  listPendingUploadCheckpoints,
  shareDriveItem,
  uploadProjectToDrive,
} from './googleDriveService';
import { getLutConfig, renderDelogProxies } from './lutService';
import {
  clearMobilePreviewCache,
  exportSameDayExpress,
  getMobileCompressedPreview,
  initRemoteMediaService,
  streamMobileVideo,
} from './remoteMediaService';
import {
  clearScrubSpriteCache,
  getOrBuildScrubSpriteSheet,
  getScrubSpriteMeta,
  initScrubSpriteService,
  warmupScrubSprites,
} from './scrubSpriteService';
import { renderAdminMobileHtml, renderClientPickHtml } from './remoteMobileHtml';
import { sendDriveTelegramReport, sendTelegramMessage } from './telegramService';
import { listStudioShows } from './studioManagerService';
import {
  deleteAlbumFromCloudKv,
  getCloud247Origin,
  isCloud247Enabled,
  syncAlbumToCloudKv,
  syncFacesToCloudKv,
} from './cloudflareCloudService';

interface RemoteJobState {
  running: boolean;
  kind: 'idle' | 'copy' | 'upload' | 'chain' | 'transfer' | 'delog' | 'collect' | 'express';
  stage: string;
  percent: number;
  speedMBs: number;
  doneFiles: number;
  totalFiles: number;
  error: string | null;
  failedFiles: string[];
  finishedAt: number | null;
  resultLink?: string;
  resultMessage?: string;
  /** v1.8.2: Hiển thị tuyến Từ → Đến trực tiếp trên Mobile Remote */
  sourceText?: string;
  destText?: string;
  destLink?: string;
}

let server: http.Server | null = null;
let blockerId: number | null = null;
let inactivityTimer: NodeJS.Timeout | null = null;
let lastActivityMs = Date.now();
let sessionTokens = new Set<string>();
let clientToken = randomBytes(8).toString('hex');
let clientSessionTokens = new Set<string>();
const clientSessionTokensByToken = new Map<string, Set<string>>();
let clientSource: 'local' | 'drive' = 'local';
let clientAlbumDir = '';
let clientDriveAccountId = 'primary';
let clientDriveFolderId = '';
let clientDriveFolderName = '';
let clientTunnelProc: ChildProcess | null = null;
let clientTunnelOrigin: string | null = null;
let clientPicks = new Map<string, { name: string; filePath: string; pickedAt: number }>();
let currentUploadMBs = 0;
let configFilePath = '';
let iconPathCandidates: string[] = [];

let lastUploadParams: {
  sourceDir: string;
  accountId: string;
  parentFolderId: string;
  projectName: string;
} | null = null;

let remoteJob: RemoteJobState = {
  running: false,
  kind: 'idle',
  stage: 'Sẵn sàng',
  percent: 0,
  speedMBs: 0,
  doneFiles: 0,
  totalFiles: 0,
  error: null,
  failedFiles: [],
  finishedAt: null,
};

let config: RemoteServerConfig & {
  autoStartRemote: boolean;
  autoStartTunnel: boolean;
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
} = {
  port: 3847,
  pin: '2026',
  rootDir: '',
  inactivityMinutes: 120,
  autoSleep: false,
  autoStartRemote: true,
  autoStartTunnel: true,
  watermarkEnabled: true,
  clientMaxPicks: 0,
  clientPinEnabled: false,
  clientPin: '1234',
  clientAllowDownload: false,
  customDomain: '',
  cloudflareTunnelToken: '',
  clientCoverPhotoPath: '',
  clientAlbumTitle: '',
  geminiApiKey: '',
};

let cachedBattery: { pct: number | null; charging: boolean; checkedAt: number } = {
  pct: null,
  charging: true,
  checkedAt: 0,
};

const recentFolderPhotoPaths = new Map<string, { paths: string[]; updatedAt: number }>();

function persistConfigSync() {
  if (!configFilePath) return;
  try {
    fs.mkdirSync(path.dirname(configFilePath), { recursive: true });
    fs.writeFileSync(configFilePath, JSON.stringify(config, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

export function initRemoteServerService(userDataDir: string, candidates: string[]) {
  iconPathCandidates = candidates;
  initRemoteMediaService(userDataDir);
  initScrubSpriteService(userDataDir);
  initRemoteDriveAlbumCache(userDataDir);
  configFilePath = path.join(userDataDir, 'remote-config.json');
  try {
    if (fs.existsSync(configFilePath)) {
      const saved = JSON.parse(fs.readFileSync(configFilePath, 'utf8')) as Partial<RemoteServerConfig>;
      if (typeof saved.pin === 'string' && /^\d{4,8}$/.test(saved.pin.trim())) config.pin = saved.pin.trim();
      if (typeof saved.port === 'number' && saved.port >= 1024 && saved.port <= 65535) config.port = saved.port;
      if (typeof saved.rootDir === 'string') config.rootDir = saved.rootDir;
      if (typeof saved.inactivityMinutes === 'number') config.inactivityMinutes = saved.inactivityMinutes;
      if (typeof saved.autoSleep === 'boolean') config.autoSleep = saved.autoSleep;
      if (typeof saved.autoStartRemote === 'boolean') config.autoStartRemote = saved.autoStartRemote;
      if (typeof saved.autoStartTunnel === 'boolean') config.autoStartTunnel = saved.autoStartTunnel;
      if (typeof saved.watermarkEnabled === 'boolean') config.watermarkEnabled = saved.watermarkEnabled;
      if (typeof saved.clientMaxPicks === 'number' && saved.clientMaxPicks >= 0) config.clientMaxPicks = Math.floor(saved.clientMaxPicks);
      if (typeof saved.clientPinEnabled === 'boolean') config.clientPinEnabled = saved.clientPinEnabled;
      if (typeof saved.clientPin === 'string' && /^\d{4,6}$/.test(saved.clientPin.trim())) config.clientPin = saved.clientPin.trim();
      if (typeof saved.clientAllowDownload === 'boolean') config.clientAllowDownload = saved.clientAllowDownload;
      if (typeof saved.customDomain === 'string') config.customDomain = saved.customDomain.trim();
      if (typeof saved.cloudflareTunnelToken === 'string') config.cloudflareTunnelToken = saved.cloudflareTunnelToken.trim();
      if (typeof saved.clientCoverPhotoPath === 'string') config.clientCoverPhotoPath = saved.clientCoverPhotoPath.trim();
      if (typeof saved.clientAlbumTitle === 'string') config.clientAlbumTitle = saved.clientAlbumTitle.trim();
      if (typeof saved.geminiApiKey === 'string') config.geminiApiKey = saved.geminiApiKey.trim();
    } else {
      config.pin = String(Math.floor(1000 + Math.random() * 9000));
      persistConfigSync();
    }
  } catch {
    // keep defaults
  }
}

export function setRemoteUploadSpeed(mbPerSec: number) {
  currentUploadMBs = Number.isFinite(mbPerSec) && mbPerSec > 0 ? mbPerSec : 0;
}

export async function handleRemoteAutoSleepIfNeeded(summaryText?: string) {
  if (!config.autoSleep) return;
  if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) {
    powerSaveBlocker.stop(blockerId);
    blockerId = null;
  }
  if (summaryText) {
    await sendTelegramMessage(`🌙 TAHY MEDIA Auto-Sleep: ${summaryText}\nĐã tắt giữ thức để Mac nghỉ tự nhiên.`).catch(() => {});
  }
}

function isTailscaleIp(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

function detectNetworkIps(): { lanIp: string | null; tailscaleIp: string | null } {
  const nets = os.networkInterfaces();
  let lanIp: string | null = null;
  let tailscaleIp: string | null = null;
  for (const entries of Object.values(nets)) {
    for (const info of entries ?? []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (isTailscaleIp(info.address)) {
        if (!tailscaleIp) tailscaleIp = info.address;
      } else if (!lanIp) {
        lanIp = info.address;
      }
    }
  }
  return { lanIp, tailscaleIp };
}

function isInsideDir(baseDir: string, targetPath: string): boolean {
  if (!baseDir || !targetPath) return false;
  const root = path.resolve(baseDir);
  const resolved = path.resolve(targetPath);
  return resolved === root || resolved.startsWith(root + path.sep);
}

function activeClientDir(): string {
  return clientAlbumDir && fs.existsSync(clientAlbumDir) ? clientAlbumDir : config.rootDir;
}

function isInsideClientSandbox(targetPath: string): boolean {
  return isInsideDir(activeClientDir(), targetPath);
}

function getLeafAlbumName(rawName: string): string {
  const clean = String(rawName || '').trim();
  if (!clean) return 'Album';
  const parts = clean.split(/[›>/\\]+/).map((s) => s.trim()).filter(Boolean);
  return parts[parts.length - 1] || clean;
}

function slugifyAlbumName(name: string): string {
  const ascii = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return ascii || randomBytes(6).toString('hex');
}

function normalizeCustomDomain(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}
function resolveCloudflaredBin(): string | null {
  const candidates =
    process.platform === 'darwin'
      ? ['/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', 'cloudflared']
      : process.platform === 'win32'
      ? ['cloudflared.exe', 'cloudflared']
      : ['/usr/local/bin/cloudflared', '/usr/bin/cloudflared', 'cloudflared'];
  for (const c of candidates) {
    if (c.includes('/') && fs.existsSync(c)) return c;
  }
  return 'cloudflared';
}

export async function startClientTunnel(
  reqOrDir: ClientTunnelRequest | string,
  maxPicksLegacy?: number
): Promise<{ ok: boolean; status?: RemoteServerStatus; error?: string }> {
  const req: ClientTunnelRequest =
    typeof reqOrDir === 'string'
      ? { source: 'local', albumDir: reqOrDir, maxPicks: maxPicksLegacy }
      : reqOrDir;

  const source: 'local' | 'drive' = req.source === 'drive' ? 'drive' : 'local';
  const targetDir = (req.albumDir || config.rootDir || '').trim();
  const driveAcc = (req.driveAccountId || 'primary').trim();
  const driveFid = parseGoogleDriveFolderId(req.driveFolderId || '') || (req.driveFolderId || '').trim();
  const driveFname = (req.driveFolderName || '').trim();

  if (source === 'local') {
    if (!targetDir || !fs.existsSync(targetDir)) {
      return { ok: false, error: 'Hãy chọn đúng 1 thư mục Album trên ổ cứng (SSD) trước khi mở link Khách chọn.' };
    }
  } else {
    if (!driveFid) {
      return { ok: false, error: 'Hãy chọn đúng 1 thư mục Album trên Google Drive trước khi mở link Khách chọn.' };
    }
    try {
      await listDriveAlbumPhotos(driveAcc, driveFid, true);
    } catch (err) {
      return { ok: false, error: `Không đọc được thư mục Google Drive: ${errorMessage(err)}` };
    }
  }

  if (typeof req.maxPicks === 'number' && req.maxPicks >= 0) {
    config.clientMaxPicks = Math.floor(req.maxPicks);
  }
  if (typeof req.clientPinEnabled === 'boolean') {
    config.clientPinEnabled = req.clientPinEnabled;
  }
  if (typeof req.clientPin === 'string' && /^\d{4,6}$/.test(req.clientPin.trim())) {
    config.clientPin = req.clientPin.trim();
  }
  if (typeof req.clientAllowDownload === 'boolean') {
    config.clientAllowDownload = req.clientAllowDownload;
  }
  if (typeof req.customDomain === 'string') {
    config.customDomain = req.customDomain.trim();
  }
  if (typeof req.cloudflareTunnelToken === 'string') {
    config.cloudflareTunnelToken = req.cloudflareTunnelToken.trim();
  }
  if (typeof req.clientCoverPhotoPath === 'string') {
    config.clientCoverPhotoPath = req.clientCoverPhotoPath.trim();
  }
  if (typeof req.clientAlbumTitle === 'string') {
    config.clientAlbumTitle = req.clientAlbumTitle.trim();
  }
  persistConfigSync();

  if (!server || !server.listening) {
    await startRemoteServer({ rootDir: config.rootDir || targetDir });
  }
  await stopClientTunnel();

  clientSource = source;
  clientAlbumDir = source === 'local' ? targetDir : '';
  clientDriveAccountId = driveAcc;
  clientDriveFolderId = source === 'drive' ? driveFid : '';
  clientDriveFolderName = source === 'drive' ? driveFname || 'Album Google Drive' : '';

  const leafTitle =
    config.clientAlbumTitle ||
    (source === 'drive'
      ? getLeafAlbumName(clientDriveFolderName)
      : getLeafAlbumName(path.basename(targetDir)));
  const useNamedTunnel = Boolean(config.customDomain && config.cloudflareTunnelToken);
  clientToken = useNamedTunnel ? slugifyAlbumName(leafTitle) : randomBytes(10).toString('hex');
  clientSessionTokens.clear();
  clientPicks.clear();

  // Nếu chủ máy chưa chọn tay ảnh bìa, tự chạy chọn ảnh bìa thông minh (AI / landscape fallback)
  if (!config.clientCoverPhotoPath) {
    void autoPickClientCover({
      source,
      albumName: leafTitle,
      albumDir: targetDir,
      driveAccountId: driveAcc,
      driveFolderId: driveFid,
    }).catch(() => {});
  }

  const bin = resolveCloudflaredBin();
  if (!bin) {
    return { ok: false, error: 'Chưa cài cloudflared. Hãy mở Terminal chạy: brew install cloudflared' };
  }

  // #6: Cloudflare Named Tunnel (Custom Domain) khi đã cấu hình đủ Tên miền + Tunnel Token
  if (useNamedTunnel) {
    const cleanOrigin = normalizeCustomDomain(config.customDomain);
    return new Promise((resolve) => {
      let settled = false;
      let proc: ChildProcess;
      try {
        proc = spawn(bin, ['tunnel', '--no-autoupdate', 'run', '--token', config.cloudflareTunnelToken], {
          windowsHide: true,
        });
      } catch {
        resolve({ ok: false, error: 'Chưa cài cloudflared. Mở Terminal chạy: brew install cloudflared' });
        return;
      }

      const okTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        clientTunnelProc = proc;
        clientTunnelOrigin = cleanOrigin;
        resolve({ ok: true, status: getRemoteServerStatus() });
      }, 3000);

      const onData = (chunk: Buffer) => {
        const txt = chunk.toString('utf8');
        if (/Registered tunnel connection|Connection .* registered/i.test(txt) && !settled) {
          settled = true;
          clearTimeout(okTimer);
          clientTunnelProc = proc;
          clientTunnelOrigin = cleanOrigin;
          resolve({ ok: true, status: getRemoteServerStatus() });
        }
      };
      proc.stdout?.on('data', onData);
      proc.stderr?.on('data', onData);
      proc.on('error', () => {
        if (settled) return;
        settled = true;
        clearTimeout(okTimer);
        resolve({ ok: false, error: 'Chưa cài cloudflared. Mở Terminal chạy: brew install cloudflared' });
      });
      proc.on('exit', () => {
        if (clientTunnelProc === proc) {
          clientTunnelProc = null;
          clientTunnelOrigin = null;
        }
        if (!settled) {
          settled = true;
          clearTimeout(okTimer);
          resolve({ ok: false, error: 'Cloudflare Named Tunnel thoát sớm — hãy kiểm tra lại Tunnel Token.' });
        }
      });
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    let proc: ChildProcess;
    try {
      proc = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${config.port}`], {
        windowsHide: true,
      });
    } catch {
      resolve({ ok: false, error: 'Chưa cài cloudflared. Mở Terminal chạy: brew install cloudflared' });
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      resolve({ ok: false, error: 'Quá thời gian kết nối Cloudflare Tunnel (18s). Kiểm tra mạng và thử lại.' });
    }, 18_000);

    const onOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        clientTunnelProc = proc;
        clientTunnelOrigin = m[0];
        resolve({ ok: true, status: getRemoteServerStatus() });
      }
    };

    proc.stdout?.on('data', onOutput);
    proc.stderr?.on('data', onOutput);
    proc.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: 'Chưa cài cloudflared trên máy. Mở Terminal chạy: brew install cloudflared' });
    });
    proc.on('exit', () => {
      if (clientTunnelProc === proc) {
        clientTunnelProc = null;
        clientTunnelOrigin = null;
      }
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, error: 'cloudflared thoát sớm. Kiểm tra cài đặt: brew install cloudflared' });
      }
    });
  });
}

export async function stopClientTunnel(): Promise<RemoteServerStatus> {
  if (clientTunnelProc) {
    const p = clientTunnelProc;
    clientTunnelProc = null;
    try {
      p.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  clientTunnelOrigin = null;
  clientAlbumDir = '';
  clientDriveFolderId = '';
  clientDriveFolderName = '';
  clientSource = 'local';
  clientSessionTokens.clear();
  clientToken = randomBytes(10).toString('hex'); // Hủy ngay token cũ
  return getRemoteServerStatus();
}

export async function copyActiveClientPicksToDrive() {
  if (clientSource !== 'drive' || !clientDriveFolderId) {
    return { ok: false, copied: 0, error: 'Chỉ áp dụng khi Album đang mở từ nguồn Google Drive.' };
  }
  const fileIds = Array.from(clientPicks.keys());
  return copyClientPicksOnDrive(clientDriveAccountId, clientDriveFolderId, fileIds);
}

/** Lấy TOÀN BỘ danh sách ảnh trong album (chỉ metadata nhẹ, thumbnail load lazy từng tấm không giới hạn số lượng). */
export async function listClientCoverCandidates(req: {
  source: 'local' | 'drive';
  albumDir?: string;
  driveAccountId?: DriveAccountId;
  driveFolderId?: string;
}): Promise<{ ok: boolean; items: ClientCoverCandidate[]; error?: string }> {
  try {
    if (req.source === 'drive') {
      const fid = parseGoogleDriveFolderId(req.driveFolderId || '') || (req.driveFolderId || '').trim();
      const acc = req.driveAccountId || 'primary';
      if (!fid) return { ok: false, items: [], error: 'Chưa chọn thư mục Album trên Google Drive.' };
      const list = await listDriveAlbumPhotos(acc, fid);
      return {
        ok: true,
        items: list.map((it) => ({ id: it.id, name: it.name })),
      };
    }

    const dir = (req.albumDir || config.rootDir || '').trim();
    if (!dir || !fs.existsSync(dir)) return { ok: false, items: [], error: 'Thư mục Album SSD không tồn tại.' };
    const scan = await scanFolderForCulling(dir);
    const list = deduplicateRawJpg(scan.items);
    return {
      ok: true,
      items: list.map((it) => ({ id: it.path, name: it.name, rating: it.rating })),
    };
  } catch (err) {
    return { ok: false, items: [], error: errorMessage(err) };
  }
}

/** Lazy-load thumbnail 280px cho 1 ảnh bìa ứng viên (dùng được cả khi Remote server đang tắt). */
export async function getClientCoverThumb(req: {
  source: 'local' | 'drive';
  id: string;
  driveAccountId?: DriveAccountId;
  driveFolderId?: string;
}): Promise<string | null> {
  try {
    let buf: Buffer | null = null;
    if (req.source === 'drive' && req.driveFolderId) {
      const fid = parseGoogleDriveFolderId(req.driveFolderId) || req.driveFolderId;
      buf = await fetchDriveThumbnailBytes(req.driveAccountId || 'primary', fid, req.id, 280);
    } else if (req.id && fs.existsSync(req.id)) {
      buf = await getMobileCompressedPreview(req.id, 'cover');
    }
    return buf ? `data:image/jpeg;base64,${buf.toString('base64')}` : null;
  } catch {
    return null;
  }
}

/** Mở hộp thoại chọn 1 ảnh bất kỳ từ máy làm ảnh bìa Hero Cover. */
export async function pickCustomCoverImage(): Promise<string | null> {
  const res = await dialog.showOpenDialog({
    title: 'Chọn ảnh bìa (Hero Cover) từ máy tính',
    properties: ['openFile'],
    filters: [{ name: 'Ảnh', extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'arw', 'cr2', 'cr3', 'nef', 'dng'] }],
  });
  if (res.canceled || !res.filePaths[0]) return null;
  config.clientCoverPhotoPath = res.filePaths[0];
  persistConfigSync();
  return res.filePaths[0];
}

/** AI tự chọn ảnh bìa theo loại tiệc (Gemini 2.5 Flash / 2.0 Flash) + fallback landscape/XMP nội bộ không báo lỗi. */
export async function autoPickClientCover(req: {
  source: 'local' | 'drive';
  albumName: string;
  albumDir?: string;
  driveAccountId?: DriveAccountId;
  driveFolderId?: string;
}): Promise<{ ok: boolean; id?: string; name?: string; method?: 'gemini' | 'fallback'; category?: string; error?: string }> {
  const cand = await listClientCoverCandidates({
    source: req.source,
    albumDir: req.albumDir,
    driveAccountId: req.driveAccountId,
    driveFolderId: req.driveFolderId,
  });
  if (!cand.ok || !cand.items.length) {
    return { ok: false, error: cand.error || 'Album chưa có ảnh.' };
  }
  const picked = await pickSmartAlbumCover({
    albumName: req.albumName || config.clientAlbumTitle || 'Album',
    source: req.source,
    items: cand.items,
    geminiApiKey: config.geminiApiKey,
    driveAccountId: req.driveAccountId,
    driveFolderId: req.driveFolderId ? parseGoogleDriveFolderId(req.driveFolderId) || req.driveFolderId : undefined,
  });
  if (!picked) return { ok: false, error: 'Không chọn được ảnh bìa.' };
  config.clientCoverPhotoPath = picked.id;
  persistConfigSync();
  return { ok: true, id: picked.id, name: picked.name, method: picked.method, category: picked.category };
}

/** v1.5.5: Khởi chạy 1 Cloudflare Tunnel chung duy nhất cho mọi album trong tab GỬI KHÁCH. */
export async function startSharedClientTunnel(opts?: {
  customDomain?: string;
  cloudflareTunnelToken?: string;
}): Promise<{ ok: boolean; tunnelOrigin?: string | null; error?: string }> {
  if (opts?.customDomain !== undefined) config.customDomain = opts.customDomain.trim();
  if (opts?.cloudflareTunnelToken !== undefined) config.cloudflareTunnelToken = opts.cloudflareTunnelToken.trim();
  if (opts?.customDomain !== undefined || opts?.cloudflareTunnelToken !== undefined) persistConfigSync();

  if (!server || !server.listening) {
    await startRemoteServer();
  }
  if (clientTunnelOrigin && clientTunnelProc) {
    return { ok: true, tunnelOrigin: clientTunnelOrigin };
  }

  const bin = resolveCloudflaredBin();
  if (!bin) {
    return { ok: false, error: 'Chưa cài cloudflared. Hãy mở Terminal chạy: brew install cloudflared' };
  }

  const useNamedTunnel = Boolean(config.customDomain && config.cloudflareTunnelToken);
  if (useNamedTunnel) {
    const cleanOrigin = normalizeCustomDomain(config.customDomain);
    return new Promise((resolve) => {
      let settled = false;
      let proc: ChildProcess;
      try {
        proc = spawn(bin, ['tunnel', '--no-autoupdate', 'run', '--token', config.cloudflareTunnelToken], {
          windowsHide: true,
        });
      } catch {
        resolve({ ok: false, error: 'Chưa cài cloudflared. Mở Terminal chạy: brew install cloudflared' });
        return;
      }
      const okTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        clientTunnelProc = proc;
        clientTunnelOrigin = cleanOrigin;
        resolve({ ok: true, tunnelOrigin: cleanOrigin });
      }, 3000);
      const onData = (chunk: Buffer) => {
        if (/Registered tunnel connection|Connection .* registered/i.test(chunk.toString('utf8')) && !settled) {
          settled = true;
          clearTimeout(okTimer);
          clientTunnelProc = proc;
          clientTunnelOrigin = cleanOrigin;
          resolve({ ok: true, tunnelOrigin: cleanOrigin });
        }
      };
      proc.stdout?.on('data', onData);
      proc.stderr?.on('data', onData);
      proc.on('error', () => {
        if (settled) return;
        settled = true;
        clearTimeout(okTimer);
        resolve({ ok: false, error: 'Chưa cài cloudflared. Mở Terminal chạy: brew install cloudflared' });
      });
      proc.on('exit', () => {
        if (clientTunnelProc === proc) {
          clientTunnelProc = null;
          clientTunnelOrigin = null;
        }
        if (!settled) {
          settled = true;
          clearTimeout(okTimer);
          resolve({ ok: false, error: 'Cloudflare Named Tunnel thoát sớm — hãy kiểm tra lại Tunnel Token.' });
        }
      });
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    let proc: ChildProcess;
    try {
      proc = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${config.port}`], {
        windowsHide: true,
      });
    } catch {
      resolve({ ok: false, error: 'Chưa cài cloudflared. Mở Terminal chạy: brew install cloudflared' });
      return;
    }
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
      resolve({ ok: false, error: 'Quá thời gian kết nối Cloudflare Tunnel (18s). Kiểm tra mạng và thử lại.' });
    }, 18_000);
    const onOutput = (chunk: Buffer) => {
      const m = chunk.toString('utf8').match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        clientTunnelProc = proc;
        clientTunnelOrigin = m[0];
        resolve({ ok: true, tunnelOrigin: m[0] });
      }
    };
    proc.stdout?.on('data', onOutput);
    proc.stderr?.on('data', onOutput);
    proc.on('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: 'Chưa cài cloudflared trên máy. Mở Terminal chạy: brew install cloudflared' });
    });
    proc.on('exit', () => {
      if (clientTunnelProc === proc) {
        clientTunnelProc = null;
        clientTunnelOrigin = null;
      }
    });
  });
}

export function getClientLinksOverview(): ClientLinksOverview {
  const { lanIp } = detectNetworkIps();
  const serverRunning = Boolean(server && server.listening);
  return {
    links: listClientLinks(),
    tunnelRunning: Boolean(clientTunnelOrigin && clientTunnelProc),
    autoStartTunnel: config.autoStartTunnel,
    tunnelOrigin: clientTunnelOrigin,
    lanOrigin: lanIp ? `http://${lanIp}:${config.port}` : `http://127.0.0.1:${config.port}`,
    serverRunning,
    customDomain: config.customDomain,
    cloudflareTunnelToken: config.cloudflareTunnelToken,
    geminiApiKey: config.geminiApiKey,
    cloudEnabled: isCloud247Enabled(),
    cloudOrigin: getCloud247Origin(),
  };
}

export async function createManagedClientLink(
  input: CreateClientLinkInput
): Promise<{ ok: boolean; link?: ClientAlbumLink; error?: string }> {
  const hasVideo = Boolean(
    input.videoDelivery &&
      ((input.videoDelivery.deliverables?.length || 0) > 0 || (input.videoDelivery.sourceClips?.length || 0) > 0)
  );
  if (input.sourceType === 'drive') {
    if (!input.driveFolderId?.trim() && !hasVideo) {
      return { ok: false, error: 'Chưa chọn thư mục Album trên Google Drive (hoặc thêm Video / Source Gốc).' };
    }
  } else {
    if (!input.albumDir?.trim() || !fs.existsSync(input.albumDir.trim())) {
      return { ok: false, error: 'Thư mục Album SSD không tồn tại.' };
    }
  }
  const link = createClientLink(input);
  if (!server || !server.listening) {
    void startRemoteServer().catch(() => {});
  }
  if (link.sourceType === 'drive') {
    void syncAlbumToCloudKv(link).catch(() => {});
  }
  if (!link.coverPhoto && (link.sourceType === 'ssd' || link.driveFolderId)) {
    void autoPickClientCover({
      source: link.sourceType === 'drive' ? 'drive' : 'local',
      albumName: link.title,
      albumDir: link.albumDir,
      driveAccountId: link.driveAccountId,
      driveFolderId: link.driveFolderId,
    })
      .then((res) => {
        if (res.ok && res.id) {
          const updated = updateClientLink(link.token, { coverPhoto: res.id });
          if (updated && updated.sourceType === 'drive') {
            void syncAlbumToCloudKv(updated).catch(() => {});
          }
        }
      })
      .catch(() => {});
  }
  return { ok: true, link };
}

export async function updateManagedClientLink(
  token: string,
  patch: UpdateClientLinkPatch
): Promise<{ ok: boolean; link?: ClientAlbumLink; photoCount?: number; error?: string }> {
  const prev = getClientLink(token);
  const previousSlug = prev?.slug;
  const sourceChanged = Boolean(
    (patch.driveFolderId && patch.driveFolderId.trim() !== (prev?.driveFolderId || '')) ||
      (patch.albumDir && patch.albumDir.trim() !== (prev?.albumDir || ''))
  );
  if (patch.albumDir && !fs.existsSync(patch.albumDir.trim())) {
    return { ok: false, error: 'Thư mục ảnh SSD mới không tồn tại.' };
  }

  let updated = updateClientLink(token, patch);
  if (!updated) return { ok: false, error: 'Không tìm thấy link album.' };
  if (patch.pin !== undefined) {
    clientSessionTokensByToken.delete(token);
  }

  let photoCount: number | undefined;
  if (sourceChanged) {
    // Xóa cache thư mục cũ & quét lại toàn bộ ảnh trong thư mục mới
    if (prev?.sourceType === 'drive' && prev.driveFolderId) {
      invalidateDriveAlbumCache(prev.driveAccountId || 'primary', prev.driveFolderId);
    }
    if (updated.sourceType === 'drive' && updated.driveFolderId) {
      const acc = updated.driveAccountId || 'primary';
      invalidateDriveAlbumCache(acc, updated.driveFolderId);
      try {
        const freshPhotos = await listDriveAlbumPhotos(acc, updated.driveFolderId, true);
        photoCount = freshPhotos.length;
        // Nếu ảnh bìa cũ không phải file local tùy chỉnh và không còn nằm trong thư mục mới -> tự chọn bìa mới
        const curCover = (updated.coverPhoto || '').trim();
        const isLocalCustomCover = Boolean(curCover && (curCover.includes('/') || curCover.includes('\\')) && fs.existsSync(curCover));
        if (!isLocalCustomCover && (!curCover || !freshPhotos.some((p) => p.id === curCover))) {
          const nextCover = freshPhotos[0]?.id || '';
          updated = updateClientLink(token, { coverPhoto: nextCover }) || updated;
        }
      } catch (err) {
        return { ok: false, error: `Không đọc được thư mục Google Drive mới: ${errorMessage(err)}` };
      }
      await syncAlbumToCloudKv(updated, previousSlug).catch(() => {});
    } else if (updated.sourceType === 'ssd' && updated.albumDir) {
      try {
        const files = fs
          .readdirSync(updated.albumDir)
          .filter((f) => !f.startsWith('.') && /\.(jpe?g|png|webp|heic|arw|cr2|cr3|nef|dng|raf)$/i.test(f));
        photoCount = files.length;
        const curCover = (updated.coverPhoto || '').trim();
        if (!curCover || !fs.existsSync(curCover)) {
          const nextCover = files[0] ? path.join(updated.albumDir, files[0]) : '';
          updated = updateClientLink(token, { coverPhoto: nextCover }) || updated;
        }
      } catch {
        // ignore count error
      }
    }
  } else if (updated.sourceType === 'drive') {
    void syncAlbumToCloudKv(updated, previousSlug).catch(() => {});
  }

  return { ok: true, link: updated, photoCount };
}

export function deleteManagedClientLink(token: string): { ok: boolean } {
  const existing = getClientLink(token);
  clientSessionTokensByToken.delete(token);
  deleteFaceIndex(token);
  void deleteAlbumFromCloudKv(token, existing?.slug).catch(() => {});
  return { ok: deleteClientLink(token) };
}

/** v1.6.0: Lấy danh sách ảnh của album để quét khuôn mặt offline trên Electron Renderer. */
export async function listPhotosForFaceScan(token: string): Promise<{
  ok: boolean;
  source: 'local' | 'drive';
  driveAccountId?: string;
  driveFolderId?: string;
  items: { id: string; name: string }[];
  alreadyScannedIds?: string[];
  error?: string;
}> {
  const link = getClientLink(token);
  if (!link) return { ok: false, source: 'local', items: [], error: 'Không tìm thấy link album.' };
  const alreadyScannedIds = loadFaceIndex(token).map((r) => r.id);
  try {
    if (link.sourceType === 'drive' && link.driveFolderId) {
      const acc = link.driveAccountId || 'primary';
      const photos = await listDriveAlbumPhotos(acc, link.driveFolderId);
      return {
        ok: true,
        source: 'drive',
        driveAccountId: acc,
        driveFolderId: link.driveFolderId,
        items: photos.map((p) => ({ id: p.id, name: p.name })),
        alreadyScannedIds,
      };
    }
    if (!link.albumDir || !fs.existsSync(link.albumDir)) {
      return { ok: false, source: 'local', items: [], error: 'Thư mục Album SSD không tồn tại.' };
    }
    const scan = await scanFolderForCulling(link.albumDir);
    const items = deduplicateRawJpg(scan.items).map((p) => ({ id: p.path, name: p.name }));
    return { ok: true, source: 'local', items, alreadyScannedIds };
  } catch (err) {
    return { ok: false, source: 'local', items: [], error: errorMessage(err) };
  }
}

/** Lấy thumbnail ~800px để nhận diện tốt ảnh đông người (Drive =s800, SSD loupe cache). */
export async function getFaceScanThumb(req: {
  source: 'local' | 'drive';
  id: string;
  driveAccountId?: DriveAccountId;
  driveFolderId?: string;
}): Promise<string | null> {
  try {
    let buf: Buffer | null = null;
    if (req.source === 'drive' && req.driveFolderId) {
      const fid = parseGoogleDriveFolderId(req.driveFolderId) || req.driveFolderId;
      buf = await fetchDriveThumbnailBytes(req.driveAccountId || 'primary', fid, req.id, 800);
    } else if (req.id && fs.existsSync(req.id)) {
      buf = await getMobileCompressedPreview(req.id, 'loupe');
    }
    return buf ? `data:image/jpeg;base64,${buf.toString('base64')}` : null;
  } catch {
    return null;
  }
}

const faceScanProgressMap = new Map<string, { scanning: boolean; done: number; total: number; percent: number }>();

export function reportFaceScanProgress(
  token: string,
  state: { scanning: boolean; done: number; total: number }
): void {
  if (!state.scanning) {
    faceScanProgressMap.delete(token);
    return;
  }
  const pct = state.total > 0 ? Math.min(99, Math.round((state.done / state.total) * 100)) : 0;
  faceScanProgressMap.set(token, {
    scanning: true,
    done: state.done,
    total: state.total,
    percent: pct,
  });
}

export function saveAlbumFaceIndex(
  token: string,
  records: FaceIndexPhotoRecord[],
  isCheckpoint = false
): { ok: boolean; totalPhotos: number; totalFaces: number } {
  const stats = mergeFaceIndex(token, records);
  if (!isCheckpoint) {
    faceScanProgressMap.delete(token);
    const updated = updateClientLink(token, {
      faceScannedCount: stats.totalPhotos,
      faceScannedAt: Date.now(),
      faceSearchEnabled: true,
    });
    if (updated && updated.sourceType === 'drive') {
      void syncFacesToCloudKv(token).catch(() => {});
      void syncAlbumToCloudKv(updated).catch(() => {});
    }
  } else {
    updateClientLink(token, {
      faceScannedCount: stats.totalPhotos,
    });
  }
  return { ok: true, ...stats };
}

export async function getFaceModelsBaseUrl(): Promise<string> {
  if (!server || !server.listening) {
    await startRemoteServer();
  }
  return `http://127.0.0.1:${config.port}/api/face-models`;
}

export async function collectClientLinkPicks(
  token: string,
  mode: 'folder' | 'xmp5' | 'drive'
): Promise<CollectClientPicksResult> {
  const link = getClientLink(token);
  if (!link) return { ok: false, count: 0, error: 'Không tìm thấy link album.' };
  if (!link.pickedFiles.length) return { ok: false, count: 0, error: 'Khách chưa chọn ảnh nào.' };

  if (link.sourceType === 'drive' || mode === 'drive') {
    if (!link.driveFolderId) return { ok: false, count: 0, error: 'Link Drive không hợp lệ.' };
    const r = await copyClientPicksOnDrive(
      link.driveAccountId || 'primary',
      link.driveFolderId,
      link.pickedFiles.map((f) => f.id)
    );
    return {
      ok: r.ok,
      count: r.copied,
      destLabel: '03_KHACH_CHON (Google Drive)',
      error: r.error,
    };
  }

  if (!link.albumDir || !fs.existsSync(link.albumDir)) {
    return { ok: false, count: 0, error: 'Thư mục Album SSD không còn tồn tại.' };
  }
  const existingPaths = link.pickedFiles.map((f) => f.id).filter((fp) => fs.existsSync(fp));
  if (!existingPaths.length) {
    return { ok: false, count: 0, error: 'Không tìm thấy file ảnh trên ổ cứng.' };
  }

  if (mode === 'xmp5') {
    const res = await saveCullMetadata({
      dirPath: link.albumDir,
      writeXmp: true,
      entries: existingPaths.map((filePath) => ({
        filePath,
        rating: 5,
        label: 'Green',
        flag: 'pick',
      })),
    });
    return {
      ok: res.ok,
      count: existingPaths.length,
      destLabel: 'Đã gán 5★ (.xmp)',
      error: res.error,
    };
  }

  const destDir = path.join(link.albumDir, '03_KHACH_CHON');
  const res = await copyCullSelects({
    sourceDir: link.albumDir,
    destDir,
    filePaths: existingPaths,
  });
  return {
    ok: res.ok,
    count: res.copiedCount,
    destLabel: destDir,
    error: res.error,
  };
}

function isInsideDirSandbox(baseDir: string | undefined, filePath: string): boolean {
  if (!baseDir || !filePath) return false;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(filePath);
  return resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep);
}

function renderClientBlockedHtml(title: string, message: string): string {
  const safeTitle = title.replace(/[<>&"]/g, '');
  const safeMsg = message.replace(/[<>&"]/g, '');
  return `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>TAHY MEDIA — ${safeTitle}</title>
<style>body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;background:#FAFAFA;color:#111827;font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:24px;}
.card{max-width:420px;width:100%;background:#fff;border:1px solid #e4e4e7;border-radius:20px;padding:32px 24px;text-align:center;box-shadow:0 12px 32px rgba(0,0,0,.08);}
img{width:56px;height:56px;border-radius:14px;margin-bottom:14px;}h1{margin:0 0 8px;font-size:20px;font-weight:800;}p{margin:0;font-size:14px;color:#52525b;line-height:1.5;}</style></head>
<body><div class="card"><img src="/logo.png" onerror="this.style.display='none'"/><h1>${safeTitle}</h1><p>${safeMsg}</p></div></body></html>`;
}

function touchActivity() {
  lastActivityMs = Date.now();
}

function resetInactivityWatchdog() {
  if (inactivityTimer) {
    clearInterval(inactivityTimer);
    inactivityTimer = null;
  }
  if (!server || config.inactivityMinutes <= 0) return;
  inactivityTimer = setInterval(() => {
    if (!server || config.inactivityMinutes <= 0) return;
    const idleMs = Date.now() - lastActivityMs;
    if (idleMs >= config.inactivityMinutes * 60_000) {
      void stopRemoteServer();
    }
  }, 30_000);
}

function readBatteryInfo(): Promise<{ pct: number | null; charging: boolean }> {
  const now = Date.now();
  if (now - cachedBattery.checkedAt < 15_000) {
    return Promise.resolve({ pct: cachedBattery.pct, charging: cachedBattery.charging });
  }
  if (process.platform !== 'darwin') {
    cachedBattery = { pct: null, charging: true, checkedAt: now };
    return Promise.resolve({ pct: null, charging: true });
  }
  return new Promise((resolve) => {
    execFile('pmset', ['-g', 'batt'], { timeout: 2000 }, (err, stdout) => {
      if (err || !stdout) {
        cachedBattery = { pct: null, charging: true, checkedAt: Date.now() };
        resolve({ pct: null, charging: true });
        return;
      }
      const m = stdout.match(/(\d+)%/);
      const pct = m ? Number(m[1]) : null;
      const charging = /AC Power|charging|charged/i.test(stdout) && !/discharging/i.test(stdout);
      cachedBattery = { pct, charging, checkedAt: Date.now() };
      resolve({ pct, charging });
    });
  });
}

async function getCurrentSsdFreeInfo(): Promise<{ ssdName: string; freeBytes: number; freeLabel: string }> {
  try {
    const drives = await listSystemDrives();
    const target = (config.rootDir || '').toLowerCase();
    // Chọn ổ có mountPath dài nhất khớp với rootDir
    const matched = drives
      .filter((d) => target && target.startsWith(d.mountPath.toLowerCase()))
      .sort((a, b) => b.mountPath.length - a.mountPath.length)[0];
    const picked = matched || drives[0];
    if (picked) {
      return {
        ssdName: picked.label || path.basename(picked.mountPath) || 'SSD',
        freeBytes: picked.freeBytes,
        freeLabel: `SSD trống ${formatBytes(picked.freeBytes)}`,
      };
    }
  } catch {
    // ignore
  }
  return { ssdName: 'SSD', freeBytes: 0, freeLabel: 'SSD --' };
}

function deduplicateRawJpg(items: CullItem[]): CullItem[] {
  const rawStems = new Set<string>();
  for (const it of items) {
    const ext = `.${it.ext.toLowerCase()}`;
    if (RAW_EXT_SET.has(ext)) {
      const stem = `${path.dirname(it.path).toLowerCase()}|${it.name.replace(/\.[^.]+$/, '').toLowerCase()}`;
      rawStems.add(stem);
    }
  }
  if (rawStems.size === 0) return items;
  return items.filter((it) => {
    const ext = it.ext.toLowerCase();
    if (ext !== 'jpg' && ext !== 'jpeg') return true;
    const stem = `${path.dirname(it.path).toLowerCase()}|${it.name.replace(/\.[^.]+$/, '').toLowerCase()}`;
    return !rawStems.has(stem);
  });
}

async function listSubfolders(rootDir: string): Promise<{ path: string; label: string }[]> {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  const out: { path: string; label: string }[] = [{ path: rootDir, label: `📁 ${path.basename(rootDir)} (Tất cả)` }];
  try {
    const entries = await fsp.readdir(rootDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      out.push({ path: path.join(rootDir, ent.name), label: `↳ ${ent.name}` });
    }
  } catch {
    // ignore
  }
  return out;
}

async function listVideosInDir(dirPath: string): Promise<{ name: string; filePath: string; sizeBytes: number }[]> {
  if (!dirPath || !fs.existsSync(dirPath)) return [];
  const out: { name: string; filePath: string; sizeBytes: number }[] = [];
  const walk = async (dir: string, depth: number) => {
    if (depth > 2 || out.length >= 200) return;
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(full, depth + 1);
      } else if (ent.isFile() && VIDEO_EXT_SET.has(path.extname(ent.name).toLowerCase())) {
        const st = await fsp.stat(full).catch(() => null);
        if (st && st.size > 1024) {
          out.push({ name: ent.name, filePath: full, sizeBytes: st.size });
        }
      }
    }
  };
  await walk(dirPath, 0);
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const ch of req) {
    const buf = Buffer.isBuffer(ch) ? ch : Buffer.from(ch);
    total += buf.length;
    if (total > 512 * 1024) break;
    chunks.push(buf);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function parseCookieValue(cookieHeader: string | undefined, name: string): string {
  if (!cookieHeader) return '';
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return '';
}

function resolveExistingFilePath(raw: string): string {
  if (!raw) return '';
  const candidates = [raw];
  try {
    const dec = decodeURIComponent(raw);
    if (dec !== raw) candidates.push(dec);
  } catch {
    // ignore malformed URI sequence
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
    const nfc = c.normalize('NFC');
    if (nfc !== c && fs.existsSync(nfc)) return nfc;
    const nfd = c.normalize('NFD');
    if (nfd !== c && fs.existsSync(nfd)) return nfd;
  }
  return '';
}

function isAuthorized(req: http.IncomingMessage, url: URL): boolean {
  const auth = String(req.headers.authorization || '');
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const hdrTok = String(req.headers['x-remote-token'] || '').trim();
  const queryTok = (url.searchParams.get('token') || url.searchParams.get('t') || '').trim();
  const cookieTok = parseCookieValue(req.headers.cookie, 'tahy_remote_token').trim();
  const tok = bearer || hdrTok || queryTok || cookieTok;
  if (tok && sessionTokens.has(tok)) return true;

  // Hỗ trợ xác thực trực tiếp qua header x-pin hoặc query ?pin=
  const rawPin = String(req.headers['x-pin'] || url.searchParams.get('pin') || '')
    .replace(/\D/g, '')
    .trim();
  const expectedPin = String(config.pin ?? '').replace(/\D/g, '').trim();
  if (rawPin && expectedPin && rawPin === expectedPin) return true;

  return false;
}

async function serveCompressedPreview(
  filePath: string,
  quality: 'scrub' | 'cover' | 'thumb' | 'loupe' | 'download',
  res: http.ServerResponse,
  allowDownload: boolean
) {
  const resolved = resolveExistingFilePath(filePath);
  if (!resolved) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const buf = await getMobileCompressedPreview(resolved, quality);
  if (!buf || buf.length === 0) {
    res.writeHead(404);
    res.end('Preview unavailable');
    return;
  }
  const headers: Record<string, string> = {
    'Content-Type': 'image/jpeg',
    'Content-Length': String(buf.length),
    'Cache-Control': 'public, max-age=86400, immutable',
  };
  if (!allowDownload) {
    headers['Content-Disposition'] = 'inline';
  }
  res.writeHead(200, headers);
  res.end(buf);
}

async function collectFilesFlat(dirPath: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string) => {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) await walk(full);
      else if (ent.isFile()) out.push(full);
    }
  };
  await walk(dirPath);
  return out;
}

function buildUploadItems(sourceDir: string, files: string[]) {
  const root = path.resolve(sourceDir);
  return files.map((fp) => {
    const relDir = path.relative(root, path.dirname(fp)).replace(/\\/g, '/');
    return {
      localPath: fp,
      remoteName: path.basename(fp),
      relativeSubdir: relDir && relDir !== '.' ? relDir : undefined,
    };
  });
}

function runUploadBackground(
  sourceDir: string,
  accountId: string,
  parentFolderId: string,
  projectName: string,
  kind: RemoteJobState['kind'] = 'upload',
  checkpoint?: { id: string; items: { localPath: string; remoteName: string; relativeSubdir?: string }[] },
  allowedExtensions?: string[]
) {
  const startedAt = Date.now();
  const destLinkInit = parentFolderId ? `https://drive.google.com/drive/folders/${parentFolderId}` : undefined;
  lastUploadParams = { sourceDir, accountId, parentFolderId, projectName };
  remoteJob = {
    running: true,
    kind,
    stage: `Đang upload "${projectName}" lên Google Drive...`,
    percent: 2,
    speedMBs: 0,
    doneFiles: 0,
    totalFiles: 0,
    error: null,
    failedFiles: [],
    finishedAt: null,
    sourceText: sourceDir,
    destText: `${accountId} / ${projectName}`,
    destLink: destLinkInit,
  };

  void (async () => {
    const auth = await getDriveAuthStatus(accountId).catch(() => null);
    const destTextResolved = `${auth?.email || accountId} / ${projectName}`;
    remoteJob.destText = destTextResolved;
    try {
      const extSet = allowedExtensions && allowedExtensions.length > 0
        ? new Set(allowedExtensions.map((e) => e.toLowerCase()))
        : null;
      const rawFiles = checkpoint ? [] : await collectFilesFlat(sourceDir);
      const filteredFiles = extSet ? rawFiles.filter((fp) => extSet.has(path.extname(fp).toLowerCase())) : rawFiles;
      const items = checkpoint ? checkpoint.items : buildUploadItems(sourceDir, filteredFiles);
      if (!items.length) throw new Error('Thư mục trống, không có file để upload.');
      remoteJob.totalFiles = items.length;
      const res = await uploadProjectToDrive(
        {
          jobId: `remote-${Date.now()}`,
          accountId,
          parentFolderId,
          folderName: projectName,
          items,
          checkpointId: checkpoint?.id,
        },
        (p) => {
          remoteJob.percent = Math.round(p.percent || 0);
          remoteJob.speedMBs = p.speedMBs || 0;
          remoteJob.doneFiles = p.filesUploaded || 0;
          remoteJob.totalFiles = p.totalFiles || items.length;
          remoteJob.stage = `Đang up (${remoteJob.doneFiles}/${remoteJob.totalFiles}): ${p.currentFile || ''}`;
          setRemoteUploadSpeed(p.status === 'uploading' ? p.speedMBs || 0 : 0);
        }
      );
      setRemoteUploadSpeed(0);
      if (res.success) {
        const finalLink =
          res.webViewLink ||
          (res.targetFolderId ? `https://drive.google.com/drive/folders/${res.targetFolderId}` : destLinkInit);
        remoteJob.running = false;
        remoteJob.percent = 100;
        remoteJob.stage = 'Hoàn tất upload Google Drive';
        remoteJob.resultLink = finalLink;
        remoteJob.destLink = finalLink;
        remoteJob.resultMessage = `Đã up ${res.filesUploaded} file lên Drive.`;
        remoteJob.finishedAt = Date.now();
        const skipped = res.dedupedFiles || 0;
        void sendDriveTelegramReport({
          status: 'success',
          taskLabel: kind === 'chain' ? 'Chạy chuỗi → Up Drive' : 'Up Ổ → Drive',
          origin: 'mobile',
          sourceText: sourceDir,
          destText: destTextResolved,
          destLink: finalLink,
          filesSuccess: Math.max(0, (res.filesUploaded || 0) - skipped),
          filesSkipped: skipped,
          filesFailed: 0,
          filesTotal: items.length,
          bytesTransferred: res.totalBytes || 0,
          durationMs: Date.now() - startedAt,
        });
        void handleRemoteAutoSleepIfNeeded(`Upload Drive "${projectName}"`);
      } else {
        throw new Error(res.error || 'Upload Drive thất bại');
      }
    } catch (err) {
      setRemoteUploadSpeed(0);
      const msg = errorMessage(err);
      remoteJob.running = false;
      remoteJob.error = msg;
      remoteJob.stage = `Lỗi upload: ${msg}`;
      remoteJob.failedFiles = [path.basename(sourceDir || projectName)];
      remoteJob.finishedAt = Date.now();
      void sendDriveTelegramReport({
        status: 'failed',
        taskLabel: kind === 'chain' ? 'Chạy chuỗi → Up Drive' : 'Up Ổ → Drive',
        origin: 'mobile',
        sourceText: sourceDir,
        destText: destTextResolved,
        destLink: destLinkInit,
        filesSuccess: remoteJob.doneFiles,
        filesFailed: Math.max(1, remoteJob.totalFiles - remoteJob.doneFiles),
        filesTotal: remoteJob.totalFiles,
        durationMs: Date.now() - startedAt,
        errors: [msg],
      });
    }
  })();
}

async function handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
  touchActivity();
  const method = req.method || 'GET';
  const url = new URL(req.url || '/', 'http://localhost');
  const p = url.pathname;

  // PWA manifest & icon
  if (method === 'GET' && p === '/manifest.json') {
    sendJson(res, 200, {
      name: 'TAHY MEDIA Remote',
      short_name: 'TAHY Remote',
      start_url: '/',
      display: 'standalone',
      background_color: '#09090b',
      theme_color: '#09090b',
      icons: [{ src: '/icon.png', sizes: '512x512', type: 'image/png' }],
    });
    return;
  }
  if (method === 'GET' && (p === '/logo-wedding.png' || p === '/favicon-wedding.png')) {
    const wedCandidates = [
      path.join(process.resourcesPath || '', 'assets', 'tahy-wedding-logo.png'),
      path.join(__dirname, '../../assets/tahy-wedding-logo.png'),
      path.join(__dirname, '../../build/tahy-wedding-logo.png'),
      path.join(process.cwd(), 'assets', 'tahy-wedding-logo.png'),
    ];
    const foundWed = wedCandidates.find((c) => fs.existsSync(c));
    const buf = foundWed
      ? await fsp.readFile(foundWed).catch(() => null)
      : Buffer.from(TAHY_WEDDING_LOGO_BASE64, 'base64');
    if (buf) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      res.end(buf);
      return;
    }
    res.writeHead(404);
    res.end();
    return;
  }
  if (method === 'GET' && (p === '/icon.png' || p === '/logo.png' || p === '/favicon.png')) {
    const found = iconPathCandidates.find((c) => fs.existsSync(c));
    if (found) {
      const buf = await fsp.readFile(found).catch(() => null);
      if (buf) {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
        res.end(buf);
        return;
      }
    }
    res.writeHead(404);
    res.end();
    return;
  }

  // Admin Mobile UI (chống cache Safari / iOS Home Screen tuyệt đối)
  if (method === 'GET' && (p === '/' || p === '/remote')) {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
      Pragma: 'no-cache',
      Expires: '0',
    });
    res.end(renderAdminMobileHtml());
    return;
  }

  // Client Pick Mode UI (locked strictly to 1 selected SSD or Drive album, optional separate Client PIN)
  const isClientPinOk = () => {
    if (!config.clientPinEnabled) return true;
    const ct = url.searchParams.get('ct') || (req.headers['x-client-session'] as string) || '';
    return Boolean(ct && clientSessionTokens.has(ct));
  };

  // v1.6.0: Phục vụ offline face-api.js + model weights cho cả Electron Renderer và Trang Khách (cache dài hạn)
  if (method === 'GET' && p.startsWith('/api/face-models/')) {
    const fileName = path.basename(p.slice('/api/face-models/'.length));
    if (!fileName || fileName.includes('..') || !/^[a-zA-Z0-9_.-]+$/.test(fileName)) {
      res.writeHead(400);
      res.end('Invalid model file');
      return;
    }
    const full = path.join(resolveFaceModelsDir(), fileName);
    if (!fs.existsSync(full)) {
      res.writeHead(404);
      res.end('Model not found');
      return;
    }
    const ext = path.extname(fileName).toLowerCase();
    const mime =
      ext === '.js' || ext === '.mjs'
        ? 'application/javascript; charset=utf-8'
        : ext === '.wasm'
        ? 'application/wasm'
        : ext === '.json'
        ? 'application/json; charset=utf-8'
        : 'application/octet-stream';
    const buf = await fsp.readFile(full);
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': String(buf.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(buf);
    return;
  }

  // =========================================================================
  // v1.5.5 + v1.7.2: Multi-Album Client Routes (/client/:token, /:slug & /api/client/:token/*)
  // =========================================================================
  const trimmedPath = p.replace(/^\/+|\/+$/g, '');
  const multiPageMatch = method === 'GET' ? p.match(/^\/client\/([a-zA-Z0-9_-]+)\/?$/) : null;
  const isDirectSlug =
    !multiPageMatch &&
    method === 'GET' &&
    Boolean(trimmedPath) &&
    !trimmedPath.includes('/') &&
    !p.startsWith('/api/') &&
    !p.startsWith('/client/') &&
    !p.startsWith('/favicon') &&
    trimmedPath !== 'logo.png' &&
    trimmedPath !== 'icon.png' &&
    trimmedPath !== 'manifest.json' &&
    trimmedPath !== 'apple-touch-icon.png' &&
    trimmedPath !== 'robots.txt';
  if (multiPageMatch || isDirectSlug) {
    const mLink = multiPageMatch
      ? getClientLink(multiPageMatch[1])
      : isDirectSlug
      ? getClientLinkBySlug(decodeURIComponent(trimmedPath))
      : null;
    if (mLink) {
      if (!mLink.isActive) {
        res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(renderClientBlockedHtml(mLink.title, 'Album này hiện đang tạm khóa bởi studio. Vui lòng liên hệ TAHY MEDIA để mở lại.'));
        return;
      }
      if (mLink.sourceType === 'drive' && mLink.driveFolderId) {
        invalidateDriveAlbumCache(mLink.driveAccountId || 'primary', mLink.driveFolderId);
      }
      const footerProfile = getFooterProfileByCategory(mLink.category);
      const faceSearchOn = mLink.faceSearchEnabled !== false;
      const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      const fwdHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      const reqOrigin = fwdHost ? `${fwdProto || (clientTunnelOrigin?.startsWith('https://') ? 'https' : 'http')}://${fwdHost}` : (clientTunnelOrigin || '');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(
        renderClientPickHtml(
          mLink.token,
          mLink.watermarkEnabled,
          mLink.title,
          mLink.pickLimit || 0,
          Boolean(mLink.pin),
          mLink.allowDownload,
          mLink.settingsVersion || 1,
          mLink.allowSelection !== false,
          footerProfile,
          mLink.coverPosition || 'center',
          faceSearchOn,
          reqOrigin,
          0,
          Boolean(mLink.notesEnabled),
          mLink.customLogo || '',
          Boolean(mLink.customLogoTopbar),
          mLink.videoDelivery,
          Boolean(mLink.albumDir || mLink.driveFolderId)
        )
      );
      return;
    }
  }

  // v2.5.0 + v2.5.5: Additive Video Thành Phẩm & Source Gốc API routes (hỗ trợ batch review notes 1 tin Telegram)
  const videoApiMatch = p.match(/^\/api\/client\/([a-zA-Z0-9_-]+)\/(video-notes|video-notes-batch|source-picks)$/);
  if (videoApiMatch) {
    const [, reqTok, vAction] = videoApiMatch;
    const mLink = getClientLink(reqTok);
    if (mLink) {
      if (!mLink.isActive) {
        sendJson(res, 403, { ok: false, error: 'Album đang tạm khóa.' });
        return;
      }
      if (mLink.pin) {
        const ct = String(req.headers['x-client-session'] || url.searchParams.get('ct') || '');
        const set = clientSessionTokensByToken.get(mLink.token);
        if (!ct || !set || !set.has(ct)) {
          sendJson(res, 401, { ok: false, requirePin: true });
          return;
        }
      }
      if (vAction === 'video-notes' && method === 'GET') {
        sendJson(res, 200, { ok: true, notes: mLink.videoNotes || [] });
        return;
      }
      if (vAction === 'video-notes' && method === 'POST') {
        if (mLink.videoDelivery?.allowVideoNotes === false) {
          sendJson(res, 403, { ok: false, error: 'Chức năng ghi chú sửa video đang tắt.' });
          return;
        }
        const body = await readJsonBody(req);
        const text = String(body.text || '').trim();
        if (!text) {
          sendJson(res, 400, { ok: false, error: 'Nội dung ghi chú không được trống.' });
          return;
        }
        const created = addClientVideoNote(mLink.token, {
          videoId: String(body.videoId || ''),
          videoTitle: String(body.videoTitle || 'Video'),
          timeSec: Number(body.timeSec) || 0,
          timeLabel: String(body.timeLabel || body.timeFormatted || '00:00'),
          text,
          authorName: body.authorName ? String(body.authorName) : undefined,
        });
        if (!created) {
          sendJson(res, 500, { ok: false, error: 'Không lưu được ghi chú.' });
          return;
        }
        const baseOrigin = clientTunnelOrigin || (config.customDomain ? `https://${config.customDomain.replace(/^https?:\/\//, '')}` : `http://localhost:${config.port}`);
        const albumPublicUrl = mLink.slug ? `${baseOrigin}/${mLink.slug}` : `${baseOrigin}/client/${mLink.token}`;
        void sendTelegramMessage(
          `🎬 KHÁCH GỬI NOTE SỬA VIDEO\n` +
            `• Album: ${mLink.title}\n` +
            `• Video: ${created.videoTitle || 'Video'}\n` +
            `• Mốc thời gian: ${created.timeLabel}\n` +
            `• Nội dung: ${created.text}\n` +
            `• Link: ${albumPublicUrl}`
        );
        sendJson(res, 200, { ok: true, note: created, notes: getClientLink(mLink.token)?.videoNotes || [] });
        return;
      }
      if (vAction === 'video-notes-batch' && method === 'POST') {
        if (mLink.videoDelivery?.allowVideoNotes === false) {
          sendJson(res, 403, { ok: false, error: 'Chức năng ghi chú sửa video đang tắt.' });
          return;
        }
        const body = await readJsonBody(req);
        const videoId = String(body.videoId || '');
        const videoTitle = String(body.videoTitle || 'Video');
        const authorName = body.authorName ? String(body.authorName).trim() : '';
        const rawNotes = Array.isArray(body.notes) ? body.notes : [];
        const savedBatch: Array<{ timeSec: number; timeLabel: string; text: string }> = [];
        for (const rn of rawNotes) {
          const text = String((rn as { text?: string })?.text || '').trim();
          if (!text) continue;
          const timeSec = Math.max(0, Math.floor(Number((rn as { timeSec?: number })?.timeSec) || 0));
          const timeLabel = String((rn as { timeLabel?: string })?.timeLabel || '00:00');
          const created = addClientVideoNote(mLink.token, {
            videoId,
            videoTitle,
            timeSec,
            timeLabel,
            text,
            authorName: authorName || undefined,
          });
          if (created) savedBatch.push({ timeSec: created.timeSec, timeLabel: created.timeLabel, text: created.text });
        }
        if (savedBatch.length > 0) {
          savedBatch.sort((a, b) => a.timeSec - b.timeSec);
          const baseOrigin = clientTunnelOrigin || (config.customDomain ? `https://${config.customDomain.replace(/^https?:\/\//, '')}` : `http://localhost:${config.port}`);
          const albumPublicUrl = mLink.slug ? `${baseOrigin}/${mLink.slug}` : `${baseOrigin}/client/${mLink.token}`;
          const lines = savedBatch.map((n, idx) => `${idx + 1}. [${n.timeLabel}] ${n.text}`).join('\n');
          void sendTelegramMessage(
            `🎬 GHI CHÚ SỬA VIDEO — ${mLink.title}\n` +
              `• Clip: ${videoTitle}${authorName ? ` | Khách: ${authorName}` : ''} | Tổng: ${savedBatch.length} điểm cần sửa\n` +
              `${lines}\n` +
              `• Link: ${albumPublicUrl}`
          );
        }
        sendJson(res, 200, { ok: true, count: savedBatch.length, notes: getClientLink(mLink.token)?.videoNotes || [] });
        return;
      }
      if (vAction === 'source-picks' && method === 'POST') {
        if (!mLink.videoDelivery?.allowSourceSelection) {
          sendJson(res, 403, { ok: false, error: 'Chức năng chọn Source Gốc đang tắt.' });
          return;
        }
        const body = await readJsonBody(req);
        const clips = Array.isArray(body.clips)
          ? body.clips.map((c: { id?: string; name?: string }) => ({
              id: String(c?.id || ''),
              name: String(c?.name || c?.id || ''),
            })).filter((c: { id: string }) => c.id)
          : [];
        saveClientSourcePicks(mLink.token, clips);
        const names = clips.map((c: { name: string }) => c.name);
        const shown = names.slice(0, 15).join(', ');
        const extra = names.length > 15 ? `\n... và ${names.length - 15} clip khác` : '';
        const baseOrigin = clientTunnelOrigin || (config.customDomain ? `https://${config.customDomain.replace(/^https?:\/\//, '')}` : `http://localhost:${config.port}`);
        const albumPublicUrl = mLink.slug ? `${baseOrigin}/${mLink.slug}` : `${baseOrigin}/client/${mLink.token}`;
        void sendTelegramMessage(
          `📁 KHÁCH VỪA CHỌN CLIP SOURCE GỐC\n` +
            `• Album: ${mLink.title}\n` +
            `• Số lượng: ${names.length} clip\n` +
            (names.length ? `• Danh sách: ${shown}${extra}\n` : '') +
            `• Link: ${albumPublicUrl}`
        );
        sendJson(res, 200, { ok: true, totalPicked: names.length });
        return;
      }
    }
  }

  const videoDriveFileMatch = p.match(/^\/api\/client\/([a-zA-Z0-9_-]+)\/drive-file\/([a-zA-Z0-9_-]+)$/);
  if (videoDriveFileMatch && method === 'GET') {
    const [, reqTok, fileId] = videoDriveFileMatch;
    const mLink = getClientLink(reqTok);
    if (mLink && mLink.isActive && mLink.videoDelivery) {
      if (mLink.pin) {
        const ct = String(req.headers['x-client-session'] || url.searchParams.get('ct') || '');
        const set = clientSessionTokensByToken.get(mLink.token);
        if (!ct || !set || !set.has(ct)) {
          res.writeHead(401);
          res.end('PIN required');
          return;
        }
      }
      const vd = mLink.videoDelivery;
      const inline = url.searchParams.get('inline') === '1';
      let allowed = false;
      let fileName = 'video.mp4';
      let accountId: DriveAccountId = mLink.driveAccountId || 'primary';

      const deliv = (vd.deliverables || []).find(
        (d) => d.downloadDriveFileId === fileId || d.driveFileId === fileId
      );
      if (deliv && (vd.allowVideoDownload || inline)) {
        allowed = true;
        fileName = `${deliv.title || 'video'}.mp4`;
      }
      if (!allowed) {
        const clip = (vd.sourceClips || []).find((c) => c.fileId === fileId || c.previewFileId === fileId);
        if (clip) {
          if (clip.previewFileId === fileId && inline) {
            allowed = true;
            fileName = clip.name;
          } else if (clip.fileId === fileId && vd.allowSourceDownload) {
            allowed = true;
            fileName = clip.name;
          }
          if (vd.sourceDriveAccountId) accountId = vd.sourceDriveAccountId;
        }
      }
      if (!allowed) {
        res.writeHead(403);
        res.end('Không được phép tải file này.');
        return;
      }
      await streamAuthorizedDriveVideoFile(accountId, fileId, fileName, res, inline);
      return;
    }
  }

  const multiApiMatch = p.match(
    /^\/api\/client\/([a-zA-Z0-9_-]+)\/(auth|cover|photos|preview|download|download-all\.zip|download-selected\.zip|pick|note|submit|search-face|face-status)$/
  );
  if (multiApiMatch) {
    const [, reqTok, action] = multiApiMatch;
    const mLink = getClientLink(reqTok);
    if (mLink) {
      if (!mLink.isActive) {
        sendJson(res, 403, { ok: false, error: 'Album đang tạm khóa.' });
        return;
      }

      // Public OG Cover endpoint (không yêu cầu PIN để bot Zalo/Messenger luôn lấy được ảnh bìa)
      if (method === 'GET' && action === 'cover') {
        try {
          let buf: Buffer | null = null;
          const rawCover = (mLink.coverPhoto || '').trim();
          if (rawCover && (rawCover.includes('/') || rawCover.includes('\\')) && fs.existsSync(rawCover)) {
            buf = await getMobileCompressedPreview(rawCover, 'loupe');
          } else if (mLink.sourceType === 'drive' && mLink.driveFolderId) {
            const acc = mLink.driveAccountId || 'primary';
            const fid = parseGoogleDriveFolderId(mLink.driveFolderId) || mLink.driveFolderId;
            let coverId = rawCover;
            if (!coverId) {
              const photos = await listDriveAlbumPhotos(acc, fid, false);
              coverId = photos[0]?.id || '';
            }
            if (coverId) {
              buf = await fetchDriveThumbnailBytes(acc, fid, coverId, 1280);
            }
          } else if (mLink.albumDir && fs.existsSync(mLink.albumDir)) {
            let coverPath = rawCover && fs.existsSync(rawCover) ? rawCover : '';
            if (!coverPath) {
              const scan = await scanFolderForCulling(mLink.albumDir);
              const items = deduplicateRawJpg(scan.items);
              coverPath = items[0]?.path || '';
            }
            if (coverPath) {
              buf = await getMobileCompressedPreview(coverPath, 'loupe');
            }
          }
          if (!buf) {
            res.writeHead(404);
            res.end('Cover not found');
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Content-Length': String(buf.length),
            'Cache-Control': 'public, max-age=31536000, immutable',
          });
          res.end(buf);
          return;
        } catch {
          res.writeHead(404);
          res.end('Cover unavailable');
          return;
        }
      }
      const isPinValid = () => {
        if (!mLink.pin) return true;
        const ct = String(req.headers['x-client-session'] || url.searchParams.get('ct') || '');
        const set = clientSessionTokensByToken.get(mLink.token);
        return Boolean(ct && set && set.has(ct));
      };

      if (method === 'POST' && action === 'auth') {
        const body = await readJsonBody(req);
        const pinVal = String(body.pin || '').trim();
        if (!mLink.pin || pinVal === mLink.pin) {
          const ct = randomBytes(16).toString('hex');
          let set = clientSessionTokensByToken.get(mLink.token);
          if (!set) {
            set = new Set<string>();
            clientSessionTokensByToken.set(mLink.token, set);
          }
          set.add(ct);
          sendJson(res, 200, { ok: true, clientSession: ct });
          return;
        }
        sendJson(res, 401, { ok: false, error: 'Sai mã PIN khách. Vui lòng kiểm tra lại tin nhắn từ studio.' });
        return;
      }

      if (!isPinValid()) {
        if (action === 'preview' || action === 'download' || action === 'download-all.zip' || action === 'download-selected.zip') {
          res.writeHead(401);
          res.end('PIN required');
        } else {
          sendJson(res, 401, { ok: false, requirePin: true });
        }
        return;
      }

      if (method === 'GET' && action === 'photos') {
        const pickedSet = new Set(mLink.pickedFiles.map((f) => f.id));
        const notesMap = mLink.notes || {};
        if (mLink.sourceType === 'drive' && mLink.driveFolderId) {
          try {
            const driveItems = await listDriveAlbumPhotos(mLink.driveAccountId || 'primary', mLink.driveFolderId);
            const items = driveItems.map((it) => {
              const rawThumb = it.thumbnailLink || '';
              const directThumb = rawThumb
                ? (/=s\d+/.test(rawThumb)
                    ? rawThumb.replace(/=s\d+[^&]*/, '=s720')
                    : /=w\d+/.test(rawThumb)
                    ? rawThumb.replace(/=w\d+[^&]*/, '=s720')
                    : `${rawThumb}=s720`)
                : `https://lh3.googleusercontent.com/d/${encodeURIComponent(it.id)}=s720`;
              const directLoupe = rawThumb
                ? (/=s\d+/.test(rawThumb)
                    ? rawThumb.replace(/=s\d+[^&]*/, '=s1600')
                    : /=w\d+/.test(rawThumb)
                    ? rawThumb.replace(/=w\d+[^&]*/, '=s1600')
                    : `${rawThumb}=s1600`)
                : `https://lh3.googleusercontent.com/d/${encodeURIComponent(it.id)}=s1600`;
              const directFull = rawThumb
                ? (/=s\d+/.test(rawThumb)
                    ? rawThumb.replace(/=s\d+[^&]*/, '=s0')
                    : /=w\d+/.test(rawThumb)
                    ? rawThumb.replace(/=w\d+[^&]*/, '=s0')
                    : `${rawThumb}=s0`)
                : `https://lh3.googleusercontent.com/d/${encodeURIComponent(it.id)}=s0`;
              return {
                name: it.name,
                filePath: it.id,
                directThumb,
                directLoupe,
                directFull,
                mtimeMs: it.mtimeMs,
                sizeBytes: it.sizeBytes || 0,
                width: it.width || 0,
                height: it.height || 0,
                rotation: it.rotation || 0,
                picked: pickedSet.has(it.id),
                note: notesMap[it.id] || '',
              };
            });
            const coverIsLocal = Boolean(mLink.coverPhoto && fs.existsSync(mLink.coverPhoto));
            const coverPath = coverIsLocal
              ? mLink.coverPhoto
              : mLink.coverPhoto && items.some((x) => x.filePath === mLink.coverPhoto)
              ? mLink.coverPhoto
              : items[0]?.filePath || '';
            sendJson(res, 200, {
              ok: true,
              source: 'drive',
              title: mLink.title,
              items,
              coverPath,
              watermarkEnabled: mLink.watermarkEnabled,
              allowDownload: mLink.allowDownload,
              allowSelection: mLink.allowSelection !== false,
              settingsVersion: mLink.settingsVersion || 1,
              maxPicks: mLink.pickLimit || 0,
              submittedAt: mLink.submittedAt || null,
            });
          } catch (err) {
            sendJson(res, 500, { ok: false, error: errorMessage(err) });
          }
          return;
        }
        const dir = mLink.albumDir || '';
        if (!dir || !fs.existsSync(dir)) {
          sendJson(res, 200, {
            ok: true,
            source: 'local',
            title: mLink.title,
            items: [],
            watermarkEnabled: mLink.watermarkEnabled,
            allowDownload: mLink.allowDownload,
            allowSelection: mLink.allowSelection !== false,
            settingsVersion: mLink.settingsVersion || 1,
            maxPicks: mLink.pickLimit || 0,
            submittedAt: mLink.submittedAt || null,
          });
          return;
        }
        const scan = await scanFolderForCulling(dir);
        const items = deduplicateRawJpg(scan.items).map((it) => ({
          name: it.name,
          filePath: it.path,
          mtimeMs: it.mtimeMs,
          sizeBytes: it.sizeBytes || 0,
          picked: pickedSet.has(it.path),
          note: notesMap[it.path] || '',
        }));
        const coverIsLocal = Boolean(mLink.coverPhoto && fs.existsSync(mLink.coverPhoto));
        const coverPath = coverIsLocal
          ? mLink.coverPhoto
          : mLink.coverPhoto && items.some((x) => x.filePath === mLink.coverPhoto)
          ? mLink.coverPhoto
          : items[0]?.filePath || '';
        sendJson(res, 200, {
          ok: true,
          source: 'local',
          title: mLink.title,
          items,
          coverPath,
          watermarkEnabled: mLink.watermarkEnabled,
          allowDownload: mLink.allowDownload,
          allowSelection: mLink.allowSelection !== false,
          settingsVersion: mLink.settingsVersion || 1,
          maxPicks: mLink.pickLimit || 0,
          submittedAt: mLink.submittedAt || null,
        });
        return;
      }

      if (method === 'GET' && action === 'preview') {
        const filePath = url.searchParams.get('path') || '';
        const qRaw = url.searchParams.get('quality');
        if (mLink.coverPhoto && filePath === mLink.coverPhoto && fs.existsSync(filePath)) {
          const quality: 'cover' | 'thumb' | 'loupe' =
            qRaw === 'cover' ? 'cover' : qRaw === 'loupe' ? 'loupe' : 'thumb';
          await serveCompressedPreview(filePath, quality, res, false);
          return;
        }
        if (mLink.sourceType === 'drive' && mLink.driveFolderId) {
          if (qRaw === 'full') {
            await streamDriveOriginalFile(mLink.driveAccountId || 'primary', mLink.driveFolderId, filePath, res);
            return;
          }
          const size: 800 | 2048 = qRaw === 'cover' || qRaw === 'thumb' ? 800 : 2048;
          const buf = await fetchDriveThumbnailBytes(mLink.driveAccountId || 'primary', mLink.driveFolderId, filePath, size);
          if (!buf) {
            res.writeHead(404);
            res.end('Thumbnail unavailable');
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Content-Length': String(buf.length),
            'Content-Disposition': 'inline',
            'Cache-Control': 'public, max-age=86400, immutable',
          });
          res.end(buf);
          return;
        }
        if (!isInsideDirSandbox(mLink.albumDir, filePath)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        if (qRaw === 'full') {
          const ext = path.extname(filePath).toLowerCase();
          if ((ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.webp') && fs.existsSync(filePath)) {
            const st = await fsp.stat(filePath).catch(() => null);
            if (st && st.isFile()) {
              const ct = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
              res.writeHead(200, {
                'Content-Type': ct,
                'Content-Length': String(st.size),
                'Content-Disposition': 'inline',
                'Cache-Control': 'public, max-age=86400, immutable',
              });
              fs.createReadStream(filePath).pipe(res);
              return;
            }
          }
          await serveCompressedPreview(filePath, 'loupe', res, false);
          return;
        }
        const quality: 'cover' | 'thumb' | 'loupe' =
          qRaw === 'cover' ? 'cover' : qRaw === 'loupe' ? 'loupe' : 'thumb';
        await serveCompressedPreview(filePath, quality, res, false);
        return;
      }

      if (method === 'GET' && action === 'download') {
        if (!mLink.allowDownload) {
          res.writeHead(403);
          res.end('Download disabled by studio');
          return;
        }
        const filePath = url.searchParams.get('path') || '';
        if (mLink.sourceType === 'drive' && mLink.driveFolderId) {
          await streamDriveOriginalFile(mLink.driveAccountId || 'primary', mLink.driveFolderId, filePath, res);
          return;
        }
        if (!isInsideDirSandbox(mLink.albumDir, filePath) || !fs.existsSync(filePath)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        const st = await fsp.stat(filePath).catch(() => null);
        if (!st || !st.isFile()) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        const outName = path.basename(filePath);
        const mimeMap: Record<string, string> = {
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.png': 'image/png',
          '.webp': 'image/webp',
          '.heic': 'image/heic',
        };
        const asciiFallback = outName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
        res.writeHead(200, {
          'Content-Type': mimeMap[ext] || 'application/octet-stream',
          'Content-Length': String(st.size),
          'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(outName)}`,
          'Cache-Control': 'private, max-age=3600',
        });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      // v1.5.6: Streaming ZIP STORE (mức nén = 0, giữ nguyên 100% từng byte ảnh gốc, không tốn CPU/RAM)
      if (method === 'GET' && action === 'download-all.zip') {
        if (!mLink.allowDownload) {
          res.writeHead(403);
          res.end('Download disabled by studio');
          return;
        }
        const onlyPicked = url.searchParams.get('onlyPicked') === '1' && mLink.allowSelection !== false;
        const pickedSet = new Set(mLink.pickedFiles.map((f) => f.id));
        const safeZipName =
          (mLink.title || 'TAHY_Album')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-zA-Z0-9 _-]+/g, '_')
            .trim() || 'TAHY_Album';
        const outFileName = `${safeZipName}${onlyPicked ? '_DaChon' : ''}.zip`;
        const utf8Name = `${(mLink.title || 'TAHY_Album').replace(/[\\/:*?"<>|]/g, '_')}${onlyPicked ? '_DaChon' : ''}.zip`;

        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${outFileName}"; filename*=UTF-8''${encodeURIComponent(utf8Name)}`,
          'Cache-Control': 'no-store',
        });

        const writer = new ZipStoreStreamWriter(res);
        try {
          if (mLink.sourceType === 'drive' && mLink.driveFolderId) {
            const acc = mLink.driveAccountId || 'primary';
            const allPhotos = await listDriveAlbumPhotos(acc, mLink.driveFolderId);
            const target = onlyPicked ? allPhotos.filter((x) => pickedSet.has(x.id)) : allPhotos;
            for (const ph of target) {
              if (res.destroyed || res.writableEnded) break;
              const strm = await openDriveOriginalReadableStream(acc, ph.id).catch(() => null);
              if (!strm) continue;
              await writer.addStream(ph.name, strm, ph.mtimeMs || Date.now());
            }
          } else if (mLink.albumDir && fs.existsSync(mLink.albumDir)) {
            const scan = await scanFolderForCulling(mLink.albumDir);
            const allPhotos = deduplicateRawJpg(scan.items);
            const target = onlyPicked ? allPhotos.filter((x) => pickedSet.has(x.path)) : allPhotos;
            for (const ph of target) {
              if (res.destroyed || res.writableEnded) break;
              if (!isInsideDirSandbox(mLink.albumDir, ph.path) || !fs.existsSync(ph.path)) continue;
              const strm = fs.createReadStream(ph.path);
              await writer.addStream(ph.name, strm, ph.mtimeMs || Date.now());
            }
          }
          await writer.finalize();
        } catch {
          if (!res.writableEnded) res.end();
        }
        return;
      }

      // v1.6.0: Streaming ZIP STORE cho danh sách ảnh tùy chọn (hỗ trợ cả JSON body lẫn form POST native)
      if (method === 'POST' && action === 'download-selected.zip') {
        if (!mLink.allowDownload) {
          res.writeHead(403);
          res.end('Download disabled by studio');
          return;
        }
        const rawChunks: Buffer[] = [];
        let rawTotal = 0;
        for await (const ch of req) {
          const b = Buffer.isBuffer(ch) ? ch : Buffer.from(ch);
          rawTotal += b.length;
          if (rawTotal > 4 * 1024 * 1024) break;
          rawChunks.push(b);
        }
        const rawStr = Buffer.concat(rawChunks).toString('utf8');
        let requestedFiles: string[] = [];
        const ctHeader = String(req.headers['content-type'] || '').toLowerCase();
        if (ctHeader.includes('application/x-www-form-urlencoded')) {
          const params = new URLSearchParams(rawStr);
          const payloadStr = params.get('payload') || '';
          try {
            const parsed = JSON.parse(payloadStr) as { files?: unknown };
            if (Array.isArray(parsed.files)) requestedFiles = parsed.files.map(String);
          } catch {
            requestedFiles = [];
          }
        } else {
          try {
            const parsed = JSON.parse(rawStr) as { files?: unknown };
            if (Array.isArray(parsed.files)) requestedFiles = parsed.files.map(String);
          } catch {
            requestedFiles = [];
          }
        }

        const uniqueReq = Array.from(new Set(requestedFiles.filter(Boolean)));
        if (uniqueReq.length === 0) {
          sendJson(res, 400, { ok: false, error: 'Chưa chọn ảnh nào để tải.' });
          return;
        }

        const safeZipName =
          (mLink.title || 'TAHY_Album')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-zA-Z0-9 _-]+/g, '_')
            .trim() || 'TAHY_Album';
        const outFileName = `${safeZipName}_ChonTai_${uniqueReq.length}.zip`;
        const utf8Name = `${(mLink.title || 'TAHY_Album').replace(/[\\/:*?"<>|]/g, '_')}_${uniqueReq.length}_anh.zip`;

        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${outFileName}"; filename*=UTF-8''${encodeURIComponent(utf8Name)}`,
          'Cache-Control': 'no-store',
        });

        const writer = new ZipStoreStreamWriter(res);
        try {
          if (mLink.sourceType === 'drive' && mLink.driveFolderId) {
            const acc = mLink.driveAccountId || 'primary';
            for (const fid of uniqueReq) {
              if (res.destroyed || res.writableEnded) break;
              const ph = await getDriveAlbumPhotoInSandbox(acc, mLink.driveFolderId, fid);
              if (!ph) continue;
              const strm = await openDriveOriginalReadableStream(acc, ph.id).catch(() => null);
              if (!strm) continue;
              await writer.addStream(ph.name, strm, ph.mtimeMs || Date.now());
            }
          } else if (mLink.albumDir && fs.existsSync(mLink.albumDir)) {
            for (const fp of uniqueReq) {
              if (res.destroyed || res.writableEnded) break;
              if (!isInsideDirSandbox(mLink.albumDir, fp) || !fs.existsSync(fp)) continue;
              const st = await fsp.stat(fp).catch(() => null);
              if (!st || !st.isFile()) continue;
              const strm = fs.createReadStream(fp);
              await writer.addStream(path.basename(fp), strm, st.mtimeMs || Date.now());
            }
          }
          await writer.finalize();
        } catch {
          if (!res.writableEnded) res.end();
        }
        return;
      }

      if (method === 'POST' && action === 'pick') {
        if (mLink.allowSelection === false) {
          sendJson(res, 403, { ok: false, error: 'Tính năng chọn ảnh đang tắt cho album này.' });
          return;
        }
        const body = await readJsonBody(req);
        const filePath = String(body.filePath || '');
        const picked = Boolean(body.picked);
        let fileName = path.basename(filePath);
        if (mLink.sourceType === 'drive' && mLink.driveFolderId) {
          const photo = await getDriveAlbumPhotoInSandbox(mLink.driveAccountId || 'primary', mLink.driveFolderId, filePath);
          if (!photo) {
            sendJson(res, 403, { ok: false, error: 'Invalid Drive file' });
            return;
          }
          fileName = photo.name;
        } else {
          if (!isInsideDirSandbox(mLink.albumDir, filePath)) {
            sendJson(res, 403, { ok: false, error: 'Invalid path' });
            return;
          }
        }
        const r = setClientLinkPick(mLink.token, filePath, fileName, picked);
        if (!r.ok) {
          sendJson(res, 400, { ok: false, limitReached: true, error: r.error, totalPicked: r.totalPicked });
          return;
        }
        if (mLink.sourceType === 'ssd' && mLink.albumDir) {
          void saveCullMetadata({
            dirPath: mLink.albumDir,
            writeXmp: true,
            entries: [{ filePath, rating: picked ? 3 : 0, label: picked ? 'Green' : null, flag: picked ? 'pick' : 'none' }],
          }).catch(() => {});
        }
        sendJson(res, 200, { ok: true, totalPicked: r.totalPicked });
        return;
      }

      if (method === 'POST' && action === 'note') {
        if (mLink.allowSelection === false) {
          sendJson(res, 403, { ok: false, error: 'Tính năng chọn ảnh đang tắt.' });
          return;
        }
        const body = await readJsonBody(req);
        const filePath = String(body.filePath || '');
        const note = String(body.note || '');
        const ok = setClientLinkNote(mLink.token, filePath, note);
        sendJson(res, ok ? 200 : 400, { ok });
        return;
      }

      if (method === 'GET' && action === 'face-status') {
        const enabled = mLink.faceSearchEnabled !== false;
        const prog = faceScanProgressMap.get(mLink.token);
        const ready = enabled && (mLink.faceScannedCount || 0) > 0 && !prog?.scanning;
        sendJson(res, 200, {
          ok: true,
          enabled,
          ready,
          scanning: Boolean(prog?.scanning),
          done: prog?.done || 0,
          total: prog?.total || 0,
          percent: ready ? 100 : prog?.percent || 0,
        });
        return;
      }

      if (method === 'POST' && action === 'search-face') {
        if (!((mLink.faceScannedCount || 0) > 0 && mLink.faceSearchEnabled !== false)) {
          sendJson(res, 400, { ok: false, error: 'Album chưa bật tìm kiếm khuôn mặt.' });
          return;
        }
        const body = await readJsonBody(req);
        const descriptor = Array.isArray(body.descriptor) ? body.descriptor.map(Number) : [];
        const threshold = typeof body.threshold === 'number' ? Math.max(0.35, Math.min(0.75, body.threshold)) : 0.48;
        const matches = searchFaceIndex(mLink.token, descriptor, threshold);
        sendJson(res, 200, { ok: true, matches });
        return;
      }

      if (method === 'POST' && action === 'submit') {
        if (mLink.allowSelection === false) {
          sendJson(res, 403, { ok: false, error: 'Tính năng chọn ảnh đang tắt.' });
          return;
        }
        const body = await readJsonBody(req);
        const clientName = String(body.clientName || 'Khách hàng').trim() || 'Khách hàng';
        const updated = markClientLinkSubmitted(mLink.token, clientName) || mLink;
        const codes = updated.pickedFiles.map((f) => f.name);
        const shownCodes = codes.slice(0, 15).join(', ');
        const extraLine =
          codes.length > 15
            ? `\n... và ${codes.length - 15} ảnh khác — Mở TAHY MEDIA → GỬI KHÁCH → ⚡ Lọc ảnh khách chọn`
            : '';
        const vnDate = new Date(Date.now() + 7 * 3600 * 1000);
        const pad2 = (n: number) => String(n).padStart(2, '0');
        const vnTimeStr = `${pad2(vnDate.getUTCHours())}:${pad2(vnDate.getUTCMinutes())} · ${pad2(vnDate.getUTCDate())}/${pad2(vnDate.getUTCMonth() + 1)}/${vnDate.getUTCFullYear()} (UTC+7)`;
        const baseOrigin = clientTunnelOrigin || (config.customDomain ? `https://${config.customDomain.replace(/^https?:\/\//, '')}` : `http://localhost:${config.port}`);
        const albumPublicUrl = updated.slug ? `${baseOrigin}/${updated.slug}` : `${baseOrigin}/client/${updated.token}`;
        const noteEntries = Object.entries(updated.notes || {}).filter(([, v]) => v.trim());
        const noteLines = noteEntries
          .slice(0, 10)
          .map(([fid, txt]) => {
            const matched = updated.pickedFiles.find((f) => f.id === fid);
            const label = matched ? matched.name : path.basename(fid);
            return `  - ${label}: ${txt}`;
          })
          .join('\n');
        void sendTelegramMessage(
          `🎉 KHÁCH VỪA GỬI DANH SÁCH CHỌN ẢNH\n` +
            `• Album: ${updated.title}\n` +
            `• Link album: ${albumPublicUrl}\n` +
            `• Số lượng: ${codes.length}${updated.pickLimit ? `/${updated.pickLimit}` : ''} ảnh · ${vnTimeStr}\n` +
            (codes.length ? `• Mã ảnh: ${shownCodes}${extraLine}\n` : '') +
            (noteLines ? `• Ghi chú:\n${noteLines}` : '')
        );
        sendJson(res, 200, { ok: true, totalPicked: codes.length, codes, submittedAt: updated.submittedAt });
        return;
      }
    }
  }

  if (method === 'GET' && p === `/client/${clientToken}`) {
    // Xóa cache danh sách cũ của folderId khi khách mở link để luôn load dữ liệu mới nhất (#2)
    if (clientSource === 'drive' && clientDriveFolderId) {
      invalidateDriveAlbumCache(clientDriveAccountId, clientDriveFolderId);
    }
    const albumLabel =
      config.clientAlbumTitle ||
      (clientSource === 'drive'
        ? getLeafAlbumName(clientDriveFolderName || 'Album Google Drive')
        : getLeafAlbumName(path.basename(activeClientDir() || 'Album')));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(
      renderClientPickHtml(
        clientToken,
        config.watermarkEnabled,
        albumLabel,
        config.clientMaxPicks,
        config.clientPinEnabled,
        config.clientAllowDownload
      )
    );
    return;
  }
  if (method === 'POST' && p === `/api/client/${clientToken}/auth`) {
    const body = await readJsonBody(req);
    const pin = String(body.pin || '').trim();
    if (!config.clientPinEnabled || pin === config.clientPin) {
      const ct = randomBytes(16).toString('hex');
      clientSessionTokens.add(ct);
      sendJson(res, 200, { ok: true, clientSession: ct });
      return;
    }
    sendJson(res, 401, { ok: false, error: 'Sai mã PIN khách. Vui lòng kiểm tra lại tin nhắn từ studio.' });
    return;
  }
  if (method === 'GET' && p === `/api/client/${clientToken}/photos`) {
    if (!isClientPinOk()) {
      sendJson(res, 401, { ok: false, requirePin: true });
      return;
    }
    if (clientSource === 'drive' && clientDriveFolderId) {
      try {
        const driveItems = await listDriveAlbumPhotos(clientDriveAccountId, clientDriveFolderId);
        const items = driveItems.map((it) => ({
          name: it.name,
          filePath: it.id,
          mtimeMs: it.mtimeMs,
          picked: clientPicks.has(it.id),
        }));
        const coverIsCustomLocal = Boolean(config.clientCoverPhotoPath && fs.existsSync(config.clientCoverPhotoPath));
        const coverPath = coverIsCustomLocal
          ? config.clientCoverPhotoPath
          : config.clientCoverPhotoPath && items.some((x) => x.filePath === config.clientCoverPhotoPath)
          ? config.clientCoverPhotoPath
          : items[0]?.filePath || '';
        sendJson(res, 200, {
          ok: true,
          source: 'drive',
          items,
          coverPath,
          watermarkEnabled: config.watermarkEnabled,
          maxPicks: config.clientMaxPicks,
        });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: errorMessage(err) });
      }
      return;
    }

    const dir = activeClientDir();
    if (!dir || !fs.existsSync(dir)) {
      sendJson(res, 200, { ok: true, source: 'local', items: [], watermarkEnabled: config.watermarkEnabled, maxPicks: config.clientMaxPicks });
      return;
    }
    const scan = await scanFolderForCulling(dir);
    const items = deduplicateRawJpg(scan.items).map((it) => ({
      name: it.name,
      filePath: it.path,
      mtimeMs: it.mtimeMs,
      picked: clientPicks.has(it.path) || it.rating > 0 || it.flag === 'pick',
    }));
    for (const it of items) {
      if (it.picked && !clientPicks.has(it.filePath)) {
        clientPicks.set(it.filePath, { name: it.name, filePath: it.filePath, pickedAt: Date.now() });
      }
    }
    const coverIsCustomLocal = Boolean(config.clientCoverPhotoPath && fs.existsSync(config.clientCoverPhotoPath));
    const coverPath = coverIsCustomLocal
      ? config.clientCoverPhotoPath
      : config.clientCoverPhotoPath && items.some((x) => x.filePath === config.clientCoverPhotoPath)
      ? config.clientCoverPhotoPath
      : items[0]?.filePath || '';
    sendJson(res, 200, { ok: true, source: 'local', items, coverPath, watermarkEnabled: config.watermarkEnabled, maxPicks: config.clientMaxPicks });
    return;
  }
  if (method === 'GET' && p === `/api/client/${clientToken}/preview`) {
    if (!isClientPinOk()) {
      res.writeHead(401);
      res.end('PIN required');
      return;
    }
    const filePath = url.searchParams.get('path') || '';
    const qRaw = url.searchParams.get('quality');
    // Cho phép hiển thị đúng 1 file ảnh bìa tùy chọn mà chủ máy chọn từ máy tính
    if (config.clientCoverPhotoPath && filePath === config.clientCoverPhotoPath && fs.existsSync(filePath)) {
      const quality: 'cover' | 'thumb' | 'loupe' =
        qRaw === 'cover' ? 'cover' : qRaw === 'loupe' ? 'loupe' : 'thumb';
      await serveCompressedPreview(filePath, quality, res, false);
      return;
    }
    if (clientSource === 'drive' && clientDriveFolderId) {
      if (qRaw === 'full') {
        await streamDriveOriginalFile(clientDriveAccountId, clientDriveFolderId, filePath, res);
        return;
      }
      const size: 800 | 2048 = qRaw === 'cover' || qRaw === 'thumb' ? 800 : 2048;
      const buf = await fetchDriveThumbnailBytes(clientDriveAccountId, clientDriveFolderId, filePath, size);
      if (!buf) {
        res.writeHead(404);
        res.end('Thumbnail unavailable');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(buf.length),
        'Content-Disposition': 'inline',
        'Cache-Control': 'public, max-age=86400, immutable',
      });
      res.end(buf);
      return;
    }
    if (!isInsideClientSandbox(filePath)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const quality: 'cover' | 'thumb' | 'loupe' =
      qRaw === 'cover' ? 'cover' : qRaw === 'loupe' ? 'loupe' : 'thumb';
    await serveCompressedPreview(filePath, quality, res, false);
    return;
  }
  // #3: Client Download endpoint — blocked (403) when clientAllowDownload is OFF; streams 100% original file when ON
  if (method === 'GET' && p === `/api/client/${clientToken}/download`) {
    if (!isClientPinOk()) {
      res.writeHead(401);
      res.end('PIN required');
      return;
    }
    if (!config.clientAllowDownload) {
      res.writeHead(403);
      res.end('Download disabled by studio');
      return;
    }
    const filePath = url.searchParams.get('path') || '';
    if (clientSource === 'drive' && clientDriveFolderId) {
      await streamDriveOriginalFile(clientDriveAccountId, clientDriveFolderId, filePath, res);
      return;
    }
    if (!isInsideClientSandbox(filePath) || !fs.existsSync(filePath)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const st = await fsp.stat(filePath).catch(() => null);
    if (!st || !st.isFile()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const outName = path.basename(filePath);
    const mimeMap: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.heic': 'image/heic',
    };
    const asciiFallback = outName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
    res.writeHead(200, {
      'Content-Type': mimeMap[ext] || 'application/octet-stream',
      'Content-Length': String(st.size),
      'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(outName)}`,
      'Cache-Control': 'private, max-age=3600',
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  if (method === 'POST' && p === `/api/client/${clientToken}/pick`) {
    if (!isClientPinOk()) {
      sendJson(res, 401, { ok: false, requirePin: true });
      return;
    }
    const body = await readJsonBody(req);
    const filePath = String(body.filePath || '');
    const picked = Boolean(body.picked);

    if (picked && config.clientMaxPicks > 0 && !clientPicks.has(filePath) && clientPicks.size >= config.clientMaxPicks) {
      sendJson(res, 400, {
        ok: false,
        limitReached: true,
        error: `Bạn đã chọn đủ ${config.clientMaxPicks} ảnh trong gói — hãy bỏ bớt 1 tấm nếu muốn đổi sang ảnh khác!`,
        totalPicked: clientPicks.size,
      });
      return;
    }

    if (clientSource === 'drive' && clientDriveFolderId) {
      const photo = await getDriveAlbumPhotoInSandbox(clientDriveAccountId, clientDriveFolderId, filePath);
      if (!photo) {
        sendJson(res, 403, { ok: false, error: 'Invalid Drive file' });
        return;
      }
      if (picked) clientPicks.set(photo.id, { name: photo.name, filePath: photo.id, pickedAt: Date.now() });
      else clientPicks.delete(photo.id);
      sendJson(res, 200, { ok: true, totalPicked: clientPicks.size });
      return;
    }

    if (!isInsideClientSandbox(filePath)) {
      sendJson(res, 403, { ok: false, error: 'Invalid path' });
      return;
    }
    if (picked) {
      clientPicks.set(filePath, { name: path.basename(filePath), filePath, pickedAt: Date.now() });
    } else {
      clientPicks.delete(filePath);
    }
    await saveCullMetadata({
      dirPath: activeClientDir(),
      writeXmp: true,
      entries: [{ filePath, rating: picked ? 3 : 0, label: picked ? 'Green' : null, flag: picked ? 'pick' : 'none' }],
    });
    sendJson(res, 200, { ok: true, totalPicked: clientPicks.size });
    return;
  }
  if (method === 'POST' && p === `/api/client/${clientToken}/submit`) {
    if (!isClientPinOk()) {
      sendJson(res, 401, { ok: false, requirePin: true });
      return;
    }
    const body = await readJsonBody(req);
    const clientName = String(body.clientName || 'Khách hàng').trim();
    const albumName =
      clientSource === 'drive'
        ? clientDriveFolderName || 'Album Google Drive'
        : path.basename(activeClientDir() || 'Album');
    const codes = Array.from(clientPicks.values()).map((x) => x.name);
    const previewCodes = codes.slice(0, 30).join(', ') + (codes.length > 30 ? ` ... (+${codes.length - 30} ảnh)` : '');
    const sourceNote =
      clientSource === 'drive'
        ? 'Nguồn: Google Drive (bấm "Copy sang 03_KHACH_CHON" trên app để gom 0 byte qua máy)'
        : 'Nguồn: Ổ cứng SSD (đã tự đánh 3★ .xmp trên Mac)';
    void sendTelegramMessage(
      `❤️ TAHY MEDIA — KHÁCH ĐÃ CHỌN XONG ẢNH!\n` +
        `• Album: ${albumName}\n` +
        `• Khách: ${clientName}\n` +
        `• Tổng chọn: ${codes.length} ảnh\n` +
        `• ${sourceNote}\n` +
        (codes.length ? `• Danh sách mã: ${previewCodes}` : '')
    );
    sendJson(res, 200, { ok: true, totalPicked: codes.length, codes });
    return;
  }

  // PIN Login (hỗ trợ cả /api/login lẫn /api/auth, chuẩn hóa PIN dạng chuỗi số + set cookie cho Safari iOS)
  if (method === 'POST' && (p === '/api/login' || p === '/api/auth')) {
    const body = await readJsonBody(req);
    const pin = String(body.pin ?? '').replace(/\D/g, '').trim();
    const expectedPin = String(config.pin ?? '').replace(/\D/g, '').trim();
    if (!pin || pin !== expectedPin) {
      sendJson(res, 401, { ok: false, error: 'Sai mã PIN. Kiểm tra lại trên máy Mac.' });
      return;
    }
    const tok = randomBytes(18).toString('hex');
    sessionTokens.add(tok);
    const bodyStr = JSON.stringify({ ok: true, token: tok });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Set-Cookie': `tahy_remote_token=${encodeURIComponent(tok)}; Path=/; SameSite=Lax; Max-Age=2592000`,
    });
    res.end(bodyStr);
    return;
  }

  // Everything below requires valid PIN session token
  if (!isAuthorized(req, url)) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    return;
  }

  if (method === 'POST' && p === '/api/shutdown') {
    sendJson(res, 200, { ok: true });
    setTimeout(() => {
      void stopRemoteServer();
    }, 150);
    return;
  }

  // #4: Mac Health with accurate SSD free space (no misleading macOS RAM 98%)
  if (method === 'GET' && p === '/api/health') {
    const [batt, ssd] = await Promise.all([readBatteryInfo(), getCurrentSsdFreeInfo()]);
    sendJson(res, 200, {
      ok: true,
      batteryPct: batt.pct,
      charging: batt.charging,
      ssdName: ssd.ssdName,
      ssdFreeBytes: ssd.freeBytes,
      ssdFreeLabel: ssd.freeLabel,
      uploadMBs: currentUploadMBs,
      rootDir: config.rootDir,
      job: remoteJob,
    });
    return;
  }

  // #2: Full disk & folder browser across all mounted volumes
  if (method === 'GET' && p === '/api/browse') {
    const dir = (url.searchParams.get('dir') || '').trim();
    if (!dir) {
      const drives = await listSystemDrives();
      sendJson(res, 200, {
        ok: true,
        atDrivesRoot: true,
        currentDir: '',
        parentDir: '',
        entries: drives.map((d) => ({
          name: `${d.isRemovable ? '💳 ' : '💾 '}${d.label} (Trống ${formatBytes(d.freeBytes)})`,
          path: d.mountPath,
          isDrive: true,
          isRemovable: d.isRemovable,
          freeBytes: d.freeBytes,
        })),
      });
      return;
    }
    if (!fs.existsSync(dir)) {
      sendJson(res, 404, { ok: false, error: 'Thư mục không tồn tại.' });
      return;
    }
    const drives = await listSystemDrives();
    const isDriveMount = drives.some((d) => path.resolve(d.mountPath) === path.resolve(dir));
    const parentDir = isDriveMount ? '' : path.dirname(path.resolve(dir));
    const rawEntries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    const dirs = rawEntries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => ({ name: e.name, path: path.join(dir, e.name), isDrive: false }))
      .sort((a, b) => a.name.localeCompare(b.name));
    sendJson(res, 200, {
      ok: true,
      atDrivesRoot: false,
      currentDir: dir,
      parentDir,
      entries: dirs,
    });
    return;
  }

  if (method === 'POST' && p === '/api/browse/mkdir') {
    const body = await readJsonBody(req);
    const parentDir = String(body.parentDir || '').trim();
    const rawName = String(body.name || '').trim().replace(/[\\/:"*?<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!parentDir || !fs.existsSync(parentDir)) {
      sendJson(res, 400, { ok: false, error: 'Thư mục cha không tồn tại.' });
      return;
    }
    if (!rawName || rawName === '.' || rawName === '..') {
      sendJson(res, 400, { ok: false, error: 'Tên thư mục mới không hợp lệ.' });
      return;
    }
    const target = path.join(parentDir, rawName);
    await fsp.mkdir(target, { recursive: true });
    sendJson(res, 200, { ok: true, folder: { name: rawName, path: target } });
    return;
  }

  if (method === 'POST' && p === '/api/set-root') {
    const body = await readJsonBody(req);
    const nextDir = String(body.dir || '').trim();
    if (!nextDir || !fs.existsSync(nextDir)) {
      sendJson(res, 400, { ok: false, error: 'Thư mục không hợp lệ.' });
      return;
    }
    config.rootDir = nextDir;
    persistConfigSync();
    sendJson(res, 200, { ok: true, rootDir: config.rootDir });
    return;
  }

  if (method === 'GET' && p === '/api/folders') {
    const folders = await listSubfolders(config.rootDir);
    sendJson(res, 200, { ok: true, rootDir: config.rootDir, folders });
    return;
  }

  if (method === 'GET' && p === '/api/photos') {
    const dirParam = url.searchParams.get('dir') || config.rootDir;
    const targetDir = dirParam && fs.existsSync(dirParam) ? dirParam : config.rootDir;
    const unratedOnly = url.searchParams.get('unratedOnly') === '1';
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    if (!targetDir || !fs.existsSync(targetDir)) {
      sendJson(res, 200, { ok: true, items: [], sprite: { spriteCols: 5, spriteRows: 5, tileW: 320, tileH: 213, perSheet: 25, totalSheets: 0 } });
      return;
    }
    const scanDir = q && config.rootDir && fs.existsSync(config.rootDir) ? config.rootDir : targetDir;
    const scan = await scanFolderForCulling(scanDir);
    const fullDedup = deduplicateRawJpg(scan.items);
    const fullPaths = fullDedup.map((it) => it.path);
    const spriteIndexByPath = new Map<string, number>();
    for (let i = 0; i < fullPaths.length; i++) spriteIndexByPath.set(fullPaths[i], i);

    // Lưu cache danh sách đường dẫn để /api/scrub-sprite/:sheetIndex trả tức thì không cần quét lại đĩa
    recentFolderPhotoPaths.set(scanDir, { paths: fullPaths, updatedAt: Date.now() });
    if (recentFolderPhotoPaths.size > 16) {
      const oldest = recentFolderPhotoPaths.keys().next().value;
      if (oldest) recentFolderPhotoPaths.delete(oldest);
    }

    // Tự kích hoạt tạo ngầm 3 tấm Sprite Sheet đầu tiên (75 ảnh) ngay khi điện thoại mở thư mục
    warmupScrubSprites(scanDir, fullPaths, 3);

    let items = fullDedup;
    if (q) {
      items = items.filter((it) => {
        const stem = it.name.replace(/\.[^.]+$/, '').toLowerCase();
        return stem.includes(q) || stem.endsWith(q);
      });
    }
    if (unratedOnly) {
      items = items.filter((it) => it.rating === 0 && it.flag === 'none' && !it.label);
    }
    const sm = getScrubSpriteMeta(fullPaths.length);
    sendJson(res, 200, {
      ok: true,
      dirPath: scanDir,
      sprite: {
        spriteCols: sm.cols,
        spriteRows: sm.rows,
        tileW: sm.tileW,
        tileH: sm.tileH,
        perSheet: sm.perSheet,
        totalSheets: sm.totalSheets,
      },
      items: items.map((it) => ({
        filePath: it.path,
        path: it.path,
        dirPath: scanDir,
        name: it.name,
        ext: it.ext,
        rating: it.rating,
        label: it.label,
        flag: it.flag,
        mtimeMs: it.mtimeMs,
        orientation: it.orientation || 1,
        spriteIndex: spriteIndexByPath.get(it.path) ?? 0,
      })),
    });
    return;
  }

  // v1.9.2: Contact-Sheet Sprite Sheet độ nét cao (5×5 = 25 ảnh/tấm, mỗi ô 320×213px, JPEG q75) cho scrubber 60-120fps
  if (method === 'GET' && p.startsWith('/api/scrub-sprite/')) {
    const rawIdx = p.slice('/api/scrub-sprite/'.length).replace(/\.jpe?g$/i, '');
    const sheetIndex = Number.parseInt(rawIdx, 10);
    if (!Number.isFinite(sheetIndex) || sheetIndex < 0) {
      res.writeHead(400);
      res.end('Invalid sheetIndex');
      return;
    }
    const dirParam = url.searchParams.get('dir') || config.rootDir;
    const targetDir = dirParam && fs.existsSync(dirParam) ? dirParam : config.rootDir;
    if (!targetDir || !fs.existsSync(targetDir)) {
      res.writeHead(404);
      res.end('Folder not found');
      return;
    }
    let cached = recentFolderPhotoPaths.get(targetDir);
    if (!cached || Date.now() - cached.updatedAt > 5 * 60_000) {
      const scan = await scanFolderForCulling(targetDir);
      const fullPaths = deduplicateRawJpg(scan.items).map((it) => it.path);
      cached = { paths: fullPaths, updatedAt: Date.now() };
      recentFolderPhotoPaths.set(targetDir, cached);
    }
    const buf = await getOrBuildScrubSpriteSheet(targetDir, cached.paths, sheetIndex);
    if (!buf) {
      res.writeHead(404);
      res.end('Sprite sheet not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(buf.length),
      'Cache-Control': 'public, max-age=86400, immutable',
    });
    res.end(buf);
    return;
  }

  // #3: Compressed JPEG preview for both heavy JPG and RAW (supports scrub 240px, cover 400px, thumb 800px, loupe 1920px)
  if (method === 'GET' && p === '/api/preview') {
    const filePath = url.searchParams.get('path') || '';
    const qRaw = url.searchParams.get('size') || url.searchParams.get('quality');
    const quality: 'scrub' | 'cover' | 'thumb' | 'loupe' =
      qRaw === 'scrub' ? 'scrub' : qRaw === 'cover' ? 'cover' : qRaw === 'loupe' ? 'loupe' : 'thumb';
    await serveCompressedPreview(filePath, quality, res, true);
    return;
  }

  // #1 (v1.5.2): Download endpoint streams 100% ORIGINAL file from disk (fs.createReadStream) for both JPG/PNG & RAW!
  if (method === 'GET' && p === '/api/download') {
    const filePath = resolveExistingFilePath(url.searchParams.get('path') || '');
    if (!filePath) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const st = await fsp.stat(filePath).catch(() => null);
    if (!st || !st.isFile()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const outName = path.basename(filePath);
    const mimeMap: Record<string, string> = {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.heic': 'image/heic',
      '.arw': 'image/x-sony-arw',
      '.cr2': 'image/x-canon-cr2',
      '.cr3': 'image/x-canon-cr3',
      '.nef': 'image/x-nikon-nef',
      '.dng': 'image/x-adobe-dng',
      '.raf': 'image/x-fuji-raf',
    };
    const contentType = mimeMap[ext] || 'application/octet-stream';
    const asciiFallback = outName.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': String(st.size),
      'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(outName)}`,
      'Cache-Control': 'private, max-age=3600',
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  // #8: EXIF Inspector for Mobile Remote (luôn trả JSON đầy đủ kèm dung lượng & ngày file, không bao giờ treo)
  if (method === 'GET' && p === '/api/exif') {
    const filePath = resolveExistingFilePath(url.searchParams.get('path') || '');
    if (!filePath) {
      sendJson(res, 200, { ok: true, exif: { fileName: '', sizeLabel: '', dateLabel: '' } });
      return;
    }
    const st = await fsp.stat(filePath).catch(() => null);
    const sizeLabel = st ? `${(st.size / (1024 * 1024)).toFixed(1)} MB` : '';
    const mtimeLabel = st
      ? new Date(st.mtimeMs).toLocaleString('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
    const fileName = path.basename(filePath);
    try {
      const data = await exifr.parse(filePath, {
        pick: [
          'ISO',
          'FNumber',
          'ExposureTime',
          'FocalLength',
          'Model',
          'LensModel',
          'DateTimeOriginal',
          'ExifImageWidth',
          'ExifImageHeight',
          'ImageWidth',
          'ImageHeight',
        ],
      });
      const exp =
        typeof data?.ExposureTime === 'number' && data.ExposureTime > 0
          ? data.ExposureTime >= 1
            ? `${data.ExposureTime.toFixed(1)}s`
            : `1/${Math.round(1 / data.ExposureTime)}s`
          : '';
      const w = Number(data?.ExifImageWidth || data?.ImageWidth || 0);
      const h = Number(data?.ExifImageHeight || data?.ImageHeight || 0);
      const dims = w > 0 && h > 0 ? `${w}×${h}` : '';
      const origDate =
        data?.DateTimeOriginal instanceof Date
          ? data.DateTimeOriginal.toLocaleString('vi-VN', {
              day: '2-digit',
              month: '2-digit',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })
          : mtimeLabel;
      const exif = {
        fileName,
        sizeLabel,
        dims,
        dateLabel: origDate,
        iso: data?.ISO ? `ISO ${data.ISO}` : '',
        aperture: data?.FNumber ? `f/${Number(data.FNumber).toFixed(1).replace(/\.0$/, '')}` : '',
        shutter: exp,
        focalLength: data?.FocalLength ? `${Math.round(data.FocalLength)}mm` : '',
        camera: data?.Model || '',
        lens: data?.LensModel || '',
      };
      sendJson(res, 200, { ok: true, ...exif, exif });
    } catch {
      const fallback = { fileName, sizeLabel, dims: '', dateLabel: mtimeLabel, iso: '', aperture: '', shutter: '', focalLength: '', camera: '', lens: '' };
      sendJson(res, 200, { ok: true, ...fallback, exif: fallback });
    }
    return;
  }

  // #2: Sync Watermark toggle between Mac and Mobile Remote
  if (method === 'POST' && p === '/api/control/watermark') {
    const body = await readJsonBody(req);
    config.watermarkEnabled = Boolean(body.enabled);
    persistConfigSync();
    sendJson(res, 200, { ok: true, watermarkEnabled: config.watermarkEnabled });
    return;
  }

  // #5: Start/Stop Cloudflare Quick Tunnel for Client Pick from Mobile Remote (supports SSD & Drive + Client PIN)
  if (method === 'POST' && p === '/api/control/client-tunnel/start') {
    const body = await readJsonBody(req);
    const source: 'local' | 'drive' = body.source === 'drive' ? 'drive' : 'local';
    const resTun = await startClientTunnel({
      source,
      albumDir: String(body.albumDir || config.rootDir || ''),
      driveAccountId: String(body.driveAccountId || 'primary'),
      driveFolderId: String(body.driveFolderId || ''),
      driveFolderName: String(body.driveFolderName || ''),
      maxPicks: body.maxPicks !== undefined ? Math.max(0, Number(body.maxPicks) || 0) : undefined,
      clientPinEnabled: typeof body.clientPinEnabled === 'boolean' ? body.clientPinEnabled : undefined,
      clientPin: typeof body.clientPin === 'string' ? body.clientPin : undefined,
      clientAllowDownload: typeof body.clientAllowDownload === 'boolean' ? body.clientAllowDownload : undefined,
      clientCoverPhotoPath: typeof body.clientCoverPhotoPath === 'string' ? body.clientCoverPhotoPath : undefined,
    });
    sendJson(res, resTun.ok ? 200 : 400, resTun);
    return;
  }
  if (method === 'POST' && p === '/api/control/client-tunnel/stop') {
    const st = await stopClientTunnel();
    sendJson(res, 200, { ok: true, status: st });
    return;
  }
  if (method === 'POST' && p === '/api/control/client-picks/copy-drive') {
    const resCp = await copyActiveClientPicksToDrive();
    sendJson(res, resCp.ok ? 200 : 400, resCp);
    return;
  }
  // v1.5.5: Mobile Remote — danh sách Link Khách & gạt nhanh Watermark / Cho tải / Mở-Khóa
  if (method === 'GET' && p === '/api/control/client-links') {
    sendJson(res, 200, { ok: true, ...getClientLinksOverview() });
    return;
  }
  const patchLinkMatch = method === 'PATCH' ? p.match(/^\/api\/control\/client-links\/([a-zA-Z0-9_-]+)$/) : null;
  if (patchLinkMatch) {
    const body = await readJsonBody(req);
    const patch: UpdateClientLinkPatch = {};
    if (typeof body.watermarkEnabled === 'boolean') patch.watermarkEnabled = body.watermarkEnabled;
    if (typeof body.allowDownload === 'boolean') patch.allowDownload = body.allowDownload;
    if (typeof body.allowSelection === 'boolean') patch.allowSelection = body.allowSelection;
    if (typeof body.notesEnabled === 'boolean') patch.notesEnabled = body.notesEnabled;
    if (typeof body.faceSearchEnabled === 'boolean') patch.faceSearchEnabled = body.faceSearchEnabled;
    if (typeof body.isActive === 'boolean') patch.isActive = body.isActive;
    const r = await updateManagedClientLink(patchLinkMatch[1], patch);
    sendJson(res, r.ok ? 200 : 404, r);
    return;
  }

  if (method === 'GET' && p === '/api/control/client-covers') {
    const source: 'local' | 'drive' = url.searchParams.get('source') === 'drive' ? 'drive' : 'local';
    const albumDir = url.searchParams.get('albumDir') || config.rootDir;
    const driveAccountId = url.searchParams.get('driveAccountId') || 'primary';
    const driveFolderId = url.searchParams.get('driveFolderId') || '';
    const r = await listClientCoverCandidates({ source, albumDir, driveAccountId, driveFolderId });
    sendJson(res, r.ok ? 200 : 400, r);
    return;
  }
  if (method === 'GET' && p === '/api/control/client-cover-thumb') {
    const source: 'local' | 'drive' = url.searchParams.get('source') === 'drive' ? 'drive' : 'local';
    const id = url.searchParams.get('id') || '';
    const driveAccountId = url.searchParams.get('driveAccountId') || 'primary';
    if (!id) {
      res.writeHead(400);
      res.end('Missing id');
      return;
    }
    try {
      const dataUrl = await getClientCoverThumb({ source, id, driveAccountId });
      if (!dataUrl || !dataUrl.includes(',')) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
      res.writeHead(200, {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(buf.length),
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(buf);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
    return;
  }

  if (method === 'POST' && p === '/api/rate') {
    const body = await readJsonBody(req);
    const filePath = String(body.filePath || '');
    const dirPath = String(body.dirPath || config.rootDir);
    if (!filePath || !fs.existsSync(filePath)) {
      sendJson(res, 404, { ok: false, error: 'File không tồn tại.' });
      return;
    }
    const rating = Math.max(0, Math.min(5, Number(body.rating) || 0));
    const rawLabel = body.label;
    const label: CullLabelColor | null =
      rawLabel === 'Red' || rawLabel === 'Yellow' || rawLabel === 'Green' || rawLabel === 'Blue' || rawLabel === 'Purple'
        ? rawLabel
        : null;
    const rawFlag = body.flag;
    const flag = rawFlag === 'pick' || rawFlag === 'reject' ? rawFlag : 'none';
    const result = await saveCullMetadata({
      dirPath: dirPath && fs.existsSync(dirPath) ? dirPath : path.dirname(filePath),
      writeXmp: true,
      entries: [{ filePath, rating, label, flag }],
    });
    sendJson(res, 200, result);
    return;
  }

  // #12: Video listing & live lightweight streaming
  if (method === 'GET' && p === '/api/videos') {
    const dirParam = url.searchParams.get('dir') || config.rootDir;
    const videos = await listVideosInDir(dirParam);
    sendJson(res, 200, { ok: true, videos });
    return;
  }
  if (method === 'GET' && p === '/api/video-stream') {
    const filePath = url.searchParams.get('path') || '';
    streamMobileVideo(filePath, req, res);
    return;
  }

  // #13: Generate QR SVG data URL for any Drive link (Event Live QR)
  if (method === 'GET' && p === '/api/qr-svg') {
    const text = (url.searchParams.get('text') || '').trim();
    if (!text) {
      sendJson(res, 400, { ok: false, error: 'Thiếu nội dung QR' });
      return;
    }
    sendJson(res, 200, { ok: true, qrDataUrl: generateQrDataUrl(text) });
    return;
  }

  // #5–#12: Remote Control state (drives, Drive accounts, LUT config, checkpoints, job progress)
  if (method === 'GET' && p === '/api/control/state') {
    const [drives, accounts, checkpoints] = await Promise.all([
      listSystemDrives(),
      listAllDriveAuthStatuses(),
      listPendingUploadCheckpoints(),
    ]);
    const lut = getLutConfig();
    sendJson(res, 200, {
      ok: true,
      rootDir: config.rootDir,
      drives,
      accounts: accounts.filter((a) => a.signedIn).map((a) => ({
        accountId: a.accountId || 'primary',
        label: a.label || a.email || 'Primary',
        email: a.email || '',
        freeLabel: a.quotaLimitBytes ? formatBytes(Math.max(0, a.quotaLimitBytes - (a.quotaUsageBytes || 0))) : '',
      })),
      watermarkEnabled: config.watermarkEnabled,
      clientMaxPicks: config.clientMaxPicks,
      clientPinEnabled: config.clientPinEnabled,
      clientPin: config.clientPin,
      clientAllowDownload: config.clientAllowDownload,
      clientCoverPhotoPath: config.clientCoverPhotoPath,
      clientSource,
      clientDriveAccountId,
      clientDriveFolderId,
      clientDriveFolderName,
      clientPicksCount: clientPicks.size,
      clientTunnelRunning: Boolean(clientTunnelOrigin),
      clientPublicUrl: clientTunnelOrigin ? `${clientTunnelOrigin}/client/${clientToken}` : null,
      clientAlbumDir,
      lut,
      studioShows: listStudioShows().slice(0, 12),
      checkpoints,
      job: remoteJob,
      canRetryLastUpload: Boolean(lastUploadParams),
    });
    return;
  }

  if (method === 'GET' && p === '/api/drive/folders') {
    const accountId = url.searchParams.get('accountId') || 'primary';
    const parentId = url.searchParams.get('parentId') || 'root';
    const result = await listDriveFolders(accountId, parentId);
    sendJson(res, 200, result);
    return;
  }

  if (method === 'POST' && p === '/api/drive/create-folder') {
    const body = await readJsonBody(req);
    const accountId = String(body.accountId || 'primary');
    const parentId = String(body.parentId || 'root');
    const name = String(body.name || '').trim();
    if (!name) {
      sendJson(res, 400, { ok: false, error: 'Chưa nhập tên thư mục.' });
      return;
    }
    const result = await createDriveFolder(accountId, parentId, name);
    sendJson(res, 200, result);
    return;
  }

  // #6: Create Show structure on SSD + matching folder on Drive
  if (method === 'POST' && p === '/api/control/create-show') {
    const body = await readJsonBody(req);
    const rawName = String(body.showName || '').trim();
    const baseDir = String(body.baseDir || config.rootDir || '').trim();
    const accountId = String(body.accountId || 'primary');
    const driveParentId = String(body.driveParentId || '').trim();
    if (!rawName || !baseDir || !fs.existsSync(baseDir)) {
      sendJson(res, 400, { ok: false, error: 'Hãy nhập tên Show và chọn ổ SSD đích hợp lệ.' });
      return;
    }
    const showFolderName = toShowFolderName(rawName);
    const showPath = path.join(baseDir, showFolderName);
    const subdirs = ['01_RAW', '02_VIDEO', '00_DELOG', '03_CHON_LOC', '04_GIAO_NONG'];
    await fsp.mkdir(showPath, { recursive: true });
    for (const sub of subdirs) {
      await fsp.mkdir(path.join(showPath, sub), { recursive: true });
    }
    config.rootDir = showPath;
    persistConfigSync();

    let driveFolder: { id: string; name: string; webViewLink?: string } | null = null;
    if (driveParentId) {
      const created = await createDriveFolder(accountId, driveParentId, showFolderName);
      if (created.ok && created.folder) {
        driveFolder = {
          id: created.folder.id,
          name: created.folder.name,
          webViewLink: created.webViewLink,
        };
      }
    }
    sendJson(res, 200, { ok: true, showPath, showFolderName, driveFolder });
    return;
  }

  // #7: 1-tap Share Drive link for client (anyone reader + ready Zalo message)
  if (method === 'POST' && p === '/api/control/share-client') {
    const body = await readJsonBody(req);
    const urlOrId = String(body.urlOrId || '').trim();
    const accountId = String(body.accountId || 'primary');
    const showName = String(body.showName || '').trim();
    if (!urlOrId) {
      sendJson(res, 400, { ok: false, error: 'Chưa chọn thư mục Google Drive.' });
      return;
    }
    const resShare = await shareDriveItem({ urlOrId, accountId, mode: 'anyone-reader' });
    if (!resShare.ok || !resShare.webViewLink) {
      sendJson(res, 400, { ok: false, error: resShare.error || 'Không mở được quyền xem.' });
      return;
    }
    const label = showName || resShare.name || 'Bộ ảnh/video';
    const zaloText = `TAHY MEDIA gửi anh/chị link xem & tải ${label}:\n${resShare.webViewLink}\nChúc anh/chị nhiều niềm vui!`;
    sendJson(res, 200, { ok: true, webViewLink: resShare.webViewLink, zaloText, name: resShare.name });
    return;
  }

  // #5: Run Card -> D1, D1 -> Drive, or Full Chain from phone (read-only on source card, NO delete!)
  if (method === 'POST' && p === '/api/control/run-pipeline') {
    if (remoteJob.running) {
      sendJson(res, 409, { ok: false, error: 'Đang có tác vụ khác đang chạy trên Mac.' });
      return;
    }
    const body = await readJsonBody(req);
    const mode = String(body.mode || 'd1-to-drive') as 'card-to-d1' | 'd1-to-drive' | 'full-chain';
    const showName = toShowFolderName(String(body.showName || path.basename(config.rootDir || 'TAHY_Show')));
    const cardDir = String(body.cardDir || '').trim();
    const drive1Base = String(body.drive1Dir || config.rootDir || '').trim();
    const drive2Base = String(body.drive2Dir || '').trim();
    const accountId = String(body.accountId || 'primary');
    const driveFolderId = parseGoogleDriveFolderId(String(body.driveFolderId || '')) || String(body.driveFolderId || '').trim();
    const fileFilter = String(body.fileFilter || 'all') as 'all' | 'photo' | 'raw' | 'jpg' | 'video';
    const allowedExtensions: string[] | undefined =
      fileFilter === 'photo'
        ? [...RAW_EXT_SET, '.jpg', '.jpeg', '.png', '.heic', '.webp']
        : fileFilter === 'raw'
        ? [...RAW_EXT_SET]
        : fileFilter === 'jpg'
        ? ['.jpg', '.jpeg']
        : fileFilter === 'video'
        ? [...VIDEO_EXT_SET]
        : undefined;

    if (mode === 'd1-to-drive') {
      if (!drive1Base || !fs.existsSync(drive1Base) || !driveFolderId) {
        sendJson(res, 400, { ok: false, error: 'Hãy chọn thư mục Ổ 1 và thư mục đích Google Drive.' });
        return;
      }
      runUploadBackground(drive1Base, accountId, driveFolderId, showName, 'upload', undefined, allowedExtensions);
      sendJson(res, 200, { ok: true, job: remoteJob });
      return;
    }

    if (!cardDir || !fs.existsSync(cardDir) || !drive1Base || !fs.existsSync(drive1Base)) {
      sendJson(res, 400, { ok: false, error: 'Hãy chọn Thẻ nhớ nguồn và thư mục Ổ 1 hợp lệ.' });
      return;
    }

    const d1Dest =
      path.basename(drive1Base).toLowerCase() === showName.toLowerCase()
        ? drive1Base
        : path.join(drive1Base, showName);

    remoteJob = {
      running: true,
      kind: mode === 'full-chain' ? 'chain' : 'copy',
      stage: `Đang chép & verify Thẻ ➔ Ổ 1 (${showName})...`,
      percent: 1,
      speedMBs: 0,
      doneFiles: 0,
      totalFiles: 0,
      error: null,
      failedFiles: [],
      finishedAt: null,
    };

    void (async () => {
      try {
        await fsp.mkdir(d1Dest, { recursive: true });
        const cp1 = await runCopyAndVerify(
          {
            jobId: `remote-cp1-${Date.now()}`,
            stage: 'card-to-drive1',
            sourceDir: cardDir,
            destDir: d1Dest,
            engine: 'builtin',
            dateFilterMode: 'all',
            targetDate: new Date().toISOString().slice(0, 10),
            overnightMode: true,
            conflictPolicy: 'skip',
            allowedExtensions,
          },
          (ev) => {
            remoteJob.percent = Math.round(ev.percent || 0);
            remoteJob.speedMBs = ev.speedMBs || 0;
            remoteJob.doneFiles = ev.filesCompleted || 0;
            remoteJob.totalFiles = ev.totalFiles || 0;
            remoteJob.stage = `Thẻ ➔ Ổ 1 (${remoteJob.doneFiles}/${remoteJob.totalFiles})`;
          }
        );
        if (!cp1.success) throw new Error(cp1.error || 'Lỗi copy Thẻ ➔ Ổ 1');

        if (drive2Base && fs.existsSync(drive2Base)) {
          const d2Dest = path.join(drive2Base, showName);
          await fsp.mkdir(d2Dest, { recursive: true });
          remoteJob.stage = `Đang sao lưu Ổ 1 ➔ Ổ 2 (${showName})...`;
          const cp2 = await runCopyAndVerify(
            {
              jobId: `remote-cp2-${Date.now()}`,
              stage: 'drive1-to-drive2',
              sourceDir: d1Dest,
              destDir: d2Dest,
              engine: 'builtin',
              dateFilterMode: 'all',
              targetDate: new Date().toISOString().slice(0, 10),
              overnightMode: true,
              conflictPolicy: 'skip',
            },
            (ev) => {
              remoteJob.percent = Math.round(ev.percent || 0);
              remoteJob.speedMBs = ev.speedMBs || 0;
              remoteJob.stage = `Ổ 1 ➔ Ổ 2 (${ev.filesCompleted || 0}/${ev.totalFiles || 0})`;
            }
          );
          if (!cp2.success) throw new Error(cp2.error || 'Lỗi sao lưu Ổ 2');
        }

        if (mode === 'full-chain' && driveFolderId) {
          runUploadBackground(d1Dest, accountId, driveFolderId, showName, 'chain', undefined, allowedExtensions);
          return;
        }

        remoteJob.running = false;
        remoteJob.percent = 100;
        remoteJob.stage = 'Hoàn tất chép & verify an toàn';
        remoteJob.resultMessage = `Đã chép ${cp1.copiedFiles + cp1.skippedFiles} file vào ${d1Dest}`;
        remoteJob.finishedAt = Date.now();
        void sendTelegramMessage(`✅ TAHY MEDIA Remote — Chép thẻ xong!\n• Show: ${showName}\n• Đích: ${d1Dest}`);
        void handleRemoteAutoSleepIfNeeded(`Chép thẻ "${showName}"`);
      } catch (err) {
        const msg = errorMessage(err);
        remoteJob.running = false;
        remoteJob.error = msg;
        remoteJob.stage = `Lỗi: ${msg}`;
        remoteJob.finishedAt = Date.now();
        void sendTelegramMessage(`❌ TAHY MEDIA Remote — Lỗi chạy chuỗi "${showName}": ${msg}`);
      }
    })();

    sendJson(res, 200, { ok: true, job: remoteJob });
    return;
  }

  // #9: 1-tap Retry failed upload or Resume pending checkpoint
  if (method === 'POST' && p === '/api/control/retry-upload') {
    if (remoteJob.running) {
      sendJson(res, 409, { ok: false, error: 'Đang có tác vụ chạy.' });
      return;
    }
    const body = await readJsonBody(req);
    const checkpointId = String(body.checkpointId || '').trim();
    if (checkpointId) {
      const cps = await listPendingUploadCheckpoints();
      const cp = cps.find((x) => x.id === checkpointId);
      if (!cp) {
        sendJson(res, 404, { ok: false, error: 'Không tìm thấy phiên upload dở dang.' });
        return;
      }
      const baseDir = cp.items[0]?.localPath ? path.dirname(cp.items[0].localPath) : config.rootDir;
      runUploadBackground(baseDir, cp.accountId || 'primary', cp.parentFolderId, cp.folderName || 'Resume_Upload', 'upload', {
        id: cp.id,
        items: cp.items,
      });
      sendJson(res, 200, { ok: true, job: remoteJob });
      return;
    }
    if (lastUploadParams) {
      runUploadBackground(
        lastUploadParams.sourceDir,
        lastUploadParams.accountId,
        lastUploadParams.parentFolderId,
        lastUploadParams.projectName,
        'upload'
      );
      sendJson(res, 200, { ok: true, job: remoteJob });
      return;
    }
    sendJson(res, 400, { ok: false, error: 'Không có phiên upload lỗi/dở dang để thử lại.' });
    return;
  }

  // #8: Paste assistant's Google Drive link -> Download to SSD or Copy Drive <-> Drive
  if (method === 'POST' && p === '/api/control/transfer-link') {
    if (remoteJob.running) {
      sendJson(res, 409, { ok: false, error: 'Đang có tác vụ khác đang chạy.' });
      return;
    }
    const body = await readJsonBody(req);
    const sourceLink = String(body.sourceLink || '').trim();
    const targetMode = String(body.targetMode || 'local') as 'local' | 'drive';
    const destDir = String(body.destDir || config.rootDir || '').trim();
    const sourceAccountId = String(body.sourceAccountId || 'primary');
    const destAccountId = String(body.destAccountId || 'primary');
    const destFolderId = parseGoogleDriveFolderId(String(body.destFolderId || '')) || String(body.destFolderId || '').trim();

    if (!sourceLink) {
      sendJson(res, 400, { ok: false, error: 'Hãy dán link Google Drive nguồn.' });
      return;
    }

    const destFolderName = String(body.destFolderName || '').trim();
    const destDriveLink = destFolderId ? `https://drive.google.com/drive/folders/${destFolderId}` : undefined;
    const transferStartedAt = Date.now();

    remoteJob = {
      running: true,
      kind: 'transfer',
      stage: targetMode === 'local' ? 'Đang tải link Drive về ổ SSD...' : 'Đang sao lưu Drive ↔ Drive...',
      percent: 5,
      speedMBs: 0,
      doneFiles: 0,
      totalFiles: 0,
      error: null,
      failedFiles: [],
      finishedAt: null,
      sourceText: sourceLink,
      destText: targetMode === 'local' ? destDir : `${destAccountId}${destFolderName ? ` / ${destFolderName}` : ` / ${destFolderId}`}`,
      destLink: targetMode === 'drive' ? destDriveLink : undefined,
    };

    void (async () => {
      const dstAuth = targetMode === 'drive' ? await getDriveAuthStatus(destAccountId).catch(() => null) : null;
      const dstEmail = dstAuth?.email || destAccountId;
      const resolvedDestLabel =
        targetMode === 'local'
          ? destDir
          : `${dstEmail} / ${destFolderName || destFolderId}`;
      remoteJob.destText = resolvedDestLabel;
      try {
        if (targetMode === 'local') {
          if (!destDir) throw new Error('Chưa chọn thư mục đích trên SSD.');
          await fsp.mkdir(destDir, { recursive: true });
          const resDl = await downloadDriveToLocal(
            { urlOrId: sourceLink, destDir, accountId: sourceAccountId },
            (ev) => {
              remoteJob.percent = Math.round(ev.percent || 0);
              remoteJob.speedMBs = ev.speedMBs || 0;
              remoteJob.doneFiles = ev.filesDone || 0;
              remoteJob.totalFiles = ev.totalFiles || 0;
              remoteJob.stage = `Tải về SSD (${remoteJob.doneFiles}/${remoteJob.totalFiles}): ${ev.currentFile || ''}`;
            }
          );
          if (!resDl.success) throw new Error(resDl.error || 'Tải link Drive thất bại');
          const finalDest = resDl.destPathOrLink || destDir;
          remoteJob.running = false;
          remoteJob.percent = 100;
          remoteJob.stage = 'Đã tải xong link thợ phụ về SSD';
          remoteJob.destText = finalDest;
          remoteJob.resultMessage = `Đã tải ${resDl.filesDone} file vào ${finalDest}`;
          remoteJob.finishedAt = Date.now();
          void sendDriveTelegramReport({
            status: resDl.failedFiles > 0 ? 'partial' : 'success',
            taskLabel: 'Tải Link Drive thợ phụ',
            origin: 'mobile',
            sourceText: sourceLink,
            destText: finalDest,
            filesSuccess: resDl.filesDone,
            filesSkipped: resDl.skippedFiles,
            filesFailed: resDl.failedFiles,
            filesTotal: resDl.totalFiles,
            bytesTransferred: resDl.totalBytes,
            durationMs: Date.now() - transferStartedAt,
            errors: resDl.errors,
          });
        } else {
          if (!destFolderId) throw new Error('Chưa chọn thư mục Drive đích.');
          const resCp = await copyDriveToDrive(
            { sourceUrlOrId: sourceLink, sourceAccountId, destAccountId, destFolderUrlOrId: destFolderId },
            (ev) => {
              remoteJob.percent = Math.round(ev.percent || 0);
              remoteJob.doneFiles = ev.filesDone || 0;
              remoteJob.totalFiles = ev.totalFiles || 0;
              remoteJob.stage = `Drive ↔ Drive (${remoteJob.doneFiles}/${remoteJob.totalFiles}): ${ev.currentFile || ''}`;
            }
          );
          if (!resCp.success) throw new Error(resCp.error || 'Copy Drive ↔ Drive thất bại');
          const finalLink =
            resCp.destPathOrLink && /^https?:\/\//i.test(resCp.destPathOrLink)
              ? resCp.destPathOrLink
              : destDriveLink;
          remoteJob.running = false;
          remoteJob.percent = 100;
          remoteJob.stage = 'Đã sao lưu Drive ↔ Drive xong';
          remoteJob.resultLink = finalLink;
          remoteJob.destLink = finalLink;
          remoteJob.resultMessage = `Đã copy ${resCp.filesDone} file sang Drive lưu trữ.`;
          remoteJob.finishedAt = Date.now();
          void sendDriveTelegramReport({
            status: resCp.failedFiles > 0 ? 'partial' : 'success',
            taskLabel: 'Tải Link Drive thợ phụ → Drive',
            origin: 'mobile',
            sourceText: sourceLink,
            destText: resolvedDestLabel,
            destLink: finalLink,
            filesSuccess: resCp.filesDone,
            filesSkipped: resCp.skippedFiles,
            filesFailed: resCp.failedFiles,
            filesTotal: resCp.totalFiles,
            bytesTransferred: resCp.totalBytes,
            durationMs: Date.now() - transferStartedAt,
            errors: resCp.errors,
          });
        }
      } catch (err) {
        const msg = errorMessage(err);
        remoteJob.running = false;
        remoteJob.error = msg;
        remoteJob.stage = `Lỗi: ${msg}`;
        remoteJob.finishedAt = Date.now();
        void sendDriveTelegramReport({
          status: 'failed',
          taskLabel: targetMode === 'local' ? 'Tải Link Drive thợ phụ' : 'Tải Link Drive thợ phụ → Drive',
          origin: 'mobile',
          sourceText: sourceLink,
          destText: resolvedDestLabel,
          destLink: targetMode === 'drive' ? destDriveLink : undefined,
          filesSuccess: remoteJob.doneFiles,
          filesFailed: Math.max(1, remoteJob.totalFiles - remoteJob.doneFiles),
          filesTotal: remoteJob.totalFiles,
          durationMs: Date.now() - transferStartedAt,
          errors: [msg],
        });
      }
    })();

    sendJson(res, 200, { ok: true, job: remoteJob });
    return;
  }

  // #10: Collect rated/labeled selects into 03_CHON_LOC (+ optional auto-upload to Drive)
  if (method === 'POST' && p === '/api/control/collect-selects') {
    const body = await readJsonBody(req);
    const dir = String(body.dir || config.rootDir || '').trim();
    const minRating = Number(body.minRating ?? 3);
    const labelFilter = String(body.label || '').trim();
    const autoUpload = Boolean(body.autoUpload);
    const accountId = String(body.accountId || 'primary');
    const driveFolderId = parseGoogleDriveFolderId(String(body.driveFolderId || '')) || String(body.driveFolderId || '').trim();

    if (!dir || !fs.existsSync(dir)) {
      sendJson(res, 400, { ok: false, error: 'Thư mục nguồn không hợp lệ.' });
      return;
    }
    const scan = await scanFolderForCulling(dir);
    const matched = deduplicateRawJpg(scan.items).filter((it) => {
      if (labelFilter && it.label !== labelFilter) return false;
      if (minRating > 0 && it.rating < minRating) return false;
      return minRating > 0 || Boolean(labelFilter) ? true : it.rating > 0 || it.flag === 'pick';
    });
    if (!matched.length) {
      sendJson(res, 400, { ok: false, error: 'Không có ảnh nào khớp điều kiện lọc.' });
      return;
    }
    const destDir = path.join(dir, '03_CHON_LOC');
    const resCopy = await copyCullSelects({
      sourceDir: dir,
      destDir,
      filePaths: matched.map((m) => m.path),
    });
    if (!resCopy.ok) {
      sendJson(res, 500, resCopy);
      return;
    }
    if (autoUpload && driveFolderId) {
      runUploadBackground(destDir, accountId, driveFolderId, `03_CHON_LOC_${path.basename(dir)}`, 'collect');
    }
    sendJson(res, 200, {
      ok: true,
      copiedCount: resCopy.copiedCount,
      destDir,
      uploading: Boolean(autoUpload && driveFolderId),
    });
    return;
  }

  // #11: Same-Day Express (1-20 photos -> 2048px sRGB JPG + optional TAHY MEDIA watermark -> phone download OR Drive + share link)
  if (method === 'POST' && p === '/api/control/express-export') {
    const body = await readJsonBody(req);
    const filePaths = Array.isArray(body.filePaths) ? body.filePaths.map(String) : [];
    const watermark = Boolean(body.watermark);
    const uploadToDrive = Boolean(body.uploadToDrive);
    const accountId = String(body.accountId || 'primary');
    const driveFolderId = parseGoogleDriveFolderId(String(body.driveFolderId || '')) || String(body.driveFolderId || '').trim();

    if (!filePaths.length) {
      sendJson(res, 400, { ok: false, error: 'Chưa chọn ảnh nào để xuất gấp.' });
      return;
    }
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
    const baseDir = config.rootDir && fs.existsSync(config.rootDir) ? config.rootDir : path.dirname(filePaths[0]);
    const destDir = path.join(baseDir, `04_GIAO_NONG_${stamp}`);
    const exp = await exportSameDayExpress(filePaths, destDir, watermark);
    if (!exp.ok) {
      sendJson(res, 500, exp);
      return;
    }

    let shareLink: string | undefined;
    let zaloText: string | undefined;
    if (uploadToDrive && driveFolderId) {
      const up = await uploadProjectToDrive(
        {
          jobId: `express-${Date.now()}`,
          accountId,
          parentFolderId: driveFolderId,
          createProjectSubfolder: `Giao_Nong_${stamp}`,
          items: exp.exported.map((x) => ({ localPath: x.fullPath, remoteName: x.name })),
        },
        () => {}
      );
      if (up.success && up.targetFolderId) {
        const sh = await shareDriveItem({ urlOrId: up.targetFolderId, accountId, mode: 'anyone-reader' });
        shareLink = sh.webViewLink || up.webViewLink;
        if (shareLink) {
          zaloText = `TAHY MEDIA gửi anh/chị bộ ảnh giao nóng tại tiệc:\n${shareLink}`;
        }
      }
    }

    sendJson(res, 200, {
      ok: true,
      destDir,
      files: exp.exported.map((f) => ({
        name: f.name,
        fullPath: f.fullPath,
        downloadUrl: `/api/express-file?path=${encodeURIComponent(f.fullPath)}`,
      })),
      shareLink,
      zaloText,
    });
    return;
  }

  if (method === 'GET' && p === '/api/express-file') {
    const filePath = url.searchParams.get('path') || '';
    if (!filePath || !fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const buf = await fsp.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(buf.length),
      'Content-Disposition': `attachment; filename="${path.basename(filePath)}"`,
    });
    res.end(buf);
    return;
  }

  // #12: Remote Batch Delog S-Log3 (.cube)
  if (method === 'POST' && p === '/api/control/run-delog') {
    if (remoteJob.running) {
      sendJson(res, 409, { ok: false, error: 'Đang có tác vụ khác đang chạy.' });
      return;
    }
    const body = await readJsonBody(req);
    const sourceDir = String(body.sourceDir || config.rootDir || '').trim();
    const lutPath = String(body.lutPath || getLutConfig().lutPath || '').trim();
    const qualityMode = (body.qualityMode === 'original' || body.qualityMode === 'prores' ? body.qualityMode : '1080p') as
      | 'original'
      | 'prores'
      | '1080p';

    if (!sourceDir || !fs.existsSync(sourceDir)) {
      sendJson(res, 400, { ok: false, error: 'Thư mục video không tồn tại.' });
      return;
    }
    if (!lutPath || !fs.existsSync(lutPath)) {
      sendJson(res, 400, { ok: false, error: 'Chưa cấu hình file LUT (.cube) trên Mac.' });
      return;
    }

    remoteJob = {
      running: true,
      kind: 'delog',
      stage: 'Đang chạy Delog hàng loạt S-Log3...',
      percent: 1,
      speedMBs: 0,
      doneFiles: 0,
      totalFiles: 0,
      error: null,
      failedFiles: [],
      finishedAt: null,
    };

    void (async () => {
      try {
        const resDelog = await renderDelogProxies(
          { sourceDir, lutPath, qualityMode, onlySLog3: false },
          (ev) => {
            remoteJob.percent = Math.round(ev.percent || 0);
            remoteJob.doneFiles = ev.done || 0;
            remoteJob.totalFiles = ev.total || 0;
            remoteJob.stage = `Delog (${ev.done}/${ev.total}): ${ev.currentFile || ''}`;
          }
        );
        if (!resDelog.ok) throw new Error(resDelog.error || 'Delog thất bại');
        remoteJob.running = false;
        remoteJob.percent = 100;
        remoteJob.stage = `Hoàn tất Delog ${resDelog.rendered} clip`;
        remoteJob.resultMessage = `Đã xuất ${resDelog.rendered} clip vào ${resDelog.outputDir}`;
        remoteJob.finishedAt = Date.now();
        void sendTelegramMessage(`🎨 TAHY MEDIA Remote — Delog hàng loạt xong!\n• Đã xuất: ${resDelog.rendered} clip\n• Thư mục: ${resDelog.outputDir}`);
        void handleRemoteAutoSleepIfNeeded(`Delog ${resDelog.rendered} clip`);
      } catch (err) {
        const msg = errorMessage(err);
        remoteJob.running = false;
        remoteJob.error = msg;
        remoteJob.stage = `Lỗi Delog: ${msg}`;
        remoteJob.finishedAt = Date.now();
        void sendTelegramMessage(`❌ TAHY MEDIA Remote — Lỗi Delog: ${msg}`);
      }
    })();

    sendJson(res, 200, { ok: true, job: remoteJob });
    return;
  }

  res.writeHead(404);
  res.end('Not found');
}

export function getRemoteServerStatus(): RemoteServerStatus {
  const running = Boolean(server && server.listening);
  const { lanIp, tailscaleIp } = detectNetworkIps();
  const port = config.port;
  const lanUrl = running && lanIp ? `http://${lanIp}:${port}` : null;
  const tailscaleUrl = running && tailscaleIp ? `http://${tailscaleIp}:${port}` : null;
  const baseForClient = lanUrl || tailscaleUrl;
  const clientUrl = baseForClient ? `${baseForClient}/client/${clientToken}` : null;
  const tailscaleClientUrl = tailscaleUrl ? `${tailscaleUrl}/client/${clientToken}` : null;
  const clientPublicUrl = clientTunnelOrigin ? `${clientTunnelOrigin}/client/${clientToken}` : null;
  return {
    running,
    port,
    pin: config.pin,
    rootDir: config.rootDir,
    inactivityMinutes: config.inactivityMinutes,
    autoSleep: config.autoSleep,
    autoStartRemote: config.autoStartRemote,
    autoStartTunnel: config.autoStartTunnel,
    watermarkEnabled: config.watermarkEnabled,
    clientMaxPicks: config.clientMaxPicks,
    clientPinEnabled: config.clientPinEnabled,
    clientPin: config.clientPin,
    clientAllowDownload: config.clientAllowDownload,
    customDomain: config.customDomain,
    cloudflareTunnelToken: config.cloudflareTunnelToken,
    clientCoverPhotoPath: config.clientCoverPhotoPath,
    clientAlbumTitle: config.clientAlbumTitle,
    geminiApiKey: config.geminiApiKey,
    clientSource,
    clientDriveAccountId,
    clientDriveFolderId,
    clientDriveFolderName,
    lanUrl,
    tailscaleUrl,
    clientUrl,
    tailscaleClientUrl,
    clientTunnelRunning: Boolean(clientTunnelOrigin),
    clientAlbumDir,
    clientPublicUrl,
    clientPublicQr: clientPublicUrl ? generateQrDataUrl(clientPublicUrl) : null,
    lanQr: lanUrl ? generateQrDataUrl(lanUrl) : null,
    tailscaleQr: tailscaleUrl ? generateQrDataUrl(tailscaleUrl) : null,
    clientQr: clientUrl ? generateQrDataUrl(clientUrl) : null,
    clientPicks: Array.from(clientPicks.values()).map((x) => x.name),
  };
}

export async function startRemoteServer(partial?: Partial<RemoteServerConfig>): Promise<RemoteServerStatus> {
  if (partial) {
    if (typeof partial.rootDir === 'string' && partial.rootDir.trim()) config.rootDir = partial.rootDir.trim();
    if (typeof partial.pin === 'string' && /^\d{4,8}$/.test(partial.pin.trim())) config.pin = partial.pin.trim();
    if (typeof partial.port === 'number' && partial.port >= 1024 && partial.port <= 65535) config.port = partial.port;
    if (typeof partial.inactivityMinutes === 'number') config.inactivityMinutes = partial.inactivityMinutes;
    if (typeof partial.autoSleep === 'boolean') config.autoSleep = partial.autoSleep;
    persistConfigSync();
  }

  if (server && server.listening) {
    resetInactivityWatchdog();
    return getRemoteServerStatus();
  }

  sessionTokens.clear();
  clientToken = randomBytes(6).toString('hex');
  lastActivityMs = Date.now();

  const srv = http.createServer((req, res) => {
    void handleRequest(req, res).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500);
        res.end('Internal error');
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(config.port, '0.0.0.0', () => {
      srv.removeListener('error', reject);
      resolve();
    });
  });

  server = srv;
  if (blockerId === null) {
    blockerId = powerSaveBlocker.start('prevent-app-suspension');
  }
  resetInactivityWatchdog();
  return getRemoteServerStatus();
}

export async function stopRemoteServer(): Promise<RemoteServerStatus> {
  if (inactivityTimer) {
    clearInterval(inactivityTimer);
    inactivityTimer = null;
  }
  if (blockerId !== null && powerSaveBlocker.isStarted(blockerId)) {
    powerSaveBlocker.stop(blockerId);
  }
  blockerId = null;
  sessionTokens.clear();
  if (server) {
    const s = server;
    server = null;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  return getRemoteServerStatus();
}

export function updateRemoteServerConfig(partial: Partial<RemoteServerConfig>): RemoteServerStatus {
  if (typeof partial.rootDir === 'string') config.rootDir = partial.rootDir;
  if (typeof partial.pin === 'string' && /^\d{4,8}$/.test(partial.pin.trim())) {
    if (partial.pin.trim() !== config.pin) {
      config.pin = partial.pin.trim();
      sessionTokens.clear();
    }
  }
  if (typeof partial.inactivityMinutes === 'number') config.inactivityMinutes = partial.inactivityMinutes;
  if (typeof partial.autoSleep === 'boolean') config.autoSleep = partial.autoSleep;
  if (typeof partial.autoStartRemote === 'boolean') config.autoStartRemote = partial.autoStartRemote;
  if (typeof partial.autoStartTunnel === 'boolean') config.autoStartTunnel = partial.autoStartTunnel;
  if (typeof partial.watermarkEnabled === 'boolean') config.watermarkEnabled = partial.watermarkEnabled;
  if (typeof partial.clientMaxPicks === 'number' && partial.clientMaxPicks >= 0) {
    config.clientMaxPicks = Math.floor(partial.clientMaxPicks);
  }
  if (typeof partial.clientPinEnabled === 'boolean') config.clientPinEnabled = partial.clientPinEnabled;
  if (typeof partial.clientPin === 'string' && /^\d{4,6}$/.test(partial.clientPin.trim())) {
    config.clientPin = partial.clientPin.trim();
    clientSessionTokens.clear();
  }
  if (partial.clientSource === 'local' || partial.clientSource === 'drive') {
    clientSource = partial.clientSource;
  }
  if (typeof partial.clientDriveAccountId === 'string' && partial.clientDriveAccountId.trim()) {
    clientDriveAccountId = partial.clientDriveAccountId.trim();
  }
  if (typeof partial.clientDriveFolderId === 'string') {
    clientDriveFolderId = partial.clientDriveFolderId.trim();
  }
  if (typeof partial.clientDriveFolderName === 'string') {
    clientDriveFolderName = partial.clientDriveFolderName.trim();
  }
  if (typeof partial.clientAllowDownload === 'boolean') {
    config.clientAllowDownload = partial.clientAllowDownload;
  }
  if (typeof partial.customDomain === 'string') {
    config.customDomain = partial.customDomain.trim();
  }
  if (typeof partial.cloudflareTunnelToken === 'string') {
    config.cloudflareTunnelToken = partial.cloudflareTunnelToken.trim();
  }
  if (typeof partial.clientCoverPhotoPath === 'string') {
    config.clientCoverPhotoPath = partial.clientCoverPhotoPath.trim();
  }
  if (typeof partial.clientAlbumTitle === 'string') {
    config.clientAlbumTitle = partial.clientAlbumTitle.trim();
  }
  if (typeof partial.geminiApiKey === 'string') {
    config.geminiApiKey = partial.geminiApiKey.trim();
  }
  persistConfigSync();
  resetInactivityWatchdog();
  return getRemoteServerStatus();
}

export async function startRemoteServerIfAutoStart(): Promise<void> {
  if (config.autoStartRemote) {
    try {
      await startRemoteServer();
    } catch (err) {
      // Trùng cổng 3847 hoặc lỗi khởi động — không bao giờ làm crash app
      console.warn('[Remote] Auto-start skipped:', errorMessage(err));
    }
  }
  if (config.autoStartTunnel) {
    try {
      const res = await startSharedClientTunnel();
      if (!res.ok) {
        console.warn('[Tunnel] Auto-start skipped:', res.error || 'unknown');
      }
    } catch (err) {
      console.warn('[Tunnel] Auto-start failed:', errorMessage(err));
    }
  }
}

export async function clearRemotePreviewCache() {
  const [cull, mob, drv] = await Promise.all([
    clearCullPreviewCache(),
    clearMobilePreviewCache(),
    clearDriveThumbCache(),
    clearScrubSpriteCache(),
  ]);
  return {
    ok: cull.ok,
    freedBytes: cull.freedBytes + mob.freedBytes + drv.freedBytes,
    deletedFiles: cull.deletedFiles + mob.deletedFiles + drv.deletedFiles,
  };
}
