import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Camera,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Zap,
  Flame,
  Activity,
  SlidersHorizontal,
  Video,
  RotateCcw,
  EyeOff,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import {
  SessionMeta,
  SessionData,
  LandmarksRecord,
  PITCH_TYPE_LABELS,
} from '../types/biomech';
import {
  getSessionMeta,
  getSessionData,
  getLandmarks,
  getVideoBlob,
} from '../services/storageService';

interface MultiCamSyncProps {
  sessions: SessionMeta[];
  allSessions?: SessionMeta[];
  onLoadSession: (sid: string) => void;
}

type CamKey = 'A' | 'B' | 'C';

interface LoadedCamSlot {
  sid: string;
  meta: SessionMeta | null;
  data: SessionData | null;
  landmarks: LandmarksRecord | null;
  videoUrl: string | null;
  loading: boolean;
}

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

const JOINTS_SIMPLE: [number, string][] = [
  [0, '#ffffff'],
  [11, '#ffa500'],
  [12, '#ffa500'],
  [13, '#ffe600'],
  [14, '#ffe600'],
  [15, '#ff3b3b'],
  [16, '#ff3b3b'],
  [17, '#ff8ad8'],
  [18, '#ff8ad8'],
  [19, '#ff8ad8'],
  [20, '#ff8ad8'],
  [23, '#4da3ff'],
  [24, '#4da3ff'],
  [25, '#2fe0e0'],
  [26, '#2fe0e0'],
  [27, '#4cff6a'],
  [28, '#4cff6a'],
];

function computeVideoDisplayRect(
  videoEl: HTMLVideoElement | null,
  containerW: number,
  containerH: number
) {
  if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) {
    return { dx: 0, dy: 0, dw: containerW, dh: containerH };
  }
  const vidRatio = videoEl.videoWidth / videoEl.videoHeight;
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

function getCameraTimeInfo(slot: LoadedCamSlot, tauFcMs: number, offsetMs: number) {
  const lm = slot.landmarks;
  if (!lm || lm.n_frames <= 0) {
    return { frameIdx: 0, videoSec: 0, fcMs: 0, camTimeMs: 0, valid: false };
  }
  const cfps = lm.capture_fps || slot.meta?.fps || 240;
  const vfps = lm.video_fps || cfps;
  const fcMs = slot.data?.dyn_metrics?.events?.fc_ms ?? 0;
  const camTimeMs = fcMs + tauFcMs + offsetMs;
  const frameIdx = Math.max(
    0,
    Math.min(lm.n_frames - 1, Math.round((camTimeMs * cfps) / 1000))
  );
  let videoSec = (frameIdx + 0.5) / vfps;
  if (lm.pts && lm.pts[frameIdx] !== undefined) {
    videoSec = lm.pts[frameIdx];
  }
  return { frameIdx, videoSec, fcMs, camTimeMs, valid: true };
}

export const MultiCamSync: React.FC<MultiCamSyncProps> = ({
  sessions,
  allSessions,
  onLoadSession,
}) => {
  const candidateSessions = useMemo(() => {
    const map = new Map<string, SessionMeta>();
    for (const s of sessions) map.set(s.sid, s);
    for (const s of allSessions || []) {
      if (!map.has(s.sid)) map.set(s.sid, s);
    }
    return Array.from(map.values()).sort((a, b) =>
      (b.created_at || '').localeCompare(a.created_at || '')
    );
  }, [sessions, allSessions]);

  const [selectedSids, setSelectedSids] = useState<Record<CamKey, string>>(() => ({
    A: candidateSessions.find((s) => s.camera_role.includes('Camera A'))?.sid || '',
    B: candidateSessions.find((s) => s.camera_role.includes('Camera B'))?.sid || '',
    C: candidateSessions.find((s) => s.camera_role.includes('Camera C'))?.sid || '',
  }));

  // 當切換帳號或新匯入影片時，自動補全尚未指定的機位
  useEffect(() => {
    setSelectedSids((prev) => ({
      A: prev.A || candidateSessions.find((s) => s.camera_role.includes('Camera A'))?.sid || '',
      B: prev.B || candidateSessions.find((s) => s.camera_role.includes('Camera B'))?.sid || '',
      C: prev.C || candidateSessions.find((s) => s.camera_role.includes('Camera C'))?.sid || '',
    }));
  }, [candidateSessions]);

  const [slots, setSlots] = useState<Record<CamKey, LoadedCamSlot>>({
    A: { sid: '', meta: null, data: null, landmarks: null, videoUrl: null, loading: false },
    B: { sid: '', meta: null, data: null, landmarks: null, videoUrl: null, loading: false },
    C: { sid: '', meta: null, data: null, landmarks: null, videoUrl: null, loading: false },
  });

  const [offsetsMs, setOffsetsMs] = useState<Record<CamKey, number>>({ A: 0, B: 0, C: 0 });
  const [tauFcMs, setTauFcMs] = useState<number>(0); // 0 ms = FC (Foot Contact)
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playRate, setPlayRate] = useState<number>(0.25);
  const [hideNonThrowingArm, setHideNonThrowingArm] = useState<boolean>(false);
  const [showWristTrail, setShowWristTrail] = useState<boolean>(true);

  const videoRefs = useRef<Record<CamKey, HTMLVideoElement | null>>({
    A: null,
    B: null,
    C: null,
  });
  const canvasRefs = useRef<Record<CamKey, HTMLCanvasElement | null>>({
    A: null,
    B: null,
    C: null,
  });

  // 載入單一機位完整資料 (Meta + Data + Landmarks + VideoBlob)
  useEffect(() => {
    const urlsToRevoke: string[] = [];
    let cancelled = false;

    const loadSlot = async (cam: CamKey, sid: string) => {
      if (!sid) {
        setSlots((prev) => {
          if (prev[cam].videoUrl) URL.revokeObjectURL(prev[cam].videoUrl!);
          return {
            ...prev,
            [cam]: { sid: '', meta: null, data: null, landmarks: null, videoUrl: null, loading: false },
          };
        });
        return;
      }

      setSlots((prev) => ({
        ...prev,
        [cam]: { ...prev[cam], sid, loading: true },
      }));

      try {
        const [meta, data, landmarks, blob] = await Promise.all([
          getSessionMeta(sid),
          getSessionData(sid),
          getLandmarks(sid),
          getVideoBlob(sid),
        ]);
        if (cancelled) return;
        const videoUrl = blob ? URL.createObjectURL(blob) : null;
        if (videoUrl) urlsToRevoke.push(videoUrl);

        setSlots((prev) => {
          if (prev[cam].videoUrl && prev[cam].videoUrl !== videoUrl) {
            URL.revokeObjectURL(prev[cam].videoUrl!);
          }
          return {
            ...prev,
            [cam]: { sid, meta, data, landmarks, videoUrl, loading: false },
          };
        });
      } catch (err) {
        console.error(`載入 Camera ${cam} 資料失敗`, err);
        if (!cancelled) {
          setSlots((prev) => ({
            ...prev,
            [cam]: { sid, meta: null, data: null, landmarks: null, videoUrl: null, loading: false },
          }));
        }
      }
    };

    (['A', 'B', 'C'] as CamKey[]).forEach((cam) => {
      loadSlot(cam, selectedSids[cam]);
    });

    return () => {
      cancelled = true;
      urlsToRevoke.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [selectedSids]);

  // 計算共同 FC 對齊時間範圍 [minTau, maxTau]
  const timelineRange = useMemo(() => {
    let minTau = -250;
    let maxTau = 350;
    const loadedRanges: { lo: number; hi: number }[] = [];

    (['A', 'B', 'C'] as CamKey[]).forEach((cam) => {
      const s = slots[cam];
      if (!s.landmarks || s.landmarks.n_frames <= 0) return;
      const cfps = s.landmarks.capture_fps || s.meta?.fps || 240;
      const totalMs = (s.landmarks.n_frames / cfps) * 1000;
      const fcMs = s.data?.dyn_metrics?.events?.fc_ms ?? 0;
      loadedRanges.push({
        lo: -fcMs - offsetsMs[cam],
        hi: totalMs - fcMs - offsetsMs[cam],
      });
    });

    if (loadedRanges.length > 0) {
      minTau = Math.floor(Math.min(...loadedRanges.map((r) => r.lo)));
      maxTau = Math.ceil(Math.max(...loadedRanges.map((r) => r.hi)));
    }
    return { minTau, maxTau };
  }, [slots, offsetsMs]);

  // 繪製單一機位的骨架＋軌跡＋狀態標籤
  const drawCamCanvas = useCallback(
    (cam: CamKey, currentTauMs: number) => {
      const slot = slots[cam];
      const canvas = canvasRefs.current[cam];
      const videoEl = videoRefs.current[cam];
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      const includeBg = !slot.videoUrl;

      if (includeBg) {
        ctx.fillStyle = '#070a12';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#151d2d';
        ctx.lineWidth = 1;
        for (let gx = 0; gx < w; gx += 60) {
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, h);
          ctx.stroke();
        }
        for (let gy = 0; gy < h; gy += 60) {
          ctx.beginPath();
          ctx.moveTo(0, gy);
          ctx.lineTo(w, gy);
          ctx.stroke();
        }
      } else {
        ctx.clearRect(0, 0, w, h);
      }

      const lm = slot.landmarks;
      if (!lm || lm.n_frames <= 0) return;

      const info = getCameraTimeInfo(slot, currentTauMs, offsetsMs[cam]);
      const targetFrame = info.frameIdx;
      const p = lm.P && lm.P[targetFrame] ? lm.P[targetFrame] : lm.frames[targetFrame]?.p;
      if (!p) return;

      const { dx, dy, dw, dh } = computeVideoDisplayRect(slot.videoUrl ? videoEl : null, w, h);
      const u = Math.max(1, w / 900);
      const isRightHanded = lm.handedness === 'R';
      const nonThrowDistal = isRightHanded ? new Set([13, 15, 17, 19]) : new Set([14, 16, 18, 20]);

      const vis = (idx: number) =>
        p[idx] !== undefined &&
        p[idx][2] >= 0.35 &&
        !(hideNonThrowingArm && nonThrowDistal.has(idx));

      const X = (idx: number) => dx + p[idx][0] * dw;
      const Y = (idx: number) => dy + p[idx][1] * dh;

      ctx.save();

      // 手腕軌跡
      if (showWristTrail) {
        const wrIdx = isRightHanded ? 16 : 15;
        const start = Math.max(0, targetFrame - 30);
        const pts: { x: number; y: number }[] = [];
        for (let j = start; j <= targetFrame; j++) {
          const pj = lm.P ? lm.P[j] : lm.frames[j]?.p;
          if (!pj || !pj[wrIdx] || pj[wrIdx][2] < 0.35) continue;
          const px = dx + pj[wrIdx][0] * dw;
          const py = dy + pj[wrIdx][1] * dh;
          if (pts.length > 0 && Math.hypot(px - pts[pts.length - 1].x, py - pts[pts.length - 1].y) > 0.25 * dw) {
            continue;
          }
          pts.push({ x: px, y: py });
        }
        if (pts.length >= 2) {
          ctx.lineCap = 'round';
          for (let i = 1; i < pts.length; i++) {
            const ratio = i / (pts.length - 1);
            ctx.strokeStyle = ratio > 0.7 ? '#f43f5e' : '#f59e0b';
            ctx.globalAlpha = 0.25 + 0.75 * ratio;
            ctx.lineWidth = (2.2 + 2 * ratio) * u;
            ctx.beginPath();
            ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
            ctx.lineTo(pts[i].x, pts[i].y);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
      }

      // 骨架連線
      for (const [a, b] of BONES) {
        if (!vis(a) || !vis(b)) continue;
        const isThrow = isRightHanded
          ? (a === 12 || a === 14 || a === 16) && b !== 24
          : (a === 11 || a === 13 || a === 15) && b !== 23;
        ctx.strokeStyle = isThrow ? '#00f59b' : '#38bdf8';
        ctx.lineWidth = (isThrow ? 4.5 : 2.5) * u;
        ctx.beginPath();
        ctx.moveTo(X(a), Y(a));
        ctx.lineTo(X(b), Y(b));
        ctx.stroke();
      }

      // 關節點
      for (const [idx, color] of JOINTS_SIMPLE) {
        if (!vis(idx)) continue;
        ctx.fillStyle = color;
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 1.5 * u;
        ctx.beginPath();
        ctx.arc(X(idx), Y(idx), 4.5 * u, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // 事件對齊狀態提示
      const ev = slot.data?.dyn_metrics?.events;
      if (ev) {
        const diffFc = info.camTimeMs - ev.fc_ms;
        const diffMer = info.camTimeMs - ev.mer_ms;
        const diffBr = info.camTimeMs - ev.br_ms;
        let badge = '';
        let col = '#94a3b8';
        if (Math.abs(diffFc) <= 8) {
          badge = '⚡ FC 前腳著地基準點 (0 ms)';
          col = '#facc15';
        } else if (Math.abs(diffMer) <= 8) {
          badge = '🔥 MER 最大外旋';
          col = '#f472b6';
        } else if (Math.abs(diffBr) <= 8) {
          badge = '⚾ BR 球離手';
          col = '#38bdf8';
        }
        if (badge) {
          ctx.fillStyle = 'rgba(7, 10, 18, 0.85)';
          ctx.fillRect(10 * u, h - 38 * u, 280 * u, 28 * u);
          ctx.font = `bold ${12 * u}px sans-serif`;
          ctx.fillStyle = col;
          ctx.fillText(badge, 18 * u, h - 19 * u);
        }
      }

      ctx.restore();
    },
    [slots, offsetsMs, hideNonThrowingArm, showWristTrail]
  );

  // 同步三個視角的影片與骨架
  const syncAllVideosToTau = useCallback(
    (targetTau: number, forceSeek: boolean) => {
      (['A', 'B', 'C'] as CamKey[]).forEach((cam) => {
        const slot = slots[cam];
        const vid = videoRefs.current[cam];
        if (vid && slot.videoUrl && slot.landmarks) {
          const info = getCameraTimeInfo(slot, targetTau, offsetsMs[cam]);
          const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 9999;
          const clampedSec = Math.max(0, Math.min(dur, info.videoSec));
          if (forceSeek || (!vid.seeking && Math.abs(vid.currentTime - clampedSec) > 0.06)) {
            try {
              vid.currentTime = clampedSec;
            } catch {
              // ignore seek before metadata ready
            }
          }
        }
        drawCamCanvas(cam, targetTau);
      });
    },
    [slots, offsetsMs, drawCamCanvas]
  );

  useEffect(() => {
    syncAllVideosToTau(tauFcMs, !isPlaying);
  }, [tauFcMs, isPlaying, syncAllVideosToTau]);

  // 統一 rAF 同步播放主迴圈 (以 FC = 0 ms 時間軸推進)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastNow = performance.now();

    const tick = (now: number) => {
      const dtWallMs = Math.min(64, now - lastNow);
      lastNow = now;
      const dtCaptureMs = dtWallMs * playRate;

      setTauFcMs((prev) => {
        const next = prev + dtCaptureMs;
        if (next >= timelineRange.maxTau) {
          setIsPlaying(false);
          return timelineRange.minTau;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, playRate, timelineRange]);

  const seekToTau = (val: number) => {
    const clamped = Math.max(timelineRange.minTau, Math.min(timelineRange.maxTau, val));
    setTauFcMs(clamped);
    syncAllVideosToTau(clamped, true);
  };

  // 動態計算跨機位生物力學指標一致性矩陣
  const consistencyRows = useMemo(() => {
    const getVal = (cam: CamKey, extractor: (m: any) => number | null | undefined) => {
      const m = slots[cam].data?.dyn_metrics;
      if (!m) return null;
      const v = extractor(m);
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    };

    const defs: {
      label: string;
      unit: string;
      tol: number;
      tolUnit: string;
      extract: (m: any) => number | null | undefined;
    }[] = [
      {
        label: '肘外翻力矩峰值 (PEVT)',
        unit: 'N·m',
        tol: 12,
        tolUnit: '%',
        extract: (m) => m.peak_elbow_varus_torque_Nm,
      },
      {
        label: 'FC 肩外展角 (Shoulder Abduction @ FC)',
        unit: '°',
        tol: 15,
        tolUnit: '°',
        extract: (m) => m.kinematics?.shoulder_abduction_at_fc_deg,
      },
      {
        label: 'FC 肘屈曲角 (Elbow Flexion @ FC)',
        unit: '°',
        tol: 15,
        tolUnit: '°',
        extract: (m) => m.kinematics?.elbow_flexion_at_fc_deg,
      },
      {
        label: '最大髖肩解離角 (Max Hip-Shoulder Sep)',
        unit: '°',
        tol: 20,
        tolUnit: '°',
        extract: (m) => m.kinematics?.max_hip_shoulder_sep_deg,
      },
      {
        label: '跨步長度佔身高比例 (Stride % Height)',
        unit: '%',
        tol: 8,
        tolUnit: '%',
        extract: (m) => m.kinematics?.stride_pct_height,
      },
      {
        label: '手腕釋球極速 (Peak Hand Speed)',
        unit: 'm/s',
        tol: 3,
        tolUnit: 'm/s',
        extract: (m) => m.peak_hand_speed_m_s,
      },
    ];

    return defs.map((d) => {
      const a = getVal('A', d.extract);
      const b = getVal('B', d.extract);
      const c = getVal('C', d.extract);
      const present = [a, b, c].filter((x): x is number => x !== null);
      let spreadText = '—';
      let ok: boolean | null = null;
      if (present.length >= 2) {
        const diff = Math.max(...present) - Math.min(...present);
        if (d.tolUnit === '%' && d.unit === 'N·m') {
          const avg = present.reduce((s, v) => s + v, 0) / present.length || 1;
          const pctDiff = (diff / Math.abs(avg)) * 100;
          spreadText = `${pctDiff.toFixed(1)}%`;
          ok = pctDiff <= d.tol;
        } else {
          spreadText = `${diff.toFixed(1)} ${d.unit}`;
          ok = diff <= d.tol;
        }
      }
      return { ...d, a, b, c, spreadText, ok };
    });
  }, [slots]);

  const refCam = slots.B.data ? slots.B : slots.A.data ? slots.A : slots.C;
  const refEvents = refCam.data?.dyn_metrics?.events;

  const camLabels: Record<CamKey, { title: string; dot: string; tag: string }> = {
    A: { title: 'Camera A: 背角 (Back)', dot: 'bg-cyan-400', tag: '後方視角' },
    B: { title: 'Camera B: 側角 (Side)', dot: 'bg-emerald-400', tag: '主參考視角' },
    C: { title: 'Camera C: 正面 (Front)', dot: 'bg-amber-400', tag: '正向視角' },
  };

  return (
    <div className="flex flex-col gap-5 text-slate-200">
      {/* 頂部控制標頭與對齊說明 */}
      <div className="bg-[#0b101d] border border-slate-800 rounded-xl p-4 sm:p-5 shadow-lg flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <Camera className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white tracking-wide">
                多機位同步觀察系統 (Aligned by Foot Contact, FC = 0 ms)
              </h2>
              <p className="text-xs text-slate-400">
                同時回放 Camera A / B / C 分析後之影片與骨架，嚴格以各機位「前腳著地 (FC)」作為共同時間零點 (τ_FC = 0 ms) 對齊，並支援各機位 ±5 ms 微調
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              onClick={() => setHideNonThrowingArm((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 font-medium transition-colors ${
                hideNonThrowingArm
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
              }`}
              title="在側面遮擋視角隱藏非慣用手肘腕，保留雙肩計算髖肩分離"
            >
              <EyeOff className="w-3.5 h-3.5" />
              <span>{hideNonThrowingArm ? '已隱藏非慣用手臂' : '隱藏非慣用手臂'}</span>
            </button>

            <button
              onClick={() => setShowWristTrail((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border font-medium transition-colors ${
                showWristTrail
                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
              }`}
            >
              手腕軌跡: {showWristTrail ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        {/* 三機位同時播放畫面 (3 Columns) */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {(['A', 'B', 'C'] as CamKey[]).map((cam) => {
            const slot = slots[cam];
            const info = getCameraTimeInfo(slot, tauFcMs, offsetsMs[cam]);
            const label = camLabels[cam];
            const fcMs = slot.data?.dyn_metrics?.events?.fc_ms;
            const brMs = slot.data?.dyn_metrics?.events?.br_ms;

            return (
              <div
                key={cam}
                className={`bg-[#111726] rounded-xl border ${
                  cam === 'B' ? 'border-emerald-700/60' : 'border-slate-800'
                } overflow-hidden flex flex-col`}
              >
                {/* 機位標題＋歷史影片選擇器 */}
                <div className="p-3 bg-[#0e1422] border-b border-slate-800 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white text-xs flex items-center gap-1.5">
                      <span className={`w-2 h-2 rounded-full ${label.dot}`}></span>
                      {label.title}
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                      {label.tag}
                    </span>
                  </div>

                  <select
                    value={selectedSids[cam]}
                    onChange={(e) =>
                      setSelectedSids((prev) => ({ ...prev, [cam]: e.target.value }))
                    }
                    className="w-full bg-[#090d16] border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-200 focus:border-cyan-400 focus:outline-none"
                  >
                    <option value="">-- 未指派 {cam} 機位影片 --</option>
                    {candidateSessions.map((s) => (
                      <option key={s.sid} value={s.sid}>
                        {s.pitcher_name} · {s.camera_role} ·{' '}
                        {s.pitch_type ? PITCH_TYPE_LABELS[s.pitch_type] || s.pitch_type : '速球'} ·{' '}
                        {new Date(s.created_at).toLocaleDateString()}{' '}
                        {new Date(s.created_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 視訊＋分析骨架畫布 */}
                <div className="relative aspect-video bg-black flex items-center justify-center overflow-hidden">
                  {slot.loading && (
                    <div className="text-xs font-mono text-cyan-400 animate-pulse">
                      載入機位影片與骨架中…
                    </div>
                  )}

                  {!slot.loading && !slot.landmarks && (
                    <div className="flex flex-col items-center justify-center text-center p-4 text-slate-500 gap-1.5">
                      <Video className="w-6 h-6 text-slate-600" />
                      <span className="text-xs">請從上方選單選擇此視角之已分析投球</span>
                    </div>
                  )}

                  {slot.videoUrl && (
                    <video
                      ref={(el) => {
                        videoRefs.current[cam] = el;
                      }}
                      src={slot.videoUrl}
                      playsInline
                      muted
                      preload="auto"
                      onLoadedMetadata={() => syncAllVideosToTau(tauFcMs, true)}
                      className="absolute inset-0 w-full h-full object-contain"
                    />
                  )}

                  {slot.landmarks && (
                    <canvas
                      ref={(el) => {
                        canvasRefs.current[cam] = el;
                      }}
                      width={slot.landmarks.width || 1280}
                      height={slot.landmarks.height || 720}
                      className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                    />
                  )}

                  {/* 右上角時間顯示 */}
                  {slot.landmarks && (
                    <div className="absolute top-2 right-2 bg-slate-950/85 border border-slate-700/70 rounded px-2 py-0.5 text-[10px] font-mono text-slate-200">
                      #{info.frameIdx + 1}/{slot.landmarks.n_frames} ·{' '}
                      <span className="text-cyan-400">{info.camTimeMs.toFixed(0)}ms</span>
                    </div>
                  )}

                  {slot.landmarks && !slot.videoUrl && (
                    <div className="absolute top-2 left-2 bg-slate-900/90 border border-slate-700 rounded px-2 py-0.5 text-[10px] font-mono text-amber-300">
                      純骨架模式 (未儲存原片)
                    </div>
                  )}
                </div>

                {/* 機位微調偏移與載入單機分析 */}
                <div className="p-2.5 bg-[#0e1422] border-t border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1 font-mono text-slate-400">
                    <SlidersHorizontal className="w-3 h-3 text-cyan-400" />
                    <span>FC: {fcMs !== undefined ? `${fcMs.toFixed(0)}ms` : '—'}</span>
                    {brMs !== undefined && (
                      <span className="text-slate-500">· BR: {brMs.toFixed(0)}ms</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() =>
                        setOffsetsMs((prev) => ({ ...prev, [cam]: prev[cam] - 5 }))
                      }
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono"
                      title="微調 -5 ms"
                    >
                      -5ms
                    </button>
                    <span className="px-1 font-mono text-cyan-300 min-w-[44px] text-center">
                      {offsetsMs[cam] >= 0 ? `+${offsetsMs[cam]}` : offsetsMs[cam]}ms
                    </span>
                    <button
                      onClick={() =>
                        setOffsetsMs((prev) => ({ ...prev, [cam]: prev[cam] + 5 }))
                      }
                      className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-mono"
                      title="微調 +5 ms"
                    >
                      +5ms
                    </button>
                    {slot.sid && (
                      <button
                        onClick={() => onLoadSession(slot.sid)}
                        className="ml-1 px-2 py-0.5 rounded bg-cyan-600/20 hover:bg-cyan-600/40 text-cyan-300 border border-cyan-500/30 font-medium"
                      >
                        開啟單機
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* 統一同步時間軸控制列 (以 FC = 0 ms 為基準) */}
        <div className="bg-[#111726] border border-slate-800 rounded-xl p-3.5 flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-yellow-400 font-bold shrink-0">
              τ_FC: {tauFcMs >= 0 ? `+${tauFcMs.toFixed(1)}` : tauFcMs.toFixed(1)} ms
            </span>
            <input
              type="range"
              min={timelineRange.minTau}
              max={timelineRange.maxTau}
              step={1}
              value={tauFcMs}
              onChange={(e) => {
                setIsPlaying(false);
                seekToTau(Number(e.target.value));
              }}
              className="w-full accent-cyan-400 bg-slate-800 h-2 rounded cursor-pointer"
            />
            <span className="text-[11px] font-mono text-slate-400 shrink-0">
              0 ms = FC
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setIsPlaying(false);
                  seekToTau(tauFcMs - 5);
                }}
                className="p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                title="倒退 5 ms"
              >
                <SkipBack className="w-4 h-4" />
              </button>

              <button
                onClick={() => {
                  if (!isPlaying && tauFcMs >= timelineRange.maxTau - 5) {
                    seekToTau(timelineRange.minTau);
                  }
                  setIsPlaying((p) => !p);
                }}
                className="px-4 py-1.5 rounded-md bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-md shadow-cyan-950/50 transition-colors"
              >
                {isPlaying ? (
                  <>
                    <Pause className="w-3.5 h-3.5 fill-current" />
                    <span>暫停三機位</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>同時播放三機位 (FC 對齊)</span>
                  </>
                )}
              </button>

              <button
                onClick={() => {
                  setIsPlaying(false);
                  seekToTau(tauFcMs + 5);
                }}
                className="p-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                title="前進 5 ms"
              >
                <SkipForward className="w-4 h-4" />
              </button>

              <select
                value={playRate}
                onChange={(e) => setPlayRate(Number(e.target.value))}
                className="ml-1 bg-slate-800 text-slate-200 border border-slate-700 text-xs rounded-md px-2 py-1 font-mono"
              >
                <option value="0.1">0.1× 極慢速</option>
                <option value="0.25">0.25× 慢動作 (推薦)</option>
                <option value="0.5">0.5× 半速</option>
                <option value="1">1.0× 原速</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                onClick={() => {
                  setIsPlaying(false);
                  seekToTau(0);
                }}
                className="px-3 py-1 rounded bg-yellow-500/15 hover:bg-yellow-500/25 text-yellow-300 border border-yellow-500/40 font-mono font-bold flex items-center gap-1"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>跳至對齊基準 FC (0 ms)</span>
              </button>

              {refEvents && (
                <>
                  <button
                    onClick={() => {
                      setIsPlaying(false);
                      seekToTau(refEvents.mer_ms - refEvents.fc_ms);
                    }}
                    className="px-2.5 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/40 font-mono flex items-center gap-1"
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>跳至 MER ({(refEvents.mer_ms - refEvents.fc_ms).toFixed(0)}ms)</span>
                  </button>
                  <button
                    onClick={() => {
                      setIsPlaying(false);
                      seekToTau(refEvents.br_ms - refEvents.fc_ms);
                    }}
                    className="px-2.5 py-1 rounded bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 border border-blue-500/40 font-mono"
                  >
                    ⚾ 跳至 BR ({(refEvents.br_ms - refEvents.fc_ms).toFixed(0)}ms)
                  </button>
                </>
              )}

              <button
                onClick={() => setOffsetsMs({ A: 0, B: 0, C: 0 })}
                className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white"
                title="重設各機位時間微調"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 動態跨鏡頭指標一致性驗證矩陣 (依據實際載入之機位計算) */}
      <div className="bg-[#0b101d] border border-slate-800 rounded-xl p-5 shadow-lg flex flex-col gap-3">
        <h3 className="font-bold text-white text-xs uppercase tracking-wider flex items-center gap-2 border-b border-slate-800 pb-2">
          <Activity className="w-4 h-4 text-cyan-400" />
          <span>多視角實測指標一致性驗證矩陣 (Cross-Viewpoint Live Consistency Matrix)</span>
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-2 px-3 font-medium">運動學 / 動力學指標</th>
                <th className="py-2 px-3 font-medium text-right">Camera A (背)</th>
                <th className="py-2 px-3 font-medium text-right">Camera B (側 - 基準)</th>
                <th className="py-2 px-3 font-medium text-right">Camera C (正)</th>
                <th className="py-2 px-3 font-medium text-center">跨視角離散度</th>
                <th className="py-2 px-3 font-medium">一致性判讀</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50 font-sans">
              {consistencyRows.map((row) => (
                <tr key={row.label} className="hover:bg-slate-800/20">
                  <td className="py-2.5 px-3 font-medium text-white">{row.label}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-300">
                    {row.a !== null ? `${row.a.toFixed(1)} ${row.unit}` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-cyan-400">
                    {row.b !== null ? `${row.b.toFixed(1)} ${row.unit}` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-300">
                    {row.c !== null ? `${row.c.toFixed(1)} ${row.unit}` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-center font-mono text-slate-300">
                    {row.spreadText}
                  </td>
                  <td className="py-2.5 px-3">
                    {row.ok === null ? (
                      <span className="text-[11px] text-slate-500 font-mono">
                        需至少 2 個機位對比
                      </span>
                    ) : row.ok ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>一致 (誤差 ≤ {row.tol}{row.tolUnit})</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        <AlertTriangle className="w-3 h-3" />
                        <span>差異較大 (建議校準 FC/視角)</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
