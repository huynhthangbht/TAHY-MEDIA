import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import type { ClientAlbumCategory, FooterContactProfile, FooterProfilesMap } from '../shared/types';

const STORE_FILENAME = 'footer-profiles.json';
let cachedProfiles: FooterProfilesMap | null = null;

export const DEFAULT_FOOTER_PROFILES: FooterProfilesMap = {
  event: {
    brandName: 'TAHY MEDIA',
    hotline: '',
    website: '',
    facebook: '',
    youtube: '',
    tiktok: '',
    zalo: '',
  },
  wedding: {
    brandName: 'TAHY WEDDING',
    hotline: '',
    website: '',
    facebook: '',
    youtube: '',
    tiktok: '',
    zalo: '',
  },
  other: {
    brandName: 'TAHY STUDIO',
    hotline: '',
    website: '',
    facebook: '',
    youtube: '',
    tiktok: '',
    zalo: '',
  },
};

function storeFilePath(): string {
  return path.join(app.getPath('userData'), STORE_FILENAME);
}

function sanitizeProfile(
  raw: Partial<FooterContactProfile> | undefined,
  fallbackBrand: string
): FooterContactProfile {
  return {
    brandName: (raw?.brandName || '').trim() || fallbackBrand,
    hotline: (raw?.hotline || '').trim(),
    website: (raw?.website || '').trim(),
    facebook: (raw?.facebook || '').trim(),
    youtube: (raw?.youtube || '').trim(),
    tiktok: (raw?.tiktok || '').trim(),
    zalo: (raw?.zalo || '').trim(),
  };
}

function loadStore(): FooterProfilesMap {
  if (cachedProfiles) return cachedProfiles;
  try {
    const file = storeFilePath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<FooterProfilesMap>;
      cachedProfiles = {
        event: sanitizeProfile(parsed.event, DEFAULT_FOOTER_PROFILES.event.brandName),
        wedding: sanitizeProfile(parsed.wedding, DEFAULT_FOOTER_PROFILES.wedding.brandName),
        other: sanitizeProfile(parsed.other, DEFAULT_FOOTER_PROFILES.other.brandName),
      };
      return cachedProfiles;
    }
  } catch {
    // ignore corrupt file
  }
  cachedProfiles = {
    event: { ...DEFAULT_FOOTER_PROFILES.event },
    wedding: { ...DEFAULT_FOOTER_PROFILES.wedding },
    other: { ...DEFAULT_FOOTER_PROFILES.other },
  };
  return cachedProfiles;
}

export function getFooterProfiles(): FooterProfilesMap {
  const cur = loadStore();
  return {
    event: { ...cur.event },
    wedding: { ...cur.wedding },
    other: { ...cur.other },
  };
}

export function getFooterProfileByCategory(category?: ClientAlbumCategory): FooterContactProfile {
  const cur = loadStore();
  if (category === 'wedding') return { ...cur.wedding };
  if (category === 'other') return { ...cur.other };
  return { ...cur.event };
}

export function saveFooterProfiles(input: Partial<FooterProfilesMap>): FooterProfilesMap {
  const cur = loadStore();
  cachedProfiles = {
    event: sanitizeProfile(input.event ?? cur.event, DEFAULT_FOOTER_PROFILES.event.brandName),
    wedding: sanitizeProfile(input.wedding ?? cur.wedding, DEFAULT_FOOTER_PROFILES.wedding.brandName),
    other: sanitizeProfile(input.other ?? cur.other, DEFAULT_FOOTER_PROFILES.other.brandName),
  };
  try {
    const file = storeFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cachedProfiles, null, 2), 'utf8');
  } catch {
    // ignore write errors
  }
  return getFooterProfiles();
}

/** Chuẩn hóa link Zalo: nếu nhập số điện thoại -> https://zalo.me/<số>; nếu đã có http -> giữ nguyên. */
export function normalizeZaloUrl(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^zalo\.me\//i.test(s)) return `https://${s}`;
  const digits = s.replace(/[^\d]/g, '');
  if (digits.length >= 8) return `https://zalo.me/${digits}`;
  return `https://zalo.me/${encodeURIComponent(s)}`;
}

/** Chuẩn hóa URL mạng xã hội / website (thêm https:// nếu thiếu). */
export function normalizeExternalUrl(raw: string): string {
  const s = (raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  return `https://${s}`;
}

/** Tự động gợi ý phân loại album (event / wedding / other) từ tên thư mục. */
export function detectAlbumCategoryFromName(name: string): ClientAlbumCategory {
  const norm = (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
  if (/(cuoi|wedding|prewedding|an hoi|vu quy|tan hon|dinh hon|bridal|co dau|chu re|dam cuoi)/.test(norm)) {
    return 'wedding';
  }
  if (/(thoi noi|day thang|sinh nhat|birthday|baby|gia dinh|family|ky yeu|chan dung|portrait|studio|lookbook|san pham)/.test(norm)) {
    return 'other';
  }
  return 'event';
}
