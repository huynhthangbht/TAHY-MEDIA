import { afterEach, describe, expect, it } from 'vitest';
import {
  addDriveQueueItemBytes,
  buildDriveQueueSnapshot,
  cancelDriveQueueItem,
  clearCompletedDriveQueue,
  getDriveQueueMaxConcurrency,
  isDriveQueueItemCancelled,
  isDriveQueuePaused,
  markDriveQueueItemCompressing,
  markDriveQueueItemFinished,
  markDriveQueueItemRunning,
  registerDriveQueueBatch,
  setDriveQueueMaxConcurrency,
  setDriveQueuePaused,
  updateDriveQueueItemCompressed,
  waitIfDriveQueuePaused,
} from '../electron/services/googleDrive/driveQueueTracker';

describe('Google Drive queue tracker', () => {
  afterEach(() => {
    setDriveQueuePaused(false);
    setDriveQueueMaxConcurrency(6);
    const snap = buildDriveQueueSnapshot();
    for (const item of snap.items) {
      cancelDriveQueueItem(item.id);
    }
    clearCompletedDriveQueue();
  });

  it('clamps maxConcurrency to [3..24] and treats 0 as auto-max 24', () => {
    setDriveQueueMaxConcurrency(1);
    expect(getDriveQueueMaxConcurrency()).toBe(3);
    setDriveQueueMaxConcurrency(12);
    expect(getDriveQueueMaxConcurrency()).toBe(12);
    setDriveQueueMaxConcurrency(99);
    expect(getDriveQueueMaxConcurrency()).toBe(24);
    setDriveQueueMaxConcurrency(0);
    expect(getDriveQueueMaxConcurrency()).toBe(24);
  });

  it('tracks full lifecycle: register, compress metrics, progress, cancel, complete & clear', () => {
    registerDriveQueueBatch([
      {
        id: 'q-1',
        jobId: 'job-1',
        direction: 'upload',
        name: 'AHT001.ARW',
        sourcePath: '/tmp/AHT001.ARW',
        destPath: 'Drive/Show/AHT001.ARW',
        totalBytes: 50_000_000,
      },
      {
        id: 'q-2',
        jobId: 'job-1',
        direction: 'upload',
        name: 'AHT002.ARW',
        sourcePath: '/tmp/AHT002.ARW',
        destPath: 'Drive/Show/AHT002.ARW',
        totalBytes: 50_000_000,
      },
    ]);

    const ac1 = markDriveQueueItemRunning('q-1');
    expect(ac1.signal.aborted).toBe(false);

    markDriveQueueItemCompressing('q-1');
    updateDriveQueueItemCompressed('q-1', {
      name: 'AHT001.jpg',
      destPath: 'Drive/Show/AHT001.jpg',
      originalBytes: 50_000_000,
      compressedBytes: 2_000_000,
    });
    addDriveQueueItemBytes('q-1', 1_000_000);

    let snap = buildDriveQueueSnapshot();
    const item1 = snap.items.find((x) => x.id === 'q-1')!;
    expect(item1.name).toBe('AHT001.jpg');
    expect(item1.compressStage).toBe('compressed');
    expect(item1.originalBytes).toBe(50_000_000);
    expect(item1.compressedBytes).toBe(2_000_000);
    expect(item1.percent).toBe(50);

    // Cancel item 2 while queued
    cancelDriveQueueItem('q-2');
    expect(isDriveQueueItemCancelled('q-2')).toBe(true);

    // Complete item 1
    markDriveQueueItemFinished('q-1', 'completed');
    snap = buildDriveQueueSnapshot();
    expect(snap.completedCount).toBe(1);
    expect(snap.runningCount).toBe(0);

    // Clear completed & cancelled
    const afterClear = clearCompletedDriveQueue();
    expect(afterClear.items.length).toBe(0);
  });

  it('pauses and resumes waiters cleanly via setDriveQueuePaused', async () => {
    setDriveQueuePaused(true);
    expect(isDriveQueuePaused()).toBe(true);
    let resumed = false;
    const waitPromise = waitIfDriveQueuePaused().then(() => {
      resumed = true;
    });
    await Promise.resolve();
    expect(resumed).toBe(false);
    setDriveQueuePaused(false);
    await waitPromise;
    expect(resumed).toBe(true);
  });
});
