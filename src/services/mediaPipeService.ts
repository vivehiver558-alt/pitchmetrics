/**
 * MediaPipe Pose 瀏覽器版視覺分析服務
 * 使用 @mediapipe/tasks-vision 加載 PoseLandmarker 模型
 * 支援本地模型緩存 (modelAssetBuffer) 避免跨域與 zip 解壓錯誤，
 * 並在每次啟動新影片分析時重建乾淨的計算圖 (CalculatorGraph)，徹底消除 Packet timestamp mismatch 錯誤。
 */

const MP_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';

export interface PoseLandmarkPoint {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export interface PoseLandmarkerInstance {
  detectForVideo: (
    videoElement: TexImageSource,
    timestampMs: number
  ) => {
    landmarks: PoseLandmarkPoint[][];
  };
  close: () => void;
  delegate?: 'GPU' | 'CPU';
}

let visionModuleCache: Promise<{ PoseLandmarker: any; vision: any }> | null = null;
const modelBufferCache = new Map<string, Uint8Array>();
const modelLoadPromises = new Map<string, Promise<Uint8Array>>();
let activeLandmarker: PoseLandmarkerInstance | null = null;
let sharedInferCanvas: HTMLCanvasElement | null = null;

/**
 * 若原始影片解析度超過 maxSide (預設 512px)，縮小至離屏畫布後再送入 Pose 模型，
 * 可大幅減少 GPU 紋理上傳與 CPU 前處理耗時，且不影響正規化 [0..1] 座標精度。
 */
export function getPoseInputSource(
  video: HTMLVideoElement,
  maxSide = 512
): TexImageSource {
  const vw = video.videoWidth || 0;
  const vh = video.videoHeight || 0;
  if (!vw || !vh || Math.max(vw, vh) <= maxSide) {
    return video;
  }
  const scale = maxSide / Math.max(vw, vh);
  const tw = Math.max(64, Math.round(vw * scale));
  const th = Math.max(64, Math.round(vh * scale));
  if (!sharedInferCanvas) {
    sharedInferCanvas = document.createElement('canvas');
  }
  if (sharedInferCanvas.width !== tw || sharedInferCanvas.height !== th) {
    sharedInferCanvas.width = tw;
    sharedInferCanvas.height = th;
  }
  const ctx = sharedInferCanvas.getContext('2d', { alpha: false });
  if (!ctx) return video;
  ctx.drawImage(video, 0, 0, tw, th);
  return sharedInferCanvas;
}

async function getVisionAndModel(
  model: 'lite' | 'full' | 'heavy',
  onProgress?: (msg: string) => void
) {
  if (!visionModuleCache) {
    onProgress?.('正在載入 MediaPipe 視覺管線 (WASM)…');
    visionModuleCache = (async () => {
      const { PoseLandmarker, FilesetResolver } = (await import(
        /* @vite-ignore */ `${MP_CDN}/+esm`
      )) as any;
      const vision = await FilesetResolver.forVisionTasks(`${MP_CDN}/wasm`);
      return { PoseLandmarker, vision };
    })();
  }

  let modelBuffer = modelBufferCache.get(model) || null;
  if (!modelBuffer) {
    let pending = modelLoadPromises.get(model);
    if (!pending) {
      onProgress?.(`載入 ${model} 骨架姿態模型檔案…`);
      pending = (async () => {
        const modelCandidates = [
          `${import.meta.env.BASE_URL}models/pose_landmarker_${model}.task`,
          `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${model}/float16/latest/pose_landmarker_${model}.task`,
          `${import.meta.env.BASE_URL}models/pose_landmarker_full.task`,
          `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task`,
        ];

        for (const url of modelCandidates) {
          try {
            const resp = await fetch(url);
            if (resp.ok) {
              const ab = await resp.arrayBuffer();
              if (ab.byteLength > 1000000) {
                const buf = new Uint8Array(ab);
                modelBufferCache.set(model, buf);
                return buf;
              }
            }
          } catch (e) {
            console.warn(`嘗試載入模型 ${url} 失敗，嘗試備用來源…`, e);
          }
        }
        throw new Error(`無法載入 PoseLandmarker 模型檔案，請檢查網路連線`);
      })().finally(() => {
        modelLoadPromises.delete(model);
      });
      modelLoadPromises.set(model, pending);
    }
    const [visionRes, buf] = await Promise.all([visionModuleCache, pending]);
    return { PoseLandmarker: visionRes.PoseLandmarker, vision: visionRes.vision, modelBuffer: buf };
  }

  const { PoseLandmarker, vision } = await visionModuleCache;
  return { PoseLandmarker, vision, modelBuffer };
}

/**
 * 背景預載 MediaPipe WASM 與指定姿態模型，不阻塞 UI
 */
export function preloadPoseModel(model: 'lite' | 'full' | 'heavy' = 'full'): Promise<void> {
  return getVisionAndModel(model)
    .then(() => undefined)
    .catch(() => undefined);
}

export async function initPoseLandmarker(
  model: 'lite' | 'full' | 'heavy' = 'full',
  onProgress?: (msg: string) => void
): Promise<PoseLandmarkerInstance> {
  // 每次分析前關閉舊的 PoseLandmarker 實例，避免計算圖殘留前次影片的 timestamp 與 norm_rect 狀態
  if (activeLandmarker) {
    try {
      activeLandmarker.close();
    } catch {
      // ignore close errors
    }
    activeLandmarker = null;
  }

  const { PoseLandmarker, vision, modelBuffer } = await getVisionAndModel(model, onProgress);

  onProgress?.(`初始化骨架姿態識別器 (GPU 優先)…`);
  for (const delegate of ['GPU', 'CPU'] as const) {
    try {
      // 傳入 buffer 複本以避免 WASM transfer/detach 影響緩存
      const bufferCopy = new Uint8Array(modelBuffer);
      const landmarker = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetBuffer: bufferCopy,
          delegate,
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.6,
        minPosePresenceConfidence: 0.6,
        minTrackingConfidence: 0.65,
      });
      const instance = landmarker as PoseLandmarkerInstance;
      instance.delegate = delegate;
      activeLandmarker = instance;
      return activeLandmarker;
    } catch (err) {
      if (delegate === 'CPU') {
        throw err;
      }
      console.warn('GPU 加速不可用，切換至 CPU 模式…', err);
    }
  }
  throw new Error('無法初始化 PoseLandmarker');
}

export function seekVideo(video: HTMLVideoElement, timeSeconds: number): Promise<void> {
  return new Promise((resolve) => {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : timeSeconds;
    const targetTime = Math.max(0, Math.min(dur, timeSeconds));

    if (Math.abs(video.currentTime - targetTime) < 1e-4 && video.readyState >= 2) {
      resolve();
      return;
    }

    let resolved = false;
    const done = () => {
      if (!resolved) {
        resolved = true;
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('canplay', onSeeked);
        resolve();
      }
    };

    const onSeeked = () => {
      if (video.readyState >= 2) {
        done();
      }
    };

    video.addEventListener('seeked', onSeeked);
    video.addEventListener('canplay', onSeeked);
    setTimeout(done, 2500);
    video.currentTime = targetTime;
  });
}
