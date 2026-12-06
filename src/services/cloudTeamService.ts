import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  db,
  firebaseAuth,
  firebaseConfig,
  handleFirestoreError,
  OperationType,
} from './firebaseClient';
import {
  DynamicsMetrics,
  LandmarksRecord,
  PitchType,
  RiskLevel,
  SessionMeta,
  ViewerFrame,
} from '../types/biomech';

export interface CloudSyncRuleCheckItem {
  id: string;
  label: string;
  category: 'auth' | 'path' | 'team' | 'schema' | 'pose';
  passed: boolean;
  detail: string;
}

export interface CloudSyncLiveProbeResult {
  probedAt: string;
  authUid: string | null;
  authEmail: string | null;
  emailVerified: boolean;
  providerIds: string[];
  projectId: string;
  databaseId: string;
  teamCode: string;
  teamPath: string;
  teamSource: 'server' | 'cache' | 'none' | 'error';
  teamExistsOnServer: boolean | null;
  teamName?: string;
  teamCoachUid?: string;
  teamProbeError?: string;
  recordId: string;
  recordPath: string;
  recordSource: 'server' | 'cache' | 'none' | 'error';
  recordExistsOnServer: boolean | null;
  recordExistingAthleteUid?: string;
  recordExistingTeamCode?: string;
  recordExistingCoachUid?: string;
  recordProbeError?: string;
}

export interface CloudSyncDiagnostics {
  capturedAt: string;
  rawErrorMessage: string;
  isPermissionError: boolean;
  writeMode: 'create' | 'update';
  originalRecordId: string;
  targetRecordId: string;
  targetPath: string;
  teamCode: string;
  payloadCoachUid: string;
  payloadAthleteUid: string;
  sameCoachAndAthlete: boolean;
  duplicateCheckStatus:
    | 'not_exists_new_create'
    | 'exists_own_update'
    | 'rotated_due_to_mismatch_or_conflict'
    | 'forced_new_id'
    | 'probe_failed_rotated';
  duplicateCheckDetail: string;
  hasPosePacket: boolean;
  poseSkippedByRequest: boolean;
  poseFrames: number;
  payloadBytesApprox: number;
  rulesChecks: CloudSyncRuleCheckItem[];
  liveProbe: CloudSyncLiveProbeResult;
}

export type CloudSyncDiagnosticError = Error & {
  diagnostics?: CloudSyncDiagnostics;
};

export interface CloudTeam {
  team_code: string;
  team_name: string;
  coach_uid: string;
  coach_name: string;
  created_at?: unknown;
  created_at_iso?: string;
}

export interface CloudPosePacket {
  format: 'pm_pose_v1';
  fps: number;
  orig_fps: number;
  width: number;
  height: number;
  height_cm: number;
  weight_kg: number;
  upper_arm_cm?: number;
  forearm_cm?: number;
  age?: number;
  n_frames: number;
  fc_ms: number;
  mer_ms: number;
  br_ms: number;
  calibration_factor: number;
  t_ms_list: number[];
  frame_rows: string[];
}

export interface CloudPitchRecord {
  record_id: string;
  team_code: string;
  coach_uid: string;
  athlete_uid: string;
  pitcher_name: string;
  handedness: 'R' | 'L';
  pitch_type?: string;
  camera_role?: string;
  ball_speed_kph?: number;
  peak_elbow_varus_torque_Nm?: number;
  peak_elbow_medial_force_N?: number;
  peak_hand_speed_m_s?: number;
  stride_pct_height?: number;
  hip_shoulder_sep_at_mer_deg?: number;
  shoulder_abduction_at_fc_deg?: number;
  dynamic_mer_deg?: number;
  overall: RiskLevel;
  flagged: string[];
  flagged_summaries: string[];
  analyzed_at: string;
  pose_packet?: CloudPosePacket;
  created_at?: unknown;
}

const TEAM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function normalizeTeamCode(raw?: string): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export function isValidTeamCodeFormat(code: string): boolean {
  return /^[A-Z0-9]{6}$/.test(code);
}

function randomCode6(): string {
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((v) => TEAM_CODE_ALPHABET[v % TEAM_CODE_ALPHABET.length])
    .join('');
}

function sanitizeRecordId(rawSid: string): string {
  const cleaned = rawSid.replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned.length >= 6 && cleaned.length <= 64) {
    return cleaned;
  }
  return `rec_${Date.now().toString(36)}_${randomCode6()}`.slice(0, 64);
}

function timestampToIso(ts: unknown): string | undefined {
  if (!ts) return undefined;
  if (typeof ts === 'string') return ts;
  if (typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toISOString();
  }
  return undefined;
}

function requireVerifiedCloudUser() {
  const user = firebaseAuth.currentUser;
  if (!user) {
    throw new Error('請先連結 Google 帳號以使用雲端球隊同步功能');
  }
  if (!user.emailVerified) {
    throw new Error('您的 Google 帳號尚未通過電子郵件驗證');
  }
  return user;
}

export interface VerifyTeamDetailedResult {
  team: CloudTeam | null;
  source: 'server' | 'cache' | 'none';
  serverError?: string;
}

export async function verifyTeamCodeDetailed(rawCode: string): Promise<VerifyTeamDetailedResult> {
  requireVerifiedCloudUser();
  const code = normalizeTeamCode(rawCode);
  if (!isValidTeamCodeFormat(code)) {
    return { team: null, source: 'none' };
  }

  const path = `teams/${code}`;
  let serverError: string | undefined;
  let source: 'server' | 'cache' | 'none' = 'server';
  try {
    let snap;
    try {
      snap = await getDocFromServer(doc(db, 'teams', code));
    } catch (srvErr) {
      serverError = srvErr instanceof Error ? srvErr.message : String(srvErr);
      source = 'cache';
      snap = await getDoc(doc(db, 'teams', code));
    }
    if (!snap.exists()) {
      return { team: null, source: 'none', serverError };
    }
    const data = snap.data() as CloudTeam;
    return {
      team: {
        ...data,
        created_at_iso: timestampToIso(data.created_at),
      },
      source,
      serverError,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function verifyTeamCode(rawCode: string): Promise<CloudTeam | null> {
  const res = await verifyTeamCodeDetailed(rawCode);
  return res.team;
}

export async function generateUniqueTeamCode(): Promise<string> {
  requireVerifiedCloudUser();
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = randomCode6();
    const path = `teams/${candidate}`;
    try {
      const snap = await getDoc(doc(db, 'teams', candidate));
      if (!snap.exists()) {
        return candidate;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, path);
    }
  }
  throw new Error('生成球隊邀請碼失敗，請稍後再試');
}

export async function createTeam(teamName: string): Promise<CloudTeam> {
  const user = requireVerifiedCloudUser();
  const cleanName = teamName.trim().slice(0, 80);
  if (!cleanName) {
    throw new Error('請輸入球隊名稱');
  }

  const code = await generateUniqueTeamCode();
  const coachName = (user.displayName || user.email?.split('@')[0] || 'Coach')
    .trim()
    .slice(0, 60);

  const payload = {
    team_code: code,
    team_name: cleanName,
    coach_uid: user.uid,
    coach_name: coachName || 'Coach',
    created_at: serverTimestamp(),
  };

  const path = `teams/${code}`;
  try {
    await setDoc(doc(db, 'teams', code), payload);
    return {
      ...payload,
      created_at_iso: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listMyCoachTeams(): Promise<CloudTeam[]> {
  const user = requireVerifiedCloudUser();
  const path = 'teams';
  try {
    const q = query(collection(db, 'teams'), where('coach_uid', '==', user.uid));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as CloudTeam;
        return {
          ...data,
          created_at_iso: timestampToIso(data.created_at),
        };
      })
      .sort((a, b) => (b.created_at_iso || '').localeCompare(a.created_at_iso || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

const LEVEL_ZH: Record<RiskLevel, string> = {
  high: '高風險',
  alert: '示警',
  watch: '注意',
  normal: '正常',
  info: '參考',
  'n/a': '未評估',
};

const PACKET_JOINTS: { idx: number; csvName?: string }[] = [
  { idx: 0 },
  { idx: 11, csvName: 'l_shoulder' },
  { idx: 12, csvName: 'r_shoulder' },
  { idx: 13, csvName: 'l_elbow' },
  { idx: 14, csvName: 'r_elbow' },
  { idx: 15, csvName: 'l_wrist' },
  { idx: 16, csvName: 'r_wrist' },
  { idx: 17, csvName: 'l_pinky' },
  { idx: 18, csvName: 'r_pinky' },
  { idx: 19, csvName: 'l_index' },
  { idx: 20, csvName: 'r_index' },
  { idx: 23, csvName: 'l_hip' },
  { idx: 24, csvName: 'r_hip' },
  { idx: 25 },
  { idx: 26 },
  { idx: 27, csvName: 'l_ankle' },
  { idx: 28, csvName: 'r_ankle' },
];

const CORE_CSV_JOINTS = [
  'l_shoulder',
  'r_shoulder',
  'l_elbow',
  'r_elbow',
  'l_wrist',
  'r_wrist',
  'l_hip',
  'r_hip',
  'l_pinky',
  'r_pinky',
  'l_index',
  'r_index',
  'l_ankle',
  'r_ankle',
] as const;

const MAX_CLOUD_POSE_FRAMES = 180;

function fmtCoord(v: number, digits: number): string {
  if (!Number.isFinite(v)) return '0';
  const rounded = Number(v.toFixed(digits));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function buildCloudPosePacket(params: {
  meta: SessionMeta;
  metrics: DynamicsMetrics;
  landmarks?: LandmarksRecord | null;
  rawCsv?: string;
  calibrationFactor?: number;
}): CloudPosePacket | undefined {
  const { meta, metrics, landmarks, rawCsv, calibrationFactor = 1.0 } = params;

  const tMsList: number[] = [];
  const frameRows: string[] = [];

  // 優先使用完整 raw_csv（含精確 t_ms 與 3D 座標），若本機暫存缺少 raw_csv 則直接從記憶體 landmarks 重建 17 關節封包
  let builtFromCsv = false;
  if (rawCsv && rawCsv.trim().length > 0) {
    const lines = rawCsv.trim().split('\n');
    if (lines.length >= 16) {
      const headers = lines[0].split(',').map((h) => h.trim());
      const hIdx = new Map<string, number>();
      headers.forEach((h, i) => hIdx.set(h, i));

      const frameCol = hIdx.get('frame');
      const tCol = hIdx.get('t_ms');
      if (frameCol !== undefined && tCol !== undefined) {
        interface ParsedCsvRow {
          frameIdx: number;
          tMs: number;
          cols: string[];
        }
        const parsedRows: ParsedCsvRow[] = [];
        for (let i = 1; i < lines.length; i++) {
          const cols = lines[i].split(',');
          const fIdx = parseInt(cols[frameCol] || '', 10);
          const tMs = parseFloat(cols[tCol] || '');
          if (!Number.isFinite(fIdx) || !Number.isFinite(tMs)) continue;
          parsedRows.push({ frameIdx: fIdx, tMs, cols });
        }

        if (parsedRows.length >= 15) {
          const viewerMap = new Map<number, [number, number, number][]>();
          if (landmarks?.frames) {
            for (const vf of landmarks.frames) {
              viewerMap.set(vf.i, vf.p);
            }
          }

          const total = parsedRows.length;
          const sampleIndices: number[] = [];
          if (total <= MAX_CLOUD_POSE_FRAMES) {
            for (let i = 0; i < total; i++) sampleIndices.push(i);
          } else {
            for (let k = 0; k < MAX_CLOUD_POSE_FRAMES; k++) {
              const idx = Math.min(
                total - 1,
                Math.round((k * (total - 1)) / (MAX_CLOUD_POSE_FRAMES - 1))
              );
              if (sampleIndices.length === 0 || sampleIndices[sampleIndices.length - 1] !== idx) {
                sampleIndices.push(idx);
              }
            }
          }

          if (sampleIndices.length >= 15) {
            let rowOverflow = false;
            for (const rIdx of sampleIndices) {
              const row = parsedRows[rIdx];
              const vp = landmarks?.P?.[row.frameIdx] || viewerMap.get(row.frameIdx);
              const jointTokens: string[] = [];

              for (const jSpec of PACKET_JOINTS) {
                let x = 0;
                let y = 0;
                let z = 0;
                let v = 0;
                if (jSpec.csvName) {
                  const cx = hIdx.get(`${jSpec.csvName}_x`);
                  const cy = hIdx.get(`${jSpec.csvName}_y`);
                  const cz = hIdx.get(`${jSpec.csvName}_z`);
                  const cv = hIdx.get(`${jSpec.csvName}_v`);
                  x = cx !== undefined ? parseFloat(row.cols[cx] || '0') : 0;
                  y = cy !== undefined ? parseFloat(row.cols[cy] || '0') : 0;
                  z = cz !== undefined ? parseFloat(row.cols[cz] || '0') : 0;
                  v = cv !== undefined ? parseFloat(row.cols[cv] || '0') : 0;
                } else if (vp && vp[jSpec.idx]) {
                  x = vp[jSpec.idx][0];
                  y = vp[jSpec.idx][1];
                  v = vp[jSpec.idx][2];
                }

                jointTokens.push(
                  `${fmtCoord(x, 4)},${fmtCoord(y, 4)},${fmtCoord(z, 3)},${fmtCoord(v, 2)}`
                );
              }

              const rowStr = jointTokens.join(';');
              if (rowStr.length > 700) {
                rowOverflow = true;
                break;
              }
              tMsList.push(Number(Math.max(0, row.tMs).toFixed(2)));
              frameRows.push(rowStr);
            }
            if (!rowOverflow && frameRows.length >= 15) {
              builtFromCsv = true;
            } else {
              tMsList.length = 0;
              frameRows.length = 0;
            }
          }
        }
      }
    }
  }

  if (!builtFromCsv && landmarks) {
    const frameMap = new Map<number, [number, number, number][]>();
    if (landmarks.frames) {
      for (const vf of landmarks.frames) {
        frameMap.set(vf.i, vf.p);
      }
    }
    const denseCount = Math.max(
      landmarks.P?.length || 0,
      landmarks.frames?.length || 0,
      landmarks.pts?.length || 0
    );
    const validIndices: number[] = [];
    for (let i = 0; i < denseCount; i++) {
      const pArr = landmarks.P?.[i] || frameMap.get(i);
      if (pArr && pArr.length >= 29) {
        validIndices.push(i);
      }
    }
    if (validIndices.length < 15) return undefined;

    const total = validIndices.length;
    const samplePos: number[] = [];
    if (total <= MAX_CLOUD_POSE_FRAMES) {
      for (let i = 0; i < total; i++) samplePos.push(validIndices[i]);
    } else {
      for (let k = 0; k < MAX_CLOUD_POSE_FRAMES; k++) {
        const pick = Math.min(
          total - 1,
          Math.round((k * (total - 1)) / (MAX_CLOUD_POSE_FRAMES - 1))
        );
        const fIdx = validIndices[pick];
        if (samplePos.length === 0 || samplePos[samplePos.length - 1] !== fIdx) {
          samplePos.push(fIdx);
        }
      }
    }
    if (samplePos.length < 15) return undefined;

    const lmFps = Number(landmarks.capture_fps || landmarks.video_fps || meta.fps || 60);
    const safeLmFps = Number.isFinite(lmFps) && lmFps > 0 ? lmFps : 60;
    for (const fIdx of samplePos) {
      const pArr = landmarks.P?.[fIdx] || frameMap.get(fIdx)!;
      const zArr = landmarks.Z?.[fIdx];
      const rawSec = landmarks.pts?.[fIdx];
      const tMs = Number.isFinite(rawSec) ? rawSec * 1000 : (fIdx / safeLmFps) * 1000;
      const jointTokens: string[] = [];
      for (const jSpec of PACKET_JOINTS) {
        const pt = pArr[jSpec.idx];
        const x = pt ? pt[0] : 0;
        const y = pt ? pt[1] : 0;
        const z = zArr && Number.isFinite(zArr[jSpec.idx]) ? zArr[jSpec.idx] : 0;
        const v = pt ? pt[2] : 0;
        jointTokens.push(
          `${fmtCoord(x, 4)},${fmtCoord(y, 4)},${fmtCoord(z, 3)},${fmtCoord(v, 2)}`
        );
      }
      const rowStr = jointTokens.join(';');
      if (rowStr.length > 700) return undefined;
      tMsList.push(Number(Math.max(0, tMs).toFixed(2)));
      frameRows.push(rowStr);
    }
  }

  if (frameRows.length < 15) return undefined;

  const origFpsRaw = Number(meta.fps || landmarks?.capture_fps || 240);
  const origFps = Number.isFinite(origFpsRaw) ? Math.min(1000, Math.max(15, origFpsRaw)) : 240;
  const spanSecRaw = (tMsList[tMsList.length - 1] - tMsList[0]) / 1000;
  const spanSec = Number.isFinite(spanSecRaw) ? Math.max(0.05, spanSecRaw) : Math.max(0.05, frameRows.length / origFps);
  const effFpsRaw = (tMsList.length - 1) / spanSec;
  const effFps = Number.isFinite(effFpsRaw)
    ? Number(Math.min(1000, Math.max(15, effFpsRaw)).toFixed(2))
    : 60;

  const hRaw = Number(meta.height_cm || 180);
  const wRaw = Number(meta.weight_kg || 80);
  const heightCm = Number.isFinite(hRaw) ? Math.min(260, Math.max(80, hRaw)) : 180;
  const weightKg = Number.isFinite(wRaw) ? Math.min(220, Math.max(20, wRaw)) : 80;

  const widthRaw = Math.round(meta.width || landmarks?.width || 1280);
  const heightRaw = Math.round(meta.height || landmarks?.height || 720);
  const safeFc = Number.isFinite(metrics.events?.fc_ms) ? Math.max(0, metrics.events!.fc_ms) : 0;
  const safeMer = Number.isFinite(metrics.events?.mer_ms) ? Math.max(0, metrics.events!.mer_ms) : 0;
  const safeBr = Number.isFinite(metrics.events?.br_ms) ? Math.max(0, metrics.events!.br_ms) : 0;
  const safeCal = Number.isFinite(calibrationFactor)
    ? Math.min(4, Math.max(0.25, calibrationFactor))
    : 1.0;

  const nFrames = Math.trunc(frameRows.length);
  if (nFrames < 15 || nFrames > MAX_CLOUD_POSE_FRAMES || tMsList.length !== nFrames) {
    return undefined;
  }

  const pkt: CloudPosePacket = {
    format: 'pm_pose_v1',
    fps: effFps,
    orig_fps: origFps,
    width: Number.isFinite(widthRaw) ? Math.min(8192, Math.max(120, widthRaw)) : 1280,
    height: Number.isFinite(heightRaw) ? Math.min(8192, Math.max(120, heightRaw)) : 720,
    height_cm: heightCm,
    weight_kg: weightKg,
    n_frames: nFrames,
    fc_ms: Number(safeFc.toFixed(2)),
    mer_ms: Number(safeMer.toFixed(2)),
    br_ms: Number(safeBr.toFixed(2)),
    calibration_factor: Number(safeCal.toFixed(3)),
    t_ms_list: tMsList,
    frame_rows: frameRows,
  };

  if (typeof meta.upper_arm_cm === 'number' && Number.isFinite(meta.upper_arm_cm) && meta.upper_arm_cm > 0) {
    pkt.upper_arm_cm = Number(meta.upper_arm_cm.toFixed(1));
  }
  if (typeof meta.forearm_cm === 'number' && Number.isFinite(meta.forearm_cm) && meta.forearm_cm > 0) {
    pkt.forearm_cm = Number(meta.forearm_cm.toFixed(1));
  }
  if (typeof meta.age === 'number' && Number.isFinite(meta.age) && meta.age > 0) {
    pkt.age = Math.round(meta.age);
  }

  return pkt;
}

export interface ReconstructedCoachSession {
  landmarks: LandmarksRecord;
  meta: SessionMeta;
  rawCsv: string;
  initialEvents: { fc_ms: number; mer_ms: number; br_ms: number };
  calibrationFactor: number;
}

export function reconstructCoachDataFromRecord(
  record: CloudPitchRecord
): ReconstructedCoachSession | null {
  const pkt = record.pose_packet;
  if (!pkt || pkt.format !== 'pm_pose_v1' || pkt.frame_rows.length < 15) {
    return null;
  }

  const csvCols: string[] = ['frame', 't_ms'];
  for (const jName of CORE_CSV_JOINTS) {
    csvCols.push(`${jName}_x`, `${jName}_y`, `${jName}_z`, `${jName}_v`);
  }
  const csvLines: string[] = [csvCols.join(',')];

  const frames: ViewerFrame[] = [];
  const denseP: [number, number, number][][] = [];
  const denseZ: number[][] = [];
  const pts: number[] = [];

  for (let k = 0; k < pkt.frame_rows.length; k++) {
    const tMs = pkt.t_ms_list[k] ?? (k / pkt.fps) * 1000;
    pts.push(Number((tMs / 1000).toFixed(5)));

    const jointTokens = pkt.frame_rows[k].split(';');
    const pArr: [number, number, number][] = Array.from({ length: 33 }, () => [0, 0, 0]);
    const zArr: number[] = new Array(33).fill(0);
    const jointDataMap = new Map<string, [number, number, number, number]>();

    for (let j = 0; j < PACKET_JOINTS.length; j++) {
      const spec = PACKET_JOINTS[j];
      const parts = (jointTokens[j] || '').split(',');
      const x = parseFloat(parts[0] || '0') || 0;
      const y = parseFloat(parts[1] || '0') || 0;
      const z = parseFloat(parts[2] || '0') || 0;
      const v = parseFloat(parts[3] || '0') || 0;
      pArr[spec.idx] = [x, y, v];
      zArr[spec.idx] = z;
      if (spec.csvName) {
        jointDataMap.set(spec.csvName, [x, y, z, v]);
      }
    }

    frames.push({ i: k, p: pArr });
    denseP.push(pArr);
    denseZ.push(zArr);

    const rowVals: (string | number)[] = [k, tMs];
    for (const jName of CORE_CSV_JOINTS) {
      const val = jointDataMap.get(jName) || [0, 0, 0, 0];
      rowVals.push(val[0], val[1], val[2], val[3]);
    }
    csvLines.push(rowVals.join(','));
  }

  const landmarks: LandmarksRecord = {
    video_fps: pkt.fps,
    capture_fps: pkt.fps,
    width: pkt.width,
    height: pkt.height,
    n_frames: frames.length,
    pts,
    handedness: record.handedness,
    frames,
    P: denseP,
    Z: denseZ,
  };

  const meta: SessionMeta = {
    sid: record.record_id,
    pitcher_name: record.pitcher_name,
    handedness: record.handedness,
    height_cm: pkt.height_cm,
    weight_kg: pkt.weight_kg,
    upper_arm_cm: pkt.upper_arm_cm,
    forearm_cm: pkt.forearm_cm,
    age: pkt.age,
    camera_role: record.camera_role || 'Camera B side',
    fps: pkt.fps,
    video_fps: pkt.fps,
    width: pkt.width,
    height: pkt.height,
    pitch_type: (record.pitch_type as PitchType) || undefined,
    ball_speed_kph: record.ball_speed_kph,
    team_code: record.team_code,
    created_at: record.analyzed_at,
  };

  return {
    landmarks,
    meta,
    rawCsv: csvLines.join('\n'),
    initialEvents: {
      fc_ms: pkt.fc_ms,
      mer_ms: pkt.mer_ms,
      br_ms: pkt.br_ms,
    },
    calibrationFactor: pkt.calibration_factor,
  };
}

export async function runLiveCloudSyncDiagnostics(params: {
  teamCode?: string;
  recordId?: string;
}): Promise<CloudSyncLiveProbeResult> {
  const user = firebaseAuth.currentUser;
  const code = normalizeTeamCode(params.teamCode);
  const recId = sanitizeRecordId(params.recordId || 'probe_unknown');
  const teamPath = code ? `teams/${code}` : 'teams/(未設定)';
  const recordPath = `records/${recId}`;

  const result: CloudSyncLiveProbeResult = {
    probedAt: new Date().toISOString(),
    authUid: user?.uid ?? null,
    authEmail: user?.email ?? null,
    emailVerified: Boolean(user?.emailVerified),
    providerIds: user?.providerData?.map((p) => p.providerId).filter(Boolean) || [],
    projectId: firebaseConfig.projectId,
    databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
    teamCode: code,
    teamPath,
    teamSource: 'none',
    teamExistsOnServer: null,
    recordId: recId,
    recordPath,
    recordSource: 'none',
    recordExistsOnServer: null,
  };

  if (!user) {
    result.teamProbeError = '尚未連結 Firebase Google 帳號';
    result.recordProbeError = '尚未連結 Firebase Google 帳號';
    return result;
  }

  if (isValidTeamCodeFormat(code)) {
    try {
      const teamSnap = await getDocFromServer(doc(db, 'teams', code));
      result.teamSource = 'server';
      result.teamExistsOnServer = teamSnap.exists();
      if (teamSnap.exists()) {
        const tData = teamSnap.data() as CloudTeam;
        result.teamName = tData.team_name;
        result.teamCoachUid = tData.coach_uid;
      }
    } catch (srvErr) {
      result.teamProbeError = srvErr instanceof Error ? srvErr.message : String(srvErr);
      try {
        const cacheSnap = await getDoc(doc(db, 'teams', code));
        if (cacheSnap.exists()) {
          const tData = cacheSnap.data() as CloudTeam;
          result.teamSource = 'cache';
          result.teamName = tData.team_name;
          result.teamCoachUid = tData.coach_uid;
        } else {
          result.teamSource = 'error';
        }
      } catch {
        result.teamSource = 'error';
      }
    }
  } else {
    result.teamProbeError = '球隊代碼格式需為 6 碼英數字';
  }

  try {
    const recSnap = await getDocFromServer(doc(db, 'records', recId));
    result.recordSource = 'server';
    result.recordExistsOnServer = recSnap.exists();
    if (recSnap.exists()) {
      const rData = recSnap.data();
      result.recordExistingAthleteUid = typeof rData.athlete_uid === 'string' ? rData.athlete_uid : undefined;
      result.recordExistingTeamCode = typeof rData.team_code === 'string' ? rData.team_code : undefined;
      result.recordExistingCoachUid = typeof rData.coach_uid === 'string' ? rData.coach_uid : undefined;
    }
  } catch (recErr) {
    result.recordSource = 'error';
    result.recordProbeError = recErr instanceof Error ? recErr.message : String(recErr);
  }

  return result;
}

export async function syncPitchRecordToCloud(params: {
  teamCode: string;
  meta: SessionMeta;
  metrics: DynamicsMetrics;
  landmarks?: LandmarksRecord | null;
  rawCsv?: string;
  calibrationFactor?: number;
  forceNewRecordId?: boolean;
  skipPosePacket?: boolean;
  requirePosePacket?: boolean;
  allowPoseFallback?: boolean;
}): Promise<CloudPitchRecord> {
  const user = requireVerifiedCloudUser();
  const code = normalizeTeamCode(params.teamCode);
  if (!isValidTeamCodeFormat(code)) {
    throw new Error('球隊邀請碼格式需為英數字');
  }

  const teamCheck = await verifyTeamCodeDetailed(code);
  const team = teamCheck.team;
  if (!team) {
    throw new Error(`找不到球隊代碼「${code}」，請向教練確認代碼是否正確`);
  }

  const originalRecordId = sanitizeRecordId(params.meta.sid);
  let targetRecordId = params.forceNewRecordId
    ? `${originalRecordId}_${randomCode6()}`.slice(0, 64)
    : originalRecordId;
  const assessment = params.metrics.assessment;
  const overall: RiskLevel = assessment?.overall || 'n/a';

  const flagged = (assessment?.flagged || [])
    .filter((k) => typeof k === 'string' && k.length > 0)
    .map((k) => k.slice(0, 200))
    .slice(0, 20);

  const flaggedSummaries = (assessment?.items || [])
    .filter((item) => item.level === 'high' || item.level === 'alert' || item.level === 'watch')
    .slice(0, 20)
    .map((item) => {
      const valStr = item.value !== null && item.value !== undefined ? `${item.value}${item.unit ? ' ' + item.unit : ''}` : '—';
      const msg = `[${LEVEL_ZH[item.level]}] ${item.label}: ${valStr} (${item.rule})`;
      return msg.slice(0, 200);
    });

  const posePacket = params.skipPosePacket
    ? undefined
    : buildCloudPosePacket({
        meta: params.meta,
        metrics: params.metrics,
        landmarks: params.landmarks,
        rawCsv: params.rawCsv,
        calibrationFactor: params.calibrationFactor,
      });

  if (!params.skipPosePacket && params.requirePosePacket && !posePacket) {
    throw new Error(
      '無法建立完整骨架重現封包（需至少 15 幀有效骨架座標）；若只需上傳指標請改選「僅送摘要」。'
    );
  }

  const buildPayload = (recId: string, createdAtValue: unknown): Record<string, unknown> => {
    const p: Record<string, unknown> = {
      record_id: recId,
      team_code: code,
      coach_uid: team.coach_uid,
      athlete_uid: user.uid,
      pitcher_name: (params.meta.pitcher_name || '選手').trim().slice(0, 60) || '選手',
      handedness: params.meta.handedness === 'L' ? 'L' : 'R',
      overall,
      flagged,
      flagged_summaries: flaggedSummaries,
      analyzed_at: (params.meta.created_at || new Date().toISOString()).slice(0, 40),
      created_at: createdAtValue,
    };

    if (params.meta.pitch_type) {
      p.pitch_type = String(params.meta.pitch_type).slice(0, 32);
    }
    if (params.meta.camera_role) {
      p.camera_role = String(params.meta.camera_role).slice(0, 32);
    }

    const optionalNums: [string, number | null | undefined][] = [
      ['ball_speed_kph', params.meta.ball_speed_kph],
      ['peak_elbow_varus_torque_Nm', params.metrics.peak_elbow_varus_torque_Nm],
      ['peak_elbow_medial_force_N', params.metrics.peak_elbow_medial_force_N],
      ['peak_hand_speed_m_s', params.metrics.peak_hand_speed_m_s],
      ['stride_pct_height', params.metrics.kinematics?.stride_pct_height],
      ['hip_shoulder_sep_at_mer_deg', params.metrics.kinematics?.hip_shoulder_sep_at_mer_deg],
      ['shoulder_abduction_at_fc_deg', params.metrics.kinematics?.shoulder_abduction_at_fc_deg],
      ['dynamic_mer_deg', params.metrics.video_rom?.dynamic_mer_deg],
    ];

    for (const [k, v] of optionalNums) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        p[k] = Number(v.toFixed(2));
      }
    }

    if (posePacket) {
      p.pose_packet = posePacket;
    }

    return p;
  };

  let existingOwnData: Record<string, unknown> | null = null;
  let duplicateCheckStatus: CloudSyncDiagnostics['duplicateCheckStatus'] = params.forceNewRecordId
    ? 'forced_new_id'
    : 'not_exists_new_create';
  let duplicateCheckDetail = params.forceNewRecordId
    ? `已依除錯選項強制產生全新紀錄 ID (${targetRecordId})`
    : `伺服器不存在 records/${targetRecordId}，將以新建模式 (create) 寫入`;
  let recordProbeSource: 'server' | 'cache' | 'none' | 'error' = 'none';
  let recordExistsOnServer: boolean | null = null;
  let recordProbeError: string | undefined;
  let recordExistingAthleteUid: string | undefined;
  let recordExistingTeamCode: string | undefined;
  let recordExistingCoachUid: string | undefined;

  if (!params.forceNewRecordId) {
    try {
      let existingSnap;
      try {
        existingSnap = await getDocFromServer(doc(db, 'records', targetRecordId));
        recordProbeSource = 'server';
      } catch (srvErr) {
        recordProbeError = srvErr instanceof Error ? srvErr.message : String(srvErr);
        recordProbeSource = 'cache';
        existingSnap = await getDoc(doc(db, 'records', targetRecordId));
      }
      recordExistsOnServer = recordProbeSource === 'server' ? existingSnap.exists() : null;
      if (existingSnap.exists()) {
        const existingData = existingSnap.data();
        recordExistingAthleteUid = typeof existingData.athlete_uid === 'string' ? existingData.athlete_uid : undefined;
        recordExistingTeamCode = typeof existingData.team_code === 'string' ? existingData.team_code : undefined;
        recordExistingCoachUid = typeof existingData.coach_uid === 'string' ? existingData.coach_uid : undefined;
        if (
          existingData.athlete_uid === user.uid &&
          existingData.team_code === code &&
          existingData.coach_uid === team.coach_uid &&
          existingData.created_at
        ) {
          existingOwnData = existingData;
          duplicateCheckStatus = 'exists_own_update';
          duplicateCheckDetail = `伺服器已存在本人同球隊紀錄 records/${targetRecordId}，改採 updateDoc 僅更新允許欄位`;
        } else {
          const prevId = targetRecordId;
          targetRecordId = `${targetRecordId}_${randomCode6()}`.slice(0, 64);
          duplicateCheckStatus = 'rotated_due_to_mismatch_or_conflict';
          duplicateCheckDetail = `records/${prevId} 已存在但歸屬/球隊代碼不同 (athlete=${recordExistingAthleteUid}, team=${recordExistingTeamCode})，已自動換發新 ID：${targetRecordId}`;
        }
      }
    } catch (recProbeErr) {
      recordProbeSource = 'error';
      recordProbeError = recProbeErr instanceof Error ? recProbeErr.message : String(recProbeErr);
      const prevId = targetRecordId;
      targetRecordId = `${targetRecordId}_${randomCode6()}`.slice(0, 64);
      duplicateCheckStatus = 'probe_failed_rotated';
      duplicateCheckDetail = `讀取既有紀錄 records/${prevId} 權限受阻（可能屬其他帳號），已自動換發新 ID：${targetRecordId}`;
    }
  }

  const payload = buildPayload(
    targetRecordId,
    existingOwnData ? existingOwnData.created_at : serverTimestamp()
  );

  // 本地完整預檢 PosePacket 與記錄欄位是否完全符合 firestore.rules 規格
  const isFinNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  let poseCheckDetail = params.skipPosePacket
    ? '已於診斷測試模式中手動略過骨架封包'
    : '本次記錄無需附加骨架封包 (rawCsv 未提供或影格不足)';
  let posePassed = true;

  if (payload.pose_packet) {
    const pkt = payload.pose_packet as CloudPosePacket;
    const pktReqKeys = [
      'format', 'fps', 'orig_fps', 'width', 'height', 'height_cm', 'weight_kg',
      'n_frames', 'fc_ms', 'mer_ms', 'br_ms', 'calibration_factor', 't_ms_list', 'frame_rows',
    ];
    const pktAllowedKeys = new Set([...pktReqKeys, 'upper_arm_cm', 'forearm_cm', 'age']);
    const pktActualKeys = Object.keys(pkt);
    const pktHasAll = pktReqKeys.every((k) => k in pkt);
    const pktHasOnly = pktActualKeys.every((k) => pktAllowedKeys.has(k));

    const pktOk =
      pktHasAll &&
      pktHasOnly &&
      pkt.format === 'pm_pose_v1' &&
      isFinNum(pkt.fps) && pkt.fps > 0 && pkt.fps <= 1000 &&
      isFinNum(pkt.orig_fps) && pkt.orig_fps > 0 && pkt.orig_fps <= 1000 &&
      isFinNum(pkt.width) && pkt.width > 0 && pkt.width <= 8192 &&
      isFinNum(pkt.height) && pkt.height > 0 && pkt.height <= 8192 &&
      isFinNum(pkt.height_cm) && pkt.height_cm >= 80 && pkt.height_cm <= 260 &&
      isFinNum(pkt.weight_kg) && pkt.weight_kg >= 20 && pkt.weight_kg <= 220 &&
      (pkt.upper_arm_cm === undefined || isFinNum(pkt.upper_arm_cm)) &&
      (pkt.forearm_cm === undefined || isFinNum(pkt.forearm_cm)) &&
      (pkt.age === undefined || isFinNum(pkt.age)) &&
      isFinNum(pkt.n_frames) && pkt.n_frames >= 15 && pkt.n_frames <= 180 &&
      isFinNum(pkt.fc_ms) && pkt.fc_ms >= 0 &&
      isFinNum(pkt.mer_ms) && pkt.mer_ms >= 0 &&
      isFinNum(pkt.br_ms) && pkt.br_ms >= 0 &&
      isFinNum(pkt.calibration_factor) && pkt.calibration_factor >= 0.25 && pkt.calibration_factor <= 4.0 &&
      Array.isArray(pkt.t_ms_list) &&
      pkt.t_ms_list.length === pkt.n_frames &&
      pkt.t_ms_list.length >= 15 &&
      pkt.t_ms_list.length <= 180 &&
      pkt.t_ms_list.every(isFinNum) &&
      Array.isArray(pkt.frame_rows) &&
      pkt.frame_rows.length === pkt.n_frames &&
      pkt.frame_rows.length >= 15 &&
      pkt.frame_rows.length <= 180 &&
      pkt.frame_rows.every((r) => typeof r === 'string' && r.length <= 700);

    if (!pktOk) {
      posePassed = false;
      poseCheckDetail = 'pose_packet 未通過本地規則預檢，已略過骨架封包改僅同步摘要指標';
      console.warn(poseCheckDetail);
      delete payload.pose_packet;
    } else {
      posePassed = true;
      poseCheckDetail = `n_frames=${pkt.n_frames}, fps=${pkt.fps}, row0=${pkt.frame_rows[0]?.length ?? 0} chars (<=700), keys=${pktActualKeys.length}/17`;
    }
  }

  const reqRecordKeys = [
    'record_id', 'team_code', 'coach_uid', 'athlete_uid', 'pitcher_name',
    'handedness', 'overall', 'flagged', 'flagged_summaries', 'analyzed_at', 'created_at',
  ];
  const allowedRecordKeys = new Set([
    ...reqRecordKeys,
    'pitch_type', 'camera_role', 'ball_speed_kph', 'peak_elbow_varus_torque_Nm',
    'peak_elbow_medial_force_N', 'peak_hand_speed_m_s', 'stride_pct_height',
    'hip_shoulder_sep_at_mer_deg', 'shoulder_abduction_at_fc_deg', 'dynamic_mer_deg',
    'pose_packet',
  ]);
  const actualKeys = Object.keys(payload);
  const missingKeys = reqRecordKeys.filter((k) => !(k in payload));
  const extraKeys = actualKeys.filter((k) => !allowedRecordKeys.has(k));

  const optionalNumKeys = [
    'ball_speed_kph', 'peak_elbow_varus_torque_Nm', 'peak_elbow_medial_force_N',
    'peak_hand_speed_m_s', 'stride_pct_height', 'hip_shoulder_sep_at_mer_deg',
    'shoulder_abduction_at_fc_deg', 'dynamic_mer_deg',
  ] as const;
  const badOptionalNums = optionalNumKeys.filter(
    (k) => k in payload && !isFinNum(payload[k])
  );

  const flaggedOk =
    Array.isArray(payload.flagged) &&
    payload.flagged.length <= 20 &&
    (payload.flagged.length === 0 || (typeof payload.flagged[0] === 'string' && payload.flagged[0].length <= 200));
  const summariesOk =
    Array.isArray(payload.flagged_summaries) &&
    payload.flagged_summaries.length <= 20 &&
    (payload.flagged_summaries.length === 0 ||
      (typeof payload.flagged_summaries[0] === 'string' && payload.flagged_summaries[0].length <= 200));

  const pitchTypeOk =
    !('pitch_type' in payload) ||
    (typeof payload.pitch_type === 'string' && payload.pitch_type.length <= 32);
  const cameraRoleOk =
    !('camera_role' in payload) ||
    (typeof payload.camera_role === 'string' && payload.camera_role.length <= 32);

  const payloadBytesApprox = (() => {
    try {
      return new TextEncoder().encode(JSON.stringify(payload)).length;
    } catch {
      return 0;
    }
  })();

  const rulesChecks: CloudSyncRuleCheckItem[] = [
    {
      id: 'isVerifiedUser',
      label: 'Firebase 登入與信箱驗證 (isVerifiedUser)',
      category: 'auth',
      passed: Boolean(user?.uid && user.emailVerified),
      detail: `uid=${user.uid}, emailVerified=${String(user.emailVerified)}`,
    },
    {
      id: 'recordId',
      label: '文件路徑與 record_id 一致性 (isValidId)',
      category: 'path',
      passed:
        /^[a-zA-Z0-9_-]{6,64}$/.test(String(payload.record_id)) &&
        payload.record_id === targetRecordId,
      detail: `records/${targetRecordId} (len=${targetRecordId.length})`,
    },
    {
      id: 'teamServer',
      label: '球隊代碼伺服器存在檢查 (teams/{teamCode})',
      category: 'team',
      passed: /^[A-Z0-9]{6}$/.test(code) && teamCheck.source === 'server' && Boolean(team.coach_uid),
      detail: `code=${code}, source=${teamCheck.source}, team="${team.team_name}"${teamCheck.serverError ? `, err=${teamCheck.serverError}` : ''}`,
    },
    {
      id: 'coachMatch',
      label: '教練 UID 關聯比對 (isLinkedToTeam)',
      category: 'team',
      passed:
        /^[a-zA-Z0-9_-]{1,128}$/.test(String(payload.coach_uid || '')) &&
        payload.coach_uid === team.coach_uid,
      detail: `payload.coach_uid=${String(payload.coach_uid)} vs team.coach_uid=${team.coach_uid}${user.uid === team.coach_uid ? ' (目前以教練本人帳號同步測試)' : ''}`,
    },
    {
      id: 'athleteUid',
      label: '上傳者身分鎖定 (athlete_uid == auth.uid)',
      category: 'auth',
      passed:
        /^[a-zA-Z0-9_-]{1,128}$/.test(String(payload.athlete_uid || '')) &&
        payload.athlete_uid === user.uid,
      detail: `athlete_uid=${String(payload.athlete_uid)}`,
    },
    {
      id: 'recordKeys',
      label: '欄位集合白名單 (hasAll 11 & hasOnly 22)',
      category: 'schema',
      passed: missingKeys.length === 0 && extraKeys.length === 0,
      detail:
        missingKeys.length === 0 && extraKeys.length === 0
          ? `共 ${actualKeys.length} 個合法欄位`
          : `missing=[${missingKeys.join(',')}], extra=[${extraKeys.join(',')}]`,
    },
    {
      id: 'coreStrings',
      label: '選手姓名 / 投球手 / 風險分級 / 時間字串邊界',
      category: 'schema',
      passed:
        typeof payload.pitcher_name === 'string' &&
        payload.pitcher_name.length >= 1 &&
        payload.pitcher_name.length <= 60 &&
        (payload.handedness === 'R' || payload.handedness === 'L') &&
        ['normal', 'watch', 'alert', 'high', 'info', 'n/a'].includes(String(payload.overall)) &&
        typeof payload.analyzed_at === 'string' &&
        payload.analyzed_at.length >= 1 &&
        payload.analyzed_at.length <= 40 &&
        pitchTypeOk &&
        cameraRoleOk,
      detail: `name="${String(payload.pitcher_name)}" (${String(payload.pitcher_name).length}字), hand=${String(payload.handedness)}, overall=${String(payload.overall)}`,
    },
    {
      id: 'optionalNums',
      label: '選填生物力學數值型別 (isOptionalNumber)',
      category: 'schema',
      passed: badOptionalNums.length === 0,
      detail:
        badOptionalNums.length === 0
          ? '所有帶入數值皆為有限 float/int'
          : `異常數值欄位: ${badOptionalNums.join(', ')}`,
    },
    {
      id: 'stringLists',
      label: '示警項目陣列上限 (isValidStringList <= 20)',
      category: 'schema',
      passed: flaggedOk && summariesOk,
      detail: `flagged=${flagged.length}/20, summaries=${flaggedSummaries.length}/20`,
    },
    {
      id: 'posePacket',
      label: '骨架重現封包規格 (isValidPosePacket)',
      category: 'pose',
      passed: posePassed,
      detail: poseCheckDetail,
    },
    {
      id: 'payloadSize',
      label: 'Firestore 單文件體積上限 (< 1 MiB)',
      category: 'schema',
      passed: payloadBytesApprox < 950000,
      detail: `約 ${(payloadBytesApprox / 1024).toFixed(1)} KB / 1,024 KB`,
    },
  ];

  const ruleIssues = rulesChecks.filter((c) => !c.passed).map((c) => c.id);

  const path = `records/${targetRecordId}`;
  const writeMode: 'create' | 'update' = existingOwnData ? 'update' : 'create';
  try {
    if (existingOwnData) {
      const mutableKeys = [
        'pitcher_name',
        'handedness',
        'pitch_type',
        'camera_role',
        'ball_speed_kph',
        'peak_elbow_varus_torque_Nm',
        'peak_elbow_medial_force_N',
        'peak_hand_speed_m_s',
        'stride_pct_height',
        'hip_shoulder_sep_at_mer_deg',
        'shoulder_abduction_at_fc_deg',
        'dynamic_mer_deg',
        'overall',
        'flagged',
        'flagged_summaries',
        'analyzed_at',
        'pose_packet',
      ] as const;

      const updatePatch: Record<string, unknown> = {};
      for (const k of mutableKeys) {
        if (k in payload) {
          updatePatch[k] = payload[k];
        } else if (k in existingOwnData) {
          updatePatch[k] = deleteField();
        }
      }
      await updateDoc(doc(db, 'records', targetRecordId), updatePatch);
    } else {
      await setDoc(doc(db, 'records', targetRecordId), payload);
    }
    return payload as unknown as CloudPitchRecord;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isPermErr = rawMsg.toLowerCase().includes('missing or insufficient permissions');

    if (
      isPermErr &&
      Boolean(payload.pose_packet) &&
      !params.skipPosePacket &&
      params.allowPoseFallback === true
    ) {
      console.warn(
        `Firestore records write rejected with pose_packet (${path}); retrying summary-only sync with skipPosePacket=true.`
      );
      return await syncPitchRecordToCloud({
        ...params,
        skipPosePacket: true,
      });
    }

    const pkt = payload.pose_packet as CloudPosePacket | undefined;
    const diag = `mode=${writeMode},hasPose=${Boolean(pkt)},nFrames=${pkt?.n_frames ?? 0},overall=${String(payload.overall)},flagged=${flagged.length},team=${code},rulePre=${ruleIssues.length ? ruleIssues.join('+') : 'ok'}`;
    const diagnostics: CloudSyncDiagnostics = {
      capturedAt: new Date().toISOString(),
      rawErrorMessage: rawMsg,
      isPermissionError: isPermErr,
      writeMode,
      originalRecordId,
      targetRecordId,
      targetPath: path,
      teamCode: code,
      payloadCoachUid: String(payload.coach_uid || ''),
      payloadAthleteUid: String(payload.athlete_uid || ''),
      sameCoachAndAthlete: String(payload.coach_uid || '') === String(payload.athlete_uid || ''),
      duplicateCheckStatus,
      duplicateCheckDetail,
      hasPosePacket: Boolean(pkt),
      poseSkippedByRequest: Boolean(params.skipPosePacket),
      poseFrames: pkt?.n_frames ?? 0,
      payloadBytesApprox,
      rulesChecks,
      liveProbe: {
        probedAt: new Date().toISOString(),
        authUid: user.uid,
        authEmail: user.email ?? null,
        emailVerified: user.emailVerified,
        providerIds: user.providerData?.map((p) => p.providerId).filter(Boolean) || [],
        projectId: firebaseConfig.projectId,
        databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
        teamCode: code,
        teamPath: `teams/${code}`,
        teamSource: teamCheck.source,
        teamExistsOnServer: teamCheck.source === 'server' ? true : null,
        teamName: team.team_name,
        teamCoachUid: team.coach_uid,
        teamProbeError: teamCheck.serverError,
        recordId: targetRecordId,
        recordPath: path,
        recordSource: recordProbeSource,
        recordExistsOnServer,
        recordExistingAthleteUid,
        recordExistingTeamCode,
        recordExistingCoachUid,
        recordProbeError,
      },
    };

    const opType = writeMode === 'update' ? OperationType.UPDATE : OperationType.CREATE;
    try {
      handleFirestoreError(new Error(`${rawMsg} [${diag}]`), opType, path);
    } catch (wrapped) {
      const diagErr = wrapped as CloudSyncDiagnosticError;
      diagErr.diagnostics = diagnostics;
      throw diagErr;
    }
  }
}

export async function fetchTeamRecordsForCoach(rawCode: string): Promise<{
  team: CloudTeam | null;
  records: CloudPitchRecord[];
}> {
  const user = requireVerifiedCloudUser();
  const code = normalizeTeamCode(rawCode);
  if (!isValidTeamCodeFormat(code)) {
    throw new Error('請輸入有效的英數字球隊邀請碼');
  }

  const team = await verifyTeamCode(code);
  if (!team) {
    return { team: null, records: [] };
  }

  if (team.coach_uid !== user.uid) {
    throw new Error(
      `此球隊「${team.team_name} (${code})」由其他教練帳號建立。基於選手隱私規則，請使用建立該球隊的 Google 帳號登入以檢視全隊紀錄。`
    );
  }

  const path = 'records';
  try {
    const q = query(
      collection(db, 'records'),
      where('team_code', '==', code),
      where('coach_uid', '==', user.uid)
    );
    const snap = await getDocs(q);
    const records = snap.docs
      .map((d) => d.data() as CloudPitchRecord)
      .sort((a, b) => (b.analyzed_at || '').localeCompare(a.analyzed_at || ''));
    return { team, records };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function deleteCloudRecord(recordId: string): Promise<void> {
  requireVerifiedCloudUser();
  const path = `records/${recordId}`;
  try {
    await deleteDoc(doc(db, 'records', recordId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
