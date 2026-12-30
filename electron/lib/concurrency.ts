/**
 * Tiện ích điều phối tác vụ song song có giới hạn (tránh EMFILE / quá tải CPU).
 * Dùng chung cho diskService, mediaInfoService, fileOpsService, cullingService.
 */

export function createLimiter(maxConcurrent: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= maxConcurrent) {
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    active += 1;
    try {
      return await fn();
    } finally {
      active -= 1;
      queue.shift()?.();
    }
  };
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R | null>
): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;

  async function runWorker() {
    while (cursor < items.length) {
      const idx = cursor++;
      const out = await worker(items[idx]);
      if (out !== null) results.push(out);
    }
  }

  const count = Math.min(concurrency, Math.max(1, items.length));
  await Promise.all(Array.from({ length: count }, () => runWorker()));
  return results;
}
