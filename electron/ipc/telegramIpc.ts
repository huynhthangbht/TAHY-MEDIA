import { ipcMain } from 'electron';
import { syncTelegramSecretToCloudKv } from '../services/cloudflareCloudService';
import { getTelegramConfig, saveTelegramConfig, sendTelegramMessage } from '../services/telegramService';
import { IPC } from '../shared/ipcChannels';
import type { TelegramConfig } from '../shared/types';

export function registerTelegramIpc() {
  ipcMain.handle(IPC.telegram.getConfig, () => getTelegramConfig());
  ipcMain.handle(IPC.telegram.saveConfig, async (_event, next: Partial<TelegramConfig>) => {
    const saved = await saveTelegramConfig(next);
    void syncTelegramSecretToCloudKv().catch(() => {});
    return saved;
  });
  ipcMain.handle(IPC.telegram.send, async (_event, text: string, override?: Partial<TelegramConfig>) =>
    sendTelegramMessage(String(text || ''), override)
  );
}
