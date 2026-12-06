"""逆向動力學：手(+球) → 腕 → 肘 的牛頓‑歐拉運算（對應 Matlab 四個步驟）。

座標系：X=影像右、Y=上、Z=朝向鏡頭（右手系），單位 m；重力 g=(0,-9.81,0)（假設相機水平放置）。
符號約定：F_elbow、tau_elbow = 上臂施於前臂的力/力矩；F_wrist、tau_wrist = 前臂施於手的力/力矩
（前臂受到的是其反作用力 -F_wrist、-tau_wrist）。公式中的 r 一律是「由重心指向關節」的位置向量。
"""
import numpy as np
import pandas as pd
from scipy.signal import butter, filtfilt

G = np.array([0.0, -9.81, 0.0])
# (質量占體重比, 重心距近端比例, 對重心迴旋半徑/肢段長)：標準人體肢段慣量比例表
BSP = {"upper_arm": (0.028, 0.436, 0.322), "forearm": (0.016, 0.430, 0.303), "hand": (0.006, 0.506, 0.297)}
LEN_FRAC = {"upper_arm": 0.186, "forearm": 0.146, "hand": 0.108}  # 占身高比例（未輸入實測長度時使用）
_trapz = getattr(np, "trapezoid", None) or np.trapz


def _unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)


def _lowpass(x, fs, fc):
    b, a = butter(2, min(fc, 0.45 * fs) / (fs / 2))  # filtfilt 正反各一次：零相位、等效 4 階
    padlen = min(3 * max(len(a), len(b)), max(0, len(x) - 1))
    return filtfilt(b, a, x, axis=0, padlen=padlen)


def _omega(u, dt):
    """單位向量 u(t) 的角速度（垂直長軸分量）：ω = u × du/dt"""
    return np.cross(u, np.gradient(u, dt, axis=0))


def _fill_short_gaps(x, fs, max_gap_s=0.06):
    """【修改3】短缺口（≤60 ms）以前後有效值線性內插；長缺口保持 NaN，不憑空捏造資料。回傳 (陣列, 補了幾點)"""
    y, n = x.copy(), 0
    bad = ~np.isfinite(y)
    if not bad.any() or bad.all():
        return y, 0
    idx = np.flatnonzero(bad)
    for seg in np.split(idx, np.flatnonzero(np.diff(idx) > 1) + 1):
        a, c = seg[0], seg[-1]
        if a > 0 and c < len(y) - 1 and (c - a + 1) / fs <= max_gap_s:
            y[a:c + 1] = np.interp(np.arange(a, c + 1), [a - 1, c + 1], [y[a - 1], y[c + 1]])
            n += len(seg)
    return y, n


def _hampel(x, k, n_sigma=5.0):
    """【修改3】Hampel 離群值抑制：偏離滑動中位數超過 n_sigma×1.4826×MAD 的點以中位數取代。
    力矩已經過 6 Hz 低通而相當平滑，所以只會抓到 1–2 幀的軸向突波，不會削掉真正寬闊的峰值。"""
    y, n_fix = x.copy(), 0
    for i in range(len(x)):
        w = x[max(0, i - k): i + k + 1]
        w = w[np.isfinite(w)]
        if len(w) < 3 or not np.isfinite(x[i]):
            continue
        med = np.median(w)
        mad = 1.4826 * np.median(np.abs(w - med))
        if mad > 0 and abs(x[i] - med) > n_sigma * mad:
            y[i], n_fix = med, n_fix + 1
    return y, n_fix


def _I(u, It, w):
    """軸對稱肢段 I·w。繞長軸的 Il 無法由點標記觀測，取 0.05·It；
    因 ω、α 皆垂直長軸，結果與 Il 無關。"""
    par = (u * w).sum(1, keepdims=True) * u
    It = np.asarray(It, dtype=float)
    if It.ndim == 1:                      # 【修改1】手+球的慣量隨時間改變（球離手後下降）→ 逐幀陣列
        It = It[:, None]
    return It * (w - par) + 0.05 * It * par


def _r(x, n=2):
    return None if x is None or not np.isfinite(x) else round(float(x), n)


def run(df, meta, cutoff_hz=6.0, ball_kg=0.145, fc_ms=None, br_ms=None, mer_ms=None, mer_deg=None, mer_offset_deg=0.0, ball_offset_m=0.0, despike=True):
    W_kg = float(meta.get("weight_kg") or 0)
    if W_kg <= 0:
        raise ValueError("需要體重 weight_kg > 0")
    H_m = float(meta.get("height_cm") or 0) / 100
    right = meta.get("handedness", "R") == "R"
    s, lead = ("r", "l") if right else ("l", "r")
    need = [f"{s}_{j}_{c}" for j in ("shoulder", "elbow", "wrist", "pinky", "index") for c in "xyz"]
    if any(c not in df.columns for c in need):
        raise ValueError("此錄影缺少手部關節（小指/食指）資料，請重新錄影或選用高精度模型")
    if len(df) < 15:
        raise ValueError("有效人體偵測影格太少（< 15 幀），無法執行逆向動力學濾波運算")

    # --- 第一步：重取樣到等間隔 → 逆向動力學低通 (6 Hz) ＋ 高頻寬手腕速度追蹤 (≥14 Hz) ---
    t_raw = df["t_ms"].to_numpy() / 1000.0
    fs = float(np.clip(round(1.0 / np.median(np.diff(t_raw))), 20, 1000))
    dt = 1.0 / fs
    t = np.arange(t_raw[0], t_raw[-1], dt)

    w_px = float(meta.get("width") or 1280)
    h_px = float(meta.get("height") or 720)

    def pt(name):
        c = [np.interp(t, t_raw, df[f"{name}_{k}"].to_numpy()) for k in "xyz"]
        return np.c_[c[0] * w_px, -c[1] * h_px, -c[2] * w_px]

    def pt_clean(name):
        if f"{name}_x" not in df.columns:
            return None
        v_col = f"{name}_v"
        if v_col in df.columns:
            vis = df[v_col].to_numpy()
            good = vis >= 0.30
            if 3 <= good.sum() < len(vis):
                c = [np.interp(t, t_raw[good], df[f"{name}_{k}"].to_numpy()[good]) for k in "xyz"]
                return np.c_[c[0] * w_px, -c[1] * h_px, -c[2] * w_px]
        return pt(name)

    def _vis_mask(name_a, name_b=None):
        va = df[f"{name_a}_v"].to_numpy() if f"{name_a}_v" in df.columns else None
        if va is None:
            return np.ones(len(t), dtype=bool)
        m = np.interp(t, t_raw, va) >= 0.35
        if name_b is not None:
            vb = df[f"{name_b}_v"].to_numpy() if f"{name_b}_v" in df.columns else None
            if vb is not None:
                m = m & (np.interp(t, t_raw, vb) >= 0.35)
        return m if m.sum() >= 5 else np.ones(len(t), dtype=bool)

    P = {n: pt(f"{s}_{n}") for n in ("shoulder", "elbow", "wrist", "pinky", "index")}
    L_ua = (meta.get("upper_arm_cm") or 0) / 100 or LEN_FRAC["upper_arm"] * H_m
    L_fa = (meta.get("forearm_cm") or 0) / 100 or LEN_FRAC["forearm"] * H_m
    L_h = LEN_FRAC["hand"] * H_m
    if min(L_ua, L_fa, L_h) <= 0:
        raise ValueError("需要身高，或上臂與前臂長度")

    # 影像單位 → 公尺：僅以影像平面 2D (X, Y) 肢段投影長度推算尺度，避免 MediaPipe 未校準 Z 軸誇張放大導致尺度嚴重縮小
    m_ua = _vis_mask(f"{s}_shoulder", f"{s}_elbow")
    m_fa = _vis_mask(f"{s}_elbow", f"{s}_wrist")
    px_ua_2d = np.linalg.norm((P["elbow"] - P["shoulder"])[m_ua, :2], axis=1)
    px_fa_2d = np.linalg.norm((P["wrist"] - P["elbow"])[m_fa, :2], axis=1)
    s1 = L_ua / max(float(np.percentile(px_ua_2d, 90)), 1e-6)
    s2 = L_fa / max(float(np.percentile(px_fa_2d, 90)), 1e-6)
    sc = (s1 + s2) / 2

    # 2D 軀幹尺度輔助檢核（軀幹肩髖中心距 ≈ 0.288 * 身高），用於驗證跨步與下肢尺度
    sc_torso = None
    if H_m > 0 and all(f"{n}_x" in df.columns for n in ("l_shoulder", "r_shoulder", "l_hip", "r_hip")):
        ls_raw, rs_raw = pt_clean("l_shoulder"), pt_clean("r_shoulder")
        lh_raw, rh_raw = pt_clean("l_hip"), pt_clean("r_hip")
        m_tr = _vis_mask("l_shoulder", "l_hip") & _vis_mask("r_shoulder", "r_hip")
        if ls_raw is not None and rs_raw is not None and lh_raw is not None and rh_raw is not None:
            tr_px_2d = np.linalg.norm((((ls_raw + rs_raw) / 2 - (lh_raw + rh_raw) / 2)[m_tr, :2]), axis=1)
            tr_p90 = float(np.percentile(tr_px_2d, 90))
            if tr_p90 > 5.0:
                sc_torso = (0.288 * H_m) / tr_p90

    f_ = lambda a: _lowpass(a * sc, fs, cutoff_hz)
    cutoff_fast = min(max(cutoff_hz * 2.2, 14.0), 0.42 * fs)
    f_fast = lambda a: _lowpass(a * sc, fs, cutoff_fast)

    S, E, W, K = f_(P["shoulder"]), f_(P["elbow"]), f_(P["wrist"]), f_((P["pinky"] + P["index"]) / 2)
    S_fast, E_fast, W_fast = f_fast(P["shoulder"]), f_fast(P["elbow"]), f_fast(P["wrist"])
    K_fast = f_fast((P["pinky"] + P["index"]) / 2)
    # 融合腕心與指中點以抑制張手放球瞬間的指尖抖動，同時保留高頻甩臂加速度峰值
    hand_track = 0.55 * W_fast + 0.45 * K_fast

    def opt(name):
        raw_p = pt_clean(name)
        return f_(raw_p) if raw_p is not None else None
    ank, piv = opt(f"{lead}_ankle"), opt(f"{s}_ankle")           # 前腳 / 軸心腳踝
    LS, RS, LH, RH = (opt(n) for n in ("l_shoulder", "r_shoulder", "l_hip", "r_hip"))

    d1 = lambda a: np.gradient(a, dt, axis=0)
    Gf = E + BSP["forearm"][1] * (W - E)   # 前臂重心
    Gh = W + BSP["hand"][1] * (K - W)      # 手重心（球視為位於手重心的質點）
    a_Gf, a_Gh = d1(d1(Gf)), d1(d1(Gh))
    hand_speed = np.linalg.norm(d1(hand_track), axis=1)
    wrist_speed = np.linalg.norm(d1(W_fast), axis=1)
    flex_fast = 180.0 - np.degrees(np.arccos(np.clip((_unit(S_fast - E_fast) * _unit(W_fast - E_fast)).sum(1), -1, 1)))
    flex_rate = d1(flex_fast)

    # --- 事件：BR（球離手）結合手臂伸展加速期與手腕極速；FC（前腳著地）≈ 前腳踝速度從峰值降到 20% ---
    warn = []
    min_win_frames = max(3, int(round(0.04 * fs)))
    edge = min(5, max(1, (len(t) - 3) // 2))
    if br_ms is not None:
        ib = int(np.argmin(abs(t - br_ms / 1000)))
        br_src = "manual"
    else:
        br_src = "auto"
        valid_mask = np.zeros(len(t), dtype=bool)
        start_idx = max(edge, min(len(t) - 2, min_win_frames)) if fc_ms is None else edge
        end_idx = len(t) - edge
        if end_idx > start_idx:
            valid_mask[start_idx:end_idx] = True
        else:
            valid_mask[:] = True

        if fc_ms is not None:
            t_fc_hint = float(fc_ms) / 1000.0
            fc_win = (t >= t_fc_hint + 0.05) & (t <= t_fc_hint + 0.55)
            if (valid_mask & fc_win).any():
                valid_mask = valid_mask & fc_win
            else:
                after_fc = t >= (t_fc_hint + 3 * dt)
                if after_fc.any():
                    valid_mask = after_fc

        # 生理釋球約束：手腕高度不低於肩膀下緣 0.55*L_ua (或高於髖部) 且手臂正在伸展/處於加速期
        if LH is not None and RH is not None:
            hip_y = 0.5 * (LH[:, 1] + RH[:, 1])
            height_ok = W_fast[:, 1] >= (hip_y - 0.1 * H_m)
        else:
            height_ok = W_fast[:, 1] >= (S_fast[:, 1] - 0.55 * L_ua)
        ext_ok = (flex_fast < 120.0) & (flex_rate < 120.0)
        cand = valid_mask & height_ok & ext_ok
        spd_score = 0.7 * hand_speed + 0.3 * wrist_speed
        if cand.any():
            ib = int(np.argmax(np.where(cand, spd_score, -np.inf)))
        elif valid_mask.any():
            ib = int(np.argmax(np.where(valid_mask, spd_score, -np.inf)))
        else:
            ib = edge + int(np.argmax(spd_score[edge:-edge]))
    t_br = t[ib]

    if fc_ms is not None:
        t_fc, src = fc_ms / 1000.0, "manual"
    else:
        t_fc, src = None, "auto"
        max_fc_idx = max(0, ib - min_win_frames)
        if ank is not None and max_fc_idx >= 2:
            sa = np.linalg.norm(d1(ank[:, :2]), axis=1)
            lo = int(np.searchsorted(t, t_br - 0.65))
            hi = min(max_fc_idx + 1, int(np.searchsorted(t, t_br - max(0.04, 3 * dt))))
            if hi - lo > 4:
                ip = lo + int(np.argmax(sa[lo:hi]))
                search_end = max(ip + 1, max_fc_idx + 1)
                below = np.where(sa[ip:search_end] < 0.22 * sa[ip])[0]
                if len(below) and (ip + int(below[0])) <= max_fc_idx:
                    t_fc = t[ip + int(below[0])]
        if t_fc is None:
            t_fc = max(t[0], t_br - 0.15)
            warn.append("無法由前腳踝偵測 FC，暫以 BR 前 150 ms 代替；建議手動指定 fc_ms")

    if t_fc >= t_br:
        if src == "auto":
            t_fc = max(t[0], t_br - 0.15)
            warn.append("自動偵測 FC 晚於 BR，已改為 BR 前 150 ms；建議手動標記 FC / BR")
        elif br_src == "auto":
            ifc_tmp = int(np.argmin(abs(t - t_fc)))
            ib = min(len(t) - 1, ifc_tmp + max(3, int(round(0.15 * fs))))
            t_br = t[ib]
            warn.append("自動偵測 BR 早於手動 FC，已順延 BR；建議一併手動標記 BR")
        else:
            raise ValueError("FC 必須早於 BR，請手動指定 fc_ms / br_ms")

    win = (t >= t_fc) & (t <= t_br)
    if win.sum() < 3:
        if src == "auto" and ib >= 2:
            ifc_fallback = max(0, ib - max(3, int(round(0.15 * fs))))
            t_fc = t[ifc_fallback]
            win = (t >= t_fc) & (t <= t_br)
            warn.append("FC–BR 自動區間過短，已自動展寬至少 3 幀；建議手動標記 FC / BR")
        elif br_src == "auto":
            ifc_tmp = int(np.argmin(abs(t - t_fc)))
            ib = min(len(t) - 1, ifc_tmp + max(3, int(round(0.15 * fs))))
            t_br = t[ib]
            win = (t >= t_fc) & (t <= t_br)
            warn.append("FC–BR 自動區間過短，已順延 BR；建議手動標記 BR")

    if win.sum() < 3:
        raise ValueError("FC–BR 區間內影格不足（至少需 3 幀），請放大時間區間或調整 FC / BR 標記")

    ifc = int(np.argmin(abs(t - t_fc)))

    # --- 肩外旋（ER）代理值：骨架點量不到肩軸向旋轉，改用 90/90 姿勢下「前臂方向」近似 ---
    vh = d1(K)[ib][[0, 2]]
    dirn = vh / np.linalg.norm(vh) if hand_speed[ib] > 0 and np.linalg.norm(vh) > 0.3 * hand_speed[ib] else None
    uf0 = _unit(W - E)
    er = ((np.degrees(np.arctan2(uf0[:, 1], uf0[:, [0, 2]] @ dirn)) + 90) % 360 - 90) if dirn is not None else None
    if mer_ms is not None:
        t_mer, mer_src = float(mer_ms) / 1000.0, "manual"
    else:
        t_mer, mer_src = None, "auto"
        if er is not None:
            idx = np.where(win)[0]
            im = idx[int(np.argmax(er[idx]))]                     # ER 代理值最大的時刻 ≈ MER
            if idx[0] < im < idx[-1]:
                t_mer = t[im]
        if t_mer is None:
            t_mer = t_fc + 0.8 * (t_br - t_fc)
            warn.append("無法由前臂後仰判斷 MER，暫取 FC→BR 的 80% 處")
        warn.append("MER 為估計值；建議在檢視器手動標記 FC / MER / BR 以提高分期準確度")
    t_mer = min(max(t_mer, t_fc), t_br)
    cock = (t >= t_fc) & (t < t_mer)        # 手臂後拉期 FC→MER
    acc = (t >= t_mer) & (t <= t_br)        # 手臂加速期 MER→BR

    # --- 第二、三步：BSP + 由末端向近端的牛頓‑歐拉 ---
    m_f, m_h = BSP["forearm"][0] * W_kg, BSP["hand"][0] * W_kg
    It_f = m_f * (BSP["forearm"][2] * L_fa) ** 2
    It_h = m_h * (BSP["hand"][2] * L_h) ** 2
    u_h, u_f, u_u = _unit(K - W), _unit(W - E), _unit(E - S)
    w_h, w_f, w_u = _omega(u_h, dt), _omega(u_f, dt), _omega(u_u, dt)
    al_h, al_f = d1(w_h), d1(w_f)

    # 【修改1】手＋球剛體合成：球 = 質點，位於指關節中點 K
    m_b = np.where(t <= t_br, ball_kg, 0.0)
    K_ball = K + ball_offset_m * u_h
    m_hb = m_h + m_b
    Ghb = (m_h * Gh + m_b[:, None] * K_ball) / m_hb[:, None]
    It_hb = It_h + m_h * np.linalg.norm(Gh - Ghb, axis=1) ** 2 + m_b * np.linalg.norm(K_ball - Ghb, axis=1) ** 2
    a_Kb = d1(d1(K_ball))

    # 力：各質點牛頓定律相加
    F_w = m_h * (a_Gh - G) + m_b[:, None] * (a_Kb - G)
    # 力矩：繞合成質心的歐拉方程
    tau_w = _I(u_h, It_hb, al_h) + np.cross(w_h, _I(u_h, It_hb, w_h)) - np.cross(W - Ghb, F_w)

    # 前臂：F_elbow = F_wrist + m_f(a - g)
    F_e = F_w + m_f * (a_Gf - G)
    tau_e = (tau_w + _I(u_f, It_f, al_f) + np.cross(w_f, _I(u_f, It_f, w_f))
             - np.cross(E - Gf, F_e) + np.cross(W - Gf, F_w))

    # 肘解剖軸：f = 屈曲軸；內側 m = ∓f（右臂 -f、左臂 +f）；內翻軸 = 前臂長軸 × m
    cr = np.cross(E - S, W - E)
    sin_ang = np.linalg.norm(cr, axis=1) / (np.linalg.norm(E - S, axis=1) * np.linalg.norm(W - E, axis=1) + 1e-9)
    f = _unit(cr); f[sin_ang < 0.05] = np.nan
    med = f * (-1.0 if right else 1.0)
    F_med = (F_e * med).sum(1)
    F_ax = (F_e * u_f).sum(1)
    T_var = (tau_e * np.cross(u_f, med)).sum(1)
    T_flex = (tau_e * f).sum(1)

    # 【修改3】軸向缺口填補與 Hampel 離群值濾波
    axis_bad = ~np.isfinite(f[:, 0])
    n_fill = n_spike = 0
    k_h = max(2, int(round(0.02 * fs)))
    cleaned = []
    for arr in (F_med, T_var, T_flex):
        arr, nf = _fill_short_gaps(arr, fs)
        n_fill += nf
        if despike:
            arr, ns = _hampel(arr, k_h)
            n_spike += ns
        cleaned.append(arr)
    F_med, T_var, T_flex = cleaned

    # --- 第四步：功率與做功 ---
    P_joint = (tau_e * (w_f - w_u)).sum(1)
    P_fore = (tau_e * w_f).sum(1)

    def work(p, m):
        return {"net_J": round(float(_trapz(p[m], t[m])), 2),
                "positive_J": round(float(_trapz(np.maximum(p[m], 0), t[m])), 2),
                "negative_J": round(float(_trapz(np.minimum(p[m], 0), t[m])), 2)}

    def peak(a):
        b = np.where(win & np.isfinite(a), a, -np.inf)
        i = int(np.argmax(b))
        return (None, None) if not np.isfinite(b[i]) else (float(a[i]), round(float((t[i] - t_br) * 1000), 1))

    (pm, pm_t), (pv, pv_t), (pf, pf_t) = peak(F_med), peak(T_var), peak(T_flex)
    r2 = lambda x: None if x is None else round(x, 2)
    metrics = {
        "events": {"fc_ms": round(t_fc * 1000, 1), "mer_ms": round(t_mer * 1000, 1), "br_ms": round(t_br * 1000, 1),
                   "source": src, "mer_source": mer_src},
        "peak_elbow_medial_force_N": r2(pm), "peak_elbow_medial_force_kgf": r2(pm and pm / 9.81),
        "peak_elbow_medial_force_pct_BW": r2(pm and pm / (W_kg * 9.81) * 100), "medial_force_time_rel_BR_ms": pm_t,
        "peak_elbow_varus_torque_Nm": r2(pv), "varus_torque_time_rel_BR_ms": pv_t,
        "peak_elbow_flexion_torque_Nm": r2(pf), "flexion_torque_time_rel_BR_ms": pf_t,
        "work_FC_to_BR_joint_power": work(P_joint, win),
        "work_FC_to_BR_on_forearm_power": work(P_fore, win),
        "work_by_phase_joint_power": {"cocking": work(P_joint, cock), "acceleration": work(P_joint, acc)},
        "peak_hand_speed_m_s": r2(float(np.nanmax(hand_speed[win]))),
        "fs_hz": fs, "cutoff_hz": cutoff_hz, "scale_consistency_upperarm_vs_forearm": round(float(s1 / s2), 3),
        "warnings": warn,
        "accuracy_note": "單鏡頭姿態估計＋二次微分，數值適合同一投手的前後比較，不等同動作捕捉實驗室絕對值",
    }
    def pstat(a, m_):
        x = a[m_ & np.isfinite(a)]
        return (None, None) if len(x) == 0 else (float(x.max()), float(x.mean()))

    metrics["phases"] = {}
    for nm, m_ in (("cocking", cock), ("acceleration", acc)):
        (vp, vm), (fp, fm) = pstat(T_var, m_), pstat(F_med, m_)
        metrics["phases"][nm] = {"frames": int(m_.sum()), "varus_peak_Nm": _r(vp), "varus_mean_Nm": _r(vm),
                                 "medial_peak_N": _r(fp), "medial_mean_N": _r(fm)}

    # --- 運動學指標 ---
    nan = np.full(len(t), np.nan)
    have_trunk = all(x is not None for x in (LS, RS, LH, RH))
    if have_trunk:
        down = (LH + RH) / 2 - (LS + RS) / 2
        abd = np.degrees(np.arccos(np.clip((_unit(E - S) * _unit(down)).sum(1), -1, 1)))
        az = lambda p, q: np.degrees(np.arctan2((q - p)[:, 2], (q - p)[:, 0]))
        sep = (az(LS, RS) - az(LH, RH) + 180) % 360 - 180
    else:
        abd, sep = nan, nan
    flex = 180 - np.degrees(np.arccos(np.clip((_unit(S - E) * _unit(W - E)).sum(1), -1, 1)))
    imer = int(np.argmin(abs(t - t_mer)))
    wide = (t >= t_fc - 0.25) & (t <= t_br)
    stride, basis = None, None
    if ank is not None and piv is not None:
        dx, dy, dz = (ank - piv)[ifc, 0], (ank - piv)[ifc, 1], (ank - piv)[ifc, 2]
        side_cam = "side" in str(meta.get("camera_role", "")).lower()
        if side_cam:
            stride, basis = float(np.hypot(dx, dy)), "image_plane_x"
        else:
            stride, basis = float(np.hypot(dx, dz)), "horizontal_xz"
        if sc_torso is not None and sc > 0 and (sc < 0.6 * sc_torso or sc > 1.65 * sc_torso):
            stride = stride * (sc_torso / sc)
            warn.append("上肢 2D 尺度與軀幹尺度差異較大，跨步長度已自動改以 2D 軀幹身高比例校準")

    role_l = str(meta.get("camera_role", "")).lower()
    rel_view = "back" in role_l or "front" in role_l
    d_rel = K[ib] - S[ib]
    release_angle = float(np.degrees(np.arctan2(d_rel[1], abs(d_rel[0])))) if rel_view else None
    metrics["kinematics"] = {
        "release_angle_deg": _r(release_angle, 1),
        "release_angle_note": None if rel_view else "出手角度需要後方（A）或正面（C）機位；側面機位無法量測",
        "stride_m": _r(stride), "stride_basis": basis,
        "stride_pct_height": _r(stride / H_m * 100, 1) if stride is not None and H_m > 0 else None,
        "shoulder_abduction_at_fc_deg": _r(abd[ifc], 1), "elbow_flexion_at_fc_deg": _r(flex[ifc], 1),
        "hip_shoulder_sep_at_fc_deg": _r(sep[ifc], 1), "hip_shoulder_sep_at_mer_deg": _r(sep[imer], 1),
        "max_hip_shoulder_sep_deg": _r(np.nanmax(np.abs(sep[wide])), 1) if have_trunk else None,
    }

    # --- 影片推算動態關節活動度 (Video-Derived Dynamic ROM) ---
    rom_win = (t >= t_fc) & (t <= min(t[-1], t_br + 0.25))
    ft_win = (t >= t_br) & (t <= min(t[-1], t_br + 0.35))
    dyn_mer = float(np.nanmax(er[win])) if er is not None and np.isfinite(er[win]).any() else None
    ft_min_er = float(np.nanmin(er[ft_win])) if er is not None and ft_win.any() and np.isfinite(er[ft_win]).any() else None
    ft_ir = max(0.0, 90.0 - ft_min_er) if ft_min_er is not None else None
    arc_win = (t >= t_fc) & (t <= min(t[-1], t_br + 0.35))
    arc_min_er = float(np.nanmin(er[arc_win])) if er is not None and arc_win.any() and np.isfinite(er[arc_win]).any() else None
    dyn_arc = (dyn_mer - arc_min_er) if (dyn_mer is not None and arc_min_er is not None and dyn_mer > arc_min_er) else None

    el_ok = rom_win & np.isfinite(flex)
    el_min = float(np.nanmin(flex[el_ok])) if el_ok.any() else None
    el_max = float(np.nanmax(flex[el_ok])) if el_ok.any() else None
    el_rom = (el_max - el_min) if (el_min is not None and el_max is not None) else None

    abd_ok = rom_win & np.isfinite(abd)
    abd_min = float(np.nanmin(abd[abd_ok])) if abd_ok.any() else None
    abd_max = float(np.nanmax(abd[abd_ok])) if abd_ok.any() else None
    abd_rom = (abd_max - abd_min) if (abd_min is not None and abd_max is not None) else None

    metrics["video_rom"] = {
        "dynamic_mer_deg": _r(dyn_mer, 1),
        "follow_through_ir_deg": _r(ft_ir, 1),
        "dynamic_total_rot_arc_deg": _r(dyn_arc, 1),
        "elbow_flex_min_deg": _r(el_min, 1),
        "elbow_flex_max_deg": _r(el_max, 1),
        "elbow_rom_deg": _r(el_rom, 1),
        "shoulder_abd_min_deg": _r(abd_min, 1),
        "shoulder_abd_max_deg": _r(abd_max, 1),
        "shoulder_abd_rom_deg": _r(abd_rom, 1),
        "note": "由投球影片自動推算之動作動態關節活動度 (Dynamic Active ROM)；臨床 GIRD 評估雙側靜態被動內旋差需另以量角器或雙臂 90/90 測試片段量測",
    }

    # --- 迴歸式：預測峰值肘外翻力矩 PEVT ---
    reg = {"formula": "PEVT = -1.666·MER - 2.377·屈曲@BR + 1.554·屈曲@PEVT - 0.279·EFtime + 364.973",
           "cycle": "投球週期＝FC(0%)→BR(100%)", "mer_offset_deg": float(mer_offset_deg)}
    okT = win & np.isfinite(T_var) & np.isfinite(flex)
    if okT.any():
        ip = int(np.argmax(np.where(okT, T_var, -np.inf)))
        ie = int(np.argmax(np.where(win & np.isfinite(flex), flex, -np.inf)))
        ef_time = (t[ie] - t_fc) / (t_br - t_fc) * 100
        mer_abs = float(mer_deg) if mer_deg is not None else (float(np.nanmax(er[win])) if er is not None else None)
        fl_br, fl_pv = float(flex[ib]), float(flex[ip])
        reg["inputs"] = {"mer_deg": _r(mer_abs, 1), "mer_source": "manual" if mer_deg is not None else "estimated",
                         "elbow_flexion_at_br_deg": _r(fl_br, 1), "elbow_flexion_at_pevt_deg": _r(fl_pv, 1),
                         "ef_time_pct": _r(ef_time, 1), "pevt_time_pct": _r((t[ip] - t_fc) / (t_br - t_fc) * 100, 1)}
        if mer_abs is None:
            reg["note"] = "無法估計 MER 角度（投擲方向不明，非側面機位常見），請手動輸入 MER 角度"
        elif not (60 <= mer_abs <= 240 and 0 <= fl_br <= 180 and 0 <= fl_pv <= 180 and 0 <= ef_time <= 100):
            reg["note"] = "輸入超出合理範圍（MER 60–240°、屈曲 0–180°、EFtime 0–100%），不計算預測值"
        else:
            pred = -1.666 * (mer_abs - mer_offset_deg) - 2.377 * fl_br + 1.554 * fl_pv - 0.279 * ef_time + 364.973
            reg["sensitivity_per_10deg_mer"] = round(-16.66, 2)
            if pred <= 0:
                reg["note"] = f"預測值 {pred:.1f} ≤ 0，不符物理意義：請確認 MER 定義或輸入"
            else:
                reg["predicted"] = _r(pred)
    else:
        reg["note"] = "FC–BR 區間內資料不足"
    reg["measured_peak_valgus_torque_Nm"] = metrics["peak_elbow_varus_torque_Nm"]
    metrics["regression_pevt"] = reg
    metrics["quality"] = {"axis_undefined_pct_in_window": _r(float(axis_bad[win].mean() * 100), 1),
                          "interpolated_samples": int(n_fill), "despiked_samples": int(n_spike),
                          "ball_model": "手+球合成質心與平行軸慣量；球離手後退回純手"}
    if axis_bad[win].mean() > 0.1:
        warn.append("FC–BR 區間內超過 10% 影格手臂接近伸直，內側力/內翻力矩已內插，峰值請保守解讀")

    if not 0.8 <= s1 / s2 <= 1.25:
        warn.append("上臂/前臂尺度估計差異大（透視或輸入長度不準），力與力矩可能偏差")

    out = pd.DataFrame({
        "t_ms": t * 1000, "in_FC_BR_window": win.astype(int), "hand_speed_m_s": hand_speed,
        "elbow_medial_force_N": F_med, "elbow_axial_force_N": F_ax,
        "elbow_varus_torque_Nm": T_var, "elbow_flexion_torque_Nm": T_flex,
        "forearm_omega_rad_s": np.linalg.norm(w_f, axis=1),
        "elbow_power_joint_W": P_joint, "elbow_power_on_forearm_W": P_fore,
        "shoulder_abduction_deg": abd, "elbow_flexion_deg": flex, "hip_shoulder_sep_deg": sep,
        "phase": np.where(cock, 1, np.where(acc, 2, 0)),
        "shoulder_er_proxy_deg": er if er is not None else nan, "axis_undefined": axis_bad.astype(int),
    }).round(4)
    return out, metrics
