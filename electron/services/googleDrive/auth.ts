import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { google, type Auth } from 'googleapis';

// v2.1.1: Bật HTTPS Keep-Alive Connection Pooling (maxSockets: 16) để tái sử dụng kết nối TLS với googleapis.com
Object.assign(https.globalAgent, { keepAlive: true, maxSockets: 16, maxFreeSockets: 16 });
import { readSecretJson, writeSecretJson } from '../../lib/secretStorage';
import type { DriveAccountId, DriveAuthScope, DriveAuthStatus } from '../../shared/types';
import {
  clearAccountScope,
  getAccountLabel,
  getTokenPath,
  listDriveAccountProfiles,
  getUserDataDir,
  readAccountScope,
  readActiveClient,
  writeAccountScope,
} from './storage';

/**
 * - drive.file (mặc định): chỉ xin quyền file do app tạo / thư mục người dùng chọn (không nhạy cảm).
 * - drive (tùy chọn v1.6): toàn quyền Google Drive để tải link chia sẻ bất kỳ & sao lưu trực tiếp giữa 2 Drive.
 */
function scopeUrls(scope: DriveAuthScope): string[] {
  return scope === 'drive'
    ? ['https://www.googleapis.com/auth/drive']
    : ['https://www.googleapis.com/auth/drive.file'];
}

/** OAuth2 client đã có token (tự lưu token mới khi refresh). null nếu tài khoản chưa đăng nhập. */
export async function getAuthorizedOAuthClient(accountId: DriveAccountId = 'primary'): Promise<Auth.OAuth2Client | null> {
  const clientCfg = (await readActiveClient())?.client;
  if (!clientCfg) return null;

  const tokenPath = getTokenPath(accountId);
  let tokenJson = await readSecretJson<Auth.Credentials>(tokenPath);
  if (!tokenJson) return null;

  const oauth2 = new google.auth.OAuth2(clientCfg.client_id, clientCfg.client_secret, 'http://127.0.0.1');
  oauth2.setCredentials(tokenJson);

  oauth2.on('tokens', (newTokens) => {
    const merged = { ...tokenJson, ...newTokens };
    tokenJson = merged;
    void writeSecretJson(tokenPath, merged).catch(() => {});
  });

  return oauth2;
}

export async function getDriveAuthStatus(accountId: DriveAccountId = 'primary'): Promise<DriveAuthStatus> {
  const active = await readActiveClient();
  const label = await getAccountLabel(accountId);
  if (!active) {
    return { hasCredentials: false, signedIn: false, accountId, label, clientSource: 'none' };
  }
  const clientSource = active.source;

  const auth = await getAuthorizedOAuthClient(accountId);
  if (!auth) {
    return { hasCredentials: true, signedIn: false, accountId, label, clientSource };
  }

  const scope = await readAccountScope(accountId);
  try {
    const drive = google.drive({ version: 'v3', auth });
    const about = await drive.about.get({
      fields: 'user(displayName,emailAddress),storageQuota(limit,usage)',
    });
    const user = about.data.user;
    const quota = about.data.storageQuota;
    return {
      hasCredentials: true,
      signedIn: true,
      accountId,
      label,
      scope,
      clientSource,
      email: user?.emailAddress || undefined,
      displayName: user?.displayName || undefined,
      quotaLimitBytes: quota?.limit ? Number(quota.limit) : undefined,
      quotaUsageBytes: quota?.usage ? Number(quota.usage) : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Token bị thu hồi / hết hạn => coi như chưa đăng nhập, xoá token cũ để nút Đăng nhập hiện lại
    if (/invalid_grant|unauthorized|401/i.test(msg)) {
      await fsp.unlink(getTokenPath(accountId)).catch(() => {});
      await clearAccountScope(accountId);
      return {
        hasCredentials: true,
        signedIn: false,
        accountId,
        clientSource,
        error: 'Phiên đăng nhập Google đã hết hạn — bấm Đăng nhập lại.',
      };
    }
    return { hasCredentials: true, signedIn: false, accountId, scope, clientSource, error: msg };
  }
}

/** Huỷ lượt đăng nhập đang chờ trình duyệt (người dùng đóng tab / đổi ý). */
let cancelPendingSignIn: (() => void) | null = null;
export function cancelGoogleSignIn(): boolean {
  if (!cancelPendingSignIn) return false;
  cancelPendingSignIn();
  return true;
}

export async function signInGoogleDrive(
  openExternalUrl: (url: string) => Promise<void>,
  accountId: DriveAccountId = 'primary',
  requestedScope: DriveAuthScope = 'drive.file'
): Promise<DriveAuthStatus> {
  const active = await readActiveClient();
  if (!active) {
    return {
      hasCredentials: false,
      signedIn: false,
      accountId,
      clientSource: 'none',
      error: 'Bản app này chưa được nhúng cấu hình Google (google-oauth-client.json). Liên hệ người build app.',
    };
  }
  const clientCfg = active.client;
  const clientSource = active.source;
  const scope: DriveAuthScope = requestedScope === 'drive' ? 'drive' : 'drive.file';
  cancelPendingSignIn?.();

  // PKCE + state chống CSRF cho OAuth loopback callback
  const pkce = await new google.auth.OAuth2(clientCfg.client_id).generateCodeVerifierAsync();
  const oauthState = crypto.randomBytes(16).toString('hex');

  return new Promise<DriveAuthStatus>((resolve) => {
    let finished = false;
    const done = (status: DriveAuthStatus) => {
      if (finished) return;
      finished = true;
      server.close();
      clearTimeout(timeout);
      cancelPendingSignIn = null;
      resolve({ clientSource, accountId, ...status });
    };
    cancelPendingSignIn = () => done({ hasCredentials: true, signedIn: false, error: 'Đã huỷ đăng nhập.' });

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/oauth2callback') {
          res.writeHead(404);
          res.end('Not Found');
          return;
        }
        const code = reqUrl.searchParams.get('code');
        const errParam = reqUrl.searchParams.get('error');
        const returnedState = reqUrl.searchParams.get('state');
        if (returnedState !== oauthState) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Invalid OAuth state');
          done({
            hasCredentials: true,
            signedIn: false,
            error: 'Mã xác thực OAuth (state) không hợp lệ — vui lòng thử đăng nhập lại.',
          });
          return;
        }
        if (errParam || !code) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h2>Đăng nhập bị hủy hoặc lỗi. Anh có thể đóng tab này.</h2>');
          done({
            hasCredentials: true,
            signedIn: false,
            error:
              errParam === 'access_denied'
                ? 'Đăng nhập đã bị huỷ trên trình duyệt (chưa cấp quyền Google Drive).'
                : errParam || 'Không nhận được mã xác thực.',
          });
          return;
        }

        const address = server.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
        const oauth2 = new google.auth.OAuth2(clientCfg.client_id, clientCfg.client_secret, redirectUri);
        const { tokens } = await oauth2.getToken({ code, codeVerifier: pkce.codeVerifier });

        // Xác định quyền thực tế người dùng đã cấp trên màn hình consent
        const grantedScopeStr = typeof tokens.scope === 'string' ? tokens.scope : '';
        const actualScope: DriveAuthScope =
          grantedScopeStr.includes('https://www.googleapis.com/auth/drive') &&
          !grantedScopeStr.split(/\s+/).every((s) => s.endsWith('drive.file'))
            ? 'drive'
            : scope;

        await fsp.mkdir(getUserDataDir(), { recursive: true });
        await writeSecretJson(getTokenPath(accountId), tokens);
        await writeAccountScope(accountId, actualScope);

        const label = await getAccountLabel(accountId);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<div style="font-family:sans-serif;text-align:center;padding:40px;background:#121215;color:#f4f4f5;height:100vh;">' +
            `<h2 style="color:#10b981;">✅ Kết nối Google Drive (${label.replace(/[<>&"]/g, '')}) thành công!</h2>` +
            '<p>Anh có thể đóng tab trình duyệt này và quay lại ứng dụng TAHY MEDIA.</p></div>'
        );

        const status = await getDriveAuthStatus(accountId);
        done(status);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('OAuth Error');
        done({
          hasCredentials: true,
          signedIn: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    const timeout = setTimeout(() => {
      done({
        hasCredentials: true,
        signedIn: false,
        error: 'Hết thời gian chờ đăng nhập Google (5 phút). Vui lòng thử lại.',
      });
    }, 300_000);

    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;
      const oauth2 = new google.auth.OAuth2(clientCfg.client_id, clientCfg.client_secret, redirectUri);

      const authUrl = oauth2.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent select_account',
        scope: scopeUrls(scope),
        state: oauthState,
        code_challenge_method: 'S256' as Auth.CodeChallengeMethod,
        code_challenge: pkce.codeChallenge,
      });

      void openExternalUrl(authUrl).catch((err) => {
        done({
          hasCredentials: true,
          signedIn: false,
          error: `Không mở được trình duyệt: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
    });
  });
}

export async function signOutGoogleDrive(accountId: DriveAccountId = 'primary'): Promise<DriveAuthStatus> {
  await fsp.unlink(getTokenPath(accountId)).catch(() => {});
  await clearAccountScope(accountId);
  return getDriveAuthStatus(accountId);
}

/** Lấy trạng thái đăng nhập của TẤT CẢ tài khoản Drive đang lưu. */
export async function listAllDriveAuthStatuses(): Promise<DriveAuthStatus[]> {
  const profiles = await listDriveAccountProfiles();
  return Promise.all(profiles.map((p) => getDriveAuthStatus(p.id)));
}

/** Xuất OAuth client_id, client_secret và refresh_token của các tài khoản Drive đã đăng nhập để đồng bộ lên Cloudflare KV (Cloud 24/7). */
export async function exportDriveOAuthForCloud(): Promise<{
  clientId: string;
  clientSecret: string;
  accounts: Record<string, string>;
} | null> {
  const active = await readActiveClient();
  if (!active?.client?.client_id || !active?.client?.client_secret) return null;
  const profiles = await listDriveAccountProfiles();
  const accounts: Record<string, string> = {};
  for (const p of profiles) {
    const tok = await readSecretJson<Auth.Credentials>(getTokenPath(p.id));
    if (tok?.refresh_token) {
      accounts[p.id] = tok.refresh_token;
    }
  }
  return {
    clientId: active.client.client_id,
    clientSecret: active.client.client_secret,
    accounts,
  };
}
