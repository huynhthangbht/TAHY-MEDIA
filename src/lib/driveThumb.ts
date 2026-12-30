/**
 * Helper dùng chung tạo URL thumbnail Google Drive qua custom protocol `tahy-cull://drive-thumb`
 * (dùng chung cho AirExplorerDualPane & DriveFolderBrowser).
 */
export function buildDriveThumbUrl(
  accountId: string,
  fileId: string,
  thumbnailLink?: string,
  size = 400
): string {
  return `tahy-cull://drive-thumb?acc=${encodeURIComponent(accountId || 'primary')}&id=${encodeURIComponent(fileId)}&sz=${size}${
    thumbnailLink ? `&u=${encodeURIComponent(thumbnailLink)}` : ''
  }`;
}
