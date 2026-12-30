import { ipcMain } from 'electron';
import {
  addDeliveryLog,
  checkDeadlinesAndNotifyTelegram,
  compressShowArchive,
  deleteStudioShow,
  exportDeliveryCsv,
  indexDriveIntoCatalog,
  listCardHealthLogs,
  listDeliveryLogs,
  listOfflineCatalog,
  listStudioShows,
  recordCardHealth,
  scanSmartClean,
  searchOfflineCatalog,
  upsertStudioShow,
} from '../services/studioManagerService';
import { IPC } from '../shared/ipcChannels';
import type { CardHealthRecord, DeliveryLogRecord, StudioShowRecord } from '../shared/types';

export function registerStudioIpc() {
  ipcMain.handle(IPC.studio.listShows, () => listStudioShows());
  ipcMain.handle(IPC.studio.upsertShow, (_ev, input: Partial<StudioShowRecord> & { name: string }) =>
    upsertStudioShow(input)
  );
  ipcMain.handle(IPC.studio.deleteShow, (_ev, id: string) => deleteStudioShow(id));
  ipcMain.handle(IPC.studio.checkDeadlines, () => checkDeadlinesAndNotifyTelegram());
  ipcMain.handle(IPC.studio.listCardHealth, () => listCardHealthLogs());
  ipcMain.handle(IPC.studio.recordCardHealth, (_ev, entry: Omit<CardHealthRecord, 'id' | 'recordedAt' | 'warning'>) =>
    recordCardHealth(entry)
  );
  ipcMain.handle(IPC.studio.listCatalog, () => listOfflineCatalog());
  ipcMain.handle(IPC.studio.indexDrive, (_ev, driveLabel: string, rootDir: string) =>
    indexDriveIntoCatalog(driveLabel, rootDir)
  );
  ipcMain.handle(IPC.studio.searchCatalog, (_ev, query: string) => searchOfflineCatalog(query));
  ipcMain.handle(IPC.studio.scanSmartClean, (_ev, rootDir: string) => scanSmartClean(rootDir));
  ipcMain.handle(IPC.studio.compressArchive, (_ev, sourceDir: string, outputDir?: string) =>
    compressShowArchive(sourceDir, outputDir)
  );
  ipcMain.handle(IPC.studio.listDeliveryLogs, (_ev, monthYm?: string) => listDeliveryLogs(monthYm));
  ipcMain.handle(IPC.studio.addDeliveryLog, (_ev, entry: Omit<DeliveryLogRecord, 'id' | 'timestamp' | 'dateStr'>) =>
    addDeliveryLog(entry)
  );
  ipcMain.handle(IPC.studio.exportDeliveryCsv, (_ev, monthYm?: string) => exportDeliveryCsv(monthYm));
}
