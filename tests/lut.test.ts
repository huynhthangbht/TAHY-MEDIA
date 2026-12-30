import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildFfmpegLutFilter, collectVideosRecursive } from '../electron/services/lutService';

describe('buildFfmpegLutFilter', () => {
  it('escape đúng đường dẫn Windows có ổ C: và dấu backslash', () => {
    expect(buildFfmpegLutFilter('C:\\LUTs\\Sony\\SLog3SGamut3.CineToLC-709.cube')).toBe(
      "lut3d=file='C\\:/LUTs/Sony/SLog3SGamut3.CineToLC-709.cube'"
    );
  });

  it('giữ nguyên đường dẫn macOS và escape dấu nháy đơn', () => {
    expect(buildFfmpegLutFilter("/Users/dit/LUT's/sony_slog3.cube")).toBe(
      "lut3d=file='/Users/dit/LUT\\'s/sony_slog3.cube'"
    );
  });
});

describe('collectVideosRecursive', () => {
  it('bỏ qua file ẩn AppleDouble macOS (._*.MP4) và file rỗng/quá nhỏ', async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'tahy-lut-test-'));
    try {
      const sub = path.join(tmp, 'CamA');
      await fsp.mkdir(sub, { recursive: true });
      const good = path.join(sub, 'C0240.MP4');
      await fsp.writeFile(good, Buffer.alloc(8192, 1));
      await fsp.writeFile(path.join(sub, '._C0240.MP4'), Buffer.alloc(4096, 0));
      await fsp.writeFile(path.join(tmp, '.hidden.mov'), Buffer.alloc(8192, 0));
      await fsp.writeFile(path.join(tmp, 'tiny_corrupt.mp4'), Buffer.alloc(128, 0));

      const found = await collectVideosRecursive(tmp);
      expect(found).toEqual([good]);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  });
});
