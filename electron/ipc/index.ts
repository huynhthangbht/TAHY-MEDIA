import type { IpcContext } from './context';
import { registerCullIpc } from './cullIpc';
import { registerDiskIpc } from './diskIpc';
import { registerDriveIpc, stopDriveJobs } from './driveIpc';
import { registerLutIpc, stopLutJobs } from './lutIpc';
import { registerPipelineIpc, stopPipelineJobs } from './pipelineIpc';
import { stopPreventSleepOnQuit } from './powerSave';
import { registerProToolsIpc } from './proToolsIpc';
import { registerRemoteIpc, stopRemoteJobs } from './remoteIpc';
import { registerStudioIpc } from './studioIpc';
import { registerSystemIpc } from './systemIpc';
import { registerTelegramIpc } from './telegramIpc';
import { registerXmpColorSyncIpc } from './xmpColorSyncIpc';
import { stopStudioManager } from '../services/studioManagerService';

export { createIpcContext } from './context';

export function registerIpcHandlers(ctx: IpcContext) {
  registerSystemIpc(ctx);
  registerDiskIpc(ctx);
  registerPipelineIpc(ctx);
  registerDriveIpc(ctx);
  registerCullIpc();
  registerLutIpc(ctx);
  registerTelegramIpc();
  registerRemoteIpc();
  registerProToolsIpc();
  registerStudioIpc();
  registerXmpColorSyncIpc();
}

/** Dừng watcher, hủy copy / đóng gói / upload, tắt Remote & chống Sleep — gọi khi đóng hết cửa sổ. */
export async function shutdownBackgroundJobs() {
  await stopPipelineJobs();
  stopDriveJobs();
  stopLutJobs();
  stopStudioManager();
  await stopRemoteJobs();
  stopPreventSleepOnQuit();
}
