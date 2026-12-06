import React, { useRef, useEffect, useState, useCallback } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Maximize2,
  Minimize2,
  RotateCcw,
  Video,
  Eye,
  AlertTriangle,
  Flame,
  Zap,
  Target,
  UploadCloud,
  Layers,
  Download,
  Columns,
  Square,
  BookOpen,
  GitCompare,
  Move,
  Undo2,
  CheckCircle2,
  XCircle,
  Loader2,
} from 'lucide-react';
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import {
  LandmarksRecord,
  DynamicsEvents,
  DynamicsMetrics,
  SessionMeta,
  TimeSeriesPoint,
  PITCH_TYPE_LABELS,
} from '../types/biomech';

interface PitchViewerProps {
  landmarks: LandmarksRecord;
  videoBlob: Blob | null;
  events?: DynamicsEvents | null;
  timeSeriesData?: TimeSeriesPoint[];
  dynamicsMetrics?: DynamicsMetrics | null;
  currentFrame: number;
  setCurrentFrame: React.Dispatch<React.SetStateAction<number>>;
  manualMarkers: { fc?: number; mer?: number; br?: number };
  onSetMarker: (type: 'fc' | 'mer' | 'br', frame: number) => void;
  onClearMarkers: () => void;
  onRequestNewAnalysis?: () => void;
  onOpenTutorial?: () => void;
  pitcherName?: string;
  initialViewMode?: 'overlay' | 'sideBySide' | 'skeleton';
  // 對比模式屬性 (Compare Mode)
  isCompareMode?: boolean;
  onToggleCompareMode?: () => void;
  compareLandmarks?: LandmarksRecord | null;
  compareEvents?: DynamicsEvents | null;
  compareSessionId?: string | null;
  compareSessionName?: string | null;
  compareSessionsList?: SessionMeta[];
  onSelectCompareSession?: (sid: string) => void;
  // 手動拖曳關節校正與重算
  onApplyJointCorrections?: (updatedLandmarks: LandmarksRecord) => Promise<void> | void;
  isApplyingJointCorrections?: boolean;
}

const JOINT_COLORS: Record<string, string> = {
  sh: '#ffa500',
  el: '#ffe600',
  wr: '#ff3b3b',
  hd: '#ff8ad8',
  hp: '#4da3ff',
  kn: '#2fe0e0',
  an: '#4cff6a',
  he: '#ffffff',
};

const JOINTS_DEF: [number, string, string][] = [
  [0, '頭', 'he'],
  [11, 'L肩', 'sh'],
  [12, 'R肩', 'sh'],
  [13, 'L肘', 'el'],
  [14, 'R肘', 'el'],
  [15, 'L腕', 'wr'],
  [16, 'R腕', 'wr'],
  [17, '', 'hd'],
  [18, '', 'hd'],
  [19, '', 'hd'],
  [20, '', 'hd'],
  [23, 'L髖', 'hp'],
  [24, 'R髖', 'hp'],
  [25, 'L膝', 'kn'],
  [26, 'R膝', 'kn'],
  [27, 'L踝', 'an'],
  [28, 'R踝', 'an'],
];

const BONES: [number, number][] = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [15, 17],
  [15, 19],
  [16, 18],
  [16, 20],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [25, 27],
  [24, 26],
  [26, 28],
];

// 計算影片在 object-contain 下的實際像素呈現矩形，徹底消除黑邊偏移問題
function computeVideoDisplayRect(
  videoEl: HTMLVideoElement | null,
  containerW: number,
  containerH: number
) {
  if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) {
    return { dx: 0, dy: 0, dw: containerW, dh: containerH };
  }
  const vidW = videoEl.videoWidth;
  const vidH = videoEl.videoHeight;
  const vidRatio = vidW / vidH;
  const containerRatio = containerW / containerH;

  let dw = containerW;
  let dh = containerH;
  let dx = 0;
  let dy = 0;

  if (vidRatio > containerRatio) {
    dh = containerW / vidRatio;
    dy = (containerH - dh) / 2;
  } else {
    dw = containerH * vidRatio;
    dx = (containerW - dw) / 2;
  }

  return { dx, dy, dw, dh };
}

type VideoWithRVFC = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    cb: (now: number, metadata: { mediaTime: number; presentedFrames?: number }) => void
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * 二分搜尋 (Binary Search) 影格對應：
 * 根據影片實際呈現時間戳 (pts 陣列) 精準匹配最接近的影格索引，徹底消除 VFR/高幀率慢動作線性推算造成的累積偏移。
 */
export function frameAt(
  mediaTimeSec: number,
  landmarks: LandmarksRecord,
  frameOffset: number = 0
): number {
  const n = landmarks.n_frames || landmarks.pts?.length || 1;
  const pts = landmarks.pts;
  let idx = 0;

  if (pts && pts.length > 0) {
    let lo = 0;
    let hi = pts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid] < mediaTimeSec) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    if (lo > 0 && Math.abs(pts[lo - 1] - mediaTimeSec) < Math.abs(pts[lo] - mediaTimeSec)) {
      idx = lo - 1;
    } else {
      idx = lo;
    }
  } else {
    const vfps = landmarks.video_fps || landmarks.capture_fps || 240;
    idx = Math.round(mediaTimeSec * vfps);
  }

  return Math.max(0, Math.min(n - 1, idx + frameOffset));
}

function getFramePoints(
  lmRec: LandmarksRecord | null | undefined,
  frameIdx: number
): [number, number, number][] | undefined {
  if (!lmRec || frameIdx < 0) return undefined;
  if (lmRec.P && lmRec.P[frameIdx]) return lmRec.P[frameIdx];
  const direct = lmRec.frames[frameIdx];
  if (direct && direct.i === frameIdx) return direct.p;
  return lmRec.frames.find((f) => f.i === frameIdx)?.p;
}

function cloneLandmarksRecord(lm: LandmarksRecord): LandmarksRecord {
  const clonedFrames = (lm.frames || []).map((f) => ({
    i: f.i,
    p: (f.p || []).map(([x, y, v]) => [x, y, v] as [number, number, number]),
  }));

  const frameMap = new Map<number, [number, number, number][]>();
  for (const cf of clonedFrames) {
    frameMap.set(cf.i, cf.p);
  }

  let clonedP: ([number, number, number][] | undefined)[] | undefined;
  if (lm.P) {
    clonedP = lm.P.map((row, idx) => {
      const fromMap = frameMap.get(idx);
      if (fromMap) return fromMap;
      return row ? row.map(([x, y, v]) => [x, y, v] as [number, number, number]) : undefined;
    });
  } else {
    const n = Math.max(lm.n_frames || 0, clonedFrames.length);
    clonedP = Array.from({ length: n }, (_, idx) => frameMap.get(idx));
  }

  return {
    ...lm,
    frames: clonedFrames,
    P: clonedP,
  };
}

function getMutableFramePoints(
  lmRec: LandmarksRecord,
  frameIdx: number
): [number, number, number][] | undefined {
  if (frameIdx < 0) return undefined;
  if (lmRec.P && lmRec.P[frameIdx]) return lmRec.P[frameIdx];
  const direct = lmRec.frames[frameIdx];
  if (direct && direct.i === frameIdx) {
    if (lmRec.P) lmRec.P[frameIdx] = direct.p;
    return direct.p;
  }
  const found = lmRec.frames.find((f) => f.i === frameIdx);
  if (found) {
    if (lmRec.P) lmRec.P[frameIdx] = found.p;
    return found.p;
  }
  return undefined;
}

function getSpreadWeights(spread: 0 | 1 | 2): { offset: number; weight: number }[] {
  if (spread === 0) return [{ offset: 0, weight: 1 }];
  if (spread === 1) {
    return [
      { offset: -1, weight: 0.55 },
      { offset: 0, weight: 1 },
      { offset: 1, weight: 0.55 },
    ];
  }
  return [
    { offset: -2, weight: 0.3 },
    { offset: -1, weight: 0.68 },
    { offset: 0, weight: 1 },
    { offset: 1, weight: 0.68 },
    { offset: 2, weight: 0.3 },
  ];
}

/**
 * 等待 <video> seeked 完成並確認下一幀螢幕合成就緒後再解除承諾，防止 iOS Safari 畫面尚未更新骨架先畫出
 */
function seekAndWaitDecoded(video: HTMLVideoElement, targetTimeSec: number): Promise<void> {
  return new Promise((resolve) => {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : targetTimeSec;
    const clamped = Math.max(0, Math.min(dur, targetTimeSec));

    const finishAfterPaint = () => {
      requestAnimationFrame(() => resolve());
    };

    if (Math.abs(video.currentTime - clamped) < 1e-4 && video.readyState >= 2) {
      finishAfterPaint();
      return;
    }

    let settled = false;
    const onDone = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', onSeeked);
      clearTimeout(timer);
      finishAfterPaint();
    };
    const onSeeked = () => onDone();
    const timer = window.setTimeout(onDone, 350);

    video.addEventListener('seeked', onSeeked, { once: true });
    video.currentTime = clamped;
  });
}

const JOINT_HOVER_LABELS: Record<number, string> = {
  0: '頭部 (重心參考)',
  11: 'L肩 (左肩關節)',
  12: 'R肩 (右肩關節)',
  13: 'L肘 (左肘關節)',
  14: 'R肘 (右肘關節)',
  15: 'L腕 (左手腕)',
  16: 'R腕 (右手腕)',
  17: 'L小指',
  18: 'R小指',
  19: 'L食指',
  20: 'R食指',
  23: 'L髖 (左髖關節)',
  24: 'R髖 (右髖關節)',
  25: 'L膝 (左膝關節)',
  26: 'R膝 (右膝關節)',
  27: 'L踝 (左踝關節)',
  28: 'R踝 (右踝關節)',
};

interface HoveredJointMetric {
  label: string;
  value: string;
  accentClass?: string;
}

interface HoveredJointTooltip {
  idx: number;
  name: string;
  roleBadge: string;
  roleClass: string;
  pctX: number;
  pctY: number;
  frameIdx: number;
  timeMs: number;
  phaseLabel: string;
  confidencePct: number;
  metrics: HoveredJointMetric[];
}

function findNearestTimeSeriesPoint(
  data: TimeSeriesPoint[] | undefined,
  timeMs: number
): TimeSeriesPoint | null {
  if (!data || data.length === 0) return null;
  let lo = 0;
  let hi = data.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (data[mid].t_ms < timeMs) lo = mid + 1;
    else hi = mid;
  }
  let best = data[lo];
  if (lo > 0 && Math.abs(data[lo - 1].t_ms - timeMs) < Math.abs(best.t_ms - timeMs)) {
    best = data[lo - 1];
  }
  return Math.abs(best.t_ms - timeMs) <= 80 ? best : null;
}

function calcAngle2DDeg(
  p: [number, number, number][],
  aIdx: number,
  bIdx: number,
  cIdx: number,
  w: number,
  h: number
): number | null {
  const a = p[aIdx];
  const b = p[bIdx];
  const c = p[cIdx];
  if (!a || !b || !c || a[2] < 0.35 || b[2] < 0.35 || c[2] < 0.35) return null;
  const v1x = (a[0] - b[0]) * w;
  const v1y = (a[1] - b[1]) * h;
  const v2x = (c[0] - b[0]) * w;
  const v2y = (c[1] - b[1]) * h;
  const m1 = Math.hypot(v1x, v1y);
  const m2 = Math.hypot(v2x, v2y);
  if (m1 < 1e-3 || m2 < 1e-3) return null;
  const cosT = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
  return (Math.acos(cosT) * 180) / Math.PI;
}

function calcSegmentHorizDeg(
  p: [number, number, number][],
  aIdx: number,
  bIdx: number,
  w: number,
  h: number
): number | null {
  const a = p[aIdx];
  const b = p[bIdx];
  if (!a || !b || a[2] < 0.35 || b[2] < 0.35) return null;
  const dx = (b[0] - a[0]) * w;
  const dy = (b[1] - a[1]) * h;
  if (Math.hypot(dx, dy) < 1e-3) return null;
  return (Math.atan2(-dy, Math.abs(dx)) * 180) / Math.PI;
}

function calcJointTorsoSpeed(
  lm: LandmarksRecord,
  frameIdx: number,
  jointIdx: number,
  fps: number,
  w: number,
  h: number
): number | null {
  const f0 = Math.max(0, frameIdx - 1);
  const f1 = Math.min((lm.n_frames || 1) - 1, frameIdx + 1);
  if (f1 <= f0) return null;
  const p0 = getFramePoints(lm, f0);
  const p1 = getFramePoints(lm, f1);
  const pc = getFramePoints(lm, frameIdx);
  if (!p0 || !p1 || !pc) return null;
  const j0 = p0[jointIdx];
  const j1 = p1[jointIdx];
  if (!j0 || !j1 || j0[2] < 0.35 || j1[2] < 0.35) return null;

  // 以軀幹高度 (雙肩中點至雙髖中點) 作為跨鏡頭比例標準化基準
  let torsoPx = 0.28 * h;
  if (pc[11] && pc[12] && pc[23] && pc[24]) {
    const shX = ((pc[11][0] + pc[12][0]) / 2) * w;
    const shY = ((pc[11][1] + pc[12][1]) / 2) * h;
    const hpX = ((pc[23][0] + pc[24][0]) / 2) * w;
    const hpY = ((pc[23][1] + pc[24][1]) / 2) * h;
    const d = Math.hypot(shX - hpX, shY - hpY);
    if (d > 10) torsoPx = d;
  }

  let dtSec = (f1 - f0) / Math.max(1, fps);
  if (lm.pts && lm.pts[f1] !== undefined && lm.pts[f0] !== undefined) {
    const d = lm.pts[f1] - lm.pts[f0];
    if (d > 1e-4) dtSec = d;
  }

  const dispPx = Math.hypot((j1[0] - j0[0]) * w, (j1[1] - j0[1]) * h);
  return dispPx / torsoPx / dtSec;
}

function buildHoveredJointTelemetry(params: {
  jointIdx: number;
  frameIdx: number;
  pctX: number;
  pctY: number;
  landmarks: LandmarksRecord;
  fps: number;
  events?: DynamicsEvents | null;
  timeSeriesData?: TimeSeriesPoint[];
}): HoveredJointTooltip | null {
  const { jointIdx, frameIdx, pctX, pctY, landmarks, fps, events, timeSeriesData } = params;
  const p = getFramePoints(landmarks, frameIdx);
  if (!p || !p[jointIdx]) return null;

  const isRightHanded = landmarks.handedness === 'R';
  const throwShoulderIdx = isRightHanded ? 12 : 11;
  const throwElbowIdx = isRightHanded ? 14 : 13;
  const throwWristIdx = isRightHanded ? 16 : 15;
  const nonThrowShoulderIdx = isRightHanded ? 11 : 12;
  const nonThrowElbowIdx = isRightHanded ? 13 : 14;
  const nonThrowWristIdx = isRightHanded ? 15 : 16;
  const leadHipIdx = isRightHanded ? 23 : 24;
  const trailHipIdx = isRightHanded ? 24 : 23;
  const leadKneeIdx = isRightHanded ? 25 : 26;
  const trailKneeIdx = isRightHanded ? 26 : 25;
  const leadAnkleIdx = isRightHanded ? 27 : 28;
  const trailAnkleIdx = isRightHanded ? 28 : 27;

  const w = landmarks.width || 1280;
  const h = landmarks.height || 720;
  const timeMs = (frameIdx / Math.max(1, fps)) * 1000;
  const pt = findNearestTimeSeriesPoint(timeSeriesData, timeMs);
  const speedTorso = calcJointTorsoSpeed(landmarks, frameIdx, jointIdx, fps, w, h);
  const confidencePct = Math.round((p[jointIdx][2] || 0) * 100);

  let phaseLabel = '動作準備 / 跟隨期';
  if (events) {
    if (Math.abs(timeMs - events.fc_ms) <= 12) phaseLabel = '⚡ FC 前腳著地';
    else if (Math.abs(timeMs - events.mer_ms) <= 12) phaseLabel = '🔥 MER 最大外旋';
    else if (Math.abs(timeMs - events.br_ms) <= 12) phaseLabel = '⚾ BR 球離手';
    else if (timeMs > events.fc_ms && timeMs < events.mer_ms) phaseLabel = '手臂後拉期 (Cocking)';
    else if (timeMs > events.mer_ms && timeMs < events.br_ms) phaseLabel = '極速加速期 (Accel)';
  }

  let roleBadge = '全身運動鏈關節';
  let roleClass = 'bg-sky-500/20 text-sky-300 border-sky-500/40';
  const metrics: HoveredJointMetric[] = [];

  if (jointIdx === throwElbowIdx) {
    roleBadge = '核心強調 · 投球側手肘 (UCL)';
    roleClass = 'bg-amber-500/25 text-amber-200 border-amber-400/60';
    const flex2d = calcAngle2DDeg(p, throwShoulderIdx, throwElbowIdx, throwWristIdx, w, h);
    const flexVal = pt?.elbow_flexion_deg ?? flex2d;
    const varus = pt?.elbow_varus_torque_Nm ?? null;
    const medial = pt?.elbow_medial_force_N ?? null;
    const flexTq = pt?.elbow_flexion_torque_Nm ?? null;
    const powerW = pt?.elbow_power_joint_W ?? null;

    metrics.push({
      label: '瞬時肘外翻力矩',
      value: varus != null ? `${varus.toFixed(1)} N·m` : '—',
      accentClass:
        varus != null && varus >= 55
          ? 'text-rose-400'
          : varus != null && varus >= 35
            ? 'text-amber-300'
            : 'text-emerald-300',
    });
    metrics.push({
      label: '瞬時肘內側拉力',
      value: medial != null ? `${medial.toFixed(0)} N` : '—',
      accentClass: 'text-cyan-300',
    });
    metrics.push({
      label: '瞬時肘屈曲角度',
      value: flexVal != null ? `${flexVal.toFixed(1)}°` : '—',
      accentClass: 'text-yellow-300',
    });
    metrics.push({
      label: '肘屈曲力矩 / 功率',
      value:
        flexTq != null || powerW != null
          ? `${flexTq != null ? `${flexTq.toFixed(1)} N·m` : '—'} · ${
              powerW != null ? `${powerW.toFixed(0)} W` : '—'
            }`
          : speedTorso != null
            ? `${speedTorso.toFixed(2)} 軀幹/s`
            : '—',
      accentClass: 'text-slate-200',
    });
  } else if (jointIdx === throwShoulderIdx) {
    roleBadge = '核心強調 · 投球側肩膀';
    roleClass = 'bg-orange-500/25 text-orange-200 border-orange-400/60';
    const abd2d = calcAngle2DDeg(
      p,
      isRightHanded ? 24 : 23,
      throwShoulderIdx,
      throwElbowIdx,
      w,
      h
    );
    const abdVal = pt?.shoulder_abduction_deg ?? abd2d;
    const sepVal = pt?.hip_shoulder_sep_deg ?? null;
    const shTilt = calcSegmentHorizDeg(p, 11, 12, w, h);

    metrics.push({
      label: '瞬時肩外展角度',
      value: abdVal != null ? `${abdVal.toFixed(1)}°` : '—',
      accentClass:
        abdVal != null && (abdVal < 75 || abdVal > 110)
          ? 'text-amber-300'
          : 'text-emerald-300',
    });
    metrics.push({
      label: '瞬時髖肩分離度',
      value: sepVal != null ? `${sepVal.toFixed(1)}°` : '—',
      accentClass: 'text-cyan-300',
    });
    metrics.push({
      label: '肩連線水平傾角',
      value: shTilt != null ? `${shTilt.toFixed(1)}°` : '—',
      accentClass: 'text-slate-200',
    });
    metrics.push({
      label: '關節移動速率',
      value: speedTorso != null ? `${speedTorso.toFixed(2)} 軀幹/s` : '—',
      accentClass: 'text-slate-300',
    });
  } else if (
    jointIdx === throwWristIdx ||
    jointIdx === (isRightHanded ? 18 : 17) ||
    jointIdx === (isRightHanded ? 20 : 19)
  ) {
    roleBadge =
      jointIdx === throwWristIdx
        ? '核心強調 · 投球側手腕 (出手末端)'
        : '投球側手指末端';
    roleClass = 'bg-rose-500/25 text-rose-200 border-rose-400/60';
    const spd = pt ? pt.hand_speed_m_s : null;
    const omega = pt?.forearm_omega_rad_s ?? null;
    const flexVal =
      pt?.elbow_flexion_deg ??
      calcAngle2DDeg(p, throwShoulderIdx, throwElbowIdx, throwWristIdx, w, h);

    metrics.push({
      label: '手部末端線速度',
      value:
        spd != null
          ? `${spd.toFixed(2)} m/s (${(spd * 3.6).toFixed(1)} km/h / ${(spd * 2.23694).toFixed(1)} mph)`
          : '—',
      accentClass: 'text-rose-300',
    });
    metrics.push({
      label: '前臂旋轉角速度',
      value: omega != null ? `${omega.toFixed(1)} rad/s` : '—',
      accentClass: 'text-cyan-300',
    });
    metrics.push({
      label: '手肘伸展夾角',
      value: flexVal != null ? `${flexVal.toFixed(1)}°` : '—',
      accentClass: 'text-yellow-300',
    });
    metrics.push({
      label: '畫面移動速率',
      value: speedTorso != null ? `${speedTorso.toFixed(2)} 軀幹/s` : '—',
      accentClass: 'text-slate-300',
    });
  } else if (jointIdx === leadKneeIdx) {
    roleBadge = '關鍵強調 · 前腳膝蓋 (煞車支撐)';
    roleClass = 'bg-cyan-500/25 text-cyan-200 border-cyan-400/60';
    const kneeFlex = calcAngle2DDeg(p, leadHipIdx, leadKneeIdx, leadAnkleIdx, w, h);

    metrics.push({
      label: '前膝瞬時夾角',
      value: kneeFlex != null ? `${kneeFlex.toFixed(1)}°` : '—',
      accentClass:
        kneeFlex != null && kneeFlex < 135 ? 'text-amber-300' : 'text-emerald-300',
    });
    metrics.push({
      label: '關節移動速率',
      value: speedTorso != null ? `${speedTorso.toFixed(2)} 軀幹/s` : '—',
      accentClass: 'text-cyan-300',
    });
    if (pt?.elbow_varus_torque_Nm != null) {
      metrics.push({
        label: '同期肘外翻負荷',
        value: `${pt.elbow_varus_torque_Nm.toFixed(1)} N·m`,
        accentClass: 'text-slate-200',
      });
    }
  } else if (jointIdx === trailKneeIdx) {
    roleBadge = '軸心腳推進關節';
    const kneeFlex = calcAngle2DDeg(p, trailHipIdx, trailKneeIdx, trailAnkleIdx, w, h);
    metrics.push({
      label: '後膝屈曲夾角',
      value: kneeFlex != null ? `${kneeFlex.toFixed(1)}°` : '—',
      accentClass: 'text-cyan-300',
    });
    metrics.push({
      label: '推進移動速率',
      value: speedTorso != null ? `${speedTorso.toFixed(2)} 軀幹/s` : '—',
      accentClass: 'text-slate-200',
    });
  } else if (jointIdx === 23 || jointIdx === 24) {
    roleBadge = jointIdx === leadHipIdx ? '前導髖關節 (骨盆帶動)' : '軸心髖關節 (下盤發力)';
    roleClass = 'bg-blue-500/25 text-blue-200 border-blue-400/60';
    const hipFlex = calcAngle2DDeg(
      p,
      jointIdx === 23 ? 11 : 12,
      jointIdx,
      jointIdx === 23 ? 25 : 26,
      w,
      h
    );
    const pelvisTilt = calcSegmentHorizDeg(p, 23, 24, w, h);
    metrics.push({
      label: '瞬時髖肩分離度',
      value: pt?.hip_shoulder_sep_deg != null ? `${pt.hip_shoulder_sep_deg.toFixed(1)}°` : '—',
      accentClass: 'text-cyan-300',
    });
    metrics.push({
      label: '髖屈曲夾角',
      value: hipFlex != null ? `${hipFlex.toFixed(1)}°` : '—',
      accentClass: 'text-emerald-300',
    });
    metrics.push({
      label: '骨盆水平傾角',
      value: pelvisTilt != null ? `${pelvisTilt.toFixed(1)}°` : '—',
      accentClass: 'text-slate-200',
    });
  } else {
    let localAngle: number | null = null;
    let localAngleLabel = '關節夾角';
    if (jointIdx === nonThrowElbowIdx) {
      localAngle = calcAngle2DDeg(p, nonThrowShoulderIdx, nonThrowElbowIdx, nonThrowWristIdx, w, h);
      localAngleLabel = '手套側肘屈曲角';
    } else if (jointIdx === nonThrowShoulderIdx) {
      localAngle = calcAngle2DDeg(
        p,
        isRightHanded ? 23 : 24,
        nonThrowShoulderIdx,
        nonThrowElbowIdx,
        w,
        h
      );
      localAngleLabel = '手套側肩外展角';
    } else if (jointIdx === leadAnkleIdx || jointIdx === trailAnkleIdx) {
      localAngle = calcSegmentHorizDeg(
        p,
        jointIdx === leadAnkleIdx ? leadKneeIdx : trailKneeIdx,
        jointIdx,
        w,
        h
      );
      localAngleLabel = '小腿傾角';
    }
    if (localAngle != null) {
      metrics.push({
        label: localAngleLabel,
        value: `${localAngle.toFixed(1)}°`,
        accentClass: 'text-cyan-300',
      });
    }
    metrics.push({
      label: '關節瞬時速率',
      value: speedTorso != null ? `${speedTorso.toFixed(2)} 軀幹/s` : '—',
      accentClass: 'text-emerald-300',
    });
    if (pt) {
      metrics.push({
        label: '同期投球手速度',
        value: `${pt.hand_speed_m_s.toFixed(2)} m/s`,
        accentClass: 'text-slate-200',
      });
    }
  }

  return {
    idx: jointIdx,
    name: JOINT_HOVER_LABELS[jointIdx] || `關節 #${jointIdx}`,
    roleBadge,
    roleClass,
    pctX,
    pctY,
    frameIdx,
    timeMs,
    phaseLabel,
    confidencePct,
    metrics,
  };
}

export const PitchViewer: React.FC<PitchViewerProps> = ({
  landmarks,
  videoBlob,
  events,
  timeSeriesData,
  dynamicsMetrics: _dynamicsMetrics,
  currentFrame,
  setCurrentFrame,
  manualMarkers,
  onSetMarker,
  onClearMarkers,
  onRequestNewAnalysis,
  onOpenTutorial,
  pitcherName = 'Pitcher',
  initialViewMode,
  isCompareMode = false,
  onToggleCompareMode,
  compareLandmarks,
  compareEvents,
  compareSessionId,
  compareSessionName,
  compareSessionsList = [],
  onSelectCompareSession,
  onApplyJointCorrections,
  isApplyingJointCorrections = false,
}) => {
  const mainVideoRef = useRef<HTMLVideoElement>(null);
  const rawVideoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playRate, setPlayRate] = useState<number>(0.25);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  // 檢視模式：'overlay' (重疊) | 'sideBySide' (左右並排原片vs分析) | 'skeleton' (純骨架)
  const [viewMode, setViewMode] = useState<'overlay' | 'sideBySide' | 'skeleton'>(
    initialViewMode ?? (!videoBlob && landmarks.n_frames > 0 ? 'skeleton' : 'overlay')
  );
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [showJoints, setShowJoints] = useState(true);
  const [highlightKeyJoints, setHighlightKeyJoints] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showTrail, setShowTrail] = useState(true);
  const [showHand3DTrail, setShowHand3DTrail] = useState(false);
  const [showFlawHighlights, setShowFlawHighlights] = useState(true);
  const [hideNonThrowingArm, setHideNonThrowingArm] = useState(false);
  const [skeletonOpacity, setSkeletonOpacity] = useState<number>(0.9);
  const [videoTextScale, setVideoTextScale] = useState<number>(1.0);
  const [frameOffset, setFrameOffset] = useState<number>(0); // 時間軸微調（幀）
  const [stepSyncMode, setStepSyncMode] = useState<boolean>(true); // 低倍速/Safari 逐幀解碼同步

  const [hoveredJoint, setHoveredJoint] = useState<HoveredJointTooltip | null>(null);
  const hoveredJointIdxRef = useRef<number | null>(null);
  const hoverPointerRef = useRef<{ clientX: number; clientY: number } | null>(null);

  // 手動拖曳關節校正狀態
  const [isJointEditMode, setIsJointEditMode] = useState(false);
  const [neighborSpread, setNeighborSpread] = useState<0 | 1 | 2>(1);
  const [draftLandmarks, setDraftLandmarks] = useState<LandmarksRecord>(() =>
    cloneLandmarksRecord(landmarks)
  );
  const draftLandmarksRef = useRef<LandmarksRecord>(draftLandmarks);
  const [editedJointsByFrame, setEditedJointsByFrame] = useState<Record<number, number[]>>({});
  const editedJointsByFrameRef = useRef<Record<number, number[]>>({});
  editedJointsByFrameRef.current = editedJointsByFrame;
  const [undoStack, setUndoStack] = useState<
    { landmarks: LandmarksRecord; edited: Record<number, number[]> }[]
  >([]);
  const draggingStateRef = useRef<{
    pointerId: number;
    jointIdx: number;
    centerFrame: number;
    startNormX: number;
    startNormY: number;
    snapshotByFrame: Map<number, [number, number, number]>;
    undoSnapshot: { landmarks: LandmarksRecord; edited: Record<number, number[]> };
    didMove: boolean;
  } | null>(null);
  const [draggingJointUi, setDraggingJointUi] = useState<{
    jointIdx: number;
    normX: number;
    normY: number;
  } | null>(null);

  // 匯出重疊影片狀態
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportError, setExportError] = useState<string | null>(null);

  const editedFrameCount = Object.keys(editedJointsByFrame).length;
  const hasDirtyEdits = editedFrameCount > 0;
  const totalEditedJointCount = Object.values(editedJointsByFrame).reduce(
    (sum, arr) => sum + arr.length,
    0
  );
  const activeLandmarks = isJointEditMode || hasDirtyEdits ? draftLandmarks : landmarks;

  useEffect(() => {
    const cloned = cloneLandmarksRecord(landmarks);
    draftLandmarksRef.current = cloned;
    setDraftLandmarks(cloned);
    setEditedJointsByFrame({});
    setUndoStack([]);
    draggingStateRef.current = null;
    setDraggingJointUi(null);
  }, [landmarks]);

  const totalFrames = activeLandmarks.n_frames || 1;
  const fps = activeLandmarks.capture_fps || 240;
  const isRightHanded = activeLandmarks.handedness === 'R';
  const currentFrameRef = useRef<number>(currentFrame);
  currentFrameRef.current = currentFrame;
  const frameOffsetRef = useRef<number>(frameOffset);
  frameOffsetRef.current = frameOffset;

  // 1. 綁定影片來源 Blob URL（若無影片但有骨架座標則自動切至純力學骨架檢視）
  useEffect(() => {
    if (videoBlob) {
      const url = URL.createObjectURL(videoBlob);
      setVideoUrl(url);

      return () => {
        URL.revokeObjectURL(url);
      };
    } else {
      setVideoUrl(null);
      if (landmarks.n_frames > 0) {
        setViewMode('skeleton');
      }
    }
  }, [videoBlob, landmarks.n_frames]);

  // 2. 確保雙影片來源、playbackRate 隨時同步，且載入後自動對齊分析起始時間 (startSec = pts[0])
  useEffect(() => {
    if (!videoUrl) return;

    const alignVideoStart = (vid: HTMLVideoElement | null) => {
      if (!vid) return;
      const startSec = landmarks.pts && landmarks.pts.length > 0 ? landmarks.pts[0] : 0;
      const onLoaded = () => {
        if (startSec > 0 && Math.abs(vid.currentTime - startSec) > 0.03) {
          vid.currentTime = startSec;
        }
      };
      if (vid.readyState >= 1) {
        onLoaded();
      } else {
        vid.addEventListener('loadedmetadata', onLoaded, { once: true });
      }
    };

    if (mainVideoRef.current && mainVideoRef.current.src !== videoUrl) {
      mainVideoRef.current.src = videoUrl;
      mainVideoRef.current.load();
    }
    if (rawVideoRef.current && rawVideoRef.current.src !== videoUrl) {
      rawVideoRef.current.src = videoUrl;
      rawVideoRef.current.load();
    }
    if (mainVideoRef.current) {
      mainVideoRef.current.playbackRate = playRate;
      alignVideoStart(mainVideoRef.current);
    }
    if (rawVideoRef.current) {
      rawVideoRef.current.playbackRate = playRate;
      alignVideoStart(rawVideoRef.current);
    }
  }, [videoUrl, viewMode, playRate, landmarks]);

  // 3. 影格精確跳轉並等待 seeked 解碼後才同步重繪
  const seekToFrame = useCallback(
    async (frameIndex: number) => {
      const clamped = Math.max(0, Math.min(totalFrames - 1, frameIndex));
      currentFrameRef.current = clamped;
      setCurrentFrame(clamped);

      let targetTime = (clamped + 0.5) / (landmarks.video_fps || fps);
      if (landmarks.pts && landmarks.pts[clamped] !== undefined) {
        targetTime = landmarks.pts[clamped];
      }

      const promises: Promise<void>[] = [];
      if (mainVideoRef.current && mainVideoRef.current.duration) {
        promises.push(seekAndWaitDecoded(mainVideoRef.current, targetTime));
      }
      if (rawVideoRef.current && rawVideoRef.current.duration) {
        promises.push(seekAndWaitDecoded(rawVideoRef.current, targetTime));
      }
      if (promises.length > 0) {
        await Promise.all(promises);
      }
    },
    [totalFrames, landmarks, fps, setCurrentFrame]
  );

  // 是否採用逐幀解碼同步 (stepPlay)：低倍速 (≤0.25x) 且開啟逐幀保護時啟用，確保 Safari 與 iOS 零提前偏移
  const useStepPlay = Boolean(videoUrl && stepSyncMode && playRate <= 0.25);

  // 4. 播放 / 暫停控制器
  const togglePlay = useCallback(async () => {
    const mainVid = mainVideoRef.current;
    const rawVid = rawVideoRef.current;

    if (isPlaying) {
      setIsPlaying(false);
      mainVid?.pause();
      rawVid?.pause();
    } else {
      const ptsArr = landmarks.pts;
      const tStart = ptsArr && ptsArr.length > 0 ? ptsArr[0] : 0;
      const outOfStart = mainVid && ptsArr && ptsArr.length > 0 && mainVid.currentTime < tStart - 0.02;
      const startFrom = currentFrame >= totalFrames - 1 || outOfStart ? 0 : currentFrame;

      if (startFrom === 0 && (currentFrame >= totalFrames - 1 || outOfStart)) {
        await seekToFrame(0);
      } else {
        currentFrameRef.current = startFrom;
      }
      setIsPlaying(true);
      if (!useStepPlay) {
        if (mainVid) {
          mainVid.playbackRate = playRate;
          mainVid.play().catch(() => {});
        }
        if (rawVid && viewMode === 'sideBySide') {
          rawVid.playbackRate = playRate;
          rawVid.play().catch(() => {});
        }
      }
    }
  }, [isPlaying, currentFrame, totalFrames, landmarks.pts, seekToFrame, useStepPlay, playRate, viewMode]);

  // 6. 無實體影片時的軟體計時迴圈
  useEffect(() => {
    let animId: number;
    let lastTime = performance.now();

    const timerLoop = (now: number) => {
      if (isPlaying && !videoUrl) {
        const delta = now - lastTime;
        const frameInterval = 1000 / (fps * playRate);

        if (delta >= frameInterval) {
          lastTime = now;
          setCurrentFrame((prev) => {
            if (prev >= totalFrames - 1) {
              setIsPlaying(false);
              return 0;
            }
            return prev + 1;
          });
        }
        animId = requestAnimationFrame(timerLoop);
      }
    };

    if (isPlaying && !videoUrl) {
      lastTime = performance.now();
      animId = requestAnimationFrame(timerLoop);
    }
    return () => cancelAnimationFrame(animId);
  }, [isPlaying, videoUrl, fps, playRate, totalFrames, setCurrentFrame]);

  // 7. 2D 骨架與對比 Ghost Pose 繪製核心
  const drawSkeletonToContext = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      w: number,
      h: number,
      targetFrame: number,
      includeBackground: boolean,
      sourceVideoEl: HTMLVideoElement | null
    ) => {
      const u = Math.max(1, w / 900);

      // 計算影片在畫布內的實際顯示範圍（消除黑邊 letterbox 偏移）
      const { dx, dy, dw, dh } = computeVideoDisplayRect(sourceVideoEl, w, h);

      if (includeBackground) {
        ctx.fillStyle = '#070a12';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#151d2d';
        ctx.lineWidth = 1;
        for (let x = 0; x < w; x += 60) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
        }
        for (let y = 0; y < h; y += 60) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
      } else {
        ctx.clearRect(0, 0, w, h);
      }

      const sourceLandmarks =
        isJointEditMode || hasDirtyEdits ? draftLandmarksRef.current : landmarks;

      // 若影片當前播放時間落在裁切分析區間 [startSec, endSec] 之外，絕不繪製骨架以防與畫面錯位
      if (
        !includeBackground &&
        sourceVideoEl &&
        sourceLandmarks.pts &&
        sourceLandmarks.pts.length > 0 &&
        Number.isFinite(sourceVideoEl.currentTime)
      ) {
        const tStart = sourceLandmarks.pts[0];
        const tEnd = sourceLandmarks.pts[sourceLandmarks.pts.length - 1];
        if (sourceVideoEl.currentTime < tStart - 0.08 || sourceVideoEl.currentTime > tEnd + 0.08) {
          return;
        }
      }

      // 依確切影格索引讀取座標（不進行錯位陣列位置備援，避免起始點前顯示第一幀骨架）
      const p = getFramePoints(sourceLandmarks, targetFrame);
      if (!p) return;

      const X = (idx: number) => dx + p[idx][0] * dw;
      const Y = (idx: number) => dy + p[idx][1] * dh;
      const nonThrowDistal = isRightHanded
        ? new Set([13, 15, 17, 19])
        : new Set([14, 16, 18, 20]);
      const vis = (idx: number) =>
        p[idx] !== undefined &&
        p[idx][2] >= 0.35 &&
        !(hideNonThrowingArm && nonThrowDistal.has(idx));

      ctx.save();
      ctx.globalAlpha = skeletonOpacity;

      // 7.1 【對比模式】繪製 Session B 琥珀色幽靈骨架 (Ghost Skeleton)
      if (isCompareMode && compareLandmarks && events && compareEvents) {
        // 以相對於 Ball Release (BR) 的時間差 τ 進行跨投球對齊
        const currentMs = (targetFrame / fps) * 1000;
        const tau = currentMs - events.br_ms;
        const compareFps = compareLandmarks.capture_fps || 240;
        const targetCompareMs = compareEvents.br_ms + tau;
        const compareFrame = Math.max(
          0,
          Math.min(
            compareLandmarks.n_frames - 1,
            Math.round((targetCompareMs * compareFps) / 1000)
          )
        );

        const pB = getFramePoints(compareLandmarks, compareFrame);

        if (pB) {
          ctx.save();
          ctx.globalAlpha = 0.55;
          const XB = (idx: number) => dx + pB[idx][0] * dw;
          const YB = (idx: number) => dy + pB[idx][1] * dh;
          const compareNonThrow = compareLandmarks.handedness === 'R'
            ? new Set([13, 15, 17, 19])
            : new Set([14, 16, 18, 20]);
          const visB = (idx: number) =>
            pB[idx] !== undefined &&
            pB[idx][2] >= 0.35 &&
            !(hideNonThrowingArm && compareNonThrow.has(idx));

          // 對比骨架連線 (琥珀色虛線)
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 3.5 * u;
          ctx.setLineDash([5 * u, 3 * u]);
          for (const [a, b] of BONES) {
            if (!visB(a) || !visB(b)) continue;
            ctx.beginPath();
            ctx.moveTo(XB(a), YB(a));
            ctx.lineTo(XB(b), YB(b));
            ctx.stroke();
          }
          ctx.setLineDash([]);

          // 對比骨架關節點
          for (const [idx] of JOINTS_DEF) {
            if (!visB(idx)) continue;
            ctx.fillStyle = '#f59e0b';
            ctx.beginPath();
            ctx.arc(XB(idx), YB(idx), 4.5 * u, 0, Math.PI * 2);
            ctx.fill();
          }

          ctx.restore();
        }
      }

      // 7.2 平滑化手腕揮臂軌跡（含可見度防呆、速度梯度著色與 BR 釋放點標示）
      if (showTrail) {
        const throwingWristIdx = isRightHanded ? 16 : 15;
        const trailStart = Math.max(0, targetFrame - 34);
        const brFrameIdx = events ? Math.round((events.br_ms * fps) / 1000) : -1;

        const pts: { x: number; y: number; frame: number; speed: number }[] = [];
        for (let j = trailStart; j <= targetFrame; j++) {
          const pj = getFramePoints(sourceLandmarks, j);
          if (!pj || !pj[throwingWristIdx] || pj[throwingWristIdx][2] < 0.35) continue;
          const px = dx + pj[throwingWristIdx][0] * dw;
          const py = dy + pj[throwingWristIdx][1] * dh;
          let speed = 0;
          if (pts.length > 0) {
            const prev = pts[pts.length - 1];
            const df = Math.max(1, j - prev.frame);
            const dist = Math.hypot(px - prev.x, py - prev.y);
            // 若相鄰幀跨越超過畫面寬度 24%，視為異常斷點跳過避免拉出誤線
            if (dist > 0.24 * dw * df) continue;
            speed = dist / df;
          }
          pts.push({ x: px, y: py, frame: j, speed });
        }

        if (pts.length >= 2) {
          const maxSpd = Math.max(8 * u, ...pts.map((pt) => pt.speed));
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          for (let i = 1; i < pts.length; i++) {
            const p0 = pts[i - 1];
            const p1 = pts[i];
            const ratio = i / (pts.length - 1);
            const spdNorm = Math.min(1, p1.speed / maxSpd);
            // 速度顏色映射：慢速青色 → 中速琥珀 → 極速洋紅/玫瑰紅
            let strokeCol = '#38bdf8';
            if (spdNorm > 0.62) strokeCol = '#f43f5e';
            else if (spdNorm > 0.3) strokeCol = '#f59e0b';

            ctx.strokeStyle = strokeCol;
            ctx.lineWidth = (2.0 + 2.4 * ratio) * u;
            ctx.globalAlpha = (0.22 + 0.78 * ratio) * skeletonOpacity;
            ctx.beginPath();
            if (i < pts.length - 1) {
              const p2 = pts[i + 1];
              const mx0 = (p0.x + p1.x) / 2;
              const my0 = (p0.y + p1.y) / 2;
              const mx1 = (p1.x + p2.x) / 2;
              const my1 = (p1.y + p2.y) / 2;
              ctx.moveTo(i === 1 ? p0.x : mx0, i === 1 ? p0.y : my0);
              ctx.quadraticCurveTo(p1.x, p1.y, mx1, my1);
            } else {
              const mx0 = (p0.x + p1.x) / 2;
              const my0 = (p0.y + p1.y) / 2;
              ctx.moveTo(pts.length === 2 ? p0.x : mx0, pts.length === 2 ? p0.y : my0);
              ctx.lineTo(p1.x, p1.y);
            }
            ctx.stroke();

            // 若該軌跡點剛好是 BR 球離手位置，畫出釋球環標記
            if (brFrameIdx >= 0 && Math.abs(p1.frame - brFrameIdx) <= 0) {
              ctx.globalAlpha = skeletonOpacity;
              ctx.strokeStyle = '#38bdf8';
              ctx.lineWidth = 2.5 * u;
              ctx.beginPath();
              ctx.arc(p1.x, p1.y, 9 * u, 0, Math.PI * 2);
              ctx.stroke();
            }
          }
          ctx.globalAlpha = skeletonOpacity;
        }
      }

      // 7.2B 手掌移動 3D 殘影軌跡（結合 Z 軸深度透視縮放、色彩深度編碼與立體殘影網格）
      if (showHand3DTrail) {
        const throwingShoulderIdx = isRightHanded ? 12 : 11;
        const throwingElbowIdx = isRightHanded ? 14 : 13;
        const throwingWristIdx = isRightHanded ? 16 : 15;
        const throwingPinkyIdx = isRightHanded ? 18 : 17;
        const throwingIndexIdx = isRightHanded ? 20 : 19;

        const trailSpan = Math.max(24, Math.min(48, Math.round(fps * 0.18)));
        const trailStart3D = Math.max(0, targetFrame - trailSpan);

        interface PalmSample3D {
          frame: number;
          wx: number;
          wy: number;
          px: number;
          py: number;
          ix: number;
          iy: number;
          cx: number;
          cy: number;
          relZ: number;
          depthNorm: number; // +1 近景(朝向鏡頭) .. 0 中景 .. -1 遠景(身後)
          perspScale: number;
        }

        const depthToRgb = (dn: number): [number, number, number] => {
          const clamped = Math.max(-1, Math.min(1, dn));
          if (clamped >= 0) {
            // 中景紫 (#a855f7 -> 168,85,247) 漸變至 近景亮青 (#22d3ee -> 34,211,238)
            const t = clamped;
            return [
              Math.round(168 + (34 - 168) * t),
              Math.round(85 + (211 - 85) * t),
              Math.round(247 + (238 - 247) * t),
            ];
          }
          // 遠景琥珀玫瑰 (#fb7185 -> 251,113,133 / #f59e0b -> 245,158,11) 漸變至 中景紫 (#a855f7)
          const t = -clamped;
          return [
            Math.round(168 + (251 - 168) * t),
            Math.round(85 + (135 - 85) * t),
            Math.round(247 + (68 - 247) * t),
          ];
        };

        const samples3D: PalmSample3D[] = [];
        for (let j = trailStart3D; j <= targetFrame; j++) {
          const pj = getFramePoints(sourceLandmarks, j);
          if (!pj || !pj[throwingWristIdx] || pj[throwingWristIdx][2] < 0.32) continue;

          const wx = dx + pj[throwingWristIdx][0] * dw;
          const wy = dy + pj[throwingWristIdx][1] * dh;

          if (samples3D.length > 0) {
            const prev = samples3D[samples3D.length - 1];
            const df = Math.max(1, j - prev.frame);
            if (Math.hypot(wx - prev.wx, wy - prev.wy) > 0.25 * dw * df) continue;
          }

          let px = wx;
          let py = wy;
          let ix = wx;
          let iy = wy;
          const hasPinky = pj[throwingPinkyIdx] && pj[throwingPinkyIdx][2] >= 0.25;
          const hasIndex = pj[throwingIndexIdx] && pj[throwingIndexIdx][2] >= 0.25;

          if (hasPinky) {
            px = dx + pj[throwingPinkyIdx][0] * dw;
            py = dy + pj[throwingPinkyIdx][1] * dh;
          }
          if (hasIndex) {
            ix = dx + pj[throwingIndexIdx][0] * dw;
            iy = dy + pj[throwingIndexIdx][1] * dh;
          }

          // 若指尖因極速揮臂暫時模糊缺漏，沿前臂方向合成對稱手掌輪廓確保 3D 殘影連續不閃爍
          if (!hasPinky || !hasIndex) {
            const el = pj[throwingElbowIdx];
            const fx = el && el[2] >= 0.25 ? wx - (dx + el[0] * dw) : 0;
            const fy = el && el[2] >= 0.25 ? wy - (dy + el[1] * dh) : -24 * u;
            const fLen = Math.max(12 * u, Math.hypot(fx, fy));
            const ux = fx / fLen;
            const uy = fy / fLen;
            const nx = -uy;
            const ny = ux;
            const palmLen = Math.min(22 * u, Math.max(10 * u, fLen * 0.28));
            if (!hasPinky) {
              px = wx + ux * palmLen - nx * (palmLen * 0.45);
              py = wy + uy * palmLen - ny * (palmLen * 0.45);
            }
            if (!hasIndex) {
              ix = wx + ux * (palmLen * 1.1) + nx * (palmLen * 0.45);
              iy = wy + uy * (palmLen * 1.1) + ny * (palmLen * 0.45);
            }
          }

          const cx = wx * 0.42 + px * 0.29 + ix * 0.29;
          const cy = wy * 0.42 + py * 0.29 + iy * 0.29;

          let relZ = 0;
          const zArr = sourceLandmarks.Z?.[j];
          if (zArr && zArr.length >= 25) {
            const shZ = zArr[throwingShoulderIdx] ?? 0;
            const hipZ = ((zArr[23] ?? 0) + (zArr[24] ?? 0)) / 2;
            const refZ = shZ * 0.65 + hipZ * 0.35;
            const wrZ = zArr[throwingWristIdx] ?? refZ;
            const pkZ = zArr[throwingPinkyIdx] ?? wrZ;
            const ixZ = zArr[throwingIndexIdx] ?? wrZ;
            const palmZ = wrZ * 0.45 + pkZ * 0.275 + ixZ * 0.275;
            relZ = Math.max(-0.7, Math.min(0.7, palmZ - refZ));
          } else if (pj[throwingShoulderIdx] && pj[throwingShoulderIdx][2] >= 0.3) {
            // 舊紀錄無 Z 軸時以相對於投球肩的前後伸展估計近似深度
            relZ = Math.max(
              -0.45,
              Math.min(0.45, (pj[throwingWristIdx][0] - pj[throwingShoulderIdx][0]) * (isRightHanded ? -1.1 : 1.1))
            );
          }

          const depthNorm = Math.max(-1, Math.min(1, -relZ / 0.42));
          const perspScale = 1 + 0.42 * depthNorm;

          samples3D.push({
            frame: j,
            wx,
            wy,
            px,
            py,
            ix,
            iy,
            cx,
            cy,
            relZ,
            depthNorm,
            perspScale,
          });
        }

        if (samples3D.length >= 2) {
          ctx.save();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';

          // 層 1：3D 透視手掌質心立體緞帶軌跡 (Z 深度著色與透視線寬)
          for (let i = 1; i < samples3D.length; i++) {
            const s0 = samples3D[i - 1];
            const s1 = samples3D[i];
            const ratio = i / (samples3D.length - 1);
            const [r, g, b] = depthToRgb((s0.depthNorm + s1.depthNorm) * 0.5);

            // 外層立體景深光暈
            ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(0.08 + 0.22 * ratio * ratio) * skeletonOpacity})`;
            ctx.lineWidth = (7.5 * s1.perspScale * (0.45 + 0.55 * ratio)) * u;
            ctx.beginPath();
            ctx.moveTo(s0.cx, s0.cy);
            ctx.lineTo(s1.cx, s1.cy);
            ctx.stroke();

            // 內層高對比 3D 路徑核心
            ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(0.28 + 0.72 * ratio) * skeletonOpacity})`;
            ctx.lineWidth = (2.6 * s1.perspScale * (0.45 + 0.55 * ratio)) * u;
            ctx.beginPath();
            ctx.moveTo(s0.cx, s0.cy);
            ctx.lineTo(s1.cx, s1.cy);
            ctx.stroke();
          }

          // 層 2：等距採樣手掌 3D 殘影多邊形 + Z 軸視差立體投影輪廓
          const maxGhosts = 13;
          const ghostStep = Math.max(1, Math.floor((samples3D.length - 1) / (maxGhosts - 1)));
          const ghostIndices: number[] = [];
          for (let idx = 0; idx < samples3D.length - 1; idx += ghostStep) {
            ghostIndices.push(idx);
          }
          ghostIndices.push(samples3D.length - 1);

          for (let gIdx = 0; gIdx < ghostIndices.length; gIdx++) {
            const s = samples3D[ghostIndices[gIdx]];
            const ratio = ghostIndices[gIdx] / Math.max(1, samples3D.length - 1);
            const fade = (0.14 + 0.68 * Math.pow(ratio, 1.45)) * skeletonOpacity;
            const [r, g, b] = depthToRgb(s.depthNorm);
            const isCurrent = gIdx === ghostIndices.length - 1;

            // 依 Z 深度透視略微放大/縮小殘影手掌
            const scaleAmt = 0.85 + 0.28 * (s.perspScale - 0.58) / 0.84;
            const sx = (vx: number) => s.cx + (vx - s.cx) * scaleAmt;
            const sy = (vy: number) => s.cy + (vy - s.cy) * scaleAmt;

            const pWx = sx(s.wx);
            const pWy = sy(s.wy);
            const pPx = sx(s.px);
            const pPy = sy(s.py);
            const pIx = sx(s.ix);
            const pIy = sy(s.iy);

            // 3D Z 軸視差投影殘影底框（將深度差投射為立體稜柱，直觀顯示手掌前進/後退深度）
            const echoDx = -s.relZ * 26 * u;
            const echoDy = s.relZ * 14 * u;

            if (Math.hypot(echoDx, echoDy) > 1.5 * u) {
              ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${fade * 0.42})`;
              ctx.lineWidth = 1.0 * u;
              ctx.setLineDash([2.5 * u, 2.5 * u]);
              ctx.beginPath();
              ctx.moveTo(pWx + echoDx, pWy + echoDy);
              ctx.lineTo(pPx + echoDx, pPy + echoDy);
              ctx.lineTo(pIx + echoDx, pIy + echoDy);
              ctx.closePath();
              ctx.stroke();
              ctx.setLineDash([]);

              // 連接前景手掌與 Z 軸景深底框的立體稜線
              ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${fade * 0.28})`;
              ctx.beginPath();
              ctx.moveTo(pWx, pWy);
              ctx.lineTo(pWx + echoDx, pWy + echoDy);
              ctx.moveTo(pPx, pPy);
              ctx.lineTo(pPx + echoDx, pPy + echoDy);
              ctx.moveTo(pIx, pIy);
              ctx.lineTo(pIx + echoDx, pIy + echoDy);
              ctx.stroke();
            }

            // 繪製手掌半透明立體殘影三角形
            ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${fade * (isCurrent ? 0.36 : 0.22)})`;
            ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${Math.min(1, fade * 1.15)})`;
            ctx.lineWidth = (isCurrent ? 2.1 : 1.35) * u;
            ctx.beginPath();
            ctx.moveTo(pWx, pWy);
            ctx.lineTo(pPx, pPy);
            ctx.lineTo(pIx, pIy);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // 掌心 3D 透視圓盤（隨深度縮放與傾斜橢圓表現立體空間感）
            const discR = (isCurrent ? 7.2 : 4.2 + 1.8 * ratio) * s.perspScale * u;
            ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${fade * (isCurrent ? 0.55 : 0.35)})`;
            ctx.beginPath();
            ctx.ellipse(
              s.cx,
              s.cy,
              discR,
              discR * (0.62 + 0.22 * Math.abs(s.depthNorm)),
              -0.35,
              0,
              Math.PI * 2
            );
            ctx.fill();

            if (isCurrent) {
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.4 * u;
              ctx.beginPath();
              ctx.ellipse(
                s.cx,
                s.cy,
                discR * 1.28,
                discR * 1.28 * (0.62 + 0.22 * Math.abs(s.depthNorm)),
                -0.35,
                0,
                Math.PI * 2
              );
              ctx.stroke();
            }
          }

          // 層 3：右下角精簡 3D 深度色階圖例
          const curSample = samples3D[samples3D.length - 1];
          const legendFontPx = 9.5 * u * videoTextScale;
          const legendText = `手掌 3D 殘影 · Z:${curSample.depthNorm >= 0.15 ? '靠鏡頭(前)' : curSample.depthNorm <= -0.15 ? '身後側(遠)' : '中平面'}  ■近青 ■中紫 ■遠橘`;
          ctx.font = `bold ${legendFontPx}px sans-serif`;
          const lw = ctx.measureText(legendText).width + 16 * u;
          const lh = legendFontPx + 12 * u;
          const lx = Math.max(14 * u, w - lw - 14 * u);
          const ly = Math.max(14 * u, h - lh - 44 * u * Math.max(1, videoTextScale));

          ctx.fillStyle = 'rgba(7, 10, 18, 0.78)';
          ctx.strokeStyle = 'rgba(168, 85, 247, 0.45)';
          ctx.lineWidth = 1 * u;
          ctx.beginPath();
          ctx.roundRect(lx, ly, lw, lh, 6 * u);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#e2e8f0';
          ctx.fillText(legendText, lx + 8 * u, ly + legendFontPx + 4.5 * u);

          ctx.restore();
        }
      }

      // 7.3 Session A 骨架連線（含外輪廓對比邊線，跳過遮擋或已隱蔽的非慣用手骨骼）
      if (showSkeleton) {
        const coreChainSet = new Set([
          '11-12',
          '11-23',
          '12-24',
          '23-24',
          isRightHanded ? '23-25' : '24-26',
          isRightHanded ? '25-27' : '26-28',
        ]);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        for (const [a, b] of BONES) {
          if (!vis(a) || !vis(b)) continue;
          const isThrowingArm = isRightHanded
            ? (a === 12 || a === 14 || a === 16) && b !== 24
            : (a === 11 || a === 13 || a === 15) && b !== 23;
          const isCoreChain = coreChainSet.has(`${a}-${b}`) || coreChainSet.has(`${b}-${a}`);

          const innerWidth = (isThrowingArm ? 4.5 : 2.5) * u;
          const casingWidth = innerWidth + 1.6 * u;

          // 先繪製深色高對比外輪廓邊線，讓骨架在淺色球衣與複雜背景下依然清晰銳利
          ctx.save();
          ctx.strokeStyle = 'rgba(2, 6, 23, 0.86)';
          ctx.lineWidth = casingWidth;
          ctx.beginPath();
          ctx.moveTo(X(a), Y(a));
          ctx.lineTo(X(b), Y(b));
          ctx.stroke();

          // 再繪製內層主色骨骼線（投球側上肢賦予霓虹發光強調）
          ctx.strokeStyle = isThrowingArm ? '#00f59b' : isCoreChain ? '#38bdf8' : '#7dd3fc';
          ctx.lineWidth = innerWidth;
          ctx.beginPath();
          ctx.moveTo(X(a), Y(a));
          ctx.lineTo(X(b), Y(b));
          ctx.stroke();
          ctx.restore();
        }
      }

      // 7.4 關節點（僅繪製可見且未隱藏的關節，含肘部/肩部/手腕/前膝關鍵關節強調、手動拖曳精準對位準星及懸停選中光環）
      if (showJoints || isJointEditMode) {
        const throwShoulderIdx = isRightHanded ? 12 : 11;
        const throwElbowIdx = isRightHanded ? 14 : 13;
        const throwWristIdx = isRightHanded ? 16 : 15;
        const leadKneeIdx = isRightHanded ? 25 : 26;
        const hoveredIdx = hoveredJointIdxRef.current;
        const draggedIdx = draggingStateRef.current?.jointIdx ?? null;
        const editedSet = new Set(editedJointsByFrameRef.current[targetFrame] || []);

        for (const [idx, name, grp] of JOINTS_DEF) {
          const pt = p[idx];
          if (!pt) continue;
          const hiddenNonThrow = hideNonThrowingArm && nonThrowDistal.has(idx);
          if (hiddenNonThrow) continue;
          const isNormalVis = pt[2] >= 0.35;
          const isRescueJoint = !isNormalVis && isJointEditMode && (pt[0] > 0 || pt[1] > 0);
          if (!isNormalVis && !isRescueJoint) continue;

          const cx = X(idx);
          const cy = Y(idx);

          const isThrowShoulder = idx === throwShoulderIdx;
          const isThrowElbow = idx === throwElbowIdx;
          const isThrowWrist = idx === throwWristIdx;
          const isLeadKnee = idx === leadKneeIdx;
          const isKeyHighlight =
            highlightKeyJoints &&
            (isThrowShoulder || isThrowElbow || isThrowWrist || isLeadKnee);
          const isHovered = hoveredIdx === idx;
          const isDragged = draggedIdx === idx;
          const isManuallyEdited = editedSet.has(idx);

          const baseRadius =
            grp === 'hd'
              ? 3.8 * u
              : isThrowElbow || isThrowShoulder
                ? (highlightKeyJoints ? 8.2 : 6.0) * u
                : isThrowWrist
                  ? (highlightKeyJoints ? 7.2 : 5.5) * u
                  : isLeadKnee
                    ? (highlightKeyJoints ? 6.8 : 5.5) * u
                    : 5.5 * u;

          // 手動拖曳精準對位十字線與座標浮標
          if (isDragged) {
            ctx.save();
            ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
            ctx.lineWidth = 1.3 * u;
            ctx.setLineDash([5 * u, 4 * u]);
            ctx.beginPath();
            ctx.moveTo(dx, cy);
            ctx.lineTo(dx + dw, cy);
            ctx.moveTo(cx, dy);
            ctx.lineTo(cx, dy + dh);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.fillStyle = 'rgba(250, 204, 21, 0.25)';
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius + 13 * u, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = '#fde047';
            ctx.lineWidth = 2.6 * u;
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius + 9 * u, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          // 已手動校正關節點的翡翠綠標記環
          if (isManuallyEdited && !isDragged) {
            ctx.save();
            ctx.strokeStyle = '#10b981';
            ctx.lineWidth = 2.2 * u;
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius + 4.5 * u, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          // 關鍵關節點（肘部、肩部等）強調雙層光暈
          if (isKeyHighlight && isNormalVis) {
            const haloColor = isThrowElbow
              ? 'rgba(250, 204, 21, 0.28)'
              : isThrowShoulder
                ? 'rgba(251, 146, 60, 0.26)'
                : isThrowWrist
                  ? 'rgba(244, 63, 94, 0.24)'
                  : 'rgba(34, 211, 238, 0.22)';
            const ringColor = isThrowElbow
              ? '#fde047'
              : isThrowShoulder
                ? '#fb923c'
                : isThrowWrist
                  ? '#fb7185'
                  : '#22d3ee';

            ctx.save();
            ctx.fillStyle = haloColor;
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius * 2.15, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = ringColor;
            ctx.lineWidth = 2.1 * u;
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius * 1.48, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          // 滑鼠懸停目標光環（或校正模式可拖曳虛線提示環）
          if (isHovered && !isDragged) {
            ctx.save();
            ctx.fillStyle = isJointEditMode
              ? 'rgba(250, 204, 21, 0.28)'
              : 'rgba(34, 211, 238, 0.28)';
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius + 9 * u, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = isJointEditMode ? '#fde047' : '#22d3ee';
            ctx.lineWidth = 3 * u;
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius + 6.5 * u, 0, Math.PI * 2);
            ctx.stroke();

            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.6 * u;
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius + 3 * u, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          } else if (isJointEditMode && !isDragged) {
            ctx.save();
            ctx.strokeStyle = isRescueJoint
              ? 'rgba(251, 146, 60, 0.85)'
              : 'rgba(253, 224, 71, 0.45)';
            ctx.lineWidth = 1.4 * u;
            ctx.setLineDash([3 * u, 2 * u]);
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius + 4 * u, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
          }

          if (isRescueJoint) {
            ctx.save();
            ctx.fillStyle = 'rgba(251, 146, 60, 0.35)';
            ctx.strokeStyle = '#fb923c';
            ctx.lineWidth = 1.8 * u;
            ctx.beginPath();
            ctx.arc(cx, cy, baseRadius + 0.5 * u, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.restore();
          } else {
            ctx.fillStyle = JOINT_COLORS[grp] || '#fff';
            ctx.strokeStyle = '#020617';
            ctx.lineWidth = (isKeyHighlight || isHovered || isDragged ? 2.2 : 1.6) * u;

            ctx.beginPath();
            ctx.arc(cx, cy, isHovered || isDragged ? baseRadius + 1.5 * u : baseRadius, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }

          // 肘部與肩部強調核心精準點
          if (isKeyHighlight && isNormalVis && (isThrowElbow || isThrowShoulder)) {
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(cx, cy, 2.3 * u, 0, Math.PI * 2);
            ctx.fill();
          }

          if ((showLabels || isDragged) && name) {
            ctx.font = `bold ${(isKeyHighlight ? 11.5 : 10) * u * videoTextScale}px sans-serif`;
            ctx.fillStyle = isDragged ? '#fde047' : isHovered ? '#67e8f9' : JOINT_COLORS[grp];
            ctx.strokeStyle = '#020617';
            ctx.lineWidth = 2.8 * u * Math.min(1.4, Math.max(0.85, videoTextScale));
            const lx = cx + (baseRadius + 4 * u);
            const ly = cy - (baseRadius + 2 * u);
            ctx.strokeText(name, lx, ly);
            ctx.fillText(name, lx, ly);
          }

          if (isDragged) {
            const dragLabel = `${JOINT_HOVER_LABELS[idx] || name || `J${idx}`} (${pt[0].toFixed(3)}, ${pt[1].toFixed(3)})`;
            const badgeFontPx = 10.5 * u * videoTextScale;
            ctx.save();
            ctx.font = `bold ${badgeFontPx}px monospace`;
            const tw = ctx.measureText(dragLabel).width + 14 * u;
            const th = badgeFontPx + 10 * u;
            const bx = Math.min(w - tw - 10 * u, Math.max(10 * u, cx + 14 * u));
            const by = Math.max(10 * u, cy - th - 14 * u);
            ctx.fillStyle = 'rgba(2, 6, 23, 0.9)';
            ctx.strokeStyle = '#fde047';
            ctx.lineWidth = 1.5 * u;
            ctx.beginPath();
            ctx.roundRect(bx, by, tw, th, 6 * u);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#fef08a';
            ctx.fillText(dragLabel, bx + 7 * u, by + badgeFontPx + 3.5 * u);
            ctx.restore();
          }
        }
      }

      // 7.5 關鍵錯誤點可視化強調
      if (showFlawHighlights && events) {
        const fcFrame = Math.round((events.fc_ms * fps) / 1000);
        const merFrame = Math.round((events.mer_ms * fps) / 1000);
        const brFrame = Math.round((events.br_ms * fps) / 1000);

        const throwElbow = isRightHanded ? 14 : 13;
        const throwWrist = isRightHanded ? 16 : 15;
        const leadKnee = isRightHanded ? 25 : 26;

        // FC 前腳著地：前膝煞車
        if (Math.abs(targetFrame - fcFrame) <= 3 && vis(leadKnee)) {
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 3 * u;
          ctx.beginPath();
          ctx.arc(X(leadKnee), Y(leadKnee), 22 * u, 0, Math.PI * 2);
          ctx.stroke();

          ctx.font = `bold ${12 * u * videoTextScale}px sans-serif`;
          ctx.fillStyle = '#fde047';
          ctx.strokeStyle = '#000';
          ctx.lineWidth = 3 * u;
          const flawText = '⚠️ 前膝煞車點 (Lead-Leg Block): 檢測膝支撐避免能量洩漏';
          ctx.strokeText(flawText, X(leadKnee) + 26 * u, Y(leadKnee));
          ctx.fillText(flawText, X(leadKnee) + 26 * u, Y(leadKnee));
        }

        // MER 最大外旋：手肘外翻應變
        if (Math.abs(targetFrame - merFrame) <= 3 && vis(throwElbow)) {
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 3.5 * u;
          ctx.beginPath();
          ctx.arc(X(throwElbow), Y(throwElbow), 26 * u, 0, Math.PI * 2);
          ctx.stroke();

          ctx.font = `bold ${13 * u * videoTextScale}px sans-serif`;
          ctx.fillStyle = '#f87171';
          ctx.strokeStyle = '#000';
          ctx.lineWidth = 3.5 * u;
          const uclText = '🔥 UCL 峰值受力點 (Peak Valgus Torque): 尺側副韌帶最大應變';
          ctx.strokeText(uclText, X(throwElbow) - 140 * u, Y(throwElbow) - 30 * u * videoTextScale);
          ctx.fillText(uclText, X(throwElbow) - 140 * u, Y(throwElbow) - 30 * u * videoTextScale);
        }

        // BR 球離手：釋球極速與出手角度
        if (Math.abs(targetFrame - brFrame) <= 3 && vis(throwWrist)) {
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 3 * u;
          ctx.beginPath();
          ctx.arc(X(throwWrist), Y(throwWrist), 20 * u, 0, Math.PI * 2);
          ctx.stroke();

          ctx.font = `bold ${12 * u * videoTextScale}px sans-serif`;
          ctx.fillStyle = '#38bdf8';
          ctx.strokeStyle = '#000';
          ctx.lineWidth = 3 * u;
          const brText = '⚾ 球離手 (Ball Release): 釋放角度與極速終點';
          ctx.strokeText(brText, X(throwWrist) + 24 * u, Y(throwWrist) - 10 * u * videoTextScale);
          ctx.fillText(brText, X(throwWrist) + 24 * u, Y(throwWrist) - 10 * u * videoTextScale);
        }
      }

      // 當前分期資訊抬頭顯示 (HUD)
      if (events) {
        const fcFrame = Math.round((events.fc_ms * fps) / 1000);
        const merFrame = Math.round((events.mer_ms * fps) / 1000);
        const brFrame = Math.round((events.br_ms * fps) / 1000);

        let phaseTitle = '';
        let phaseSub = '';
        let phaseColor = '#ffffff';

        if (targetFrame === fcFrame) {
          phaseTitle = '⚡ FC 前腳著地瞬間 (Foot Contact)';
          phaseSub = '檢測跨步長度比 (80%~92%)、前膝煞車力道';
          phaseColor = '#facc15';
        } else if (targetFrame === merFrame) {
          phaseTitle = '🔥 MER 最大肩外旋 (Max External Rotation)';
          phaseSub = '受傷高危點：肘外翻力矩 (PEVT) 與肘內側拉力峰值瞬間';
          phaseColor = '#f472b6';
        } else if (targetFrame === brFrame) {
          phaseTitle = '⚾ BR 球離手瞬間 (Ball Release)';
          phaseSub = '動能釋放點：手部末端極速、軀幹前傾支撐角';
          phaseColor = '#38bdf8';
        } else if (targetFrame > fcFrame && targetFrame < merFrame) {
          phaseTitle = '階段一：手臂後拉期 (Cocking: FC → MER)';
          phaseSub = '下盤動能經骨盆與軀幹向手臂傳導';
          phaseColor = '#38bdf8';
        } else if (targetFrame > merFrame && targetFrame < brFrame) {
          phaseTitle = '階段二：極速加速期 (Acceleration: MER → BR)';
          phaseSub = '前臂急速內旋向前揮臂釋球';
          phaseColor = '#c084fc';
        }

        if (phaseTitle) {
          const titleFontPx = 12 * u * videoTextScale;
          const subFontPx = 10 * u * videoTextScale;
          ctx.font = `bold ${titleFontPx}px sans-serif`;
          const titleW = ctx.measureText(phaseTitle).width;
          ctx.font = `${subFontPx}px sans-serif`;
          const subW = ctx.measureText(phaseSub).width;
          const boxW = Math.min(w - 28 * u, Math.max(320 * u, Math.max(titleW, subW) + 22 * u));
          const boxH = Math.max(44 * u, titleFontPx + subFontPx + 24 * u * videoTextScale);

          ctx.fillStyle = 'rgba(7, 10, 18, 0.85)';
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
          ctx.lineWidth = 1 * u;
          ctx.beginPath();
          ctx.roundRect(14 * u, 14 * u, boxW, boxH, 8 * u);
          ctx.fill();
          ctx.stroke();

          ctx.font = `bold ${titleFontPx}px sans-serif`;
          ctx.fillStyle = phaseColor;
          ctx.fillText(phaseTitle, 22 * u, 14 * u + titleFontPx + 7 * u * videoTextScale);

          ctx.font = `${subFontPx}px sans-serif`;
          ctx.fillStyle = '#94a3b8';
          ctx.fillText(
            phaseSub,
            22 * u,
            14 * u + titleFontPx + subFontPx + 14 * u * videoTextScale
          );
        }
      }

      ctx.restore();
    },
    [
      landmarks,
      isJointEditMode,
      hasDirtyEdits,
      showSkeleton,
      showJoints,
      highlightKeyJoints,
      showLabels,
      showTrail,
      showHand3DTrail,
      showFlawHighlights,
      hideNonThrowingArm,
      skeletonOpacity,
      videoTextScale,
      fps,
      isRightHanded,
      events,
      isCompareMode,
      compareLandmarks,
      compareEvents,
    ]
  );

  // 同步畫布繪製函式 render()：可直接被 requestVideoFrameCallback / seeked / stepPlay 同步調用
  const render = useCallback(
    (targetFrameIndex: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const clampedDisplay = Math.max(
        0,
        Math.min(totalFrames - 1, targetFrameIndex + frameOffsetRef.current)
      );
      const includeBg = !videoUrl || viewMode === 'skeleton';
      drawSkeletonToContext(
        ctx,
        canvas.width,
        canvas.height,
        clampedDisplay,
        includeBg,
        mainVideoRef.current
      );
    },
    [totalFrames, videoUrl, viewMode, drawSkeletonToContext]
  );

  // 靜態與偏移調整時的畫布重繪
  useEffect(() => {
    render(currentFrame);
  }, [currentFrame, frameOffset, draftLandmarks, editedJointsByFrame, isJointEditMode, render]);

  const mapClientToCanvasAndNorm = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      const cw = canvas.width;
      const ch = canvas.height;
      const cssScale = Math.min(rect.width / cw, rect.height / ch);
      const offsetX = (rect.width - cw * cssScale) / 2;
      const offsetY = (rect.height - ch * cssScale) / 2;
      const mx = (clientX - rect.left - offsetX) / cssScale;
      const my = (clientY - rect.top - offsetY) / cssScale;

      const sourceVideoEl = viewMode === 'skeleton' || !videoUrl ? null : mainVideoRef.current;
      const { dx, dy, dw, dh } = computeVideoDisplayRect(sourceVideoEl, cw, ch);
      const nx = Math.max(0, Math.min(1, (mx - dx) / Math.max(1, dw)));
      const ny = Math.max(0, Math.min(1, (my - dy) / Math.max(1, dh)));

      return {
        canvas,
        rect,
        cw,
        ch,
        cssScale,
        offsetX,
        offsetY,
        mx,
        my,
        dx,
        dy,
        dw,
        dh,
        nx,
        ny,
        sourceVideoEl,
      };
    },
    [viewMode, videoUrl]
  );

  const findNearestJointAtCanvasPos = useCallback(
    (
      p: [number, number, number][],
      mx: number,
      my: number,
      dx: number,
      dy: number,
      dw: number,
      dh: number,
      cw: number,
      editMode: boolean
    ) => {
      const u = Math.max(1, cw / 900);
      const hitRadius = editMode ? Math.max(26, 28 * u) : Math.max(22, 24 * u);
      const nonThrowDistal = isRightHanded
        ? new Set([13, 15, 17, 19])
        : new Set([14, 16, 18, 20]);

      let bestIdx: number | null = null;
      let bestDist = Infinity;
      let bestCx = 0;
      let bestCy = 0;

      for (const [idx] of JOINTS_DEF) {
        const pt = p[idx];
        if (!pt) continue;
        if (hideNonThrowingArm && nonThrowDistal.has(idx)) continue;
        const isNormalVis = pt[2] >= 0.35;
        const isRescue = editMode && !isNormalVis && (pt[0] > 0 || pt[1] > 0);
        if (!isNormalVis && !isRescue) continue;
        const jx = dx + pt[0] * dw;
        const jy = dy + pt[1] * dh;
        const dist = Math.hypot(mx - jx, my - jy);
        if (dist <= hitRadius && dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
          bestCx = jx;
          bestCy = jy;
        }
      }

      if (bestIdx === null) return null;
      return { idx: bestIdx, cx: bestCx, cy: bestCy };
    },
    [isRightHanded, hideNonThrowingArm]
  );

  // 滑鼠懸停命中測試：將 pointer 精準映射至 object-contain 實際內容座標並計算關節瞬時力學數值
  const evaluateHoverAtPointer = useCallback(
    (clientX: number, clientY: number) => {
      const mapped = mapClientToCanvasAndNorm(clientX, clientY);
      if (!mapped) {
        if (hoveredJointIdxRef.current !== null) {
          hoveredJointIdxRef.current = null;
          setHoveredJoint(null);
        }
        return;
      }

      const displayFrame = Math.max(
        0,
        Math.min(totalFrames - 1, currentFrameRef.current + frameOffsetRef.current)
      );
      const liveLandmarks =
        isJointEditMode || hasDirtyEdits ? draftLandmarksRef.current : landmarks;

      // 若影片當前處於裁切分析區間之外，不顯示懸停數值
      if (
        mapped.sourceVideoEl &&
        liveLandmarks.pts &&
        liveLandmarks.pts.length > 0 &&
        Number.isFinite(mapped.sourceVideoEl.currentTime)
      ) {
        const tStart = liveLandmarks.pts[0];
        const tEnd = liveLandmarks.pts[liveLandmarks.pts.length - 1];
        if (
          mapped.sourceVideoEl.currentTime < tStart - 0.08 ||
          mapped.sourceVideoEl.currentTime > tEnd + 0.08
        ) {
          if (hoveredJointIdxRef.current !== null) {
            hoveredJointIdxRef.current = null;
            setHoveredJoint(null);
          }
          return;
        }
      }

      const p = getFramePoints(liveLandmarks, displayFrame);
      if (!p) {
        if (hoveredJointIdxRef.current !== null) {
          hoveredJointIdxRef.current = null;
          setHoveredJoint(null);
        }
        return;
      }

      const hit = findNearestJointAtCanvasPos(
        p,
        mapped.mx,
        mapped.my,
        mapped.dx,
        mapped.dy,
        mapped.dw,
        mapped.dh,
        mapped.cw,
        isJointEditMode
      );

      if (!hit) {
        if (hoveredJointIdxRef.current !== null) {
          hoveredJointIdxRef.current = null;
          setHoveredJoint(null);
          if (!isPlaying) render(currentFrameRef.current);
        }
        return;
      }

      const domX = mapped.offsetX + hit.cx * mapped.cssScale;
      const domY = mapped.offsetY + hit.cy * mapped.cssScale;
      const pctX = Math.max(2, Math.min(98, (domX / mapped.rect.width) * 100));
      const pctY = Math.max(2, Math.min(98, (domY / mapped.rect.height) * 100));

      const prevIdx = hoveredJointIdxRef.current;
      hoveredJointIdxRef.current = hit.idx;

      const telemetry = buildHoveredJointTelemetry({
        jointIdx: hit.idx,
        frameIdx: displayFrame,
        pctX,
        pctY,
        landmarks: liveLandmarks,
        fps,
        events,
        timeSeriesData,
      });
      setHoveredJoint(telemetry);

      if (prevIdx !== hit.idx && !isPlaying) {
        render(currentFrameRef.current);
      }
    },
    [
      mapClientToCanvasAndNorm,
      findNearestJointAtCanvasPos,
      totalFrames,
      isJointEditMode,
      hasDirtyEdits,
      landmarks,
      fps,
      events,
      timeSeriesData,
      isPlaying,
      render,
    ]
  );

  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!isJointEditMode) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      const mapped = mapClientToCanvasAndNorm(e.clientX, e.clientY);
      if (!mapped) return;

      const displayFrame = Math.max(
        0,
        Math.min(totalFrames - 1, currentFrameRef.current + frameOffsetRef.current)
      );
      const p = getFramePoints(draftLandmarksRef.current, displayFrame);
      if (!p) return;

      const hit = findNearestJointAtCanvasPos(
        p,
        mapped.mx,
        mapped.my,
        mapped.dx,
        mapped.dy,
        mapped.dw,
        mapped.dh,
        mapped.cw,
        true
      );
      if (!hit) return;

      e.preventDefault();
      if (isPlaying) {
        setIsPlaying(false);
        mainVideoRef.current?.pause();
        rawVideoRef.current?.pause();
      }

      const spreadWeights = getSpreadWeights(neighborSpread);
      const snapshotByFrame = new Map<number, [number, number, number]>();
      for (const { offset } of spreadWeights) {
        const fIdx = displayFrame + offset;
        if (fIdx < 0 || fIdx >= totalFrames) continue;
        const fp = getFramePoints(draftLandmarksRef.current, fIdx);
        const pt = fp?.[hit.idx];
        if (!pt) continue;
        snapshotByFrame.set(fIdx, [pt[0], pt[1], pt[2]]);
      }

      const undoEditedClone: Record<number, number[]> = {};
      for (const [fk, jList] of Object.entries(editedJointsByFrameRef.current)) {
        undoEditedClone[Number(fk)] = [...jList];
      }

      const startPt = p[hit.idx] ?? [mapped.nx, mapped.ny, 1];
      draggingStateRef.current = {
        pointerId: e.pointerId,
        jointIdx: hit.idx,
        centerFrame: displayFrame,
        startNormX: startPt[0],
        startNormY: startPt[1],
        snapshotByFrame,
        undoSnapshot: {
          landmarks: cloneLandmarksRecord(draftLandmarksRef.current),
          edited: undoEditedClone,
        },
        didMove: false,
      };
      hoveredJointIdxRef.current = hit.idx;
      setHoveredJoint(null);
      setDraggingJointUi({
        jointIdx: hit.idx,
        normX: startPt[0],
        normY: startPt[1],
      });

      try {
        mapped.canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore capture failures on synthetic events
      }
      render(currentFrameRef.current);
    },
    [
      isJointEditMode,
      mapClientToCanvasAndNorm,
      totalFrames,
      findNearestJointAtCanvasPos,
      isPlaying,
      neighborSpread,
      render,
    ]
  );

  const handleCanvasPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = draggingStateRef.current;
      if (drag && drag.pointerId === e.pointerId) {
        const mapped = mapClientToCanvasAndNorm(e.clientX, e.clientY);
        if (!mapped) return;

        const deltaX = mapped.nx - drag.startNormX;
        const deltaY = mapped.ny - drag.startNormY;
        if (!drag.didMove && Math.hypot(deltaX, deltaY) > 0.0008) {
          drag.didMove = true;
        }

        const spreadWeights = getSpreadWeights(neighborSpread);
        for (const { offset, weight } of spreadWeights) {
          const fIdx = drag.centerFrame + offset;
          if (fIdx < 0 || fIdx >= totalFrames) continue;
          const base = drag.snapshotByFrame.get(fIdx);
          const fp = getMutableFramePoints(draftLandmarksRef.current, fIdx);
          if (!base || !fp || !fp[drag.jointIdx]) continue;
          // 僅對中心幀或本身可見之鄰近幀連動，避免誤將未偵測點拉出殘線
          if (offset !== 0 && base[2] < 0.25 && base[0] === 0 && base[1] === 0) continue;
          const nextX = Math.max(0, Math.min(1, base[0] + deltaX * weight));
          const nextY = Math.max(0, Math.min(1, base[1] + deltaY * weight));
          fp[drag.jointIdx][0] = +nextX.toFixed(6);
          fp[drag.jointIdx][1] = +nextY.toFixed(6);
          if (offset === 0 || base[2] >= 0.35) {
            fp[drag.jointIdx][2] = Math.max(base[2], 1.0);
          }
        }

        setDraggingJointUi({
          jointIdx: drag.jointIdx,
          normX: mapped.nx,
          normY: mapped.ny,
        });
        render(currentFrameRef.current);
        return;
      }

      hoverPointerRef.current = { clientX: e.clientX, clientY: e.clientY };
      evaluateHoverAtPointer(e.clientX, e.clientY);
    },
    [mapClientToCanvasAndNorm, neighborSpread, totalFrames, render, evaluateHoverAtPointer]
  );

  const finishJointDrag = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = draggingStateRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;

      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore release failures
      }

      draggingStateRef.current = null;
      setDraggingJointUi(null);

      if (drag.didMove) {
        const spreadWeights = getSpreadWeights(neighborSpread);
        setUndoStack((prev) => [...prev.slice(-19), drag.undoSnapshot]);
        setEditedJointsByFrame((prev) => {
          const next: Record<number, number[]> = { ...prev };
          for (const { offset } of spreadWeights) {
            const fIdx = drag.centerFrame + offset;
            if (fIdx < 0 || fIdx >= totalFrames) continue;
            if (!drag.snapshotByFrame.has(fIdx)) continue;
            const cur = next[fIdx] || [];
            if (!cur.includes(drag.jointIdx)) {
              next[fIdx] = [...cur, drag.jointIdx];
            }
          }
          return next;
        });
        setDraftLandmarks(cloneLandmarksRecord(draftLandmarksRef.current));
      }

      render(currentFrameRef.current);
      if (hoverPointerRef.current) {
        evaluateHoverAtPointer(hoverPointerRef.current.clientX, hoverPointerRef.current.clientY);
      }
    },
    [neighborSpread, totalFrames, render, evaluateHoverAtPointer]
  );

  const handleCanvasPointerLeave = useCallback(() => {
    if (draggingStateRef.current) return;
    hoverPointerRef.current = null;
    if (hoveredJointIdxRef.current !== null) {
      hoveredJointIdxRef.current = null;
      setHoveredJoint(null);
      if (!isPlaying) render(currentFrameRef.current);
    } else {
      setHoveredJoint(null);
    }
  }, [isPlaying, render]);

  const handleUndoJointEdit = useCallback(() => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    const restored = cloneLandmarksRecord(last.landmarks);
    draftLandmarksRef.current = restored;
    setDraftLandmarks(restored);
    setEditedJointsByFrame(last.edited);
    setUndoStack((prev) => prev.slice(0, -1));
  }, [undoStack]);

  const handleResetCurrentFrameJoints = useCallback(() => {
    const displayFrame = Math.max(
      0,
      Math.min(totalFrames - 1, currentFrameRef.current + frameOffsetRef.current)
    );
    const origPts = getFramePoints(landmarks, displayFrame);
    const targetPts = getMutableFramePoints(draftLandmarksRef.current, displayFrame);
    if (!origPts || !targetPts) return;

    const prevEditedClone: Record<number, number[]> = {};
    for (const [fk, jList] of Object.entries(editedJointsByFrameRef.current)) {
      prevEditedClone[Number(fk)] = [...jList];
    }
    setUndoStack((prev) => [
      ...prev.slice(-19),
      {
        landmarks: cloneLandmarksRecord(draftLandmarksRef.current),
        edited: prevEditedClone,
      },
    ]);

    for (let j = 0; j < origPts.length && j < targetPts.length; j++) {
      targetPts[j][0] = origPts[j][0];
      targetPts[j][1] = origPts[j][1];
      targetPts[j][2] = origPts[j][2];
    }
    setEditedJointsByFrame((prev) => {
      const next = { ...prev };
      delete next[displayFrame];
      return next;
    });
    setDraftLandmarks(cloneLandmarksRecord(draftLandmarksRef.current));
  }, [landmarks, totalFrames]);

  const handleDiscardAllJointEdits = useCallback(() => {
    const restored = cloneLandmarksRecord(landmarks);
    draftLandmarksRef.current = restored;
    setDraftLandmarks(restored);
    setEditedJointsByFrame({});
    setUndoStack([]);
  }, [landmarks]);

  const handleCommitJointCorrections = useCallback(async () => {
    if (!onApplyJointCorrections || !hasDirtyEdits || isApplyingJointCorrections) return;
    await onApplyJointCorrections(cloneLandmarksRecord(draftLandmarksRef.current));
  }, [onApplyJointCorrections, hasDirtyEdits, isApplyingJointCorrections]);

  // 若播放或微調影格時滑鼠仍停留在畫面上，即時更新關節懸停數值與位置
  useEffect(() => {
    if (hoverPointerRef.current && !draggingStateRef.current) {
      evaluateHoverAtPointer(hoverPointerRef.current.clientX, hoverPointerRef.current.clientY);
    }
  }, [currentFrame, frameOffset, draftLandmarks, evaluateHoverAtPointer]);

  // 5A. RVFC (requestVideoFrameCallback) + mediaTime 二分搜尋同步播放（高倍速 0.5x / 1.0x）
  useEffect(() => {
    if (!isPlaying || !videoUrl || useStepPlay) return;
    const mainVid = mainVideoRef.current as VideoWithRVFC | null;
    if (!mainVid) return;

    let cancelled = false;
    let rvfcId: number | null = null;
    let rafId: number | null = null;

    const ptsArr = landmarks.pts;
    const tStart = ptsArr && ptsArr.length > 0 ? ptsArr[0] : 0;
    const tEnd = ptsArr && ptsArr.length > 0 ? ptsArr[ptsArr.length - 1] : Infinity;

    if (ptsArr && ptsArr.length > 0) {
      if (mainVid.currentTime < tStart - 0.02 || mainVid.currentTime >= tEnd - 0.004) {
        mainVid.currentTime = tStart;
        if (rawVideoRef.current && viewMode === 'sideBySide') {
          rawVideoRef.current.currentTime = tStart;
        }
      }
    }

    if (mainVid.paused) {
      mainVid.playbackRate = playRate;
      mainVid.play().catch(() => {});
    }
    if (rawVideoRef.current && viewMode === 'sideBySide' && rawVideoRef.current.paused) {
      rawVideoRef.current.playbackRate = playRate;
      rawVideoRef.current.play().catch(() => {});
    }

    const onFramePresented = (mediaTimeSec: number) => {
      if (cancelled) return;
      // 直接以 GPU 實際呈現畫面的 metadata.mediaTime 進行二分搜尋，消除 Safari 時鐘超前
      const baseIdx = frameAt(mediaTimeSec, landmarks, 0);
      render(baseIdx);
      setCurrentFrame(baseIdx);

      if (rawVideoRef.current && Math.abs(rawVideoRef.current.currentTime - mediaTimeSec) > 0.04) {
        rawVideoRef.current.currentTime = mediaTimeSec;
      }
      if (mainVid.ended || mediaTimeSec >= tEnd - 0.004 || baseIdx >= totalFrames - 1) {
        mainVid.pause();
        rawVideoRef.current?.pause();
        setIsPlaying(false);
      }
    };

    if (typeof mainVid.requestVideoFrameCallback === 'function') {
      const loopRVFC = (_now: number, metadata: { mediaTime: number }) => {
        if (cancelled) return;
        onFramePresented(metadata.mediaTime);
        rvfcId = mainVid.requestVideoFrameCallback!(loopRVFC);
      };
      rvfcId = mainVid.requestVideoFrameCallback(loopRVFC);
    } else {
      const loopRAF = () => {
        if (cancelled) return;
        onFramePresented(mainVid.currentTime);
        rafId = requestAnimationFrame(loopRAF);
      };
      rafId = requestAnimationFrame(loopRAF);
    }

    return () => {
      cancelled = true;
      if (rvfcId !== null && typeof mainVid.cancelVideoFrameCallback === 'function') {
        mainVid.cancelVideoFrameCallback(rvfcId);
      }
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, videoUrl, useStepPlay, playRate, viewMode, landmarks, totalFrames, render, setCurrentFrame]);

  // 5B. iOS Safari 低倍速逐幀解碼同步迴圈 (stepPlay)：確保 seeked 完成且畫面已繪製才渲染 Canvas
  useEffect(() => {
    if (!isPlaying || !videoUrl || !useStepPlay) return;
    const mainVid = mainVideoRef.current;
    const rawVid = rawVideoRef.current;
    if (!mainVid) return;

    mainVid.pause();
    rawVid?.pause();

    let cancelled = false;
    let timerId: number | null = null;

    const stepPlay = async () => {
      if (cancelled) return;
      const stepStart = performance.now();
      const next = currentFrameRef.current + 1;

      if (next >= totalFrames) {
        setIsPlaying(false);
        return;
      }

      let targetTime = (next + 0.5) / (landmarks.video_fps || fps);
      if (landmarks.pts && landmarks.pts[next] !== undefined) {
        targetTime = landmarks.pts[next];
      }

      const waitList: Promise<void>[] = [seekAndWaitDecoded(mainVid, targetTime)];
      if (rawVid && viewMode === 'sideBySide') {
        waitList.push(seekAndWaitDecoded(rawVid, targetTime));
      }
      await Promise.all(waitList);
      if (cancelled) return;

      // 畫面確實解碼呈現後才同步呼叫 render() 繪製骨架
      currentFrameRef.current = next;
      render(next);
      setCurrentFrame(next);

      const ptsArr = landmarks.pts;
      let dtVideoMs = 1000 / (landmarks.video_fps || 30);
      if (ptsArr && ptsArr[next] !== undefined && ptsArr[next - 1] !== undefined) {
        const diff = (ptsArr[next] - ptsArr[next - 1]) * 1000;
        if (diff > 0 && diff < 250) dtVideoMs = diff;
      }
      const targetInterval = Math.min(280, Math.max(16, dtVideoMs / playRate));
      const elapsed = performance.now() - stepStart;
      const delay = Math.max(0, targetInterval - elapsed);

      timerId = window.setTimeout(stepPlay, delay);
    };

    stepPlay();

    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [isPlaying, videoUrl, useStepPlay, playRate, viewMode, landmarks, fps, totalFrames, render, setCurrentFrame]);

  // 8. 一鍵匯出與原影片重合的分析影片 (強制匯出 MP4，不使用 WebM)
  const handleExportCompositeVideo = async () => {
    if (isExporting) return;
    setExportError(null);
    const mainVid = mainVideoRef.current;
    if (!mainVid || !videoUrl) {
      setExportError('請先載入或上傳投球影片，方可匯出與原影片重疊的 MP4 分析影片。');
      return;
    }

    setIsExporting(true);
    setExportProgress(0);
    const wasPlaying = isPlaying;
    if (wasPlaying) togglePlay();

    try {
      const rawW = landmarks.width || mainVid.videoWidth || 1280;
      const rawH = landmarks.height || mainVid.videoHeight || 720;
      const scale = rawW > 1920 ? 1920 / rawW : 1;
      const evenDim = (v: number) => Math.max(2, Math.floor(v / 2) * 2);
      const w = evenDim(Math.round(rawW * scale));
      const h = evenDim(Math.round(rawH * scale));

      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = w;
      exportCanvas.height = h;
      const ctx = exportCanvas.getContext('2d');
      if (!ctx) throw new Error('無法建立導出畫布上下文');

      const ptsArr = landmarks.pts && landmarks.pts.length >= totalFrames ? landmarks.pts : null;
      const nominalFps = Math.max(24, Math.min(60, Math.round(landmarks.video_fps || fps || 30)));
      const fallbackFrameUs = Math.round(1_000_000 / nominalFps);

      // 計算每幀微秒時間戳 (嚴格單調遞增)
      const timestampsUs: number[] = new Array(totalFrames);
      for (let f = 0; f < totalFrames; f++) {
        let ts = ptsArr
          ? Math.max(0, Math.round((ptsArr[f] - ptsArr[0]) * 1_000_000))
          : f * fallbackFrameUs;
        if (f > 0 && ts <= timestampsUs[f - 1]) {
          ts = timestampsUs[f - 1] + 1000;
        }
        timestampsUs[f] = ts;
      }

      const drawCompositeFrame = (f: number) => {
        ctx.fillStyle = '#070a12';
        ctx.fillRect(0, 0, w, h);

        const { dx, dy, dw, dh } = computeVideoDisplayRect(mainVid, w, h);
        try {
          ctx.drawImage(mainVid, dx, dy, dw, dh);
        } catch {
          // fallback background already drawn
        }

        const displayF = Math.max(0, Math.min(totalFrames - 1, f + frameOffsetRef.current));
        drawSkeletonToContext(ctx, w, h, displayF, false, mainVid);

        // 疊加底部 HUD
        const hudFontPx = Math.round(12 * videoTextScale);
        const hudBarH = Math.round(20 + hudFontPx * 1.35);
        ctx.fillStyle = 'rgba(7, 10, 18, 0.78)';
        ctx.fillRect(0, h - hudBarH, w, hudBarH);
        ctx.font = `bold ${hudFontPx}px monospace`;
        ctx.fillStyle = '#38bdf8';
        const frameTimeMs = timestampsUs[f] / 1000;
        ctx.fillText(
          `PITCHMETRICS | ${pitcherName} | 幀 #${f + 1}/${totalFrames} | ${frameTimeMs.toFixed(1)}ms`,
          16,
          h - Math.round((hudBarH - hudFontPx) * 0.65)
        );
      };

      let outputBlob: Blob | null = null;

      // 優先方案 A：WebCodecs VideoEncoder + mp4-muxer (逐幀精確時間戳，跨 Chrome/Edge/Safari 輸出標準 H.264 MP4)
      let supportedEncoderConfig: VideoEncoderConfig | null = null;
      if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
        const candidateCodecs = [
          'avc1.640028',
          'avc1.4d002a',
          'avc1.42001f',
          'avc1.42E01E',
        ];
        for (const codec of candidateCodecs) {
          try {
            const cfg: VideoEncoderConfig = {
              codec,
              width: w,
              height: h,
              bitrate: 8_000_000,
              framerate: nominalFps,
            };
            const check = await VideoEncoder.isConfigSupported(cfg);
            if (check.supported) {
              supportedEncoderConfig = check.config ?? cfg;
              break;
            }
          } catch {
            // try next codec profile
          }
        }
      }

      if (supportedEncoderConfig) {
        let encoderFailure: Error | null = null;
        const muxer = new Muxer({
          target: new ArrayBufferTarget(),
          video: {
            codec: 'avc',
            width: w,
            height: h,
          },
          fastStart: 'in-memory',
          firstTimestampBehavior: 'offset',
        });

        const encoder = new VideoEncoder({
          output: (chunk, meta) => {
            muxer.addVideoChunk(chunk, meta);
          },
          error: (err) => {
            encoderFailure = err instanceof Error ? err : new Error(String(err));
          },
        });

        encoder.configure(supportedEncoderConfig);

        for (let f = 0; f < totalFrames; f++) {
          if (encoderFailure) throw encoderFailure;
          await seekToFrame(f);
          setExportProgress(Math.round(((f + 1) / totalFrames) * 96));

          drawCompositeFrame(f);

          const tsUs = timestampsUs[f];
          const durUs =
            f + 1 < totalFrames
              ? Math.max(1000, timestampsUs[f + 1] - tsUs)
              : f > 0
                ? Math.max(1000, tsUs - timestampsUs[f - 1])
                : fallbackFrameUs;

          const vFrame = new VideoFrame(exportCanvas, {
            timestamp: tsUs,
            duration: durUs,
          });
          encoder.encode(vFrame, { keyFrame: f % 30 === 0 });
          vFrame.close();

          if (encoder.encodeQueueSize > 6) {
            await new Promise((r) => setTimeout(r, 8));
          }
        }

        await encoder.flush();
        if (encoderFailure) throw encoderFailure;
        encoder.close();
        muxer.finalize();
        setExportProgress(100);
        outputBlob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
      } else {
        // 備援方案 B：瀏覽器原生 MediaRecorder MP4 (絕不降級為 WebM)
        const mp4MimeTypes = [
          'video/mp4;codecs=avc1.42E01E',
          'video/mp4;codecs=avc1',
          'video/mp4',
        ];
        const mp4Mime =
          typeof MediaRecorder !== 'undefined'
            ? mp4MimeTypes.find((m) => MediaRecorder.isTypeSupported(m))
            : undefined;

        if (!mp4Mime) {
          throw new Error(
            '目前瀏覽器不支援本機 H.264 MP4 編碼，請改用最新版 Safari、Chrome 或 Edge 瀏覽器匯出 MP4。'
          );
        }

        const stream = exportCanvas.captureStream(nominalFps);
        const recorder = new MediaRecorder(stream, {
          mimeType: mp4Mime,
          videoBitsPerSecond: 8_000_000,
        });

        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };

        const recordPromise = new Promise<Blob>((resolve) => {
          recorder.onstop = () => {
            resolve(new Blob(chunks, { type: 'video/mp4' }));
          };
        });

        recorder.start();

        for (let f = 0; f < totalFrames; f++) {
          await seekToFrame(f);
          setExportProgress(Math.round(((f + 1) / totalFrames) * 100));
          drawCompositeFrame(f);
        }

        recorder.stop();
        outputBlob = await recordPromise;
      }

      const safeName = (pitcherName || 'pitcher').replace(/[\\/:*?"<>|]/g, '_');
      const downloadUrl = URL.createObjectURL(outputBlob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      a.download = `${safeName}_pitch_biomech_composite.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1500);
    } catch (err: any) {
      console.error('匯出重疊 MP4 影片失敗', err);
      setExportError('匯出 MP4 合成影片過程異常：' + (err?.message || '請確認瀏覽器支援 MP4 編碼'));
    } finally {
      setIsExporting(false);
      await seekToFrame(0);
    }
  };

  const currentTimeMs = (currentFrame / fps) * 1000;

  const jumpToEvent = (type: 'fc' | 'mer' | 'br') => {
    if (!events) return;
    let targetTime = 0;
    if (type === 'fc') targetTime = events.fc_ms;
    if (type === 'mer') targetTime = events.mer_ms;
    if (type === 'br') targetTime = events.br_ms;
    const targetF = Math.round((targetTime * fps) / 1000);
    seekToFrame(targetF);
  };

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`flex flex-col bg-[#0b0e17] border border-slate-800 rounded-xl overflow-hidden shadow-2xl ${
        isFullscreen ? 'fixed inset-0 z-50 rounded-none' : ''
      }`}
    >
      {/* 頂部功能橫列：模式切換、對比模式開關與匯出捷徑 */}
      <div className="bg-[#101626] border-b border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        {/* 檢視模式切換 */}
        <div className="flex items-center gap-1.5 bg-[#090d16] p-1 rounded-lg border border-slate-800">
          <span className="text-[11px] text-slate-400 px-1 font-medium">檢視模式:</span>
          <button
            onClick={() => setViewMode('overlay')}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors ${
              viewMode === 'overlay'
                ? 'bg-cyan-600 text-white font-bold shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>重疊覆蓋模式</span>
          </button>

          <button
            onClick={() => setViewMode('sideBySide')}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors ${
              viewMode === 'sideBySide'
                ? 'bg-cyan-600 text-white font-bold shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
            title="左右同時並排顯示：左側純原影片 vs 右側分析骨架影片"
          >
            <Columns className="w-3.5 h-3.5" />
            <span>左右並排對比 (原片 vs 分析)</span>
          </button>

          <button
            onClick={() => setViewMode('skeleton')}
            className={`px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition-colors ${
              viewMode === 'skeleton'
                ? 'bg-cyan-600 text-white font-bold shadow-sm'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Square className="w-3.5 h-3.5" />
            <span>純力學骨架</span>
          </button>
        </div>

        {/* 雙投球對比模式 (Compare Mode) 開關、手動關節校正開關與捷徑動作群 */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsJointEditMode((prev) => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-all ${
              isJointEditMode
                ? 'bg-yellow-500/20 text-yellow-200 border-yellow-400/60 shadow-md shadow-yellow-950/40'
                : hasDirtyEdits
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/50'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
            }`}
            title="開啟後可直接在畫面上拖曳任一關節點至正確解剖位置，修正追蹤誤差並重算逆向動力學"
          >
            <Move className={`w-3.5 h-3.5 ${isJointEditMode ? 'text-yellow-300' : 'text-cyan-400'}`} />
            <span>
              {isJointEditMode
                ? '關節拖曳校正中 (ON)'
                : hasDirtyEdits
                  ? `手動校正 (${editedFrameCount}幀待套用)`
                  : '拖曳校正關節'}
            </span>
          </button>

          {onToggleCompareMode && (
            <button
              onClick={onToggleCompareMode}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-all ${
                isCompareMode
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 shadow-md shadow-amber-950/40'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5 text-amber-400" />
              <span>{isCompareMode ? '對比模式中 (ON)' : '開啟雙投球對比'}</span>
            </button>
          )}

          {videoUrl && (
            <button
              onClick={handleExportCompositeVideo}
              disabled={isExporting}
              className="px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-emerald-950 transition-all disabled:opacity-50"
              title="將實體原影片與 2D 骨架/力學數據合成並下載為高畫質 MP4 檔案"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExporting ? `合成 MP4 中 ${exportProgress}%` : '📹 匯出重合 MP4'}</span>
            </button>
          )}

          {onOpenTutorial && (
            <button
              onClick={onOpenTutorial}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1 transition-colors"
              title="查看新手使用教學"
            >
              <BookOpen className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden sm:inline">教學</span>
            </button>
          )}
        </div>
      </div>

      {/* 手動關節拖曳校正工作列 */}
      {(isJointEditMode || hasDirtyEdits) && (
        <div className="bg-[#141724] border-b border-yellow-500/35 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-yellow-300 font-bold flex items-center gap-1.5">
              <Move className="w-3.5 h-3.5" />
              <span>手動關節微調模式</span>
            </span>
            <span className="text-[11px] text-slate-300">
              {draggingJointUi
                ? `正在拖曳「${JOINT_HOVER_LABELS[draggingJointUi.jointIdx] || `關節 #${draggingJointUi.jointIdx}`}」(${draggingJointUi.normX.toFixed(3)}, ${draggingJointUi.normY.toFixed(3)})`
                : hasDirtyEdits
                  ? `已修改 ${editedFrameCount} 幀 / ${totalEditedJointCount} 處關節點（點擊「套用修正並重算力學」更新指標）`
                  : '暫停於目標影格後，直接拖曳畫面上任一關節點至實際解剖位置（橘色虛線點代表被遮擋點也可拖曳救援）'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 鄰近幀平滑連動選項 */}
            <div className="flex items-center gap-1 bg-[#090d16] p-0.5 rounded-md border border-slate-700/80 text-[11px]">
              <span className="text-slate-400 px-1.5">連動範圍:</span>
              {([0, 1, 2] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setNeighborSpread(sp)}
                  className={`px-2 py-0.5 rounded font-mono transition-colors ${
                    neighborSpread === sp
                      ? 'bg-yellow-500/25 text-yellow-200 font-bold border border-yellow-400/50'
                      : 'text-slate-400 hover:text-white'
                  }`}
                  title={
                    sp === 0
                      ? '僅修改目前顯示的單一影格'
                      : `同步依權重平滑帶動前後 ±${sp} 幀，避免高幀率微分產生速度尖峰`
                  }
                >
                  {sp === 0 ? '僅此幀' : `±${sp} 幀平滑`}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleUndoJointEdit}
              disabled={undoStack.length === 0 || isApplyingJointCorrections}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] flex items-center gap-1 disabled:opacity-40"
              title="復原上一次拖曳操作"
            >
              <Undo2 className="w-3 h-3" />
              <span>復原一步</span>
            </button>

            <button
              type="button"
              onClick={handleResetCurrentFrameJoints}
              disabled={
                !editedJointsByFrame[
                  Math.max(0, Math.min(totalFrames - 1, currentFrame + frameOffset))
                ] || isApplyingJointCorrections
              }
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] flex items-center gap-1 disabled:opacity-40"
              title="還原當前顯示影格的所有關節點至原始偵測座標"
            >
              <RotateCcw className="w-3 h-3" />
              <span>還原此幀</span>
            </button>

            <button
              type="button"
              onClick={handleDiscardAllJointEdits}
              disabled={!hasDirtyEdits || isApplyingJointCorrections}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-rose-950/70 text-rose-300 border border-slate-700 hover:border-rose-500/40 text-[11px] flex items-center gap-1 disabled:opacity-40"
            >
              <XCircle className="w-3 h-3" />
              <span>放棄修改</span>
            </button>

            {onApplyJointCorrections && (
              <button
                type="button"
                onClick={handleCommitJointCorrections}
                disabled={!hasDirtyEdits || isApplyingJointCorrections}
                className="px-3 py-1 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[11px] flex items-center gap-1.5 shadow-md shadow-emerald-950/60 transition-colors disabled:opacity-40"
              >
                {isApplyingJointCorrections ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>重算力學中…</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>套用修正並重算力學</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 對比模式選擇條 (當 Compare Mode 開啟時呈現) */}
      {isCompareMode && (
        <div className="bg-[#0e1628] border-b border-amber-500/30 px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-amber-400 font-bold flex items-center gap-1 font-mono">
              <GitCompare className="w-3.5 h-3.5" />
              <span>對比基準投球 (Session B):</span>
            </span>
            <select
              value={compareSessionId || ''}
              onChange={(e) => onSelectCompareSession?.(e.target.value)}
              className="bg-[#090d16] border border-slate-700 rounded px-2.5 py-1 text-white font-mono text-xs focus:border-amber-400 focus:outline-none"
            >
              <option value="">選擇歷史投球紀錄…</option>
              {compareSessionsList.map((s) => (
                <option key={s.sid} value={s.sid}>
                  {s.pitch_type ? PITCH_TYPE_LABELS[s.pitch_type] || s.pitch_type : '速球'} ·{' '}
                  {new Date(s.created_at).toLocaleDateString()}{' '}
                  {new Date(s.created_at).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  (PEVT: {s.summary?.varus_cocking?.toFixed(1) || '—'} N·m)
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono">
            <span className="text-cyan-400 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-cyan-400"></span>
              當前投球 (實線)
            </span>
            <span className="text-amber-400 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-400"></span>
              對比投球 (琥珀色幽靈骨架)
            </span>
          </div>
        </div>
      )}

      {/* 視訊主螢幕 (支援並排對比與重疊) */}
      <div className="relative aspect-video w-full bg-black overflow-hidden flex items-center justify-center select-none">
        {/* 情況 A：並排對比模式 (Side-by-Side: 左原影片 vs 右分析後重疊影片) */}
        {viewMode === 'sideBySide' ? (
          <div className="absolute inset-0 grid grid-cols-2 divide-x divide-slate-800 bg-black">
            {/* 左視窗：原影片 (Original Video) */}
            <div className="relative w-full h-full flex items-center justify-center bg-black overflow-hidden">
              <video
                ref={rawVideoRef}
                playsInline
                muted
                className="w-full h-full object-contain"
              />
              <div className="absolute top-2 left-2 bg-slate-950/80 backdrop-blur px-2.5 py-1 rounded text-[11px] font-mono font-bold text-slate-300 border border-slate-700 z-10">
                【原影片】實拍無標記畫面
              </div>
            </div>

            {/* 右視窗：分析後影片 (Analyzed Video with Skeleton & Flaws) */}
            <div className="relative w-full h-full flex items-center justify-center bg-black overflow-hidden">
              <video
                ref={mainVideoRef}
                playsInline
                muted
                className="absolute inset-0 w-full h-full object-contain"
              />
              <canvas
                ref={canvasRef}
                width={activeLandmarks.width || 1280}
                height={activeLandmarks.height || 720}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={finishJointDrag}
                onPointerCancel={finishJointDrag}
                onPointerLeave={handleCanvasPointerLeave}
                className={`absolute inset-0 w-full h-full object-contain ${
                  isJointEditMode ? 'touch-none' : ''
                } ${
                  draggingJointUi
                    ? 'cursor-grabbing'
                    : isJointEditMode && hoveredJoint
                      ? 'cursor-grab'
                      : hoveredJoint
                        ? 'cursor-pointer'
                        : 'cursor-crosshair'
                }`}
              />
              <div className="absolute top-2 left-2 bg-cyan-950/85 backdrop-blur px-2.5 py-1 rounded text-[11px] font-mono font-bold text-cyan-300 border border-cyan-700 z-10 pointer-events-none">
                【分析後影片】骨架追蹤與力學提示
              </div>

              {hoveredJoint && !draggingJointUi && (
                <div
                  className="pointer-events-none absolute z-30 w-64 bg-slate-950/92 backdrop-blur-md border border-cyan-400/50 rounded-xl p-2.5 shadow-2xl shadow-black/80 text-xs transition-transform duration-75"
                  style={{
                    left: `${hoveredJoint.pctX}%`,
                    top: `${hoveredJoint.pctY}%`,
                    transform: `translate(${hoveredJoint.pctX > 56 ? 'calc(-100% - 14px)' : '14px'}, ${
                      hoveredJoint.pctY > 60 ? 'calc(-100% - 14px)' : '14px'
                    })`,
                  }}
                >
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5 mb-1.5">
                    <span className="font-bold text-white truncate">{hoveredJoint.name}</span>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {hoveredJoint.timeMs.toFixed(0)}ms · #{hoveredJoint.frameIdx + 1}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 mb-2">
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-medium truncate ${hoveredJoint.roleClass}`}
                    >
                      {hoveredJoint.roleBadge}
                    </span>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      追蹤 {hoveredJoint.confidencePct}%
                    </span>
                  </div>
                  <div className="space-y-1">
                    {hoveredJoint.metrics.map((m) => (
                      <div key={m.label} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-400">{m.label}</span>
                        <span className={`font-mono font-bold ${m.accentClass || 'text-white'}`}>
                          {m.value}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-1.5 pt-1 border-t border-slate-800/80 text-[10px] font-mono text-cyan-300/90 truncate">
                    {isJointEditMode ? '按住拖曳可移動此關節點校正位置' : hoveredJoint.phaseLabel}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* 情況 B：重疊模式 (Overlay) 或 純骨架模式 */
          <>
            <video
              ref={mainVideoRef}
              playsInline
              muted
              className={`absolute inset-0 w-full h-full object-contain ${
                viewMode === 'skeleton' || !videoUrl ? 'hidden' : 'block'
              }`}
            />

            <canvas
              ref={canvasRef}
              width={activeLandmarks.width || 1280}
              height={activeLandmarks.height || 720}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={finishJointDrag}
              onPointerCancel={finishJointDrag}
              onPointerLeave={handleCanvasPointerLeave}
              className={`absolute inset-0 w-full h-full object-contain ${
                isJointEditMode ? 'touch-none' : ''
              } ${
                draggingJointUi
                  ? 'cursor-grabbing'
                  : isJointEditMode && hoveredJoint
                    ? 'cursor-grab'
                    : hoveredJoint
                      ? 'cursor-pointer'
                      : 'cursor-crosshair'
              }`}
            />

            {hoveredJoint && !draggingJointUi && (
              <div
                className="pointer-events-none absolute z-30 w-64 bg-slate-950/92 backdrop-blur-md border border-cyan-400/50 rounded-xl p-2.5 shadow-2xl shadow-black/80 text-xs transition-transform duration-75"
                style={{
                  left: `${hoveredJoint.pctX}%`,
                  top: `${hoveredJoint.pctY}%`,
                  transform: `translate(${hoveredJoint.pctX > 56 ? 'calc(-100% - 14px)' : '14px'}, ${
                    hoveredJoint.pctY > 60 ? 'calc(-100% - 14px)' : '14px'
                  })`,
                }}
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5 mb-1.5">
                  <span className="font-bold text-white truncate">{hoveredJoint.name}</span>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                    {hoveredJoint.timeMs.toFixed(0)}ms · #{hoveredJoint.frameIdx + 1}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1.5 mb-2">
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[10px] font-medium truncate ${hoveredJoint.roleClass}`}
                  >
                    {hoveredJoint.roleBadge}
                  </span>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                    追蹤 {hoveredJoint.confidencePct}%
                  </span>
                </div>
                <div className="space-y-1">
                  {hoveredJoint.metrics.map((m) => (
                    <div key={m.label} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-400">{m.label}</span>
                      <span className={`font-mono font-bold ${m.accentClass || 'text-white'}`}>
                        {m.value}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="mt-1.5 pt-1 border-t border-slate-800/80 text-[10px] font-mono text-cyan-300/90 truncate">
                  {isJointEditMode ? '按住拖曳可移動此關節點校正位置' : hoveredJoint.phaseLabel}
                </div>
              </div>
            )}
          </>
        )}

        {/* 尚未載入影片時的引導卡片（直接引導至唯一正式分析流程） */}
        {!videoUrl && (landmarks.n_frames === 0 || viewMode !== 'skeleton') && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-950/90 z-20">
            <div className="w-14 h-14 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 mb-3 shadow-lg shadow-cyan-950">
              <Video className="w-7 h-7" />
            </div>
            <h3 className="text-base font-bold text-white mb-1 tracking-wide">
              {landmarks.n_frames > 0 ? '此分析紀錄未保存原始影片檔' : '目前尚未載入實拍投球影片'}
            </h3>
            <p className="text-xs text-slate-400 max-w-md mb-4 leading-relaxed">
              {landmarks.n_frames > 0
                ? '您分析時未勾選本機保留影片，可切換上方「純力學骨架」檢視分析軌跡，或重新上傳影片執行分析。'
                : '請點擊下方「分析新影片」匯入慢動作投球影片（MP4/MOV，建議 120fps 或 240fps），系統將執行 MediaPipe 關節追蹤與逆向動力學計算。'}
            </p>

            <div className="flex flex-wrap items-center gap-3">
              {onRequestNewAnalysis && (
                <button
                  onClick={onRequestNewAnalysis}
                  className="px-5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-lg shadow-cyan-950 transition-colors"
                >
                  <UploadCloud className="w-4 h-4" />
                  <span>分析新影片</span>
                </button>
              )}

              {onOpenTutorial && (
                <button
                  onClick={onOpenTutorial}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors border border-slate-700"
                >
                  <BookOpen className="w-4 h-4 text-cyan-400" />
                  <span>查看拍攝規範與使用教學</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* 右上角影格與時間標記 */}
        <div className="absolute top-3 right-3 bg-slate-950/85 backdrop-blur border border-slate-700/60 rounded-md px-2.5 py-1 text-xs font-mono text-slate-200 pointer-events-none flex items-center gap-2 z-20">
          <span className="text-cyan-400 font-bold">{currentFrame + 1}</span> / {totalFrames} 幀
          <span className="text-slate-500">|</span>
          <span className="text-white">{currentTimeMs.toFixed(1)} ms</span>
        </div>
      </div>

      {/* 匯出錯誤提示橫幅 */}
      {exportError && (
        <div className="bg-rose-950/70 border-t border-rose-500/40 px-4 py-2 flex items-center justify-between text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{exportError}</span>
          </div>
          <button
            type="button"
            onClick={() => setExportError(null)}
            className="text-rose-300 hover:text-white text-[11px] font-mono px-2 py-0.5 rounded bg-rose-900/60"
          >
            關閉
          </button>
        </div>
      )}

      {/* 錯誤缺陷快速跳轉按鈕橫條 (Quick Jump to Flaws) */}
      <div className="bg-[#0f1422] border-t border-slate-800/80 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-slate-400 font-medium text-[11px] flex items-center gap-1">
            <Target className="w-3.5 h-3.5 text-cyan-400" />
            <span>直觀錯誤檢視點:</span>
          </span>

          <button
            onClick={() => jumpToEvent('fc')}
            className="px-2.5 py-1 rounded bg-yellow-500/10 hover:bg-yellow-500/20 text-yellow-300 border border-yellow-500/30 text-[11px] font-mono font-medium flex items-center gap-1 transition-colors"
            title="跳至前腳著地瞬間 (檢視跨步長度與前膝煞車力道)"
          >
            <Zap className="w-3 h-3" />
            <span>跳至 FC (前膝煞車點)</span>
          </button>

          <button
            onClick={() => jumpToEvent('mer')}
            className="px-2.5 py-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[11px] font-mono font-medium flex items-center gap-1 transition-colors"
            title="跳至最大外旋瞬間 (檢視尺側副韌帶 UCL 最大負載與外翻力矩)"
          >
            <Flame className="w-3 h-3" />
            <span>跳至 MER (UCL最大負載)</span>
          </button>

          <button
            onClick={() => jumpToEvent('br')}
            className="px-2.5 py-1 rounded bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[11px] font-mono font-medium flex items-center gap-1 transition-colors"
            title="跳至球離手瞬間 (檢視出手角度與軀幹前傾)"
          >
            <span>⚾ 跳至 BR (球離手)</span>
          </button>
        </div>

        {/* 骨架透明度與時間軸微調（幀 / ms Offset） */}
        <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
          {videoUrl && (
            <div className="flex items-center gap-1.5 border-r border-slate-800 pr-3">
              <span className="text-slate-300 font-medium" title="若影片編碼或 Safari 緩存導致骨架超前或延遲，可即時增減補償幀數">
                時間軸微調:
              </span>
              <button
                type="button"
                onClick={() => setFrameOffset((f) => Math.max(-20, f - 1))}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono"
                title="骨架提前則按 -1 幀退後對齊"
              >
                -1幀
              </button>
              <span className="font-mono text-cyan-400 min-w-[78px] text-center">
                {frameOffset >= 0 ? `+${frameOffset}` : frameOffset}幀 (
                {((frameOffset / fps) * 1000).toFixed(1)}ms)
              </span>
              <button
                type="button"
                onClick={() => setFrameOffset((f) => Math.min(20, f + 1))}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono"
                title="骨架落後則按 +1 幀提前對齊"
              >
                +1幀
              </button>
              {frameOffset !== 0 && (
                <button
                  type="button"
                  onClick={() => setFrameOffset(0)}
                  className="p-1 text-slate-400 hover:text-white"
                  title="重設同步偏移"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {videoUrl && (
            <label
              className="flex items-center gap-1.5 cursor-pointer hover:text-slate-200 border-r border-slate-800 pr-3"
              title="於 0.1x / 0.25x 低倍速強制等待 video seeked 解碼完畢後再繪製骨架，解決 iOS Safari 骨架超前"
            >
              <input
                type="checkbox"
                checked={stepSyncMode}
                onChange={(e) => setStepSyncMode(e.target.checked)}
                className="rounded border-slate-700 text-cyan-400 bg-slate-800 focus:ring-0"
              />
              <span className={stepSyncMode ? 'text-cyan-300 font-medium' : ''}>
                Safari 低倍速逐幀同步
              </span>
            </label>
          )}

          <div className="flex items-center gap-2 border-r border-slate-800 pr-3">
            <span>骨架透明度:</span>
            <input
              type="range"
              min="0.2"
              max="1.0"
              step="0.05"
              value={skeletonOpacity}
              onChange={(e) => setSkeletonOpacity(parseFloat(e.target.value))}
              className="w-20 accent-cyan-400 bg-slate-800 h-1.5 rounded cursor-pointer"
            />
          </div>

          <div className="flex items-center gap-2">
            <span>影片文字大小:</span>
            <input
              type="range"
              min="0.7"
              max="1.8"
              step="0.1"
              value={videoTextScale}
              onChange={(e) => setVideoTextScale(parseFloat(e.target.value))}
              className="w-20 accent-cyan-400 bg-slate-800 h-1.5 rounded cursor-pointer"
              title="調整分析後影片上關節名稱、分期提示與警示文字大小"
            />
            <span className="font-mono text-cyan-400 min-w-[38px]">
              {Math.round(videoTextScale * 100)}%
            </span>
            {videoTextScale !== 1.0 && (
              <button
                type="button"
                onClick={() => setVideoTextScale(1.0)}
                className="p-0.5 text-slate-400 hover:text-white"
                title="重設文字大小為 100%"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 底部播放控制面板 */}
      <div className="bg-[#111624] p-3.5 border-t border-slate-800 flex flex-col gap-3">
        {/* 時間軸進度滑桿 */}
        <div className="flex items-center gap-3">
          <span className="text-[11px] font-mono text-slate-400 shrink-0">
            {currentTimeMs.toFixed(0)}ms
          </span>
          <input
            type="range"
            min={0}
            max={totalFrames - 1}
            value={currentFrame}
            onChange={(e) => seekToFrame(Number(e.target.value))}
            className="w-full accent-cyan-400 bg-slate-800 h-2 rounded cursor-pointer"
          />
          <span className="text-[11px] font-mono text-slate-400 shrink-0">
            {((totalFrames / fps) * 1000).toFixed(0)}ms
          </span>
        </div>

        {/* 播放控制按鈕群 */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => seekToFrame(currentFrame - 1)}
              className="p-1.5 text-slate-300 hover:text-white bg-slate-800/90 hover:bg-slate-700 rounded-md border border-slate-700/60 transition-colors"
              title="前一幀 (← 鍵)"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              onClick={togglePlay}
              className="px-4 py-1.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-md flex items-center gap-1.5 text-xs transition-colors shadow-md shadow-cyan-950/50"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>暫停</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>播放 (影音同步)</span>
                </>
              )}
            </button>

            <button
              onClick={() => seekToFrame(currentFrame + 1)}
              className="p-1.5 text-slate-300 hover:text-white bg-slate-800/90 hover:bg-slate-700 rounded-md border border-slate-700/60 transition-colors"
              title="下一幀 (→ 鍵)"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            <select
              value={playRate}
              onChange={(e) => setPlayRate(Number(e.target.value))}
              className="ml-1 bg-slate-800 text-slate-200 border border-slate-700 text-xs rounded-md px-2 py-1 font-mono cursor-pointer"
            >
              <option value="0.1">0.1× 極慢速</option>
              <option value="0.25">0.25× 慢動作 (推薦)</option>
              <option value="0.5">0.5× 半速</option>
              <option value="1">1.0× 原速</option>
            </select>
          </div>

          {/* 手動標記控制 */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-[11px] text-slate-500 mr-1 hidden sm:inline">標定當前幀:</span>
            <button
              onClick={() => onSetMarker('fc', currentFrame)}
              className="px-2.5 py-1 rounded bg-yellow-500/10 hover:bg-yellow-500/20 text-yellow-300 border border-yellow-500/30 font-medium transition-colors"
              title="將目前畫面標定為前腳著地 (Foot Contact)"
            >
              設為 FC
            </button>
            <button
              onClick={() => onSetMarker('mer', currentFrame)}
              className="px-2.5 py-1 rounded bg-pink-500/10 hover:bg-pink-500/20 text-pink-300 border border-pink-500/30 font-medium transition-colors"
              title="將目前畫面標定為最大肩外旋 (Max External Rotation)"
            >
              設為 MER
            </button>
            <button
              onClick={() => onSetMarker('br', currentFrame)}
              className="px-2.5 py-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 font-medium transition-colors"
              title="將目前畫面標定為球離手 (Ball Release)"
            >
              設為 BR
            </button>
            <button
              onClick={onClearMarkers}
              className="p-1 text-slate-400 hover:text-slate-200 rounded"
              title="清除手動標記"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={toggleFullscreen}
              className="p-1.5 text-slate-400 hover:text-slate-100 bg-slate-800/80 hover:bg-slate-700 rounded-md border border-slate-700/50 transition-colors"
              title="切換全螢幕"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* 骨架可視化層開關 */}
        <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400 pt-2 border-t border-slate-800/60">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 cursor-pointer hover:text-slate-200">
              <input
                type="checkbox"
                checked={showSkeleton}
                onChange={(e) => setShowSkeleton(e.target.checked)}
                className="rounded border-slate-700 text-cyan-400 bg-slate-800 focus:ring-0"
              />
              <span>骨架連線</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer hover:text-slate-200">
              <input
                type="checkbox"
                checked={showJoints}
                onChange={(e) => setShowJoints(e.target.checked)}
                className="rounded border-slate-700 text-cyan-400 bg-slate-800 focus:ring-0"
              />
              <span>關節點</span>
            </label>
            <label
              className="flex items-center gap-1.5 cursor-pointer hover:text-slate-200"
              title="放大並強調顯示投球側肩部、肘部、手腕及前腳膝蓋"
            >
              <input
                type="checkbox"
                checked={highlightKeyJoints}
                onChange={(e) => setHighlightKeyJoints(e.target.checked)}
                className="rounded border-slate-700 text-amber-400 bg-slate-800 focus:ring-0"
              />
              <span className={highlightKeyJoints ? 'text-amber-300 font-medium' : ''}>
                強調關鍵關節
              </span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer hover:text-slate-200">
              <input
                type="checkbox"
                checked={showLabels}
                onChange={(e) => setShowLabels(e.target.checked)}
                className="rounded border-slate-700 text-cyan-400 bg-slate-800 focus:ring-0"
              />
              <span>關節名</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer hover:text-slate-200">
              <input
                type="checkbox"
                checked={showTrail}
                onChange={(e) => setShowTrail(e.target.checked)}
                className="rounded border-slate-700 text-cyan-400 bg-slate-800 focus:ring-0"
              />
              <span>手腕軌跡</span>
            </label>
            <label
              className="flex items-center gap-1.5 cursor-pointer hover:text-slate-200"
              title="依 Z 軸深度透視縮放與色階疊加顯示手掌移動的 3D 立體殘影軌跡"
            >
              <input
                type="checkbox"
                checked={showHand3DTrail}
                onChange={(e) => setShowHand3DTrail(e.target.checked)}
                className="rounded border-slate-700 text-purple-400 bg-slate-800 focus:ring-0"
              />
              <span className={showHand3DTrail ? 'text-purple-300 font-medium' : ''}>
                手掌 3D 殘影軌跡
              </span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer hover:text-slate-200">
              <input
                type="checkbox"
                checked={showFlawHighlights}
                onChange={(e) => setShowFlawHighlights(e.target.checked)}
                className="rounded border-slate-700 text-cyan-400 bg-slate-800 focus:ring-0"
              />
              <span className="text-cyan-400 font-medium">錯誤點光環</span>
            </label>
            <label
              className="flex items-center gap-1.5 cursor-pointer hover:text-slate-200 border-l border-slate-800 pl-3"
              title="保留雙肩以利計算髖肩分離，僅隱藏常被遮擋的非慣用手肘與手腕"
            >
              <input
                type="checkbox"
                checked={hideNonThrowingArm}
                onChange={(e) => setHideNonThrowingArm(e.target.checked)}
                className="rounded border-slate-700 text-emerald-400 bg-slate-800 focus:ring-0"
              />
              <span className="text-emerald-400 font-medium">專注投球側 (隱藏非慣用手臂)</span>
            </label>
          </div>

          <span className="text-[11px] font-mono text-slate-500">
            {isJointEditMode
              ? '校正中：按住並拖曳任一關節點可即時對位，完成後請點擊上方「套用修正並重算力學」'
              : '提示：懸停關節點可查看瞬時力學；點上方「拖曳校正關節」可手動微調位置'}
          </span>
        </div>
      </div>
    </div>
  );
};
