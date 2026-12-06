# 出手角度常模數據擷取（供 thresholds.py 的 RELEASE_ANGLE_NORMS 使用）

擷取日期：2026-12-04。所有數值均自論文原文／全文表格核對，未經核對者不列入。

## 0. 定義對照（最重要，先看這段）

PitchMetrics 的 `release_angle_deg` 定義（thresholds.py 原註解）：
> BR 瞬間「投球肩 → 手」連線高於水平面的角度；0° = 側投、90° = 正上手；由後方（A）或正面（C）機位量測。

文獻的 arm slot 有三種不同定義，不可混用：
1. **垂直軸定義（光學／無標記動捕）**：肩→手向量與「垂直線」的夾角。與 PM 定義互補：`PM 角度 = 90° − 文獻值`。✅ 可換算使用。
2. **IMU 前臂定義（motus）**：前臂與水平面的夾角。量的是前臂、不是肩→手連線。❌ 不可直接填入，僅供參考。
3. **MLB Hawk-Eye arm angle**：手臂相對水平的角度，定義接近 PM，但公開數據為職業層級平均（約 39.0° ± 10.9°），來源為公開數據彙整研究，非本清單文獻，此處不採用。

PM 量測另有近似：用 2D 影像平面（A/C 機位）近似文獻的 3D 額狀面角度，且「手」取指關節中點而非手腕／手心。因此填入的常模可靠度應標為「中」，並在 note 註明定義換算。

## 1. ✅ 可填入 RELEASE_ANGLE_NORMS 的數據（定義 1，已換算）

| 分組 | 文獻值（相對垂直） | 換算後 PM 值 | 樣本 | 方法／情境 | 來源 |
|---|---|---|---|---|---|
| youth（高中） | 50° ± 11° | **40° ± 11°** | n=130 高中投手 | 3D 動捕 480 Hz、投手丘快球 8–12 球 | Manzi et al. (2023) |
| adult（大學） | 59.4° ± 9.3° | **30.6° ± 9.3°** | n=51 NCAA D1、509 顆快球 | KinaTrax 無標記、實戰比賽 | Giordano et al. (2024) |
| adult（職業，備選） | 58° ± 14° | **32° ± 14°** | n=288 職業投手 | 3D 動捕、投手丘快球 | Manzi et al. (2023) |

建議填法：youth 用 Manzi 高中組（40 ± 11）；adult 用 Giordano 大學組（30.6 ± 9.3，無標記法與 PM 最接近），職業組（32 ± 14）列入 source 註記交叉佐證。兩份 adult 數據換算後接近（30.6 vs 32），互為佐證。
注意：三份數據全部來自**快球**；by_pitch 僅 fastball 有常模，其餘球種應維持用整體常模並加註，或維持 n/a。

```python
RELEASE_ANGLE_NORMS = {
    "youth": {"mean": 40.0, "sd": 11.0,
              "source": "Manzi et al. (2023) 高中投手 arm slot 50±11°（相對垂直，3D 動捕）；PM 定義為相對水平，換算 90−50=40°"},
    "adult": {"mean": 30.6, "sd": 9.3,
              "source": "Giordano et al. (2024) 大學投手 arm slot 59.4±9.3°（相對垂直，KinaTrax 無標記實戰）；換算 90−59.4=30.6°；職業組 Manzi et al. (2023) 換算 32±14° 交叉佐證"},
    "all": None,  # 不混齡合併；未填年齡時維持 n/a
}
```

新增書目（不在原 32 筆清單內，填入前需加入 REFERENCES）：
- Manzi, J. E., Ruzbarsky, J. J., Krichevsky, S., Sudah, S. Y., Estrada, J., Wang, Z., Moran, J., Kunze, K. N., Ciccotti, M. C., Chen, F. R., & Dines, J. S. (2023). Kinematic and kinetic comparisons of arm slot position between high school and professional pitchers. Orthopaedic Journal of Sports Medicine, 11(10). https://doi.org/10.1177/23259671221147874
- Giordano, K. A., Schmitt, A., Nebel, A., Yanagita, Y., & Oliver, G. D. (2024). Normative in-game data for collegiate baseball pitchers using markerless tracking technology. Orthopaedic Journal of Sports Medicine, 12(10). https://doi.org/10.1177/23259671241274137

## 2. 擷取到但「不是」出手角度的數據（不可填入，僅供其他項目參考）

出處：Dias et al. (2023) 系統性回顧 Table 3（Ball Release 段），除特別註明外皆為全文表格核對值。

| 變數 | 數值 | 情境 | 為何不可填 release angle |
|---|---|---|---|
| IMU arm slot（前臂 vs 水平） | Dowling et al. (2018)，95 名高中：平地 9m 55±6°、18m 50±5°、27m 48±5°、37m 46±6°、46m 44±7° | 平地遠投，**無投手丘數據** | 量測對象是前臂、且是遠投不是投球 |
| IMU arm slot（前臂 vs 水平） | Leafblad et al. (2019)：投手丘 51±15°；平地 27m 50±13°、37m 48±13°、46m 48±14° | 含投手丘 | 同上，前臂定義 |
| 肩外展 @BR | 投手丘：Cross (2019) 92±7°；Fleisig (2011) 88±7°；Fleisig (2017) 91±10° | 投手丘快球 | 是關節角度（上臂 vs 軀幹），不是肩→手連線角度 |
| 軀幹前傾 @BR | Fleisig (2011) 34±8°；Fleisig (2017) 33±7°（投手丘） | 投手丘 | 軀幹矢狀面角度 |
| 軀幹側傾 @BR | Fleisig (2011) 25±8°；Fleisig (2017) 25±8°（投手丘） | 投手丘 | 軀幹額狀面角度；注意與下行 25±9 數字相近但完全不同變數 |
| 軀幹內旋 @BR | 青少年 8–13.5 歲 25° ± 9°；成人 18–24.8 歲 23° ± 8° | Dietz et al. (2022) Table 2；原始來源分別為 Nissen et al. (2007) 與 Cohen et al. (2019) | 軀幹橫斷面旋轉，不是出手角度；PM 也沒有直接量測此變數的欄位（hip_shoulder_sep 是 FC／MER 的肩髖分離，不同變數） |
| 球速（Sgroi et al., 2015） | 420 名青少年投手，平均 64 ± 10 mph；年齡每 +1 歲 +1.5 mph、身高每 +1 吋 +1.2 mph、髖肩分離 +2.6 mph、跨步 +10% +1.9 mph，四者解釋 78% 球速變異 | 賽季前測量、雙正交高速攝影 | 該研究未報告出手角度常模 |

## 3. 對使用者提供之四組摘要的核對結論

1. Dowling／Dias：樣本（95 名高中、IMU）正確，但 Dias 只是收錄該研究的回顧；Dowling 的是平地遠投 arm slot（前臂定義），沒有投手丘出手角度，不能當 PM 常模。Fleisig 的軀幹仰角差異在 Dias Table 3 有實數（見第 2 節）。
2. Dietz 25° ± 9°：數字正確（Dietz Table 2），但它是「軀幹內旋 @BR」、原始數據來自 Nissen (2007)，引用時應同時標原始來源；且與 PM 的 release_angle 無關。
3. Aguinaldo & Chambers (2009)：該文探討上軀幹旋轉與肘負荷，未提供「肩外展 ~90°」常模；~90° 的肩外展 @BR 數據實際出自 Dias Table 3 的 Cross／Fleisig（88–92°）。
4. Sgroi (2015)：n=420、青少年三維／高速攝影分析正確，但其產出是球速預測因子（見第 2 節），沒有出手角度常模。
