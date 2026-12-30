import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { errorMessage } from '../lib/errors';
import { atomicWriteJson } from '../lib/fsUtils';
import { unlinkQuietly } from '../lib/tempFiles';
import { ffmpegPath } from '../lib/thumbnail';
import { VIDEO_EXT_SET } from '../shared/mediaExtensions';
import type { LutConfig, LutPreviewRequest, LutPreviewResult, LutProxyProgressEvent, LutProxyRequest, LutProxyResult } from '../shared/types';

/**
 * v1.9: Tự áp file LUT (.cube) delog cho Sony S-Log3 / S-Gamut3.Cine.
 * NGUYÊN TẮC AN TOÀN: TUYỆT ĐỐI KHÔNG ghi đè hay bake LUT vào file quay gốc.
 * Chỉ áp LUT lên: (1) Thumbnail xem trước / báo cáo, và (2) Video xuất riêng trong thư mục 00_DELOG.
 */

const SKIP_LUT_DIRS = new Set(['00_delog', '00_proxy', '01_selects', '03_selects', '.framebackup_pack_tmp', 'node_modules']);
/** Bỏ qua file video quá nhỏ (< 4 KB) — thường là file rác AppleDouble `._*` hoặc file hỏng không có moov atom. */
const MIN_VIDEO_BYTES = 4096;

export async function collectVideosRecursive(rootDir: string, depth = 0, maxDepth = 4): Promise<string[]> {
  if (depth > maxDepth) return [];
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    // Bỏ qua file/thư mục ẩn và file rác AppleDouble macOS (`._C0240.MP4`, `.DS_Store`...)
    if (e.name.startsWith('.') || e.name.startsWith('._')) continue;
    const full = path.join(rootDir, e.name);
    if (e.isDirectory()) {
      if (SKIP_LUT_DIRS.has(e.name.toLowerCase())) continue;
      out.push(...(await collectVideosRecursive(full, depth + 1, maxDepth)));
    } else if (e.isFile() && VIDEO_EXT_SET.has(path.extname(e.name).toLowerCase())) {
      const st = await fsp.stat(full).catch(() => null);
      if (st && st.size >= MIN_VIDEO_BYTES) {
        out.push(full);
      }
    }
  }
  return out.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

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
    await atomicWriteJson(configPath, cachedConfig, true).catch(() => {});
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
      if (cancelRequested) reject(new Error('Đã hủy xuất LUT.'));
      else if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `FFmpeg thoát với mã lỗi ${code}`));
    });
  });
}

/**
 * Render hàng loạt Proxy MP4 nhẹ (720p / 1080p) đã áp LUT delog vào thư mục con `00_PROXY`.
 * File quay gốc S-Log3 luôn được giữ nguyên 100%.
 */

/** v1.1: Xuất nhanh 1 cặp ảnh Trước (gốc S-Log3) / Sau (đã áp LUT .cube) để xem thử trước khi xuất hàng loạt. */
export async function previewLutComparison(req: LutPreviewRequest): Promise<LutPreviewResult> {
  if (!ffmpegPath) {
    return { ok: false, error: 'Không tìm thấy ffmpeg-static để tạo ảnh xem trước LUT.' };
  }
  const lutPath = req.lutPath || cachedConfig.lutPath;
  if (!lutPath || !fs.existsSync(lutPath)) {
    return { ok: false, error: 'Chưa chọn file LUT .cube hợp lệ.' };
  }

  let samplePath = req.videoPath || '';
  if (!samplePath && req.sourceDir && fs.existsSync(req.sourceDir)) {
    const vids = await collectVideosRecursive(req.sourceDir);
    if (req.onlySLog3) {
      for (const v of vids) {
        if (await detectSonySLog3FromXml(v)) {
          samplePath = v;
          break;
        }
      }
    }
    if (!samplePath && vids.length > 0) samplePath = vids[0];
  }

  if (!samplePath || !fs.existsSync(samplePath)) {
    return { ok: false, error: 'Không tìm thấy file video nào trong thư mục để xem thử LUT.' };
  }

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tahy-lut-prev-'));
  const beforeFile = path.join(tmpDir, 'before.jpg');
  const afterFile = path.join(tmpDir, 'after.jpg');

  const extractAt = (seekSec: number, filter: string, outFile: string) =>
    new Promise<void>((resolve, reject) => {
      const seekArgs = seekSec > 0 ? ['-ss', String(seekSec)] : [];
      const proc = spawn(
        ffmpegPath!,
        ['-hide_banner', '-loglevel', 'error', ...seekArgs, '-i', samplePath, '-frames:v', '1', '-vf', filter, '-q:v', '3', '-y', outFile],
        { windowsHide: true }
      );
      let stderr = '';
      proc.stderr?.on('data', (c) => { stderr += String(c); });
      proc.on('error', reject);
      proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || `FFmpeg exit ${code}`))));
    });

  // Thử ở giây thứ 1 trước; nếu clip ngắn hơn 1s thì tự lùi về 0s
  const extractOne = async (filter: string, outFile: string) => {
    try {
      await extractAt(1, filter, outFile);
      const st = await fsp.stat(outFile).catch(() => null);
      if (st && st.size > 0) return;
    } catch {
      // fallback về 0s
    }
    await extractAt(0, filter, outFile);
  };

  try {
    await extractOne('scale=960:-2', beforeFile);
    await extractOne(`${buildFfmpegLutFilter(lutPath)},scale=960:-2`, afterFile);
    const [bBuf, aBuf] = await Promise.all([fsp.readFile(beforeFile), fsp.readFile(afterFile)]);
    return {
      ok: true,
      sampleFile: path.basename(samplePath),
      beforeDataUrl: `data:image/jpeg;base64,${bBuf.toString('base64')}`,
      afterDataUrl: `data:image/jpeg;base64,${aBuf.toString('base64')}`,
    };
  } catch (err) {
    return { ok: false, error: `Lỗi tạo ảnh xem trước LUT: ${errorMessage(err)}` };
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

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

  const outDir = req.outputDir || path.join(req.sourceDir, '00_DELOG');
  await fsp.mkdir(outDir, { recursive: true });

  const videos = await collectVideosRecursive(req.sourceDir);

  if (videos.length === 0) {
    return { ok: false, rendered: 0, skipped: 0, failed: 0, outputDir: outDir, error: 'Không có file video nào trong thư mục.' };
  }

  const mode = req.qualityMode || 'original';
  const colorMetaArgs = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
  let rendered = 0;
  let skipped = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let i = 0; i < videos.length; i++) {
    if (cancelRequested) break;
    const videoPath = videos[i];
    const relSubdir = path.dirname(path.relative(req.sourceDir, videoPath));
    const targetSubdir = relSubdir && relSubdir !== '.' ? path.join(outDir, relSubdir) : outDir;
    const baseName = path.basename(videoPath, path.extname(videoPath));
    const outExt = mode === 'prores' ? '.mov' : '.mp4';
    const outPath = path.join(targetSubdir, `${baseName}_delog${outExt}`);
    const tmpPath = path.join(targetSubdir, `${baseName}_delog.tmp${outExt}`);

    if (fs.existsSync(outPath)) {
      skipped++;
      continue;
    }

    // Nếu bật "chỉ clip Sony S-Log3" và clip này không phải S-Log3 => bỏ qua thay vì re-encode vô ích
    const filters: string[] = [];
    if (lutPath) {
      const shouldApply = req.onlySLog3 ? await detectSonySLog3FromXml(videoPath) : true;
      if (!shouldApply) {
        skipped++;
        continue;
      }
      filters.push(buildFfmpegLutFilter(lutPath));
    }
    if (mode === '1080p') filters.push('scale=-2:1080');

    onProgress({
      status: 'running',
      currentFile: path.basename(videoPath),
      done: i,
      total: videos.length,
      percent: Math.round((i / videos.length) * 100),
    });

    await fsp.mkdir(targetSubdir, { recursive: true });
    await unlinkQuietly(tmpPath);

    try {
      const encodeArgs =
        mode === 'prores'
          ? ['-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le', ...colorMetaArgs, '-c:a', 'copy']
          : mode === '1080p'
          ? ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', ...colorMetaArgs, '-c:a', 'copy', '-movflags', '+faststart']
          : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', ...colorMetaArgs, '-c:a', 'copy', '-movflags', '+faststart'];
      const vfArgs = filters.length > 0 ? ['-vf', filters.join(',')] : [];
      // Chỉ map video + audio, tránh lỗi stream rtmd/timecode data của Sony XAVC
      await runFfmpegStream([
        '-i', videoPath,
        '-map', '0:v:0',
        '-map', '0:a?',
        ...vfArgs,
        ...encodeArgs,
        '-y',
        tmpPath,
      ]);
      await fsp.rename(tmpPath, outPath);
      rendered++;
    } catch (err) {
      await unlinkQuietly(tmpPath);
      if (cancelRequested) break;
      failed++;
      errors.push(`${path.basename(videoPath)}: ${errorMessage(err)}`);
    }
  }

  const done = rendered + skipped;
  const ok = !cancelRequested && failed === 0;
  onProgress({
    status: cancelRequested ? 'cancelled' : ok ? 'completed' : 'error',
    currentFile: cancelRequested ? 'Đã hủy xuất LUT.' : ok ? 'Hoàn tất xuất video đã áp LUT (giữ nguyên chất lượng)!' : `Xong với ${failed} file lỗi`,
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
