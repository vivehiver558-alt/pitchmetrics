# 給 AI Studio 的提示詞（PitchMetrics Python 核心整合與修復）

> 使用方式：把下方分隔線內的全文貼到 AI Studio，並一併附上原始 `biomech.py`、`thresholds.py`、`core.py` 三份檔案（若專案裡的版本與附件不同，以附件為準）。

---

你正在維護 PitchMetrics（棒球投手單鏡頭生物力學與受傷風險評估系統，React + Vite + TypeScript + Pyodide + Firebase）。前端 `src/services/pyodideService.ts` 會從網站根目錄 fetch `/biomech.py`、`/thresholds.py`、`/core.py` 三份 Python 檔案載入 Pyodide，然後呼叫 `core.finalize(framesJson, metaJson)`、`core.dynamics(rawCsv, metaJson, paramsJson)`、`core.merge(payloadJson)`，全部是 JSON 字串進出。

這三份原始 Python 檔案已經過外部整合測試，結論是：三份是一套、邏輯正確、`finalize → dynamics → merge` 用合成資料（120 幀 @240fps）可完整跑通。請以我附上的原始三份檔案為唯一準則（source of truth）整合進專案，不要自行重寫演算法或常模數值；專案中若存在介面不同的重建版 `core.py` / `thresholds.py`，請用原始版取代。完成後逐項修復下列問題，並逐項回報修法與測試結果。

## 一、必須修復（P0）

1. **`thresholds.assess` 參數順序必須全專案一致**
- 正確簽名是 `assess(meta, m, calibration_factor=None)`：第一個參數是投手 meta、第二個是 biomech 的 metrics。
- `core.dynamics()` 的呼叫必須是 `thresholds.assess(meta, metrics, calibration_factor=cf)`。
- 嚴禁反序呼叫：反序不會報錯，但會靜默算錯 — 實測項目由 15 項掉到 11 項且全數變 n/a、overall 變 n/a，看起來像正常報告其實什麼都沒判。修完請加一個防呆（例如在 assess 開頭檢查第一個參數應含 age/handedness 等 meta 欄位、第二個參數應含 phases/kinematics，否則 raise ValueError），讓以後反序呼叫會大聲失敗而不是靜默降級。

2. **校正係數（calibration_factor）只能套用一次，且口徑一致**
- 現況：`core.dynamics()` 把 cf pop 出來後只傳給 `thresholds.assess()`，assess 只縮放 phases 的動力學項目（value = raw × cf，value_raw 保留原始值）；但 metrics 頂層的 `peak_elbow_varus_torque_Nm` 等 headline 峰值沒有被縮放。cf ≠ 1 時，headline 峰值與 assessment 項目的值會對不起來（實測 cf=1.5：項目 0.7 → 1.05，headline 仍是 0.7）。
- 請選定單一縮放點並統一：同一個指標在 metrics 頂層、phases、assessment 三處的值必須一致；同時嚴禁在 core 先乘一次、assess 再乘一次的雙重縮放（實測會變成 ×cf²，cf=1.5 時 50.0 會變 112.5，等級還會誤翻 normal → high）。
- 驗收：cf=1.0 時所有輸出與目前相同；cf=1.5 時同一指標三處一致且只放大 1.5 倍。

3. **`core.dynamics()` 對 params 做白名單過濾**
- 現況：`biomech.run(df, meta, **params)` 直接展開前端傳入的參數，多傳任何一個未知 key 就 `TypeError` 全崩；目前只是剛好前端傳的 key 都在合法範圍內。
- 請改為只轉交 `biomech.run()` 簽名內的參數（cutoff_hz, ball_kg, fc_ms, br_ms, mer_ms, mer_deg, mer_offset_deg, ball_offset_m, despike），未知 key 忽略並在回傳的 warnings／註記中記錄，不要讓它 crash。

4. **`thresholds` 的 PEVT 項目 KeyError**
- `regression_pevt.predicted` 有值但 `inputs` 缺失時，目前直接 `reg["inputs"]` 會 KeyError 讓整個 dynamics 崩掉。請改為防禦性取值：inputs 缺失時該項目降級為 n/a 並在 note 說明原因，不得影響其他項目。

5. **文獻出處不得倒退：references 換成完整 APA 7**
- 原始 thresholds 回傳的 references 只有 3 條通用敘述（例如「牛頓-歐拉上肢逆向動力學計算模型」），各項目的 source 多為佔位字串「系統運動學常模基準」。請改為下列 5 筆完整 APA 7 書目，並讓每個 assessment item 的 source 指向真正對應的文獻（PEVT 常模 → Aguinaldo & Chambers, 2009 與 Chalmers et al., 2017；PEVT 迴歸式／無標記捕捉 → Nebel & Schmitt, 2026；跨步 → Dietz et al., 2022；逆向動力學方法與體段參數 → Winter, 2009）：
- Aguinaldo, A. L., & Chambers, H. (2009). Correlation of throwing mechanics with elbow valgus load in adult baseball pitchers. The American Journal of Sports Medicine, 37(10), 2043–2048. https://doi.org/10.1177/0363546509336721
- Chalmers, P. N., Wimmer, M. A., Verma, N. N., Cole, B. J., Romeo, A. A., Cvetanovich, G. L., & Pearl, M. L. (2017). The relationship between pitching mechanics and injury: A review of current concepts. Sports Health, 9(3), 216–221. https://doi.org/10.1177/1941738116686545
- Nebel, A. R., & Schmitt, A. C. (2026). Predicting elbow valgus torque from upper extremity baseball pitching kinematics using markerless motion capture. Sports Medicine and Health Science, 8(4), 426–430. https://doi.org/10.1016/j.smhs.2025.02.006
- Dietz, Z., DeWeese, D., Shaw, N., Huth, C., Ball, J., Reeves, V., Monti, R., & Bitzel, R. (2022). Stride length and torso biomechanics as they relate to medial elbow injuries in adolescent aged baseball pitchers: A clinical commentary. International Journal of Sports Physical Therapy, 17(4), 540–550. https://doi.org/10.26603/001c.35258
- Winter, D. A. (2009). Biomechanics and motor control of human movement (4th ed.). John Wiley & Sons.
- 前端 `RiskAssessment.tsx` 已有「文獻依據與免責聲明」卡片會顯示 `assessment.references` 與 `assessment.disclaimer`，請確保換版後該卡片顯示的是上述 APA 書目，disclaimer 保留。

## 二、邏輯一致性（P1，不要擅自改臨床數值）

6. **成人 cap 是死碼**：thresholds 中「成人暫用青少年常模時等級最高只到 watch」的分支，因為 KINETIC 已有 adult 常模而永遠不會執行。請刪除該死碼，或改成真正會生效的條件，並在回覆中說明你的處理。
7. **年齡切點不一致**：動力學常模以 ≥18 歲為成人，跨步門檻以 ≥15 歲為成人，15–17 歲會同時套到兩套標準。請統一為同一切點；若有臨床理由必須保留差異，請在受影響項目的 rule／note 中明示兩套切點，不要默默不一致。
8. **`trunk_max` 靜默消失**：`max_hip_shoulder_sep_deg` 為 None 時該項目直接不見。請比照其他項目，輸出 level = "n/a" 的佔位項目並說明無法計算的原因。
9. **z_score 邊界與 release angle**：`z_score` 在 z 恰好 = 2.0 時回 watch，但動力學 +2SD 的 high 門檻用的是 ≥，兩處不一致，請統一邊界定義並寫進 rule 文字。另外 `RELEASE_ANGLE_NORMS` 目前全為 None（出手角度恆為 n/a）— 這是刻意的未設定狀態，請保留 n/a 行為、不要編造常模數值，但不要讓相關程式碼變成誤導性的死碼，在註解中標明待填。

## 三、前端接合（P1）

10. **`core.merge()` 沒有前端呼叫者**：`pyodideService.ts` 有 `runMultiCameraMerge`，但 `MultiCamSync.tsx` 從未呼叫它。請把多機位合併接上，payload 格式必須照 core.py 的契約：`{"cams": {"A": {...}, "B": {...}, "C": {...}}}`，每個機位含 `raw_csv`、`dyn`（該機位 dynamics 的完整 metrics，內含 events 與 assessment）、`meta`（含 fps）、`adjust_ms`、`vis`；合併結果的 checks／notes／sync 要顯示在 UI 上。若評估後認為不應在此次接上，請在回覆中明確說明原因，不要默默跳過。

## 四、絕對不要改的東西（約束）

- 不要改 `biomech.py` 的演算法：牛頓–歐拉流程、BSP 參數、濾波、事件偵測、手+球合成慣量、缺口填補與 Hampel 去突波，全部保留。
- 不要改任何常模／門檻數值：KINETIC 常模表（青少年與成人各 phases 的 mean／SD／alert）、跨步門檻（成人 80–92%、>98% 示警、<66% 高風險；青少年 66±7.1%）、GIRD 門檻（≥20° high、8.3–20° watch）、FC 肩外展 76–88°、軀幹旋轉 <11.5° 示警、PEVT 迴歸式係數，全數保留原文。
- 不要改 JSON 介面形狀：`finalize` 回傳 {metrics, raw_csv, kinematics_csv, legacy_csv}；`dynamics` 回傳 {csv, metrics} 且 metrics.assessment 必須符合前端 `AssessmentResult` 型別 {overall, items, flagged, calibration_factor, age_group, kinetic_norm_set, references, disclaimer}；`analyze` 的 metrics 9 個 key（frames, duration_s, effective_fps, peak_wrist_speed_torso_per_s, peak_wrist_speed_frame, max_elbow_angle_deg, min_elbow_angle_deg, max_hip_shoulder_sep_deg, mean_landmark_visibility）必須與 `src/types/biomech.ts` 的 SessionData.metrics 完全一致。
- 三份 Python 檔案必須繼續放在可由 `/biomech.py`、`/thresholds.py`、`/core.py` fetch 到的位置，且在 Pyodide（numpy 1.26）環境可運行；注意 `np.trapz` 在 NumPy 2.0 已移除，現有 `getattr(np, "trapezoid",...)` 的寫法要保留。

## 五、驗收方式（請在回覆中逐項給結果）

用合成資料（120 幀 @240fps、33 個 landmark 的假投球軌跡、80 kg／180 cm／右投／側面機位）跑：
a. finalize → dynamics（cf=1.0）→ dynamics（手動 FC／MER／BR）→ merge（A+B 兩機位），四步都不得報錯，assessment 項目數應為 14–15 項（不得全 n/a）。
b. 同一筆資料 cf=1.5 重跑 dynamics，驗證同一指標在頂層／phases／assessment 三處一致、无雙重縮放。
c. dynamics 傳入一個未知參數 key，驗證不 crash 且有記錄。
d. regression_pevt 只有 predicted、沒有 inputs 的資料，驗證 dynamics 不 crash。
e. 成人（22 歲）與青少年（14 歲）各跑一次，驗證 kinetic_norm_set 分別為 adult／youth 且分級確實不同。
f. 在 App 實際上傳一支真實投球影片跑完整分析，確認 RiskAssessment 畫面顯示新的 APA 文獻卡片。

回覆格式：先給「已修復／未修復」逐項清單（對應上面 1–10 的編號），每項附上改了哪個檔案、改法摘要與對應的驗收結果；有你無法決定或需要我補資料的地方，集中列在最後，不要自行編造數值或文獻。
