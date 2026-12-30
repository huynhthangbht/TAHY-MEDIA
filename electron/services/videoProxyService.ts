import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { app, dialog } from 'electron';
import { google } from 'googleapis';
import { resolveExecutableFfmpeg } from '../lib/binaries';
import { errorMessage } from '../lib/errors';
import { ffmpegPath } from '../lib/thumbnail';
import { VIDEO_EXT_SET } from '../shared/mediaExtensions';
import type { ClientSourceClip, DriveAccountId } from '../shared/types';
import { getAuthorizedOAuthClient } from './googleDrive/auth';
import { buildLutFilterArg } from './lutFilterHelper';

const execFileAsync = promisify(execFile);

async function getAuthorizedDriveClient(accountId: DriveAccountId = 'primary') {
  const auth = await getAuthorizedOAuthClient(accountId);
  if (!auth) throw new Error('Tài khoản Google Drive chưa đăng nhập.');
  return { drive: google.drive({ version: 'v3', auth }), auth };
}

async function getDriveAccessToken(accountId: DriveAccountId = 'primary'): Promise<string> {
  const auth = await getAuthorizedOAuthClient(accountId);
  if (!auth) throw new Error('Tài khoản Google Drive chưa đăng nhập.');
  const tok = await auth.getAccessToken();
  const token = typeof tok === 'string' ? tok : tok?.token || '';
  if (!token) throw new Error('Không lấy được access token Google Drive.');
  return token;
}

/**
 * TAHY MEDIA v2.5.0 — Dịch vụ Video Thành Phẩm & Proxy 720p cho Source Gốc (cách ly hoàn toàn).
 * - Tách YouTube ID chuẩn (watch?v=, youtu.be/, shorts/, embed/).
 * - Quét thư mục video trên Google Drive kèm dung lượng, thời lượng, thumbnailLink & tự ghép `_tahy_preview/` 720p.
 * - Tạo bản xem trước 720p mượt bằng phần cứng Apple Silicon (`h264_videotoolbox`, `-movflags +faststart`, tùy chọn áp LUT S-Log3)
 *   và upload vào `_tahy_preview/` trên Google Drive (TUYỆT ĐỐI không sửa file gốc 4K).
 */

export function parseYouTubeVideoId(rawUrl: string): string | null {
  const s = (rawUrl || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = u.pathname.replace(/^\/+/, '').split('/')[0];
      return /^[a-zA-Z0-9_-]{8,15}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{8,15}$/.test(v)) return v;
      const m = u.pathname.match(/^\/(shorts|embed|live)\/([a-zA-Z0-9_-]{8,15})/);
      if (m) return m[2];
    }
  } catch {
    // ignore
  }
  return null;
}

export function parseDriveFileIdFromUrl(rawUrl: string): string | null {
  const s = (rawUrl || '').trim();
  if (!s) return null;
  if (/^[a-zA-Z0-9_-]{18,64}$/.test(s)) return s;
  const m1 = s.match(/\/file\/d\/([a-zA-Z0-9_-]{15,})/);
  if (m1) return m1[1];
  const m2 = s.match(/[?&]id=([a-zA-Z0-9_-]{15,})/);
  if (m2) return m2[1];
  return null;
}

const stemLower = (name: string) => name.replace(/\.[^.]+$/, '').toLowerCase();
const baseStemFromProxyName = (name: string) =>
  stemLower(name).replace(/__(?:lut_[a-f0-9]+|nolut)$/i, '');

const PROXY_DELOG_FOLDER = '_TAHY_PROXY_DELOG';
let cancelProxyJobFlag = false;

export function cancel720pProxies(): void {
  cancelProxyJobFlag = true;
}

function computeLutCacheTag(applyLut: boolean, lutPath: string | null): string {
  if (!applyLut || !lutPath || !fs.existsSync(lutPath)) return 'nolut';
  try {
    const st = fs.statSync(lutPath);
    const sig = `${path.basename(lutPath)}|${st.size}|${Math.floor(st.mtimeMs)}`;
    return 'lut_' + createHash('sha1').update(sig).digest('hex').slice(0, 8);
  } catch {
    return 'lut_' + createHash('sha1').update(path.basename(lutPath)).digest('hex').slice(0, 8);
  }
}

/** Quét toàn bộ file video trong 1 thư mục Google Drive + tự map proxy 720p đã áp LUT trong `_TAHY_PROXY_DELOG/` (ưu tiên) hoặc `_tahy_preview/`. */
export async function listDriveVideoClips(
  accountId: DriveAccountId,
  folderId: string
): Promise<{ ok: boolean; clips: ClientSourceClip[]; previewCount: number; error?: string }> {
  try {
    if (!folderId) return { ok: false, clips: [], previewCount: 0, error: 'Thiếu ID thư mục Google Drive.' };
    const { drive } = await getAuthorizedDriveClient(accountId || 'primary');

    // 1) Tìm thư mục con `_TAHY_PROXY_DELOG` (ưu tiên cao nhất) & `_tahy_preview` (legacy)
    const previewMap = new Map<string, { id: string; thumb?: string; priority: number; modifiedMs: number }>();
    try {
      const subRes = await drive.files.list({
        q: `'${folderId}' in parents and (name = '${PROXY_DELOG_FOLDER}' or name = '_tahy_preview') and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
        fields: 'files(id,name)',
        pageSize: 5,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      for (const sub of subRes.data.files || []) {
        if (!sub.id || !sub.name) continue;
        const prio = sub.name === PROXY_DELOG_FOLDER ? 2 : 1;
        let pToken: string | undefined;
        do {
          const pr = await drive.files.list({
            q: `'${sub.id}' in parents and trashed = false`,
            fields: 'nextPageToken,files(id,name,thumbnailLink,modifiedTime)',
            pageSize: 1000,
            pageToken: pToken,
            supportsAllDrives: true,
            includeItemsFromAllDrives: true,
          });
          for (const pf of pr.data.files || []) {
            if (!pf.id || !pf.name) continue;
            const key = baseStemFromProxyName(pf.name);
            const modMs = pf.modifiedTime ? Date.parse(pf.modifiedTime) || 0 : 0;
            const prev = previewMap.get(key);
            if (!prev || prio > prev.priority || (prio === prev.priority && modMs >= prev.modifiedMs)) {
              previewMap.set(key, { id: pf.id, thumb: pf.thumbnailLink || undefined, priority: prio, modifiedMs: modMs });
            }
          }
          pToken = pr.data.nextPageToken || undefined;
        } while (pToken);
      }
    } catch {
      // ignore optional preview folder
    }

    // 2) Quét danh sách video gốc trong folderId
    const clips: ClientSourceClip[] = [];
    let pageToken: string | undefined;
    do {
      const res = await drive.files.list({
        q: `'${folderId}' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'`,
        fields: 'nextPageToken,files(id,name,mimeType,size,thumbnailLink,videoMediaMetadata)',
        pageSize: 1000,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      for (const f of res.data.files || []) {
        if (!f.id || !f.name) continue;
        const ext = path.extname(f.name).toLowerCase();
        const isVid = (f.mimeType || '').startsWith('video/') || VIDEO_EXT_SET.has(ext);
        if (!isVid) continue;
        const durMs = Number(f.videoMediaMetadata?.durationMillis || 0);
        const mapped = previewMap.get(stemLower(f.name));
        clips.push({
          fileId: f.id,
          name: f.name,
          sizeBytes: Number(f.size || 0),
          durationSec: durMs > 0 ? Math.round(durMs / 1000) : undefined,
          thumbnailLink: f.thumbnailLink || undefined,
          previewFileId: mapped?.id,
          previewThumbUrl: mapped?.thumb,
        });
      }
      pageToken = res.data.nextPageToken || undefined;
    } while (pageToken);

    clips.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    const previewCount = clips.filter((c) => Boolean(c.previewFileId)).length;
    return { ok: true, clips, previewCount };
  } catch (err) {
    return { ok: false, clips: [], previewCount: 0, error: errorMessage(err) };
  }
}

/**
 * v2.5.5: Tạo Proxy xem trước 720p H.264 đã bake LUT `.cube` (hỗ trợ CẢ nguồn Local SSD lẫn tải trực tiếp từ Google Drive),
 * upload vào thư mục phụ `_TAHY_PROXY_DELOG` trên Google Drive kèm quyền xem công khai (`anyone with link`),
 * cache thông minh theo hash `(tên file + LUT mtime/size)` và hỗ trợ nút Hủy.
 * Tuyệt đối KHÔNG ghi đè hay chỉnh sửa file Source Gốc S-Log3!
 */
export async function generateAndUpload720pProxies(req: {
  localSourceDir?: string;
  driveAccountId: DriveAccountId;
  driveFolderId: string;
  applyLut?: boolean;
  lutId?: string;
  lutPath?: string;
  onProgress?: (p: { done: number; total: number; currentName: string; phase: string }) => void;
}): Promise<{ ok: boolean; created: number; skipped: number; failed: number; cancelled?: boolean; error?: string }> {
  cancelProxyJobFlag = false;
  try {
    if (!req.driveFolderId) {
      return { ok: false, created: 0, skipped: 0, failed: 0, error: 'Chưa chọn thư mục Source trên Google Drive.' };
    }
    const ffmpegBin = resolveExecutableFfmpeg(ffmpegPath);
    if (!ffmpegBin) {
      return {
        ok: false,
        created: 0,
        skipped: 0,
        failed: 0,
        error: 'Không tìm thấy ffmpeg trên máy (đã dò bản tích hợp, /opt/homebrew/bin/ffmpeg và /usr/local/bin/ffmpeg).',
      };
    }

    const useLocal = Boolean(req.localSourceDir && fs.existsSync(req.localSourceDir));
    const { drive } = await getAuthorizedDriveClient(req.driveAccountId || 'primary');
    const accessToken = await getDriveAccessToken(req.driveAccountId || 'primary');

    // Xây danh sách job cần xử lý (từ thư mục Local hoặc trực tiếp từ Google Drive)
    const jobs: Array<{ name: string; localPath?: string; driveFileId?: string }> = [];
    if (useLocal && req.localSourceDir) {
      const dirents = await fsp.readdir(req.localSourceDir, { withFileTypes: true });
      const videos = dirents
        .filter((d) => d.isFile() && !d.name.startsWith('.') && VIDEO_EXT_SET.has(path.extname(d.name).toLowerCase()))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      for (const d of videos) {
        jobs.push({ name: d.name, localPath: path.join(req.localSourceDir, d.name) });
      }
    } else {
      const listed = await listDriveVideoClips(req.driveAccountId || 'primary', req.driveFolderId);
      if (!listed.ok) {
        return { ok: false, created: 0, skipped: 0, failed: 0, error: listed.error || 'Không đọc được danh sách clip Drive.' };
      }
      for (const c of listed.clips) {
        jobs.push({ name: c.name, driveFileId: c.fileId });
      }
    }

    if (jobs.length === 0) {
      return { ok: false, created: 0, skipped: 0, failed: 0, error: 'Không tìm thấy file video nào để tạo bản xem trước.' };
    }

    // Tạo hoặc lấy thư mục `_TAHY_PROXY_DELOG` trên Drive
    const existingSub = await drive.files.list({
      q: `'${req.driveFolderId}' in parents and name = '${PROXY_DELOG_FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'files(id)',
      pageSize: 1,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    let previewFolderId = existingSub.data.files?.[0]?.id || '';
    if (!previewFolderId) {
      const createdDir = await drive.files.create({
        requestBody: {
          name: PROXY_DELOG_FOLDER,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [req.driveFolderId],
        },
        fields: 'id',
        supportsAllDrives: true,
      });
      previewFolderId = createdDir.data.id || '';
    }
    if (!previewFolderId) {
      return { ok: false, created: 0, skipped: 0, failed: 0, error: `Không tạo được thư mục ${PROXY_DELOG_FOLDER} trên Drive.` };
    }

    // Tính hash LUT hiện tại để cache thông minh: đổi LUT khác sẽ tự render lại!
    const resolvedLut = req.applyLut ? (req.lutPath || resolveLutPathById(req.lutId)) : null;
    const lutTag = computeLutCacheTag(Boolean(req.applyLut), resolvedLut);

    // Kiểm tra các proxy đã khớp đúng `(stem + lutTag)` để bỏ qua
    const existingExactNames = new Set<string>();
    let pTok: string | undefined;
    do {
      const pList = await drive.files.list({
        q: `'${previewFolderId}' in parents and trashed = false`,
        fields: 'nextPageToken,files(name)',
        pageSize: 1000,
        pageToken: pTok,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      for (const f of pList.data.files || []) {
        if (f.name) existingExactNames.add(f.name.toLowerCase());
      }
      pTok = pList.data.nextPageToken || undefined;
    } while (pTok);

    const tmpDir = path.join(os.tmpdir(), `tahy-proxy720-${Date.now()}`);
    await fsp.mkdir(tmpDir, { recursive: true });

    // v2.5.6: Copy file .cube sang đường dẫn tạm KHÔNG dấu cách / ký tự đặc biệt để ffmpeg lut3d không bao giờ lỗi path
    let safeTempLutPath: string | null = null;
    if (req.applyLut) {
      if (!resolvedLut || !fs.existsSync(resolvedLut)) {
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
        return {
          ok: false,
          created: 0,
          skipped: 0,
          failed: 0,
          error: `Không tìm thấy file LUT (.cube) đã chọn: ${resolvedLut || req.lutId || 'builtin-sony-slog3'}`,
        };
      }
      safeTempLutPath = path.join(tmpDir, 'active.cube');
      await fsp.copyFile(resolvedLut, safeTempLutPath);
    }

    let created = 0;
    let skipped = 0;
    let failed = 0;
    let cancelled = false;
    let lastError = '';

    try {
      for (let idx = 0; idx < jobs.length; idx++) {
        if (cancelProxyJobFlag) {
          cancelled = true;
          break;
        }
        const job = jobs[idx];
        const baseStem = path.basename(job.name, path.extname(job.name));
        const outName = `${baseStem}__${lutTag}.mp4`;

        if (existingExactNames.has(outName.toLowerCase())) {
          skipped++;
          req.onProgress?.({ done: idx + 1, total: jobs.length, currentName: job.name, phase: 'Đã có bản xem trước khớp LUT (bỏ qua)' });
          continue;
        }

        let inputPath = job.localPath || '';
        let downloadedTemp = '';
        if (!inputPath && job.driveFileId) {
          req.onProgress?.({ done: idx, total: jobs.length, currentName: job.name, phase: 'Đang tải tạm từ Drive' });
          downloadedTemp = path.join(tmpDir, `in_${idx}_${job.name.replace(/[^\w.-]/g, '_')}`);
          try {
            const dlRes = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(job.driveFileId)}?alt=media&supportsAllDrives=true`,
              { headers: { Authorization: `Bearer ${accessToken}` } }
            );
            if (!dlRes.ok || !dlRes.body) throw new Error(`HTTP ${dlRes.status}`);
            const ws = fs.createWriteStream(downloadedTemp);
            await new Promise<void>((resolve, reject) => {
              const rs = Readable.fromWeb(dlRes.body as unknown as import('node:stream/web').ReadableStream);
              rs.on('error', reject);
              ws.on('error', reject);
              ws.on('finish', () => resolve());
              rs.pipe(ws);
            });
            inputPath = downloadedTemp;
          } catch {
            failed++;
            await fsp.unlink(downloadedTemp).catch(() => {});
            continue;
          }
        }

        if (cancelProxyJobFlag) {
          cancelled = true;
          if (downloadedTemp) await fsp.unlink(downloadedTemp).catch(() => {});
          break;
        }

        req.onProgress?.({
          done: idx,
          total: jobs.length,
          currentName: job.name,
          phase: resolvedLut ? 'Đang tạo bản xem trước áp LUT' : 'Đang nén 720p',
        });

        const outPath = path.join(tmpDir, outName);
        const vfParts = ['scale=-2:720'];
        if (safeTempLutPath && fs.existsSync(safeTempLutPath)) {
          vfParts.push(buildLutFilterArg(safeTempLutPath));
        }

        const args = [
          '-y',
          '-i',
          inputPath,
          '-vf',
          vfParts.join(','),
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '23',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          outPath,
        ];

        try {
          await execFileAsync(ffmpegBin, args, { timeout: 300_000, maxBuffer: 16 * 1024 * 1024 });
          if (!fs.existsSync(outPath)) {
            failed++;
            lastError = `FFmpeg không xuất được file cho ${job.name}`;
            continue;
          }
          req.onProgress?.({ done: idx, total: jobs.length, currentName: job.name, phase: 'Đang tải bản xem trước lên Drive' });
          const bin = await fsp.readFile(outPath);
          const meta = JSON.stringify({ name: outName, parents: [previewFolderId] });
          const boundary = `tahy720_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const head = Buffer.from(
            `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`,
            'utf8'
          );
          const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
          const body = Buffer.concat([head, bin, tail]);
          const upRes = await fetch(
            'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id',
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': `multipart/related; boundary=${boundary}`,
                'Content-Length': String(body.length),
              },
              body,
            }
          );
          if (upRes.ok) {
            const upData = (await upRes.json().catch(() => ({}))) as { id?: string };
            // Tự chia sẻ quyền xem anyone with link để khách phát mượt trên mọi trình duyệt
            if (upData.id) {
              await drive.permissions
                .create({
                  fileId: upData.id,
                  requestBody: { role: 'reader', type: 'anyone' },
                  supportsAllDrives: true,
                })
                .catch(() => {});
            }
            created++;
          } else {
            failed++;
            lastError = `Upload Drive lỗi HTTP ${upRes.status} (${job.name})`;
          }
        } catch (err) {
          failed++;
          const stderr = (err as { stderr?: string })?.stderr || '';
          const tailErr = stderr.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' | ');
          lastError = tailErr || errorMessage(err);
        } finally {
          await fsp.unlink(outPath).catch(() => {});
          if (downloadedTemp) await fsp.unlink(downloadedTemp).catch(() => {});
        }
      }
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }

    if (created === 0 && skipped === 0 && failed > 0) {
      return { ok: false, created, skipped, failed, cancelled, error: lastError || 'Lỗi tạo bản xem trước 720p.' };
    }
    return { ok: true, created, skipped, failed, cancelled, error: failed > 0 ? lastError : undefined };
  } catch (err) {
    return { ok: false, created: 0, skipped: 0, failed: 0, error: errorMessage(err) };
  }
}

/**
 * Stream file video gốc (hoặc proxy 720p) từ Google Drive đã được xác thực thuộc album.
 * Dùng cho route `/api/client/:token/drive-file/:fileId` trên Local Tunnel.
 */
export async function streamAuthorizedDriveVideoFile(
  accountId: DriveAccountId,
  fileId: string,
  fileName: string,
  res: http.ServerResponse,
  inline = false
): Promise<void> {
  try {
    const accessToken = await getDriveAccessToken(accountId || 'primary');
    const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
    const upstream = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!upstream.ok || !upstream.body) {
      res.writeHead(upstream.status || 502);
      res.end('Không tải được file từ Google Drive.');
      return;
    }
    const contentType = upstream.headers.get('content-type') || 'video/mp4';
    const contentLen = upstream.headers.get('content-length');
    const safeName = (fileName || 'video.mp4').replace(/[\r\n"]/g, '_');
    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Content-Disposition': inline
        ? `inline; filename*=UTF-8''${encodeURIComponent(safeName)}`
        : `attachment; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      'Cache-Control': 'private, max-age=3600',
    };
    if (contentLen) headers['Content-Length'] = contentLen;
    res.writeHead(200, headers);
    const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
    nodeStream.pipe(res);
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500);
      res.end(errorMessage(err));
    }
  }
}

/**
 * v2.5.1: Duyệt nhanh thư mục & file video trên Google Drive từ tài khoản đã đăng nhập trong app,
 * tự đọc `videoMediaMetadata.width/height` để nhận diện khung dọc (9:16) / ngang (16:9).
 */
export async function browseDriveForVideos(
  accountId: DriveAccountId = 'primary',
  parentFolderId = 'root'
): Promise<{
  ok: boolean;
  folders: Array<{ id: string; name: string }>;
  files: Array<{
    id: string;
    name: string;
    sizeBytes: number;
    mimeType: string;
    thumbnailLink?: string;
    width?: number;
    height?: number;
    aspect: '16:9' | '9:16';
  }>;
  error?: string;
}> {
  try {
    const { drive } = await getAuthorizedDriveClient(accountId || 'primary');
    const cleanParent = (parentFolderId || 'root').trim() || 'root';
    const isSharedRoot = cleanParent === 'sharedWithMe';
    const isStarredRoot = cleanParent === 'starred';
    const q = isSharedRoot
      ? `sharedWithMe = true and trashed = false`
      : isStarredRoot
      ? `starred = true and trashed = false`
      : `'${cleanParent.replace(/'/g, "\\'")}' in parents and trashed = false`;
    const folders: Array<{ id: string; name: string }> = [];
    const files: Array<{
      id: string;
      name: string;
      sizeBytes: number;
      mimeType: string;
      thumbnailLink?: string;
      width?: number;
      height?: number;
      aspect: '16:9' | '9:16';
    }> = [];
    const seenIds = new Set<string>();
    let pageToken: string | undefined;
    do {
      const listRes = await drive.files.list({
        q,
        fields: 'nextPageToken,files(id,name,mimeType,size,thumbnailLink,videoMediaMetadata(width,height))',
        orderBy: isSharedRoot ? 'sharedWithMeTime desc' : 'folder,name_natural',
        pageSize: 1000,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      for (const f of listRes.data.files || []) {
        if (!f.id || !f.name || seenIds.has(f.id)) continue;
        seenIds.add(f.id);
        if (f.mimeType === 'application/vnd.google-apps.folder') {
          if (f.name !== '_tahy_preview' && f.name !== PROXY_DELOG_FOLDER) {
            folders.push({ id: f.id, name: f.name });
          }
        } else {
          const ext = path.extname(f.name).toLowerCase();
          const isVideo = Boolean(f.mimeType?.startsWith('video/')) || VIDEO_EXT_SET.has(ext);
          if (!isVideo) continue;
          const w = Number(f.videoMediaMetadata?.width) || undefined;
          const h = Number(f.videoMediaMetadata?.height) || undefined;
          const aspect: '16:9' | '9:16' = w && h && h > w ? '9:16' : '16:9';
          files.push({
            id: f.id,
            name: f.name,
            sizeBytes: Number(f.size) || 0,
            mimeType: f.mimeType || 'video/mp4',
            thumbnailLink: f.thumbnailLink || undefined,
            width: w,
            height: h,
            aspect,
          });
        }
      }
      pageToken = listRes.data.nextPageToken || undefined;
    } while (pageToken);

    if (!isSharedRoot) {
      folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    }
    return { ok: true, folders, files };
  } catch (err) {
    return { ok: false, folders: [], files: [], error: errorMessage(err) };
  }
}

/** v2.5.1: Đọc metadata kích thước của 1 file video Drive (khi dán link thủ công) để tự nhận diện 16:9 / 9:16. */
export async function inspectDriveVideoMeta(
  accountId: DriveAccountId = 'primary',
  fileId: string
): Promise<{ ok: boolean; name?: string; width?: number; height?: number; aspect?: '16:9' | '9:16'; error?: string }> {
  try {
    const cleanId = (fileId || '').trim();
    if (!cleanId) return { ok: false, error: 'Thiếu ID file Google Drive.' };
    const { drive } = await getAuthorizedDriveClient(accountId || 'primary');
    const r = await drive.files.get({
      fileId: cleanId,
      fields: 'id,name,videoMediaMetadata(width,height)',
      supportsAllDrives: true,
    });
    const w = Number(r.data.videoMediaMetadata?.width) || undefined;
    const h = Number(r.data.videoMediaMetadata?.height) || undefined;
    const aspect: '16:9' | '9:16' = w && h && h > w ? '9:16' : '16:9';
    return { ok: true, name: r.data.name || undefined, width: w, height: h, aspect };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

// ---------------------------------------------------------------------------
// v2.5.3: Quản lý LUT mặc định (Sony S-Log3 → Rec.709) & Custom LUT (.cube)
// ---------------------------------------------------------------------------

const BUILTIN_SLOG3_LUT_ID = 'builtin-sony-slog3';
const BUILTIN_SLOG3_FILENAME = 'Sony_SLog3_SGamut3Cine_to_Rec709.cube';

function resolveBuiltInSlog3LutPath(): string {
  const candidates = [
    path.join(process.resourcesPath || '', 'luts', BUILTIN_SLOG3_FILENAME),
    path.join(app.getAppPath(), 'assets', 'luts', BUILTIN_SLOG3_FILENAME),
    path.join(__dirname, '..', '..', 'assets', 'luts', BUILTIN_SLOG3_FILENAME),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function getCustomLutsDir(): string {
  const dir = path.join(app.getPath('userData'), 'custom-luts');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function listCustomLuts(): Array<{ id: string; name: string; isBuiltIn: boolean; path: string }> {
  const items: Array<{ id: string; name: string; isBuiltIn: boolean; path: string }> = [
    {
      id: BUILTIN_SLOG3_LUT_ID,
      name: 'Mặc định: Sony S-Log3 / S-Gamut3.Cine → Rec.709',
      isBuiltIn: true,
      path: resolveBuiltInSlog3LutPath(),
    },
  ];
  try {
    const dir = getCustomLutsDir();
    const files = fs
      .readdirSync(dir)
      .filter((f) => /\.cube$/i.test(f) && !f.startsWith('.'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    for (const f of files) {
      items.push({
        id: `custom:${f}`,
        name: f.replace(/\.cube$/i, ''),
        isBuiltIn: false,
        path: path.join(dir, f),
      });
    }
  } catch {
    // ignore read errors
  }
  return items;
}

export function resolveLutPathById(lutId?: string): string | null {
  const clean = (lutId || '').trim();
  if (!clean || clean === BUILTIN_SLOG3_LUT_ID) {
    const p = resolveBuiltInSlog3LutPath();
    return fs.existsSync(p) ? p : null;
  }
  if (clean.startsWith('custom:')) {
    const fname = path.basename(clean.slice('custom:'.length));
    const full = path.join(getCustomLutsDir(), fname);
    return fs.existsSync(full) ? full : null;
  }
  return fs.existsSync(clean) ? clean : null;
}

export async function importCustomLut(): Promise<{
  ok: boolean;
  lut?: { id: string; name: string; isBuiltIn: boolean; path: string };
  error?: string;
}> {
  try {
    const picked = await dialog.showOpenDialog({
      title: 'Chọn file LUT (.cube)',
      properties: ['openFile'],
      filters: [{ name: '3D LUT (.cube)', extensions: ['cube'] }],
    });
    if (picked.canceled || !picked.filePaths.length) {
      return { ok: false };
    }
    const srcPath = picked.filePaths[0];
    const baseName = path.basename(srcPath).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const dir = getCustomLutsDir();
    const destPath = path.join(dir, baseName);
    await fsp.copyFile(srcPath, destPath);
    return {
      ok: true,
      lut: {
        id: `custom:${baseName}`,
        name: baseName.replace(/\.cube$/i, ''),
        isBuiltIn: false,
        path: destPath,
      },
    };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

export async function deleteCustomLut(lutId: string): Promise<{ ok: boolean; error?: string }> {
  try {
    if (!lutId || !lutId.startsWith('custom:')) {
      return { ok: false, error: 'Không thể xóa LUT mặc định.' };
    }
    const fname = path.basename(lutId.slice('custom:'.length));
    const target = path.join(getCustomLutsDir(), fname);
    if (fs.existsSync(target)) {
      await fsp.unlink(target);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}
