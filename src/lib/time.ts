const pad2 = (n: number) => String(n).padStart(2, '0');

/** Ngày hôm nay dạng YYYY-MM-DD theo giờ địa phương máy Mac (KHÔNG dùng toISOString UTC). */
export function getLocalTodayYYYYMMDD(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/** Ngày hôm nay dạng YYYYMMDD viết liền theo giờ địa phương máy Mac. */
export function getLocalTodayCompact(): string {
  return getLocalTodayYYYYMMDD().replace(/-/g, '');
}

/** Ngày hôm nay dạng yyyy-mm-dd (giờ máy). */
export function getTodayDateString(): string {
  return getLocalTodayYYYYMMDD();
}

/** Giờ hiện tại hh:mm:ss cho Live Log. */
export function formatNowClock(): string {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** Định dạng thời lượng đã chạy: 45s, 2p 15s, 1h 05p. */
export function formatElapsedDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours}h ${pad2(mins)}p`;
  return `${mins}p ${pad2(secs)}s`;
}

/** Tính ETA ("Còn ~Xp Ys") từ số byte còn lại và tốc độ MB/s. Trả '' nếu chưa đủ dữ liệu. */
export function formatEta(remainingBytes: number, speedMBs: number): string {
  if (!Number.isFinite(remainingBytes) || !Number.isFinite(speedMBs)) return '';
  if (remainingBytes <= 0 || speedMBs <= 0.05) return '';
  const sec = Math.ceil(remainingBytes / (speedMBs * 1024 * 1024));
  if (sec <= 0 || sec > 7 * 24 * 3600) return '';
  if (sec < 60) return `Còn ~${sec}s`;
  const hours = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  if (hours > 0) return `Còn ~${hours}h ${pad2(mins)}p`;
  return `Còn ~${mins}p ${pad2(remSec)}s`;
}
