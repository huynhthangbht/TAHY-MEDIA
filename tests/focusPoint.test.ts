import { describe, expect, it } from 'vitest';
import { applyOrientationToFocusPoint, parseSonyFocusPointFromHeader } from '../electron/lib/focusPointParser';

/** Tạo 1 buffer TIFF/ARW giả lập chuẩn Sony với Orientation & MakerNote Tag 0x2027 FocusLocation. */
function buildMockSonyHeader(opts: {
  orientation: number;
  sensorW: number;
  sensorH: number;
  focusX: number;
  focusY: number;
  withSonyPrefix?: boolean;
}): Buffer {
  const buf = Buffer.alloc(1024, 0);
  // TIFF Little-Endian header
  buf.write('II', 0, 'ascii');
  buf.writeUInt16LE(0x002a, 2);
  buf.writeUInt32LE(8, 4); // IFD0 at 8

  // IFD0: 2 entries (0x0112 Orientation, 0x8769 ExifIFD)
  buf.writeUInt16LE(2, 8);
  // Entry 1: Orientation
  buf.writeUInt16LE(0x0112, 10);
  buf.writeUInt16LE(3, 12); // SHORT
  buf.writeUInt32LE(1, 14);
  buf.writeUInt16LE(opts.orientation, 18);
  // Entry 2: ExifIFD at offset 100
  buf.writeUInt16LE(0x8769, 22);
  buf.writeUInt16LE(4, 24); // LONG
  buf.writeUInt32LE(1, 26);
  buf.writeUInt32LE(100, 30);

  // ExifIFD at 100: 1 entry (0x927C MakerNote at offset 200)
  buf.writeUInt16LE(1, 100);
  buf.writeUInt16LE(0x927c, 102);
  buf.writeUInt16LE(7, 104); // UNDEFINED
  buf.writeUInt32LE(128, 106);
  buf.writeUInt32LE(200, 110);

  // MakerNote at 200
  let mnIfd = 200;
  if (opts.withSonyPrefix) {
    buf.write('SONY DSC \0\0\0', 200, 'ascii');
    mnIfd = 212;
  }
  buf.writeUInt16LE(1, mnIfd);
  buf.writeUInt16LE(0x2027, mnIfd + 2); // FocusLocation
  buf.writeUInt16LE(4, mnIfd + 4); // LONG
  buf.writeUInt32LE(4, mnIfd + 6); // 4 values
  buf.writeUInt32LE(400, mnIfd + 10); // Data at offset 400

  buf.writeUInt32LE(opts.sensorW, 400);
  buf.writeUInt32LE(opts.sensorH, 404);
  buf.writeUInt32LE(opts.focusX, 408);
  buf.writeUInt32LE(opts.focusY, 412);
  return buf;
}

describe('Sony AF FocusLocation (0x2027) parser', () => {
  it('reads horizontal Orientation=1 accurately', () => {
    const buf = buildMockSonyHeader({ orientation: 1, sensorW: 7008, sensorH: 4672, focusX: 3504, focusY: 1168 });
    const pt = parseSonyFocusPointFromHeader(buf);
    expect(pt).toEqual({ u: 0.5, v: 0.25 });
  });

  it('rotates vertical Orientation=6 (90° CW) and Orientation=8 (90° CCW) accurately', () => {
    const buf6 = buildMockSonyHeader({
      orientation: 6,
      sensorW: 7008,
      sensorH: 4672,
      focusX: 1752, // nx = 0.25
      focusY: 1168, // ny = 0.25 -> u = 1 - 0.25 = 0.75, v = 0.25
      withSonyPrefix: true,
    });
    expect(parseSonyFocusPointFromHeader(buf6)).toEqual({ u: 0.75, v: 0.25 });

    expect(applyOrientationToFocusPoint(0.25, 0.2, 8)).toEqual({ u: 0.2, v: 0.75 });
    expect(applyOrientationToFocusPoint(0.25, 0.2, 3)).toEqual({ u: 0.75, v: 0.8 });
  });

  it('returns null for invalid (0,0) or non-Sony buffer', () => {
    const zero = buildMockSonyHeader({ orientation: 1, sensorW: 7008, sensorH: 4672, focusX: 0, focusY: 0 });
    expect(parseSonyFocusPointFromHeader(zero)).toBeNull();
    expect(parseSonyFocusPointFromHeader(Buffer.from('not a tiff'))).toBeNull();
  });
});
