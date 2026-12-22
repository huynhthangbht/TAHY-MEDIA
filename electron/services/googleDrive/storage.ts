import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ActionResult, DriveAccountId, DriveAccountProfile, DriveAuthScope } from '../../shared/types';

/** Lưu credentials.json & token OAuth (không giới hạn số tài khoản) trong thư mục userData của app. */
export interface StoredOAuthClient {
  client_id: string;
  client_secret: string;
  redirect_uris?: string[];
  /** v1.4: Google Picker (chọn thư mục) — API key + Project number của cùng project Google Cloud. */
  picker_api_key?: string;
  project_number?: string;
}

type StoredAccountMeta = Record<string, { scope?: DriveAuthScope }>;

interface StoredAccountsFile {
  accounts: DriveAccountProfile[];
}

let userDataDir = '';
let bundledClientDirs: string[] = [];

export const BUNDLED_CLIENT_FILE = 'google-oauth-client.json';

export function initGoogleDriveStorage(appUserDataPath: string, bundledDirs: string[] = []) {
  userDataDir = appUserDataPath;
  bundledClientDirs = bundledDirs;
}

export function getUserDataDir(): string {
  return userDataDir;
}

export function getCredsPath(): string {
  return path.join(userDataDir, 'google-oauth-credentials.json');
}

function safeAccountId(accountId: string): string {
  return accountId.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/** Giữ nguyên tên file cũ cho primary & secondary để không mất phiên đăng nhập cũ. */
export function getTokenPath(accountId: DriveAccountId = 'primary'): string {
  if (!accountId || accountId === 'primary') return path.join(userDataDir, 'google-oauth-token.json');
  if (accountId === 'secondary') return path.join(userDataDir, 'google-oauth-token-secondary.json');
  return path.join(userDataDir, `google-oauth-token-${safeAccountId(accountId)}.json`);
}

function getAccountMetaPath(): string {
  return path.join(userDataDir, 'google-oauth-meta.json');
}

function getAccountsFilePath(): string {
  return path.join(userDataDir, 'google-oauth-accounts.json');
}

function defaultAccounts(): DriveAccountProfile[] {
  const now = Date.now();
  return [
    { id: 'primary', label: 'Drive 1 (Chính)', createdAt: now },
    { id: 'secondary', label: 'Drive 2 (Phụ)', createdAt: now + 1 },
  ];
}

export async function listDriveAccountProfiles(): Promise<DriveAccountProfile[]> {
  try {
    const parsed = JSON.parse(await fsp.readFile(getAccountsFilePath(), 'utf8')) as StoredAccountsFile;
    if (Array.isArray(parsed.accounts) && parsed.accounts.length > 0) {
      return parsed.accounts;
    }
  } catch {
    // Chưa có file => seed mặc định 2 tài khoản
  }
  const seeded = defaultAccounts();
  await saveDriveAccountProfiles(seeded).catch(() => {});
  return seeded;
}

async function saveDriveAccountProfiles(accounts: DriveAccountProfile[]): Promise<void> {
  await fsp.mkdir(userDataDir, { recursive: true });
  await fsp.writeFile(getAccountsFilePath(), JSON.stringify({ accounts }, null, 2), 'utf8');
}

export async function getAccountLabel(accountId: DriveAccountId = 'primary'): Promise<string> {
  const list = await listDriveAccountProfiles();
  return list.find((a) => a.id === accountId)?.label || accountId;
}

export async function addDriveAccountProfile(label: string): Promise<DriveAccountProfile> {
  const list = await listDriveAccountProfiles();
  const id = `acct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const profile: DriveAccountProfile = {
    id,
    label: label.trim() || `Drive ${list.length + 1}`,
    createdAt: Date.now(),
  };
  list.push(profile);
  await saveDriveAccountProfiles(list);
  return profile;
}

export async function renameDriveAccountProfile(accountId: DriveAccountId, label: string): Promise<boolean> {
  const trimmed = label.trim();
  if (!trimmed) return false;
  const list = await listDriveAccountProfiles();
  const idx = list.findIndex((a) => a.id === accountId);
  if (idx < 0) return false;
  list[idx] = { ...list[idx], label: trimmed };
  await saveDriveAccountProfiles(list);
  return true;
}

export async function removeDriveAccountProfile(accountId: DriveAccountId): Promise<boolean> {
  if (accountId === 'primary') return false; // luôn giữ slot chính
  const list = await listDriveAccountProfiles();
  const next = list.filter((a) => a.id !== accountId);
  if (next.length === list.length) return false;
  await saveDriveAccountProfiles(next);
  await fsp.unlink(getTokenPath(accountId)).catch(() => {});
  await clearAccountScope(accountId);
  return true;
}

export async function readAccountScope(accountId: DriveAccountId = 'primary'): Promise<DriveAuthScope> {
  try {
    const meta = JSON.parse(await fsp.readFile(getAccountMetaPath(), 'utf8')) as StoredAccountMeta;
    return meta[accountId]?.scope === 'drive' ? 'drive' : 'drive.file';
  } catch {
    return 'drive.file';
  }
}

export async function writeAccountScope(accountId: DriveAccountId, scope: DriveAuthScope): Promise<void> {
  let meta: StoredAccountMeta = {};
  try {
    meta = JSON.parse(await fsp.readFile(getAccountMetaPath(), 'utf8')) as StoredAccountMeta;
  } catch {
    meta = {};
  }
  meta[accountId] = { scope };
  await fsp.mkdir(userDataDir, { recursive: true });
  await fsp.writeFile(getAccountMetaPath(), JSON.stringify(meta, null, 2), 'utf8');
}

export async function clearAccountScope(accountId: DriveAccountId): Promise<void> {
  try {
    const meta = JSON.parse(await fsp.readFile(getAccountMetaPath(), 'utf8')) as StoredAccountMeta;
    delete meta[accountId];
    await fsp.writeFile(getAccountMetaPath(), JSON.stringify(meta, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

function parseClientJson(raw: string): StoredOAuthClient | null {
  try {
    const json = JSON.parse(raw);
    const cfg = json.installed || json.web || json;
    if (cfg && typeof cfg.client_id === 'string' && typeof cfg.client_secret === 'string') {
      const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
      return {
        client_id: cfg.client_id,
        client_secret: cfg.client_secret,
        redirect_uris: cfg.redirect_uris,
        picker_api_key: str(json.picker_api_key) ?? str(cfg.picker_api_key),
        project_number: str(json.project_number) ?? str(cfg.project_number),
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export async function readStoredClient(): Promise<StoredOAuthClient | null> {
  try {
    return parseClientJson(await fsp.readFile(getCredsPath(), 'utf8'));
  } catch {
    return null;
  }
}

export async function readBundledClient(): Promise<StoredOAuthClient | null> {
  const envId = process.env.FB_GOOGLE_CLIENT_ID;
  const envSecret = process.env.FB_GOOGLE_CLIENT_SECRET;
  if (envId && envSecret) {
    return {
      client_id: envId,
      client_secret: envSecret,
      picker_api_key: process.env.FB_GOOGLE_PICKER_KEY || undefined,
      project_number: process.env.FB_GOOGLE_PROJECT_NUMBER || undefined,
    };
  }
  for (const dir of bundledClientDirs) {
    try {
      const cfg = parseClientJson(await fsp.readFile(path.join(dir, BUNDLED_CLIENT_FILE), 'utf8'));
      if (cfg) return cfg;
    } catch {
      // thử thư mục tiếp theo
    }
  }
  return null;
}

export type OAuthClientSource = 'built-in' | 'custom';

export async function readActiveClient(): Promise<{ client: StoredOAuthClient; source: OAuthClientSource } | null> {
  const custom = await readStoredClient();
  if (custom) return { client: custom, source: 'custom' };
  const bundled = await readBundledClient();
  if (bundled) return { client: bundled, source: 'built-in' };
  return null;
}

async function clearAllTokens(): Promise<void> {
  const accounts = await listDriveAccountProfiles();
  for (const acct of accounts) {
    await fsp.unlink(getTokenPath(acct.id)).catch(() => {});
  }
  await fsp.unlink(getAccountMetaPath()).catch(() => {});
}

export async function removeCustomClient(): Promise<void> {
  await fsp.unlink(getCredsPath()).catch(() => {});
  await clearAllTokens();
}

export async function importOAuthCredentials(sourceJsonPath: string): Promise<ActionResult> {
  try {
    const raw = await fsp.readFile(sourceJsonPath, 'utf8');
    const json = JSON.parse(raw);
    const cfg = json.installed || json.web || json;
    if (!cfg?.client_id || !cfg?.client_secret) {
      return {
        ok: false,
        message: 'File JSON không hợp lệ (thiếu client_id / client_secret của Google OAuth Desktop App).',
      };
    }
    const prevClient = (await readActiveClient())?.client ?? null;
    await fsp.mkdir(userDataDir, { recursive: true });
    await fsp.writeFile(getCredsPath(), raw, 'utf8');
    if (prevClient && prevClient.client_id !== cfg.client_id) {
      await clearAllTokens();
    }
    return { ok: true, message: 'Đã lưu file credentials.json thành công! Bấm "Đăng nhập Google" để kết nối.' };
  } catch (err) {
    return {
      ok: false,
      message: `Không đọc được file credentials.json: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
