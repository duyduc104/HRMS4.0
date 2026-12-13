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

export type LivenessChallenge =
  | 'blink'
  | 'open_mouth'
  | 'smile'
  | 'turn_left'
  | 'turn_right'
  | 'look_up';

export const LIVENESS_INSTRUCTIONS: Record<LivenessChallenge, string> = {
  blink: 'Nhìn thẳng và CHỚP MẮT (nhắm rồi mở mắt)',
  open_mouth: 'Nhìn thẳng rồi HÁ MIỆNG rõ ràng',
  smile: 'Giữ mặt bình thường rồi MỈM CƯỜI thật tươi',
  turn_left: 'Nhìn thẳng rồi quay mặt sang TRÁI',
  turn_right: 'Nhìn thẳng rồi quay mặt sang PHẢI',
  look_up: 'Nhìn thẳng rồi ngước mặt lên TRÊN',
};

// Tạo chuỗi 2 thử thách bắt buộc chống ảnh tĩnh 2D:
// - Bước 1: Xoay đầu (turn_left / turn_right / look_up) kiểm tra chuyển động so với tư thế nhìn thẳng
// - Bước 2: Biến đổi cơ mặt (blink / open_mouth / smile) kiểm tra chuyển trạng thái trung tính -> hành động (ảnh 2D không thể làm được)
export function createLivenessSequence(): [LivenessChallenge, LivenessChallenge] {
  const poseChallenges: LivenessChallenge[] = ['turn_left', 'turn_right', 'look_up'];
  const muscleChallenges: LivenessChallenge[] = ['blink', 'open_mouth', 'smile'];
  const step1 = poseChallenges[Math.floor(Math.random() * poseChallenges.length)];
  const step2 = muscleChallenges[Math.floor(Math.random() * muscleChallenges.length)];
  return [step1, step2];
}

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

  // Trich xuat vector 128 chieu on dinh (trung binh nhieu frame, chan nhieu khuon mat) + anh snapshot nen nhe
  const extractFaceVector = async (
    retries = 8,
    sampleCount = 3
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

    const detectOptions = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.7 });
    const samples: number[][] = [];
    let bestSnapshot: string | null = null;

    const calcEuclidean = (a: number[], b: number[]) => {
      let sum = 0;
      for (let idx = 0; idx < a.length; idx++) {
        const diff = a[idx] - b[idx];
        sum += diff * diff;
      }
      return Math.sqrt(sum);
    };

    for (let i = 0; i < retries; i++) {
      try {
        if (!videoRef.current) break;

        const detections = await faceapi
          .detectAllFaces(videoRef.current, detectOptions)
          .withFaceLandmarks()
          .withFaceDescriptors();

        if (detections.length > 1) {
          console.warn(
            `[FaceRecognition] ⚠️ Phát hiện ${detections.length} khuôn mặt trong khung hình. Chỉ cho phép 1 người.`
          );
          samples.length = 0;
          await new Promise((resolve) => setTimeout(resolve, 150));
          continue;
        }

        const detection = detections[0];
        if (detection && videoRef.current) {
          const { x, y, width, height } = detection.detection.box;
          const videoWidth = videoRef.current.videoWidth;
          const videoHeight = videoRef.current.videoHeight;

          const isInsideFrame =
            x >= 0 && y >= 0 && x + width <= videoWidth && y + height <= videoHeight;
          const isLargeEnough =
            width / videoWidth > 0.18 || height / videoHeight > 0.18;

          if (!isInsideFrame || !isLargeEnough) {
            console.warn(
              `[FaceRecognition] ⚠️ Khuôn mặt chưa ngay ngắn (Trong khung: ${isInsideFrame}, Đủ lớn: ${isLargeEnough})`
            );
            await new Promise((resolve) => setTimeout(resolve, 150));
            continue;
          }

          const currentVec = Array.from(detection.descriptor);

          // Kiem tra tinh on dinh giua cac frame (tranh frame mo hoac doi nguoi giua chung)
          if (samples.length > 0 && calcEuclidean(samples[0], currentVec) > 0.35) {
            console.warn('[FaceRecognition] ⚠️ Khuôn mặt di chuyển quá nhanh giữa các frame, lấy mẫu lại...');
            samples.length = 0;
            samples.push(currentVec);
          } else {
            samples.push(currentVec);
          }

          // Chup snapshot o frame hop le moi nhat
          const maxWidth = 640;
          const scale = videoWidth > maxWidth ? maxWidth / videoWidth : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(videoWidth * scale);
          canvas.height = Math.round(videoHeight * scale);
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
            bestSnapshot = canvas.toDataURL('image/jpeg', 0.72);
          }

          if (samples.length >= sampleCount && bestSnapshot) {
            const avgVector = new Array<number>(samples[0].length).fill(0);
            for (const s of samples) {
              for (let k = 0; k < s.length; k++) {
                avgVector[k] += s[k];
              }
            }
            for (let k = 0; k < avgVector.length; k++) {
              avgVector[k] /= samples.length;
            }
            return {
              vector: avgVector,
              image: bestSnapshot,
            };
          }
        }
      } catch (err) {
        console.error(`[FaceRecognition] ❌ Error on attempt ${i + 1}:`, err);
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    return null;
  };

  // Active Liveness 3D voi MediaPipe FaceLandmarker (chong anh tinh 2D bang state-machine chuyen trang thai)
  const verifyLivenessDynamic = async (
    challenge: LivenessChallenge,
    timeoutMs = 12000
  ): Promise<boolean> => {
    if (!videoRef.current || !isModelsLoadedGlobal || !cachedFaceLandmarker) {
      console.warn('[FaceRecognition] ⚠️ Video ref or models not available for liveness.');
      return false;
    }

    const landmarker = cachedFaceLandmarker;
    const start = Date.now();
    let lastVideoTime = -1;

    // State machine cho tung thu thach de buoc phai co su CHUYEN TRANG THAI thuc te (khong auto-pass voi anh tinh)
    let phase = 0; // 0: cho trang thai trung tinh/ban dau, 1: cho hanh dong, 2: cho quay ve trang thai mo (blink)
    let phaseFrameCount = 0;
    let baselinePitchSum = 0;
    let baselinePitchSamples = 0;
    let baselinePitch = 0;

    const getBlendshape = (
      categories: Array<{ categoryName: string; score: number }> | undefined,
      name: string
    ) => {
      if (!categories) return 0;
      return categories.find((c) => c.categoryName === name)?.score ?? 0;
    };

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
                const blendshapes = result.faceBlendshapes?.[0]?.categories;
                const noseTip = landmarks[1];
                const leftCheek = landmarks[234];
                const rightCheek = landmarks[454];
                const top = landmarks[10];
                const bottom = landmarks[152];

                const leftDist = Math.abs(noseTip.x - leftCheek.x);
                const rightDist = Math.abs(noseTip.x - rightCheek.x);
                const upDist = Math.abs(noseTip.y - top.y);
                const downDist = Math.abs(bottom.y - noseTip.y);

                let passed = false;

                switch (challenge) {
                  case 'blink': {
                    // Bat buoc phai co blendshapes tu MediaPipe (khong fallback 2D)
                    if (!blendshapes) break;
                    const blinkLeft = getBlendshape(blendshapes, 'eyeBlinkLeft');
                    const blinkRight = getBlendshape(blendshapes, 'eyeBlinkRight');

                    if (phase === 0) {
                      // Phai thay mat dang MO binh thuong it nhat 2 frame
                      if (blinkLeft < 0.25 && blinkRight < 0.25) {
                        phaseFrameCount++;
                        if (phaseFrameCount >= 2) {
                          phase = 1;
                          phaseFrameCount = 0;
                        }
                      } else {
                        phaseFrameCount = 0;
                      }
                    } else if (phase === 1) {
                      // Phai NHAM ca 2 mat ro rang
                      if (blinkLeft > 0.45 && blinkRight > 0.45) {
                        phase = 2;
                        phaseFrameCount = 0;
                      }
                    } else if (phase === 2) {
                      // Phai MO mat tro lai -> hoan tat chu trinh MO -> NHAM -> MO
                      if (blinkLeft < 0.25 && blinkRight < 0.25) {
                        passed = true;
                      }
                    }
                    break;
                  }

                  case 'open_mouth': {
                    if (!blendshapes) break;
                    const jawOpen = getBlendshape(blendshapes, 'jawOpen');

                    if (phase === 0) {
                      // Phai thay mieng KHEP ban dau it nhat 2 frame (chan anh ha mieng san)
                      if (jawOpen < 0.15) {
                        phaseFrameCount++;
                        if (phaseFrameCount >= 2) {
                          phase = 1;
                          phaseFrameCount = 0;
                        }
                      } else {
                        phaseFrameCount = 0;
                      }
                    } else if (phase === 1) {
                      // Phai HA MIENG ro rang it nhat 2 frame lien tiep
                      if (jawOpen > 0.42) {
                        phaseFrameCount++;
                        if (phaseFrameCount >= 2) {
                          passed = true;
                        }
                      } else {
                        phaseFrameCount = 0;
                      }
                    }
                    break;
                  }

                  case 'smile': {
                    if (!blendshapes) break;
                    const smileLeft = getBlendshape(blendshapes, 'mouthSmileLeft');
                    const smileRight = getBlendshape(blendshapes, 'mouthSmileRight');

                    if (phase === 0) {
                      // Phai thay mat BINH THUONG (khong cuoi) it nhat 2 frame (chan anh cuoi san)
                      if (smileLeft < 0.25 && smileRight < 0.25) {
                        phaseFrameCount++;
                        if (phaseFrameCount >= 2) {
                          phase = 1;
                          phaseFrameCount = 0;
                        }
                      } else {
                        phaseFrameCount = 0;
                      }
                    } else if (phase === 1) {
                      // Chuyen sang MIM CUOI ro rang it nhat 2 frame lien tiep
                      if (smileLeft > 0.5 && smileRight > 0.5) {
                        phaseFrameCount++;
                        if (phaseFrameCount >= 2) {
                          passed = true;
                        }
                      } else {
                        phaseFrameCount = 0;
                      }
                    }
                    break;
                  }

                  case 'turn_left': {
                    const yawRatio = rightDist > 0 ? leftDist / rightDist : 1;
                    if (phase === 0) {
                      // Bat buoc nhin thang truoc khi quay
                      if (yawRatio >= 0.72 && yawRatio <= 1.38) {
                        phaseFrameCount++;
                        if (phaseFrameCount >= 2) {
                          phase = 1;
                          phaseFrameCount = 0;
                        }
                      } else {
                        phaseFrameCount = 0;
                      }
                    } else if (phase === 1) {
                      if (rightDist < leftDist * 0.55) {
                        phaseFrameCount++;
                        if (phaseFrameCount >= 3) {
                          passed = true;
                        }
                      } else {
                        phaseFrameCount = 0;
                      }
                    }
                    break;
                  }

                  case 'turn_right': {
                    const yawRatio = rightDist > 0 ? leftDist / rightDist : 1;
                    if (phase === 0) {
                      // Bat buoc nhin thang truoc khi quay
                      if (yawRatio >= 0.72 && yawRatio <= 1.38) {
                        phaseFrameCount++;
                        if (phaseFrameCount >= 2) {
                          phase = 1;
                          phaseFrameCount = 0;
                        }
                      } else {
                        phaseFrameCount = 0;
                      }
                    } else if (phase === 1) {
                      if (leftDist < rightDist * 0.55) {
                        phaseFrameCount++;
                        if (phaseFrameCount >= 3) {
                          passed = true;
                        }
                      } else {
                        phaseFrameCount = 0;
                      }
                    }
                    break;
                  }

                  case 'look_up': {
                    if (downDist <= 0.001) break;
                    const pitchRatio = upDist / downDist;
                    if (phase === 0) {
                      // Ghi nhan ty le goc nhin thang ban dau (trung binh 3 frame)
                      baselinePitchSum += pitchRatio;
                      baselinePitchSamples++;
                      if (baselinePitchSamples >= 3) {
                        baselinePitch = baselinePitchSum / baselinePitchSamples;
                        phase = 1;
                        phaseFrameCount = 0;
                      }
                    } else if (phase === 1) {
                      // Khi nguoc len, khoang cach mui->tran giam ro ret so voi baseline (it nhat 22%)
                      if (pitchRatio < baselinePitch * 0.78) {
                        phaseFrameCount++;
                        if (phaseFrameCount >= 3) {
                          passed = true;
                        }
                      } else {
                        phaseFrameCount = 0;
                      }
                    }
                    break;
                  }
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
