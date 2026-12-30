import { sleep } from '../../lib/abort';
import { cancelledError, errorMessage, isCancelledMessage } from '../../lib/errors';

/** Hằng số MIME & tiện ích retry dùng chung cho các module Google Drive (`folders`, `upload`, `transfer`). */
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const GOOGLE_WORKSPACE_MIME_PREFIX = 'application/vnd.google-apps.';

export function isRetryableDriveStatus(status: number, bodyText = ''): boolean {
  if ([408, 429, 500, 502, 503, 504].includes(status)) return true;
  if (status === 403 && /rateLimitExceeded|userRateLimitExceeded|sharingRateLimitExceeded/i.test(bodyText)) {
    return true;
  }
  return false;
}

export function isRetryableDriveError(err: unknown): boolean {
  const status = Number(
    (err as { code?: number | string; response?: { status?: number } })?.response?.status ??
      (err as { code?: number | string })?.code ??
      0
  );
  return isRetryableDriveStatus(status, errorMessage(err));
}

export function isDrivePermissionError(err: unknown): boolean {
  const status = Number(
    (err as { code?: number | string; response?: { status?: number } })?.response?.status ??
      (err as { code?: number | string })?.code ??
      0
  );
  const msg = errorMessage(err);
  return status === 403 || status === 404 || /not found|insufficient|permission|forbidden/i.test(msg);
}

export function backoffMs(attempt: number, baseMs = 1500, capMs = 30_000): number {
  const jitter = Math.floor(Math.random() * 400);
  return Math.min(capMs, baseMs * Math.pow(2, attempt - 1) + jitter);
}

export async function withDriveRetry<T>(
  fn: () => Promise<T>,
  opts: { signal?: AbortSignal; maxRetries?: number; baseMs?: number; capMs?: number } = {}
): Promise<T> {
  const maxRetries = opts.maxRetries ?? 4;
  const baseMs = opts.baseMs ?? 1200;
  const capMs = opts.capMs ?? 20_000;
  let attempt = 0;
  for (;;) {
    if (opts.signal?.aborted) throw cancelledError();
    attempt += 1;
    try {
      return await fn();
    } catch (err) {
      if (opts.signal?.aborted || isCancelledMessage(errorMessage(err))) throw cancelledError();
      if (attempt >= maxRetries || !isRetryableDriveError(err)) throw err;
      const waitMs = backoffMs(attempt, baseMs, capMs);
      if (opts.signal) await sleep(waitMs, opts.signal);
      else await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}
