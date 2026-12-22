import { describe, expect, it } from 'vitest';
import { buildFfmpegLutFilter } from '../electron/services/lutService';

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
