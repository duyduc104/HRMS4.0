import { useState, useEffect, useRef, useCallback } from 'react';
import * as faceapi from 'face-api.js';
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

// Custom Hook nhan dien khuon mat AI va chong gia mao 3D Active Liveness tren trinh duyet
// Toi uu hoa:
// 1. Singleton Cache toan cuc (module-level): Chi nap model 1 lan duy nhat trong suot phien trinh duyet,
//    tranh tai lai ~27MB va chong ro ri RAM WebGL/WASM khi chuyen trang.
// 2. Tai song song face-api.js va MediaPipe FaceLandmarker + luu cuc bo /models/face_landmarker.task.
// 3. Warm-up WebGL shader ngay sau khi load model de lan detect dau tien khong bi khang (cold start).
// 4. Gioi han do phan giai camera ve 640x480 va nen anh snapshot 0.72 de xu ly nhanh gap 3-4 lan.

export type LivenessChallenge = 'turn_left' | 'turn_right' | 'look_up' | 'smile';

const MODEL_URL = '/models';
const LOCAL_LANDMARKER_URL = '/models/face_landmarker.task';
const REMOTE_LANDMARKER_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

// Singleton state chia se giua moi component trong cung phien trinh duyet (khong ton RAM server)
let isModelsLoadedGlobal = false;
let cachedFaceLandmarker: FaceLandmarker | null = null;
let modelsLoadPromise: Promise<void> | null = null;

async function createLandmarkerWithFallback(
  filesetResolver: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>
): Promise<FaceLandmarker> {
  const attempts: Array<{ path: string; delegate: 'GPU' | 'CPU' }> = [
    { path: LOCAL_LANDMARKER_URL, delegate: 'GPU' },
    { path: LOCAL_LANDMARKER_URL, delegate: 'CPU' },
    { path: REMOTE_LANDMARKER_URL, delegate: 'GPU' },
    { path: REMOTE_LANDMARKER_URL, delegate: 'CPU' },
  ];

  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      return await FaceLandmarker.createFromOptions(filesetResolver, {
        baseOptions: {
          modelAssetPath: attempt.path,
          delegate: attempt.delegate,
        },
        outputFaceBlendshapes: true,
        runningMode: 'VIDEO',
        numFaces: 1,
      });
    } catch (err) {
      lastError = err;
      console.warn(
        `[FaceRecognition] Fallback MediaPipe (${attempt.path}, ${attempt.delegate}) failed, trying next...`
      );
    }
  }
  throw lastError;
}

async function warmupFaceApiWebGL() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 64, 64);
    }
    await faceapi.detectSingleFace(
      canvas,
      new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 })
    );
  } catch {
    // Bo qua loi warm-up neu co
  }
}

function ensureFaceModelsLoaded(): Promise<void> {
  if (isModelsLoadedGlobal && cachedFaceLandmarker) {
    return Promise.resolve();
  }
  if (modelsLoadPromise) {
    return modelsLoadPromise;
  }

  modelsLoadPromise = (async () => {
    const t0 = performance.now();

    // Chay song song ca 2 bo model (face-api.js + MediaPipe) thay vi tuan tu
    const faceApiTask = Promise.all([
      faceapi.nets.ssdMobilenetv1.isLoaded
        ? Promise.resolve()
        : faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL),
      faceapi.nets.faceLandmark68Net.isLoaded
        ? Promise.resolve()
        : faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
      faceapi.nets.faceRecognitionNet.isLoaded
        ? Promise.resolve()
        : faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
    ]).then(() => warmupFaceApiWebGL());

    const mediaPipeTask = (async () => {
      if (cachedFaceLandmarker) return;
      const filesetResolver = await FilesetResolver.forVisionTasks('/wasm');
      cachedFaceLandmarker = await createLandmarkerWithFallback(filesetResolver);
    })();

    await Promise.all([faceApiTask, mediaPipeTask]);

    isModelsLoadedGlobal = true;
    const elapsed = Math.round(performance.now() - t0);
    console.log(
      `[FaceRecognition] ✅ All face models loaded & warmed up in ${elapsed}ms (cached globally).`
    );
  })().catch((err) => {
    modelsLoadPromise = null; // Cho phep thu lai neu load that bai
    console.error('[FaceRecognition] Error loading face models:', err);
    throw err;
  });

  return modelsLoadPromise;
}

export const useFaceRecognition = () => {
  const [isModelsLoaded, setIsModelsLoaded] = useState(isModelsLoadedGlobal);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (isModelsLoadedGlobal && cachedFaceLandmarker) {
      setIsModelsLoaded(true);
      return;
    }

    let isMounted = true;
    ensureFaceModelsLoaded()
      .then(() => {
        if (isMounted) setIsModelsLoaded(true);
      })
      .catch(() => {
        // Error already logged
      });

    return () => {
      isMounted = false;
    };
  }, []);

  // Khoi dong Camera voi do phan giai toi uu 640x480 de AI xu ly nhanh va nhe
  const startVideo = useCallback(() => {
    setIsVideoReady(false);

    // Giai phong stream cu neu dang mo
    if (videoRef.current && videoRef.current.srcObject) {
      const prevStream = videoRef.current.srcObject as MediaStream;
      prevStream.getTracks().forEach((track) => track.stop());
      videoRef.current.srcObject = null;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
        },
        audio: false,
      })
      .then((stream) => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.onplaying = () => {
            setIsVideoReady(true);
          };
        } else {
          stream.getTracks().forEach((track) => track.stop());
        }
      })
      .catch((err) => console.error('Không thể mở Camera:', err));
  }, []);

  // Dung Camera va giai phong MediaStream track
  const stopVideo = useCallback(() => {
    if (videoRef.current && videoRef.current.srcObject) {
      const stream = videoRef.current.srcObject as MediaStream;
      stream.getTracks().forEach((track) => track.stop());
      videoRef.current.srcObject = null;
    }
    setIsVideoReady(false);
  }, []);

  useEffect(() => {
    return () => {
      stopVideo();
    };
  }, [stopVideo]);

  const waitForVideoReady = async (timeoutMs = 5000): Promise<boolean> => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (videoRef.current && videoRef.current.readyState >= 2) {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    console.warn('[FaceRecognition] ⚠️ Video stream not ready after timeout.');
    return false;
  };

  // Trich xuat vector 128 chieu + anh snapshot nen nhe
  const extractFaceVector = async (
    retries = 5
  ): Promise<{ vector: number[]; image: string } | null> => {
    if (!videoRef.current || !isModelsLoadedGlobal) {
      console.warn('[FaceRecognition] ⚠️ Video ref or models not available.');
      return null;
    }

    const videoReady = await waitForVideoReady(5000);
    if (!videoReady) {
      console.error('[FaceRecognition] ❌ Video không sẵn sàng, không thể detect.');
      return null;
    }

    const detectOptions = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5 });

    for (let i = 0; i < retries; i++) {
      try {
        const detection = await faceapi
          .detectSingleFace(videoRef.current, detectOptions)
          .withFaceLandmarks()
          .withFaceDescriptor();

        if (detection && videoRef.current) {
          const { x, y, width, height } = detection.detection.box;
          const videoWidth = videoRef.current.videoWidth;
          const videoHeight = videoRef.current.videoHeight;

          const isInsideFrame =
            x >= 0 && y >= 0 && x + width <= videoWidth && y + height <= videoHeight;
          const isLargeEnough =
            width / videoWidth > 0.15 || height / videoHeight > 0.15;

          if (!isInsideFrame || !isLargeEnough) {
            console.warn(
              `[FaceRecognition] ⚠️ Khuôn mặt chưa ngay ngắn (Trong khung: ${isInsideFrame}, Đủ lớn: ${isLargeEnough})`
            );
            await new Promise((resolve) => setTimeout(resolve, 150));
            continue;
          }

          // Gioi han kich thuoc snapshot toi da 640px & chat luong 0.72 de gui API nhanh
          const maxWidth = 640;
          const scale = videoWidth > maxWidth ? maxWidth / videoWidth : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(videoWidth * scale);
          canvas.height = Math.round(videoHeight * scale);
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
          }
          const imageBase64 = canvas.toDataURL('image/jpeg', 0.72);

          return {
            vector: Array.from(detection.descriptor),
            image: imageBase64,
          };
        }
      } catch (err) {
        console.error(`[FaceRecognition] ❌ Error on attempt ${i + 1}:`, err);
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return null;
  };

  // Active Liveness 3D voi MediaPipe FaceLandmarker (su dung cached singleton)
  const verifyLivenessDynamic = async (
    challenge: LivenessChallenge,
    timeoutMs = 10000
  ): Promise<boolean> => {
    if (!videoRef.current || !isModelsLoadedGlobal || !cachedFaceLandmarker) {
      console.warn('[FaceRecognition] ⚠️ Video ref or models not available for liveness.');
      return false;
    }

    const landmarker = cachedFaceLandmarker;
    const start = Date.now();
    let lastVideoTime = -1;

    return new Promise((resolve) => {
      let isResolved = false;
      let rafId = 0;

      const finish = (passed: boolean) => {
        if (isResolved) return;
        isResolved = true;
        if (rafId) cancelAnimationFrame(rafId);
        resolve(passed);
      };

      const checkChallenge = () => {
        if (isResolved) return;

        if (Date.now() - start > timeoutMs) {
          console.warn(`[FaceRecognition] ❌ Hết thời gian thử thách ${challenge}.`);
          finish(false);
          return;
        }

        if (videoRef.current && videoRef.current.readyState >= 2) {
          try {
            const videoTime = videoRef.current.currentTime;
            if (videoTime !== lastVideoTime) {
              lastVideoTime = videoTime;
              const result = landmarker.detectForVideo(videoRef.current, performance.now());

              if (result.faceLandmarks && result.faceLandmarks.length > 0) {
                const landmarks = result.faceLandmarks[0];
                const noseTip = landmarks[1];
                const leftCheek = landmarks[234];
                const rightCheek = landmarks[454];
                const top = landmarks[10];
                const bottom = landmarks[152];
                const leftLip = landmarks[61];
                const rightLip = landmarks[291];

                let passed = false;

                switch (challenge) {
                  case 'turn_left':
                    if (
                      Math.abs(noseTip.x - rightCheek.x) <
                      Math.abs(noseTip.x - leftCheek.x) * 0.65
                    ) {
                      passed = true;
                    }
                    break;
                  case 'turn_right':
                    if (
                      Math.abs(noseTip.x - leftCheek.x) <
                      Math.abs(noseTip.x - rightCheek.x) * 0.65
                    ) {
                      passed = true;
                    }
                    break;
                  case 'look_up':
                    if (
                      Math.abs(noseTip.y - top.y) <
                      Math.abs(noseTip.y - bottom.y) * 1.3
                    ) {
                      passed = true;
                    }
                    break;
                  case 'smile':
                    if (result.faceBlendshapes && result.faceBlendshapes.length > 0) {
                      const smileLeft =
                        result.faceBlendshapes[0].categories.find(
                          (c) => c.categoryName === 'mouthSmileLeft'
                        )?.score || 0;
                      const smileRight =
                        result.faceBlendshapes[0].categories.find(
                          (c) => c.categoryName === 'mouthSmileRight'
                        )?.score || 0;
                      if (smileLeft > 0.5 && smileRight > 0.5) {
                        passed = true;
                      }
                    } else {
                      const mouthWidth = Math.abs(leftLip.x - rightLip.x);
                      const faceWidth = Math.abs(leftCheek.x - rightCheek.x);
                      if (mouthWidth / faceWidth > 0.45) {
                        passed = true;
                      }
                    }
                    break;
                }

                if (passed) {
                  finish(true);
                  return;
                }
              }
            }
          } catch (err) {
            console.error('[FaceRecognition] Lỗi detect mediapipe:', err);
          }
        }

        if (!isResolved) {
          rafId = requestAnimationFrame(checkChallenge);
        }
      };

      checkChallenge();
    });
  };

  return {
    isModelsLoaded,
    isVideoReady,
    videoRef,
    startVideo,
    stopVideo,
    extractFaceVector,
    verifyLivenessDynamic,
  };
};
