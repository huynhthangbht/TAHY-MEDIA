import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
}));

import { buildCloudWorkerScript } from '../electron/services/cloudWorkerScript';
import { renderClientGalleryHtml } from '../electron/services/clientGalleryTemplate';
import { renderAdminMobileHtml, renderClientPickHtml } from '../electron/services/remoteMobileHtml';
import { buildVideoDeliveryParts } from '../electron/services/workerVideoSection';

function assertInlineScriptsParse(html: string, label: string): number {
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  let count = 0;
  while ((m = re.exec(html)) !== null) {
    const code = m[1].trim();
    if (!code) continue;
    count += 1;
    expect(() => new vm.Script(code, { filename: `${label}-script-${count}.js` })).not.toThrow();
  }
  expect(count).toBeGreaterThan(0);
  return count;
}

describe('Client Gallery, Cloudflare Worker & Mobile Remote syntax checks', () => {
  it('generates syntactically valid ESM for Cloudflare Worker (tahy-album-cloud)', () => {
    const workerSrc = buildCloudWorkerScript('AA==');
    expect(workerSrc).toContain('function renderClientGalleryHtml(');
    expect(workerSrc).toContain('function buildVideoDeliveryParts(');
    expect(workerSrc).toContain('export default {');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tahy-worker-syntax-'));
    try {
      const mjsPath = path.join(tmpDir, 'worker.mjs');
      fs.writeFileSync(mjsPath, workerSrc, 'utf8');
      expect(() => execFileSync(process.execPath, ['--check', mjsPath], { stdio: 'pipe' })).not.toThrow();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('renders valid inline scripts for Local Client Gallery (mode: local)', () => {
    const html = renderClientPickHtml(
      'tok-local-123',
      true,
      '20261230 - Tiếc cưới A & B',
      50,
      false,
      true,
      2,
      true,
      undefined,
      'center',
      true,
      'http://127.0.0.1:3847',
      120,
      true
    );
    expect(html).toContain('const IS_LOCAL_MODE = true;');
    expect(html).toContain('/api/face-models/face-api.js');
    assertInlineScriptsParse(html, 'localClientHtml');
  });

  it('renders valid inline scripts for Cloud Client Gallery (mode: cloud) with Video Delivery', () => {
    const vd = buildVideoDeliveryParts({
      token: 'tok-cloud-456',
      photoCount: 80,
      hasPhotoSource: true,
      enableDeliverables: true,
      enableSource: true,
      deliverables: [
        {
          id: 'vid-1',
          title: 'Highlight Film',
          aspect: '16:9',
          watchType: 'youtube',
          youtubeId: 'dQw4w9WgXcQ',
        },
      ],
      allowVideoDownload: true,
      allowVideoNotes: true,
      sourceClips: [
        {
          fileId: 'clip-1',
          name: 'C0001.MP4',
          sizeBytes: 120 * 1024 * 1024,
          durationSec: 18,
        },
      ],
      allowSourceDownload: true,
      allowSourceSelection: true,
    });
    const html = renderClientGalleryHtml({
      mode: 'cloud',
      safeToken: 'tok-cloud-456',
      safeAlbum: 'Tiec Cuoi A & B',
      safeDateText: '30/12/2026',
      safeBrand: 'TAHY WEDDING',
      brandStyledHtml: 'TAHY <b>WEDDING</b>',
      safeMax: 0,
      safeVer: 1,
      safeCoverPos: '50% 50%',
      watermarkEnabled: false,
      allowDownload: true,
      allowSelection: true,
      notesEnabled: false,
      requirePin: false,
      faceSearchReady: true,
      defaultLogoPath: '/logo-wedding.png',
      defaultFaviconPath: '/favicon-wedding.png',
      hasCustomLogo: false,
      heroLogoSrc: '/logo-wedding.png',
      topbarLogoSrc: '/logo-wedding.png',
      topbarLogoIsCustom: false,
      ogImageUrl: 'https://album.tahymedia.com/api/client/tok-cloud-456/cover?v=1',
      ogDesc: 'Xem &amp; tai anh goc 100%',
      safeHotline: '0900000000',
      telHref: 'tel:0900000000',
      socialIconsHtml: '',
      faceApiScriptUrl: 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.js',
      faceModelBaseUrl: 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model',
      vd,
    });
    expect(html).toContain('const IS_LOCAL_MODE = false;');
    expect(html).toContain('cdn.jsdelivr.net/npm/@vladmandic/face-api');
    expect(assertInlineScriptsParse(html, 'cloudClientHtml')).toBeGreaterThanOrEqual(2);
  });

  it('renders valid inline scripts for Mobile Remote Admin HTML (port 3847)', () => {
    const html = renderAdminMobileHtml();
    assertInlineScriptsParse(html, 'adminMobileHtml');
  });
});
