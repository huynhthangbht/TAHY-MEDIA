import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/** Chuẩn hóa khóa đường dẫn theo đặc tính phân biệt hoa/thường của hệ điều hành (Windows & macOS không phân biệt hoa/thường). */
export function normalizePathKey(p: string): string {
  const abs = path.resolve(p);
  return process.platform === 'win32' || process.platform === 'darwin' ? abs.toLowerCase() : abs;
}

/** So sánh đường dẫn tương đối/tuyệt đối không phân biệt hoa/thường trên Windows & macOS. */
export function samePathCase(p: string): string {
  return process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p;
}

export async function statOrNull(p: string): Promise<fs.Stats | null> {
  try {
    return await fsp.stat(p);
  } catch {
    return null;
  }
}

/** Dung lượng trống của ổ chứa `dir` (dò lên thư mục cha gần nhất đang tồn tại). Trả -1 nếu không đọc được. */
export async function getFreeBytes(dir: string): Promise<number> {
  let current = path.resolve(dir);
  for (;;) {
    try {
      const st = await fsp.statfs(current);
      return Number(st.bavail) * Number(st.bsize);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return -1;
      current = parent;
    }
  }
}

/** Ghi file JSON nguyên tử (ghi file tạm có hậu tố ngẫu nhiên rồi rename) — tránh hỏng file khi 2 luồng ghi đồng thời hoặc mất điện. */
export async function atomicWriteJson(filePath: string, data: unknown, pretty = false): Promise<void> {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const text = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  try {
    await fsp.writeFile(tmp, text, 'utf8');
    await fsp.rename(tmp, filePath);
  } catch (err) {
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
}

/** Ghi file JSON đồng bộ nguyên tử (dùng khi thoát app `before-quit`). */
export function atomicWriteJsonSync(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
    throw err;
  }
}
