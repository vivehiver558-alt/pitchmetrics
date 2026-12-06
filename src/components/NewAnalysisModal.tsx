import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  X,
  Upload,
  Video,
  Camera,
  Activity,
  AlertCircle,
  Clock,
  Sparkles,
  Database,
  RefreshCw,
  Trash2,
  Circle,
  Square,
  SwitchCamera,
} from 'lucide-react';
import { PitcherProfile, CameraRole, PitchType } from '../types/biomech';
import {
  getStorageDiagnostics,
  clearSavedVideoBlobs,
  resetDbConnection,
  StorageDiagnostics,
} from '../services/storageService';
import { kphToMph, mphToKph } from '../utils/dynamicsParser';
import { initPyodide } from '../services/pyodideService';
import { preloadPoseModel } from '../services/mediaPipeService';

interface NewAnalysisModalProps {
  isOpen: boolean;
  onClose: () => void;
  pitcherProfile: PitcherProfile;
  onUpdatePitcherProfile?: (updated: PitcherProfile) => void;
  onStartAnalysis: (params: {
    videoFile: File;
    captureFps: number;
    startSec?: number;
    endSec?: number;
    model: 'heavy' | 'full' | 'lite';
    cameraRole: CameraRole;
    pitchType?: PitchType;
    ballSpeedKph?: number;
    spinRpm?: number;
    keepVideo: boolean;
    pitcherOverride?: PitcherProfile;
  }) => Promise<void>;
  isAnalyzing: boolean;
  analysisProgress: { percent: number; statusText: string };
}

type CamResolutionPreset = '240p' | '120p' | '480p' | '720p';

const CAM_PRESETS: Record<
  CamResolutionPreset,
  { label: string; width: number; height: number; tag: string }
> = {
  '240p': { label: '240p (426×240)', width: 426, height: 240, tag: '推薦 · 快速追蹤' },
  '120p': { label: '120p (214×120)', width: 214, height: 120, tag: '超輕量極速' },
  '480p': { label: '480p (854×480)', width: 854, height: 480, tag: '均衡畫質' },
  '720p': { label: '720p (1280×720)', width: 1280, height: 720, tag: '高畫質' },
};

export const NewAnalysisModal: React.FC<NewAnalysisModalProps> = ({
  isOpen,
  onClose,
  pitcherProfile,
  onUpdatePitcherProfile,
  onStartAnalysis,
  isAnalyzing,
  analysisProgress,
}) => {
  const [sourceMode, setSourceMode] = useState<'upload' | 'camera'>('upload');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(0);

  // 程式內相機拍攝狀態
  const [camResolution, setCamResolution] = useState<CamResolutionPreset>('240p');
  const [camFacing, setCamFacing] = useState<'environment' | 'user'>('environment');
  const [camTargetFps, setCamTargetFps] = useState<number>(120);
  const [isCameraActive, setIsCameraActive] = useState<boolean>(false);
  const [isRecordingCam, setIsRecordingCam] = useState<boolean>(false);
  const [recordingSec, setRecordingSec] = useState<number>(0);
  const [recordedFrameCount, setRecordedFrameCount] = useState<number>(0);
  const [streamInfo, setStreamInfo] = useState<{
    width: number;
    height: number;
    fps: number;
  } | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [draftPitcher, setDraftPitcher] = useState<PitcherProfile>(pitcherProfile);
  const [captureFps, setCaptureFps] = useState<number>(240);
  const [startSecStr, setStartSecStr] = useState<string>('0');
  const [endSecStr, setEndSecStr] = useState<string>('');
  const [model, setModel] = useState<'heavy' | 'full' | 'lite'>('full');
  const [cameraRole, setCameraRole] = useState<CameraRole>('Camera B side');
  const [pitchType, setPitchType] = useState<PitchType>('fastball');
  const [ballSpeedKph, setBallSpeedKph] = useState<number | undefined>(undefined);
  const [ballSpeedUnit, setBallSpeedUnit] = useState<'kph' | 'mph'>('kph');
  const [ballSpeedInput, setBallSpeedInput] = useState<string>('');
  const [spinRpm, setSpinRpm] = useState<number | undefined>(undefined);
  const [keepVideo, setKeepVideo] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('pitchmetrics_keep_video_pref');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [storageDiag, setStorageDiag] = useState<StorageDiagnostics | null>(null);
  const [storageActionMsg, setStorageActionMsg] = useState<string | null>(null);
  const [isStorageBusy, setIsStorageBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const liveCameraVideoRef = useRef<HTMLVideoElement>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recStartPerfRef = useRef<number>(0);
  const recTimerRef = useRef<number | null>(null);
  const rvfcHandleRef = useRef<number | null>(null);
  const recFrameCountRef = useRef<number>(0);

  const refreshDiagnostics = useCallback(async () => {
    try {
      const diag = await getStorageDiagnostics();
      setStorageDiag(diag);
    } catch {
      // ignore
    }
  }, []);

  const stopCameraStream = useCallback(() => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (rvfcHandleRef.current !== null && liveCameraVideoRef.current) {
      const vidAny = liveCameraVideoRef.current as HTMLVideoElement & {
        cancelVideoFrameCallback?: (id: number) => void;
      };
      vidAny.cancelVideoFrameCallback?.(rvfcHandleRef.current);
      rvfcHandleRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore stop errors
      }
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (liveCameraVideoRef.current) {
      liveCameraVideoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
    setIsRecordingCam(false);
    setStreamInfo(null);
  }, []);

  useEffect(() => {
    if (isOpen) {
      refreshDiagnostics();
      setStorageActionMsg(null);
      setDraftPitcher(pitcherProfile);
      // 開啟視窗時同步於背景預載 Pyodide 與姿態模型，消除分析時 80% 處等待延遲
      void initPyodide().catch(() => undefined);
      void preloadPoseModel(model);
    } else {
      stopCameraStream();
    }
  }, [isOpen, pitcherProfile, refreshDiagnostics, stopCameraStream, model]);

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, [stopCameraStream]);

  const handleToggleKeepVideo = (val: boolean) => {
    setKeepVideo(val);
    try {
      localStorage.setItem('pitchmetrics_keep_video_pref', String(val));
    } catch {
      // ignore
    }
  };

  const handleResetDb = async () => {
    setIsStorageBusy(true);
    setStorageActionMsg(null);
    try {
      await resetDbConnection();
      await refreshDiagnostics();
      setStorageActionMsg('已重新建立 IndexedDB 資料庫連線。');
    } catch (err: any) {
      setStorageActionMsg(`資料庫重連失敗：${err?.message || '請改選「僅本次記憶體播放」'}`);
    } finally {
      setIsStorageBusy(false);
    }
  };

  const handleClearVideoCache = async () => {
    setIsStorageBusy(true);
    setStorageActionMsg(null);
    try {
      const count = await clearSavedVideoBlobs();
      await refreshDiagnostics();
      setStorageActionMsg(
        count > 0
          ? `已清除 ${count} 部快取原始影片（骨架與力學分析紀錄仍完整保留）。`
          : '目前無暫存的原始影片檔。'
      );
    } catch (err: any) {
      setStorageActionMsg(`清除快取失敗：${err?.message || '請先重連資料庫'}`);
    } finally {
      setIsStorageBusy(false);
    }
  };

  if (!isOpen) return null;

  const parsedStart = Number.isFinite(parseFloat(startSecStr)) ? parseFloat(startSecStr) : 0;
  const parsedEnd =
    endSecStr.trim() !== '' && Number.isFinite(parseFloat(endSecStr))
      ? parseFloat(endSecStr)
      : videoDuration;

  const effectiveStart = Math.max(0, Math.min(videoDuration || 0, parsedStart));
  const effectiveEnd =
    videoDuration > 0
      ? Math.max(effectiveStart, Math.min(videoDuration, parsedEnd))
      : Math.max(effectiveStart, parsedEnd);

  const applyVideoFile = (file: File, fallbackDurationSec?: number) => {
    setSelectedFile(file);
    setErrorMsg(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);

    const url = URL.createObjectURL(file);
    setPreviewUrl(url);

    // 建立臨時影片元素檢測時長（WebM 錄影若讀不到 duration 則使用實測秒數）
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.src = url;
    v.onloadedmetadata = () => {
      const dur =
        Number.isFinite(v.duration) && v.duration > 0
          ? v.duration
          : fallbackDurationSec && fallbackDurationSec > 0
            ? fallbackDurationSec
            : 0;
      setVideoDuration(dur);
      setStartSecStr('0');
      setEndSecStr(dur > 0 ? dur.toFixed(2) : '');
    };
  };

  const handleFileChange = (file: File) => {
    applyVideoFile(file);
  };

  const startCameraStream = async (
    presetOverride?: CamResolutionPreset,
    facingOverride?: 'environment' | 'user',
    fpsOverride?: number
  ) => {
    setCameraError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        '目前瀏覽器環境不支援程式內相機擷取（手機請確認使用 HTTPS 安全連線並允許相機權限）。'
      );
      return;
    }

    stopCameraStream();
    const activePreset = CAM_PRESETS[presetOverride ?? camResolution];
    const activeFacing = facingOverride ?? camFacing;
    const activeFps = fpsOverride ?? camTargetFps;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: activeFacing },
          width: { ideal: activePreset.width },
          height: { ideal: activePreset.height },
          frameRate: { ideal: activeFps },
        },
        audio: false,
      });

      mediaStreamRef.current = stream;
      setIsCameraActive(true);

      const track = stream.getVideoTracks()[0];
      const settings = track?.getSettings?.() || {};
      const actualW = settings.width || activePreset.width;
      const actualH = settings.height || activePreset.height;
      const actualFps = Math.round(settings.frameRate || activeFps);
      setStreamInfo({ width: actualW, height: actualH, fps: actualFps });
      if (actualFps > 0) {
        setCaptureFps(actualFps);
      }

      if (liveCameraVideoRef.current) {
        liveCameraVideoRef.current.srcObject = stream;
        await liveCameraVideoRef.current.play().catch(() => {});
      }
    } catch (err: any) {
      setCameraError(
        err?.name === 'NotAllowedError'
          ? '相機權限已被拒絕，請至瀏覽器或系統設定開啟相機權限後重試。'
          : `無法啟動相機：${err?.message || '找不到可用攝影機'}`
      );
    }
  };

  const handleStartRecording = () => {
    const stream = mediaStreamRef.current;
    if (!stream) {
      setCameraError('請先點擊「開啟相機預覽」');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setCameraError('此瀏覽器不支援 MediaRecorder 程式內錄影，請改用手機相機拍攝後上傳');
      return;
    }

    setCameraError(null);
    recordedChunksRef.current = [];
    recFrameCountRef.current = 0;
    setRecordedFrameCount(0);
    setRecordingSec(0);

    const candidateMimes = [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    const chosenMime =
      candidateMimes.find((m) => {
        try {
          return MediaRecorder.isTypeSupported(m);
        } catch {
          return false;
        }
      }) || '';

    const recorder = chosenMime
      ? new MediaRecorder(stream, { mimeType: chosenMime })
      : new MediaRecorder(stream);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordedChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = () => {
      if (recTimerRef.current !== null) {
        window.clearInterval(recTimerRef.current);
        recTimerRef.current = null;
      }
      if (rvfcHandleRef.current !== null && liveCameraVideoRef.current) {
        const vidAny = liveCameraVideoRef.current as HTMLVideoElement & {
          cancelVideoFrameCallback?: (id: number) => void;
        };
        vidAny.cancelVideoFrameCallback?.(rvfcHandleRef.current);
        rvfcHandleRef.current = null;
      }

      const elapsedSec = Math.max(0.2, (performance.now() - recStartPerfRef.current) / 1000);
      const outMime = recorder.mimeType || chosenMime || 'video/webm';
      const isMp4 = outMime.includes('mp4');
      const ext = isMp4 ? 'mp4' : 'webm';
      const blob = new Blob(recordedChunksRef.current, { type: outMime });
      const effectiveFps =
        recFrameCountRef.current >= 10
          ? Math.max(15, Math.round(recFrameCountRef.current / elapsedSec))
          : streamInfo?.fps || camTargetFps;

      setCaptureFps(effectiveFps);
      const file = new File(
        [blob],
        `pitch_cam_${camResolution}_${effectiveFps}fps.${ext}`,
        { type: outMime }
      );
      applyVideoFile(file, elapsedSec);
      setIsRecordingCam(false);
    };

    recStartPerfRef.current = performance.now();
    setIsRecordingCam(true);

    // 使用 requestVideoFrameCallback 計算實錄幀數
    const vidEl = liveCameraVideoRef.current as
      | (HTMLVideoElement & {
          requestVideoFrameCallback?: (cb: () => void) => number;
        })
      | null;
    if (vidEl && vidEl.requestVideoFrameCallback) {
      const countFrame = () => {
        recFrameCountRef.current += 1;
        setRecordedFrameCount(recFrameCountRef.current);
        if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
          rvfcHandleRef.current = vidEl.requestVideoFrameCallback!(countFrame);
        }
      };
      rvfcHandleRef.current = vidEl.requestVideoFrameCallback(countFrame);
    }

    recTimerRef.current = window.setInterval(() => {
      setRecordingSec((performance.now() - recStartPerfRef.current) / 1000);
    }, 100);

    mediaRecorderRef.current = recorder;
    recorder.start(200);
  };

  const handleStopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setErrorMsg('請先選擇或拖曳棒球投球動作影片檔案');
      return;
    }

    const cleanName = draftPitcher.name.trim();
    if (!cleanName) {
      setErrorMsg('請填寫投手姓名 / 編號');
      return;
    }
    if (!draftPitcher.height_cm || draftPitcher.height_cm <= 0) {
      setErrorMsg('請填寫有效的投手身高 (cm)，逆向動力學需依身高建立肢段長度');
      return;
    }
    if (!draftPitcher.weight_kg || draftPitcher.weight_kg <= 0) {
      setErrorMsg('請填寫有效的投手體重 (kg)，逆向動力學需依體重估算質量與力矩');
      return;
    }

    if (videoDuration > 0 && effectiveEnd <= effectiveStart) {
      setErrorMsg('結束時間必須大於起始時間，請調整時間範圍或點擊「重設全片」');
      return;
    }

    const normalizedPitcher: PitcherProfile = {
      ...draftPitcher,
      name: cleanName,
      updated_at: new Date().toISOString(),
    };
    onUpdatePitcherProfile?.(normalizedPitcher);

    try {
      setErrorMsg(null);
      stopCameraStream();
      await onStartAnalysis({
        videoFile: selectedFile,
        captureFps,
        startSec: effectiveStart > 0 ? effectiveStart : undefined,
        endSec:
          videoDuration > 0 && effectiveEnd < videoDuration - 0.01
            ? effectiveEnd
            : undefined,
        model,
        cameraRole,
        pitchType,
        ballSpeedKph,
        spinRpm,
        keepVideo,
        pitcherOverride: normalizedPitcher,
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || '影片分析處理失敗，請重試');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm">
      <div className="bg-[#0b101d] border border-slate-800 rounded-xl w-full max-w-3xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* 頂部標題 */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Camera className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white tracking-wide">
                匯入投球影片並啟動單鏡頭生物力學分析
              </h2>
              <p className="text-[11px] text-slate-400">
                投手: {draftPitcher.name || '未設定'} ({draftPitcher.handedness === 'R' ? '右投' : '左投'} ·{' '}
                {draftPitcher.height_cm ? `${draftPitcher.height_cm}cm` : '身高未填'} /{' '}
                {draftPitcher.weight_kg ? `${draftPitcher.weight_kg}kg` : '體重未填'})
              </p>
            </div>
          </div>
          {!isAnalyzing && (
            <button
              onClick={onClose}
              className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* 表單主體 */}
        <form onSubmit={handleSubmit} noValidate className="flex-1 overflow-y-auto p-6 flex flex-col gap-5 text-xs text-slate-300">
          {errorMsg && (
            <div className="flex items-center gap-2 bg-rose-500/10 border border-rose-500/30 p-3 rounded text-rose-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* 投手基本生理參數 */}
          <div className="bg-[#111726] p-4 rounded-lg border border-slate-800 flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
              <span className="font-bold text-white">投手基本生理參數</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-slate-400 mb-1">姓名 / 編號 (必填)</label>
                <input
                  type="text"
                  disabled={isAnalyzing}
                  placeholder="必填"
                  value={draftPitcher.name}
                  onChange={(e) => setDraftPitcher({ ...draftPitcher, name: e.target.value })}
                  className="w-full bg-[#070a12] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">慣用手 (必填)</label>
                <div className="flex rounded border border-slate-700 overflow-hidden">
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => setDraftPitcher({ ...draftPitcher, handedness: 'R' })}
                    className={`flex-1 py-1.5 font-bold ${
                      draftPitcher.handedness === 'R'
                        ? 'bg-cyan-600 text-white'
                        : 'bg-[#070a12] text-slate-400 hover:text-white'
                    }`}
                  >
                    右投
                  </button>
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => setDraftPitcher({ ...draftPitcher, handedness: 'L' })}
                    className={`flex-1 py-1.5 font-bold ${
                      draftPitcher.handedness === 'L'
                        ? 'bg-cyan-600 text-white'
                        : 'bg-[#070a12] text-slate-400 hover:text-white'
                    }`}
                  >
                    左投
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">身高 (cm) (必填)</label>
                <input
                  type="number"
                  step="0.5"
                  disabled={isAnalyzing}
                  placeholder="必填"
                  value={draftPitcher.height_cm ?? ''}
                  onChange={(e) =>
                    setDraftPitcher({
                      ...draftPitcher,
                      height_cm: e.target.value === '' ? undefined : parseFloat(e.target.value),
                    })
                  }
                  className="w-full bg-[#070a12] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">體重 (kg) (必填)</label>
                <input
                  type="number"
                  step="0.5"
                  disabled={isAnalyzing}
                  placeholder="必填"
                  value={draftPitcher.weight_kg ?? ''}
                  onChange={(e) =>
                    setDraftPitcher({
                      ...draftPitcher,
                      weight_kg: e.target.value === '' ? undefined : parseFloat(e.target.value),
                    })
                  }
                  className="w-full bg-[#070a12] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">年齡 (選填)</label>
                <input
                  type="number"
                  disabled={isAnalyzing}
                  placeholder="選填"
                  value={draftPitcher.age ?? ''}
                  onChange={(e) =>
                    setDraftPitcher({
                      ...draftPitcher,
                      age: e.target.value === '' ? undefined : parseInt(e.target.value, 10),
                    })
                  }
                  className="w-full bg-[#070a12] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* 影片來源切換：上傳檔案 或 程式內拍攝 */}
          <div className="bg-[#111726] p-4 rounded-xl border border-slate-800 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <span className="font-bold text-white flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-cyan-400" />
                <span>影片來源模式 (必填)</span>
              </span>
              <div className="flex items-center bg-[#070a12] border border-slate-700 rounded-lg p-0.5">
                <button
                  type="button"
                  disabled={isAnalyzing || isRecordingCam}
                  onClick={() => {
                    stopCameraStream();
                    setSourceMode('upload');
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-bold transition-colors flex items-center gap-1.5 ${
                    sourceMode === 'upload'
                      ? 'bg-cyan-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>匯入影片檔案</span>
                </button>
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => {
                    setSourceMode('camera');
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-bold transition-colors flex items-center gap-1.5 ${
                    sourceMode === 'camera'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>程式內即時拍攝 (240p / 120p)</span>
                </button>
              </div>
            </div>

            {sourceMode === 'upload' ? (
              <div
                onClick={() => !isAnalyzing && fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (isAnalyzing) return;
                  if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                    handleFileChange(e.dataTransfer.files[0]);
                  }
                }}
                className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-all ${
                  selectedFile
                    ? 'border-cyan-500/60 bg-cyan-950/10'
                    : 'border-slate-700 hover:border-cyan-400 hover:bg-slate-800/30'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm"
                  className="hidden"
                  disabled={isAnalyzing}
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      handleFileChange(e.target.files[0]);
                    }
                  }}
                />

                {selectedFile ? (
                  <div className="flex flex-col items-center gap-2">
                    <Video className="w-8 h-8 text-cyan-400" />
                    <div className="font-bold text-white text-sm">{selectedFile.name}</div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB · {videoDuration.toFixed(2)} 秒
                    </div>
                    <span className="text-xs text-cyan-400 hover:underline mt-1">點擊更換影片</span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 text-slate-400">
                    <Upload className="w-8 h-8 text-slate-500" />
                    <div className="font-bold text-white text-sm">投球影片檔案 (必填)</div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {/* 拍攝畫質與 FPS 設定 */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-slate-400 mb-1">拍攝解析度預設</label>
                    <select
                      disabled={isRecordingCam || isAnalyzing}
                      value={camResolution}
                      onChange={(e) => {
                        const nextRes = e.target.value as CamResolutionPreset;
                        setCamResolution(nextRes);
                        if (isCameraActive) {
                          void startCameraStream(nextRes, camFacing, camTargetFps);
                        }
                      }}
                      className="w-full bg-[#070a12] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono focus:border-emerald-500 focus:outline-none"
                    >
                      {(Object.keys(CAM_PRESETS) as CamResolutionPreset[]).map((key) => (
                        <option key={key} value={key}>
                          {CAM_PRESETS[key].label} · {CAM_PRESETS[key].tag}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-400 mb-1">目標拍攝影格率 (FPS)</label>
                    <select
                      disabled={isRecordingCam || isAnalyzing}
                      value={camTargetFps}
                      onChange={(e) => {
                        const nextFps = parseInt(e.target.value, 10);
                        setCamTargetFps(nextFps);
                        setCaptureFps(nextFps);
                        if (isCameraActive) {
                          void startCameraStream(camResolution, camFacing, nextFps);
                        }
                      }}
                      className="w-full bg-[#070a12] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono focus:border-emerald-500 focus:outline-none"
                    >
                      <option value={240}>240 FPS</option>
                      <option value={120}>120 FPS</option>
                      <option value={60}>60 FPS</option>
                      <option value={30}>30 FPS</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-400 mb-1">鏡頭方向</label>
                    <button
                      type="button"
                      disabled={isRecordingCam || isAnalyzing}
                      onClick={() => {
                        const nextFacing = camFacing === 'environment' ? 'user' : 'environment';
                        setCamFacing(nextFacing);
                        if (isCameraActive) {
                          void startCameraStream(camResolution, nextFacing, camTargetFps);
                        }
                      }}
                      className="w-full bg-[#070a12] hover:bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-slate-200 font-medium flex items-center justify-center gap-1.5"
                    >
                      <SwitchCamera className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{camFacing === 'environment' ? '後鏡頭 (拍投手)' : '前鏡頭 (自拍)'}</span>
                    </button>
                  </div>
                </div>

                {cameraError && (
                  <div className="bg-rose-950/40 border border-rose-500/40 rounded-lg px-3 py-2 text-rose-300 text-[11px] flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{cameraError}</span>
                  </div>
                )}

                {/* 相機預覽畫面 */}
                <div className="relative aspect-video w-full max-h-64 bg-black rounded-xl border border-slate-800 overflow-hidden flex items-center justify-center">
                  <video
                    ref={liveCameraVideoRef}
                    playsInline
                    muted
                    autoPlay
                    className={`w-full h-full object-contain ${isCameraActive ? 'block' : 'hidden'}`}
                  />

                  {isCameraActive && (
                    <>
                      {/* 投手站位對齊參考線 */}
                      <div className="pointer-events-none absolute inset-0 border border-emerald-400/20">
                        <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-cyan-400/25" />
                        <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-cyan-400/25" />
                      </div>

                      {streamInfo && (
                        <div className="absolute top-2.5 left-2.5 bg-slate-950/85 backdrop-blur border border-slate-700/70 rounded px-2 py-1 text-[10px] font-mono text-cyan-300">
                          串流: {streamInfo.width}×{streamInfo.height} @ {streamInfo.fps} fps
                        </div>
                      )}

                      {isRecordingCam && (
                        <div className="absolute top-2.5 right-2.5 bg-rose-600/90 text-white rounded px-2.5 py-1 text-[11px] font-mono font-bold flex items-center gap-1.5 animate-pulse">
                          <span className="w-2 h-2 rounded-full bg-white" />
                          <span>
                            REC {recordingSec.toFixed(1)}s
                            {recordedFrameCount > 0 ? ` · ${recordedFrameCount} 幀` : ''}
                          </span>
                        </div>
                      )}
                    </>
                  )}

                  {!isCameraActive && (
                    <div className="p-6 text-center flex flex-col items-center gap-3">
                      <Camera className="w-9 h-9 text-emerald-400/80" />
                      <div className="text-xs text-slate-300 font-medium">
                        啟動裝置相機直接拍攝投球動作（支援 240p / 120p 與高幀率擷取）
                      </div>
                      <button
                        type="button"
                        onClick={() => void startCameraStream()}
                        className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
                      >
                        <Camera className="w-4 h-4" />
                        <span>開啟相機預覽</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* 拍攝操作按鈕列 */}
                {isCameraActive && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={isRecordingCam}
                      onClick={stopCameraStream}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs disabled:opacity-40"
                    >
                      關閉相機
                    </button>

                    <div className="flex items-center gap-2">
                      {!isRecordingCam ? (
                        <button
                          type="button"
                          onClick={handleStartRecording}
                          className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-lg shadow-rose-950/50"
                        >
                          <Circle className="w-3.5 h-3.5 fill-current" />
                          <span>開始拍攝錄影</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleStopRecording}
                          className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                          <span>停止錄影並載入分析</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {selectedFile && !isRecordingCam && (
                  <div className="bg-emerald-950/30 border border-emerald-700/50 rounded-lg px-3 py-2 text-[11px] text-emerald-300 flex items-center justify-between gap-2">
                    <span>
                      已擷取影片：<strong>{selectedFile.name}</strong> ({videoDuration.toFixed(2)}s ·{' '}
                      {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)
                    </span>
                    <span className="font-mono text-cyan-300">可於下方設定區間後開始分析</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 影格修剪範圍 (Trim) */}
          {videoDuration > 0 && (
            <div className="bg-[#111726] p-4 rounded-lg border border-slate-800 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-cyan-400" />
                  <span>分析時間區間 (選填)</span>
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-400 font-mono">
                    {effectiveStart.toFixed(2)}s ~ {effectiveEnd.toFixed(2)}s
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setStartSecStr('0');
                      setEndSecStr(videoDuration.toFixed(2));
                    }}
                    className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-cyan-400 font-mono transition-colors"
                  >
                    重設全片
                  </button>
                </div>
              </div>

              {previewUrl && (
                <div className="flex flex-col gap-2 bg-[#070a12] p-2.5 rounded-lg border border-slate-800/80">
                  <video
                    ref={previewVideoRef}
                    src={previewUrl}
                    controls
                    muted
                    playsInline
                    className="w-full max-h-44 rounded bg-black object-contain"
                  />
                  <div className="flex flex-wrap items-center justify-end gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        if (previewVideoRef.current) {
                          setStartSecStr(previewVideoRef.current.currentTime.toFixed(2));
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 font-mono transition-colors"
                    >
                      設目前時間為起點
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (previewVideoRef.current) {
                          setEndSecStr(previewVideoRef.current.currentTime.toFixed(2));
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 font-mono transition-colors"
                    >
                      設目前時間為終點
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-slate-400 mb-1">起始時間 (秒，選填)</label>
                  <input
                    type="number"
                    step="any"
                    value={startSecStr}
                    placeholder="選填"
                    onChange={(e) => setStartSecStr(e.target.value)}
                    className="w-full bg-[#070a12] border border-slate-700 rounded px-3 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">結束時間 (秒，選填)</label>
                  <input
                    type="number"
                    step="any"
                    value={endSecStr}
                    placeholder="選填"
                    onChange={(e) => setEndSecStr(e.target.value)}
                    className="w-full bg-[#070a12] border border-slate-700 rounded px-3 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 鏡頭與相機設定 */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-slate-400 mb-1">相機視角 (必填)</label>
              <select
                value={cameraRole}
                onChange={(e) => setCameraRole(e.target.value as CameraRole)}
                className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
              >
                <option value="Camera B side">Camera B: 側面</option>
                <option value="Camera A back">Camera A: 本壘後方</option>
                <option value="Camera C front">Camera C: 捕手正面</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">實體錄影影格率 (必填)</label>
              <select
                value={captureFps}
                onChange={(e) => setCaptureFps(parseInt(e.target.value, 10))}
                className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
              >
                <option value={240}>240 FPS</option>
                <option value={120}>120 FPS</option>
                <option value={60}>60 FPS</option>
                <option value={30}>30 FPS</option>
                <option value={480}>480 FPS</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">MediaPipe 模型精度 (必填)</label>
              <select
                value={model}
                onChange={(e) => {
                  const next = e.target.value as 'heavy' | 'full' | 'lite';
                  setModel(next);
                  void preloadPoseModel(next);
                }}
                className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
              >
                <option value="full">Full · 推薦預設 (高速且高精度)</option>
                <option value="lite">Lite · 極速模式 (手機/長片推薦)</option>
                <option value="heavy">Heavy · 最高負載 (30 MB · 較慢)</option>
              </select>
            </div>
          </div>

          {/* 投球情境屬性 */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-slate-400 mb-1">投球球種 (選填)</label>
              <select
                value={pitchType}
                onChange={(e) => setPitchType(e.target.value as PitchType)}
                className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
              >
                <option value="fastball">四縫線速球</option>
                <option value="twoseam">二縫線速球</option>
                <option value="sinker">伸卡球</option>
                <option value="cutter">卡特球</option>
                <option value="slider">滑球</option>
                <option value="sweeper">橫掃滑球 (Sweeper)</option>
                <option value="curve">曲球</option>
                <option value="knuckle_curve">彈指曲球 (Knuckle Curve)</option>
                <option value="change">變速球</option>
                <option value="splitter">指叉球</option>
                <option value="other">其他</option>
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-slate-400">
                  球速 ({ballSpeedUnit === 'kph' ? 'km/h' : 'mph'}，選填)
                </label>
                <div className="inline-flex rounded border border-slate-700 overflow-hidden text-[10px] font-mono">
                  <button
                    type="button"
                    onClick={() => {
                      if (ballSpeedUnit === 'kph') return;
                      setBallSpeedUnit('kph');
                      setBallSpeedInput(
                        ballSpeedKph !== undefined ? ballSpeedKph.toFixed(1) : ''
                      );
                    }}
                    className={`px-1.5 py-0.5 transition-colors ${
                      ballSpeedUnit === 'kph'
                        ? 'bg-cyan-600 text-white font-bold'
                        : 'bg-[#070a12] text-slate-400 hover:text-white'
                    }`}
                  >
                    km/h
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (ballSpeedUnit === 'mph') return;
                      setBallSpeedUnit('mph');
                      setBallSpeedInput(
                        ballSpeedKph !== undefined ? kphToMph(ballSpeedKph).toFixed(1) : ''
                      );
                    }}
                    className={`px-1.5 py-0.5 transition-colors ${
                      ballSpeedUnit === 'mph'
                        ? 'bg-cyan-600 text-white font-bold'
                        : 'bg-[#070a12] text-slate-400 hover:text-white'
                    }`}
                  >
                    mph
                  </button>
                </div>
              </div>
              <input
                type="number"
                step="0.5"
                placeholder={ballSpeedUnit === 'kph' ? '例如 135 (選填)' : '例如 84 (選填)'}
                value={ballSpeedInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setBallSpeedInput(raw);
                  const val = parseFloat(raw);
                  if (!raw.trim() || !Number.isFinite(val) || val <= 0) {
                    setBallSpeedKph(undefined);
                  } else if (ballSpeedUnit === 'kph') {
                    setBallSpeedKph(Number(val.toFixed(1)));
                  } else {
                    setBallSpeedKph(Number(mphToKph(val).toFixed(1)));
                  }
                }}
                className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
              />
              {ballSpeedKph !== undefined && ballSpeedKph > 0 && (
                <div className="text-[10px] text-cyan-400/90 font-mono mt-1">
                  {ballSpeedUnit === 'kph'
                    ? `≈ ${kphToMph(ballSpeedKph).toFixed(1)} mph`
                    : `≈ ${ballSpeedKph.toFixed(1)} km/h`}
                </div>
              )}
            </div>

            <div>
              <label className="block text-slate-400 mb-1">轉速 (rpm，選填)</label>
              <input
                type="number"
                placeholder="選填"
                value={spinRpm || ''}
                onChange={(e) =>
                  setSpinRpm(e.target.value ? parseInt(e.target.value, 10) : undefined)
                }
                className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white font-mono focus:border-cyan-500 focus:outline-none"
              />
            </div>
          </div>

          {/* 本機資料庫與影片儲存選項 */}
          <div className="bg-[#111726] p-3.5 rounded-lg border border-slate-800 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-white flex items-center gap-1.5">
                <Database className="w-4 h-4 text-cyan-400" />
                <span>影片儲存方式 (選填)</span>
              </span>
              {storageDiag && (
                <span className="text-[11px] font-mono text-slate-400">
                  {storageDiag.savedVideoCount} 部 ({(storageDiag.savedVideoBytes / (1024 * 1024)).toFixed(1)} MB)
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => handleToggleKeepVideo(true)}
                className={`text-left p-2.5 rounded-lg border transition-colors ${
                  keepVideo
                    ? 'bg-cyan-950/40 border-cyan-500/60 text-white'
                    : 'bg-[#090d16] border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="font-bold text-xs flex items-center justify-between">
                  <span>保留原影片於本機 IndexedDB</span>
                  {keepVideo && <span className="text-[10px] text-cyan-400 font-mono">已選擇</span>}
                </div>
              </button>

              <button
                type="button"
                disabled={isAnalyzing}
                onClick={() => handleToggleKeepVideo(false)}
                className={`text-left p-2.5 rounded-lg border transition-colors ${
                  !keepVideo
                    ? 'bg-emerald-950/35 border-emerald-500/60 text-white'
                    : 'bg-[#090d16] border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="font-bold text-xs flex items-center justify-between">
                  <span>僅本次記憶體播放</span>
                  {!keepVideo && (
                    <span className="text-[10px] text-emerald-400 font-mono">已選擇</span>
                  )}
                </div>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
              {storageActionMsg ? (
                <span className="text-[10px] text-slate-400">{storageActionMsg}</span>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isAnalyzing || isStorageBusy}
                  onClick={handleResetDb}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] flex items-center gap-1 border border-slate-700 transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3 h-3 text-cyan-400 ${isStorageBusy ? 'animate-spin' : ''}`} />
                  <span>重連資料庫</span>
                </button>
                <button
                  type="button"
                  disabled={isAnalyzing || isStorageBusy}
                  onClick={handleClearVideoCache}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-rose-950/60 text-slate-200 hover:text-rose-200 text-[11px] flex items-center gap-1 border border-slate-700 hover:border-rose-700/60 transition-colors disabled:opacity-50"
                >
                  <Trash2 className="w-3 h-3 text-rose-400" />
                  <span>清除舊影片快取</span>
                </button>
              </div>
            </div>
          </div>

          {/* 分析進度條 */}
          {isAnalyzing && (
            <div className="bg-[#111726] border border-cyan-500/40 p-4 rounded-xl flex flex-col gap-2.5 animate-pulse">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-cyan-400 font-bold flex items-center gap-2">
                  <Activity className="w-4 h-4 animate-spin text-cyan-400" />
                  {analysisProgress.statusText || '正在執行單鏡頭逆向動力學運算…'}
                </span>
                <span className="text-white font-bold">{analysisProgress.percent}%</span>
              </div>
              <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
                <div
                  className="bg-gradient-to-r from-cyan-500 to-blue-500 h-full transition-all duration-300"
                  style={{ width: `${analysisProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {/* 底部按鈕 */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={onClose}
              className="px-4 py-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium transition-colors disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={isAnalyzing || !selectedFile || isRecordingCam}
              className="px-6 py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-bold flex items-center gap-2 transition-colors shadow-lg shadow-cyan-900/30 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Sparkles className="w-4 h-4" />
              <span>{isAnalyzing ? '分析運算中…' : '開始姿態追蹤與力學分析'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
