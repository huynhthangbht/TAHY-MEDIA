/**
 * Nguồn sự thật duy nhất cho danh sách đuôi file media & sidecar (dùng chung main + renderer).
 * Lưu dạng có dấu chấm ('.mp4') và không dấu chấm ('mp4') để mọi service/UI dùng nhất quán.
 */
import type { FileEntry } from './types';

export const VIDEO_EXTENSIONS = [
  '.mp4', '.mov', '.m4v', '.mxf', '.mkv', '.avi', '.mts', '.m2ts',
  '.braw', '.r3d', '.crm', '.insv', '.lrv', '.3gp', '.wmv', '.webm',
] as const;

export const PHOTO_EXTENSIONS = [
  '.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.tif', '.tiff',
] as const;

export const RAW_EXTENSIONS = [
  '.arw', '.cr2', '.cr3', '.nef', '.raf', '.dng', '.orf', '.rw2', '.pef', '.srw',
] as const;

export const QUICKTIME_EXTENSIONS = ['.mp4', '.mov', '.m4v', '.insv', '.lrv', '.3gp'] as const;

export const VIDEO_EXT_SET = new Set<string>(VIDEO_EXTENSIONS);
export const PHOTO_EXT_SET = new Set<string>(PHOTO_EXTENSIONS);
export const RAW_EXT_SET = new Set<string>(RAW_EXTENSIONS);
export const IMAGE_EXT_SET = new Set<string>([...PHOTO_EXTENSIONS, ...RAW_EXTENSIONS]);
export const QUICKTIME_EXT_SET = new Set<string>(QUICKTIME_EXTENSIONS);
export const EXIF_DATE_EXT_SET = new Set<string>([
  '.jpg', '.jpeg', '.heic', '.heif', '.tif', '.tiff',
  ...RAW_EXTENSIONS,
]);

/** Chuẩn hóa đuôi file thành dạng có dấu chấm chữ thường (vd. 'MP4' | '.MP4' -> '.mp4'). */
export function normalizeExt(nameOrExt: string): string {
  const idx = nameOrExt.lastIndexOf('.');
  if (idx >= 0) return nameOrExt.slice(idx).toLowerCase();
  return nameOrExt ? `.${nameOrExt.toLowerCase()}` : '';
}

/** Phân loại media chuẩn dùng chung cho diskService và các module khác. */
export function classifyMediaType(fileName: string, isDirectory: boolean): { mediaType: FileEntry['mediaType']; extension: string } {
  if (isDirectory) return { mediaType: 'folder', extension: '' };
  const idx = fileName.lastIndexOf('.');
  const extension = idx > 0 ? fileName.slice(idx).toLowerCase() : '';
  if (VIDEO_EXT_SET.has(extension)) return { mediaType: 'video', extension };
  if (RAW_EXT_SET.has(extension)) return { mediaType: 'raw', extension };
  if (PHOTO_EXT_SET.has(extension)) return { mediaType: 'photo', extension };
  return { mediaType: 'other', extension };
}

/**
 * Kiểm tra 1 file XML có phải sidecar Sony/máy quay (vd. `C0001M01.XML` hoặc `C0001.XML`)
 * khớp với tập tên gốc (stem chữ thường) của các video đang chọn hay không.
 */
export function matchesVideoSidecarXml(xmlFileName: string, videoStemsLower: Set<string>): boolean {
  const dot = xmlFileName.lastIndexOf('.');
  if (dot <= 0 || xmlFileName.slice(dot).toLowerCase() !== '.xml') return false;
  const stem = xmlFileName.slice(0, dot).toLowerCase();
  return videoStemsLower.has(stem) || (stem.endsWith('m01') && videoStemsLower.has(stem.slice(0, -3)));
}
