import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { atomicWriteJson } from './fsUtils';

/**
 * Bọc lưu trữ bí mật (OAuth token, Telegram bot token) bằng Electron `safeStorage`
 * (Keychain trên macOS / DPAPI trên Windows).
 * - Tương thích ngược 100%: đọc được cả file JSON thuần từ bản cũ (không bắt đăng nhập lại)
 *   và tự mã hóa lại khi lưu lần tiếp theo.
 * - Giữ nguyên tên file cũ (`google-oauth-token*.json`, `telegram-config.json`).
 * - Khi chạy unit test (không có Electron app), tự fallback an toàn sang JSON thường.
 */

interface EncryptedEnvelope {
  __tahyEncrypted: 1;
  data: string; // base64 của Buffer từ safeStorage.encryptString
}

interface SafeStorageLike {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}

function getSafeStorage(): SafeStorageLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { safeStorage?: SafeStorageLike };
    const ss = electron?.safeStorage;
    if (ss && typeof ss.isEncryptionAvailable === 'function' && ss.isEncryptionAvailable()) {
      return ss;
    }
  } catch {
    // Môi trường test / Node thuần không có Electron
  }
  return null;
}

function decodeContent<T>(raw: string): T | null {
  try {
    const parsed = JSON.parse(raw) as Partial<EncryptedEnvelope> & Record<string, unknown>;
    if (parsed && parsed.__tahyEncrypted === 1 && typeof parsed.data === 'string') {
      const ss = getSafeStorage();
      if (!ss) return null;
      const decrypted = ss.decryptString(Buffer.from(parsed.data, 'base64'));
      return JSON.parse(decrypted) as T;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

export async function readSecretJson<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fsp.readFile(filePath, 'utf8');
    return decodeContent<T>(raw);
  } catch {
    return null;
  }
}

export function readSecretJsonSync<T>(filePath: string): T | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return decodeContent<T>(raw);
  } catch {
    return null;
  }
}

export async function writeSecretJson(filePath: string, value: unknown): Promise<void> {
  const ss = getSafeStorage();
  if (ss) {
    const encrypted = ss.encryptString(JSON.stringify(value));
    const envelope: EncryptedEnvelope = {
      __tahyEncrypted: 1,
      data: encrypted.toString('base64'),
    };
    await atomicWriteJson(filePath, envelope, true);
    return;
  }
  await atomicWriteJson(filePath, value, true);
}
