import type { DriveQueueDirection, DriveQueueFileItem, DriveQueueItemStatus, DriveQueueSnapshot } from '../../shared/types';

interface InternalQueueEntry extends DriveQueueFileItem {
  startedAt: number;
  lastBytesAt: number;
  lastBytesVal: number;
  abortController?: AbortController;
  retryFn?: () => Promise<void>;
}

const entries = new Map<string, InternalQueueEntry>();
let maxConcurrency = 6;
let queuePaused = false;
let pauseWaiters: Array<() => void> = [];
let broadcaster: ((snap: DriveQueueSnapshot) => void) | null = null;
let lastBroadcastAt = 0;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
const THROTTLE_MS = 180;

export function setDriveQueueBroadcaster(fn: (snap: DriveQueueSnapshot) => void): void {
  broadcaster = fn;
}

export function getDriveQueueMaxConcurrency(): number {
  return maxConcurrency;
}

export function setDriveQueueMaxConcurrency(n: number): DriveQueueSnapshot {
  const num = Number(n);
  const raw = Number.isFinite(num) ? Math.floor(num) : 6;
  // v2.5.15: Mở rộng giới hạn số luồng song song (3..24, 0 = tự động tối đa 24 luồng)
  const clamped = raw <= 0 ? 24 : Math.max(3, Math.min(24, raw));
  maxConcurrency = clamped;
  emitQueueSnapshot(true);
  return buildDriveQueueSnapshot();
}

export function isDriveQueuePaused(): boolean {
  return queuePaused;
}

export function setDriveQueuePaused(paused: boolean): DriveQueueSnapshot {
  queuePaused = Boolean(paused);
  if (!queuePaused && pauseWaiters.length > 0) {
    const list = pauseWaiters;
    pauseWaiters = [];
    for (const wake of list) wake();
  }
  emitQueueSnapshot(true);
  return buildDriveQueueSnapshot();
}

export async function waitIfDriveQueuePaused(signal?: AbortSignal): Promise<void> {
  while (queuePaused) {
    if (signal?.aborted) return;
    await new Promise<void>((resolve) => {
      const onAbort = () => resolve();
      signal?.addEventListener('abort', onAbort, { once: true });
      pauseWaiters.push(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      });
    });
  }
}

export function buildDriveQueueSnapshot(): DriveQueueSnapshot {
  let runningCount = 0;
  let queuedCount = 0;
  let completedCount = 0;
  let errorCount = 0;
  let totalDoneBytes = 0;
  let totalBytes = 0;
  let overallSpeedMBs = 0;

  const items: DriveQueueFileItem[] = [];
  for (const e of entries.values()) {
    if (e.status === 'running') {
      runningCount++;
      overallSpeedMBs += e.speedMBs || 0;
    } else if (e.status === 'queued') {
      queuedCount++;
    } else if (e.status === 'completed') {
      completedCount++;
    } else if (e.status === 'error') {
      errorCount++;
    }
    if (e.status !== 'cancelled') {
      totalDoneBytes += Math.min(e.totalBytes || 0, Math.max(0, e.doneBytes || 0));
      totalBytes += Math.max(0, e.totalBytes || 0);
    }
    items.push({
      id: e.id,
      jobId: e.jobId,
      direction: e.direction,
      name: e.name,
      sourcePath: e.sourcePath,
      destPath: e.destPath,
      doneBytes: e.doneBytes,
      totalBytes: e.totalBytes,
      percent: e.percent,
      speedMBs: e.speedMBs,
      status: e.status,
      error: e.error,
      canRetry: Boolean(e.retryFn && (e.status === 'error' || e.status === 'cancelled')),
      originalBytes: e.originalBytes,
      compressedBytes: e.compressedBytes,
      compressStage: e.compressStage,
    });
  }

  const overallPercent = totalBytes > 0 ? Math.min(100, Math.round((totalDoneBytes / totalBytes) * 100)) : 0;
  const remBytes = Math.max(0, totalBytes - totalDoneBytes);
  const etaSeconds =
    overallSpeedMBs > 0.05 && runningCount > 0 ? Math.max(1, Math.round(remBytes / (overallSpeedMBs * 1024 * 1024))) : 0;

  return {
    items,
    runningCount,
    queuedCount,
    completedCount,
    errorCount,
    totalDoneBytes,
    totalBytes,
    overallPercent,
    overallSpeedMBs: Number(overallSpeedMBs.toFixed(1)),
    etaSeconds,
    paused: queuePaused,
    maxConcurrency,
    updatedAt: Date.now(),
  };
}

export function emitQueueSnapshot(force = false): void {
  if (!broadcaster) return;
  const now = Date.now();
  if (force || now - lastBroadcastAt >= THROTTLE_MS) {
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    lastBroadcastAt = now;
    broadcaster(buildDriveQueueSnapshot());
    return;
  }
  if (!pendingTimer) {
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      lastBroadcastAt = Date.now();
      broadcaster?.(buildDriveQueueSnapshot());
    }, THROTTLE_MS - (now - lastBroadcastAt));
  }
}

export function registerDriveQueueBatch(
  batchItems: Array<{
    id: string;
    jobId: string;
    direction: DriveQueueDirection;
    name: string;
    sourcePath: string;
    destPath: string;
    totalBytes: number;
    retryFn?: () => Promise<void>;
  }>
): void {
  for (const b of batchItems) {
    entries.set(b.id, {
      id: b.id,
      jobId: b.jobId,
      direction: b.direction,
      name: b.name,
      sourcePath: b.sourcePath,
      destPath: b.destPath,
      doneBytes: 0,
      totalBytes: Math.max(0, b.totalBytes || 0),
      percent: 0,
      speedMBs: 0,
      status: 'queued',
      startedAt: 0,
      lastBytesAt: 0,
      lastBytesVal: 0,
      retryFn: b.retryFn,
    });
  }
  emitQueueSnapshot(true);
}

export function isDriveQueueItemCancelled(id: string): boolean {
  return entries.get(id)?.status === 'cancelled';
}

export function markDriveQueueItemRunning(id: string, parentSignal?: AbortSignal): AbortController {
  const ac = new AbortController();
  if (parentSignal) {
    if (parentSignal.aborted) ac.abort();
    else parentSignal.addEventListener('abort', () => ac.abort(), { once: true });
  }
  const e = entries.get(id);
  if (e) {
    const now = Date.now();
    e.status = 'running';
    e.error = undefined;
    e.startedAt = now;
    e.lastBytesAt = now;
    e.lastBytesVal = e.doneBytes;
    e.abortController = ac;
    emitQueueSnapshot(true);
  }
  return ac;
}

export function markDriveQueueItemCompressing(id: string): void {
  const e = entries.get(id);
  if (!e) return;
  e.compressStage = 'compressing';
  emitQueueSnapshot(true);
}

export function updateDriveQueueItemCompressed(
  id: string,
  patch: {
    name: string;
    destPath: string;
    originalBytes: number;
    compressedBytes: number;
  }
): void {
  const e = entries.get(id);
  if (!e) return;
  e.name = patch.name;
  e.destPath = patch.destPath;
  e.originalBytes = patch.originalBytes;
  e.compressedBytes = patch.compressedBytes;
  e.totalBytes = patch.compressedBytes;
  e.doneBytes = 0;
  e.percent = 0;
  e.compressStage = 'compressed';
  e.startedAt = Date.now();
  emitQueueSnapshot(true);
}

export function addDriveQueueItemBytes(id: string, deltaBytes: number): void {
  const e = entries.get(id);
  if (!e || e.status !== 'running') return;
  const now = Date.now();
  e.doneBytes = Math.min(e.totalBytes > 0 ? e.totalBytes : Infinity, Math.max(0, e.doneBytes + deltaBytes));
  e.percent = e.totalBytes > 0 ? Math.min(99, Math.round((e.doneBytes / e.totalBytes) * 100)) : 50;
  const elapsedSec = Math.max(0.15, (now - (e.startedAt || now)) / 1000);
  e.speedMBs = Number((e.doneBytes / (1024 * 1024) / elapsedSec).toFixed(1));
  e.lastBytesAt = now;
  e.lastBytesVal = e.doneBytes;
  emitQueueSnapshot(false);
}

export function markDriveQueueItemFinished(
  id: string,
  status: Extract<DriveQueueItemStatus, 'completed' | 'error' | 'cancelled'>,
  error?: string
): void {
  const e = entries.get(id);
  if (!e) return;
  e.status = status;
  e.abortController = undefined;
  if (status === 'completed') {
    e.doneBytes = e.totalBytes;
    e.percent = 100;
    e.speedMBs = 0;
    e.error = undefined;
  } else {
    e.speedMBs = 0;
    if (error) e.error = error;
  }
  emitQueueSnapshot(true);
}

export function finishRemainingJobItems(jobId: string, status: 'cancelled' | 'error', error?: string): void {
  let changed = false;
  for (const e of entries.values()) {
    if (e.jobId === jobId && (e.status === 'queued' || e.status === 'running')) {
      e.abortController?.abort();
      e.abortController = undefined;
      e.status = status;
      e.speedMBs = 0;
      if (error) e.error = error;
      changed = true;
    }
  }
  if (changed) emitQueueSnapshot(true);
}

export function cancelDriveQueueItem(itemId: string): DriveQueueSnapshot {
  const e = entries.get(itemId);
  if (e && (e.status === 'running' || e.status === 'queued')) {
    e.status = 'cancelled';
    e.speedMBs = 0;
    e.error = 'Đã hủy';
    e.abortController?.abort();
    e.abortController = undefined;
    emitQueueSnapshot(true);
  }
  return buildDriveQueueSnapshot();
}

export function clearCompletedDriveQueue(): DriveQueueSnapshot {
  for (const [id, e] of Array.from(entries.entries())) {
    if (e.status === 'completed' || e.status === 'cancelled') {
      entries.delete(id);
    }
  }
  emitQueueSnapshot(true);
  return buildDriveQueueSnapshot();
}

export async function retryDriveQueueErrors(itemId?: string): Promise<DriveQueueSnapshot> {
  const targets: InternalQueueEntry[] = [];
  if (itemId) {
    const e = entries.get(itemId);
    if (e && e.retryFn && (e.status === 'error' || e.status === 'cancelled')) targets.push(e);
  } else {
    for (const e of entries.values()) {
      if (e.retryFn && e.status === 'error') targets.push(e);
    }
  }
  for (const t of targets) {
    t.status = 'queued';
    t.doneBytes = 0;
    t.percent = 0;
    t.speedMBs = 0;
    t.error = undefined;
  }
  emitQueueSnapshot(true);

  let cursor = 0;
  const runRetryWorker = async () => {
    while (true) {
      await waitIfDriveQueuePaused();
      const i = cursor++;
      if (i >= targets.length) break;
      const t = targets[i];
      if (t.status === 'cancelled' || !t.retryFn) continue;
      try {
        await t.retryFn();
      } catch (err) {
        markDriveQueueItemFinished(t.id, 'error', err instanceof Error ? err.message : String(err));
      }
    }
  };
  if (targets.length > 0) {
    void Promise.all(Array.from({ length: Math.min(maxConcurrency, targets.length) }, () => runRetryWorker()));
  }
  return buildDriveQueueSnapshot();
}
