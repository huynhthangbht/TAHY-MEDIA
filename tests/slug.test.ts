import { describe, expect, it } from 'vitest';
import { ensureUniqueAlbumSlug, generateAlbumSlug, sanitizeAlbumSlug } from '../electron/shared/slug';

describe('album slug generator (v1.7.2)', () => {
  it('extracts DD-MM-YYYY from leading YYYYMMDD and strips EDIT/FINAL', () => {
    expect(generateAlbumSlug('20251018 - Thôi nôi bé Bảo Châu (Noel)')).toBe(
      'thoi-noi-be-bao-chau-noel-18-10-2025'
    );
    expect(generateAlbumSlug('20261025 - Thảo & Tài EDIT')).toBe('thao-tai-25-10-2026');
    expect(generateAlbumSlug('20251115 - Đại hội Công đoàn BIDV Bình Chánh')).toBe(
      'dai-hoi-cong-doan-bidv-binh-chanh-15-11-2025'
    );
    expect(generateAlbumSlug('2026.03.09_Gala_Dinner FINAL')).toBe('gala-dinner-09-03-2026');
  });

  it('uses fallback day-month-year when no date prefix is present', () => {
    const fixedDate = new Date(2026, 11, 24); // 24-12-2026
    expect(generateAlbumSlug('Thôi nôi Nhật Khôi', fixedDate)).toBe('thoi-noi-nhat-khoi-24-12-2026');
  });

  it('sanitizes manual slug input and rejects reserved system paths', () => {
    expect(sanitizeAlbumSlug('  Tiệc Cưới — Minh & Anh 2026! ')).toBe('tiec-cuoi-minh-anh-2026');
    expect(sanitizeAlbumSlug('api')).toBe('');
    expect(sanitizeAlbumSlug('client')).toBe('');
  });

  it('appends -2, -3 when slug collides with existing albums', () => {
    const taken = ['thao-tai-25-10-2026', 'thao-tai-25-10-2026-2'];
    expect(ensureUniqueAlbumSlug('thao-tai-25-10-2026', taken)).toBe('thao-tai-25-10-2026-3');
  });
});
