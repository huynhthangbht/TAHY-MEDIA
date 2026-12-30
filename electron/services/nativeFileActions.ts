import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app, clipboard, nativeImage, type WebContents } from 'electron';

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Mở rộng danh sách file (lọc file tồn tại + tự kèm sidecar .xmp cùng tên gốc nếu có). */
export function expandExistingFilesWithXmp(filePaths: string[], includeXmp = true): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of filePaths || []) {
    const p = String(raw || '').trim();
    if (!p || seen.has(p) || !fs.existsSync(p)) continue;
    seen.add(p);
    out.push(p);
    if (includeXmp) {
      const ext = path.extname(p).toLowerCase();
      if (ext && ext !== '.xmp') {
        const xmp = p.slice(0, -ext.length) + '.xmp';
        if (!seen.has(xmp) && fs.existsSync(xmp)) {
          seen.add(xmp);
          out.push(xmp);
        }
      }
    }
  }
  return out;
}

/**
 * Copy danh sách file THẬT vào Clipboard macOS (`NSFilenamesPboardType` plist)
 * để dán thẳng nguyên đống file thật vào Finder / Desktop bằng Cmd+V.
 */
export function copyRealFilesToClipboard(filePaths: string[]): { ok: boolean; count: number; error?: string } {
  const files = expandExistingFilesWithXmp(filePaths, true);
  if (files.length === 0) return { ok: false, count: 0, error: 'Không có file hợp lệ để copy.' };
  try {
    if (process.platform === 'darwin') {
      const itemsXml = files.map((f) => `  <string>${xmlEscape(f)}</string>`).join('\n');
      const plist =
        `<?xml version="1.0" encoding="UTF-8"?>\n` +
        `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n` +
        `<plist version="1.0">\n<array>\n${itemsXml}\n</array>\n</plist>\n`;
      clipboard.clear();
      clipboard.writeBuffer('NSFilenamesPboardType', Buffer.from(plist, 'utf8'));
      return { ok: true, count: files.length };
    }
    clipboard.writeText(files.join('\n'));
    return { ok: true, count: files.length };
  } catch (err) {
    return { ok: false, count: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Kéo thả trực tiếp 1 hoặc nhiều file thật từ TAHY MEDIA ra Adobe Lightroom / Photoshop / Finder.
 */
export function startNativeFilesDrag(webContents: WebContents, filePaths: string[]) {
  const files = expandExistingFilesWithXmp(filePaths, true);
  if (files.length === 0) return;

  const iconCandidates = [
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(__dirname, '../../build/icon.png'),
    path.join(process.resourcesPath || '', 'icon.png'),
  ];
  let icon = nativeImage.createEmpty();
  for (const cand of iconCandidates) {
    if (fs.existsSync(cand)) {
      const img = nativeImage.createFromPath(cand);
      if (!img.isEmpty()) {
        icon = img.resize({ width: 42, height: 42 });
        break;
      }
    }
  }
  webContents.startDrag({
    file: files[0],
    files,
    icon,
  });
}

/** Tự động quét đúng bundle Adobe Lightroom Classic hoặc Adobe Photoshop đang cài trong /Applications (không hardcode năm). */
function findAdobeAppBundle(kind: 'lightroom' | 'photoshop'): string | null {
  const appsDir = '/Applications';
  if (!fs.existsSync(appsDir)) return null;
  try {
    const entries = fs.readdirSync(appsDir);
    if (kind === 'lightroom') {
      const dirs = entries
        .filter((n) => /^Adobe Lightroom Classic/i.test(n) || /^Adobe Lightroom/i.test(n))
        .sort()
        .reverse();
      for (const d of dirs) {
        const full = path.join(appsDir, d);
        if (d.endsWith('.app')) return full;
        if (fs.statSync(full).isDirectory()) {
          const inner = fs.readdirSync(full).find((x) => x.endsWith('.app'));
          if (inner) return path.join(full, inner);
        }
      }
      return 'Adobe Lightroom Classic';
    } else {
      const dirs = entries
        .filter((n) => /^Adobe Photoshop/i.test(n))
        .sort()
        .reverse();
      for (const d of dirs) {
        const full = path.join(appsDir, d);
        if (d.endsWith('.app')) return full;
        if (fs.statSync(full).isDirectory()) {
          const inner = fs.readdirSync(full).find((x) => x.endsWith('.app'));
          if (inner) return path.join(full, inner);
        }
      }
      return 'Adobe Photoshop';
    }
  } catch {
    return kind === 'lightroom' ? 'Adobe Lightroom Classic' : 'Adobe Photoshop';
  }
}

/** Mở 1 ảnh hoặc cả nhóm ảnh đã lọc thẳng vào Adobe Lightroom Classic hoặc Photoshop. */
export async function openFilesInAdobeApp(
  filePaths: string[],
  appKind: 'lightroom' | 'photoshop'
): Promise<{ ok: boolean; appName?: string; count: number; error?: string }> {
  // Lightroom / Photoshop tự đọc sidecar .xmp cùng tên nên chỉ truyền file ảnh chính
  const files = expandExistingFilesWithXmp(filePaths, false);
  if (files.length === 0) return { ok: false, count: 0, error: 'Chưa có file ảnh hợp lệ để mở.' };
  const bundle = findAdobeAppBundle(appKind);
  if (!bundle) {
    return { ok: false, count: 0, error: `Không tìm thấy ${appKind === 'lightroom' ? 'Adobe Lightroom Classic' : 'Adobe Photoshop'} trong /Applications.` };
  }
  return new Promise((resolve) => {
    execFile('open', ['-a', bundle, ...files], (err) => {
      if (err) {
        resolve({
          ok: false,
          count: 0,
          error: `Không mở được ${path.basename(bundle)}: ${err.message}`,
        });
      } else {
        resolve({
          ok: true,
          appName: path.basename(bundle, '.app'),
          count: files.length,
        });
      }
    });
  });
}
