# PitchMetrics 參考文獻 — 整合稽核與程式對應表

> 來源：使用者 2026-12-04 提供的已清理 APA 7 清單（32 筆，已排除驗證碼頁面等無關內容、已合併重複文獻）。
> 原始清單全文另存於 `docs/REFERENCES.md`，本檔不改動原文，只做稽核與對應。

## 總覽
- 共 32 筆：英文 29 筆、中文 3 筆（方程毅，2016；蕭惠文等，2020；蕭惠文等，2024）
- 年份範圍：2007–2026，含基礎理論 Winter (2009)
- 主題分布：UCL / Tommy John 與肘外翻力矩、投球生物力學與傷害風險、工作量與疲勞、青少年投手、無標記動作捕捉

## 已查證的問題（需修正，勿直接引用現版本）

### 1. Escamilla et al. (2007) — 作者不完整 + DOI 錯誤（已於 2026-12-04 修正進 REFERENCES.md）
- 原清單寫法：`Escamilla, R. F., Barrentine, S., & Andrews, J. (2007).... https://doi.org/10.1177/036354606293025`
- 實際：作者共 7 人 — Escamilla, Barrentine, **Fleisig, Zheng, Takada, Kingsley**, & Andrews
- 正確 DOI：`10.1177/0363546506293025`（清單少了 `5`，現 DOI 連不到原文）
- APA 7 規定 21 人以下作者需全列，此筆必須補齊。

### 2. 待進一步逐筆核對（尚未查證，不要視為錯誤）
- Zaremski et al. (2024) 頁碼寫 `1–7`，AJSM 正式版通常有正式頁碼，建議以 DOI 連結頁為準再核對。
- Oeding et al. (2023) 標 `[Abstract]` 且無期刊／DOI 資訊，若要放進正式報告，建議補齊發表出處或改列會議摘要格式。
- Wikipedia (2026) 與 ScienceDaily / Driveline / Kinetic Arm / Rothman 等屬二手／機構來源：可用於背景說明，不宜作為 `thresholds.py` 常模閾值的學術依據。

## 與程式的對應（重建 thresholds.py / references[] 時用）

程式現況：`AssessmentResult.references: string[]` 在 `src/types/biomech.ts` 有定義，但
`RiskAssessment.tsx` 沒有任何地方渲染 references，UI 看不到文獻出處。

| 程式指標 / 功能 | 主要支撐文獻 |
|---|---|
| 肘外翻力矩 PEVT / 肘內側力、成人常模 55–65 N·m | Aguinaldo & Chambers (2009); Werner 系統概念見 Chalmers et al. (2017); Nebel & Schmitt (2026) |
| 無標記／單鏡頭偵測推估力矩的可行性 | Nebel & Schmitt (2026) — markerless 預測 PEVT, R² = 0.593 |
| 跨步長度 % 身高、軀幹生物力學 | Dietz et al. (2022); Scarborough et al. (2021) |
| 球速與 UCL 重建風險 | Chalmers et al. (2016); Sgroi et al. (2015) |
| 工作量、投球量、疲勞 | Zaremski et al. (2024); Birfer et al. (2019); Escamilla et al. (2007); 蕭惠文等 (2024) |
| 青少年投手肘痛 / Little League elbow | Koseki et al. (2024); American Academy of Pediatrics (2011) |
| 逆向動力學方法基礎 | Winter (2009) |
| UCL 盛行率、Tommy John 背景與結果 | Conte et al. (2015); Liu et al. (2016); Cage et al. (2024); Adler (2024, MLB 報告) |
| AI 教練建議的臨床詮釋 | Bullock et al. (2025); Dias et al. (2023); Chalmers et al. (2017) |

## 建議的下一步整合方式
1. 先修正 Escamilla (2007) 的作者與 DOI，再把清單視為定版。
2. 將定版清單做成 `src/data/references.ts`（結構化：id / apa / doi / topics），
讓 `RiskAssessment` 能依每個 AssessmentItem 的 key 連結到對應文獻，而不是只顯示一串文字。
3. `thresholds.py` 重建時，每個閾值註解標註來源文獻 id，避免常模數字無出處。
