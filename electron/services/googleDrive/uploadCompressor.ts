import { execFile, spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import exifr from 'exifr';
import { resolveExecutableFfmpeg, resolveSipsBin } from '../../lib/binaries';
import { cancelledError, errorMessage } from '../../lib/errors';
import { ffmpegPath } from '../../lib/thumbnail';
import { IMAGE_EXT_SET, RAW_EXT_SET, VIDEO_EXT_SET } from '../../shared/mediaExtensions';
import type { DriveUploadCompressConfig } from '../../shared/types';

const execFileAsync = promisify(execFile);

const COMPRESS_TEMP_ROOT = path.join(os.tmpdir(), 'tahy-upload-compress');

function isInternalReportOrShotMeta(remoteName: string): boolean {
  return (
    remoteName.startsWith('_00_BACKUP_REPORT') ||
    remoteName.startsWith('_01_FIRST_SHOT_') ||
    remoteName.startsWith('_02_LAST_SHOT_')
  );
}

export function classifyUploadCompressionKind(
  localPath: string,
  remoteName: string,
  cfg?: DriveUploadCompressConfig
): 'image' | 'video' | 'none' {
  if (!cfg || !cfg.enabled) return 'none';
  if (isInternalReportOrShotMeta(remoteName)) return 'none';
  const ext = path.extname(localPath || remoteName).toLowerCase();
  if (!ext || ext === '.xmp' || ext === '.zip' || ext === '.7z' || ext === '.pdf' || ext === '.txt') {
    return 'none';
  }
  if (RAW_EXT_SET.has(ext)) {
    return cfg.convertRawToJpg !== false ? 'image' : 'none';
  }
  if (IMAGE_EXT_SET.has(ext) || ext === '.bmp') {
    return 'image';
  }
  if (cfg.compressVideo && VIDEO_EXT_SET.has(ext)) {
    return 'video';
  }
  return 'none';
}

/** Đọc 128 KB đầu file qua FileHandle đóng tường minh để tránh lỗi GC FileHandle trên Node 26. */
async function readSafeExifOrientation(filePath: string): Promise<number> {
  let fh: fsp.FileHandle | null = null;
  try {
    fh = await fsp.open(filePath, 'r');
    const st = await fh.stat();
    const len = Math.min(st.size, 131072);
    if (len < 16) return 1;
    const buf = Buffer.allocUnsafe(len);
    const { bytesRead } = await fh.read(buf, 0, len, 0);
    await fh.close();
    fh = null;
    const ori = await exifr.orientation(buf.subarray(0, bytesRead)).catch(() => 1);
    return typeof ori === 'number' && ori >= 1 && ori <= 8 ? ori : 1;
  } catch {
    return 1;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

async function readSipsDimensions(filePath: string, signal?: AbortSignal): Promise<{ width: number; height: number }> {
  if (process.platform !== 'darwin') return { width: 0, height: 0 };
  try {
    const { stdout } = await execFileAsync(resolveSipsBin(), ['-g', 'pixelWidth', '-g', 'pixelHeight', filePath], {
      timeout: 12_000,
      signal,
    });
    const wm = stdout.match(/pixelWidth:\s*(\d+)/);
    const hm = stdout.match(/pixelHeight:\s*(\d+)/);
    return {
      width: wm ? Number(wm[1]) || 0 : 0,
      height: hm ? Number(hm[1]) || 0 : 0,
    };
  } catch {
    return { width: 0, height: 0 };
  }
}

async function verifyValidJpegFile(filePath: string): Promise<number> {
  let fh: fsp.FileHandle | null = null;
  try {
    fh = await fsp.open(filePath, 'r');
    const st = await fh.stat();
    if (!st.isFile() || st.size < 256) return 0;
    const head = Buffer.allocUnsafe(3);
    const { bytesRead } = await fh.read(head, 0, 3, 0);
    if (bytesRead < 3 || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) return 0;
    return st.size;
  } catch {
    return 0;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

export interface CompressedUploadArtifact {
  tempPath: string;
  remoteName: string;
  originalBytes: number;
  compressedBytes: number;
}

async function compressImageFile(params: {
  localPath: string;
  remoteName: string;
  tempDir: string;
  itemIndex: number;
  origBytes: number;
  cfg: DriveUploadCompressConfig;
  signal: AbortSignal;
}): Promise<CompressedUploadArtifact> {
  const { localPath, remoteName, tempDir, itemIndex, origBytes, cfg, signal } = params;
  const origExt = path.extname(remoteName);
  const stem = origExt ? remoteName.slice(0, -origExt.length) : remoteName;
  const lowerExt = origExt.toLowerCase();
  const keepJpgExt = lowerExt === '.jpg' || lowerExt === '.jpeg';
  const outRemoteName = keepJpgExt ? remoteName : `${stem}.jpg`;
  const safeStem = stem.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60) || 'img';
  const tempPath = path.join(tempDir, `${itemIndex}_${Date.now()}_${safeStem}.jpg`);

  if (signal.aborted) throw cancelledError();

  const oriBefore = await readSafeExifOrientation(localPath);
  const origDims = await readSipsDimensions(localPath, signal);
  const origLongEdge = Math.max(origDims.width, origDims.height);
  const isRaw = RAW_EXT_SET.has(path.extname(localPath).toLowerCase());

  const runEncodePass = async (quality: number, targetMaxPx: number): Promise<number> => {
    await fsp.unlink(tempPath).catch(() => {});
    if (process.platform === 'darwin') {
      const sipsBin = resolveSipsBin();
      const args: string[] = ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality)];
      // CHỈ truyền -Z khi cạnh dài gốc > targetMaxPx (hoặc file RAW không đọc được pixelWidth trước) để tuyệt đối KHÔNG upscale ảnh nhỏ!
      if (targetMaxPx > 0 && (origLongEdge > targetMaxPx || (isRaw && origLongEdge === 0))) {
        args.push('-Z', String(targetMaxPx));
      }
      args.push(localPath, '--out', tempPath);
      await execFileAsync(sipsBin, args, { timeout: 45_000, signal });

      // Kiểm tra & bảo toàn chiều đứng EXIF ảnh dọc 100% (không bao giờ xoay đúp hoặc nằm ngang)
      if (oriBefore === 6 || oriBefore === 8 || oriBefore === 3) {
        const oriAfter = await readSafeExifOrientation(tempPath);
        const outDims = await readSipsDimensions(tempPath, signal);
        if ((oriBefore === 6 || oriBefore === 8) && oriAfter === 1) {
          const wasStoredLandscape = origDims.width === 0 || origDims.width >= origDims.height;
          const stillStoredLandscape = outDims.width > 0 && outDims.width >= outDims.height;
          if (wasStoredLandscape && stillStoredLandscape) {
            const deg = oriBefore === 6 ? '90' : '270';
            await execFileAsync(sipsBin, ['-r', deg, tempPath], { timeout: 20_000, signal });
          }
        } else if (oriBefore === 3 && oriAfter === 1 && !isRaw) {
          await execFileAsync(sipsBin, ['-r', '180', tempPath], { timeout: 20_000, signal });
        }
      }
      return verifyValidJpegFile(tempPath);
    }

    // Fallback non-macOS qua FFmpeg
    const ff = resolveExecutableFfmpeg(ffmpegPath);
    if (!ff) throw new Error('Không tìm thấy công cụ nén ảnh (sips / ffmpeg).');
    const vf: string[] = [];
    if (oriBefore === 6) vf.push('transpose=1');
    else if (oriBefore === 8) vf.push('transpose=2');
    else if (oriBefore === 3) vf.push('transpose=1,transpose=1');
    if (targetMaxPx > 0) {
      vf.push(`scale='if(gt(iw,ih),min(${targetMaxPx},iw),-2)':'if(gt(iw,ih),-2,min(${targetMaxPx},ih))'`);
    }
    const qScale = quality >= 82 ? 3 : quality >= 72 ? 5 : 8;
    const ffArgs = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      localPath,
      '-vframes',
      '1',
      ...(vf.length ? ['-vf', vf.join(',')] : []),
      '-q:v',
      String(qScale),
      '-y',
      tempPath,
    ];
    await execFileAsync(ff, ffArgs, { timeout: 45_000, signal });
    return verifyValidJpegFile(tempPath);
  };

  try {
    const baseQ = Math.max(40, Math.min(92, Math.round(cfg.photoQuality || 82)));
    const baseMaxPx = Math.max(0, Math.round(cfg.maxPhotoPx || 0));

    let outSize = await runEncodePass(baseQ, baseMaxPx);
    if (outSize <= 0) {
      throw new Error('File ảnh sau khi nén bị rỗng hoặc không đúng định dạng JPEG.');
    }

    // Đảm bảo file nén thực sự nhỏ hơn file gốc (tránh trường hợp ảnh JPEG gốc vốn đã bị nén thấp hơn mức 82%)
    if (outSize >= origBytes && origBytes > 24 * 1024) {
      const lowerQ = Math.max(42, baseQ - 22);
      outSize = await runEncodePass(lowerQ, baseMaxPx);
      if (outSize >= origBytes) {
        const curDims = await readSipsDimensions(tempPath, signal);
        const curLong = Math.max(curDims.width, curDims.height);
        const shrinkPx = curLong > 800 ? Math.round(curLong * 0.82) : Math.max(480, curLong);
        outSize = await runEncodePass(38, shrinkPx);
      }
    }

    if (outSize <= 0) {
      throw new Error('Không tạo được file JPEG nén hợp lệ.');
    }
    if (outSize >= origBytes && origBytes > 24 * 1024) {
      throw new Error(
        `Ảnh "${remoteName}" vốn đã rất nhỏ (${Math.round(origBytes / 1024)} KB) và không thể nén nhỏ hơn nữa.`
      );
    }

    return {
      tempPath,
      remoteName: outRemoteName,
      originalBytes: origBytes,
      compressedBytes: outSize,
    };
  } catch (err) {
    await fsp.unlink(tempPath).catch(() => {});
    if (signal.aborted) throw cancelledError();
    throw new Error(`Lỗi nén ảnh "${remoteName}": ${errorMessage(err)}`);
  }
}

async function compressVideoFile(params: {
  localPath: string;
  remoteName: string;
  tempDir: string;
  itemIndex: number;
  origBytes: number;
  signal: AbortSignal;
}): Promise<CompressedUploadArtifact> {
  const { localPath, remoteName, tempDir, itemIndex, origBytes, signal } = params;
  const ff = resolveExecutableFfmpeg();
  if (!ff) {
    throw new Error(`Không tìm thấy FFmpeg để nén video "${remoteName}".`);
  }
  const origExt = path.extname(remoteName);
  const stem = origExt ? remoteName.slice(0, -origExt.length) : remoteName;
  const outRemoteName = `${stem}.mp4`;
  const safeStem = stem.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60) || 'vid';
  const tempPath = path.join(tempDir, `${itemIndex}_${Date.now()}_${safeStem}.mp4`);

  const runFfmpegVideo = (maxEdge: number, crf: number) =>
    new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(cancelledError());
        return;
      }
      const proc = spawn(
        ff,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          localPath,
          '-vf',
          `scale='if(gt(iw,ih),min(${maxEdge},iw),-2)':'if(gt(iw,ih),-2,min(${maxEdge},ih))'`,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          String(crf),
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          '-y',
          tempPath,
        ],
        { windowsHide: true }
      );
      let stderrTxt = '';
      proc.stderr?.on('data', (d: Buffer) => {
        stderrTxt = (stderrTxt + d.toString('utf8')).slice(-400);
      });
      const onAbort = () => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      };
      signal.addEventListener('abort', onAbort, { once: true });
      proc.on('error', (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      });
      proc.on('close', (code) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) reject(cancelledError());
        else if (code === 0) resolve();
        else reject(new Error(stderrTxt.trim() || `FFmpeg thoát với mã ${code}`));
      });
    });

  try {
    await runFfmpegVideo(1920, 24);
    let st = await fsp.stat(tempPath).catch(() => null);
    if (!st || st.size <= 0) {
      throw new Error('File video sau khi nén bị rỗng.');
    }
    if (st.size >= origBytes && origBytes > 512 * 1024) {
      await fsp.unlink(tempPath).catch(() => {});
      await runFfmpegVideo(1280, 29);
      st = await fsp.stat(tempPath).catch(() => null);
    }
    if (!st || st.size <= 0) {
      throw new Error('Không tạo được file MP4 nén hợp lệ.');
    }
    return {
      tempPath,
      remoteName: outRemoteName,
      originalBytes: origBytes,
      compressedBytes: st.size,
    };
  } catch (err) {
    await fsp.unlink(tempPath).catch(() => {});
    if (signal.aborted) throw cancelledError();
    throw new Error(`Lỗi nén video "${remoteName}": ${errorMessage(err)}`);
  }
}

export async function compressFileForDriveUpload(params: {
  jobId: string;
  itemIndex: number;
  localPath: string;
  remoteName: string;
  origBytes: number;
  cfg: DriveUploadCompressConfig;
  signal: AbortSignal;
}): Promise<CompressedUploadArtifact | null> {
  const kind = classifyUploadCompressionKind(params.localPath, params.remoteName, params.cfg);
  if (kind === 'none') return null;

  const safeJob = params.jobId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const tempDir = path.join(COMPRESS_TEMP_ROOT, safeJob);
  await fsp.mkdir(tempDir, { recursive: true });

  if (kind === 'image') {
    return compressImageFile({
      localPath: params.localPath,
      remoteName: params.remoteName,
      tempDir,
      itemIndex: params.itemIndex,
      origBytes: params.origBytes,
      cfg: params.cfg,
      signal: params.signal,
    });
  }

  return compressVideoFile({
    localPath: params.localPath,
    remoteName: params.remoteName,
    tempDir,
    itemIndex: params.itemIndex,
    origBytes: params.origBytes,
    signal: params.signal,
  });
}

export async function cleanupUploadCompressJobDir(jobId: string): Promise<void> {
  if (!jobId) return;
  const safeJob = jobId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = path.join(COMPRESS_TEMP_ROOT, safeJob);
  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
}

export async function cleanupOrphanUploadCompressDirs(): Promise<void> {
  await fsp.rm(COMPRESS_TEMP_ROOT, { recursive: true, force: true }).catch(() => {});
}
