/**
 * Singleton loader cho MediaPipe Vision offline (@mediapipe/tasks-vision):
 * - FaceLandmarker (468 landmarks + 52 neural blendshapes eyeBlinkLeft/eyeBlinkRight)
 * - ObjectDetector (EfficientDet-Lite0 lọc riêng class 'person' — bắt cả người quay lưng, nghiêng, toàn thân)
 * Toàn bộ WASM + model được đóng gói sẵn trong build/face-models và phục vụ qua localhost 100% offline.
 */

import { FaceLandmarker, FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';

export interface MediaPipeStudioModels {
  faceLandmarker: FaceLandmarker;
  personDetector: ObjectDetector;
}

let mpPromise: Promise<MediaPipeStudioModels> | null = null;

export async function ensureMediaPipeModels(): Promise<MediaPipeStudioModels> {
  if (mpPromise) return mpPromise;
  mpPromise = (async () => {
    const baseUrl = await window.frameBackup?.getFaceModelsBaseUrl?.();
    if (!baseUrl) throw new Error('Không lấy được thư mục model AI offline.');
    const vision = await FilesetResolver.forVisionTasks(baseUrl);

    const createFace = async (delegate: 'GPU' | 'CPU') =>
      FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: `${baseUrl}/face_landmarker.task`,
          delegate,
        },
        runningMode: 'IMAGE',
        numFaces: 12,
        outputFaceBlendshapes: true,
        minFaceDetectionConfidence: 0.42,
        minFacePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });

    const createPerson = async (delegate: 'GPU' | 'CPU') =>
      ObjectDetector.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: `${baseUrl}/efficientdet_lite0.tflite`,
          delegate,
        },
        runningMode: 'IMAGE',
        maxResults: 15,
        scoreThreshold: 0.34,
        categoryAllowlist: ['person'],
      });

    let faceLandmarker: FaceLandmarker;
    let personDetector: ObjectDetector;
    try {
      [faceLandmarker, personDetector] = await Promise.all([createFace('GPU'), createPerson('GPU')]);
    } catch {
      [faceLandmarker, personDetector] = await Promise.all([createFace('CPU'), createPerson('CPU')]);
    }

    return { faceLandmarker, personDetector };
  })().catch((err) => {
    mpPromise = null;
    throw err;
  });
  return mpPromise;
}
