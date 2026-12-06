import { LandmarksRecord, TimeSeriesPoint } from '../types/biomech';

export const KPH_PER_MPH = 1.609344;

export function kphToMph(kph: number): number {
  return kph / KPH_PER_MPH;
}

export function mphToKph(mph: number): number {
  return mph * KPH_PER_MPH;
}

export function formatBallSpeedDual(kph: number | null | undefined, digits = 1): string {
  if (kph === null || kph === undefined || !Number.isFinite(kph)) return '—';
  const mph = kphToMph(kph);
  return `${kph.toFixed(digits)} km/h (${mph.toFixed(digits)} mph)`;
}

const RAW_CSV_JOINT_MAP: Record<string, number> = {
  l_shoulder: 11,
  r_shoulder: 12,
  l_elbow: 13,
  r_elbow: 14,
  l_wrist: 15,
  r_wrist: 16,
  l_hip: 23,
  r_hip: 24,
  l_pinky: 17,
  r_pinky: 18,
  l_index: 19,
  r_index: 20,
  l_ankle: 27,
  r_ankle: 28,
};

function resolveLandmarkFramePoints(
  landmarks: LandmarksRecord,
  frameIdx: number
): [number, number, number][] | undefined {
  if (frameIdx < 0) return undefined;
  if (landmarks.P && landmarks.P[frameIdx]) return landmarks.P[frameIdx];
  const direct = landmarks.frames[frameIdx];
  if (direct && direct.i === frameIdx) return direct.p;
  return landmarks.frames.find((f) => f.i === frameIdx)?.p;
}

export function applyLandmarksToRawCsv(
  rawCsv: string,
  landmarks: LandmarksRecord
): string {
  if (!rawCsv || !rawCsv.trim()) return rawCsv;
  const lines = rawCsv.trim().split(/\r?\n/);
  if (lines.length <= 1) return rawCsv;

  const headers = lines[0].split(',').map((h) => h.trim());
  const frameColIdx = headers.indexOf('frame');
  if (frameColIdx < 0) return rawCsv;

  const jointColIndices = Object.entries(RAW_CSV_JOINT_MAP).map(([name, jointIdx]) => ({
    jointIdx,
    xCol: headers.indexOf(`${name}_x`),
    yCol: headers.indexOf(`${name}_y`),
    vCol: headers.indexOf(`${name}_v`),
  }));

  const updatedLines: string[] = [lines[0]];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const cols = line.split(',');
    const frameIdx = parseInt(cols[frameColIdx], 10);
    const pts = Number.isFinite(frameIdx)
      ? resolveLandmarkFramePoints(landmarks, frameIdx)
      : undefined;

    if (pts) {
      for (const spec of jointColIndices) {
        const pt = pts[spec.jointIdx];
        if (!pt) continue;
        if (spec.xCol >= 0 && Number.isFinite(pt[0])) {
          cols[spec.xCol] = pt[0].toFixed(6);
        }
        if (spec.yCol >= 0 && Number.isFinite(pt[1])) {
          cols[spec.yCol] = pt[1].toFixed(6);
        }
        if (spec.vCol >= 0 && Number.isFinite(pt[2])) {
          cols[spec.vCol] = pt[2].toFixed(4);
        }
      }
    }
    updatedLines.push(cols.join(','));
  }

  return updatedLines.join('\n');
}

export function buildPyodideFramesFromLandmarks(
  rawCsv: string,
  landmarks: LandmarksRecord
): { i: number; t: number; lm: number[][] }[] {
  if (!rawCsv || !rawCsv.trim()) return [];
  const lines = rawCsv.trim().split(/\r?\n/);
  if (lines.length <= 1) return [];

  const headers = lines[0].split(',').map((h) => h.trim());
  const frameColIdx = headers.indexOf('frame');
  const tColIdx = headers.indexOf('t_ms');
  if (frameColIdx < 0 || tColIdx < 0) return [];

  const jointSpecs = Object.entries(RAW_CSV_JOINT_MAP).map(([name, jointIdx]) => ({
    jointIdx,
    xCol: headers.indexOf(`${name}_x`),
    yCol: headers.indexOf(`${name}_y`),
    zCol: headers.indexOf(`${name}_z`),
    vCol: headers.indexOf(`${name}_v`),
  }));

  const frames: { i: number; t: number; lm: number[][] }[] = [];
  for (let r = 1; r < lines.length; r++) {
    const line = lines[r];
    if (!line.trim()) continue;
    const cols = line.split(',');
    const frameIdx = parseInt(cols[frameColIdx], 10);
    const tMs = parseFloat(cols[tColIdx]);
    if (!Number.isFinite(frameIdx) || !Number.isFinite(tMs)) continue;

    const pts = resolveLandmarkFramePoints(landmarks, frameIdx);
    const zArr = landmarks.Z?.[frameIdx];
    const lm: number[][] = Array.from({ length: 33 }, (_, jIdx) => {
      const pt = pts?.[jIdx];
      const z = zArr && Number.isFinite(zArr[jIdx]) ? zArr[jIdx] : 0;
      return pt ? [pt[0], pt[1], z, pt[2]] : [0, 0, z, 0];
    });

    for (const spec of jointSpecs) {
      const pt = pts?.[spec.jointIdx];
      const csvX = spec.xCol >= 0 ? parseFloat(cols[spec.xCol]) : NaN;
      const csvY = spec.yCol >= 0 ? parseFloat(cols[spec.yCol]) : NaN;
      const csvZ = spec.zCol >= 0 ? parseFloat(cols[spec.zCol]) : NaN;
      const csvV = spec.vCol >= 0 ? parseFloat(cols[spec.vCol]) : NaN;
      const x = pt && Number.isFinite(pt[0]) ? pt[0] : Number.isFinite(csvX) ? csvX : 0;
      const y = pt && Number.isFinite(pt[1]) ? pt[1] : Number.isFinite(csvY) ? csvY : 0;
      const z = Number.isFinite(csvZ)
        ? csvZ
        : zArr && Number.isFinite(zArr[spec.jointIdx])
          ? zArr[spec.jointIdx]
          : 0;
      const v = pt && Number.isFinite(pt[2]) ? pt[2] : Number.isFinite(csvV) ? csvV : 0;
      lm[spec.jointIdx] = [x, y, z, v];
    }

    frames.push({ i: frameIdx, t: tMs, lm });
  }

  return frames;
}

export function parseDynamicsCsvToTimeSeries(
  dynCsv: string | undefined,
  brMs: number
): TimeSeriesPoint[] {
  if (!dynCsv) return [];
  const lines = dynCsv.trim().split('\n');
  if (lines.length <= 1) return [];

  const headers = lines[0].split(',').map((h) => h.trim());
  const idx = (name: string) => headers.indexOf(name);
  const tIdx = idx('t_ms');
  const winIdx = idx('in_FC_BR_window');
  const speedIdx = idx('hand_speed_m_s');
  const forceIdx = idx('elbow_medial_force_N');
  const axialIdx = idx('elbow_axial_force_N');
  const torqueIdx = idx('elbow_varus_torque_Nm');
  const flexTorqueIdx = idx('elbow_flexion_torque_Nm');
  const omegaIdx = idx('forearm_omega_rad_s');
  const powerIdx = idx('elbow_power_joint_W');
  const abdIdx = idx('shoulder_abduction_deg');
  const flexIdx = idx('elbow_flexion_deg');
  const sepIdx = idx('hip_shoulder_sep_deg');
  const phaseIdx = idx('phase');

  const numOrNull = (cols: string[], colIndex: number): number | null => {
    if (colIndex < 0) return null;
    const raw = cols[colIndex];
    if (raw === undefined || raw === '') return null;
    const v = parseFloat(raw);
    return Number.isFinite(v) ? v : null;
  };

  const ptsList: TimeSeriesPoint[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const t = parseFloat(cols[tIdx]);
    if (!Number.isFinite(t)) continue;
    ptsList.push({
      t_ms: t,
      tau_ms: t - brMs,
      in_FC_BR_window: parseInt(cols[winIdx] || '0', 10),
      hand_speed_m_s: numOrNull(cols, speedIdx) ?? 0,
      elbow_medial_force_N: numOrNull(cols, forceIdx),
      elbow_axial_force_N: numOrNull(cols, axialIdx),
      elbow_varus_torque_Nm: numOrNull(cols, torqueIdx),
      elbow_flexion_torque_Nm: numOrNull(cols, flexTorqueIdx),
      forearm_omega_rad_s: numOrNull(cols, omegaIdx),
      elbow_power_joint_W: numOrNull(cols, powerIdx),
      shoulder_abduction_deg: numOrNull(cols, abdIdx),
      elbow_flexion_deg: numOrNull(cols, flexIdx),
      hip_shoulder_sep_deg: numOrNull(cols, sepIdx),
      phase: parseInt(cols[phaseIdx] || '0', 10),
    });
  }
  return ptsList;
}
