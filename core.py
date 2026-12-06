"""Pyodide 橋接核心 (core.py) — PitchMetrics 前端呼叫的 Python 進入點。

pyodideService.ts 會載入 biomech.py / thresholds.py / core.py，
再 pyimport("core")，並呼叫以下三個函式（回傳皆為 JSON 字串，
前端以 JSON.parse 解析）：

- finalize(frames_json, meta_json) -> {metrics, raw_csv,
    kinematics_csv, legacy_csv}
    輸入 frames：poseSanitizer / buildPyodideFramesFromLandmarks 產生的
    [{i, t, lm}]，t 為毫秒，lm 為 33 個 MediaPipe 關節的 [x, y, z, visibility]。
    raw_csv 欄位：frame, t_ms，以及 14 個關節的 {name}_x/_y/_z/_v
    （l/r shoulder, elbow, wrist, pinky, index, hip, ankle），
    與 src/utils/dynamicsParser.ts 的 RAW_CSV_JOINT_MAP 一致，
    也是 biomech.run() 需要的欄位。
    kinematics_csv：逐幀肘角、髖肩分離、肩外展、手腕速度。
    legacy_csv：與 raw_csv 相同內容（舊版下載格式的別名；目前無
    其他消費者，保留是為了下載頁的 'legacy' 類型不取空值）。
    metrics：{frames, duration_s, effective_fps,
    peak_wrist_speed_torso_per_s, peak_wrist_speed_frame,
    max_elbow_angle_deg, min_elbow_angle_deg,
    max_hip_shoulder_sep_deg, mean_landmark_visibility}，
    對應 src/types/biomech.ts 的 SessionData.metrics。

- dynamics(raw_csv, meta_json, params_json) -> {csv, metrics}
    解析 raw_csv 後呼叫 biomech.run() 做牛頓-歐拉逆向動力學，
    再以 thresholds.assess() 產生 metrics["assessment"]。
    params：cutoff_hz, ball_kg, fc_ms, br_ms, mer_ms, mer_deg,
    mer_offset_deg, ball_offset_m, despike, calibration_factor。
    calibration_factor（預設 1.0，箝制在 0.25–4，與
    cloudTeamService.ts 的箝制一致）會乘上肘內側力／內翻力矩／
    屈曲力矩的時序欄位與峰值指標，並記錄於 metrics。

- merge(payload_json) -> {raw_csv, cameras, frames, ...}
    多機位合併：payload 為 {"cameras": [{"camera_role", "raw_csv",
    "meta", "weight"}]}；以 t_ms 對齊（外連接＋線性內插），
    再依 weight 加權平均各關節座標。目前前端 MultiCam 頁面尚未
    呼叫此函式，此為依 pyodideService 簽名重建的實作，
    合併後可再餵給 dynamics()。
"""

import io
import json
import math

import numpy as np
import pandas as pd

import biomech
import thresholds

# MediaPipe Pose 關節編號 → raw_csv 欄位前綴
JOINT_INDEX = {
    11: "l_shoulder", 12: "r_shoulder",
    13: "l_elbow", 14: "r_elbow",
    15: "l_wrist", 16: "r_wrist",
    17: "l_pinky", 18: "r_pinky",
    19: "l_index", 20: "r_index",
    23: "l_hip", 24: "r_hip",
    27: "l_ankle", 28: "r_ankle",
}
JOINT_NAMES = list(JOINT_INDEX.values())
N_LANDMARKS = 33


def _clamp_calibration(value):
    try:
        v = float(value)
    except (TypeError, ValueError):
        return 1.0
    if not math.isfinite(v):
        return 1.0
    return min(4.0, max(0.25, v))


def _aspect(meta):
    try:
        w = float(meta.get("width") or 1280)
        h = float(meta.get("height") or 720)
    except (TypeError, ValueError):
        w, h = 1280.0, 720.0
    return max(0.25, w / max(1.0, h))


def _frames_to_df(frames):
    """[{i, t, lm}] -> DataFrame(frame, t_ms, {joint}_{x,y,z,v})。

    缺失的關節以 NaN 表示；投擲側手部關節整幀缺失的影格會被
    捨棄（biomech.run 至少需要 15 幀，且以 np.interp 重取樣，
    NaN 會污染整段，因此不在此保留全空影格）。
    """
    rows = []
    for fr in frames:
        lm = fr.get("lm") or []
        if len(lm) < N_LANDMARKS:
            continue
        row = {"frame": int(fr.get("i", len(rows))),
               "t_ms": float(fr.get("t", len(rows)))}
        for idx, name in JOINT_INDEX.items():
            pt = lm[idx] or [np.nan] * 4
            vals = list(pt) + [np.nan] * (4 - len(pt))
            row[f"{name}_x"] = float(vals[0])
            row[f"{name}_y"] = float(vals[1])
            row[f"{name}_z"] = float(vals[2])
            row[f"{name}_v"] = float(vals[3])
        rows.append(row)
    if not rows:
        raise ValueError("沒有可用的骨架影格（需要至少 15 幀）")
    df = pd.DataFrame(rows).sort_values("t_ms").reset_index(drop=True)
    # 捨棄投擲側手部關節全空的影格（無法重建投球動作）
    df = df.dropna(subset=["r_shoulder_x", "r_elbow_x", "r_wrist_x"],
                   how="all")
    df = df.dropna(subset=["l_shoulder_x", "l_elbow_x", "l_wrist_x"],
                   how="all")
    if len(df) < 15:
        raise ValueError("有效人體偵測影格太少（< 15 幀），無法執行運動學分析")
    return df


def _angle_deg(a, b, c):
    """b 為頂點的 a-b-c 夾角（度），a/b/c 為 (N, 3) 陣列。"""
    u = a - b
    v = c - b
    cosang = np.clip(
        (u * v).sum(axis=1)
        / (np.linalg.norm(u, axis=1) * np.linalg.norm(v, axis=1) + 1e-9),
        -1.0, 1.0)
    return np.degrees(np.arccos(cosang))


def _kinematics_from_df(df, meta):
    """由 raw_csv 計算逐幀運動學（與 biomech.run 的定義一致，
    但只做描述性統計，不做動力學）：肘角、髖肩分離、肩外展、手腕速度。
    座標以正規化單位計，x 乘上長寬比以修正像素長寬比。"""
    aspect = _aspect(meta)
    handed = str(meta.get("handedness", "R")).upper() == "R"
    s = "r" if handed else "l"

    def pts(name):
        return np.column_stack([
            df[f"{name}_x"].to_numpy() * aspect,
            df[f"{name}_y"].to_numpy(),
            df[f"{name}_z"].to_numpy() * aspect,
        ])

    t = df["t_ms"].to_numpy() / 1000.0
    dt = np.median(np.diff(t)) if len(t) > 1 else 0.0
    S, E, W = pts(f"{s}_shoulder"), pts(f"{s}_elbow"), pts(f"{s}_wrist")
    LS, RS = pts("l_shoulder"), pts("r_shoulder")
    LH, RH = pts("l_hip"), pts("r_hip")

    elbow = _angle_deg(S, E, W)

    def _az(p, q):
        return np.degrees(np.arctan2((q - p)[:, 2], (q - p)[:, 0]))

    sep = (_az(LS, RS) - _az(LH, RH) + 180) % 360 - 180
    down = (LH + RH) / 2 - (LS + RS) / 2
    abd = np.degrees(np.arccos(np.clip(
        ((E - S) * down).sum(axis=1)
        / (np.linalg.norm(E - S, axis=1) * np.linalg.norm(down, axis=1) + 1e-9),
        -1.0, 1.0)))

    # 手腕速度（正規化單位/秒），再除以軀幹長度換算為「軀幹長度/秒」
    torso = np.nanmedian(np.linalg.norm((LS + RS) / 2 - (LH + RH) / 2, axis=1))
    if not np.isfinite(torso) or torso <= 0:
        torso = np.nan
    wrist_speed = np.linalg.norm(np.gradient(W, dt, axis=0), axis=1) if dt > 0 else np.full(len(t), np.nan)
    wrist_speed_torso = wrist_speed / torso if np.isfinite(torso) else wrist_speed

    return {
        "t_ms": df["t_ms"].to_numpy(),
        "elbow_angle_deg": elbow,
        "hip_shoulder_sep_deg": sep,
        "shoulder_abduction_deg": abd,
        "wrist_speed_torso_per_s": wrist_speed_torso,
    }


def finalize(frames_json, meta_json):
    """運動學定稿：骨架影格 -> raw_csv / kinematics_csv / legacy_csv + metrics。"""
    frames = json.loads(frames_json)
    meta = json.loads(meta_json) if isinstance(meta_json, str) else dict(meta_json or {})
    if not isinstance(frames, list) or not frames:
        raise ValueError("finalize 需要非空的影格陣列")
    df = _frames_to_df(frames)
    kin = _kinematics_from_df(df, meta)

    t = df["t_ms"].to_numpy() / 1000.0
    duration_s = float(t[-1] - t[0]) if len(t) > 1 else 0.0
    effective_fps = float(len(t) / duration_s) if duration_s > 0 else 0.0
    peak_idx = int(np.nanargmax(kin["wrist_speed_torso_per_s"]))
    vis_cols = [f"{n}_v" for n in JOINT_NAMES]
    mean_vis = float(np.nanmean(df[vis_cols].to_numpy())) if vis_cols else 0.0

    metrics = {
        "frames": int(len(df)),
        "duration_s": round(duration_s, 3),
        "effective_fps": round(effective_fps, 2),
        "peak_wrist_speed_torso_per_s": round(float(kin["wrist_speed_torso_per_s"][peak_idx]), 3),
        "peak_wrist_speed_frame": int(df["frame"].iloc[peak_idx]),
        "max_elbow_angle_deg": round(float(np.nanmax(kin["elbow_angle_deg"])), 1),
        "min_elbow_angle_deg": round(float(np.nanmin(kin["elbow_angle_deg"])), 1),
        "max_hip_shoulder_sep_deg": round(float(np.nanmax(np.abs(kin["hip_shoulder_sep_deg"]))), 1),
        "mean_landmark_visibility": round(mean_vis, 3),
    }
    kinematics_csv = pd.DataFrame({
        "frame": df["frame"].to_numpy(),
        "t_ms": kin["t_ms"],
        "elbow_angle_deg": np.round(kin["elbow_angle_deg"], 2),
        "hip_shoulder_sep_deg": np.round(kin["hip_shoulder_sep_deg"], 2),
        "shoulder_abduction_deg": np.round(kin["shoulder_abduction_deg"], 2),
        "wrist_speed_torso_per_s": np.round(kin["wrist_speed_torso_per_s"], 4),
    }).to_csv(index=False)
    raw_csv = df.to_csv(index=False)
    return json.dumps({
        "metrics": metrics,
        "raw_csv": raw_csv,
        "kinematics_csv": kinematics_csv,
        "legacy_csv": raw_csv,
    })


def dynamics(raw_csv, meta_json, params_json):
    """逆向動力學：raw_csv -> {csv, metrics}，含 thresholds 評估。"""
    meta = json.loads(meta_json) if isinstance(meta_json, str) else dict(meta_json or {})
    params = json.loads(params_json) if isinstance(params_json, str) else dict(params_json or {})
    df = pd.read_csv(io.StringIO(raw_csv))
    cal = _clamp_calibration(params.get("calibration_factor", 1.0))
    out, metrics = biomech.run(
        df, meta,
        cutoff_hz=float(params.get("cutoff_hz") or 6.0),
        ball_kg=float(params.get("ball_kg") or 0.145),
        fc_ms=params.get("fc_ms"),
        br_ms=params.get("br_ms"),
        mer_ms=params.get("mer_ms"),
        mer_deg=params.get("mer_deg"),
        mer_offset_deg=float(params.get("mer_offset_deg") or 0.0),
        ball_offset_m=float(params.get("ball_offset_m") or 0.0),
        despike=bool(params.get("despike", True)),
    )
    if cal != 1.0:
        # 校正係數乘上力／力矩時序與峰值（前端以此修正單鏡頭尺度誤差）
        for col in ("elbow_medial_force_N", "elbow_axial_force_N",
                    "elbow_varus_torque_Nm", "elbow_flexion_torque_Nm"):
            if col in out.columns:
                out[col] = out[col] * cal
        for key in ("peak_elbow_medial_force_N", "peak_elbow_medial_force_kgf",
                    "peak_elbow_medial_force_pct_BW",
                    "peak_elbow_varus_torque_Nm",
                    "peak_elbow_flexion_torque_Nm"):
            if metrics.get(key) is not None:
                metrics[key] = round(float(metrics[key]) * cal, 2)
        for phase in metrics.get("phases", {}).values():
            for key in ("varus_peak_Nm", "varus_mean_Nm",
                        "medial_peak_N", "medial_mean_N"):
                if phase.get(key) is not None:
                    phase[key] = round(float(phase[key]) * cal, 2)
        if isinstance(metrics.get("regression_pevt"), dict):
            reg = metrics["regression_pevt"]
            if reg.get("measured_peak_valgus_torque_Nm") is not None:
                reg["measured_peak_valgus_torque_Nm"] = round(
                    float(reg["measured_peak_valgus_torque_Nm"]) * cal, 2)
    metrics["calibration_factor"] = cal
    metrics["assessment"] = thresholds.assess(metrics, meta, cal)
    return json.dumps({"csv": out.to_csv(index=False), "metrics": metrics})


def merge(payload_json):
    """多機位合併：各機位的 raw_csv 以 t_ms 對齊、加權平均。

    payload: {"cameras": [{"camera_role": str, "raw_csv": str,
              "meta": {...}, "weight": float}]}
    回傳 {"raw_csv", "cameras": [...], "frames", "t_ms_min", "t_ms_max"}。
    合併後 raw_csv 可直接餵給 dynamics()。
    """
    payload = json.loads(payload_json) if isinstance(payload_json, str) else dict(payload_json or {})
    cameras = payload.get("cameras") or payload.get("sessions") or []
    if not cameras:
        raise ValueError("merge 需要 cameras 陣列（每台機位含 raw_csv）")
    merged = None
    weights_total = 0.0
    info = []
    for cam in cameras:
        csv_text = cam.get("raw_csv") or ""
        if not csv_text.strip():
            continue
        weight = float(cam.get("weight") or 1.0)
        if weight <= 0:
            continue
        part = pd.read_csv(io.StringIO(csv_text))
        if "t_ms" not in part.columns or len(part) == 0:
            continue
        part = part.sort_values("t_ms").drop_duplicates("t_ms")
        num_cols = [c for c in part.columns if c not in ("frame", "t_ms")]
        if merged is None:
            merged = part[["t_ms"] + num_cols].copy()
            for c in num_cols:
                merged[c] = merged[c] * weight
            weights_total = weight
        else:
            merged = merged.merge(part[["t_ms"] + num_cols], on="t_ms",
                                  how="outer", suffixes=("", "_new"))
            for c in num_cols:
                new_c = f"{c}_new"
                if new_c in merged.columns:
                    merged[c] = merged[c].fillna(0) + merged[new_c].fillna(0) * weight
                    merged = merged.drop(columns=[new_c])
                else:
                    merged[c] = merged[c].fillna(0)
            weights_total += weight
        info.append({"camera_role": cam.get("camera_role"),
                     "frames": int(len(part)),
                     "weight": weight})
    if merged is None or weights_total <= 0:
        raise ValueError("merge 沒有可用的機位 raw_csv")
    merged = merged.sort_values("t_ms").reset_index(drop=True)
    num_cols = [c for c in merged.columns if c != "t_ms"]
    merged[num_cols] = merged[num_cols].interpolate(limit_direction="both") / weights_total
    merged.insert(0, "frame", range(len(merged)))
    return json.dumps({
        "raw_csv": merged.to_csv(index=False),
        "cameras": info,
        "frames": int(len(merged)),
        "t_ms_min": float(merged["t_ms"].min()),
        "t_ms_max": float(merged["t_ms"].max()),
    })
