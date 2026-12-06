import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  User,
  Sliders,
  Scale,
  Sparkles,
  Download,
  AlertCircle,
  FileSpreadsheet,
  BookOpen,
  UploadCloud,
  Activity,
  Cloud,
  Check,
  Loader2,
  ShieldAlert,
} from 'lucide-react';

import type { User as FirebaseUser } from 'firebase/auth';
import { Header } from './components/Header';
import { PitchViewer } from './components/PitchViewer';
import { BiomechChart } from './components/BiomechChart';
import { RiskAssessment } from './components/RiskAssessment';
import { PitcherProfileModal } from './components/PitcherProfileModal';
import { NewAnalysisModal } from './components/NewAnalysisModal';
import { MultiCamSync } from './components/MultiCamSync';
import { HistoryView } from './components/HistoryView';
import { AiCoachChat } from './components/AiCoachChat';
import { TutorialModal } from './components/TutorialModal';
import { GuidedTourOverlay } from './components/GuidedTourOverlay';
// [DEV_BYPASS_AUTH - 上線前取消註解以還原登入註冊介面]
// import { AuthGate } from './components/AuthGate';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { CoachDashboard } from './components/CoachDashboard';
import { DownloadPage } from './components/DownloadPage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/PWAInstallControl';
import {
  parseDynamicsCsvToTimeSeries,
  applyLandmarksToRawCsv,
  buildPyodideFramesFromLandmarks,
  formatBallSpeedDual,
} from './utils/dynamicsParser';

import {
  AuthSession,
  // [DEV_BYPASS_AUTH] restoreAuthSession,
  // [DEV_BYPASS_AUTH] logoutUser,
} from './services/authService';
import {
  firebaseAuth,
  signInWithGoogleForCloud,
  signOutCloud,
  subscribeCloudAuth,
} from './services/firebaseClient';
import {
  CloudSyncDiagnosticError,
  CloudSyncDiagnostics,
  isValidTeamCodeFormat,
  normalizeTeamCode,
  syncPitchRecordToCloud,
} from './services/cloudTeamService';
import { CloudSyncDiagnosticModal } from './components/CloudSyncDiagnosticModal';

import {
  PitcherProfile,
  SessionMeta,
  DynamicsMetrics,
  LandmarksRecord,
  TimeSeriesPoint,
  PITCH_TYPE_LABELS,
} from './types/biomech';

import {
  getPitchers,
  savePitcher,
  saveSessionMeta,
  saveSessionData,
  saveLandmarks,
  saveVideoBlob,
  getPitcherHistory,
  getAllUserSessions,
  getSessionMeta,
  getSessionData,
  getLandmarks,
  getVideoBlob,
  deleteSession,
  deletePitcher,
  setStorageUserScope,
} from './services/storageService';

import { parseMp4Times } from './services/mp4Parser';
import {
  initPoseLandmarker,
  seekVideo,
  getPoseInputSource,
} from './services/mediaPipeService';
import { sanitizePoseSequence, RawLandmark4 } from './services/poseSanitizer';
import {
  initPyodide,
  runKinematicsFinalize,
  runInverseDynamics,
} from './services/pyodideService';

const EMPTY_LANDMARKS: LandmarksRecord = {
  video_fps: 240,
  capture_fps: 240,
  width: 1280,
  height: 720,
  n_frames: 0,
  pts: [],
  handedness: 'R',
  frames: [],
};

const CSV_JOINT_Z_TO_IDX: [string, number][] = [
  ['l_shoulder_z', 11],
  ['r_shoulder_z', 12],
  ['l_elbow_z', 13],
  ['r_elbow_z', 14],
  ['l_wrist_z', 15],
  ['r_wrist_z', 16],
  ['l_pinky_z', 17],
  ['r_pinky_z', 18],
  ['l_index_z', 19],
  ['r_index_z', 20],
  ['l_hip_z', 23],
  ['r_hip_z', 24],
  ['l_ankle_z', 27],
  ['r_ankle_z', 28],
];

function ensureLandmarksZFromCsv(lm: LandmarksRecord, rawCsv?: string): LandmarksRecord {
  if (lm.Z && lm.Z.length > 0) return lm;
  if (!rawCsv) return lm;
  const lines = rawCsv.trim().split('\n');
  if (lines.length < 2) return lm;
  const headers = lines[0].split(',').map((h) => h.trim());
  const hIdx = new Map<string, number>();
  headers.forEach((h, i) => hIdx.set(h, i));
  const frameCol = hIdx.get('frame');
  const mappedCols = CSV_JOINT_Z_TO_IDX.map(([colName, jIdx]) => ({
    col: hIdx.get(colName),
    jIdx,
  })).filter((item): item is { col: number; jIdx: number } => item.col !== undefined);
  if (mappedCols.length === 0) return lm;

  const denseZ: (number[] | undefined)[] = new Array(lm.n_frames || lm.frames.length);
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const fIdx = frameCol !== undefined ? parseInt(cols[frameCol] || '', 10) : i - 1;
    if (!Number.isFinite(fIdx) || fIdx < 0 || fIdx >= denseZ.length) continue;
    const zArr = new Array(33).fill(0);
    for (const { col, jIdx } of mappedCols) {
      const val = parseFloat(cols[col] || '0');
      zArr[jIdx] = Number.isFinite(val) ? val : 0;
    }
    denseZ[fIdx] = zArr;
  }
  return { ...lm, Z: denseZ };
}

const EMPTY_METRICS: DynamicsMetrics = {
  events: {
    fc_ms: 0,
    mer_ms: 0,
    br_ms: 0,
    source: 'auto',
    mer_source: 'auto',
  },
  peak_elbow_medial_force_N: null,
  peak_elbow_medial_force_kgf: null,
  peak_elbow_medial_force_pct_BW: null,
  medial_force_time_rel_BR_ms: null,
  peak_elbow_varus_torque_Nm: null,
  varus_torque_time_rel_BR_ms: null,
  peak_elbow_flexion_torque_Nm: null,
  flexion_torque_time_rel_BR_ms: null,
  peak_hand_speed_m_s: null,
  fs_hz: 240,
  cutoff_hz: 13.4,
  scale_consistency_upperarm_vs_forearm: 1.0,
  warnings: [],
  accuracy_note: '等待載入影片',
  phases: {},
  kinematics: {},
};

const INITIAL_PITCHER: PitcherProfile = {
  name: '',
  handedness: 'R',
  height_cm: undefined,
  weight_kg: undefined,
  age: undefined,
};

const INITIAL_META: SessionMeta = {
  sid: 'pending',
  pitcher_name: '',
  handedness: 'R',
  height_cm: undefined,
  weight_kg: undefined,
  age: undefined,
  camera_role: 'Camera B side',
  fps: 240,
  created_at: new Date().toISOString(),
};

// [DEV_BYPASS_AUTH - 開發除錯用暫時免登入工作階段；上線還原 AuthGate 後可移除]
const DEV_BYPASS_SESSION: AuthSession = {
  username: 'dev_debug',
  displayName: '開發除錯模式',
  role: 'coach',
  loginAt: new Date().toISOString(),
  provider: 'local',
};

export default function App() {
  const [currentUser, setCurrentUser] = useState<AuthSession | null>(() => {
    setStorageUserScope(DEV_BYPASS_SESSION.username);
    return DEV_BYPASS_SESSION;
  });
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(false);
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState<boolean>(false);

  const [appMode, setAppMode] = useState<'athlete' | 'coach'>('athlete');
  const [cloudUser, setCloudUser] = useState<FirebaseUser | null>(firebaseAuth.currentUser);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<{
    state: 'idle' | 'syncing' | 'synced' | 'needsAuth' | 'error';
    message: string;
    teamCode?: string;
    recordId?: string;
    diagnostics?: CloudSyncDiagnostics | null;
  }>({ state: 'idle', message: '' });
  const [isCloudDiagOpen, setIsCloudDiagOpen] = useState<boolean>(false);
  const [cloudSyncMode, setCloudSyncMode] = useState<'full' | 'summary'>(() => {
    try {
      return localStorage.getItem('pitchmetrics_cloud_sync_mode') === 'summary' ? 'summary' : 'full';
    } catch {
      return 'full';
    }
  });
  const updateCloudSyncMode = useCallback((mode: 'full' | 'summary') => {
    setCloudSyncMode(mode);
    try {
      localStorage.setItem('pitchmetrics_cloud_sync_mode', mode);
    } catch {
      // ignore localStorage errors
    }
  }, []);
  const [lastSyncContext, setLastSyncContext] = useState<{
    meta: SessionMeta;
    metrics: DynamicsMetrics;
    teamCode?: string;
    extra?: {
      landmarks?: LandmarksRecord | null;
      rawCsv?: string;
      calibrationFactor?: number;
    };
  } | null>(null);

  const [activeTab, setActiveTab] = useState<'analysis' | 'aicoach' | 'multicam' | 'history' | 'download'>('analysis');
  const [isTutorialOpen, setIsTutorialOpen] = useState<boolean>(false);
  const [isGuidedTourOpen, setIsGuidedTourOpen] = useState<boolean>(false);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [hasLoadedData, setHasLoadedData] = useState<boolean>(false);

  // 投手資料 (初始為待載入狀態，刪除預載虛擬假人)
  const [pitcher, setPitcher] = useState<PitcherProfile>(INITIAL_PITCHER);
  const [pitchersList, setPitchersList] = useState<PitcherProfile[]>([]);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);

  // 當前投球分析會話
  const [currentMeta, setCurrentMeta] = useState<SessionMeta>(INITIAL_META);
  const [dynamicsMetrics, setDynamicsMetrics] = useState<DynamicsMetrics>(EMPTY_METRICS);
  const [landmarksRecord, setLandmarksRecord] = useState<LandmarksRecord>(EMPTY_LANDMARKS);
  const [timeSeriesData, setTimeSeriesData] = useState<TimeSeriesPoint[]>([]);
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);

  // 影格與分期標記
  const [currentFrame, setCurrentFrame] = useState<number>(0);
  const [manualMarkers, setManualMarkers] = useState<{ fc?: number; mer?: number; br?: number }>({});
  const [calibrationFactor, setCalibrationFactor] = useState<number>(1.0);

  // 分析進度與彈窗狀態
  const [isAnalysisModalOpen, setIsAnalysisModalOpen] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState({ percent: 0, statusText: '' });
  const [isRecalculating, setIsRecalculating] = useState(false);

  // 歷史記錄
  const [historySessions, setHistorySessions] = useState<SessionMeta[]>([]);
  const [allUserSessions, setAllUserSessions] = useState<SessionMeta[]>([]);

  // 對比模式狀態 (Compare Mode)
  const [isCompareMode, setIsCompareMode] = useState<boolean>(false);
  const [compareData, setCompareData] = useState<{
    meta: SessionMeta;
    data: any;
    lm: LandmarksRecord;
    timeSeries: TimeSeriesPoint[];
  } | null>(null);

  // 載入指定的對比投球會話
  const handleSelectCompareSession = useCallback(async (sid: string) => {
    try {
      const meta = await getSessionMeta(sid);
      const data = await getSessionData(sid);
      const lm = await getLandmarks(sid);
      if (meta && data && lm) {
        const ptsList = parseDynamicsCsvToTimeSeries(
          data.dyn_csv,
          data.dyn_metrics?.events?.br_ms || 0
        );
        setCompareData({
          meta,
          data,
          lm: ensureLandmarksZFromCsv(lm, data.raw_csv),
          timeSeries: ptsList,
        });
        setIsCompareMode(true);
      }
    } catch (err) {
      console.error('載入對比 Session 失敗', err);
    }
  }, []);

  // 啟動時訂閱 Firebase Google 雲端狀態（登入驗證目前於開發除錯期間暫時註解略過）
  useEffect(() => {
    // [DEV_BYPASS_AUTH - 開發結束後取消下方註解並移除 DEV_BYPASS_SESSION，即可恢復開機安全登入介面]
    // setIsAuthChecking(true);
    // restoreAuthSession()
    //   .then((session) => {
    //     setCurrentUser(session);
    //   })
    //   .finally(() => {
    //     setIsAuthChecking(false);
    //   });
    setStorageUserScope(DEV_BYPASS_SESSION.username);
    setCurrentUser(DEV_BYPASS_SESSION);
    setIsAuthChecking(false);

    const unsub = subscribeCloudAuth((u) => {
      setCloudUser(u);
    });
    return () => unsub();
  }, []);

  // 新用戶首次進入畫面時自動啟動互動式引導導覽（保留右上與橫幅重開入口供忘記時隨時查看）
  const tourSeenStorageKey = `pitchmetrics_tour_seen:${currentUser?.username || 'default'}`;

  useEffect(() => {
    if (isAuthChecking || !currentUser || appMode !== 'athlete' || activeTab !== 'analysis') {
      return;
    }
    try {
      const seen = localStorage.getItem(tourSeenStorageKey);
      if (seen !== 'true') {
        const timer = window.setTimeout(() => {
          setIsGuidedTourOpen(true);
        }, 380);
        return () => window.clearTimeout(timer);
      }
    } catch {
      // ignore localStorage errors
    }
  }, [isAuthChecking, currentUser, appMode, activeTab, tourSeenStorageKey]);

  const markGuidedTourSeen = useCallback(() => {
    try {
      localStorage.setItem(tourSeenStorageKey, 'true');
    } catch {
      // ignore localStorage errors
    }
  }, [tourSeenStorageKey]);

  const triggerCloudSync = useCallback(
    async (
      targetMeta: SessionMeta,
      targetMetrics: DynamicsMetrics,
      overrideCode?: string,
      extra?: {
        landmarks?: LandmarksRecord | null;
        rawCsv?: string;
        calibrationFactor?: number;
        forceNewRecordId?: boolean;
        skipPosePacket?: boolean;
      }
    ) => {
      const code = normalizeTeamCode(overrideCode ?? targetMeta.team_code ?? pitcher.team_code);
      if (!isValidTeamCodeFormat(code)) {
        return;
      }
      setLastSyncContext({
        meta: targetMeta,
        metrics: targetMetrics,
        teamCode: code,
        extra: {
          landmarks: extra?.landmarks,
          rawCsv: extra?.rawCsv,
          calibrationFactor: extra?.calibrationFactor,
        },
      });
      if (!firebaseAuth.currentUser) {
        setCloudSyncStatus({
          state: 'needsAuth',
          teamCode: code,
          recordId: targetMeta.sid,
          diagnostics: null,
          message: `已設定球隊 ${code}，連結 Google 帳號即可同步至教練端`,
        });
        return;
      }

      const effectiveSkipPose = extra?.skipPosePacket ?? (cloudSyncMode === 'summary');

      setCloudSyncStatus({
        state: 'syncing',
        teamCode: code,
        recordId: targetMeta.sid,
        diagnostics: null,
        message: effectiveSkipPose
          ? '正在僅同步摘要至教練端…'
          : '正在同步完整骨架與力學至教練端…',
      });
      try {
        let resolvedRawCsv = extra?.rawCsv;
        if (!resolvedRawCsv && targetMeta.sid && targetMeta.sid !== 'pending') {
          const sData = await getSessionData(targetMeta.sid).catch(() => null);
          resolvedRawCsv = sData?.raw_csv;
        }

        const allowPoseFallback =
          cloudSyncMode === 'full' && extra?.skipPosePacket === undefined;

        const synced = await syncPitchRecordToCloud({
          teamCode: code,
          meta: { ...targetMeta, team_code: code },
          metrics: targetMetrics,
          landmarks: extra?.landmarks ?? landmarksRecord,
          rawCsv: resolvedRawCsv,
          calibrationFactor: extra?.calibrationFactor ?? calibrationFactor,
          forceNewRecordId: extra?.forceNewRecordId,
          skipPosePacket: effectiveSkipPose,
          requirePosePacket: !effectiveSkipPose,
          allowPoseFallback,
        });
        const hasSyncedPose = Boolean(synced.pose_packet);
        const isDegradedSummary = !hasSyncedPose && cloudSyncMode === 'full' && !effectiveSkipPose;
        setCloudSyncStatus({
          state: 'synced',
          teamCode: code,
          recordId: synced.record_id,
          diagnostics: null,
          message: hasSyncedPose
            ? `已同步完整骨架至教練端 (${code})`
            : isDegradedSummary
            ? '已降級僅同步摘要至教練端（請確認 Firebase Console 已發布最新 firestore.rules 以啟用骨架同步）'
            : `已僅同步摘要至教練端 (${code})`,
        });
        setIsCloudDiagOpen(false);
      } catch (err: any) {
        const diagErr = err as CloudSyncDiagnosticError;
        const msg = err?.message || '雲端同步失敗';
        const isPermErr =
          Boolean(diagErr?.diagnostics?.isPermissionError) ||
          msg.toLowerCase().includes('missing or insufficient permissions');
        setCloudSyncStatus({
          state: 'error',
          teamCode: code,
          recordId: diagErr?.diagnostics?.targetRecordId || targetMeta.sid,
          diagnostics: diagErr?.diagnostics ?? null,
          message: msg,
        });
        if (isPermErr) {
          setIsCloudDiagOpen(true);
        }
      }
    },
    [pitcher.team_code, landmarksRecord, calibrationFactor, cloudSyncMode]
  );

  const handleConnectGoogle = useCallback(async () => {
    try {
      await signInWithGoogleForCloud();
      if (hasLoadedData && pitcher.team_code && currentMeta.sid !== 'pending') {
        await triggerCloudSync(currentMeta, dynamicsMetrics, pitcher.team_code);
      }
    } catch (err: any) {
      setCloudSyncStatus({
        state: 'error',
        message: err?.message || 'Google 雲端登入取消或失敗',
      });
    }
  }, [hasLoadedData, pitcher.team_code, currentMeta, dynamicsMetrics, triggerCloudSync]);

  const handleDisconnectGoogle = useCallback(async () => {
    await signOutCloud();
    setCloudSyncStatus({ state: 'idle', message: '' });
  }, []);

  // 載入投手列表與歷史記錄（僅在已驗證登入後讀取該帳號名下資料）
  const refreshStorage = useCallback(async () => {
    if (!currentUser) return;
    try {
      const [pList, allSess] = await Promise.all([
        getPitchers(),
        getAllUserSessions(),
      ]);
      setPitchersList(pList);
      setAllUserSessions(allSess);
      if (pitcher.name && pitcher.name.trim() !== '') {
        const hList = await getPitcherHistory(pitcher.name);
        setHistorySessions(hList);
      } else {
        setHistorySessions(allSess);
      }
    } catch (e) {
      console.warn('讀取 IndexedDB 歷史記錄異常', e);
    }
  }, [currentUser, pitcher.name]);

  useEffect(() => {
    if (currentUser) {
      refreshStorage();
    }
  }, [currentUser, refreshStorage]);

  // [DEV_BYPASS_AUTH - 開發結束取消 AuthGate 註解時，此函式供 AuthGate.onAuthenticated 呼叫]
  // const handleAuthenticated = useCallback((session: AuthSession) => {
  //   setCurrentUser(session);
  //   setCloudUser(firebaseAuth.currentUser);
  //   setPitcher(INITIAL_PITCHER);
  //   setCurrentMeta(INITIAL_META);
  //   setDynamicsMetrics(EMPTY_METRICS);
  //   setLandmarksRecord(EMPTY_LANDMARKS);
  //   setTimeSeriesData([]);
  //   setVideoBlob(null);
  //   setCompareData(null);
  //   setIsCompareMode(false);
  //   setHasLoadedData(false);
  //   setActiveTab('analysis');
  // }, []);

  const handleLogout = useCallback(() => {
    // [DEV_BYPASS_AUTH - 開發結束後取消下方註解還原真實登出至登入畫面]
    // logoutUser();
    // setCurrentUser(null);
    setStorageUserScope(DEV_BYPASS_SESSION.username);
    setCurrentUser(DEV_BYPASS_SESSION);
    setCloudUser(firebaseAuth.currentUser);
    setCloudSyncStatus({ state: 'idle', message: '' });
    setPitcher(INITIAL_PITCHER);
    setCurrentMeta(INITIAL_META);
    setDynamicsMetrics(EMPTY_METRICS);
    setLandmarksRecord(EMPTY_LANDMARKS);
    setTimeSeriesData([]);
    setVideoBlob(null);
    setCompareData(null);
    setIsCompareMode(false);
    setHasLoadedData(false);
    setActiveTab('analysis');
    setStorageNotice('目前處於開發除錯免登入模式，已重設工作區畫面（登入/註冊介面已暫時註解停用）。');
  }, []);

  // 影格時間換算
  const fps = landmarksRecord.capture_fps || 240;
  const currentTimeMs = useMemo(() => (currentFrame / fps) * 1000, [currentFrame, fps]);

  // 標記 FC, MER, BR
  const handleSetMarker = async (type: 'fc' | 'mer' | 'br', frame: number) => {
    const updated = { ...manualMarkers, [type]: frame };
    setManualMarkers(updated);

    // 即刻觸發動力學重新計算
    await recalculateWithMarkers(updated, calibrationFactor);
  };

  const handleClearMarkers = async () => {
    setManualMarkers({});
    await recalculateWithMarkers({}, calibrationFactor);
  };

  // 使用指定標記與校正係數重新計算
  const recalculateWithMarkers = async (
    markers: { fc?: number; mer?: number; br?: number },
    calFactor: number
  ) => {
    setIsRecalculating(true);
    try {
      const fcMs = markers.fc !== undefined ? (markers.fc / fps) * 1000 : null;
      const merMs = markers.mer !== undefined ? (markers.mer / fps) * 1000 : null;
      const brMs = markers.br !== undefined ? (markers.br / fps) * 1000 : null;

      // 如果有真實 session CSV 則調用 Pyodide 重新計算
      const sessionData = await getSessionData(currentMeta.sid);
      if (sessionData && sessionData.raw_csv) {
        const result = await runInverseDynamics(
          sessionData.raw_csv,
          JSON.stringify(currentMeta),
          {
            fc_ms: fcMs,
            mer_ms: merMs,
            br_ms: brMs,
            calibration_factor: calFactor,
          }
        );

        setDynamicsMetrics(result.metrics);
        sessionData.dyn_csv = result.csv;
        sessionData.dyn_metrics = result.metrics;
        await saveSessionData(currentMeta.sid, sessionData);

        // 重新解析 CSV 到時間序列點
        setTimeSeriesData(
          parseDynamicsCsvToTimeSeries(result.csv, result.metrics.events.br_ms)
        );

        // 若有設定球隊代碼，背景同步更新教練端數據與骨架封包
        await triggerCloudSync(currentMeta, result.metrics, undefined, {
          landmarks: landmarksRecord,
          rawCsv: sessionData.raw_csv,
          calibrationFactor: calFactor,
        });
      }
    } catch (err) {
      console.error('重新計算力學數據失敗', err);
    } finally {
      setIsRecalculating(false);
    }
  };

  // 套用手動拖曳關節座標修正，同步更新運動學 / 逆動力學 / 雲端教練紀錄
  const handleApplyJointCorrections = async (updatedLandmarks: LandmarksRecord) => {
    setIsRecalculating(true);
    try {
      const sid = currentMeta.sid;
      const sessionData = sid && sid !== 'pending' ? await getSessionData(sid).catch(() => null) : null;
      const syncedLandmarks = ensureLandmarksZFromCsv(updatedLandmarks, sessionData?.raw_csv);
      setLandmarksRecord(syncedLandmarks);

      if (sid && sid !== 'pending') {
        try {
          await saveLandmarks(sid, syncedLandmarks);
        } catch (dbErr) {
          console.warn('更新本機骨架座標快取失敗，繼續記憶體重算', dbErr);
        }
      }

      if (sessionData && sessionData.raw_csv) {
        const patchedRawCsv = applyLandmarksToRawCsv(sessionData.raw_csv, syncedLandmarks);
        let finalRawCsv = patchedRawCsv;

        try {
          const pyodideFrames = buildPyodideFramesFromLandmarks(patchedRawCsv, syncedLandmarks);
          if (pyodideFrames.length >= 10) {
            const finalized = await runKinematicsFinalize(
              JSON.stringify(pyodideFrames),
              JSON.stringify(currentMeta)
            );
            finalRawCsv = finalized.raw_csv || patchedRawCsv;
            sessionData.kinematics_csv = finalized.kinematics_csv;
            sessionData.legacy_csv = finalized.legacy_csv;
            sessionData.metrics = finalized.metrics;
          }
        } catch (finErr) {
          console.warn('運動學 CSV 同步重建跳過，改以原始 CSV 直接重算動力學', finErr);
        }

        const fcMs = manualMarkers.fc !== undefined ? (manualMarkers.fc / fps) * 1000 : null;
        const merMs = manualMarkers.mer !== undefined ? (manualMarkers.mer / fps) * 1000 : null;
        const brMs = manualMarkers.br !== undefined ? (manualMarkers.br / fps) * 1000 : null;

        const dynResult = await runInverseDynamics(finalRawCsv, JSON.stringify(currentMeta), {
          fc_ms: fcMs,
          mer_ms: merMs,
          br_ms: brMs,
          calibration_factor: calibrationFactor,
        });

        sessionData.raw_csv = finalRawCsv;
        sessionData.dyn_csv = dynResult.csv;
        sessionData.dyn_metrics = dynResult.metrics;
        setDynamicsMetrics(dynResult.metrics);
        setTimeSeriesData(
          parseDynamicsCsvToTimeSeries(dynResult.csv, dynResult.metrics.events.br_ms)
        );

        const mt = dynResult.metrics;
        const ph = mt.phases || {};
        const updatedMeta: SessionMeta = {
          ...currentMeta,
          summary: {
            varus_cocking: ph.cocking?.varus_peak_Nm,
            varus_accel: ph.acceleration?.varus_peak_Nm,
            medial_cocking: ph.cocking?.medial_peak_N,
            medial_accel: ph.acceleration?.medial_peak_N,
            stride_pct: mt.kinematics?.stride_pct_height,
            overall: mt.assessment?.overall,
            flagged: mt.assessment?.flagged || [],
          },
        };
        setCurrentMeta(updatedMeta);

        try {
          await saveSessionData(sid, sessionData);
          await saveSessionMeta(updatedMeta);
          await refreshStorage();
        } catch (saveErr) {
          console.warn('儲存修正後力學紀錄失敗', saveErr);
        }

        await triggerCloudSync(updatedMeta, dynResult.metrics, undefined, {
          landmarks: syncedLandmarks,
          rawCsv: finalRawCsv,
          calibrationFactor,
        });
      }
    } catch (err) {
      console.error('套用關節位置修正並重算力學失敗', err);
    } finally {
      setIsRecalculating(false);
    }
  };

  // 開始新影片分析流水線
  const handleStartAnalysis = async (params: {
    videoFile: File;
    captureFps: number;
    startSec?: number;
    endSec?: number;
    model: 'heavy' | 'full' | 'lite';
    cameraRole: any;
    pitchType?: any;
    ballSpeedKph?: number;
    spinRpm?: number;
    keepVideo: boolean;
    pitcherOverride?: PitcherProfile;
  }) => {
    const activePitcher = params.pitcherOverride ?? pitcher;
    if (!activePitcher.name?.trim() || !activePitcher.height_cm || !activePitcher.weight_kg) {
      throw new Error('請先填寫完整的投手姓名、身高 (cm) 與體重 (kg)');
    }
    setPitcher(activePitcher);
    setIsAnalyzing(true);
    setAnalysisProgress({ percent: 5, statusText: '正在讀取影片時間戳 (MP4 PTS)…' });

    const sid = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    let tempVideo: HTMLVideoElement | null = null;
    let activeLandmarker: { detectForVideo: any; close: () => void } | null = null;

    try {
      // 1. 先載入影片元素取得長度與尺寸，同時解析容器時間戳
      tempVideo = document.createElement('video');
      tempVideo.muted = true;
      tempVideo.playsInline = true;
      tempVideo.preload = 'auto';
      tempVideo.src = URL.createObjectURL(params.videoFile);

      await new Promise((resolve, reject) => {
        if (!tempVideo) return;
        let settled = false;
        const ok = () => {
          if (!settled) {
            settled = true;
            resolve(true);
          }
        };
        tempVideo.onloadeddata = ok;
        tempVideo.onloadedmetadata = () => {
          if (tempVideo && tempVideo.readyState >= 2) ok();
        };
        tempVideo.onerror = () => {
          if (!settled) {
            settled = true;
            reject(new Error('無法解碼此影片格式，建議使用 H.264/MP4 格式'));
          }
        };
      });

      // Chrome MediaRecorder WebM 時常回報 Infinity，強制 seek 至結尾以取得真實時長
      if (tempVideo.duration === Infinity) {
        await new Promise<void>((res) => {
          if (!tempVideo) return res();
          const onTime = () => {
            tempVideo?.removeEventListener('timeupdate', onTime);
            if (tempVideo) tempVideo.currentTime = 0;
            res();
          };
          tempVideo.addEventListener('timeupdate', onTime, { once: true });
          tempVideo.currentTime = 1e6;
          window.setTimeout(res, 600);
        });
      }

      const videoDur =
        Number.isFinite(tempVideo.duration) && tempVideo.duration > 0 ? tempVideo.duration : 0;

      let pts: number[];
      try {
        const rawPts = await parseMp4Times(params.videoFile);
        pts = rawPts.map((t) => Math.max(0, t));
      } catch {
        // 若為 WebM 或非標準 MP4，依影片時長與影格率建立等距時間戳
        const fallbackFps = params.captureFps || 30;
        const count = Math.max(15, Math.round((videoDur || 1) * fallbackFps));
        pts = Array.from({ length: count }, (_, idx) => idx / fallbackFps);
      }

      const gaps = pts.slice(1).map((x, i) => x - pts[i]).filter((g) => g > 0).sort((a, b) => a - b);
      const dt = gaps[gaps.length >> 1] || 1 / (params.captureFps || 30);
      const vfps = 1 / dt;
      const cfps = params.captureFps || vfps;

      const minT = pts[0] ?? 0;
      const maxT = pts[pts.length - 1] ?? videoDur;

      // 彈性的時間範圍匹配：只要在影片長度內皆自動對齊最接近的有效影格
      const startT = params.startSec !== undefined ? Math.max(minT, Math.min(maxT, params.startSec)) : minT;
      const endT = params.endSec !== undefined ? Math.max(startT, Math.min(maxT, params.endSec)) : maxT;

      let i0 = pts.findIndex((t) => t >= startT - 1e-4);
      if (i0 < 0) i0 = 0;

      let i1 = pts.length - 1;
      for (let idx = pts.length - 1; idx >= i0; idx--) {
        if (pts[idx] <= endT + 1e-4) {
          i1 = idx;
          break;
        }
      }

      // 若使用者選擇極短區間不足 30 幀且原影片足夠，自動前後微幅延伸至 30 幀以利逆向動力學濾波運算
      const targetMinFrames = pts.length >= 30 ? 30 : 15;
      if (i1 - i0 + 1 < targetMinFrames && pts.length >= targetMinFrames) {
        while (i1 - i0 + 1 < targetMinFrames) {
          if (i1 < pts.length - 1) i1++;
          else if (i0 > 0) i0--;
          else break;
        }
      }

      const totalF = i1 - i0 + 1;
      if (totalF < 15) {
        throw new Error('影片總影格太少（至少需要 15 幀）');
      }

      // 2. 平行初始化 MediaPipe Pose 實例與 Pyodide（避免偵測結束才開始下載編譯 Python 環境）
      setAnalysisProgress({ percent: 15, statusText: '載入姿態追蹤模型與 Python 運算庫…' });
      const pyodidePreloadPromise = initPyodide().catch(() => null);
      const landmarker = await initPoseLandmarker(params.model, (msg) =>
        setAnalysisProgress((p) => ({ ...p, statusText: msg }))
      );
      activeLandmarker = landmarker;
      const delegateTag = landmarker.delegate === 'GPU' ? 'GPU加速' : 'CPU模式';

      // 3. 逐幀抽樣追蹤（以縮放畫布加速推論並節流進度條更新）
      const rawDenseLms: (RawLandmark4[] | undefined)[] = new Array(pts.length);
      let lastTimestampMs = -1;
      let lastProgressUiTs = 0;

      for (let k = i0; k <= i1; k++) {
        const rawTk = k + 1 < pts.length ? (pts[k] + pts[k + 1]) / 2 : pts[k] + dt / 2;
        const tk = Math.max(0, videoDur > 0 ? Math.min(videoDur, rawTk) : rawTk);
        await seekVideo(tempVideo, tk);

        const rawTsMs = Math.max(0, Math.round((pts[k] - pts[i0]) * 1000));
        const timestampMs = rawTsMs > lastTimestampMs ? rawTsMs : lastTimestampMs + 1;
        lastTimestampMs = timestampMs;

        const poseSource = getPoseInputSource(tempVideo, 512);
        const result = landmarker.detectForVideo(poseSource, timestampMs);
        const q = result.landmarks?.[0];

        if (q && q.length >= 33) {
          rawDenseLms[k] = q.map((a: any) => [
            a.x,
            a.y,
            a.z,
            a.visibility ?? 0,
          ]) as RawLandmark4[];
        }

        const nowTs = performance.now();
        if (k === i0 || k === i1 || nowTs - lastProgressUiTs >= 100) {
          lastProgressUiTs = nowTs;
          const pct = Math.round(20 + ((k - i0 + 1) / totalF) * 52);
          setAnalysisProgress({
            percent: pct,
            statusText: `姿態偵測中 (${delegateTag}) ${k - i0 + 1}/${totalF} 幀…`,
          });
        }
      }
      await pyodidePreloadPromise;

      // 3.5 解剖肢段長度保護＋非慣用手遮擋離群過濾＋Savitzky-Golay 手腕軌跡平滑
      setAnalysisProgress({ percent: 75, statusText: '過濾遮擋離群值與優化手腕軌跡…' });
      const sanitized = sanitizePoseSequence({
        rawDenseLms,
        i0,
        i1,
        cfps,
        width: tempVideo.videoWidth || 1280,
        height: tempVideo.videoHeight || 720,
        handedness: activePitcher.handedness,
      });

      const frames = sanitized.pyodideFrames;
      const viewerFrames = sanitized.viewerFrames;
      const denseP = sanitized.denseP;

      if (frames.length < 15) {
        throw new Error('成功偵測到人體的影格太少（少於 15 幀），請確認光線充足且投手完整入鏡');
      }

      // 4. Pyodide 執行運動學分析
      setAnalysisProgress({ percent: 80, statusText: '正在計算運動學與關鍵事件 (FC/MER/BR)…' });
      const activeHeightCm = activePitcher.height_cm!;
      const activeWeightKg = activePitcher.weight_kg!;
      const meta: SessionMeta = {
        sid,
        pitcher_name: activePitcher.name.trim(),
        handedness: activePitcher.handedness,
        height_cm: activeHeightCm,
        weight_kg: activeWeightKg,
        upper_arm_cm: activePitcher.upper_arm_cm || +(activeHeightCm * 0.186).toFixed(1),
        forearm_cm: activePitcher.forearm_cm || +(activeHeightCm * 0.146).toFixed(1),
        age: activePitcher.age,
        camera_role: params.cameraRole,
        fps: cfps,
        video_fps: vfps,
        width: tempVideo.videoWidth || 1280,
        height: tempVideo.videoHeight || 720,
        pitch_type: params.pitchType,
        ball_speed_kph: params.ballSpeedKph,
        spin_rpm: params.spinRpm,
        ir_rom_throw_deg: activePitcher.ir_rom_throw_deg,
        ir_rom_other_deg: activePitcher.ir_rom_other_deg,
        ir_trials_throw: activePitcher.ir_trials_throw,
        ir_trials_other: activePitcher.ir_trials_other,
        team_code: activePitcher.team_code ? normalizeTeamCode(activePitcher.team_code) : undefined,
        created_at: new Date().toISOString(),
      };

      const finalizeResult = await runKinematicsFinalize(
        JSON.stringify(frames),
        JSON.stringify(meta)
      );

      // 5. Pyodide 執行逆向動力學與示警常模
      setAnalysisProgress({ percent: 90, statusText: '正在執行牛頓-歐拉逆向動力學受力分析…' });
      const dynamicsResult = await runInverseDynamics(
        finalizeResult.raw_csv,
        JSON.stringify(meta),
        { calibration_factor: calibrationFactor }
      );

      // 6. 持久化至 IndexedDB（嚴格鎖定 pts 與 n_frames 至裁切區間 [i0..i1]，播放直接從起始時間開始至終止時間結束）
      setAnalysisProgress({ percent: 98, statusText: '正在儲存分析結果至 IndexedDB…' });
      const trimmedPts = pts.slice(i0, i1 + 1).map((x) => +x.toFixed(5));
      const lmRecord: LandmarksRecord = {
        video_fps: vfps,
        capture_fps: cfps,
        width: tempVideo.videoWidth,
        height: tempVideo.videoHeight,
        n_frames: trimmedPts.length,
        pts: trimmedPts,
        handedness: activePitcher.handedness,
        frames: viewerFrames,
        P: denseP,
        Z: sanitized.denseZ,
      };

      const sessionData = {
        raw_csv: finalizeResult.raw_csv,
        kinematics_csv: finalizeResult.kinematics_csv,
        legacy_csv: finalizeResult.legacy_csv,
        metrics: finalizeResult.metrics,
        info: {
          frames_total: totalF,
          frames_detected: frames.length,
          capture_fps: cfps,
          video_fps: vfps,
          duration_s: +(totalF / cfps).toFixed(3),
          width: tempVideo.videoWidth,
          height: tempVideo.videoHeight,
        },
        dyn_csv: dynamicsResult.csv,
        dyn_metrics: dynamicsResult.metrics,
      };

      // 寫入摘要至 meta
      const mt = dynamicsResult.metrics;
      const ph = mt.phases || {};
      meta.summary = {
        varus_cocking: ph.cocking?.varus_peak_Nm,
        varus_accel: ph.acceleration?.varus_peak_Nm,
        medial_cocking: ph.cocking?.medial_peak_N,
        medial_accel: ph.acceleration?.medial_peak_N,
        stride_pct: mt.kinematics?.stride_pct_height,
        overall: mt.assessment?.overall,
        flagged: mt.assessment?.flagged || [],
      };

      setStorageNotice(null);
      try {
        await saveSessionMeta(meta);
        await saveSessionData(sid, sessionData);
        await saveLandmarks(sid, lmRecord);
        await savePitcher(activePitcher);
      } catch (dbErr: any) {
        console.warn('IndexedDB 寫入分析紀錄異常，已保留於本次記憶體供即時檢視', dbErr);
        setStorageNotice(
          `本機資料庫連線異常（${dbErr?.message || 'IndexedDB 暫時不可用'}），本次分析結果已暫存於記憶體供檢視，您可於「分析新影片」調整資料庫設定。`
        );
      }

      if (params.keepVideo) {
        const videoSaveRes = await saveVideoBlob(sid, params.videoFile);
        setVideoBlob(params.videoFile);
        if (!videoSaveRes.saved) {
          setStorageNotice(
            '分析已完成並顯示！但瀏覽器空間或資料庫限制導致原始影片僅暫存於本次記憶體（重整後需重新選取影片，可在「分析新影片」切換為僅本次記憶體播放或清除舊快取）。'
          );
        }
      } else {
        // 不寫入 IndexedDB，僅保留本次分析檔案於記憶體中供立即回放
        setVideoBlob(params.videoFile);
      }

      // 更新前端狀態
      setCurrentMeta(meta);
      setDynamicsMetrics(dynamicsResult.metrics);
      setLandmarksRecord(lmRecord);

      // 解析生成時間序列
      setTimeSeriesData(
        parseDynamicsCsvToTimeSeries(dynamicsResult.csv, dynamicsResult.metrics.events.br_ms)
      );

      setCurrentFrame(0);
      setManualMarkers({});
      setHasLoadedData(true);
      await refreshStorage();

      // 若設有球隊代碼，於背景自動同步至教練雲端儀表板（含壓縮骨架座標封包以利教練端重算重現）
      void triggerCloudSync(meta, dynamicsResult.metrics, activePitcher.team_code, {
        landmarks: lmRecord,
        rawCsv: finalizeResult.raw_csv,
        calibrationFactor,
      });

      setAnalysisProgress({ percent: 100, statusText: '分析運算完成！' });
    } finally {
      if (activeLandmarker) {
        try {
          activeLandmarker.close();
        } catch {
          // ignore close errors
        }
      }
      if (tempVideo) {
        URL.revokeObjectURL(tempVideo.src);
      }
      setIsAnalyzing(false);
    }
  };

  // 切換載入歷史紀錄 Session
  const handleSelectHistorySession = async (sid: string) => {
    try {
      const meta = await getSessionMeta(sid);
      const data = await getSessionData(sid);
      const lm = await getLandmarks(sid);
      const vBlob = await getVideoBlob(sid);

      if (meta && data && lm) {
        setCurrentMeta(meta);
        if (data.dyn_metrics) {
          setDynamicsMetrics(data.dyn_metrics);
        }
        setTimeSeriesData(
          parseDynamicsCsvToTimeSeries(
            data.dyn_csv,
            data.dyn_metrics?.events?.br_ms || 0
          )
        );
        setLandmarksRecord(ensureLandmarksZFromCsv(lm, data.raw_csv));
        setVideoBlob(vBlob);
        setCurrentFrame(0);
        setManualMarkers({});
        setHasLoadedData(true);
        setActiveTab('analysis');
      }
    } catch (e) {
      console.error('載入歷史記錄失敗', e);
    }
  };

  // 刪除重複或無效的單筆投球分析紀錄
  const handleDeleteSession = async (sid: string) => {
    try {
      await deleteSession(sid);
      if (currentMeta.sid === sid) {
        setCurrentMeta(INITIAL_META);
        setDynamicsMetrics(EMPTY_METRICS);
        setLandmarksRecord(EMPTY_LANDMARKS);
        setTimeSeriesData([]);
        setVideoBlob(null);
        setCurrentFrame(0);
        setManualMarkers({});
        setHasLoadedData(false);
      }
      if (compareData?.meta?.sid === sid) {
        setCompareData(null);
        setIsCompareMode(false);
      }
      await refreshStorage();
    } catch (e) {
      console.error('刪除分析紀錄失敗', e);
    }
  };

  // 刪除重複或無效的選手檔案（同步刪除其名下分析紀錄）
  const handleDeletePitcher = async (name: string) => {
    try {
      await deletePitcher(name, true);
      if (pitcher.name === name) {
        setPitcher(INITIAL_PITCHER);
        setCurrentMeta(INITIAL_META);
        setDynamicsMetrics(EMPTY_METRICS);
        setLandmarksRecord(EMPTY_LANDMARKS);
        setTimeSeriesData([]);
        setVideoBlob(null);
        setCurrentFrame(0);
        setManualMarkers({});
        setHasLoadedData(false);
      }
      if (compareData?.meta?.pitcher_name === name) {
        setCompareData(null);
        setIsCompareMode(false);
      }
      await refreshStorage();
    } catch (e) {
      console.error('刪除選手檔案失敗', e);
    }
  };

  // CSV 下載觸發
  const handleExportCsv = async (type: 'kinematics' | 'dynamics' | 'raw' | 'legacy') => {
    try {
      const data = await getSessionData(currentMeta.sid);
      let content = '';
      let filename = `${pitcher.name || 'pitcher'}_${new Date().toISOString().slice(0, 10)}_${type}.csv`;

      if (data) {
        if (type === 'dynamics') content = data.dyn_csv || '';
        if (type === 'kinematics') content = data.kinematics_csv || '';
        if (type === 'raw') content = data.raw_csv || '';
        if (type === 'legacy') content = data.legacy_csv || '';
      }

      if (!content) {
        // 備份時間序列資料導出
        content =
          't_ms,hand_speed_m_s,elbow_varus_torque_Nm,elbow_medial_force_N\n' +
          timeSeriesData
            .map(
              (p) =>
                `${p.t_ms},${p.hand_speed_m_s},${p.elbow_varus_torque_Nm ?? ''},${
                  p.elbow_medial_force_N ?? ''
                }`
            )
            .join('\n');
      }

      const blob = new Blob(['\ufeff' + content], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error('匯出 CSV 失敗', e);
    }
  };

  // [DEV_BYPASS_AUTH - 開發結束後取消下方註解即可恢復登入與註冊檢查]
  // if (isAuthChecking) {
  //   return (
  //     <div className="min-h-screen bg-[#070a12] flex items-center justify-center text-xs font-mono text-slate-400">
  //       正在驗證本機安全憑證…
  //     </div>
  //   );
  // }
  //
  // if (!currentUser) {
  //   return <AuthGate onAuthenticated={handleAuthenticated} />;
  // }

  const activeUserSession = currentUser || DEV_BYPASS_SESSION;

  return (
    <div className="min-h-screen bg-[#070a12] text-slate-100 flex flex-col font-sans selection:bg-cyan-500/30">
      {/* 頂部導航列 */}
      <Header
        appMode={appMode}
        setAppMode={setAppMode}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onNewAnalysis={() => {
          setAppMode('athlete');
          setIsAnalysisModalOpen(true);
        }}
        onOpenTutorial={() => setIsGuidedTourOpen(true)}
        currentUser={activeUserSession}
        onOpenChangePassword={() => setIsChangePasswordOpen(true)}
        onLogout={handleLogout}
        isProcessing={isAnalyzing}
      />

      {/* 選手分析模式資訊條 */}
      {appMode === 'athlete' && (
      <div className="bg-[#0e1320] border-b border-slate-800/80 px-4 sm:px-6 py-2.5">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-cyan-400" />
              <span className="font-bold text-white text-sm">
                {pitcher.name || '未設定選手'}
              </span>
              <span className="text-slate-400 font-mono">
                ({pitcher.handedness === 'R' ? '右投' : '左投'} ·{' '}
                {pitcher.age ? `${pitcher.age}歲` : '年齡未填'} ·{' '}
                {pitcher.height_cm ? `${pitcher.height_cm}cm` : '身高未填'} /{' '}
                {pitcher.weight_kg ? `${pitcher.weight_kg}kg` : '體重未填'})
              </span>
              {pitcher.team_code && (
                <span className="px-2 py-0.5 rounded bg-cyan-950/60 border border-cyan-700/50 text-cyan-300 font-mono text-[11px]">
                  球隊 {pitcher.team_code}
                </span>
              )}
            </div>

            <div className="hidden sm:flex items-center gap-2 text-slate-400 font-mono text-[11px] border-l border-slate-800 pl-3">
              <span>球種: {currentMeta.pitch_type ? PITCH_TYPE_LABELS[currentMeta.pitch_type] || currentMeta.pitch_type : '—'}</span>
              <span>·</span>
              <span>
                球速: {formatBallSpeedDual(currentMeta.ball_speed_kph)}
              </span>
              <span>·</span>
              <span>轉速: {currentMeta.spin_rpm ? `${currentMeta.spin_rpm} rpm` : '—'}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 雲端同步狀態指示 */}
            {cloudSyncStatus.state === 'syncing' && (
              <span className="px-2.5 py-1 rounded bg-cyan-950/60 border border-cyan-800/50 text-cyan-300 text-[11px] flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>{cloudSyncStatus.message}</span>
              </span>
            )}
            {cloudSyncStatus.state === 'synced' && (
              <span
                className={`px-2.5 py-1 rounded text-[11px] font-medium flex items-center gap-1.5 border ${
                  cloudSyncStatus.message.includes('降級')
                    ? 'bg-amber-950/60 border-amber-600/50 text-amber-200'
                    : 'bg-emerald-950/60 border-emerald-600/50 text-emerald-300'
                }`}
              >
                <Check
                  className={`w-3.5 h-3.5 shrink-0 ${
                    cloudSyncStatus.message.includes('降級') ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                />
                <span>{cloudSyncStatus.message}</span>
              </span>
            )}
            {cloudSyncStatus.state === 'needsAuth' && (
              <button
                type="button"
                onClick={handleConnectGoogle}
                className="px-2.5 py-1 rounded bg-amber-950/60 hover:bg-amber-900/60 border border-amber-600/50 text-amber-200 text-[11px] flex items-center gap-1.5"
              >
                <Cloud className="w-3.5 h-3.5 text-amber-400" />
                <span>連結 Google 帳號同步至教練端</span>
              </button>
            )}
            {cloudSyncStatus.state === 'error' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className="px-2.5 py-1 rounded bg-rose-950/60 border border-rose-700/50 text-rose-300 text-[11px] max-w-[260px] truncate"
                  title={cloudSyncStatus.message}
                >
                  {cloudSyncStatus.message.toLowerCase().includes('missing or insufficient permissions')
                    ? `雲端寫入權限被拒 (${cloudSyncStatus.recordId || 'records'})`
                    : cloudSyncStatus.message}
                </span>
                <button
                  type="button"
                  onClick={() => setIsCloudDiagOpen(true)}
                  className="px-2.5 py-1 rounded bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/50 text-rose-200 text-[11px] font-medium flex items-center gap-1 transition-colors"
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                  <span>權限診斷報告</span>
                </button>
              </div>
            )}

            {hasLoadedData && pitcher.team_code && currentMeta.sid !== 'pending' && (
              <div className="flex items-center gap-1.5">
                <div
                  className="inline-flex rounded border border-slate-700 bg-[#070a12] overflow-hidden text-[11px]"
                  role="group"
                  aria-label="雲端同步內容選擇"
                >
                  <button
                    type="button"
                    onClick={() => updateCloudSyncMode('full')}
                    className={`px-2 py-1 font-medium transition-colors ${
                      cloudSyncMode === 'full'
                        ? 'bg-cyan-600/30 text-cyan-200 border-r border-cyan-500/40'
                        : 'text-slate-400 hover:text-slate-200 border-r border-slate-800'
                    }`}
                    title="送出完整可於教練端重算重現 2D 骨架之封包與摘要"
                  >
                    完整骨架
                  </button>
                  <button
                    type="button"
                    onClick={() => updateCloudSyncMode('summary')}
                    className={`px-2 py-1 font-medium transition-colors ${
                      cloudSyncMode === 'summary'
                        ? 'bg-amber-600/30 text-amber-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="僅送出生物力學指標與受傷風險摘要（不傳送骨架封包）"
                  >
                    僅送摘要
                  </button>
                </div>

                <button
                  type="button"
                  disabled={cloudSyncStatus.state === 'syncing'}
                  onClick={() =>
                    triggerCloudSync(currentMeta, dynamicsMetrics, pitcher.team_code, {
                      skipPosePacket: cloudSyncMode === 'summary',
                    })
                  }
                  className="px-2.5 py-1 rounded bg-cyan-950/50 hover:bg-cyan-900/60 disabled:opacity-50 text-cyan-300 border border-cyan-800/50 font-medium transition-colors flex items-center gap-1.5"
                  title={
                    cloudSyncMode === 'summary'
                      ? '僅將生物力學數值與風險摘要同步至球隊雲端'
                      : '將完整可回推骨架之數據與摘要同步至球隊雲端'
                  }
                >
                  <Cloud className="w-3 h-3" />
                  <span>{cloudSyncMode === 'summary' ? '僅送摘要至教練端' : '同步完整數據至教練端'}</span>
                </button>
              </div>
            )}

            <button
              onClick={() => setIsProfileModalOpen(true)}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium transition-colors flex items-center gap-1.5"
            >
              <Sliders className="w-3 h-3 text-cyan-400" />
              <span>修改投手參數</span>
            </button>
          </div>
        </div>
      </div>
      )}

      {/* 主工作區 (依模式與 Tab 切換) */}
      <main className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-6 flex-1 flex flex-col gap-6">
        {appMode === 'coach' ? (
          <ErrorBoundary>
            <CoachDashboard
              cloudUser={cloudUser}
              onConnectGoogle={handleConnectGoogle}
              onDisconnectGoogle={handleDisconnectGoogle}
            />
          </ErrorBoundary>
        ) : (
        <>
        {storageNotice && (
          <div className="bg-amber-950/40 border border-amber-600/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{storageNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setStorageNotice(null)}
              className="px-2.5 py-1 rounded bg-amber-900/50 hover:bg-amber-800/60 text-amber-100 text-[11px] font-medium"
            >
              知道了
            </button>
          </div>
        )}

        {/* 初次進入無資料時的引導橫幅 */}
        {!hasLoadedData && activeTab === 'analysis' && (
          <div className="bg-gradient-to-r from-[#0c1428] via-[#111a33] to-[#0c1428] border border-cyan-800/40 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 shadow-xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
                <Activity className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-white flex items-center gap-2">
                  <span>歡迎使用 PITCHMETRICS 棒球投手單鏡頭生物力學分析系統</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950 text-cyan-400 border border-cyan-800">
                    單鏡頭 AI 追蹤
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  尚未載入投球影片。請點擊右側按鈕上傳選手實拍慢動作影片，系統將自動執行 MediaPipe 關節追蹤與動力學分析。
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setIsGuidedTourOpen(true)}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 text-xs font-medium flex items-center gap-1.5 transition-colors border border-cyan-700/40"
              >
                <Sparkles className="w-4 h-4 text-cyan-400" />
                <span>畫面引導導覽</span>
              </button>
              <button
                onClick={() => setIsTutorialOpen(true)}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors border border-slate-700"
              >
                <BookOpen className="w-4 h-4 text-cyan-400" />
                <span>完整教學協助</span>
              </button>
              <button
                onClick={() => setIsAnalysisModalOpen(true)}
                className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition-colors shadow-md shadow-cyan-950"
              >
                <UploadCloud className="w-4 h-4" />
                <span>上傳投球影片</span>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'analysis' && (
          <>
            {/* 上半部：雙欄工作台 (左：影片與骨架，右：風險與常模指標) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* 左欄：影片與 2D 骨架回放器 (佔 7 格) */}
              <div data-tour="pitch-viewer" className="lg:col-span-7 flex flex-col gap-3">
                <PitchViewer
                  landmarks={landmarksRecord}
                  videoBlob={videoBlob}
                  events={dynamicsMetrics.events}
                  timeSeriesData={timeSeriesData}
                  dynamicsMetrics={dynamicsMetrics}
                  currentFrame={currentFrame}
                  setCurrentFrame={setCurrentFrame}
                  manualMarkers={manualMarkers}
                  onSetMarker={handleSetMarker}
                  onClearMarkers={handleClearMarkers}
                  pitcherName={pitcher.name || 'Pitcher'}
                  onOpenTutorial={() => setIsGuidedTourOpen(true)}
                  onRequestNewAnalysis={() => setIsAnalysisModalOpen(true)}
                  isCompareMode={isCompareMode}
                  onToggleCompareMode={() => setIsCompareMode((prev) => !prev)}
                  compareLandmarks={compareData?.lm || null}
                  compareEvents={compareData?.data?.dyn_metrics?.events || null}
                  compareSessionId={compareData?.meta?.sid || null}
                  compareSessionName={
                    compareData
                      ? `${compareData.meta.pitcher_name} · ${new Date(
                          compareData.meta.created_at
                        ).toLocaleDateString()}`
                      : null
                  }
                  compareSessionsList={allUserSessions.filter(
                    (s) => s.sid && s.sid !== currentMeta.sid && s.summary !== undefined
                  )}
                  onSelectCompareSession={handleSelectCompareSession}
                  onApplyJointCorrections={handleApplyJointCorrections}
                  isApplyingJointCorrections={isRecalculating}
                />
              </div>

              {/* 右欄：生物力學風險指標與常模評估 (佔 5 格) */}
              <div className="lg:col-span-5 flex flex-col gap-4">
                {/* 快捷啟動 AI 動作教練導流卡片 */}
                <div
                  data-tour="ai-coach"
                  className="bg-gradient-to-r from-cyan-950/70 via-blue-950/60 to-slate-900 border border-cyan-800/50 rounded-lg p-3.5 flex items-center justify-between shadow-lg"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center text-cyan-300">
                      <Sparkles className="w-4 h-4 animate-pulse" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-white flex items-center gap-1.5">
                        <span>Gemini 3.8 Flash 動作修正教練</span>
                        <span className="text-[10px] font-mono text-cyan-400 bg-cyan-950 px-1.5 py-0.2 rounded border border-cyan-800/40">
                          即時在線
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        點擊獲取針對當前投球姿勢與 PEVT 力矩的專屬修正指引
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => setActiveTab('aicoach')}
                    className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-1 transition-colors shadow-md shadow-cyan-950 whitespace-nowrap"
                  >
                    <span>開始諮詢</span>
                    <Sparkles className="w-3 h-3" />
                  </button>
                </div>

                <div data-tour="risk-panel">
                  <RiskAssessment
                    metrics={dynamicsMetrics}
                    calibrationFactor={calibrationFactor}
                    onCalibrationChange={setCalibrationFactor}
                    onRecalculateDynamics={() =>
                      recalculateWithMarkers(manualMarkers, calibrationFactor)
                    }
                    onExportCsv={handleExportCsv}
                    isRecalculating={isRecalculating}
                  />
                </div>
              </div>
            </div>

            {/* 下半部：同步時間序列圖表托盤 (全寬度) */}
            <div className="w-full">
              <BiomechChart
                data={timeSeriesData}
                events={dynamicsMetrics.events}
                currentTimeMs={currentTimeMs}
                onSeekTime={(t) => {
                  const targetFrame = Math.round((t * fps) / 1000);
                  setCurrentFrame(
                    Math.max(0, Math.min(landmarksRecord.n_frames - 1, targetFrame))
                  );
                }}
                isAdult={pitcher.age ? pitcher.age >= 18 : true}
                sessionALabel={
                  currentMeta.pitcher_name && currentMeta.sid !== 'pending'
                    ? `${currentMeta.pitcher_name} (當前)`
                    : '當前投球 (Session A)'
                }
                compareData={isCompareMode && compareData ? compareData.timeSeries : null}
                compareEvents={
                  isCompareMode && compareData
                    ? compareData.data?.dyn_metrics?.events
                    : null
                }
                compareLabel={
                  isCompareMode && compareData
                    ? `${compareData.meta.pitcher_name} · ${new Date(
                        compareData.meta.created_at
                      ).toLocaleDateString()}`
                    : null
                }
                isCompareEnabled={isCompareMode}
                onToggleCompare={(enabled) => setIsCompareMode(enabled)}
                availableSessions={allUserSessions}
                selectedCompareSid={compareData?.meta?.sid || null}
                onSelectCompareSession={handleSelectCompareSession}
                currentSessionSid={currentMeta.sid}
              />
            </div>
          </>
        )}

        {/* AI 動作修正教練專屬頁面 */}
        {activeTab === 'aicoach' && (
          <AiCoachChat
            pitcher={pitcher}
            currentMeta={currentMeta}
            dynamicsMetrics={dynamicsMetrics}
            currentFrame={currentFrame}
            totalFrames={landmarksRecord.n_frames || 1}
            fps={fps}
            onSeekToFrame={(f) => {
              setCurrentFrame(f);
              setActiveTab('analysis');
            }}
          />
        )}

        {activeTab === 'multicam' && (
          <MultiCamSync
            sessions={historySessions}
            allSessions={allUserSessions}
            onLoadSession={handleSelectHistorySession}
          />
        )}

        {activeTab === 'history' && (
          <HistoryView
            sessions={historySessions}
            onSelectSession={handleSelectHistorySession}
            onDeleteSession={handleDeleteSession}
            pitcherName={pitcher.name || '全部紀錄'}
          />
        )}

        {activeTab === 'download' && (
          <DownloadPage onBack={() => setActiveTab('analysis')} />
        )}
        </>
        )}
      </main>

      {/* 彈窗組件 */}
      <PitcherProfileModal
        isOpen={isProfileModalOpen}
        onClose={() => setIsProfileModalOpen(false)}
        profile={pitcher}
        onSave={(updated) => {
          setPitcher(updated);
          savePitcher(updated);
          refreshStorage();
        }}
        pitchersList={pitchersList}
        onSelectExistingPitcher={(name) => {
          const match = pitchersList.find((p) => p.name === name);
          if (match) {
            setPitcher(match);
            refreshStorage();
          }
        }}
        onDeletePitcher={handleDeletePitcher}
        cloudSyncMode={cloudSyncMode}
        onChangeCloudSyncMode={updateCloudSyncMode}
      />

      <NewAnalysisModal
        isOpen={isAnalysisModalOpen}
        onClose={() => setIsAnalysisModalOpen(false)}
        pitcherProfile={pitcher}
        onUpdatePitcherProfile={(updated) => {
          setPitcher(updated);
          savePitcher(updated);
          refreshStorage();
        }}
        onStartAnalysis={handleStartAnalysis}
        isAnalyzing={isAnalyzing}
        analysisProgress={analysisProgress}
      />

      <GuidedTourOverlay
        isOpen={isGuidedTourOpen}
        onClose={() => {
          markGuidedTourSeen();
          setIsGuidedTourOpen(false);
        }}
        onOpenFullManual={() => {
          markGuidedTourSeen();
          setIsTutorialOpen(true);
        }}
      />

      <TutorialModal
        isOpen={isTutorialOpen}
        onClose={() => setIsTutorialOpen(false)}
        onStartUpload={() => setIsAnalysisModalOpen(true)}
        onStartGuidedTour={() => setIsGuidedTourOpen(true)}
      />

      <ChangePasswordModal
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
        username={activeUserSession.username}
      />

      <CloudSyncDiagnosticModal
        isOpen={isCloudDiagOpen}
        onClose={() => setIsCloudDiagOpen(false)}
        diagnostics={cloudSyncStatus.diagnostics ?? null}
        errorMessage={cloudSyncStatus.message}
        teamCode={cloudSyncStatus.teamCode || pitcher.team_code}
        recordId={cloudSyncStatus.recordId || currentMeta.sid}
        isRetrying={cloudSyncStatus.state === 'syncing'}
        onRetryWithOptions={async (opts) => {
          const ctx = lastSyncContext || {
            meta: currentMeta,
            metrics: dynamicsMetrics,
            teamCode: pitcher.team_code,
          };
          await triggerCloudSync(ctx.meta, ctx.metrics, ctx.teamCode, {
            ...ctx.extra,
            forceNewRecordId: opts.forceNewRecordId,
            skipPosePacket: opts.skipPosePacket,
          });
        }}
      />

      {/* 頁尾 */}
      <footer className="border-t border-slate-800/80 bg-[#090d16] py-4 text-center text-xs text-slate-500 font-mono">
        <div className="max-w-7xl mx-auto px-4 flex flex-wrap items-center justify-between gap-3">
          <span>PITCHMETRICS © 2026 · 單鏡頭棒球生物力學與受傷風險評估系統</span>
          <span>純前端 WebAssembly &amp; IndexedDB 本機運算 · 零伺服器資料上傳</span>
        </div>
      </footer>

      <OfflineIndicator />
    </div>
  );
}
