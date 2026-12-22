import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ffmpegPath } from '../lib/thumbnail';
import type { LutConfig, LutProxyProgressEvent, LutProxyRequest, LutProxyResult } from '../shared/types';

/**
 * v1.9: Tự áp file LUT (.cube) delog cho Sony S-Log3 / S-Gamut3.Cine.
 * NGUYÊN TẮC AN TOÀN: TUYỆT ĐỐI KHÔNG ghi đè hay bake LUT vào file quay gốc.
 * Chỉ áp LUT lên: (1) Thumbnail xem trước / báo cáo, và (2) Proxy MP4 nhẹ (00_PROXY).
 */

const VIDEO_EXT = new Set(['mp4', 'mov', 'm4v', 'mxf', 'mts', 'm2ts', 'avi', 'mkv']);

let configPath = '';
let cachedConfig: LutConfig = {
  enabled: false,
  lutPath: '',
  lutName: '',
  autoDetectSonyLog: true,
};
let activeProc: ChildProcess | null = null;
let cancelRequested = false;

export function initLutService(userDataDir: string) {
  configPath = path.join(userDataDir, 'lut-config.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<LutConfig>;
    cachedConfig = {
      enabled: Boolean(parsed.enabled),
      lutPath: typeof parsed.lutPath === 'string' ? parsed.lutPath : '',
      lutName: typeof parsed.lutName === 'string' ? parsed.lutName : '',
      autoDetectSonyLog: parsed.autoDetectSonyLog !== false,
    };
  } catch {
    // Chưa có cấu hình LUT => giữ mặc định tắt
  }
}

export function getLutConfig(): LutConfig {
  return { ...cachedConfig };
}

export async function saveLutConfig(next: Partial<LutConfig>): Promise<LutConfig> {
  const lutPath = typeof next.lutPath === 'string' ? next.lutPath : cachedConfig.lutPath;
  const lutName = lutPath ? path.basename(lutPath) : '';
  cachedConfig = {
    enabled: next.enabled !== undefined ? Boolean(next.enabled) : cachedConfig.enabled,
    lutPath,
    lutName: next.lutName ?? lutName,
    autoDetectSonyLog: next.autoDetectSonyLog !== undefined ? Boolean(next.autoDetectSonyLog) : cachedConfig.autoDetectSonyLog,
  };
  if (configPath) {
    await fsp.mkdir(path.dirname(configPath), { recursive: true });
    await fsp.writeFile(configPath, JSON.stringify(cachedConfig, null, 2), 'utf8').catch(() => {});
  }
  return getLutConfig();
}

/** Escape đường dẫn file .cube cho bộ lọc `lut3d` của FFmpeg (tương thích cả Windows C:\... lẫn macOS). */
export function buildFfmpegLutFilter(lutPath: string): string {
  const normalized = lutPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
  return `lut3d=file='${normalized}'`;
}

/**
 * Tự nhận diện clip Sony S-Log3 / S-Gamut3.Cine bằng cách đọc file XML sidecar kế bên (vd. C0001M01.XML).
 * Trả về true nếu thấy dấu hiệu S-Log3 / S-Gamut3.Cine trong metadata XML.
 */
export async function detectSonySLog3FromXml(videoPath: string): Promise<boolean> {
  const dir = path.dirname(videoPath);
  const stem = path.basename(videoPath, path.extname(videoPath));
  const candidates = [
    path.join(dir, `${stem}M01.XML`),
    path.join(dir, `${stem}M01.xml`),
    path.join(dir, `${stem}.XML`),
    path.join(dir, `${stem}.xml`),
  ];

  for (const xmlPath of candidates) {
    try {
      const content = await fsp.readFile(xmlPath, 'utf8');
      if (/s-?log3|sgamut3\.?cine|s-?gamut3\.?cine/i.test(content)) {
        return true;
      }
    } catch {
      // Không có file XML này => thử tên kế tiếp
    }
  }
  return false;
}

/** Trả về chuỗi filter lut3d nếu cấu hình đang bật và clip hợp lệ (tự bỏ qua clip Rec.709 nếu bật autoDetect). */
export async function resolveLutFilterForVideo(videoPath: string): Promise<string | null> {
  if (!cachedConfig.enabled || !cachedConfig.lutPath || !fs.existsSync(cachedConfig.lutPath)) {
    return null;
  }
  if (cachedConfig.autoDetectSonyLog) {
    const isSLog3 = await detectSonySLog3FromXml(videoPath);
    if (!isSLog3) return null;
  }
  return buildFfmpegLutFilter(cachedConfig.lutPath);
}

export function cancelLutProxy(): boolean {
  cancelRequested = true;
  if (activeProc) {
    activeProc.kill('SIGTERM');
    activeProc = null;
    return true;
  }
  return false;
}

function runFfmpegStream(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) {
      reject(new Error('Không tìm thấy ffmpeg-static để tạo Proxy delog.'));
      return;
    }
    const proc = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', ...args], { windowsHide: true });
    activeProc = proc;
    let stderr = '';
    proc.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    proc.on('error', (err) => {
      activeProc = null;
      reject(err);
    });
    proc.on('close', (code) => {
      activeProc = null;
      if (cancelRequested) reject(new Error('Đã hủy tạo Proxy delog.'));
      else if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `FFmpeg thoát với mã lỗi ${code}`));
    });
  });
}

/**
 * Render hàng loạt Proxy MP4 nhẹ (720p / 1080p) đã áp LUT delog vào thư mục con `00_PROXY`.
 * File quay gốc S-Log3 luôn được giữ nguyên 100%.
 */
export async function renderDelogProxies(
  req: LutProxyRequest,
  onProgress: (ev: LutProxyProgressEvent) => void
): Promise<LutProxyResult> {
  cancelRequested = false;
  if (!req.sourceDir || !fs.existsSync(req.sourceDir)) {
    return { ok: false, rendered: 0, skipped: 0, failed: 0, outputDir: '', error: 'Thư mục nguồn không tồn tại.' };
  }
  const lutPath = req.lutPath || cachedConfig.lutPath;
  if (lutPath && !fs.existsSync(lutPath)) {
    return { ok: false, rendered: 0, skipped: 0, failed: 0, outputDir: '', error: 'Không tìm thấy file LUT .cube đã chọn.' };
  }

  const outDir = req.outputDir || path.join(req.sourceDir, '00_PROXY');
  await fsp.mkdir(outDir, { recursive: true });

  const entries = await fsp.readdir(req.sourceDir, { withFileTypes: true });
  const videos = entries
    .filter((e) => e.isFile() && VIDEO_EXT.has(path.extname(e.name).slice(1).toLowerCase()))
    .map((e) => path.join(req.sourceDir, e.name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  if (videos.length === 0) {
    return { ok: false, rendered: 0, skipped: 0, failed: 0, outputDir: outDir, error: 'Không có file video nào trong thư mục.' };
  }

  const targetHeight = req.resolution === '1080p' ? 1080 : 720;
  let rendered = 0;
  let skipped = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let i = 0; i < videos.length; i++) {
    if (cancelRequested) break;
    const videoPath = videos[i];
    const baseName = path.basename(videoPath, path.extname(videoPath));
    const outPath = path.join(outDir, `${baseName}_proxy.mp4`);

    if (fs.existsSync(outPath)) {
      skipped++;
      continue;
    }

    onProgress({
      status: 'running',
      currentFile: path.basename(videoPath),
      done: i,
      total: videos.length,
      percent: Math.round((i / videos.length) * 100),
    });

    const filters: string[] = [];
    let appliedLut = false;
    if (lutPath) {
      const shouldApply = req.onlySLog3 ? await detectSonySLog3FromXml(videoPath) : true;
      if (shouldApply) {
        filters.push(buildFfmpegLutFilter(lutPath));
        appliedLut = true;
      }
    }
    filters.push(`scale=-2:${targetHeight}`);

    try {
      await runFfmpegStream([
        '-i', videoPath,
        '-vf', filters.join(','),
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '24',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-movflags', '+faststart',
        '-y',
        outPath,
      ]);
      rendered++;
    } catch (err) {
      if (cancelRequested) break;
      failed++;
      errors.push(`${path.basename(videoPath)}: ${err instanceof Error ? err.message : String(err)}`);
    }
    void appliedLut;
  }

  const done = rendered + skipped;
  const ok = !cancelRequested && failed === 0;
  onProgress({
    status: cancelRequested ? 'cancelled' : ok ? 'completed' : 'error',
    currentFile: cancelRequested ? 'Đã hủy tạo Proxy.' : ok ? 'Hoàn tất tạo Proxy delog!' : `Xong với ${failed} file lỗi`,
    done,
    total: videos.length,
    percent: cancelRequested ? 0 : 100,
    error: errors[0],
  });

  return {
    ok,
    rendered,
    skipped,
    failed,
    outputDir: outDir,
    error: errors[0],
  };
}
