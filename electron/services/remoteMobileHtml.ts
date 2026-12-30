/**
 * Mobile / iPad PWA HTML for TAHY MEDIA Remote & Local Client Pick Mode.
 * Client Gallery HTML/CSS/JS template lives in ./clientGalleryTemplate.ts (shared with Cloudflare Worker).
 */

import type { ClientVideoDeliveryConfig, FooterContactProfile } from '../shared/types';
import { renderClientGalleryHtml } from './clientGalleryTemplate';
import { DEFAULT_FOOTER_PROFILES, normalizeExternalUrl, normalizeZaloUrl } from './footerProfilesStore';
import { buildVideoDeliveryParts } from './workerVideoSection';

export { renderAdminMobileHtml } from './remoteAdminMobileHtml';

function splitAlbumTitleAndDate(raw: string): { cleanTitle: string; dateText: string } {
  const s = (raw || 'Album').trim();
  const m = s.match(/^\s*(20\d{2})[._-]?([01]\d)[._-]?([0-3]\d)(?:[\s._-]+|$)/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y >= 2000 && y <= 2099 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      const rest = s.slice(m[0].length).replace(/^[\s–—-]+/, '').trim();
      return {
        cleanTitle: rest || s,
        dateText: `${String(d).padStart(2, '0')}/${String(mo).padStart(2, '0')}/${y}`,
      };
    }
  }
  return { cleanTitle: s || 'Album', dateText: '' };
}

export function renderClientPickHtml(
  clientToken: string,
  watermarkEnabled = true,
  albumName = 'Album',
  maxPicks = 0,
  requirePin = false,
  allowDownload = false,
  settingsVersion = 1,
  allowSelection = true,
  footerProfile?: FooterContactProfile,
  coverPosition: 'top' | 'center' | 'bottom' | { x: number; y: number } = 'center',
  faceSearchReady = false,
  ogOrigin = '',
  photoCount = 0,
  notesEnabled = false,
  customLogo = '',
  customLogoTopbar = false,
  videoDelivery?: ClientVideoDeliveryConfig,
  hasPhotoSource = false
): string {
  const safeToken = clientToken.replace(/[^a-zA-Z0-9_-]/g, '');
  const prof: FooterContactProfile = footerProfile || DEFAULT_FOOTER_PROFILES.event;
  const rawBrand = (prof.brandName || 'TAHY MEDIA').trim() || 'TAHY MEDIA';
  const isWeddingBrand = /wedding/i.test(rawBrand);
  const defaultLogoPath = isWeddingBrand ? '/logo-wedding.png' : '/logo.png';
  const defaultFaviconPath = isWeddingBrand ? '/favicon-wedding.png' : '/favicon.png';
  const rawCustomLogo =
    typeof customLogo === 'string' && customLogo.trim().startsWith('data:image/')
      ? customLogo.trim().replace(/"/g, '&quot;')
      : '';
  const hasCustomLogo = Boolean(rawCustomLogo);
  const heroLogoSrc = hasCustomLogo ? rawCustomLogo : defaultLogoPath;
  const topbarLogoIsCustom = hasCustomLogo && Boolean(customLogoTopbar);
  const topbarLogoSrc = topbarLogoIsCustom ? rawCustomLogo : defaultLogoPath;
  const parsedTitle = splitAlbumTitleAndDate(albumName || 'Album');
  const safeAlbum = parsedTitle.cleanTitle.replace(/[<>&"]/g, '');
  const safeDateText = parsedTitle.dateText.replace(/[<>&"]/g, '');
  const safeMax = Math.max(0, Math.floor(maxPicks || 0));
  const safeVer = Math.max(1, Math.floor(settingsVersion || 1));
  const safeCoverPos =
    coverPosition && typeof coverPosition === 'object'
      ? `${Math.round(Math.max(0, Math.min(100, Number(coverPosition.x) || 50)))}% ${Math.round(Math.max(0, Math.min(100, Number(coverPosition.y) || 50)))}%`
      : coverPosition === 'top'
        ? '50% 0%'
        : coverPosition === 'bottom'
          ? '50% 100%'
          : '50% 50%';
  const vd = videoDelivery
    ? buildVideoDeliveryParts({
        token: safeToken,
        photoCount,
        hasPhotoSource: photoCount > 0 || hasPhotoSource,
        enableDeliverables: videoDelivery.enableDeliverables,
        enableSource: videoDelivery.enableSource,
        deliverables: Array.isArray(videoDelivery.deliverables) ? videoDelivery.deliverables : [],
        allowVideoDownload: videoDelivery.allowVideoDownload !== false,
        allowVideoNotes: Boolean(videoDelivery.allowVideoNotes),
        sourceDriveFolderId: videoDelivery.sourceDriveFolderId || '',
        sourceClips: Array.isArray(videoDelivery.sourceClips) ? videoDelivery.sourceClips : [],
        allowSourceDownload: videoDelivery.allowSourceDownload !== false,
        allowSourceSelection: Boolean(videoDelivery.allowSourceSelection),
      })
    : { hasAny: false, css: '', heroBtnHtml: '', bodyHtml: '', script: '' };

  const safeBrand = rawBrand.replace(/[<>&"]/g, '');
  const brandParts = safeBrand.split(/\s+/);
  const brandFirst = brandParts[0] || 'TAHY';
  const brandRest = brandParts.slice(1).join(' ');
  const brandStyledHtml = brandRest ? `${brandFirst} <b>${brandRest}</b>` : `<b>${brandFirst}</b>`;
  const cleanOrigin = (ogOrigin || '').trim().replace(/\/+$/, '');
  const ogImageUrl = `${cleanOrigin}/api/client/${encodeURIComponent(safeToken)}/cover?v=${safeVer}`.replace(/"/g, '&quot;');
  const ogDesc = `${safeDateText ? `${safeDateText} · ` : ''}Xem &amp; tải ${photoCount > 0 ? `${photoCount} ảnh gốc 100%` : 'ảnh gốc 100%'}`;

  const safeHotline = (prof.hotline || '').trim().replace(/[<>&"]/g, '');
  const telHref = safeHotline ? `tel:${safeHotline.replace(/[^+\d]/g, '')}` : '';
  const fbUrl = normalizeExternalUrl(prof.facebook || '').replace(/"/g, '&quot;');
  const ytUrl = normalizeExternalUrl(prof.youtube || '').replace(/"/g, '&quot;');
  const ttUrl = normalizeExternalUrl(prof.tiktok || '').replace(/"/g, '&quot;');
  const zaloUrl = normalizeZaloUrl(prof.zalo || '').replace(/"/g, '&quot;');
  const webUrl = normalizeExternalUrl(prof.website || '').replace(/"/g, '&quot;');

  const socialIconsHtml = [
    webUrl
      ? `<a class="soc-btn" style="background:#F05A1A;color:#FFFFFF;" href="${webUrl}" target="_blank" rel="noopener noreferrer" title="Website" aria-label="Website"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg></a>`
      : '',
    fbUrl
      ? `<a class="soc-btn" style="background:#1877F2;color:#FFFFFF;" href="${fbUrl}" target="_blank" rel="noopener noreferrer" title="Facebook" aria-label="Facebook"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M13.5 21v-8.2h2.7l.4-3.2h-3.1V7.5c0-.9.3-1.6 1.6-1.6h1.7V3.1c-.3 0-1.3-.1-2.5-.1-2.5 0-4.1 1.5-4.1 4.2v2.4H7.5v3.2h2.7V21h3.3z"/></svg></a>`
      : '',
    zaloUrl
      ? `<a class="soc-btn" style="background:#0068FF;color:#FFFFFF;" href="${zaloUrl}" target="_blank" rel="noopener noreferrer" title="Zalo" aria-label="Zalo"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/><text x="12" y="14.2" text-anchor="middle" font-size="7.2" font-weight="800" fill="currentColor" stroke="none" font-family="sans-serif">Zalo</text></svg></a>`
      : '',
    ytUrl
      ? `<a class="soc-btn" style="background:#FF0000;color:#FFFFFF;" href="${ytUrl}" target="_blank" rel="noopener noreferrer" title="YouTube" aria-label="YouTube"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2C0 8.1 0 12 0 12s0 3.9.5 5.8a3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1c.5-1.9.5-5.8.5-5.8s0-3.9-.5-5.8zM9.6 15.6V8.4l6.3 3.6-6.3 3.6z"/></svg></a>`
      : '',
    ttUrl
      ? `<a class="soc-btn" style="background:#111827;color:#FFFFFF;border:1px solid rgba(255,255,255,0.25);" href="${ttUrl}" target="_blank" rel="noopener noreferrer" title="TikTok" aria-label="TikTok"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M19.6 6.6a4.8 4.8 0 0 1-3-1.3 4.8 4.8 0 0 1-1.3-3.1h-3.1v13.1a2.6 2.6 0 1 1-1.8-2.5V9.6a5.8 5.8 0 1 0 4.9 5.7V8.7a7.8 7.8 0 0 0 4.3 1.3V6.6z"/></svg></a>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  return renderClientGalleryHtml({
    mode: 'local',
    safeToken,
    safeAlbum,
    safeDateText,
    safeBrand,
    brandStyledHtml,
    safeMax,
    safeVer,
    safeCoverPos,
    watermarkEnabled,
    allowDownload,
    allowSelection,
    notesEnabled,
    requirePin,
    faceSearchReady,
    defaultLogoPath,
    defaultFaviconPath,
    hasCustomLogo,
    heroLogoSrc,
    topbarLogoSrc,
    topbarLogoIsCustom,
    ogImageUrl,
    ogDesc,
    safeHotline,
    telHref,
    socialIconsHtml,
    faceApiScriptUrl: '/api/face-models/face-api.js',
    faceModelBaseUrl: '/api/face-models',
    vd,
  });
}
