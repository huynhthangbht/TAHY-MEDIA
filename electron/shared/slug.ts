/**
 * Tạo & chuẩn hóa đường dẫn gọn (slug) cho Album Gửi Khách:
 *   "20251018 - Thôi nôi bé Bảo Châu (Noel)" -> "thoi-noi-be-bao-chau-noel-18-10-2025"
 *   "20261025 - Thảo & Tài EDIT" -> "thao-tai-25-10-2026"
 *   "Sinh nhật Bé Bông" (tạo 24/12/2026) -> "sinh-nhat-be-bong-24-12-2026"
 */

export const RESERVED_ALBUM_SLUGS = new Set([
  'api',
  'client',
  'favicon',
  'logo',
  'icon',
  'health',
  'manifest',
  'login',
  'admin',
  'sw',
  'robots',
  'sitemap',
]);

function stripVietnamese(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd');
}

/** Chuẩn hóa slug người dùng gõ tay (chỉ giữ a-z, 0-9, dấu gạch ngang). */
export function sanitizeAlbumSlug(raw: string): string {
  const cleaned = stripVietnamese(raw)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  if (!cleaned || RESERVED_ALBUM_SLUGS.has(cleaned)) return '';
  return cleaned;
}

/**
 * Tạo slug tự động dạng `<ten-album>-<DD>-<MM>-<YYYY>` từ tên thư mục/album.
 * - Nếu đầu tên có ngày `YYYYMMDD` (hoặc `YYYY.MM.DD` / `YYYY-MM-DD`), tách `DD-MM-YYYY` từ đó.
 * - Nếu không có ngày ở đầu, dùng ngày-tháng-năm của `fallbackDate` (mặc định là thời điểm tạo).
 * - Loại bỏ tiền tố ngày và hậu tố `EDIT` / `FINAL`.
 */
export function generateAlbumSlug(title: string, fallbackDate: Date = new Date()): string {
  let text = (title || '').trim();
  let dd = String(fallbackDate.getDate()).padStart(2, '0');
  let mm = String(fallbackDate.getMonth() + 1).padStart(2, '0');
  let yyyy = String(fallbackDate.getFullYear());

  // Tách ngày ở đầu tên: YYYYMMDD hoặc YYYY.MM.DD hoặc YYYY-MM-DD
  const datePrefix = text.match(/^\s*(20\d{2})[._-]?([01]\d)[._-]?([0-3]\d)(?:[\s._-]+|$)/);
  if (datePrefix) {
    const y = Number(datePrefix[1]);
    const m = Number(datePrefix[2]);
    const d = Number(datePrefix[3]);
    if (y >= 2000 && y <= 2099 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      yyyy = String(y);
      mm = String(m).padStart(2, '0');
      dd = String(d).padStart(2, '0');
      text = text.slice(datePrefix[0].length);
    }
  }

  // Bỏ hậu tố EDIT / FINAL (có thể lặp hoặc kèm dấu gạch/ngoặc)
  text = text.replace(/(?:[\s._\-()[\]]+\b(?:edit|final)\b)+[\s._\-()[\]]*$/gi, '').trim();

  const base = sanitizeAlbumSlug(text) || 'album';
  const suffix = `${dd}-${mm}-${yyyy}`;
  if (base.endsWith(`-${suffix}`) || base === suffix) {
    return base;
  }
  return `${base}-${suffix}`;
}

/** Bảo đảm slug không trùng với bất kỳ album nào đang tồn tại (tự thêm -2, -3...). */
export function ensureUniqueAlbumSlug(
  candidate: string,
  existingSlugs: Iterable<string>
): string {
  const taken = new Set<string>();
  for (const s of existingSlugs) {
    const norm = sanitizeAlbumSlug(s);
    if (norm) taken.add(norm);
  }
  const base = sanitizeAlbumSlug(candidate) || `album-${Date.now().toString(36)}`;
  if (!taken.has(base) && !RESERVED_ALBUM_SLUGS.has(base)) return base;
  let i = 2;
  while (taken.has(`${base}-${i}`) || RESERVED_ALBUM_SLUGS.has(`${base}-${i}`)) {
    i++;
  }
  return `${base}-${i}`;
}
