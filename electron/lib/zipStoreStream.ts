import type { Readable, Writable } from 'node:stream';

/**
 * Streaming ZIP writer ở chế độ STORE (compression method = 0, không nén lại chất lượng).
 * - Giữ nguyên 100% từng byte file gốc, 0% CPU nén, không đệm file vào RAM.
 * - Hỗ trợ tên file UTF-8 (flag 0x0800), Data Descriptor (flag 0x0008), và ZIP64 tự động khi vượt 4 GB.
 */

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function updateCrc32(crc: number, buf: Buffer): number {
  let c = crc ^ 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeChunk(dest: Writable, buf: Buffer): Promise<void> {
  if (dest.destroyed || dest.writableEnded) return Promise.resolve();
  if (dest.write(buf)) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onErr = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      dest.off('drain', onDrain);
      dest.off('error', onErr);
      dest.off('close', onClose);
    };
    dest.once('drain', onDrain);
    dest.once('error', onErr);
    dest.once('close', onClose);
  });
}

function toDosTimeDate(ms: number): { dosTime: number; dosDate: number } {
  const d = new Date(ms || Date.now());
  const year = Math.max(1980, d.getFullYear());
  const dosTime = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { dosTime, dosDate };
}

interface CentralEntry {
  nameBuf: Buffer;
  crc32: number;
  size: bigint;
  offset: bigint;
  dosTime: number;
  dosDate: number;
}

export class ZipStoreStreamWriter {
  private readonly dest: Writable;
  private offset = 0n;
  private readonly entries: CentralEntry[] = [];
  private readonly usedNames = new Set<string>();

  constructor(dest: Writable) {
    this.dest = dest;
  }

  private uniqueEntryName(rawName: string): string {
    const clean = (rawName || 'photo.jpg').replace(/[\\/]+/g, '_').replace(/^\.+/, '') || 'photo.jpg';
    if (!this.usedNames.has(clean.toLowerCase())) {
      this.usedNames.add(clean.toLowerCase());
      return clean;
    }
    const dot = clean.lastIndexOf('.');
    const stem = dot > 0 ? clean.slice(0, dot) : clean;
    const ext = dot > 0 ? clean.slice(dot) : '';
    let n = 2;
    while (this.usedNames.has(`${stem}_${n}${ext}`.toLowerCase())) n++;
    const out = `${stem}_${n}${ext}`;
    this.usedNames.add(out.toLowerCase());
    return out;
  }

  async addStream(name: string, stream: Readable, mtimeMs = Date.now()): Promise<void> {
    if (this.dest.destroyed || this.dest.writableEnded) return;
    const entryName = this.uniqueEntryName(name);
    const nameBuf = Buffer.from(entryName, 'utf8');
    const { dosTime, dosDate } = toDosTimeDate(mtimeMs);
    const entryOffset = this.offset;

    // Local File Header (30 bytes + filename), flags = 0x0808 (UTF-8 + Data Descriptor), method = 0 (STORE)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(45, 4); // version needed 4.5 (ZIP64 compatible)
    lfh.writeUInt16LE(0x0808, 6); // UTF-8 + Data Descriptor
    lfh.writeUInt16LE(0, 8); // STORE (no compression)
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(0, 14); // crc32 in descriptor
    lfh.writeUInt32LE(0, 18); // comp size in descriptor
    lfh.writeUInt32LE(0, 22); // uncomp size in descriptor
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len

    await writeChunk(this.dest, lfh);
    await writeChunk(this.dest, nameBuf);
    this.offset += BigInt(lfh.length + nameBuf.length);

    let crc = 0;
    let size = 0n;
    for await (const rawChunk of stream) {
      if (this.dest.destroyed || this.dest.writableEnded) break;
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      if (chunk.length === 0) continue;
      crc = updateCrc32(crc, chunk);
      size += BigInt(chunk.length);
      await writeChunk(this.dest, chunk);
      this.offset += BigInt(chunk.length);
    }

    const useZip64Desc = size >= 0xffffffffn;
    if (useZip64Desc) {
      const dd = Buffer.alloc(24);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc >>> 0, 4);
      dd.writeBigUInt64LE(size, 8);
      dd.writeBigUInt64LE(size, 16);
      await writeChunk(this.dest, dd);
      this.offset += 24n;
    } else {
      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc >>> 0, 4);
      dd.writeUInt32LE(Number(size), 8);
      dd.writeUInt32LE(Number(size), 12);
      await writeChunk(this.dest, dd);
      this.offset += 16n;
    }

    this.entries.push({ nameBuf, crc32: crc >>> 0, size, offset: entryOffset, dosTime, dosDate });
  }

  async finalize(): Promise<void> {
    if (this.dest.destroyed || this.dest.writableEnded) return;
    const cdStart = this.offset;
    let cdSize = 0n;

    for (const e of this.entries) {
      const needZip64Size = e.size >= 0xffffffffn;
      const needZip64Off = e.offset >= 0xffffffffn;
      let extra = Buffer.alloc(0);
      if (needZip64Size || needZip64Off) {
        const fields: Buffer[] = [];
        if (needZip64Size) {
          const b = Buffer.alloc(16);
          b.writeBigUInt64LE(e.size, 0);
          b.writeBigUInt64LE(e.size, 8);
          fields.push(b);
        }
        if (needZip64Off) {
          const b = Buffer.alloc(8);
          b.writeBigUInt64LE(e.offset, 0);
          fields.push(b);
        }
        const payload = Buffer.concat(fields);
        const hdr = Buffer.alloc(4);
        hdr.writeUInt16LE(0x0001, 0);
        hdr.writeUInt16LE(payload.length, 2);
        extra = Buffer.concat([hdr, payload]);
      }

      const cdh = Buffer.alloc(46);
      cdh.writeUInt32LE(0x02014b50, 0);
      cdh.writeUInt16LE(45, 4); // version made by
      cdh.writeUInt16LE(45, 6); // version needed
      cdh.writeUInt16LE(0x0808, 8); // UTF-8 + Data Descriptor
      cdh.writeUInt16LE(0, 10); // STORE
      cdh.writeUInt16LE(e.dosTime, 12);
      cdh.writeUInt16LE(e.dosDate, 14);
      cdh.writeUInt32LE(e.crc32, 16);
      cdh.writeUInt32LE(needZip64Size ? 0xffffffff : Number(e.size), 20);
      cdh.writeUInt32LE(needZip64Size ? 0xffffffff : Number(e.size), 24);
      cdh.writeUInt16LE(e.nameBuf.length, 28);
      cdh.writeUInt16LE(extra.length, 30);
      cdh.writeUInt16LE(0, 32); // comment len
      cdh.writeUInt16LE(0, 34); // disk start
      cdh.writeUInt16LE(0, 36); // internal attrs
      cdh.writeUInt32LE(0, 38); // external attrs
      cdh.writeUInt32LE(needZip64Off ? 0xffffffff : Number(e.offset), 42);

      await writeChunk(this.dest, cdh);
      await writeChunk(this.dest, e.nameBuf);
      if (extra.length) await writeChunk(this.dest, extra);
      const len = BigInt(cdh.length + e.nameBuf.length + extra.length);
      this.offset += len;
      cdSize += len;
    }

    const totalEntries = BigInt(this.entries.length);
    const needZip64Eocd = totalEntries >= 0xffffn || cdSize >= 0xffffffffn || cdStart >= 0xffffffffn;
    if (needZip64Eocd) {
      const zip64EocdOffset = this.offset;
      const z64 = Buffer.alloc(56);
      z64.writeUInt32LE(0x06064b50, 0);
      z64.writeBigUInt64LE(44n, 4);
      z64.writeUInt16LE(45, 12);
      z64.writeUInt16LE(45, 14);
      z64.writeUInt32LE(0, 16);
      z64.writeUInt32LE(0, 20);
      z64.writeBigUInt64LE(totalEntries, 24);
      z64.writeBigUInt64LE(totalEntries, 32);
      z64.writeBigUInt64LE(cdSize, 40);
      z64.writeBigUInt64LE(cdStart, 48);
      await writeChunk(this.dest, z64);

      const loc = Buffer.alloc(20);
      loc.writeUInt32LE(0x07064b50, 0);
      loc.writeUInt32LE(0, 4);
      loc.writeBigUInt64LE(zip64EocdOffset, 8);
      loc.writeUInt32LE(1, 16);
      await writeChunk(this.dest, loc);
    }

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(totalEntries >= 0xffffn ? 0xffff : Number(totalEntries), 8);
    eocd.writeUInt16LE(totalEntries >= 0xffffn ? 0xffff : Number(totalEntries), 10);
    eocd.writeUInt32LE(cdSize >= 0xffffffffn ? 0xffffffff : Number(cdSize), 12);
    eocd.writeUInt32LE(cdStart >= 0xffffffffn ? 0xffffffff : Number(cdStart), 16);
    eocd.writeUInt16LE(0, 20);
    await writeChunk(this.dest, eocd);
    this.dest.end();
  }
}
