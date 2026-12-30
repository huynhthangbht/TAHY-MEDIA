import type { CullItem, PhotoExifInfo, PhotographersStoreData } from '../types/framebackup';

function normVi(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

export function parentDirOfPath(filePath: string): string {
  const clean = (filePath || '').replace(/[\\/]+$/, '');
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return idx > 0 ? clean.slice(0, idx) : '';
}

function leafNameOfPath(p: string): string {
  const clean = (p || '').replace(/[\\/]+$/, '');
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

export interface ResolvedPhotographer {
  /** ID duy nhất (id của PhotographerProfile hoặc `auto:<tên>` cho thư mục con/EXIF tự nhận). */
  key: string;
  name: string;
  source: 'manual' | 'folder' | 'serial' | 'prefix' | 'exif' | 'unassigned';
}

/**
 * Thứ tự tự động nhận diện Thợ / CTV cho 1 tấm ảnh:
 * (1) Gán thủ công (fileOverrides -> folderOverrides -> serialOverrides)
 * (2) Tên thư mục con (vd `CTV - Nguyễn Văn Bình`, hoặc khớp tên CTV trong danh sách)
 * (3) Map theo Serial máy / tiền tố tên file / EXIF Artist & Copyright
 */
export function resolvePhotographerForPhoto(
  item: CullItem,
  rootDir: string,
  store: PhotographersStoreData,
  exif?: PhotoExifInfo | null
): ResolvedPhotographer {
  const byId = new Map(store.photographers.map((p) => [p.id, p]));
  const parentDir = parentDirOfPath(item.path);
  const serial = (exif?.serialNumber || '').trim();

  // (1) Gán thủ công: file -> folder -> serial
  const fileOv = store.fileOverrides[item.path];
  if (fileOv && byId.has(fileOv)) {
    return { key: fileOv, name: byId.get(fileOv)!.name, source: 'manual' };
  }
  const folderOv = parentDir ? store.folderOverrides[parentDir] : undefined;
  if (folderOv && byId.has(folderOv)) {
    return { key: folderOv, name: byId.get(folderOv)!.name, source: 'manual' };
  }
  const serialOv = serial ? store.serialOverrides[serial] : undefined;
  if (serialOv && byId.has(serialOv)) {
    return { key: serialOv, name: byId.get(serialOv)!.name, source: 'manual' };
  }

  // (2) Tên thư mục con bên trong rootDir
  const normRoot = rootDir.replace(/[\\/]+$/, '').toLowerCase();
  const normParent = parentDir.replace(/[\\/]+$/, '').toLowerCase();
  if (parentDir && normRoot && normParent !== normRoot && normParent.startsWith(normRoot)) {
    const subFolderName = leafNameOfPath(parentDir);
    const normSub = normVi(subFolderName);
    const matchedProfile = store.photographers.find((p) => normSub.includes(normVi(p.name)));
    if (matchedProfile) {
      return { key: matchedProfile.id, name: matchedProfile.name, source: 'folder' };
    }
    const cleanFolder = subFolderName.replace(/^(ctv|tho|cam\s*[a-z0-9]?)\s*[-–—_:]\s*/i, '').trim() || subFolderName;
    if (cleanFolder && !/^(01_selects|00_delog|00_proxy|raw|jpg|jpeg)$/i.test(cleanFolder)) {
      return { key: `auto:${normVi(cleanFolder)}`, name: cleanFolder, source: 'folder' };
    }
  }

  // (3a) Serial máy ảnh trong profile
  if (serial) {
    const bySerial = store.photographers.find((p) => p.serials.some((s) => s.toLowerCase() === serial.toLowerCase()));
    if (bySerial) return { key: bySerial.id, name: bySerial.name, source: 'serial' };
  }

  // (3b) Tiền tố tên file (vd `AHT` khớp `AHT04848.ARW`)
  const upperName = item.name.toUpperCase();
  const byPrefix = store.photographers.find((p) => p.prefixes.some((pre) => pre && upperName.startsWith(pre.toUpperCase())));
  if (byPrefix) return { key: byPrefix.id, name: byPrefix.name, source: 'prefix' };

  // (3c) EXIF Artist / Copyright
  const exifAuthor = (exif?.artist || exif?.copyright || '').trim();
  if (exifAuthor) {
    const normAuth = normVi(exifAuthor);
    const byAuth = store.photographers.find((p) => normAuth.includes(normVi(p.name)));
    if (byAuth) return { key: byAuth.id, name: byAuth.name, source: 'exif' };
    return { key: `auto:${normAuth}`, name: exifAuthor, source: 'exif' };
  }

  return { key: '__unassigned__', name: 'Chưa gán CTV', source: 'unassigned' };
}
