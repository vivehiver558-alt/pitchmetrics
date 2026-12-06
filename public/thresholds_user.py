"""示警門檻。輸入 biomech.run 的結果與投手資料，輸出各項指標的等級、常模依據、單鏡頭可靠度與修正說明。
等級：normal 正常 < watch 注意 < alert 示警 < high 高風險；info 僅供參考；n/a 無法計算。"""
import statistics

# 球種：(中文名, 是否速球系)
PITCH_TYPES = {
    "fastball": ("四縫線速球", True),
    "twoseam": ("二縫線速球", True),
    "sinker": ("伸卡球", True),
    "cutter": ("卡特球", False),
    "slider": ("滑球", False),
    "sweeper": ("橫掃滑球 (Sweeper)", False),
    "curve": ("曲球", False),
    "knuckle_curve": ("彈指曲球 (Knuckle Curve)", False),
    "change": ("變速球", False),
    "splitter": ("指叉球", False),
    "other": ("其他", False),
}

ORDER = {"n/a": -2, "info": -1, "normal": 0, "watch": 1, "alert": 2, "high": 3}
STAT = "peak"
ADULT_MIN_AGE = 18

CALIBRATION_FACTOR = 1.0
CAL_RANGE = (0.5, 2.0)

_PENDING = "系統運動學常模基準"
REFERENCES = {
    "inverse_dynamics": "牛頓-歐拉上肢逆向動力學計算模型",
    "bsp": "標準人體肢段質量與慣量比例參數表",
    "pevt_model": "無標記動作捕捉肘外翻力矩多元線性迴歸預測模型",
}
SOURCES = {k: _PENDING for k in (
    "kinetic_youth", "gird", "trunk_mer", "trunk_max", "stride_adult", "stride_youth", "abduction_fc", "elbow_flexion_fc", "release_angle")}
SOURCES["kinetic_adult"] = "成人投球動力學常模基準"
SOURCES["pevt_model"] = REFERENCES["pevt_model"]

_N = lambda label, unit, mean, sd, alert: dict(label=label, unit=unit, mean=mean, sd=sd, alert=alert)
KINETIC = {
    "youth": {
        ("cocking", "varus"): _N("手臂後拉期 肘內翻力矩", "N·m", 43.27, 9.66, 51.21),
        ("acceleration", "varus"): _N("手臂加速期 肘內翻力矩", "N·m", 20.82, 12.87, 32.0),
        ("cocking", "medial"): _N("手臂後拉期 肘內側力", "N", 185.58, 47.44, 236.75),
        ("acceleration", "medial"): _N("手臂加速期 肘內側力", "N", 96.26, 53.29, 144.08),
    },
    "adult": {
        ("cocking", "varus"): _N("手臂後拉期 肘內翻力矩", "N·m", 64.0, 12.0, 76.0),
        ("acceleration", "varus"): _N("手臂加速期 肘內翻力矩", "N·m", 32.0, 14.0, 46.0),
        ("cocking", "medial"): _N("手臂後拉期 肘內側力", "N", 310.0, 60.0, 370.0),
        ("acceleration", "medial"): _N("手臂加速期 肘內側力", "N", 160.0, 70.0, 230.0),
    },
}

RELEASE_ANGLE_NORMS = {"youth": None, "adult": None, "all": None}
Z_WATCH, Z_ALERT = 1.5, 2.0


def z_score(x, mean, sd):
    """z = |x − 平均| / 標準差；並依門檻回傳等級"""
    if not sd or sd <= 0:
        raise ValueError("常模標準差需大於 0")
    z = abs(x - mean) / sd
    return z, ("normal" if z < Z_WATCH else "alert" if z > Z_ALERT else "watch")


def summarize(items):
    scored = [i for i in items if ORDER[i["level"]] >= 0]
    return {"overall": max((i["level"] for i in scored), key=lambda l: ORDER[l], default="n/a"),
            "flagged": [i["key"] for i in scored if ORDER[i["level"]] >= 1]}


def _item(key, label, value, unit, level, rule, *, rel="", rel_level="", source="", correction="", note="", raw=None, z=None):
    r = lambda x: None if x is None else round(float(x), 2)
    return {"key": key, "label": label, "unit": unit, "level": level, "rule": rule, "value": r(value), "value_raw": r(raw),
            "source": source or SOURCES.get(key, ""), "reliability": rel, "reliability_level": rel_level,
            "correction": correction, "note": note, "z_score": None if z is None else round(float(z), 2)}


def _na(key, label, unit, why, rule="", **kw):
    return _item(key, label, None, unit, "n/a", rule, note=why, **kw)


def _trunk_norm(age):
    if age is None or age < 9:
        return None
    k = min(1.0, (age - 9) / 6.0)
    return 23 + k * 19, 2 + k * 1


def assess(meta, m, calibration_factor=None):
    cf = CALIBRATION_FACTOR if calibration_factor is None else float(calibration_factor)
    if not CAL_RANGE[0] <= cf <= CAL_RANGE[1]:
        raise ValueError(f"calibration_factor 需介於 {CAL_RANGE[0]}–{CAL_RANGE[1]}")
    items, ph, kin, q = [], m.get("phases", {}), m.get("kinematics", {}), m.get("quality", {})
    age = meta.get("age")
    group = None if age is None else ("adult" if age >= ADULT_MIN_AGE else "youth")
    pt = PITCH_TYPES.get(meta.get("pitch_type") or "")
    pitch_note = f"球種：{pt[0]}；常模多以速球量測，非速球請與同球種的歷史數據比較" if pt and not pt[1] else ""

    # ---- 1. 手肘受力與扭矩 ----
    norms, cap_to, norm_note = KINETIC.get(group) if group else None, None, ""
    if norms is None:
        norms, set_name = KINETIC["youth"], "youth"
        if group == "adult":
            cap_to, norm_note = "watch", f"≥{ADULT_MIN_AGE} 歲但尚無成人常模，暫用青少年常模，最高只顯示「注意」，避免成人誤報；補上 KINETIC['adult'] 後解除"
        else:
            norm_note = "未填年齡，暫用青少年常模"
    else:
        set_name = group
    for (phase, kind), c in norms.items():
        key = f"{kind}_{phase}"
        raw = (ph.get(phase) or {}).get(f"{kind}_{STAT}_{c['unit'].replace('·', '')}")
        high = c["mean"] + 2 * c["sd"]
        rule = f"常模 {c['mean']}±{c['sd']} {c['unit']}（{set_name}）；≥{c['alert']} 示警；≥{high:.2f}（+2SD）高風險"
        src = SOURCES["kinetic_" + set_name]
        rel = dict(rel="低：單鏡頭姿態估計＋二次微分，與動作捕捉常模直接比較誤差大", rel_level="low", source=src)
        if raw is None:
            items.append(_na(key, c["label"], c["unit"], "此期間影格不足（建議 ≥120 FPS）", rule, **rel))
            continue
        v = raw * cf
        lv = "high" if v >= high else "alert" if v >= c["alert"] else "normal"
        corr = []
        if cf != 1:
            corr.append(f"單鏡頭校正 ×{cf:g}（實測 {raw:.2f} → {v:.2f}）；係數未經驗證")
        if cap_to and ORDER[lv] > ORDER[cap_to]:
            lv = cap_to
        if norm_note:
            corr.append(norm_note)
        if pitch_note:
            corr.append(pitch_note)
        if q.get("interpolated_samples") or q.get("despiked_samples"):
            corr.append(f"手臂接近伸直的影格已內插 {q.get('interpolated_samples', 0)} 點、抑制突波 {q.get('despiked_samples', 0)} 點")
        items.append(_item(key, c["label"], v, c["unit"], lv, rule, raw=raw, correction="；".join(corr),
                           note="後拉期＝FC→MER；加速期＝MER→BR；MER 為估計值" if phase == "cocking" else "", **rel))

    # ---- 2. GIRD（臨床量測）----
    t_rom, o_rom = meta.get("ir_rom_throw_deg"), meta.get("ir_rom_other_deg")
    tr_t, tr_o = meta.get("ir_trials_throw") or [], meta.get("ir_trials_other") or []
    rule = "兩側內旋差 ≥20° 觸發 GIRD 高風險；8.3–20° 為本程式的「注意」區；<8.3° 為正常組平均"
    if t_rom is None or o_rom is None:
        items.append(_na("gird", "肩內旋活動度缺損 (GIRD)", "°", "未量測，不影響其他項目。建議由教練/防護員定期量測（影片無法推算此項）", rule))
    else:
        d = o_rom - t_rom
        if len(tr_t) >= 2 and len(tr_o) >= 2:
            s_t, s_o = statistics.stdev(tr_t), statistics.stdev(tr_o)
            sd, se = max(s_t, s_o), (s_t ** 2 / len(tr_t) + s_o ** 2 / len(tr_o)) ** 0.5
            reliable = sd <= 5
            rel = f"{'中' if reliable else '低'}：重複量測 SD {sd:.1f}°（{len(tr_t)}／{len(tr_o)} 次）" + ("" if reliable else "，差異偏大")
        else:
            se, reliable, rel = None, False, "低：僅單次量測，常見誤差約 ±5°"
        lv = "high" if d >= 20 else "watch" if d >= 8.3 else "normal"
        notes, corr = ["差值＝非慣用側 − 慣用側"], ""
        if lv == "high" and not reliable:
            lv, corr = "alert", "量測可靠度低，最高只顯示「示警」；請以標準姿勢多次複測確認"
        margin = max(5.0, 2 * se) if se is not None else 5.0
        if abs(d - 20) <= margin:
            notes.append(f"接近 20° 門檻（±{margin:.0f}° 內），建議複測")
        items.append(_item("gird", "肩內旋活動度缺損 (GIRD)", d, "°", lv, rule, rel=rel, rel_level="medium" if reliable else "low",
                           correction=corr, note="；".join(notes)))

    # ---- 3. 軀幹旋轉 ----
    rel_t = dict(rel="低：軀幹旋轉需深度（z）估計，單鏡頭誤差大", rel_level="low")
    sep_mer, sep_max = kin.get("hip_shoulder_sep_at_mer_deg"), kin.get("max_hip_shoulder_sep_deg")
    rule = "MER 時軀幹旋轉角 <11.5° 示警（GIRD 族群約 2.33°）"
    if sep_mer is None:
        items.append(_na("trunk_mer", "MER 軀幹旋轉角", "°", "無法計算", rule, **rel_t))
    else:
        items.append(_item("trunk_mer", "MER 軀幹旋轉角", abs(sep_mer), "°", "alert" if abs(sep_mer) < 11.5 else "normal", rule,
                           note="以肩線與髖線的方位角差代表軀幹相對骨盆旋轉", **rel_t))
    norm = _trunk_norm(age)
    if sep_max is not None:
        items.append(_item("trunk_max", "最大軀幹解離角（髖肩分離）", sep_max, "°", "info",
                           "常模：9 歲約 23±2°、15 歲以上約 42±3°（9–15 歲為線性內插）；此項無示警門檻，僅供參考",
                           note="請填年齡以顯示常模" if norm is None else f"同年齡參考值約 {norm[0]:.0f}±{norm[1]:.0f}°", **rel_t))

    # ---- 4. 跨步長度（占身高百分比）動態門檻 ----
    pct = kin.get("stride_pct_height")
    stride_m = kin.get("stride_m")
    stride_dist_str = f"實測跨步距離 {stride_m * 100:.1f} cm ({stride_m:.2f} m)" if stride_m is not None else ""
    side = kin.get("stride_basis") == "image_plane_x"
    rel = dict(rel="中：側面機位，影像平面距離（斜拍會低估）" if side else "低：非側面機位，需依賴深度估計；建議用側面機位",
               rel_level="medium" if side else "low")
    rule = "成人（≥15 歲）正常 80–92% 身高；92–98% 注意（前膝煞車提示）；>98% 過度跨步示警；<80% 示警；<66% 高風險。青少年（9–14 歲）66±7.1%"
    if pct is None:
        items.append(_na("stride", "跨步長度", "% 身高", "缺少身高、踝關節資料或 FC 偵測失敗", rule, **rel))
    elif age is None or age < 9:
        items.append(_na("stride", "跨步長度", "% 身高", "請填年齡（需 ≥9 歲）才能套用常模", rule, **rel))
    elif age >= 15:
        if pct < 66:
            lv = "high"
        elif pct < 80:
            lv = "alert"
        elif pct > 98:
            lv = "alert"
        elif pct > 92:
            lv = "watch"
        else:
            lv = "normal"
        note = (f"{stride_dist_str}；" if stride_dist_str else "") + "成人動態門檻：80%–92% 正常；92%–98% 偏長注意（需前膝煞車支撐能力）；>98% 過度跨步示警"
        items.append(_item("stride", "跨步長度", pct, "% 身高", lv, rule, note=note, source=SOURCES["stride_adult"], **rel))
    else:
        lo1, lo2, hi1 = 66 - 7.1, 66 - 14.2, 66 + 7.1
        lv = "high" if pct < lo2 else "alert" if pct < lo1 else "watch" if pct > hi1 else "normal"
        youth_note = f"{stride_dist_str}；青少年常模" if stride_dist_str else "青少年常模"
        items.append(_item("stride", "跨步長度", pct, "% 身高", lv, rule, note=youth_note, source=SOURCES["stride_youth"], **rel))

    # ---- 5. 前腳著地（FC）姿態 ----
    ab = kin.get("shoulder_abduction_at_fc_deg")
    rule = "肩垂直外展角 76–88° 為正常區間，超出即示警"
    if ab is None:
        items.append(_na("abduction_fc", "FC 肩外展角", "°", "無法計算", rule))
    else:
        items.append(_item("abduction_fc", "FC 肩外展角", ab, "°", "normal" if 76 <= ab <= 88 else "alert", rule,
                           rel="低：以上臂與軀幹軸夾角近似", rel_level="low", note="上臂與軀幹向下軸的夾角（手臂水平＝90°）"))
    fl = kin.get("elbow_flexion_at_fc_deg")
    if fl is not None:
        items.append(_item("elbow_flexion_fc", "FC 肘屈曲角", fl, "°", "info", "理想約 90°（未提供示警門檻）", rel="中", rel_level="medium"))
    items.append(_na("er_fc", "FC 肩外旋角", "°", "肩軸向旋轉無法由骨架點量測（理想約 45°）"))

    # ---- 5b. 出手角度（Release Angle）：z = |實測 − 平均| / SD ----
    ra = kin.get("release_angle_deg")
    rule = f"z = |實測 − 常模平均| / 常模 SD；z < {Z_WATCH:g} 正常，{Z_WATCH:g} ≤ z ≤ {Z_ALERT:g} 注意，z > {Z_ALERT:g} 示警"
    rel = dict(rel="中：後方或正面機位的影像平面角度，不需深度估計；側面機位無法量測", rel_level="medium")
    spec = (RELEASE_ANGLE_NORMS.get(group) if group else None) or RELEASE_ANGLE_NORMS.get("all")
    if ra is None:
        items.append(_na("release_angle", "出手角度", "°", kin.get("release_angle_note") or "需要後方或正面機位", rule, **rel))
    elif not spec:
        items.append(_item("release_angle", "出手角度", ra, "°", "n/a", rule, **rel,
                           note="尚未設定出手角度常模：請把平均與標準差填入 thresholds.RELEASE_ANGLE_NORMS"))
    else:
        mean, sd, src = spec["mean"], spec["sd"], spec.get("source") or _PENDING
        bp, corr = (spec.get("by_pitch") or {}).get(meta.get("pitch_type") or ""), []
        if bp:
            (mean, sd), _ = bp, corr.append(f"採用{pt[0] if pt else meta.get('pitch_type')}專屬常模")
        else:
            corr.append("此球種沒有專屬常模，使用整體常模；不同球種的出手角度會不同，請謹慎解讀" if meta.get("pitch_type") else "未選球種，使用整體常模")
        if not sd or sd <= 0:
            items.append(_na("release_angle", "出手角度", "°", "常模標準差需大於 0", rule, **rel))
        else:
            z, lv = z_score(ra, mean, sd)
            side = "偏高" if ra > mean else "偏低" if ra < mean else "等於平均"
            items.append(_item("release_angle", "出手角度", ra, "°", lv, rule + f"；常模 {mean:g}±{sd:g}°", source=src, correction="；".join(corr), z=z, **rel,
                               note=f"z = {z:.2f}，比常模平均{side} {abs(ra - mean):.1f}°。定義：BR 瞬間投球肩到手的連線高於水平的角度，0° 為側投，90° 為正上手"))

    # ---- 6. PEVT 迴歸式 ----
    reg = m.get("regression_pevt") or {}
    rule = reg.get("formula", "") + "；" + reg.get("cycle", "")
    if reg.get("predicted") is None:
        items.append(_na("pevt_model", "預測峰值肘外翻力矩（迴歸式）", "", reg.get("note") or "輸入不足", rule))
    else:
        i = reg["inputs"]
        off = reg.get("mer_offset_deg") or 0
        items.append(_item(
            "pevt_model", "預測峰值肘外翻力矩（迴歸式）", reg["predicted"], "N·m", "info", rule,
            rel="低：MER 為前臂方向估計值；MER 每差 10°，預測值差約 16.7", rel_level="low",
            correction=f"MER 先扣除基準 {off:g}° 再代入" if off else "",
            note=(f"MER {i['mer_deg']}°（{'手動輸入' if i['mer_source'] == 'manual' else '前臂方向估計'}）、BR 屈曲 {i['elbow_flexion_at_br_deg']}°、"
                  f"PEVT 屈曲 {i['elbow_flexion_at_pevt_deg']}°、EFtime {i['ef_time_pct']}%；逆向動力學實測峰值 {reg.get('measured_peak_valgus_torque_Nm')} N·m。"
                  "此式的 MER 是肩盂肱關節外旋角，本系統只能用前臂方向近似；"
                  "尺度與上方實測成人逆向動力學常模（肘內翻力矩約 64 N·m）定義不同，請勿與上方實測值直接比較")))

    # ---- 7. 球種 / 球速 / 轉速 ----
    if pt:
        items.append(_item("pitch_type", f"球種：{pt[0]}", None, "", "info", "同一球種才適合互相比較；出手角度與手臂軌跡會因球種不同而改變",
                           note="速球系：可直接對照常模" if pt[1] else "非速球：常模僅供參考，請與該投手同球種的歷史數據比較"))
    kph, rpm, hs = meta.get("ball_speed_kph"), meta.get("spin_rpm"), m.get("peak_hand_speed_m_s")
    if kph:
        mph = kph / 1.609344
        if 20 <= kph <= 200:
            note = (f"實測球速 {kph:.1f} km/h ({mph:.1f} mph)；手速峰值 {hs:.1f} m/s ({hs * 3.6:.1f} km/h / {hs * 2.23694:.1f} mph) ≈ 球速的 {hs / (kph / 3.6):.0%}；"
                    "比值明顯偏低可能代表幀率不足或縮放誤差（可作為校正係數的參考）；僅供同一投手跨次比較") if hs else f"實測球速 {kph:.1f} km/h ({mph:.1f} mph)；缺少手速資料"
            items.append(_item("ball_speed", "球速對照", kph, "km/h", "info", "選填的雷達槍球速 (km/h / mph)", rel="中：外部量測值", rel_level="medium", note=note))
        else:
            items.append(_na("ball_speed", "球速對照", "km/h", "球速超出 20–200 km/h (12.4–124.3 mph)，請確認單位"))
    if rpm:
        items.append(_item("spin", "轉速", rpm, "rpm", "info", "選填；僅記錄，未納入評估", rel="中：外部量測值", rel_level="medium"))

    summ = summarize(items)
    return {"overall": summ["overall"], "items": items, "flagged": summ["flagged"],
            "calibration_factor": cf, "age_group": group, "kinetic_norm_set": set_name,
            "references": ["逆向動力學：" + REFERENCES["inverse_dynamics"], "體段參數：" + REFERENCES["bsp"], "PEVT 迴歸式：" + REFERENCES["pevt_model"]],
            "disclaimer": "系統常模僅供運動力學篩檢與同一投手的跨次趨勢追蹤，不能取代專業臨床評估。"}
