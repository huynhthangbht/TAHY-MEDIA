import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import { google, type Auth } from 'googleapis';
import { driveFileWebLink, driveFolderWebLink, parseGoogleDriveFolderId, parseGoogleDriveLink } from '../../shared/driveLink';
import type { DriveFolderCheckResult, DriveRemoteFile, DriveShareRequest, DriveShareResult } from '../../shared/types';
import { getAuthorizedOAuthClient } from './auth';
import { FOLDER_MIME } from './retry';

export function escapeDriveQueryLiteral(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function checkDriveFolderAccess(
  folderUrlOrId: string,
  accountId: string = 'primary'
): Promise<DriveFolderCheckResult> {
  const folderId = parseGoogleDriveFolderId(folderUrlOrId);
  if (!folderId) {
    return { ok: false, canEdit: false, files: [], error: 'Link hoặc Folder ID Google Drive không hợp lệ.' };
  }

  const auth = await getAuthorizedOAuthClient(accountId || 'primary');
  if (!auth) {
    return {
      ok: false,
      folderId,
      canEdit: false,
      files: [],
      error: 'Chưa đăng nhập Google Drive. Bấm "Kết nối Drive" trước khi kiểm tra.',
    };
  }

  try {
    const drive = google.drive({ version: 'v3', auth });
    const meta = await drive.files.get({
      fileId: folderId,
      fields: 'id,name,mimeType,capabilities(canAddChildren),webViewLink',
      supportsAllDrives: true,
    });

    if (meta.data.mimeType !== FOLDER_MIME) {
      return {
        ok: false,
        folderId,
        canEdit: false,
        files: [],
        error: 'Link này trỏ tới 1 file, không phải thư mục Google Drive.',
      };
    }

    const canEdit = Boolean(meta.data.capabilities?.canAddChildren);

    const files: DriveRemoteFile[] = [];
    const seenIds = new Set<string>();
    let pageToken: string | undefined;
    do {
      const listRes = await drive.files.list({
        q: `'${escapeDriveQueryLiteral(folderId)}' in parents and trashed = false`,
        fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,thumbnailLink)',
        orderBy: 'folder,name',
        pageSize: 1000,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      for (const f of listRes.data.files || []) {
        if (!f.id || !f.name || seenIds.has(f.id)) continue;
        seenIds.add(f.id);
        files.push({
          id: f.id,
          name: f.name,
          mimeType: f.mimeType || '',
          sizeBytes: f.size ? Number(f.size) : 0,
          modifiedTime: f.modifiedTime || '',
          isFolder: f.mimeType === FOLDER_MIME,
          thumbnailLink: f.thumbnailLink || undefined,
        });
      }
      pageToken = listRes.data.nextPageToken || undefined;
    } while (pageToken);

    files.sort((a, b) => {
      if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    return {
      ok: canEdit,
      folderId: meta.data.id || folderId,
      folderName: meta.data.name || 'Google Drive Folder',
      canEdit,
      webViewLink: meta.data.webViewLink || driveFolderWebLink(folderId),
      files,
      // drive.file: thư mục công khai / chia sẻ vẫn đọc được tên, nhưng app chỉ ghi được sau khi người dùng chọn qua Picker.
      // Nên khi chưa ghi được => mời "Cấp quyền thư mục" trước; nếu đã chọn mà vẫn không ghi được thì tài khoản thật sự chỉ có quyền Xem.
      needsPick: canEdit ? undefined : true,
      error: canEdit
        ? undefined
        : 'Chưa ghi được vào thư mục này. Bấm "Cấp quyền thư mục" và chọn đúng thư mục này 1 lần. Nếu đã chọn mà vẫn báo, nghĩa là tài khoản đang đăng nhập chỉ có quyền Xem: chủ thư mục cần thêm tài khoản này làm Editor (link công khai thường chỉ cho Xem).',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // drive.file: thư mục chưa được người dùng chọn cho app => Google trả 404 / 403
    const code = (err as { code?: number | string })?.code;
    if (code === 404 || code === 403 || /not found|insufficient/i.test(msg)) {
      return {
        ok: false,
        folderId,
        canEdit: false,
        files: [],
        needsPick: true,
        error: 'App chưa được cấp quyền vào thư mục này — bấm "Cấp quyền thư mục" và chọn thư mục 1 lần.',
      };
    }
    return {
      ok: false,
      folderId,
      canEdit: false,
      files: [],
      error: `Không truy cập được thư mục Drive: ${msg}`,
    };
  }
}

/** Tìm hoặc tạo thư mục con trên Drive (có cache theo parentId/tên). */
export async function ensureRemoteSubfolder(
  auth: Auth.OAuth2Client,
  parentId: string,
  folderName: string,
  cache: Map<string, string>
): Promise<string> {
  const cacheKey = `${parentId}/${folderName}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const drive = google.drive({ version: 'v3', auth });
  const escapedName = escapeDriveQueryLiteral(folderName);
  const existing = await drive.files.list({
    q: `'${escapeDriveQueryLiteral(parentId)}' in parents and name = '${escapedName}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
    fields: 'files(id)',
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });

  if (existing.data.files && existing.data.files.length > 0 && existing.data.files[0].id) {
    const id = existing.data.files[0].id;
    cache.set(cacheKey, id);
    return id;
  }

  const created = await drive.files.create({
    requestBody: {
      name: folderName,
      mimeType: FOLDER_MIME,
      parents: [parentId],
    },
    fields: 'id',
    supportsAllDrives: true,
  });

  const newId = created.data.id!;
  cache.set(cacheKey, newId);
  return newId;
}

export interface RemoteFileMeta {
  id: string;
  sizeBytes: number;
  md5: string | null;
}

/** Liệt kê toàn bộ file (không tính thư mục) trong 1 thư mục Drive để đối chiếu trùng hàng loạt (1–2 API call thay vì gọi cho từng file). */
export async function listRemoteFilesInFolder(
  auth: Auth.OAuth2Client,
  parentId: string
): Promise<Map<string, RemoteFileMeta>> {
  const drive = google.drive({ version: 'v3', auth });
  const map = new Map<string, RemoteFileMeta>();
  const q = `'${escapeDriveQueryLiteral(parentId)}' in parents and mimeType != '${FOLDER_MIME}' and trashed = false`;
  let pageToken: string | undefined;

  do {
    const res = await drive.files.list({
      q,
      fields: 'nextPageToken,files(id,name,size,md5Checksum)',
      pageSize: 1000,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    for (const f of res.data.files || []) {
      if (!f.id || !f.name) continue;
      if (!map.has(f.name)) {
        map.set(f.name, {
          id: f.id,
          sizeBytes: f.size ? Number(f.size) : -1,
          md5: f.md5Checksum ?? null,
        });
      }
    }
    pageToken = res.data.nextPageToken || undefined;
  } while (pageToken);

  return map;
}

/** v1.7: Share link, bật/tắt quyền "Bất kỳ ai có liên kết đều xem được" hoặc chia sẻ theo email. */
export async function shareDriveItem(req: DriveShareRequest): Promise<DriveShareResult> {
  const parsed = parseGoogleDriveLink(req.urlOrId);
  if (!parsed) {
    return { ok: false, error: 'Link hoặc ID Google Drive không hợp lệ.' };
  }

  const auth = await getAuthorizedOAuthClient(req.accountId || 'primary');
  if (!auth) {
    return { ok: false, error: 'Chưa đăng nhập tài khoản Google Drive để đổi quyền chia sẻ.' };
  }

  try {
    const drive = google.drive({ version: 'v3', auth });
    const meta = await drive.files.get({
      fileId: parsed.id,
      fields: 'id,name,mimeType,webViewLink',
      supportsAllDrives: true,
    });
    const fileId = meta.data.id || parsed.id;
    const isFolder = meta.data.mimeType === FOLDER_MIME;
    const webViewLink = meta.data.webViewLink || (isFolder ? driveFolderWebLink(fileId) : driveFileWebLink(fileId));
    const name = meta.data.name || 'Google Drive Item';

    if (req.mode === 'revoke-anyone') {
      const listRes = await drive.permissions.list({
        fileId,
        fields: 'permissions(id,type,role)',
        supportsAllDrives: true,
      });
      const anyonePerms = (listRes.data.permissions || []).filter((p) => p.type === 'anyone' && p.id);
      for (const perm of anyonePerms) {
        await drive.permissions.delete({
          fileId,
          permissionId: perm.id!,
          supportsAllDrives: true,
        });
      }
      return {
        ok: true,
        fileId,
        name,
        webViewLink,
        mode: req.mode,
        message: anyonePerms.length > 0
          ? `Đã thu hồi quyền xem công khai cho "${name}".`
          : `"${name}" hiện không mở quyền công khai.`,
      };
    }

    if (req.mode === 'email-reader' || req.mode === 'email-writer') {
      const email = req.email?.trim();
      if (!email || !email.includes('@')) {
        return { ok: false, error: 'Vui lòng nhập email người nhận hợp lệ.' };
      }
      const perm = await drive.permissions.create({
        fileId,
        supportsAllDrives: true,
        sendNotificationEmail: req.sendNotification ?? false,
        fields: 'id',
        requestBody: {
          type: 'user',
          role: req.mode === 'email-writer' ? 'writer' : 'reader',
          emailAddress: email,
        },
      });
      return {
        ok: true,
        fileId,
        name,
        webViewLink,
        permissionId: perm.data.id || undefined,
        mode: req.mode,
        message: `Đã cấp quyền ${req.mode === 'email-writer' ? 'Chỉnh sửa' : 'Xem'} cho ${email}.`,
      };
    }

    // anyone-reader / anyone-writer
    const perm = await drive.permissions.create({
      fileId,
      supportsAllDrives: true,
      fields: 'id',
      requestBody: {
        type: 'anyone',
        role: req.mode === 'anyone-writer' ? 'writer' : 'reader',
      },
    });
    return {
      ok: true,
      fileId,
      name,
      webViewLink,
      permissionId: perm.data.id || undefined,
      mode: req.mode,
      message: `Đã bật quyền "${req.mode === 'anyone-writer' ? 'Ai có link đều chỉnh sửa' : 'Ai có link đều xem được'}" cho "${name}".`,
    };
  } catch (err) {
    return {
      ok: false,
      error: `Không đổi được quyền chia sẻ: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** v1.1 + v2.5.9: Duyệt danh sách thư mục trên Google Drive ngay trong app (hỗ trợ Drive của tôi, Được chia sẻ & Đánh dấu sao). */
export async function listDriveFolders(
  accountId: string = 'primary',
  parentId: string = 'root'
): Promise<{ ok: boolean; parentId: string; parentName?: string; folders: DriveRemoteFile[]; error?: string }> {
  const auth = await getAuthorizedOAuthClient(accountId || 'primary');
  if (!auth) {
    return { ok: false, parentId, folders: [], error: 'Chưa đăng nhập tài khoản Google Drive.' };
  }
  try {
    const drive = google.drive({ version: 'v3', auth });
    const rawParent = (parentId || 'root').trim() || 'root';
    const isSharedRoot = rawParent === 'sharedWithMe' || rawParent === 'shared';
    const isStarredRoot = rawParent === 'starred';
    const safeParent = isSharedRoot ? 'sharedWithMe' : isStarredRoot ? 'starred' : rawParent !== 'root' ? rawParent : 'root';

    let parentName =
      isSharedRoot ? 'Được chia sẻ' : isStarredRoot ? 'Đánh dấu sao' : safeParent === 'root' ? 'Drive của tôi' : undefined;
    if (!isSharedRoot && !isStarredRoot && safeParent !== 'root') {
      try {
        const meta = await drive.files.get({
          fileId: safeParent,
          fields: 'id,name',
          supportsAllDrives: true,
        });
        parentName = meta.data.name || undefined;
      } catch {
        // ignore name lookup failure
      }
    }

    // v2.5.20: Hỗ trợ chuẩn 100% Drive của tôi, Được chia sẻ (sharedWithMe) và Đánh dấu sao (starred) + shortcutDetails + nextPageToken
    const q = isSharedRoot
      ? `sharedWithMe = true and trashed = false`
      : isStarredRoot
      ? `starred = true and trashed = false`
      : `'${escapeDriveQueryLiteral(safeParent)}' in parents and trashed = false`;

    const folders: DriveRemoteFile[] = [];
    const seenIds = new Set<string>();
    let pageToken: string | undefined;
    do {
      const res = await drive.files.list({
        q,
        fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink,starred,hasThumbnail,thumbnailLink,iconLink,owners(displayName,emailAddress),videoMediaMetadata(durationMillis),shortcutDetails(targetId,targetMimeType),capabilities(canAddChildren))',
        orderBy: isSharedRoot ? 'sharedWithMeTime desc' : 'folder,name',
        pageSize: 1000,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      for (const f of res.data.files || []) {
        if (!f.id || !f.name || seenIds.has(f.id)) continue;
        seenIds.add(f.id);
        const durMs = f.videoMediaMetadata?.durationMillis ? Number(f.videoMediaMetadata.durationMillis) : undefined;
        const isShortcut = f.mimeType === 'application/vnd.google-apps.shortcut';
        const targetId = isShortcut ? f.shortcutDetails?.targetId || undefined : undefined;
        const targetMime = isShortcut ? f.shortcutDetails?.targetMimeType || undefined : undefined;
        const effectiveMime = targetMime || f.mimeType || FOLDER_MIME;
        folders.push({
          id: targetId || f.id,
          name: f.name,
          mimeType: effectiveMime,
          sizeBytes: f.size ? Number(f.size) : 0,
          modifiedTime: f.modifiedTime || '',
          isFolder: effectiveMime === FOLDER_MIME,
          isShortcut,
          shortcutTargetId: targetId,
          thumbnailLink: f.thumbnailLink || undefined,
          durationSec: durMs && Number.isFinite(durMs) ? Math.round(durMs / 1000) : undefined,
          canAddChildren:
            f.capabilities?.canAddChildren !== undefined && f.capabilities?.canAddChildren !== null
              ? Boolean(f.capabilities.canAddChildren)
              : undefined,
          starred: Boolean(f.starred),
        });
      }
      pageToken = res.data.nextPageToken || undefined;
    } while (pageToken);

    // Xếp Thư mục lên trước -> File bên dưới (giữ thứ tự mới nhất khi ở Được chia sẻ)
    if (isSharedRoot) {
      folders.sort((a, b) => (a.isFolder === b.isFolder ? 0 : a.isFolder ? -1 : 1));
    } else {
      folders.sort((a, b) => {
        if (a.isFolder !== b.isFolder) return a.isFolder ? -1 : 1;
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      });
    }
    return { ok: true, parentId: safeParent, parentName, folders };
  } catch (err) {
    return {
      ok: false,
      parentId,
      folders: [],
      error: `Không tải được danh sách thư mục Drive: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** v1.4.3: Tìm kiếm file / thư mục theo tên trên toàn bộ tài khoản Google Drive đang chọn. */
export async function searchDriveFolders(
  accountId: string = 'primary',
  query: string = ''
): Promise<{ ok: boolean; parentId: string; folders: DriveRemoteFile[]; error?: string }> {
  const clean = (query || '').trim();
  if (!clean) return listDriveFolders(accountId, 'root');
  const auth = await getAuthorizedOAuthClient(accountId || 'primary');
  if (!auth) {
    return { ok: false, parentId: 'search', folders: [], error: 'Chưa đăng nhập tài khoản Google Drive.' };
  }
  try {
    const drive = google.drive({ version: 'v3', auth });
    const escaped = escapeDriveQueryLiteral(clean);
    const folders: DriveRemoteFile[] = [];
    const seenIds = new Set<string>();
    let pageToken: string | undefined;
    do {
      const res = await drive.files.list({
        q: `name contains '${escaped}' and trashed = false`,
        fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,hasThumbnail,thumbnailLink,videoMediaMetadata(durationMillis),shortcutDetails(targetId,targetMimeType),capabilities(canAddChildren))',
        orderBy: 'folder,modifiedTime desc',
        pageSize: 1000,
        pageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      for (const f of res.data.files || []) {
        if (!f.id || !f.name || seenIds.has(f.id)) continue;
        seenIds.add(f.id);
        const durMs = f.videoMediaMetadata?.durationMillis ? Number(f.videoMediaMetadata.durationMillis) : undefined;
        const isShortcut = f.mimeType === 'application/vnd.google-apps.shortcut';
        const targetId = isShortcut ? f.shortcutDetails?.targetId || undefined : undefined;
        const targetMime = isShortcut ? f.shortcutDetails?.targetMimeType || undefined : undefined;
        const effectiveMime = targetMime || f.mimeType || FOLDER_MIME;
        folders.push({
          id: targetId || f.id,
          name: f.name,
          mimeType: effectiveMime,
          sizeBytes: Number(f.size) || 0,
          modifiedTime: f.modifiedTime || '',
          isFolder: effectiveMime === FOLDER_MIME,
          isShortcut,
          shortcutTargetId: targetId,
          thumbnailLink: f.thumbnailLink || undefined,
          durationSec: durMs && Number.isFinite(durMs) ? Math.round(durMs / 1000) : undefined,
          canAddChildren:
            f.capabilities?.canAddChildren !== undefined && f.capabilities?.canAddChildren !== null
              ? Boolean(f.capabilities.canAddChildren)
              : undefined,
          starred: Boolean(f.starred),
        });
        if (folders.length >= 5000) break;
      }
      pageToken = res.data.nextPageToken || undefined;
    } while (pageToken && folders.length < 5000);
    folders.sort((a, b) => (a.isFolder === b.isFolder ? 0 : a.isFolder ? -1 : 1));
    return { ok: true, parentId: 'search', folders };
  } catch (err) {
    return { ok: false, parentId: 'search', folders: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** v1.1: Tạo thư mục mới trực tiếp trên Google Drive ngay trong app. */
export async function createDriveFolder(
  accountId: string = 'primary',
  parentId: string = 'root',
  name: string
): Promise<{ ok: boolean; folder?: DriveRemoteFile; webViewLink?: string; error?: string }> {
  const cleanName = (name || '').trim();
  if (!cleanName) {
    return { ok: false, error: 'Vui lòng nhập tên thư mục mới.' };
  }
  if (parentId === 'sharedWithMe' || parentId === 'shared' || parentId === 'starred') {
    return {
      ok: false,
      error: 'Hãy mở vào bên trong 1 thư mục cụ thể (hoặc chuyển sang Drive của tôi) trước khi tạo thư mục mới.',
    };
  }
  const auth = await getAuthorizedOAuthClient(accountId || 'primary');
  if (!auth) {
    return { ok: false, error: 'Chưa đăng nhập tài khoản Google Drive.' };
  }
  try {
    const drive = google.drive({ version: 'v3', auth });
    const safeParent = parentId && parentId !== 'root' ? parentId : 'root';
    if (safeParent !== 'root') {
      const parentMeta = await drive.files
        .get({
          fileId: safeParent,
          fields: 'id,name,capabilities(canAddChildren)',
          supportsAllDrives: true,
        })
        .catch(() => null);
      if (parentMeta?.data?.capabilities && parentMeta.data.capabilities.canAddChildren === false) {
        return {
          ok: false,
          error: `Thư mục "${parentMeta.data.name || safeParent}" chỉ có quyền Xem — chủ thư mục cần cấp quyền Chỉnh sửa (Editor) để tạo thư mục hoặc tải lên.`,
        };
      }
    }
    const created = await drive.files.create({
      requestBody: {
        name: cleanName,
        mimeType: FOLDER_MIME,
        parents: [safeParent],
      },
      fields: 'id,name,mimeType,modifiedTime,webViewLink',
      supportsAllDrives: true,
    });
    const id = created.data.id || '';
    return {
      ok: Boolean(id),
      folder: {
        id,
        name: created.data.name || cleanName,
        mimeType: FOLDER_MIME,
        sizeBytes: 0,
        modifiedTime: created.data.modifiedTime || '',
        isFolder: true,
      },
      webViewLink: created.data.webViewLink || driveFolderWebLink(id),
    };
  } catch (err) {
    return {
      ok: false,
      error: `Không tạo được thư mục trên Drive: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Chuyển 1 hoặc nhiều file/thư mục trên Google Drive vào Thùng rác Drive (`trashed: true`).
 * An toàn tuyệt đối: KHÔNG bao giờ gọi `files.delete` xóa vĩnh viễn — có thể khôi phục trong 30 ngày.
 */
export async function trashDriveItems(
  accountId: string = 'primary',
  fileIds: string[]
): Promise<{ ok: boolean; trashed: number; failed: number; error?: string }> {
  const cleanIds = Array.from(new Set((fileIds || []).map((id) => String(id || '').trim()).filter(Boolean)));
  if (!cleanIds.length) return { ok: false, trashed: 0, failed: 0, error: 'Chưa chọn mục nào để xóa.' };

  const auth = await getAuthorizedOAuthClient(accountId || 'primary');
  if (!auth) return { ok: false, trashed: 0, failed: cleanIds.length, error: 'Chưa đăng nhập tài khoản Google Drive.' };

  const drive = google.drive({ version: 'v3', auth });
  let trashed = 0;
  let failed = 0;
  let lastError = '';
  for (const fileId of cleanIds) {
    try {
      await drive.files.update({
        fileId,
        requestBody: { trashed: true },
        supportsAllDrives: true,
      });
      trashed++;
    } catch (err) {
      failed++;
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  return {
    ok: trashed > 0,
    trashed,
    failed,
    error: trashed === 0 ? `Không chuyển được vào Thùng rác Drive: ${lastError || 'Thiếu quyền chỉnh sửa.'}` : undefined,
  };
}

/** v2.5.22: Đổi tên trực tiếp file hoặc thư mục trên Google Drive. */
export async function renameDriveItem(
  accountId: string = 'primary',
  fileId: string,
  newName: string
): Promise<{ ok: boolean; name?: string; error?: string }> {
  const id = (fileId || '').trim();
  const cleanName = (newName || '').trim();
  if (!id || !cleanName) return { ok: false, error: 'Tên mới không hợp lệ.' };
  const auth = await getAuthorizedOAuthClient(accountId || 'primary');
  if (!auth) return { ok: false, error: 'Chưa đăng nhập tài khoản Google Drive.' };
  try {
    const drive = google.drive({ version: 'v3', auth });
    const res = await drive.files.update({
      fileId: id,
      requestBody: { name: cleanName },
      fields: 'id,name',
      supportsAllDrives: true,
    });
    return { ok: true, name: res.data.name || cleanName };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Không đổi tên được trên Google Drive.' };
  }
}

/** v2.5.22: Đánh dấu sao / Bỏ đánh dấu sao trên Google Drive. */
export async function setDriveStarred(
  accountId: string = 'primary',
  fileId: string,
  starred: boolean
): Promise<{ ok: boolean; starred?: boolean; error?: string }> {
  const id = (fileId || '').trim();
  if (!id) return { ok: false, error: 'Thiếu ID mục cần đánh dấu sao.' };
  const auth = await getAuthorizedOAuthClient(accountId || 'primary');
  if (!auth) return { ok: false, error: 'Chưa đăng nhập tài khoản Google Drive.' };
  try {
    const drive = google.drive({ version: 'v3', auth });
    const res = await drive.files.update({
      fileId: id,
      requestBody: { starred: Boolean(starred) },
      fields: 'id,starred',
      supportsAllDrives: true,
    });
    return { ok: true, starred: Boolean(res.data.starred) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Không cập nhật được trạng thái sao.' };
  }
}

// v2.5.21: Authenticated Drive Thumbnail Proxy + RAM/Disk LRU Cache (tránh hoàn toàn lỗi 403/CORS/link hết hạn)
const driveThumbMemCache = new Map<string, { buf: Buffer; contentType: string }>();
const DRIVE_THUMB_MEM_MAX = 480;

function upgradeGoogleThumbSize(rawUrl: string, size: number): string {
  if (!rawUrl) return '';
  if (/=s\d+/i.test(rawUrl)) return rawUrl.replace(/=s\d+[^&]*/i, `=s${size}`);
  if (/googleusercontent\.com/i.test(rawUrl) && !rawUrl.includes('=s')) return `${rawUrl}=s${size}`;
  return rawUrl;
}

async function fetchImageBytes(url: string, accessToken?: string): Promise<{ buf: Buffer; contentType: string } | null> {
  const tryOnce = async (withAuth: boolean) => {
    const headers: Record<string, string> = {};
    if (withAuth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
    const res = await fetch(url, { headers, redirect: 'follow' });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    if (!ct.startsWith('image/')) return null;
    const ab = await res.arrayBuffer();
    if (!ab || ab.byteLength < 64) return null;
    return { buf: Buffer.from(ab), contentType: ct };
  };
  try {
    if (accessToken) {
      const authed = await tryOnce(true);
      if (authed) return authed;
    }
    return await tryOnce(false);
  } catch {
    return null;
  }
}

export async function fetchDriveThumbnailBuffer(req: {
  accountId?: string;
  fileId: string;
  thumbnailLink?: string;
  size?: number;
}): Promise<{ buf: Buffer; contentType: string } | null> {
  const fileId = (req.fileId || '').trim();
  if (!fileId) return null;
  const sz = Math.max(120, Math.min(2000, Math.round(req.size || 400)));
  const safeId = fileId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const cacheKey = `${safeId}_${sz}`;

  const memHit = driveThumbMemCache.get(cacheKey);
  if (memHit) return memHit;

  const cacheDir = path.join(app.getPath('userData'), 'drive-thumb-cache');
  const diskFile = path.join(cacheDir, `${cacheKey}.jpg`);
  if (fs.existsSync(diskFile)) {
    try {
      const buf = await fsp.readFile(diskFile);
      if (buf.length > 64) {
        const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
        const hit = { buf, contentType: isPng ? 'image/png' : 'image/jpeg' };
        if (driveThumbMemCache.size >= DRIVE_THUMB_MEM_MAX) {
          const firstKey = driveThumbMemCache.keys().next().value;
          if (firstKey) driveThumbMemCache.delete(firstKey);
        }
        driveThumbMemCache.set(cacheKey, hit);
        return hit;
      }
    } catch {
      // fall through to fetch
    }
  }

  const auth = await getAuthorizedOAuthClient(req.accountId || 'primary');
  let accessToken: string | undefined;
  if (auth) {
    try {
      const tok = await auth.getAccessToken();
      accessToken = tok?.token || undefined;
    } catch {
      // ignore token error
    }
  }

  let result: { buf: Buffer; contentType: string } | null = null;
  if (req.thumbnailLink) {
    result = await fetchImageBytes(upgradeGoogleThumbSize(req.thumbnailLink, sz), accessToken);
  }

  if (!result && auth) {
    try {
      const drive = google.drive({ version: 'v3', auth });
      const meta = await drive.files.get({
        fileId,
        fields: 'thumbnailLink,hasThumbnail,mimeType',
        supportsAllDrives: true,
      });
      const freshLink = meta.data.thumbnailLink || '';
      if (freshLink) {
        result = await fetchImageBytes(upgradeGoogleThumbSize(freshLink, sz), accessToken);
      }
    } catch {
      // ignore
    }
  }

  if (!result) return null;

  if (driveThumbMemCache.size >= DRIVE_THUMB_MEM_MAX) {
    const firstKey = driveThumbMemCache.keys().next().value;
    if (firstKey) driveThumbMemCache.delete(firstKey);
  }
  driveThumbMemCache.set(cacheKey, result);
  void fsp
    .mkdir(cacheDir, { recursive: true })
    .then(() => fsp.writeFile(diskFile, result!.buf))
    .catch(() => {});
  return result;
}
