import type { FaceIndexPhotoRecord } from '../types/framebackup';
import { loadImageElement } from './cullFaceCheck';

interface FaceApiGlobal {
  nets: {
    ssdMobilenetv1: { loadFromUri: (url: string) => Promise<void> };
    faceLandmark68Net: { loadFromUri: (url: string) => Promise<void> };
    faceRecognitionNet: { loadFromUri: (url: string) => Promise<void> };
  };
  SsdMobilenetv1Options: new (opts?: { minConfidence?: number }) => unknown;
  detectAllFaces: (
    input: HTMLImageElement,
    options: unknown
  ) => {
    withFaceLandmarks: () => {
      withFaceDescriptors: () => Promise<Array<{ descriptor: Float32Array }>>;
    };
  };
}

let loadedApiPromise: Promise<FaceApiGlobal> | null = null;

/** Tải model 1 lần duy nhất (singleton trong RAM), dùng ssdMobilenetv1 + faceLandmark68Net cho độ chính xác cao kể cả ảnh tập thể đông người. */
async function ensureFaceApiLoaded(): Promise<FaceApiGlobal> {
  if (loadedApiPromise) return loadedApiPromise;
  loadedApiPromise = (async () => {
    const baseUrl = await window.frameBackup?.getFaceModelsBaseUrl?.();
    if (!baseUrl) throw new Error('Không lấy được đường dẫn model khuôn mặt.');

    const win = window as unknown as { faceapi?: FaceApiGlobal };
    if (!win.faceapi) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = `${baseUrl}/face-api.js`;
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Không tải được face-api.js cục bộ.'));
        document.head.appendChild(script);
      });
    }
    const api = win.faceapi;
    if (!api) throw new Error('face-api.js không khởi tạo được.');

    await Promise.all([
      api.nets.ssdMobilenetv1.loadFromUri(baseUrl),
      api.nets.faceLandmark68Net.loadFromUri(baseUrl),
      api.nets.faceRecognitionNet.loadFromUri(baseUrl),
    ]);
    return api;
  })().catch((err) => {
    loadedApiPromise = null;
    throw err;
  });
  return loadedApiPromise;
}

const PREFETCH_CONCURRENCY = 5;
const CHECKPOINT_EVERY = 20;

/**
 * Quét khuôn mặt 100% offline tăng tốc 3–5×:
 * - Tải thumbnail ~800px song song theo batch (concurrency = 5) không nghẽn RAM.
 * - Quét tăng dần: tự bỏ qua ảnh đã có trong `faces-<token>.json`.
 * - Lưu checkpoint mỗi 20 ảnh để tắt ngang mở lại vẫn tiếp tục ngay từ chỗ dở.
 */
export async function scanAlbumFacesOffline(
  token: string,
  onProgress: (done: number, total: number, foundFaces: number) => void,
  shouldCancel: () => boolean
): Promise<{ ok: boolean; cancelled?: boolean; totalPhotos: number; totalFaces: number; error?: string }> {
  const listRes = await window.frameBackup?.listPhotosForFaceScan?.(token);
  if (!listRes?.ok) {
    return { ok: false, totalPhotos: 0, totalFaces: 0, error: listRes?.error || 'Không đọc được danh sách ảnh.' };
  }
  const allItems = listRes.items || [];
  if (allItems.length === 0) {
    return { ok: false, totalPhotos: 0, totalFaces: 0, error: 'Album chưa có ảnh nào.' };
  }

  const scannedSet = new Set<string>(listRes.alreadyScannedIds || []);
  const pendingItems = allItems.filter((it) => !scannedSet.has(it.id));
  let doneCount = allItems.length - pendingItems.length;
  let newFacesFound = 0;

  onProgress(doneCount, allItems.length, newFacesFound);

  // Nếu toàn bộ ảnh đã có trong faces-<token>.json, chốt ngay lập tức không quét lại!
  if (pendingItems.length === 0) {
    const saved = await window.frameBackup?.saveFaceIndex?.(token, [], false);
    return {
      ok: Boolean(saved?.ok),
      totalPhotos: saved?.totalPhotos ?? allItems.length,
      totalFaces: saved?.totalFaces ?? 0,
    };
  }

  const faceapi = await ensureFaceApiLoaded();
  const detectorOpts = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.45 });
  let pendingCheckpoint: FaceIndexPhotoRecord[] = [];

  const fetchBatchThumbs = (batch: { id: string; name: string }[]) =>
    Promise.all(
      batch.map(async (item) => {
        try {
          const dataUrl = await window.frameBackup?.getFaceScanThumb?.({
            source: listRes.source,
            id: item.id,
            driveAccountId: listRes.driveAccountId,
            driveFolderId: listRes.driveFolderId,
          });
          return { item, dataUrl: dataUrl ?? null };
        } catch {
          return { item, dataUrl: null as string | null };
        }
      })
    );

  // Pipeline prefetch: trong lúc GPU xử lý batch hiện tại thì batch tiếp theo (5 ảnh) đã tải song song sẵn!
  let nextBatchPromise: Promise<Array<{ item: { id: string; name: string }; dataUrl: string | null }>> | null =
    fetchBatchThumbs(pendingItems.slice(0, PREFETCH_CONCURRENCY));

  for (let start = 0; start < pendingItems.length; start += PREFETCH_CONCURRENCY) {
    if (shouldCancel()) {
      if (pendingCheckpoint.length > 0) {
        await window.frameBackup?.saveFaceIndex?.(token, pendingCheckpoint, true);
      }
      return { ok: false, cancelled: true, totalPhotos: doneCount, totalFaces: newFacesFound };
    }

    const currentBatch = await nextBatchPromise!;
    const nextStart = start + PREFETCH_CONCURRENCY;
    nextBatchPromise =
      nextStart < pendingItems.length
        ? fetchBatchThumbs(pendingItems.slice(nextStart, nextStart + PREFETCH_CONCURRENCY))
        : null;

    for (const { item, dataUrl } of currentBatch) {
      if (shouldCancel()) {
        if (pendingCheckpoint.length > 0) {
          await window.frameBackup?.saveFaceIndex?.(token, pendingCheckpoint, true);
        }
        return { ok: false, cancelled: true, totalPhotos: doneCount, totalFaces: newFacesFound };
      }

      let descriptors: number[][] = [];
      if (dataUrl) {
        try {
          const img = await loadImageElement(dataUrl);
          const detections = await faceapi
            .detectAllFaces(img, detectorOpts)
            .withFaceLandmarks()
            .withFaceDescriptors();
          descriptors = detections.map((d) => Array.from(d.descriptor));
          newFacesFound += descriptors.length;
        } catch {
          // bỏ qua ảnh lỗi để tiếp tục
        }
      }

      // Lưu cả ảnh không có mặt (descriptors: []) để lần sau không quét lại
      pendingCheckpoint.push({ id: item.id, descriptors });
      doneCount++;
      onProgress(doneCount, allItems.length, newFacesFound);

      if (pendingCheckpoint.length >= CHECKPOINT_EVERY) {
        const chunk = pendingCheckpoint;
        pendingCheckpoint = [];
        await window.frameBackup?.saveFaceIndex?.(token, chunk, true);
      }
    }
  }

  const saved = await window.frameBackup?.saveFaceIndex?.(token, pendingCheckpoint, false);
  return {
    ok: Boolean(saved?.ok),
    totalPhotos: saved?.totalPhotos ?? allItems.length,
    totalFaces: saved?.totalFaces ?? newFacesFound,
  };
}
