import fs from 'node:fs';

/**
 * Binary đóng gói kèm app (ffmpeg-static, 7zip-bin) nằm trong app.asar.unpacked khi build.
 * Đổi đường dẫn app.asar -> app.asar.unpacked để spawn được, và đảm bảo quyền thực thi (+x) trên macOS/Linux.
 */
export function resolveUnpackedBinary(binaryPath: string): string;
export function resolveUnpackedBinary(binaryPath: string | null | undefined): string | null;
export function resolveUnpackedBinary(binaryPath: string | null | undefined): string | null {
  if (!binaryPath) return null;
  const resolved = binaryPath.replace(/app\.asar(?!\.unpacked)/, 'app.asar.unpacked');
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(resolved, 0o755);
    } catch {
      // Bỏ qua nếu hệ thống file chỉ đọc hoặc file không tồn tại
    }
  }
  return resolved;
}

/** Tự dò đường dẫn thực thi `ffmpeg` an toàn trên cả dev lẫn macOS `.app` đóng gói (unpacked -> Homebrew -> /usr/local -> /usr/bin). */
export function resolveExecutableFfmpeg(bundledPath?: string | null): string | null {
  const candidates = [
    bundledPath ? resolveUnpackedBinary(bundledPath) : '',
    bundledPath || '',
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    '/usr/bin/ffmpeg',
  ].filter(Boolean);
  for (const cand of candidates) {
    try {
      if (fs.existsSync(cand)) return cand;
    } catch {
      // ignore
    }
  }
  return null;
}

/** Đường dẫn tuyệt đối tới `sips` trên macOS (tránh lỗi thiếu PATH trong môi trường `.app`). */
export function resolveSipsBin(): string {
  if (process.platform !== 'darwin') return 'sips';
  return fs.existsSync('/usr/bin/sips') ? '/usr/bin/sips' : 'sips';
}
