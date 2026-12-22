import { ipcMain } from 'electron';
import {
  copyCullSelects,
  getCullPreview,
  saveCullMetadata,
  scanFolderForCulling,
} from '../services/cullingService';
import { IPC } from '../shared/ipcChannels';
import type { CullCopySelectsRequest, CullPreviewRequest, CullSaveXmpRequest } from '../shared/types';

/** v1.8: Lọc ảnh RAW siêu nhẹ & xuất sidecar .xmp cho Lightroom. */
export function registerCullIpc() {
  ipcMain.handle(IPC.cull.scan, async (_event, dirPath: string) => scanFolderForCulling(String(dirPath || '')));
  ipcMain.handle(IPC.cull.preview, async (_event, req: CullPreviewRequest) => getCullPreview(req));
  ipcMain.handle(IPC.cull.saveMeta, async (_event, req: CullSaveXmpRequest) => saveCullMetadata(req));
  ipcMain.handle(IPC.cull.copySelects, async (_event, req: CullCopySelectsRequest) => copyCullSelects(req));
}
