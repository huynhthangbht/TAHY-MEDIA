import path from 'node:path';
import { google, type Auth } from 'googleapis';
import { parseGoogleDriveFolderId, parseGoogleDriveLink } from '../../shared/driveLink';
import type {
  DriveConflictAction,
  DriveConflictCheckResult,
  DriveConflictItem,
  DriveConflictResolution,
  DriveToDriveCopyRequest,
  DriveUploadCompressConfig,
  DriveUploadRequest,
} from '../../shared/types';
import { getAuthorizedOAuthClient } from './auth';
import { escapeDriveQueryLiteral } from './folders';
import { FOLDER_MIME, GOOGLE_WORKSPACE_MIME_PREFIX } from './retry';
import { classifyUploadCompressionKind } from './uploadCompressor';

export interface RemoteChildEntry {
  id: string;
  name: string;
  isFolder: boolean;
  sizeBytes: number;
  md5: string | null;
}

/** Tính tên file đích thực tế sau khi nén (vd RAW/PNG/HEIC -> .jpg, video nén -> .mp4) để đối chiếu trùng chính xác 100%. */
export function resolveTargetRemoteName(
  localPath: string,
  remoteName: string,
  compressConfig?: DriveUploadCompressConfig
): string {
  const kind = classifyUploadCompressionKind(localPath, remoteName, compressConfig);
  if (kind === 'none') return remoteName;
  const origExt = path.extname(remoteName);
  const stem = origExt ? remoteName.slice(0, -origExt.length) : remoteName;
  const lowerExt = origExt.toLowerCase();
  if (kind === 'image') {
    return lowerExt === '.jpg' || lowerExt === '.jpeg' ? remoteName : `${stem}.jpg`;
  }
  if (kind === 'video') {
    return `${stem}.mp4`;
  }
  return remoteName;
}

/** Đổi tên tự động khi chọn "Giữ cả hai (Keep Both)": IMG_001.jpg -> IMG_001 (1).jpg, Folder -> Folder (1). */
export function pickUniqueDriveName(baseName: string, isFolder: boolean, existingLowerNames: Set<string>): string {
  if (!existingLowerNames.has(baseName.toLowerCase())) {
    existingLowerNames.add(baseName.toLowerCase());
    return baseName;
  }
  const ext = isFolder ? '' : path.extname(baseName);
  const stem = ext ? baseName.slice(0, -ext.length) : baseName;
  let n = 1;
  while (n < 9999) {
    const candidate = `${stem} (${n})${ext}`;
    if (!existingLowerNames.has(candidate.toLowerCase())) {
      existingLowerNames.add(candidate.toLowerCase());
      return candidate;
    }
    n += 1;
  }
  const fallback = `${stem} (${Date.now()})${ext}`;
  existingLowerNames.add(fallback.toLowerCase());
  return fallback;
}

/** Tra cứu hành động xử lý trùng tên theo key (ưu tiên lựa chọn riêng perKey, sau đó defaultAction). */
export function resolveConflictAction(
  resolution: DriveConflictResolution | undefined,
  key: string
): DriveConflictAction | undefined {
  if (!resolution) return undefined;
  if (resolution.perKey && resolution.perKey[key]) return resolution.perKey[key];
  return resolution.defaultAction;
}

/** Tạo thư mục con mới trên Drive (luôn tạo mới, không gộp vào thư mục cũ — dùng cho Keep Both). */
export async function createRemoteSubfolderNew(
  auth: Auth.OAuth2Client,
  parentId: string,
  folderName: string
): Promise<string> {
  const drive = google.drive({ version: 'v3', auth });
  const created = await drive.files.create({
    requestBody: {
      name: folderName,
      mimeType: FOLDER_MIME,
      parents: [parentId],
    },
    fields: 'id',
    supportsAllDrives: true,
  });
  return created.data.id!;
}

/** Liệt kê toàn bộ con (file + thư mục) trong 1 thư mục Drive (hỗ trợ cả Shared Drives & Được chia sẻ). */
export async function listRemoteChildrenInFolder(
  auth: Auth.OAuth2Client,
  parentId: string
): Promise<{
  foldersByLower: Map<string, RemoteChildEntry>;
  filesByLower: Map<string, RemoteChildEntry>;
  allLowerNames: Set<string>;
}> {
  const drive = google.drive({ version: 'v3', auth });
  const foldersByLower = new Map<string, RemoteChildEntry>();
  const filesByLower = new Map<string, RemoteChildEntry>();
  const allLowerNames = new Set<string>();
  let pageToken: string | undefined;

  do {
    const res = await drive.files.list({
      q: `'${escapeDriveQueryLiteral(parentId)}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType,size,md5Checksum)',
      pageSize: 1000,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    for (const f of res.data.files || []) {
      if (!f.id || !f.name) continue;
      const lower = f.name.toLowerCase();
      allLowerNames.add(lower);
      const isFolder = f.mimeType === FOLDER_MIME;
      const entry: RemoteChildEntry = {
        id: f.id,
        name: f.name,
        isFolder,
        sizeBytes: f.size ? Number(f.size) : 0,
        md5: f.md5Checksum ?? null,
      };
      if (isFolder) {
        if (!foldersByLower.has(lower)) foldersByLower.set(lower, entry);
      } else {
        if (!filesByLower.has(lower)) filesByLower.set(lower, entry);
      }
    }
    pageToken = res.data.nextPageToken || undefined;
  } while (pageToken);

  return { foldersByLower, filesByLower, allLowerNames };
}

/**
 * Kiểm tra trùng tên file & thư mục trước khi Upload từ máy Mac lên Google Drive.
 * So khớp chính xác cả tên sau khi đổi đuôi nếu đang bật chế độ Nén ảnh/video.
 */
export async function checkDriveUploadConflicts(req: DriveUploadRequest): Promise<DriveConflictCheckResult> {
  try {
    const auth = await getAuthorizedOAuthClient(req.accountId || 'primary');
    if (!auth) return { ok: true, conflicts: [] };
    if (!req.parentFolderId || req.parentFolderId === 'sharedWithMe' || req.parentFolderId === 'starred') {
      return { ok: true, conflicts: [] };
    }

    const folderCache = new Map<string, Awaited<ReturnType<typeof listRemoteChildrenInFolder>>>();
    const getChildren = async (fid: string) => {
      const hit = folderCache.get(fid);
      if (hit) return hit;
      const data = await listRemoteChildrenInFolder(auth, fid);
      folderCache.set(fid, data);
      return data;
    };

    const conflicts: DriveConflictItem[] = [];
    const seenFolderKeys = new Set<string>();

    let baseFolderId: string | null = req.parentFolderId;
    if (req.createProjectSubfolder) {
      const rootChildren = await getChildren(req.parentFolderId);
      const existingRoot = rootChildren.foldersByLower.get(req.createProjectSubfolder.toLowerCase());
      if (existingRoot) {
        conflicts.push({
          key: 'root-folder',
          name: req.createProjectSubfolder,
          isFolder: true,
          existingId: existingRoot.id,
        });
        baseFolderId = existingRoot.id;
      } else {
        // Thư mục dự án chưa tồn tại trên Drive -> chắc chắn không trùng gì bên trong
        return { ok: true, conflicts: [] };
      }
    }

    if (!baseFolderId) return { ok: true, conflicts: [] };

    for (let idx = 0; idx < req.items.length; idx++) {
      const item = req.items[idx];
      const targetName = resolveTargetRemoteName(item.localPath, item.remoteName, req.compressConfig);
      const parts = (item.relativeSubdir || '').split(/[\\/]+/).filter(Boolean);

      let curParentId: string | null = baseFolderId;
      let relSoFar = '';
      for (let pIdx = 0; pIdx < parts.length; pIdx++) {
        const seg = parts[pIdx];
        relSoFar = relSoFar ? `${relSoFar}/${seg}` : seg;
        const ch = await getChildren(curParentId!);
        const matchFolder = ch.foldersByLower.get(seg.toLowerCase());
        if (!matchFolder) {
          curParentId = null;
          break;
        }
        if (pIdx === 0) {
          const fKey = `folder::${seg.toLowerCase()}`;
          if (!seenFolderKeys.has(fKey)) {
            seenFolderKeys.add(fKey);
            conflicts.push({
              key: fKey,
              name: seg,
              isFolder: true,
              existingId: matchFolder.id,
            });
          }
        }
        curParentId = matchFolder.id;
      }

      if (!curParentId) continue;
      const leafChildren = await getChildren(curParentId);
      const matchFile = leafChildren.filesByLower.get(targetName.toLowerCase());
      if (matchFile) {
        conflicts.push({
          key: `file::${idx}`,
          name: targetName,
          isFolder: false,
          relativePath: item.relativeSubdir || undefined,
          existingId: matchFile.id,
          existingSizeBytes: matchFile.sizeBytes,
        });
      }
    }

    return { ok: true, conflicts };
  } catch (err) {
    return {
      ok: false,
      conflicts: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Kiểm tra trùng tên file & thư mục trước khi sao lưu Drive ↔ Drive.
 */
export async function checkDriveToDriveConflicts(req: DriveToDriveCopyRequest): Promise<DriveConflictCheckResult> {
  try {
    const srcParsed = parseGoogleDriveLink(req.sourceUrlOrId);
    const destFolderId = parseGoogleDriveFolderId(req.destFolderUrlOrId);
    if (!srcParsed || !destFolderId) return { ok: true, conflicts: [] };
    if (destFolderId === 'sharedWithMe' || destFolderId === 'starred') return { ok: true, conflicts: [] };

    const srcAuth = await getAuthorizedOAuthClient(req.sourceAccountId);
    const dstAuth = await getAuthorizedOAuthClient(req.destAccountId);
    if (!srcAuth || !dstAuth) return { ok: true, conflicts: [] };

    const srcDrive = google.drive({ version: 'v3', auth: srcAuth });
    const srcMeta = await srcDrive.files.get({
      fileId: srcParsed.id,
      fields: 'id,name,mimeType',
      supportsAllDrives: true,
    });
    const srcName = srcMeta.data.name || 'Google_Drive_Item';
    const srcIsFolder = srcMeta.data.mimeType === FOLDER_MIME;

    const destChildren = await listRemoteChildrenInFolder(dstAuth, destFolderId);
    const conflicts: DriveConflictItem[] = [];

    if (!srcIsFolder) {
      const existingFile = destChildren.filesByLower.get(srcName.toLowerCase());
      if (existingFile) {
        conflicts.push({
          key: `file::${srcName.toLowerCase()}`,
          name: srcName,
          isFolder: false,
          existingId: existingFile.id,
          existingSizeBytes: existingFile.sizeBytes,
        });
      }
      return { ok: true, conflicts };
    }

    let checkTargetId: string | null = destFolderId;
    if (req.createRootSubfolder !== false) {
      const existingRoot = destChildren.foldersByLower.get(srcName.toLowerCase());
      if (!existingRoot) {
        // Thư mục gốc chưa tồn tại ở đích -> không có xung đột
        return { ok: true, conflicts: [] };
      }
      conflicts.push({
        key: 'root-folder',
        name: srcName,
        isFolder: true,
        existingId: existingRoot.id,
      });
      checkTargetId = existingRoot.id;
    }

    if (!checkTargetId) return { ok: true, conflicts: [] };

    // Kiểm tra toàn bộ các mục cấp 1 bên trong thư mục nguồn trùng với thư mục đích hiện có (lặp hết nextPageToken)
    const dstInner = checkTargetId === destFolderId ? destChildren : await listRemoteChildrenInFolder(dstAuth, checkTargetId);
    let srcPageToken: string | undefined;
    do {
      const srcList = await srcDrive.files.list({
        q: `'${escapeDriveQueryLiteral(srcParsed.id)}' in parents and trashed = false`,
        fields: 'nextPageToken,files(id,name,mimeType)',
        pageSize: 1000,
        pageToken: srcPageToken,
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      });
      for (const sf of srcList.data.files || []) {
        if (!sf.name || !sf.id) continue;
        if (sf.mimeType?.startsWith(GOOGLE_WORKSPACE_MIME_PREFIX)) continue;
        const lower = sf.name.toLowerCase();
        if (sf.mimeType === FOLDER_MIME) {
          const matchSub = dstInner.foldersByLower.get(lower);
          if (matchSub) {
            conflicts.push({
              key: `folder::${lower}`,
              name: sf.name,
              isFolder: true,
              existingId: matchSub.id,
            });
          }
        } else {
          const matchFile = dstInner.filesByLower.get(lower);
          if (matchFile) {
            conflicts.push({
              key: `file::${lower}`,
              name: sf.name,
              isFolder: false,
              existingId: matchFile.id,
              existingSizeBytes: matchFile.sizeBytes,
            });
          }
        }
      }
      srcPageToken = srcList.data.nextPageToken || undefined;
    } while (srcPageToken);

    return { ok: true, conflicts };
  } catch (err) {
    return {
      ok: false,
      conflicts: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
