/**
 * Cloudflare Cloud 24/7 Service (v1.7.0)
 * - Gọi trực tiếp Cloudflare REST API v4 từ Electron main process (không cần wrangler CLI).
 * - Tự tạo KV Namespace `TAHY_ALBUMS_KV`, deploy Worker ES Module `tahy-album-cloud`,
 *   đồng bộ OAuth Drive + Telegram + Footer + Album + Face Vectors lên KV,
 *   và tự gắn Custom Domain (mặc định `album.tahymedia.com`) khi zone đã Active.
 */
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { ClientAlbumLink, ClientVideoNote, Cloud247DeployInput, Cloud247Status } from '../shared/types';
import { errorMessage } from '../lib/errors';
import { readSecretJsonSync, writeSecretJson } from '../lib/secretStorage';
import { buildCloudWorkerScript } from './cloudWorkerScript';
import { listClientLinks, mergeClientLinkPicksFromCloud, mergeClientVideoDataFromCloud } from './clientLinksStore';
import { loadFaceIndex } from './faceIndexStore';
import { getFooterProfiles } from './footerProfilesStore';
import { exportDriveOAuthForCloud } from './googleDriveService';
import { listDriveAlbumPhotos } from './remoteDriveAlbum';
import { getMobileCompressedPreview } from './remoteMediaService';
import { getTelegramConfig } from './telegramService';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const WORKER_SCRIPT_NAME = 'tahy-album-cloud';
const KV_NAMESPACE_TITLE = 'TAHY_ALBUMS_KV';
const DEFAULT_CUSTOM_DOMAIN = 'album.tahymedia.com';
const CONFIG_FILENAME = 'cloudflare-cloud.json';

interface StoredCloudConfig {
  enabled: boolean;
  apiToken: string;
  customDomain: string;
  accountId: string;
  subdomain: string;
  kvNamespaceId: string;
  workerUrl: string;
  customDomainActive: boolean;
  lastDeployAt: number | null;
  lastSyncAt: number | null;
  lastError: string | null;
}

let cachedConfig: StoredCloudConfig | null = null;

function configFilePath(): string {
  return path.join(app.getPath('userData'), CONFIG_FILENAME);
}

function defaultConfig(): StoredCloudConfig {
  return {
    enabled: false,
    apiToken: '',
    customDomain: DEFAULT_CUSTOM_DOMAIN,
    accountId: '',
    subdomain: '',
    kvNamespaceId: '',
    workerUrl: '',
    customDomainActive: false,
    lastDeployAt: null,
    lastSyncAt: null,
    lastError: null,
  };
}

function loadConfig(): StoredCloudConfig {
  if (cachedConfig) return cachedConfig;
  const parsed = readSecretJsonSync<Partial<StoredCloudConfig>>(configFilePath());
  cachedConfig = {
    ...defaultConfig(),
    ...(parsed || {}),
    customDomain: (parsed?.customDomain || DEFAULT_CUSTOM_DOMAIN).trim() || DEFAULT_CUSTOM_DOMAIN,
  };
  return cachedConfig;
}

async function persistConfig(cfg: StoredCloudConfig): Promise<void> {
  cachedConfig = cfg;
  await writeSecretJson(configFilePath(), cfg).catch(() => {});
}

function computeActiveOrigin(cfg: StoredCloudConfig): string | null {
  if (!cfg.enabled) return null;
  if (cfg.customDomainActive && cfg.customDomain) {
    return `https://${cfg.customDomain.replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`;
  }
  if (cfg.workerUrl) return cfg.workerUrl.replace(/\/+$/, '');
  return null;
}

export function getCloud247Origin(): string | null {
  return computeActiveOrigin(loadConfig());
}

export function isCloud247Enabled(): boolean {
  const cfg = loadConfig();
  return Boolean(cfg.enabled && cfg.apiToken && cfg.accountId && cfg.kvNamespaceId);
}

export function getCloud247Status(): Cloud247Status {
  const cfg = loadConfig();
  return {
    enabled: cfg.enabled,
    hasToken: Boolean(cfg.apiToken),
    maskedToken: cfg.apiToken ? `${cfg.apiToken.slice(0, 4)}••••••••${cfg.apiToken.slice(-4)}` : '',
    customDomain: cfg.customDomain || DEFAULT_CUSTOM_DOMAIN,
    accountId: cfg.accountId || undefined,
    subdomain: cfg.subdomain || undefined,
    kvNamespaceId: cfg.kvNamespaceId || undefined,
    workerUrl: cfg.workerUrl || null,
    customDomainActive: cfg.customDomainActive,
    activeOrigin: computeActiveOrigin(cfg),
    lastDeployAt: cfg.lastDeployAt,
    lastSyncAt: cfg.lastSyncAt,
    lastError: cfg.lastError,
  };
}

interface CfEnvelope<T> {
  success: boolean;
  result: T;
  errors?: Array<{ code?: number; message?: string }>;
}

async function cfJson<T>(
  apiToken: string,
  endpoint: string,
  init: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiToken}`,
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && typeof init.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${CF_API_BASE}${endpoint}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let parsed: CfEnvelope<T> | null = null;
  try {
    parsed = JSON.parse(text) as CfEnvelope<T>;
  } catch {
    throw new Error(`Cloudflare API (${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok || !parsed.success) {
    const errMsg =
      parsed.errors?.map((e) => e.message || String(e.code || '')).filter(Boolean).join('; ') ||
      `HTTP ${res.status}`;
    throw new Error(`Cloudflare API: ${errMsg}`);
  }
  return parsed.result;
}

async function kvPut(cfg: StoredCloudConfig, key: string, value: string): Promise<void> {
  if (!cfg.apiToken || !cfg.accountId || !cfg.kvNamespaceId) return;
  const res = await fetch(
    `${CF_API_BASE}/accounts/${cfg.accountId}/storage/kv/namespaces/${cfg.kvNamespaceId}/values/${encodeURIComponent(key)}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${cfg.apiToken}`,
        'Content-Type': 'text/plain; charset=utf-8',
      },
      body: value,
      signal: AbortSignal.timeout(30_000),
    }
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`KV put "${key}" lỗi (${res.status}): ${body.slice(0, 160)}`);
  }
}

async function kvGet(cfg: StoredCloudConfig, key: string): Promise<string | null> {
  if (!cfg.apiToken || !cfg.accountId || !cfg.kvNamespaceId) return null;
  const res = await fetch(
    `${CF_API_BASE}/accounts/${cfg.accountId}/storage/kv/namespaces/${cfg.kvNamespaceId}/values/${encodeURIComponent(key)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.apiToken}` },
      signal: AbortSignal.timeout(20_000),
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) return null;
  return res.text();
}

async function kvDelete(cfg: StoredCloudConfig, key: string): Promise<void> {
  if (!cfg.apiToken || !cfg.accountId || !cfg.kvNamespaceId) return;
  await fetch(
    `${CF_API_BASE}/accounts/${cfg.accountId}/storage/kv/namespaces/${cfg.kvNamespaceId}/values/${encodeURIComponent(key)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cfg.apiToken}` },
      signal: AbortSignal.timeout(15_000),
    }
  ).catch(() => {});
}

function resolveLogoBase64(): string {
  const candidates = [
    path.join(app.getAppPath(), 'src', 'assets', 'tahy-logo.png'),
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(process.resourcesPath || '', 'icon.png'),
    path.join(process.cwd(), 'src', 'assets', 'tahy-logo.png'),
    path.join(process.cwd(), 'build', 'icon.png'),
  ];
  for (const fp of candidates) {
    try {
      if (fp && fs.existsSync(fp)) {
        const buf = fs.readFileSync(fp);
        if (buf.length > 0 && buf.length < 300_000) {
          return buf.toString('base64');
        }
      }
    } catch {
      // try next
    }
  }
  return '';
}

function extractRootDomain(hostname: string): string {
  const clean = hostname.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;
  return parts.slice(-2).join('.');
}

async function tryAttachCustomDomain(
  cfg: StoredCloudConfig,
  customDomain: string
): Promise<{ attached: boolean; message?: string }> {
  const cleanHost = customDomain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!cleanHost || !cleanHost.includes('.')) {
    return { attached: false, message: 'Tên miền không hợp lệ.' };
  }
  const rootDomain = extractRootDomain(cleanHost);
  try {
    const zones = await cfJson<Array<{ id: string; name: string; status: string }>>(
      cfg.apiToken,
      `/zones?name=${encodeURIComponent(rootDomain)}`
    );
    const zone = zones.find((z) => z.name.toLowerCase() === rootDomain);
    if (!zone) {
      return {
        attached: false,
        message: `Chưa thấy zone "${rootDomain}" trên tài khoản Cloudflare. Đang dùng link workers.dev.`,
      };
    }
    if (zone.status !== 'active') {
      return {
        attached: false,
        message: `Zone "${rootDomain}" đang ở trạng thái "${zone.status}" (chờ Active). Đang chạy tạm bằng link workers.dev.`,
      };
    }
    await cfJson(cfg.apiToken, `/accounts/${cfg.accountId}/workers/domains`, {
      method: 'PUT',
      body: JSON.stringify({
        environment: 'production',
        hostname: cleanHost,
        service: WORKER_SCRIPT_NAME,
        zone_id: zone.id,
      }),
    });
    return { attached: true };
  } catch (err) {
    return { attached: false, message: errorMessage(err) };
  }
}

async function uploadWorkerScript(
  apiToken: string,
  accountId: string,
  kvNamespaceId: string
): Promise<void> {
  const logoBase64 = resolveLogoBase64();
  const workerSource = buildCloudWorkerScript(logoBase64);
  const form = new FormData();
  form.append(
    'metadata',
    new Blob(
      [
        JSON.stringify({
          main_module: 'worker.mjs',
          compatibility_date: '2024-11-01',
          bindings: [
            {
              type: 'kv_namespace',
              name: 'TAHY_ALBUMS_KV',
              namespace_id: kvNamespaceId,
            },
          ],
        }),
      ],
      { type: 'application/json' }
    ),
    'metadata.json'
  );
  form.append(
    'worker.mjs',
    new Blob([workerSource], { type: 'application/javascript+module' }),
    'worker.mjs'
  );

  const uploadRes = await fetch(
    `${CF_API_BASE}/accounts/${accountId}/workers/scripts/${WORKER_SCRIPT_NAME}`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${apiToken}` },
      body: form,
      signal: AbortSignal.timeout(45_000),
    }
  );
  const uploadText = await uploadRes.text();
  let uploadJson: CfEnvelope<unknown> | null = null;
  try {
    uploadJson = JSON.parse(uploadText) as CfEnvelope<unknown>;
  } catch {
    throw new Error(`Upload Worker lỗi (${uploadRes.status}): ${uploadText.slice(0, 200)}`);
  }
  if (!uploadRes.ok || !uploadJson.success) {
    const msg = uploadJson.errors?.map((e) => e.message).filter(Boolean).join('; ') || `HTTP ${uploadRes.status}`;
    throw new Error(`Upload Worker thất bại: ${msg}`);
  }
}

/** Khởi tạo (hoặc cập nhật) Worker + KV + Secrets + Custom Domain qua Cloudflare REST API. */
export async function deployAndEnableCloud247(
  input: Cloud247DeployInput
): Promise<{ ok: boolean; status: Cloud247Status; note?: string; error?: string }> {
  const existing = loadConfig();
  const apiToken = (input.apiToken || '').trim() || existing.apiToken;
  const customDomain = (input.customDomain || existing.customDomain || DEFAULT_CUSTOM_DOMAIN)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');

  if (!apiToken) {
    return { ok: false, status: getCloud247Status(), error: 'Vui lòng nhập Cloudflare API Token.' };
  }

  try {
    // 1. Lấy accountId
    const accounts = await cfJson<Array<{ id: string; name: string }>>(apiToken, '/accounts?per_page=10');
    const account = accounts[0];
    if (!account?.id) {
      throw new Error('Token không có quyền truy cập Cloudflare Account nào (cần quyền Workers Scripts, Workers KV, Account Settings).');
    }
    const accountId = account.id;

    // 2. Lấy subdomain workers.dev
    let subdomain = existing.subdomain || '';
    try {
      const subRes = await cfJson<{ subdomain: string }>(apiToken, `/accounts/${accountId}/workers/subdomain`);
      if (subRes?.subdomain) subdomain = subRes.subdomain;
    } catch {
      // Nếu chưa tạo workers.dev subdomain, thử đăng ký tự động
      try {
        const autoSub = `tahy-${accountId.slice(0, 6)}`;
        const createdSub = await cfJson<{ subdomain: string }>(apiToken, `/accounts/${accountId}/workers/subdomain`, {
          method: 'PUT',
          body: JSON.stringify({ subdomain: autoSub }),
        });
        if (createdSub?.subdomain) subdomain = createdSub.subdomain;
      } catch {
        // ignore
      }
    }

    // 3. Tìm hoặc tạo KV Namespace TAHY_ALBUMS_KV
    const namespaces = await cfJson<Array<{ id: string; title: string }>>(
      apiToken,
      `/accounts/${accountId}/storage/kv/namespaces?per_page=100`
    );
    let kvNamespaceId = namespaces.find((n) => n.title === KV_NAMESPACE_TITLE)?.id || '';
    if (!kvNamespaceId) {
      const created = await cfJson<{ id: string; title: string }>(
        apiToken,
        `/accounts/${accountId}/storage/kv/namespaces`,
        {
          method: 'POST',
          body: JSON.stringify({ title: KV_NAMESPACE_TITLE }),
        }
      );
      kvNamespaceId = created.id;
    }

    // 4. Upload ES Module Worker script với binding TAHY_ALBUMS_KV
    await uploadWorkerScript(apiToken, accountId, kvNamespaceId);

    // 5. Bật route workers.dev cho Worker
    await cfJson(apiToken, `/accounts/${accountId}/workers/scripts/${WORKER_SCRIPT_NAME}/subdomain`, {
      method: 'POST',
      body: JSON.stringify({ enabled: true }),
    }).catch(() => {});

    const workerUrl = subdomain ? `https://${WORKER_SCRIPT_NAME}.${subdomain}.workers.dev` : '';

    const nextCfg: StoredCloudConfig = {
      enabled: true,
      apiToken,
      customDomain,
      accountId,
      subdomain,
      kvNamespaceId,
      workerUrl,
      customDomainActive: false,
      lastDeployAt: Date.now(),
      lastSyncAt: null,
      lastError: null,
    };

    // 6. Gắn Custom Domain nếu zone đã Active
    let note: string | undefined;
    if (customDomain) {
      const domRes = await tryAttachCustomDomain(nextCfg, customDomain);
      nextCfg.customDomainActive = domRes.attached;
      if (!domRes.attached && domRes.message) {
        note = domRes.message;
      }
    }

    await persistConfig(nextCfg);

    // 7. Đồng bộ secrets + footer + toàn bộ album Drive hiện có lên KV
    await syncSecretsAndFooterToCloudKv(nextCfg);
    await syncAllDriveAlbumsToCloud();

    return { ok: true, status: getCloud247Status(), note };
  } catch (err) {
    const msg = errorMessage(err);
    const failedCfg = { ...loadConfig(), lastError: msg };
    await persistConfig(failedCfg);
    return { ok: false, status: getCloud247Status(), error: msg };
  }
}

export async function attachCloud247Domain(
  customDomainOverride?: string
): Promise<{ ok: boolean; status: Cloud247Status; error?: string }> {
  const cfg = loadConfig();
  if (!cfg.enabled || !cfg.apiToken || !cfg.accountId) {
    return { ok: false, status: getCloud247Status(), error: 'Cloud 24/7 chưa được bật.' };
  }
  const target = (customDomainOverride || cfg.customDomain || DEFAULT_CUSTOM_DOMAIN)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  const res = await tryAttachCustomDomain(cfg, target);
  const next: StoredCloudConfig = {
    ...cfg,
    customDomain: target,
    customDomainActive: res.attached,
    lastError: res.attached ? null : res.message || null,
  };
  await persistConfig(next);
  return { ok: res.attached, status: getCloud247Status(), error: res.attached ? undefined : res.message };
}

export async function disableCloud247(): Promise<Cloud247Status> {
  const cfg = loadConfig();
  await persistConfig({ ...cfg, enabled: false });
  return getCloud247Status();
}

async function syncSecretsAndFooterToCloudKv(cfgOverride?: StoredCloudConfig): Promise<void> {
  const cfg = cfgOverride || loadConfig();
  if (!cfg.enabled || !cfg.apiToken || !cfg.accountId || !cfg.kvNamespaceId) return;

  const tg = getTelegramConfig();
  await kvPut(
    cfg,
    '_secrets:telegram',
    JSON.stringify({
      enabled: tg.enabled,
      botToken: tg.botToken,
      chatId: tg.chatId,
    })
  ).catch(() => {});

  const oauth = await exportDriveOAuthForCloud().catch(() => null);
  if (oauth && oauth.clientId && oauth.clientSecret) {
    await kvPut(cfg, '_secrets:oauth', JSON.stringify(oauth)).catch(() => {});
  }

  const profiles = getFooterProfiles();
  await kvPut(cfg, 'footer_profiles', JSON.stringify(profiles)).catch(() => {});
}

export async function syncFooterProfilesToCloudKv(): Promise<void> {
  if (!isCloud247Enabled()) return;
  const cfg = loadConfig();
  await kvPut(cfg, 'footer_profiles', JSON.stringify(getFooterProfiles())).catch(() => {});
}

export async function syncTelegramSecretToCloudKv(): Promise<void> {
  if (!isCloud247Enabled()) return;
  const cfg = loadConfig();
  const tg = getTelegramConfig();
  await kvPut(
    cfg,
    '_secrets:telegram',
    JSON.stringify({ enabled: tg.enabled, botToken: tg.botToken, chatId: tg.chatId })
  ).catch(() => {});
}

export async function syncAlbumToCloudKv(
  link: ClientAlbumLink,
  previousSlug?: string
): Promise<boolean> {
  if (!isCloud247Enabled()) return false;
  const hasVideo = Boolean(
    link.videoDelivery &&
      ((link.videoDelivery.deliverables?.length || 0) > 0 || (link.videoDelivery.sourceClips?.length || 0) > 0)
  );
  if (link.sourceType !== 'drive' || (!link.driveFolderId && !hasVideo)) return false;
  const cfg = loadConfig();
  try {
    const accountId = link.driveAccountId || 'primary';
    // v2.5.12: Luôn forceRefresh = true để quét đủ 100% ảnh mới nhất trên Google Drive (không dính cache cũ ~450 ảnh)
    const rawPhotos = link.driveFolderId ? await listDriveAlbumPhotos(accountId, link.driveFolderId, true) : [];
    const sorted = [...rawPhotos].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    );
    const photos = sorted.map((p) => ({
      id: p.id,
      name: p.name,
      sizeBytes: p.sizeBytes || 0,
      thumbnailLink: p.thumbnailLink || '',
      width: p.width || 0,
      height: p.height || 0,
      rotation: p.rotation || 0,
    }));

    // Nếu chủ máy chọn ảnh bìa tùy chỉnh từ file trên máy Mac, nén ~1280px và đẩy lên KV `cover:<token>`
    let customCoverInKv = false;
    const rawCover = (link.coverPhoto || '').trim();
    if (rawCover && (rawCover.includes('/') || rawCover.includes('\\')) && fs.existsSync(rawCover)) {
      try {
        const buf = await getMobileCompressedPreview(rawCover, 'loupe');
        if (buf && buf.length > 0 && buf.length < 4_500_000) {
          await kvPut(cfg, `cover:${link.token}`, buf.toString('base64'));
          customCoverInKv = true;
        }
      } catch {
        // fallback to Drive cover
      }
    } else {
      await kvDelete(cfg, `cover:${link.token}`);
    }

    const payload = {
      token: link.token,
      slug: link.slug || '',
      title: link.title,
      category: link.category,
      sourceType: 'drive',
      driveAccountId: accountId,
      driveFolderId: link.driveFolderId,
      coverPhoto: customCoverInKv ? '__custom_cover__' : rawCover,
      customCoverInKv,
      coverPosition:
        link.coverPosition && typeof link.coverPosition === 'object'
          ? {
              x: Math.round(Math.max(0, Math.min(100, Number(link.coverPosition.x) || 50))),
              y: Math.round(Math.max(0, Math.min(100, Number(link.coverPosition.y) || 50))),
            }
          : link.coverPosition === 'top'
            ? { x: 50, y: 0 }
            : link.coverPosition === 'bottom'
              ? { x: 50, y: 100 }
              : { x: 50, y: 50 },
      customLogo: link.customLogo || '',
      customLogoTopbar: Boolean(link.customLogoTopbar),
      watermarkEnabled: Boolean(link.watermarkEnabled),
      allowDownload: link.allowDownload !== false,
      allowSelection: Boolean(link.allowSelection),
      notesEnabled: Boolean(link.notesEnabled),
      faceSearchEnabled: link.faceSearchEnabled !== false,
      pin: link.pin || '',
      pickLimit: link.pickLimit || 0,
      expiresAt: null,
      isActive: link.isActive !== false,
      settingsVersion: link.settingsVersion || 1,
      faceScannedCount: link.faceScannedCount || 0,
      videoDelivery: link.videoDelivery || null,
      photos,
      syncedAt: Date.now(),
    };

    await kvPut(cfg, `album:${link.token}`, JSON.stringify(payload));
    if (link.slug) {
      await kvPut(cfg, `slug:${link.slug}`, link.token);
    }
    if (previousSlug && previousSlug !== link.slug) {
      await kvDelete(cfg, `slug:${previousSlug}`);
    }
    await persistConfig({ ...cfg, lastSyncAt: Date.now(), lastError: null });
    return true;
  } catch (err) {
    await persistConfig({ ...cfg, lastError: errorMessage(err) });
    return false;
  }
}

export async function syncFacesToCloudKv(token: string): Promise<boolean> {
  if (!isCloud247Enabled()) return false;
  const cfg = loadConfig();
  try {
    const records = loadFaceIndex(token);
    if (!records.length) return false;
    await kvPut(
      cfg,
      `faces:${token}`,
      JSON.stringify({ token, updatedAt: Date.now(), photos: records })
    );
    return true;
  } catch {
    return false;
  }
}

export async function deleteAlbumFromCloudKv(token: string, slug?: string): Promise<void> {
  if (!isCloud247Enabled()) return;
  const cfg = loadConfig();
  const tasks = [
    kvDelete(cfg, `album:${token}`),
    kvDelete(cfg, `picks:${token}`),
    kvDelete(cfg, `faces:${token}`),
    kvDelete(cfg, `cover:${token}`),
    kvDelete(cfg, `video_notes:${token}`),
    kvDelete(cfg, `source_picks:${token}`),
  ];
  if (slug) tasks.push(kvDelete(cfg, `slug:${slug}`));
  await Promise.all(tasks);
}

/** v2.5.0: Đồng bộ danh sách videoNotes (khi studio tick ✓ Đã sửa) lên KV `video_notes:<token>`. */
export async function syncVideoNotesToCloudKv(token: string, notes: ClientVideoNote[]): Promise<boolean> {
  if (!isCloud247Enabled()) return false;
  const cfg = loadConfig();
  try {
    await kvPut(cfg, `video_notes:${token}`, JSON.stringify(notes));
    return true;
  } catch {
    return false;
  }
}

export async function syncAllDriveAlbumsToCloud(): Promise<{ synced: number; total: number }> {
  if (!isCloud247Enabled()) return { synced: 0, total: 0 };
  const cfg = loadConfig();
  // Tự re-deploy Worker bản mới nhất mỗi khi đồng bộ toàn bộ
  try {
    await uploadWorkerScript(cfg.apiToken, cfg.accountId, cfg.kvNamespaceId);
  } catch (err) {
    await persistConfig({ ...cfg, lastError: errorMessage(err) });
    throw err;
  }
  await syncSecretsAndFooterToCloudKv(cfg);
  const driveLinks = listClientLinks().filter((l) => {
    const hasVideo = Boolean(
      l.videoDelivery &&
        ((l.videoDelivery.deliverables?.length || 0) > 0 || (l.videoDelivery.sourceClips?.length || 0) > 0)
    );
    return l.sourceType === 'drive' && (Boolean(l.driveFolderId) || hasVideo);
  });
  let synced = 0;
  for (const link of driveLinks) {
    const ok = await syncAlbumToCloudKv(link);
    if (ok) {
      synced++;
      await syncFacesToCloudKv(link.token).catch(() => {});
    }
  }
  await persistConfig({ ...cfg, lastDeployAt: Date.now(), lastSyncAt: Date.now() });
  return { synced, total: driveLinks.length };
}

/** Kéo danh sách ảnh khách đã chọn / ghi chú / trạng thái gửi từ Cloudflare KV về client-links.json trên Mac. */
export async function pullClientPicksFromCloudKv(): Promise<{ updated: number }> {
  if (!isCloud247Enabled()) return { updated: 0 };
  const cfg = loadConfig();
  const driveLinks = listClientLinks().filter((l) => l.sourceType === 'drive');
  let updated = 0;
  await Promise.all(
    driveLinks.map(async (link) => {
      try {
        const raw = await kvGet(cfg, `picks:${link.token}`);
        if (!raw) return;
        const parsed = JSON.parse(raw) as {
          pickedFiles?: Array<{ id: string; name: string }>;
          notes?: Record<string, string>;
          submittedAt?: number | null;
          clientName?: string;
          updatedAt?: number;
        };
        if (mergeClientLinkPicksFromCloud(link.token, parsed)) {
          updated++;
        }
      } catch {
        // ignore single album pull errors
      }
      // v2.5.0: Kéo thêm video_notes & source_picks nếu album có phần Video/Source
      try {
        const hasVideo = Boolean(
          link.videoDelivery &&
            ((link.videoDelivery.deliverables?.length || 0) > 0 || (link.videoDelivery.sourceClips?.length || 0) > 0)
        );
        if (hasVideo) {
          const [rawNotes, rawSourcePicks] = await Promise.all([
            kvGet(cfg, `video_notes:${link.token}`),
            kvGet(cfg, `source_picks:${link.token}`),
          ]);
          const parsedNotes = rawNotes ? (JSON.parse(rawNotes) as ClientVideoNote[]) : null;
          const parsedSourcePicks = rawSourcePicks
            ? (JSON.parse(rawSourcePicks) as { clips?: Array<{ id: string; name: string }> })?.clips ?? null
            : null;
          if (mergeClientVideoDataFromCloud(link.token, parsedNotes, parsedSourcePicks)) {
            updated++;
          }
        }
      } catch {
        // ignore video sync errors
      }
    })
  );
  return { updated };
}
