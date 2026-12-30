import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkMediaHealth } from '../electron/services/cardHealthService';
import { readSecretJson, writeSecretJson } from '../electron/lib/secretStorage';
import { isTimestampMatchingTargetDate, shootDateKey } from '../electron/shared/dates';
import { calcSpeedMBs } from '../electron/shared/format';
import { matchesVideoSidecarXml } from '../electron/shared/mediaExtensions';
import { formatElapsedDuration, formatEta } from '../src/lib/time';
import { matchClientCodes } from '../src/components/ClientListFilterModal';
import { pathSegments } from '../src/lib/paths';
import type { FileEntry } from '../electron/shared/types';

describe('shared/dates & format & mediaExtensions', () => {
  it('xử lý chế độ quay xuyên đêm (00:00–03:59) đúng ngày mục tiêu', () => {
    const afterMidnight = new Date(2026, 9, 26, 2, 30, 0).getTime(); // 2026-10-26 02:30
    expect(isTimestampMatchingTargetDate(afterMidnight, '2026-10-25', true)).toBe(true);
    expect(isTimestampMatchingTargetDate(afterMidnight, '2026-10-25', false)).toBe(false);
    expect(shootDateKey(afterMidnight, '2026-10-25', true)).toBe('2026-10-25');

    const morningAfter = new Date(2026, 9, 26, 4, 5, 0).getTime(); // 2026-10-26 04:05
    expect(isTimestampMatchingTargetDate(morningAfter, '2026-10-25', true)).toBe(false);
  });

  it('tính tốc độ MB/s chính xác theo timestamp startedAt', () => {
    const now = 1_750_000_010_000;
    const startedAt = now - 10_000; // 10 giây trước
    const bytes = 500 * 1024 * 1024; // 500 MB
    expect(calcSpeedMBs(bytes, startedAt, now)).toBe(50);
  });

  it('nhận diện đúng file sidecar Sony M01.XML (cả chữ hoa/thường)', () => {
    const stems = new Set(['c0001']);
    expect(matchesVideoSidecarXml('C0001M01.XML', stems)).toBe(true);
    expect(matchesVideoSidecarXml('c0001.xml', stems)).toBe(true);
    expect(matchesVideoSidecarXml('C0002M01.XML', stems)).toBe(false);
    expect(matchesVideoSidecarXml('C0001.MP4', stems)).toBe(false);
  });

  it('định dạng thời gian chạy và ETA chuẩn tiếng Việt', () => {
    expect(formatElapsedDuration(45_000)).toBe('45s');
    expect(formatElapsedDuration(125_000)).toBe('2p 05s');
    expect(formatElapsedDuration(3_725_000)).toBe('1h 02p');

    // 100 MB còn lại @ 10 MB/s => 10s
    expect(formatEta(100 * 1024 * 1024, 10)).toBe('Còn ~10s');
    // 1250 MB còn lại @ 10 MB/s => 125s = 2p 05s
    expect(formatEta(1250 * 1024 * 1024, 10)).toBe('Còn ~2p 05s');
    // 37200 MB còn lại @ 10 MB/s => 3720s = 1h 02p
    expect(formatEta(37_200 * 1024 * 1024, 10)).toBe('Còn ~1h 02p');
    expect(formatEta(0, 10)).toBe('');
    expect(formatEta(1000, 0)).toBe('');
  });

  it('secretStorage đọc/ghi tương thích ngược trong môi trường Node (không Electron)', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tahy-secret-'));
    try {
      const file = path.join(dir, 'google-oauth-token.json');
      await writeSecretJson(file, { access_token: 'abc', refresh_token: 'xyz' });
      const readBack = await readSecretJson<{ access_token: string; refresh_token: string }>(file);
      expect(readBack).toEqual({ access_token: 'abc', refresh_token: 'xyz' });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('matchClientCodes khớp chính xác, khớp số đuôi, kèm XMP và báo mã thiếu', () => {
    const mk = (name: string, ext: string, mediaType: FileEntry['mediaType']): FileEntry => ({
      name,
      relativePath: name,
      fullPath: `/Volumes/SSD/${name}`,
      isDirectory: false,
      sizeBytes: 1000,
      mtimeMs: 0,
      shotTimeMs: 0,
      dateSource: 'mtime',
      mediaType,
      extension: ext,
    });
    const files: FileEntry[] = [
      mk('AHT07565.ARW', '.ARW', 'raw'),
      mk('AHT07565.xmp', '.xmp', 'other'),
      mk('AHT07568.JPG', '.JPG', 'photo'),
      mk('AHT07571.MP4', '.MP4', 'video'),
    ];
    const res = matchClientCodes('AHT07565.JPG, 7568; 07571\n9999', files, true);
    expect(res.rawCodes).toEqual(['AHT07565', '7568', '07571', '9999']);
    expect(res.matchedFiles.map((f) => f.name)).toEqual(['AHT07565.ARW', 'AHT07568.JPG', 'AHT07571.MP4']);
    expect(res.sidecarFiles.map((f) => f.name)).toEqual(['AHT07565.xmp']);
    expect(res.missingCodes).toEqual(['9999']);
  });

  it('pathSegments ẩn tiền tố Volumes trên macOS', () => {
    const segs = pathSegments('/Volumes/SSD 2T AHT/2026_Show/01_RAW');
    expect(segs.map((s) => s.label)).toEqual(['SSD 2T AHT', '2026_Show', '01_RAW']);
    expect(segs[0].path).toBe('/Volumes/SSD 2T AHT');
  });

  it('checkMediaHealth phát hiện file 0 byte & MP4 thiếu moov/ftyp', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tahy-health-'));
    try {
      const zeroArw = path.join(dir, 'empty.ARW');
      await fs.writeFile(zeroArw, Buffer.alloc(0));
      expect((await checkMediaHealth(zeroArw, 0)).isCorrupt).toBe(true);

      const badMp4 = path.join(dir, 'corrupt.MP4');
      const buf = Buffer.alloc(4096, 0x11);
      buf.write('ftyp', 4, 'ascii'); // có ftyp nhưng thiếu moov
      await fs.writeFile(badMp4, buf);
      expect((await checkMediaHealth(badMp4, buf.length)).isCorrupt).toBe(true);

      const okMp4 = path.join(dir, 'ok.MP4');
      const okBuf = Buffer.alloc(4096, 0x22);
      okBuf.write('ftyp', 4, 'ascii');
      okBuf.write('moov', 200, 'ascii');
      await fs.writeFile(okMp4, okBuf);
      expect((await checkMediaHealth(okMp4, okBuf.length)).isCorrupt).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
