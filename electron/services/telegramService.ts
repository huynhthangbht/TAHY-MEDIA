import path from 'node:path';
import { errorMessage } from '../lib/errors';
import { readSecretJsonSync, writeSecretJson } from '../lib/secretStorage';
import type { TelegramConfig, TelegramSendResult } from '../shared/types';

let configPath = '';
let cached: TelegramConfig = {
  enabled: false,
  botToken: '',
  chatId: '',
};

export function initTelegramService(userDataDir: string) {
  configPath = path.join(userDataDir, 'telegram-config.json');
  const parsed = readSecretJsonSync<Partial<TelegramConfig>>(configPath);
  if (parsed) {
    cached = {
      enabled: Boolean(parsed.enabled),
      botToken: typeof parsed.botToken === 'string' ? parsed.botToken : '',
      chatId: typeof parsed.chatId === 'string' ? parsed.chatId : '',
    };
  }
}

export function getTelegramConfig(): TelegramConfig {
  return { ...cached };
}

export async function saveTelegramConfig(next: Partial<TelegramConfig>): Promise<TelegramConfig> {
  cached = {
    enabled: next.enabled !== undefined ? Boolean(next.enabled) : cached.enabled,
    botToken: typeof next.botToken === 'string' ? next.botToken.trim() : cached.botToken,
    chatId: typeof next.chatId === 'string' ? next.chatId.trim() : cached.chatId,
  };
  if (configPath) {
    await writeSecretJson(configPath, cached).catch(() => {});
  }
  return getTelegramConfig();
}

export async function sendTelegramMessage(text: string, override?: Partial<TelegramConfig>): Promise<TelegramSendResult> {
  const isManualTest = override !== undefined;
  if (!isManualTest && !cached.enabled) {
    return { ok: false, error: 'Thông báo Telegram đang tắt.' };
  }
  const token = (override?.botToken ?? cached.botToken).trim();
  const chatId = (override?.chatId ?? cached.chatId).trim();
  if (!token || !chatId) {
    return { ok: false, error: 'Chưa nhập Bot Token hoặc Chat ID Telegram.' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: String(text || '').slice(0, 4000),
        disable_web_page_preview: false,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, error: `Telegram lỗi (${res.status}): ${body.slice(0, 180)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

export interface DriveTelegramReportPayload {
  status: 'success' | 'partial' | 'failed';
  taskLabel: string;
  origin: 'desktop' | 'mobile';
  sourceText: string;
  destText: string;
  destLink?: string;
  filesSuccess: number;
  filesSkipped?: number;
  filesFailed?: number;
  filesTotal: number;
  bytesTransferred?: number;
  durationMs?: number;
  errors?: string[];
}

function formatBytesTelegram(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function formatDurationTelegram(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '1s';
  const totalSec = Math.max(1, Math.round(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}g ${m}p ${s}s`;
  if (m > 0) return `${m}p ${s}s`;
  return `${s}s`;
}

/**
 * Helper dùng chung ở Electron Main Process gửi báo cáo Telegram chi tiết cho 100% tác vụ Google Drive.
 * Nếu người dùng chưa bật Telegram hoặc thiếu cấu hình thì bỏ qua nhẹ nhàng, không bao giờ làm lỗi tác vụ chính.
 */
export async function sendDriveTelegramReport(payload: DriveTelegramReportPayload): Promise<TelegramSendResult> {
  if (!cached.enabled || !cached.botToken.trim() || !cached.chatId.trim()) {
    return { ok: false, error: 'Telegram chưa bật' };
  }
  try {
    const statusHead =
      payload.status === 'success'
        ? '✅ HOÀN TẤT'
        : payload.status === 'partial'
          ? '⚠️ XONG (CÓ LỖI)'
          : '❌ THẤT BẠI';
    const originTag = payload.origin === 'mobile' ? '📱 Mobile Remote' : '💻 Máy Mac';
    const skipped = Math.max(0, payload.filesSkipped || 0);
    const failed = Math.max(0, payload.filesFailed || 0);
    const success = Math.max(0, payload.filesSuccess || 0);
    const total = Math.max(payload.filesTotal || 0, success + skipped + failed);

    const lines: string[] = [
      `${statusHead} — ${payload.taskLabel} (${originTag})`,
      `📤 Từ: ${payload.sourceText || '(không rõ)'}`,
      `📥 Đến: ${payload.destText || '(không rõ)'}`,
    ];
    if (payload.destLink && /^https?:\/\//i.test(payload.destLink)) {
      lines.push(`🔗 Mở thư mục: ${payload.destLink}`);
    }
    lines.push(
      `📊 Kết quả: ${success} thành công · ${skipped} bỏ qua (Smart Skip) · ${failed} lỗi (Tổng ${total} file)`
    );

    const metrics: string[] = [];
    if (payload.bytesTransferred && payload.bytesTransferred > 0) {
      metrics.push(`💾 ${formatBytesTelegram(payload.bytesTransferred)}`);
    }
    if (payload.durationMs && payload.durationMs > 0) {
      metrics.push(`⏱ ${formatDurationTelegram(payload.durationMs)}`);
      if (payload.bytesTransferred && payload.bytesTransferred > 0 && payload.durationMs >= 500) {
        const mbps = payload.bytesTransferred / (1024 * 1024) / (payload.durationMs / 1000);
        if (mbps >= 0.1) metrics.push(`⚡ ${mbps.toFixed(1)} MB/s`);
      }
    }
    if (metrics.length > 0) lines.push(metrics.join(' · '));

    const cleanErrors = (payload.errors || []).map((e) => String(e || '').trim()).filter(Boolean);
    if (cleanErrors.length > 0) {
      lines.push('⚠️ Chi tiết lỗi:');
      const shown = cleanErrors.slice(0, 5);
      for (const err of shown) {
        lines.push(`• ${err.slice(0, 180)}`);
      }
      if (cleanErrors.length > 5) {
        lines.push(`... cùng ${cleanErrors.length - 5} lỗi khác`);
      }
    }

    return await sendTelegramMessage(lines.join('\n'));
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}
