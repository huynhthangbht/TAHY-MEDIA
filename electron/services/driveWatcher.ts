import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import type { DriveInfo } from '../shared/types';
import { listSystemDrives } from './diskService';

/**
 * v2.5.18: Tự nhận thẻ nhớ / ổ cứng gắn ngoài theo thời gian thực:
 * - macOS: fs.watch('/Volumes') tức thì + polling nhẹ 1.5s chống bỏ sót sự kiện mount/unmount.
 * - Windows: polling nhẹ 1.5s qua ký tự ổ A–Z.
 */
const POLL_MS = 1_500;

let timer: NodeJS.Timeout | null = null;
let volWatcher: fsSync.FSWatcher | null = null;
let watchDebounce: NodeJS.Timeout | null = null;
let lastSig: string | null = null;
let busy = false;

async function signature(): Promise<string> {
  if (process.platform === 'win32') {
    const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    const present = await Promise.all(
      letters.map(async (l) => {
        try {
          await fs.access(`${l}:\\`);
          return l;
        } catch {
          return '';
        }
      })
    );
    return present.filter(Boolean).join('');
  }
  try {
    return (await fs.readdir('/Volumes')).sort().join('|');
  } catch {
    return '';
  }
}

export function startDriveWatcher(onChange: (drives: DriveInfo[]) => void) {
  stopDriveWatcher();
  lastSig = null;

  const checkNow = async () => {
    if (busy || lastSig === null) return;
    busy = true;
    try {
      const sig = await signature();
      if (sig !== lastSig) {
        lastSig = sig;
        onChange(await listSystemDrives());
      }
    } catch {
      // bỏ qua, thử lại lượt sau
    } finally {
      busy = false;
    }
  };

  void signature().then((s) => {
    if (lastSig === null) lastSig = s;
  });

  if (process.platform === 'darwin') {
    try {
      volWatcher = fsSync.watch('/Volumes', () => {
        if (watchDebounce) clearTimeout(watchDebounce);
        watchDebounce = setTimeout(() => {
          void checkNow();
        }, 350);
      });
      volWatcher.on('error', () => {
        // Fallback sang polling
      });
    } catch {
      // Fallback sang polling
    }
  }

  timer = setInterval(() => {
    void checkNow();
  }, POLL_MS);
}

export function stopDriveWatcher() {
  if (timer) clearInterval(timer);
  timer = null;
  if (watchDebounce) clearTimeout(watchDebounce);
  watchDebounce = null;
  if (volWatcher) {
    try {
      volWatcher.close();
    } catch {
      // ignore
    }
    volWatcher = null;
  }
}
