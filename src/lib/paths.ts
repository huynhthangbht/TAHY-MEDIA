import { getParentDirectory } from '../types/framebackup';

/** Nối đường dẫn theo kiểu phân cách của `base` (\ trên Windows, / trên macOS). */
export function joinPath(base: string, child: string): string {
  const sep = base.includes('\\') ? '\\' : '/';
  return base.endsWith(sep) ? `${base}${child}` : `${base}${sep}${child}`;
}

/** Bỏ dấu \ hoặc / ở cuối. */
export function trimTrailingSeparators(p: string): string {
  return p.replace(/[\\/]+$/, '');
}

/** Tên file cuối cùng của đường dẫn. */
export function baseNameOf(p: string): string | undefined {
  return p.split(/[\\/]/).pop();
}

/** Thẻ nhớ giả lập (nút "Test Lệch ngày"). */
export function isDemoPath(p: string): boolean {
  return p.startsWith('DEMO');
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Gốc ổ đĩa (C:\, J:\, /, /Volumes/Card). */
export function isDriveRoot(p: string): boolean {
  const t = p.trim();
  return /^[A-Za-z]:[\\/]?$/.test(t) || t === '/' || /^\/Volumes\/[^/]+\/?$/.test(t);
}

/**
 * Sao lưu cả thư mục `sourceDir` vào thư mục đang mở `destView` (giống dán thư mục trong Explorer):
 * đích = destView\<tên thư mục nguồn>. Nếu đang mở sẵn đúng thư mục trùng tên thì chép thẳng vào đó (không lồng 2 lần).
 */
export function folderCopyTarget(sourceDir: string, destView: string): string {
  const name = baseNameOf(trimTrailingSeparators(sourceDir)) ?? '';
  const view = trimTrailingSeparators(destView) || destView;
  if (!name || !view) return destView;
  if (sameName(baseNameOf(view) ?? '', name)) return destView;
  return joinPath(destView, name);
}

/** Các đoạn của đường dẫn để vẽ thanh địa chỉ: [{label, path}] (J:\ › 01_Project video › Show). */
export function pathSegments(p: string): { label: string; path: string }[] {
  const t = trimTrailingSeparators(p);
  if (!t) return p === '/' ? [{ label: '/', path: '/' }] : [];
  const out: { label: string; path: string }[] = [];
  const win = /^[A-Za-z]:/.test(t);
  if (win) {
    const parts = t.split(/[\\/]/).filter(Boolean);
    let acc = '';
    parts.forEach((part, i) => {
      acc = i === 0 ? `${part}\\` : joinPath(acc, part);
      out.push({ label: part, path: acc });
    });
    return out;
  }
  const parts = t.split('/').filter(Boolean);
  let acc = '';
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    acc = `${acc}/${part}`;
    // v1.2.1: Trên macOS, ẩn tiền tố `Volumes >` để breadcrumb gọn từ tên ổ (`SSD 2T AHT > ...`)
    if (i === 0 && part === 'Volumes' && parts.length > 1) continue;
    out.push({ label: part, path: acc });
  }
  return out;
}

/** Thư mục cha (cùng kiểu phân cách, xử lý đúng cả thư mục gốc '/' trên macOS). */
export function parentDirOf(p: string): string {
  return getParentDirectory(p) ?? trimTrailingSeparators(p);
}

/** `a` nằm trong (hoặc chính là) `b` — không phân biệt hoa thường. */
export function isSameOrInside(a: string, b: string): boolean {
  const x = trimTrailingSeparators(a).toLowerCase();
  const y = trimTrailingSeparators(b).toLowerCase();
  return x === y || x.startsWith(`${y}\\`) || x.startsWith(`${y}/`);
}
