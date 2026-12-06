"""常模評估 (thresholds.py) — PitchMetrics 風險評估的閾值與分級。

設計原則（重要，請先讀）：
1. 只有「成人肘外翻力矩 PEVT」有文獻支撐的常模區間，才給出
   normal / watch / alert 分級：成人 55–65 N·m
   （Aguinaldo & Chambers, 2009；Chalmers et al., 2017）。
2. 其他指標（跨步、肩外展、髖肩分離、肘屈曲、內側力、GIRD）
   在現有 32 筆文獻中沒有可直接套用的切點，因此只回報數值、
   level 一律為 "info"，不做風險分級、不編造切點。
   這些數值適合「同一投手前後比較」，不等同臨床診斷。
3. 青少年（age < 18）不套用成人 PEVT 區間：數值照常回報，
   level 上限為 "watch"，並在 note 明確說明成人常模不適用。
4. 每個閾值都在註解標註來源；二手／機構來源（Wikipedia、
   ScienceDaily、Driveline 等）不用作閾值依據。
   參見 docs/REFERENCES_AUDIT.md。

回傳格式對應 src/types/biomech.ts 的 AssessmentResult：
    {overall, items, flagged, calibration_factor, age_group,
     kinetic_norm_set, references, disclaimer}
"""

# --- 文獻依據（APA 7；Escamilla 2007 已依稽核修正作者與 DOI，
#     但本檔未引用該筆，僅列於 REFERENCES.md 定版清單）---
REF_AGUINALDO_2009 = (
    "Aguinaldo, A. L., & Chambers, H. (2009). Correlation of throwing "
    "mechanics with elbow valgus load in adult baseball pitchers. "
    "The American Journal of Sports Medicine, 37(10), 2043–2048. "
    "https://doi.org/10.1177/0363546509336721"
)
REF_CHALMERS_2017 = (
    "Chalmers, P. N., Wimmer, M. A., Verma, N. N., Cole, B. J., Romeo, A. A., "
    "Cvetanovich, G. L., & Pearl, M. L. (2017). The relationship between "
    "pitching mechanics and injury: A review of current concepts. "
    "Sports Health, 9(3), 216–221. https://doi.org/10.1177/1941738116686545"
)
REF_NEBEL_2026 = (
    "Nebel, A. R., & Schmitt, A. C. (2026). Predicting elbow valgus torque "
    "from upper extremity baseball pitching kinematics using markerless "
    "motion capture. Sports Medicine and Health Science, 8(4), 426–430. "
    "https://doi.org/10.1016/j.smhs.2025.02.006"
)
REF_DIETZ_2022 = (
    "Dietz, Z., DeWeese, D., Shaw, N., Huth, C., Ball, J., Reeves, V., "
    "Monti, R., & Bitzel, R. (2022). Stride length and torso biomechanics "
    "as they relate to medial elbow injuries in adolescent aged baseball "
    "pitchers: A clinical commentary. International Journal of Sports "
    "Physical Therapy, 17(4), 540–550. https://doi.org/10.26603/001c.35258"
)
REF_WINTER_2009 = (
    "Winter, D. A. (2009). Biomechanics and motor control of human "
    "movement (4th ed.). John Wiley & Sons."
)

# 成人 PEVT 常模區間（N·m）。來源：Aguinaldo & Chambers (2009)；
# Chalmers et al. (2017) 回顧。見 docs/REFERENCES_AUDIT.md。
PEVT_ADULT_NORMAL_MAX = 65.0
PEVT_ADULT_WATCH_MAX = 80.0  # 65–80 為觀察帶：高於常模上限但未達高風險；
# > 80 為 alert。80 這個切點是保守的操作型切點（常模上限 + 約 25%），
# 不是文獻直接給出的切點，使用時請與教練／臨床人員共同解讀。

DISCLAIMER = (
    "單鏡頭姿態估計＋二次微分推算，數值適合「同一投手的前後比較」，"
    "不等同動作捕捉實驗室絕對值，也不是臨床診斷。風險分級僅供教練"
    "參考，青少年請勿套用成人常模；有疼痛或疑慮請就醫。"
)

_LEVEL_RANK = {"n/a": 0, "info": 0, "normal": 1, "watch": 2, "alert": 3, "high": 4}


def _round(value, digits=2):
    if value is None:
        return None
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if v != v:  # NaN
        return None
    return round(v, digits)


def _age_group(meta):
    try:
        age = float(meta.get("age")) if meta.get("age") is not None else None
    except (TypeError, ValueError):
        age = None
    if age is None:
        return None
    return "youth" if age < 18 else "adult"


def _item(key, label, unit, level, rule, value, source=None, note=None,
          reliability=None, value_raw=None):
    return {
        "key": key,
        "label": label,
        "unit": unit,
        "level": level,
        "rule": rule,
        "value": _round(value),
        "value_raw": _round(value_raw) if value_raw is not None else _round(value),
        "source": source,
        "reliability": reliability,
        "note": note,
        "z_score": None,
    }


def assess(metrics, meta=None, calibration_factor=1.0):
    """由 biomech.run() 的 metrics 產出 AssessmentResult。

    metrics: biomech.run 回傳的 metrics dict。
    meta: SessionMeta（需 age / handedness 等；缺失亦可）。
    calibration_factor: core.dynamics() 已套用的校正係數（僅記錄）。
    """
    meta = dict(meta or {})
    metrics = dict(metrics or {})
    age_group = _age_group(meta)
    items = []

    # --- 1. 峰值肘外翻力矩 PEVT：唯一有文獻常模的分級指標 ---
    pevt = metrics.get("peak_elbow_varus_torque_Nm")
    reg = metrics.get("regression_pevt") or {}
    pred = reg.get("predicted")
    if pevt is not None:
        if age_group == "youth":
            level = "watch" if pevt > PEVT_ADULT_NORMAL_MAX else "normal"
            rule = (
                "青少年不套用成人常模（55–65 N·m）；"
                "此處僅標示是否超過成人常模上限，"
                "上限為 watch，不做 alert 分級"
            )
            note = "青少年常模與成人不同，請以同齡比較或諮詢專業人員"
        else:
            if pevt <= PEVT_ADULT_NORMAL_MAX:
                level = "normal"
            elif pevt <= PEVT_ADULT_WATCH_MAX:
                level = "watch"
            else:
                level = "alert"
            rule = (
                f"成人常模 55–65 N·m；≤{PEVT_ADULT_NORMAL_MAX:.0f} normal、"
                f"≤{PEVT_ADULT_WATCH_MAX:.0f} watch、>{PEVT_ADULT_WATCH_MAX:.0f} alert"
            )
            note = None
        items.append(_item(
            "pevt_varus_torque", "峰值肘外翻力矩 (PEVT)", "N·m", level, rule,
            pevt, source="Aguinaldo & Chambers (2009); Chalmers et al. (2017)",
            note=note,
            reliability="medium",  # 單鏡頭估計：Nebel & Schmitt (2026) R² = 0.593
        ))
    if pred is not None:
        items.append(_item(
            "regression_pevt_predicted", "迴歸預測 PEVT", "N·m", "info",
            "Nebel & Schmitt (2026) 迴歸式預測值，僅供與實測值對照，不分級",
            pred, source="Nebel & Schmitt (2026)",
            note=f"實測峰值 {pevt} N·m" if pevt is not None else None,
            reliability="medium",
        ))

    # --- 2. 其餘指標：只回報數值，不分級（無文獻切點，不編造） ---
    kin = metrics.get("kinematics") or {}
    items.append(_item(
        "medial_force_pct_bw", "峰值肘內側力", "%BW", "info",
        "僅回報佔體重百分比，不分級", metrics.get("peak_elbow_medial_force_pct_BW"),
        source="Winter (2009) 方法；切點未定", reliability="medium",
    ))
    items.append(_item(
        "stride_pct_height", "跨步長度", "% 身高", "info",
        "僅回報佔身高百分比，不分級；請做同一投手前後比較",
        kin.get("stride_pct_height"), source="Dietz et al. (2022)",
        note="跨步與軀幹生物力學相關，但本版本未設定切點",
        reliability="medium",
    ))
    items.append(_item(
        "shoulder_abduction_fc", "FC 時肩外展角", "deg", "info",
        "僅回報數值，不分級", kin.get("shoulder_abduction_at_fc_deg"),
        source="—", reliability="medium",
    ))
    items.append(_item(
        "hip_shoulder_sep_max", "最大髖肩分離角", "deg", "info",
        "僅回報數值，不分級", kin.get("max_hip_shoulder_sep_deg"),
        source="—", reliability="medium",
    ))
    items.append(_item(
        "elbow_flexion_fc", "FC 時肘屈曲角", "deg", "info",
        "僅回報數值，不分級", kin.get("elbow_flexion_at_fc_deg"),
        source="—", reliability="medium",
    ))

    # --- 3. GIRD：雙側內旋差（需投手檔案有雙側量測才計算） ---
    ir_throw = meta.get("ir_rom_throw_deg")
    ir_other = meta.get("ir_rom_other_deg")
    if ir_throw is not None and ir_other is not None:
        try:
            deficit = float(ir_other) - float(ir_throw)
        except (TypeError, ValueError):
            deficit = None
        items.append(_item(
            "gird_deficit", "雙側肩內旋差 (GIRD)", "deg", "info",
            "僅回報雙側差值，不分級；臨床判讀請由專業人員執行",
            deficit, source="—",
            note=f"投擲側 {ir_throw}°、非投擲側 {ir_other}°",
            reliability="low",
        ))

    # --- 總評：取各分級指標中最嚴重者；只有 info/normal 時為 normal ---
    graded = [it for it in items if it["level"] in ("normal", "watch", "alert", "high")]
    if not graded:
        overall = "n/a"
    else:
        overall = max((it["level"] for it in graded), key=lambda lv: _LEVEL_RANK[lv])
    flagged = [it["key"] for it in items if it["level"] in ("watch", "alert", "high")]

    return {
        "overall": overall,
        "items": items,
        "flagged": flagged,
        "calibration_factor": float(calibration_factor or 1.0),
        "age_group": age_group,
        "kinetic_norm_set": "Collegiate/Adult" if age_group != "youth" else "Youth (adult norms not applied)",
        "references": [
            REF_AGUINALDO_2009,
            REF_CHALMERS_2017,
            REF_NEBEL_2026,
            REF_DIETZ_2022,
            REF_WINTER_2009,
        ],
        "disclaimer": DISCLAIMER,
    }
