import fsp from 'node:fs/promises';
import path from 'node:path';

/**
 * v1.3.0: Kiểm tra nhanh sức khỏe file media trên thẻ nhớ / ổ nguồn.
 * - Phát hiện file 0 byte hoặc < 1 KB.
 * - Với MP4/MOV: chỉ đọc 64 KB đầu + 64 KB cuối để kiểm tra box `ftyp` và `moov`
 *   (cực nhanh, không đọc toàn bộ file hàng GB).
 */

const HEALTH_MEDIA_EXTS = new Set([
  '.arw', '.cr2', '.cr3', '.nef', '.dng', '.raf', '.rw2',
  '.jpg', '.jpeg', '.png',
  '.mp4', '.mov', '.mxf',
]);

const QUICKTIME_CHECK_EXTS = new Set(['.mp4', '.mov']);
const MIN_VALID_MEDIA_BYTES = 1024;
const PROBE_CHUNK_BYTES = 64 * 1024;

const FTYP = Buffer.from('ftyp', 'ascii');
const MOOV = Buffer.from('moov', 'ascii');

export interface MediaHealthResult {
  isCorrupt: boolean;
  corruptReason?: string;
}

export async function checkMediaHealth(fullPath: string, sizeBytes: number): Promise<MediaHealthResult> {
  const ext = path.extname(fullPath).toLowerCase();
  if (!HEALTH_MEDIA_EXTS.has(ext)) {
    return { isCorrupt: false };
  }

  if (sizeBytes === 0) {
    return { isCorrupt: true, corruptReason: 'File rỗng (0 byte)' };
  }
  if (sizeBytes < MIN_VALID_MEDIA_BYTES) {
    return { isCorrupt: true, corruptReason: `File quá nhỏ bất thường (${sizeBytes} byte)` };
  }

  if (!QUICKTIME_CHECK_EXTS.has(ext)) {
    return { isCorrupt: false };
  }

  let fh: fsp.FileHandle | null = null;
  try {
    fh = await fsp.open(fullPath, 'r');
    const headLen = Math.min(PROBE_CHUNK_BYTES, sizeBytes);
    const headBuf = Buffer.alloc(headLen);
    await fh.read(headBuf, 0, headLen, 0);

    const hasFtyp = headBuf.indexOf(FTYP) !== -1;
    if (!hasFtyp) {
      return { isCorrupt: true, corruptReason: 'Thiếu header ftyp (file video hỏng)' };
    }

    let hasMoov = headBuf.indexOf(MOOV) !== -1;
    if (!hasMoov && sizeBytes > PROBE_CHUNK_BYTES) {
      const tailLen = Math.min(PROBE_CHUNK_BYTES, sizeBytes);
      const tailBuf = Buffer.alloc(tailLen);
      await fh.read(tailBuf, 0, tailLen, sizeBytes - tailLen);
      hasMoov = tailBuf.indexOf(MOOV) !== -1;
    }

    if (!hasMoov) {
      return { isCorrupt: true, corruptReason: 'Thiếu moov atom (clip quay chưa đóng / bị ngắt điện)' };
    }
    return { isCorrupt: false };
  } catch {
    return { isCorrupt: false };
  } finally {
    await fh?.close().catch(() => {});
  }
}
