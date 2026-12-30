/**
 * TAHY MEDIA v2.3.3 — Pure Node.js Sony AF FocusLocation (Tag 0x2027) Parser
 * Đọc trực tiếp từ 64–128KB header đầu file (.ARW / .JPG) mà KHÔNG đọc nguyên file RAW 40–60MB
 * và KHÔNG spawn exiftool.
 *
 * Quy đổi chuẩn tọa độ theo EXIF Orientation (0x0112) vì ảnh dọc trong Loupe đã được xoay đứng sẵn:
 * - Orientation === 1: u = nx,     v = ny
 * - Orientation === 6: u = 1 - ny, v = nx
 * - Orientation === 8: u = ny,     v = 1 - nx
 * - Orientation === 3: u = 1 - nx, v = 1 - ny
 */

export interface NormalizedFocusPoint {
  /** Tọa độ ngang chuẩn hóa 0..1 trên ảnh đã xoay đứng (upright). */
  u: number;
  /** Tọa độ dọc chuẩn hóa 0..1 trên ảnh đã xoay đứng (upright). */
  v: number;
}

/** Áp dụng phép xoay EXIF Orientation (1/3/6/8) lên tọa độ cảm biến gốc (nx, ny). */
export function applyOrientationToFocusPoint(
  nx: number,
  ny: number,
  orientation: number
): NormalizedFocusPoint | null {
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
  if (nx === 0 && ny === 0) return null; // Tránh vẽ khung sai ở góc (0, 0) khi máy không ghi điểm AF

  let u = nx;
  let v = ny;
  if (orientation === 6) {
    // Xoay 90° CW
    u = 1 - ny;
    v = nx;
  } else if (orientation === 8) {
    // Xoay 90° CCW
    u = ny;
    v = 1 - nx;
  } else if (orientation === 3) {
    // Xoay 180°
    u = 1 - nx;
    v = 1 - ny;
  }
  return {
    u: Math.round(Math.max(0, Math.min(1, u)) * 10000) / 10000,
    v: Math.round(Math.max(0, Math.min(1, v)) * 10000) / 10000,
  };
}

/** Tìm vị trí bắt đầu TIFF header (`II*\0` hoặc `MM\0*`) trong buffer .ARW hoặc JPEG APP1 EXIF. */
function findTiffBase(buf: Buffer): { base: number; le: boolean } | null {
  if (buf.length < 16) return null;
  // TIFF / ARW trực tiếp ở offset 0
  if (buf[0] === 0x49 && buf[1] === 0x49 && buf.readUInt16LE(2) === 0x002a) {
    return { base: 0, le: true };
  }
  if (buf[0] === 0x4d && buf[1] === 0x4d && buf.readUInt16BE(2) === 0x002a) {
    return { base: 0, le: false };
  }
  // JPEG: quét marker APP1 (0xFFE1) chứa "Exif\0\0"
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    const limit = Math.min(buf.length - 12, 65536);
    while (i < limit) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < limit && buf[i] === 0xff) i++;
      if (i >= limit) break;
      const marker = buf[i++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(i);
      if (segLen < 2 || i + segLen > buf.length) break;
      if (marker === 0xe1 && segLen > 16) {
        const exifHdr = buf.subarray(i + 2, i + 8).toString('ascii');
        if (exifHdr === 'Exif\0\0') {
          const base = i + 8;
          if (buf[base] === 0x49 && buf[base + 1] === 0x49 && buf.readUInt16LE(base + 2) === 0x002a) {
            return { base, le: true };
          }
          if (buf[base] === 0x4d && buf[base + 1] === 0x4d && buf.readUInt16BE(base + 2) === 0x002a) {
            return { base, le: false };
          }
        }
      }
      i += segLen;
    }
  }
  return null;
}

interface IfdEntry {
  tag: number;
  type: number;
  count: number;
  valueOffsetRaw: number;
  entryPos: number;
}

function readIfdEntries(buf: Buffer, ifdAbsOffset: number, le: boolean): IfdEntry[] {
  if (ifdAbsOffset < 0 || ifdAbsOffset + 2 > buf.length) return [];
  const count = le ? buf.readUInt16LE(ifdAbsOffset) : buf.readUInt16BE(ifdAbsOffset);
  if (count === 0 || count > 512) return [];
  const entries: IfdEntry[] = [];
  let pos = ifdAbsOffset + 2;
  for (let i = 0; i < count; i++) {
    if (pos + 12 > buf.length) break;
    const tag = le ? buf.readUInt16LE(pos) : buf.readUInt16BE(pos);
    const type = le ? buf.readUInt16LE(pos + 2) : buf.readUInt16BE(pos + 2);
    const cnt = le ? buf.readUInt32LE(pos + 4) : buf.readUInt32BE(pos + 4);
    const valOff = le ? buf.readUInt32LE(pos + 8) : buf.readUInt32BE(pos + 8);
    entries.push({ tag, type, count: cnt, valueOffsetRaw: valOff, entryPos: pos });
    pos += 12;
  }
  return entries;
}

function readUintArrayFromEntry(buf: Buffer, base: number, entry: IfdEntry, le: boolean): number[] | null {
  const elemSize = entry.type === 3 ? 2 : entry.type === 4 || entry.type === 9 ? 4 : 0;
  if (!elemSize || entry.count < 4 || entry.count > 16) return null;
  const totalBytes = elemSize * entry.count;
  const dataAbs = totalBytes <= 4 ? entry.entryPos + 8 : base + entry.valueOffsetRaw;
  if (dataAbs < 0 || dataAbs + totalBytes > buf.length) return null;
  const out: number[] = [];
  for (let i = 0; i < entry.count; i++) {
    const off = dataAbs + i * elemSize;
    if (elemSize === 2) {
      out.push(le ? buf.readUInt16LE(off) : buf.readUInt16BE(off));
    } else {
      out.push(le ? buf.readUInt32LE(off) : buf.readUInt32BE(off));
    }
  }
  return out;
}

/**
 * Đọc Sony MakerNotes Tag `0x2027` (`FocusLocation`) từ 64–128KB buffer đầu file `.ARW` / `.JPG`.
 * Trả về `{ u, v }` đã quy đổi theo đúng EXIF `Orientation` (hoặc `null` nếu không có điểm AF hợp lệ).
 */
export function parseSonyFocusPointFromHeader(buf: Buffer, orientationOverride?: number): NormalizedFocusPoint | null {
  try {
    const tiff = findTiffBase(buf);
    if (!tiff) return null;
    const { base, le } = tiff;
    if (base + 8 > buf.length) return null;
    const ifd0Rel = le ? buf.readUInt32LE(base + 4) : buf.readUInt32BE(base + 4);
    const ifd0 = readIfdEntries(buf, base + ifd0Rel, le);
    if (ifd0.length === 0) return null;

    let orientation = orientationOverride ?? 1;
    let exifIfdRel = -1;

    for (const e of ifd0) {
      if (e.tag === 0x0112 && orientationOverride === undefined) {
        const oriVal = le ? buf.readUInt16LE(e.entryPos + 8) : buf.readUInt16BE(e.entryPos + 8);
        if (oriVal >= 1 && oriVal <= 8) orientation = oriVal;
      } else if (e.tag === 0x8769) {
        exifIfdRel = e.valueOffsetRaw;
      }
    }
    if (exifIfdRel <= 0) return null;

    const exifEntries = readIfdEntries(buf, base + exifIfdRel, le);
    const makerNote = exifEntries.find((e) => e.tag === 0x927c);
    if (!makerNote) return null;

    const mnAbs = base + makerNote.valueOffsetRaw;
    if (mnAbs < 0 || mnAbs + 14 > buf.length) return null;

    // Sony MakerNote có thể bắt đầu bằng "SONY DSC \0\0\0" (12 bytes) hoặc trực tiếp là IFD
    const headerAscii = buf.subarray(mnAbs, mnAbs + 9).toString('ascii');
    const mnIfdOffsets = headerAscii.startsWith('SONY ') ? [mnAbs + 12, mnAbs] : [mnAbs, mnAbs + 12];

    for (const ifdOff of mnIfdOffsets) {
      const mnEntries = readIfdEntries(buf, ifdOff, le);
      if (mnEntries.length === 0) continue;
      const focusTag = mnEntries.find((e) => e.tag === 0x2027);
      if (!focusTag) continue;
      const nums = readUintArrayFromEntry(buf, base, focusTag, le);
      if (!nums || nums.length < 4) continue;

      const [sensorW, sensorH, focusX, focusY] = nums;
      if (sensorW < 100 || sensorH < 100) continue;
      if (focusX > sensorW || focusY > sensorH) continue;
      if (focusX === 0 && focusY === 0) continue;

      return applyOrientationToFocusPoint(focusX / sensorW, focusY / sensorH, orientation);
    }

    return null;
  } catch {
    return null;
  }
}
