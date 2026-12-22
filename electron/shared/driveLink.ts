/** Phân loại link Google Drive: thư mục, file đơn lẻ, hoặc ID/link chưa rõ loại. */
export type GoogleDriveLinkKind = 'folder' | 'file' | 'unknown';

export interface ParsedGoogleDriveLink {
  id: string;
  kind: GoogleDriveLinkKind;
}

/**
 * Lấy ID và loại tài nguyên từ mọi dạng link Google Drive phổ biến:
 * - .../folders/<id>
 * - .../file/d/<id>/view
 * - .../document|spreadsheets|presentation/d/<id>/...
 * - ...?id=<id> (open?id=, uc?id=, ...)
 * - ID trần
 */
export function parseGoogleDriveLink(input: string): ParsedGoogleDriveLink | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) return { id: folderMatch[1], kind: 'folder' };

  const fileMatch = trimmed.match(/\/(?:file|document|spreadsheets|presentation)\/d\/([a-zA-Z0-9_-]{10,})/);
  if (fileMatch) return { id: fileMatch[1], kind: 'file' };

  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch) return { id: idParamMatch[1], kind: 'unknown' };

  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) return { id: trimmed, kind: 'unknown' };
  return null;
}

/** Lấy Folder ID từ link Google Drive (…/folders/<id>, ?id=<id>) hoặc ID trần. */
export function parseGoogleDriveFolderId(input: string): string | null {
  const parsed = parseGoogleDriveLink(input);
  if (!parsed || parsed.kind === 'file') return null;
  return parsed.id;
}

export function driveFolderWebLink(folderId: string): string {
  return `https://drive.google.com/drive/folders/${folderId}`;
}

export function driveFileWebLink(fileId: string): string {
  return `https://drive.google.com/file/d/${fileId}/view`;
}
