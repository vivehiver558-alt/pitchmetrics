export type Handedness = 'R' | 'L';

export type CameraRole = 'Camera A back' | 'Camera B side' | 'Camera C front';

export type PitchType =
  | 'fastball'
  | 'twoseam'
  | 'sinker'
  | 'cutter'
  | 'slider'
  | 'sweeper'
  | 'curve'
  | 'knuckle_curve'
  | 'change'
  | 'splitter'
  | 'other';

export const PITCH_TYPE_LABELS: Record<string, string> = {
  fastball: '四縫線速球',
  twoseam: '二縫線速球',
  sinker: '伸卡球',
  cutter: '卡特球',
  slider: '滑球',
  sweeper: '橫掃滑球 (Sweeper)',
  curve: '曲球',
  knuckle_curve: '彈指曲球 (Knuckle Curve)',
  change: '變速球',
  splitter: '指叉球',
  other: '其他',
};

export interface PitcherProfile {
  name: string;
  handedness: Handedness;
  height_cm?: number;
  weight_kg?: number;
  upper_arm_cm?: number;
  forearm_cm?: number;
  age?: number;
  ir_rom_throw_deg?: number;
  ir_rom_other_deg?: number;
  ir_trials_throw?: number[];
  ir_trials_other?: number[];
  team_code?: string;
  notes?: string;
  created_at?: string;
  updated_at?: string;
}

export interface SessionMeta {
  sid: string;
  pitcher_name: string;
  handedness: Handedness;
  height_cm?: number;
  weight_kg?: number;
  upper_arm_cm?: number;
  forearm_cm?: number;
  age?: number;
  camera_role: string;
  fps: number;
  video_fps?: number;
  width?: number;
  height?: number;
  pitch_type?: PitchType | '';
  ball_speed_kph?: number;
  spin_rpm?: number;
  ir_rom_throw_deg?: number;
  ir_rom_other_deg?: number;
  ir_trials_throw?: number[];
  ir_trials_other?: number[];
  team_code?: string;
  group_id?: string;
  created_at: string;
  summary?: SessionSummary;
}

export interface SessionSummary {
  varus_cocking?: number;
  varus_accel?: number;
  medial_cocking?: number;
  medial_accel?: number;
  stride_pct?: number;
  overall?: RiskLevel;
  flagged?: string[];
}

export type RiskLevel = 'normal' | 'watch' | 'alert' | 'high' | 'info' | 'n/a';

export interface AssessmentItem {
  key: string;
  label: string;
  unit: string;
  level: RiskLevel;
  rule: string;
  value: number | null;
  value_raw?: number | null;
  source?: string;
  reliability?: string;
  reliability_level?: 'high' | 'medium' | 'low';
  correction?: string;
  note?: string;
  z_score?: number | null;
}

export interface AssessmentResult {
  overall: RiskLevel;
  items: AssessmentItem[];
  flagged: string[];
  calibration_factor: number;
  age_group: string | null;
  kinetic_norm_set: string;
  references: string[];
  disclaimer: string;
}

export interface KinematicsMetrics {
  release_angle_deg?: number | null;
  release_angle_note?: string | null;
  stride_m?: number | null;
  stride_basis?: string | null;
  stride_pct_height?: number | null;
  shoulder_abduction_at_fc_deg?: number | null;
  elbow_flexion_at_fc_deg?: number | null;
  hip_shoulder_sep_at_fc_deg?: number | null;
  hip_shoulder_sep_at_mer_deg?: number | null;
  max_hip_shoulder_sep_deg?: number | null;
}

export interface DynamicsEvents {
  fc_ms: number;
  mer_ms: number;
  br_ms: number;
  source: 'auto' | 'manual';
  mer_source: 'auto' | 'manual';
}

export interface DynamicsMetrics {
  events: DynamicsEvents;
  peak_elbow_medial_force_N: number | null;
  peak_elbow_medial_force_kgf: number | null;
  peak_elbow_medial_force_pct_BW: number | null;
  medial_force_time_rel_BR_ms: number | null;
  peak_elbow_varus_torque_Nm: number | null;
  varus_torque_time_rel_BR_ms: number | null;
  peak_elbow_flexion_torque_Nm: number | null;
  flexion_torque_time_rel_BR_ms: number | null;
  peak_hand_speed_m_s: number | null;
  fs_hz: number;
  cutoff_hz: number;
  scale_consistency_upperarm_vs_forearm: number;
  warnings: string[];
  accuracy_note: string;
  phases: {
    cocking?: {
      frames: number;
      varus_peak_Nm: number | null;
      varus_mean_Nm: number | null;
      medial_peak_N: number | null;
      medial_mean_N: number | null;
    };
    acceleration?: {
      frames: number;
      varus_peak_Nm: number | null;
      varus_mean_Nm: number | null;
      medial_peak_N: number | null;
      medial_mean_N: number | null;
    };
  };
  kinematics: KinematicsMetrics;
  regression_pevt?: {
    formula: string;
    cycle: string;
    mer_offset_deg: number;
    inputs?: {
      mer_deg: number | null;
      mer_source: string;
      elbow_flexion_at_br_deg: number | null;
      elbow_flexion_at_pevt_deg: number | null;
      ef_time_pct: number | null;
      pevt_time_pct: number | null;
    };
    predicted?: number | null;
    note?: string;
    measured_peak_valgus_torque_Nm?: number | null;
  };
  quality?: {
    axis_undefined_pct_in_window?: number;
    interpolated_samples?: number;
    despiked_samples?: number;
    ball_model?: string;
  };
  video_rom?: {
    dynamic_mer_deg?: number | null;
    follow_through_ir_deg?: number | null;
    dynamic_total_rot_arc_deg?: number | null;
    elbow_rom_deg?: number | null;
    elbow_flex_min_deg?: number | null;
    elbow_flex_max_deg?: number | null;
    shoulder_abd_rom_deg?: number | null;
    shoulder_abd_min_deg?: number | null;
    shoulder_abd_max_deg?: number | null;
    note?: string;
  };
  assessment?: AssessmentResult;
}

export interface SessionData {
  raw_csv: string;
  kinematics_csv: string;
  legacy_csv: string;
  metrics: {
    frames: number;
    duration_s: number;
    effective_fps: number;
    peak_wrist_speed_torso_per_s: number;
    peak_wrist_speed_frame: number;
    max_elbow_angle_deg: number;
    min_elbow_angle_deg: number;
    max_hip_shoulder_sep_deg: number;
    mean_landmark_visibility: number;
  };
  info: {
    frames_total: number;
    frames_detected: number;
    capture_fps: number;
    video_fps: number;
    duration_s: number;
    width: number;
    height: number;
  };
  dyn_csv?: string;
  dyn_metrics?: DynamicsMetrics;
}

export interface ViewerFrame {
  i: number;
  p: [number, number, number][]; // [x, y, visibility]
}

export interface LandmarksRecord {
  video_fps: number;
  capture_fps: number;
  width: number;
  height: number;
  n_frames: number;
  pts: number[];
  mismatch?: number;
  handedness: Handedness;
  frames: ViewerFrame[];
  P?: ([number, number, number][] | undefined)[];
  Z?: (number[] | undefined)[];
}

export interface TimeSeriesPoint {
  t_ms: number;
  tau_ms?: number;
  in_FC_BR_window: number;
  hand_speed_m_s: number;
  elbow_medial_force_N: number | null;
  elbow_axial_force_N?: number | null;
  elbow_varus_torque_Nm: number | null;
  elbow_flexion_torque_Nm?: number | null;
  forearm_omega_rad_s?: number | null;
  elbow_power_joint_W?: number | null;
  shoulder_abduction_deg?: number | null;
  elbow_flexion_deg?: number | null;
  hip_shoulder_sep_deg?: number | null;
  phase: number;
}
