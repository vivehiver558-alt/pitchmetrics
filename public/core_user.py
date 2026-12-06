"""純運算核心（不依賴 FastAPI）。伺服器版與瀏覽器版（Pyodide）共用。"""
import io
import json
import math

import numpy as np
import pandas as pd

import biomech
import thresholds

# MediaPipe Pose landmark index
JOINTS = {
    "l_shoulder": 11, "r_shoulder": 12,
    "l_elbow": 13, "r_elbow": 14,
    "l_wrist": 15, "r_wrist": 16,
    "l_hip": 23, "r_hip": 24,
    "l_pinky": 17, "r_pinky": 18, "l_index": 19, "r_index": 20,
    "l_ankle": 27, "r_ankle": 28,
}


def row_from_lm(i, t_ms, lm):
    """33 個 landmark → 一列 CSV（只保留需要的關節）"""
    r = {"frame": i, "t_ms": t_ms}
    for name, idx in JOINTS.items():
        x, y, z, v = (lm[idx] + [0, 0, 0, 0])[:4]
        r.update({f"{name}_x": x, f"{name}_y": y, f"{name}_z": z, f"{name}_v": v})
    return r


def _angle3(a, b, c):
    """b 為頂點，回傳 ∠abc（度）"""
    v1, v2 = a - b, c - b
    cos = (v1 * v2).sum(1) / (np.linalg.norm(v1, axis=1) * np.linalg.norm(v2, axis=1) + 1e-9)
    return np.degrees(np.arccos(np.clip(cos, -1, 1)))


def _wrap(deg):
    return (deg + 180) % 360 - 180


def analyze(df: pd.DataFrame, meta: dict):
    w, h = float(meta.get("width") or 1280), float(meta.get("height") or 720)

    def P(name):
        return np.c_[df[f"{name}_x"] * w, df[f"{name}_y"] * h, df[f"{name}_z"] * w]

    side = "r" if meta.get("handedness", "R") == "R" else "l"
    sh, el, wr = P(f"{side}_shoulder"), P(f"{side}_elbow"), P(f"{side}_wrist")
    t = df["t_ms"].to_numpy() / 1000.0

    mid_sh = (P("l_shoulder") + P("r_shoulder")) / 2
    mid_hip = (P("l_hip") + P("r_hip")) / 2
    torso = np.median(np.linalg.norm(mid_sh - mid_hip, axis=1))

    def smooth(a):
        return pd.DataFrame(a).rolling(3, center=True, min_periods=1).mean().to_numpy()

    wr_s = smooth(wr)
    vel = np.gradient(wr_s, t, axis=0)
    speed = np.linalg.norm(vel, axis=1) / (torso + 1e-9)

    sh_line = P("r_shoulder") - P("l_shoulder")
    hip_line = P("r_hip") - P("l_hip")
    sh_ang = np.degrees(np.arctan2(sh_line[:, 2], sh_line[:, 0]))
    hip_ang = np.degrees(np.arctan2(hip_line[:, 2], hip_line[:, 0]))

    out = pd.DataFrame({
        "frame": df["frame"], "t_ms": df["t_ms"],
        "elbow_angle_deg": smooth(_angle3(sh, el, wr)).ravel(),
        "wrist_speed_torso_per_s": speed,
        "shoulder_rot_deg": sh_ang, "hip_rot_deg": hip_ang,
        "hip_shoulder_sep_deg": _wrap(sh_ang - hip_ang),
    })
    k = int(np.argmax(speed))
    metrics = {
        "frames": len(df),
        "duration_s": round(float(t[-1] - t[0]), 3),
        "effective_fps": round(float((len(df) - 1) / (t[-1] - t[0] + 1e-9)), 1),
        "peak_wrist_speed_torso_per_s": round(float(speed[k]), 2),
        "peak_wrist_speed_frame": int(df["frame"].iloc[k]),
        "max_elbow_angle_deg": round(float(out.elbow_angle_deg.max()), 1),
        "min_elbow_angle_deg": round(float(out.elbow_angle_deg.min()), 1),
        "max_hip_shoulder_sep_deg": round(float(out.hip_shoulder_sep_deg.abs().max()), 1),
        "mean_landmark_visibility": round(float(df.filter(like="_v").mean().mean()), 3),
    }
    return out, metrics


def _clean(o):
    """NaN/Inf → None，確保輸出是合法 JSON"""
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_clean(v) for v in o]
    if isinstance(o, (np.floating, float)):
        return None if not math.isfinite(o) else float(o)
    if isinstance(o, np.integer):
        return int(o)
    return o


def legacy_csv(df, m):
    """原 Colab pitcher_pose2d_data.csv 的欄位格式（像素座標、投球側）"""
    s = "r" if m.get("handedness", "R") == "R" else "l"
    h_cm = float(m.get("height_cm") or 180)
    ua_cm = m.get("upper_arm_cm")
    if ua_cm is None or ua_cm == "":
        ua_cm = round(h_cm * 0.186, 1)
    fa_cm = m.get("forearm_cm")
    if fa_cm is None or fa_cm == "":
        fa_cm = round(h_cm * 0.146, 1)
    w_px = float(m.get("width") or 1280)
    h_px = float(m.get("height") or 720)
    out = pd.DataFrame({
        "pitcher_id": m.get("pitcher_name") or m.get("pitcher_id", ""),
        "handedness": "Right" if s == "r" else "Left",
        "height_cm": h_cm, "weight_kg": float(m.get("weight_kg") or 80),
        "upper_arm_cm": ua_cm, "forearm_cm": fa_cm,
        "camera_role": m.get("camera_role", "Camera B side"),
        "timestamp": df["t_ms"] / 1000.0, "frame_index": df["frame"],
    })
    for j in ("shoulder", "elbow", "wrist", "hip"):
        out[f"{j}_x"] = df[f"{s}_{j}_x"] * w_px
        out[f"{j}_y"] = df[f"{s}_{j}_y"] * h_px
    out["visibility_elbow"] = df[f"{s}_elbow_v"]
    return out.to_csv(index=False)


def finalize(frames_json, meta_json):
    """frames: [{i, t(ms), lm:[[x,y,z,v]*33]}] → 原始座標 / 運動學 / 舊格式 CSV 與摘要"""
    frames, meta = json.loads(frames_json), json.loads(meta_json)
    rows = [row_from_lm(f["i"], f["t"], f["lm"]) for f in frames if len(f["lm"]) >= 33]
    df = pd.DataFrame(rows).drop_duplicates("frame").sort_values("frame").reset_index(drop=True)
    if len(df) < 10:
        raise ValueError("偵測到人體的影格太少（<10），請確認投手完整入鏡、光線足夠")
    out, metrics = analyze(df, meta)
    return json.dumps(_clean({"metrics": metrics, "raw_csv": df.to_csv(index=False),
                              "kinematics_csv": out.to_csv(index=False), "legacy_csv": legacy_csv(df, meta)}))


def dynamics(raw_csv, meta_json, params_json):
    """逆向動力學 + 示警門檻"""
    df = pd.read_csv(io.StringIO(raw_csv))
    meta, params = json.loads(meta_json), json.loads(params_json)
    cf = params.pop("calibration_factor", None)
    out, metrics = biomech.run(df, meta, **{k: v for k, v in params.items() if v is not None})
    metrics["assessment"] = thresholds.assess(meta, metrics, calibration_factor=cf)
    return json.dumps(_clean({"metrics": metrics, "csv": out.to_csv(index=False)}))


_CHECKS = [
    ("FC 肩外展角 (°)", ("kinematics", "shoulder_abduction_at_fc_deg"), 15), ("FC 肘屈曲角 (°)", ("kinematics", "elbow_flexion_at_fc_deg"), 15),
    ("BR 肘屈曲角 (°)", ("regression_pevt", "inputs", "elbow_flexion_at_br_deg"), 15), ("MER 估計 (°)", ("regression_pevt", "inputs", "mer_deg"), 20),
    ("最大軀幹解離角 (°)", ("kinematics", "max_hip_shoulder_sep_deg"), 20), ("跨步 (% 身高)", ("kinematics", "stride_pct_height"), 8),
    ("手速峰值 (m/s)", ("peak_hand_speed_m_s",), 3),
]


def merge(payload_json):
    """把同一球的 2–3 個機位對齊到共同時間軸（以各機位的 BR 為 0 ms，可加微調），輸出合併 CSV 與跨機位一致性檢查。"""
    cams = json.loads(payload_json)["cams"]
    if len(cams) < 2:
        raise ValueError("至少需要 2 個機位")
    dfs, rel = {}, {}
    for role, c in cams.items():
        df, e = pd.read_csv(io.StringIO(c["raw_csv"])), c["dyn"]["events"]
        df["tau_ms"] = df["t_ms"] - e["br_ms"] - float(c.get("adjust_ms") or 0)
        dfs[role] = df
        rel[role] = {k: round(e[k] - e["br_ms"], 1) for k in ("fc_ms", "mer_ms")}
    lo, hi = max(d.tau_ms.min() for d in dfs.values()), min(d.tau_ms.max() for d in dfs.values())
    if hi - lo < 100:
        raise ValueError("各機位時間重疊不足 100 ms，請檢查 BR 標記或同步微調")
    step = 1000.0 / max(float(c["meta"]["fps"]) for c in cams.values())
    grid = np.arange(math.ceil(lo / step) * step, hi, step)
    cols = {"tau_ms": grid}
    for role, d in dfs.items():
        for col in d.columns:
            if col not in ("frame", "t_ms", "tau_ms"):
                cols[f"{role.lower()}_{col}"] = np.interp(grid, d.tau_ms.to_numpy(), d[col].to_numpy())
    out = pd.DataFrame(cols)
    checks = []
    for name, path, tol in _CHECKS:
        vals = {}
        for role, c in cams.items():
            v = c["dyn"]
            for k in path:
                v = v.get(k) if isinstance(v, dict) else None
            if isinstance(v, (int, float)):
                vals[role] = v
        if len(vals) >= 2:
            spread = max(vals.values()) - min(vals.values())
            checks.append({"name": name, "values": vals, "spread": round(spread, 1), "tolerance": tol, "ok": spread <= tol})
    primary = "B" if "B" in cams else max(cams, key=lambda r: cams[r].get("vis") or 0)
    fc_spread = max(v["fc_ms"] for v in rel.values()) - min(v["fc_ms"] for v in rel.values())
    notes = []
    if "B" not in cams:
        notes.append("沒有側面（B）機位：跨步長度與外旋估計的可靠度較低")
    if fc_spread > 30:
        notes.append(f"各機位的 FC 時間相差 {fc_spread:.0f} ms：請在各機位檢視器手動標記 FC / BR，或調整同步微調後重新合併")
    asm = cams[primary]["dyn"].get("assessment")
    if asm:
        cur = next((i for i in asm["items"] if i["key"] == "release_angle"), None)
        if cur is None or cur["level"] == "n/a":
            for r in ("A", "C"):
                alt = next((i for i in ((cams.get(r) or {}).get("dyn", {}).get("assessment") or {}).get("items", [])
                            if i["key"] == "release_angle" and i["level"] != "n/a"), None)
                if alt:
                    alt = {**alt, "note": f"取自 {r} 機位；" + (alt.get("note") or "")}
                    asm["items"] = [alt if i["key"] == "release_angle" else i for i in asm["items"]] if cur else asm["items"] + [alt]
                    asm.update(thresholds.summarize(asm["items"]))
                    break
    return json.dumps(_clean({"csv": out.to_csv(index=False), "primary": primary, "assessment": cams[primary]["dyn"].get("assessment"),
                              "sync": {"adjust_ms": {r: float(c.get("adjust_ms") or 0) for r, c in cams.items()}, "events_rel_br_ms": rel, "fc_spread_ms": round(fc_spread, 1)},
                              "checks": checks, "notes": notes, "rows": len(out), "tau_range_ms": [float(grid[0]), float(grid[-1])]}))
