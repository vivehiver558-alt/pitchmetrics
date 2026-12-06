import React from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  TrendingUp,
  Activity,
  Sliders,
  Download,
  RotateCcw,
  Info,
  CheckCircle2,
  Brain,
  Scale,
} from 'lucide-react';
import { DynamicsMetrics, RiskLevel } from '../types/biomech';
import { kphToMph } from '../utils/dynamicsParser';

interface RiskAssessmentProps {
  metrics: DynamicsMetrics;
  calibrationFactor: number;
  onCalibrationChange: (val: number) => void;
  onRecalculateDynamics: () => void;
  onExportCsv: (type: 'kinematics' | 'dynamics' | 'raw' | 'legacy') => void;
  isRecalculating: boolean;
}

export const RiskAssessment: React.FC<RiskAssessmentProps> = ({
  metrics,
  calibrationFactor,
  onCalibrationChange,
  onRecalculateDynamics,
  onExportCsv,
  isRecalculating,
}) => {
  const assessment = metrics.assessment;
  const overall = assessment?.overall || 'normal';
  const items = assessment?.items || [];

  const getRiskBadge = (level: RiskLevel) => {
    switch (level) {
      case 'alert':
      case 'high':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
            <ShieldAlert className="w-3.5 h-3.5" />
            示警 (ALERT)
          </span>
        );
      case 'watch':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
            <AlertTriangle className="w-3.5 h-3.5" />
            注意 (WATCH)
          </span>
        );
      case 'normal':
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
            <ShieldCheck className="w-3.5 h-3.5" />
            正常 (NORMAL)
          </span>
        );
    }
  };

  const getZScoreBadge = (z: number | null | undefined) => {
    if (z === null || z === undefined) return <span className="text-slate-500">—</span>;
    const absZ = Math.abs(z);
    let colorClass = 'text-emerald-400';
    if (absZ >= 2.0) colorClass = 'text-rose-400 font-bold';
    else if (absZ >= 1.5) colorClass = 'text-amber-400 font-semibold';
    return (
      <span className={`font-mono text-xs ${colorClass}`}>
        {z > 0 ? `+${z.toFixed(2)}` : z.toFixed(2)}σ
      </span>
    );
  };

  const PRO_SAFE_VARUS_TORQUE_NM = 76;
  const PRO_SAFE_MEDIAL_FORCE_N = 370;

  const isTorqueExceeding =
    metrics.peak_elbow_varus_torque_Nm !== null &&
    metrics.peak_elbow_varus_torque_Nm > PRO_SAFE_VARUS_TORQUE_NM;
  const isMedialExceeding =
    metrics.peak_elbow_medial_force_N !== null &&
    metrics.peak_elbow_medial_force_N > PRO_SAFE_MEDIAL_FORCE_N;

  return (
    <div className="flex flex-col gap-4 text-slate-200">
      {/* 總體風險概況與關鍵力學數據卡片 */}
      <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4 shadow-lg flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="text-sm font-bold text-white tracking-wide uppercase">
                生物力學與受傷風險綜合評估
              </h2>
            </div>
          </div>
          <div>{getRiskBadge(overall)}</div>
        </div>

        {/* 核心指標 4 宮格 */}
        <div className="grid grid-cols-2 gap-3">
          {/* 肘外翻力矩 */}
          <div
            className={`rounded p-3 flex flex-col border transition-colors ${
              isTorqueExceeding
                ? 'bg-rose-950/30 border-rose-500/80 shadow-[0_0_16px_rgba(244,63,94,0.22)]'
                : 'bg-[#111726] border-slate-800/90'
            }`}
          >
            <span className="text-[11px] text-slate-400 font-medium flex items-center justify-between">
              <span>肘外翻力矩峰值 (PEVT)</span>
              <span
                className={`font-mono text-[10px] ${
                  isTorqueExceeding ? 'text-rose-400 font-bold' : 'text-slate-500'
                }`}
              >
                UCL負荷
              </span>
            </span>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span
                className={`text-2xl font-bold font-mono tracking-tight ${
                  isTorqueExceeding ? 'text-rose-400' : 'text-white'
                }`}
              >
                {metrics.peak_elbow_varus_torque_Nm !== null
                  ? metrics.peak_elbow_varus_torque_Nm.toFixed(1)
                  : '—'}
              </span>
              <span className="text-xs text-slate-400 font-mono">N·m</span>
            </div>
            <div className="text-[10px] text-slate-500 font-mono mt-1">
              發生時間:{' '}
              {metrics.varus_torque_time_rel_BR_ms !== null
                ? `${metrics.varus_torque_time_rel_BR_ms > 0 ? '+' : ''}${metrics.varus_torque_time_rel_BR_ms} ms (rel BR)`
                : '—'}
            </div>
            {metrics.peak_elbow_varus_torque_Nm !== null && (
              <div
                className={`mt-1.5 pt-1.5 border-t text-[10px] font-mono flex items-center gap-1 ${
                  isTorqueExceeding
                    ? 'border-rose-500/40 text-rose-400 font-bold'
                    : 'border-slate-800/80 text-emerald-400'
                }`}
              >
                {isTorqueExceeding ? (
                  <>
                    <AlertTriangle className="w-3 h-3 shrink-0 text-rose-400" />
                    <span>超過職棒安全閾值 (&gt;{PRO_SAFE_VARUS_TORQUE_NM} N·m) · 風險上升</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3 h-3 shrink-0 text-emerald-400" />
                    <span>職棒安全閾值內 (≤{PRO_SAFE_VARUS_TORQUE_NM} N·m)</span>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 肘內側拉力 */}
          <div
            className={`rounded p-3 flex flex-col border transition-colors ${
              isMedialExceeding
                ? 'bg-rose-950/30 border-rose-500/80 shadow-[0_0_16px_rgba(244,63,94,0.22)]'
                : 'bg-[#111726] border-slate-800/90'
            }`}
          >
            <span className="text-[11px] text-slate-400 font-medium flex items-center justify-between">
              <span>肘內側關節力峰值</span>
              <span
                className={`font-mono text-[10px] ${
                  isMedialExceeding ? 'text-rose-400 font-bold' : 'text-slate-500'
                }`}
              >
                剪切力
              </span>
            </span>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span
                className={`text-2xl font-bold font-mono tracking-tight ${
                  isMedialExceeding ? 'text-rose-400' : 'text-white'
                }`}
              >
                {metrics.peak_elbow_medial_force_N !== null
                  ? metrics.peak_elbow_medial_force_N.toFixed(0)
                  : '—'}
              </span>
              <span className="text-xs text-slate-400 font-mono">N</span>
              {metrics.peak_elbow_medial_force_kgf && (
                <span className="text-[11px] text-slate-400 font-mono">
                  ({metrics.peak_elbow_medial_force_kgf.toFixed(1)} kgf)
                </span>
              )}
            </div>
            <div className="text-[10px] text-slate-500 font-mono mt-1">
              體重比:{' '}
              {metrics.peak_elbow_medial_force_pct_BW !== null
                ? `${metrics.peak_elbow_medial_force_pct_BW.toFixed(1)}% BW`
                : '—'}
            </div>
            {metrics.peak_elbow_medial_force_N !== null && (
              <div
                className={`mt-1.5 pt-1.5 border-t text-[10px] font-mono flex items-center gap-1 ${
                  isMedialExceeding
                    ? 'border-rose-500/40 text-rose-400 font-bold'
                    : 'border-slate-800/80 text-emerald-400'
                }`}
              >
                {isMedialExceeding ? (
                  <>
                    <AlertTriangle className="w-3 h-3 shrink-0 text-rose-400" />
                    <span>超過職棒安全閾值 (&gt;{PRO_SAFE_MEDIAL_FORCE_N} N) · 風險上升</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3 h-3 shrink-0 text-emerald-400" />
                    <span>職棒安全閾值內 (≤{PRO_SAFE_MEDIAL_FORCE_N} N)</span>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 手部末端速度 */}
          <div className="bg-[#111726] border border-slate-800/90 rounded p-3 flex flex-col">
            <span className="text-[11px] text-slate-400 font-medium flex items-center justify-between">
              <span>手部末端峰值速度</span>
              <span className="text-slate-500 font-mono text-[10px]">動能傳遞</span>
            </span>
            <div className="mt-1 flex flex-wrap items-baseline gap-1.5">
              <span className="text-2xl font-bold font-mono text-cyan-400 tracking-tight">
                {metrics.peak_hand_speed_m_s !== null
                  ? metrics.peak_hand_speed_m_s.toFixed(1)
                  : '—'}
              </span>
              <span className="text-xs text-slate-400 font-mono">m/s</span>
              {metrics.peak_hand_speed_m_s !== null && (
                <span className="text-[11px] text-slate-400 font-mono">
                  ({(metrics.peak_hand_speed_m_s * 3.6).toFixed(0)} km/h /{' '}
                  {(metrics.peak_hand_speed_m_s * 2.23694).toFixed(1)} mph)
                </span>
              )}
            </div>
            <div className="text-[10px] text-slate-500 font-mono mt-1">
              分期: 加速期 (BR前 15~25ms)
            </div>
          </div>

          {/* 跨步長度百分比與實體距離 */}
          <div className="bg-[#111726] border border-slate-800/90 rounded p-3 flex flex-col">
            <span className="text-[11px] text-slate-400 font-medium flex items-center justify-between">
              <span>跨步距離 (成人常模)</span>
              <span className="text-slate-500 font-mono text-[10px]">
                {metrics.kinematics?.stride_basis === 'image_plane_x'
                  ? '側面平面量測'
                  : '下盤機制'}
              </span>
            </span>
            <div className="mt-1 flex flex-wrap items-baseline gap-1.5">
              <span className="text-2xl font-bold font-mono text-white tracking-tight">
                {metrics.kinematics?.stride_pct_height !== null &&
                metrics.kinematics?.stride_pct_height !== undefined
                  ? metrics.kinematics.stride_pct_height.toFixed(1)
                  : '—'}
              </span>
              <span className="text-xs text-slate-400 font-mono">% 身高</span>
              {metrics.kinematics?.stride_m !== null &&
                metrics.kinematics?.stride_m !== undefined && (
                  <span className="text-[11px] text-cyan-300 font-mono">
                    ({(metrics.kinematics.stride_m * 100).toFixed(1)} cm /{' '}
                    {metrics.kinematics.stride_m.toFixed(2)} m)
                  </span>
                )}
            </div>
            <div className="text-[10px] text-slate-500 font-mono mt-1">
              標準: 80%~92% 身高 (側投&gt;92%注意膝支撐)
            </div>
          </div>
        </div>
      </div>

      {/* 肘外翻力矩預測迴歸模型卡片 */}
      {metrics.regression_pevt && (
        <div className="bg-[#0b101d] border border-cyan-900/40 rounded-lg p-3.5 shadow-md flex flex-col gap-2.5">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
            <div className="flex items-center gap-2">
              <Brain className="w-4 h-4 text-cyan-400" />
              <span className="text-xs font-bold text-slate-200">
                肘外翻力矩預測迴歸
              </span>
            </div>
            <span className="text-[10px] text-cyan-400/80 font-mono bg-cyan-950/60 px-2 py-0.5 rounded border border-cyan-800/40">
              運動學多元迴歸模型
            </span>
          </div>

          <div className="flex items-center justify-between bg-[#111726] px-3 py-2 rounded text-xs font-mono">
            <div className="flex flex-col">
              <span className="text-[11px] text-slate-400">模型預測峰值 PEVT</span>
              <span className="text-lg font-bold text-cyan-300">
                {metrics.regression_pevt.predicted !== null &&
                metrics.regression_pevt.predicted !== undefined
                  ? `${metrics.regression_pevt.predicted.toFixed(1)} N·m`
                  : '—'}
              </span>
            </div>
            <div className="flex flex-col text-right">
              <span className="text-[11px] text-slate-400">實測逆動力學 PEVT</span>
              <span className="text-lg font-bold text-white">
                {metrics.peak_elbow_varus_torque_Nm !== null
                  ? `${metrics.peak_elbow_varus_torque_Nm.toFixed(1)} N·m`
                  : '—'}
              </span>
            </div>
          </div>

        </div>
      )}

      {/* 影片推算動態關節活動度 (Video-Derived Dynamic ROM) */}
      {metrics.video_rom && (
        <div className="bg-[#0b101d] border border-emerald-900/40 rounded-lg p-3.5 shadow-md flex flex-col gap-2.5">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-bold text-slate-200">
                影片自動推算動態 ROM
              </span>
            </div>
            <span className="text-[10px] text-emerald-400/90 font-mono bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-800/40">
              Dynamic Active ROM
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-xs">
            <div className="bg-[#111726] p-2.5 rounded border border-slate-800">
              <span className="text-[10px] text-slate-400 block">動態最大外旋 (MER)</span>
              <span className="text-base font-bold text-emerald-300">
                {metrics.video_rom.dynamic_mer_deg !== null &&
                metrics.video_rom.dynamic_mer_deg !== undefined
                  ? `${metrics.video_rom.dynamic_mer_deg.toFixed(1)}°`
                  : '—'}
              </span>
            </div>
            <div className="bg-[#111726] p-2.5 rounded border border-slate-800">
              <span className="text-[10px] text-slate-400 block">隨揮內旋深度 (FT IR)</span>
              <span className="text-base font-bold text-cyan-300">
                {metrics.video_rom.follow_through_ir_deg !== null &&
                metrics.video_rom.follow_through_ir_deg !== undefined
                  ? `${metrics.video_rom.follow_through_ir_deg.toFixed(1)}°`
                  : '—'}
              </span>
            </div>
            <div className="bg-[#111726] p-2.5 rounded border border-slate-800">
              <span className="text-[10px] text-slate-400 block">動態肩旋轉總弧度</span>
              <span className="text-base font-bold text-white">
                {metrics.video_rom.dynamic_total_rot_arc_deg !== null &&
                metrics.video_rom.dynamic_total_rot_arc_deg !== undefined
                  ? `${metrics.video_rom.dynamic_total_rot_arc_deg.toFixed(1)}°`
                  : '—'}
              </span>
            </div>
            <div className="bg-[#111726] p-2.5 rounded border border-slate-800">
              <span className="text-[10px] text-slate-400 block">手肘屈伸活動幅度</span>
              <span className="text-sm font-bold text-amber-300">
                {metrics.video_rom.elbow_rom_deg !== null &&
                metrics.video_rom.elbow_rom_deg !== undefined
                  ? `${metrics.video_rom.elbow_rom_deg.toFixed(1)}°`
                  : '—'}
              </span>
              {metrics.video_rom.elbow_flex_min_deg !== null &&
                metrics.video_rom.elbow_flex_max_deg !== null && (
                  <span className="block text-[9px] text-slate-500">
                    ({metrics.video_rom.elbow_flex_min_deg?.toFixed(0)}° ~{' '}
                    {metrics.video_rom.elbow_flex_max_deg?.toFixed(0)}°)
                  </span>
                )}
            </div>
            <div className="bg-[#111726] p-2.5 rounded border border-slate-800 col-span-1 sm:col-span-2">
              <span className="text-[10px] text-slate-400 block">肩外展動態範圍</span>
              <span className="text-sm font-bold text-indigo-300">
                {metrics.video_rom.shoulder_abd_rom_deg !== null &&
                metrics.video_rom.shoulder_abd_rom_deg !== undefined
                  ? `${metrics.video_rom.shoulder_abd_rom_deg.toFixed(1)}°`
                  : '—'}
              </span>
              {metrics.video_rom.shoulder_abd_min_deg !== null &&
                metrics.video_rom.shoulder_abd_max_deg !== null && (
                  <span className="block text-[9px] text-slate-500">
                    ({metrics.video_rom.shoulder_abd_min_deg?.toFixed(0)}° ~{' '}
                    {metrics.video_rom.shoulder_abd_max_deg?.toFixed(0)}°)
                  </span>
                )}
            </div>
          </div>

          <p className="text-[10px] text-slate-400 leading-relaxed">
            <Info className="w-3 h-3 inline mr-1 text-emerald-400" />
            {metrics.video_rom.note ||
              '由投球影片自動估算動態關節活動度；臨床雙側靜態 GIRD 內旋差建議搭配雙臂 90/90 測試影像或量角器確認。'}
          </p>
        </div>
      )}

      {/* 常模偏差評估明細表 (Z-score Table) */}
      <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-3.5 shadow-lg flex flex-col gap-2.5">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-bold text-white uppercase tracking-wider">
              常態分佈偏離度評估 (Z-Score Analysis)
            </span>
          </div>
          <span className="text-[11px] text-slate-400 font-mono">
            常模集: {assessment?.kinetic_norm_set || 'Collegiate/Adult'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-1.5 px-2 font-medium">檢測指標</th>
                <th className="py-1.5 px-2 font-medium text-right">實測數值</th>
                <th className="py-1.5 px-2 font-medium text-center">Z-Score</th>
                <th className="py-1.5 px-2 font-medium">狀態</th>
                <th className="py-1.5 px-2 font-medium">常模標準 / 臨床警示</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50 font-sans">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-slate-500 text-xs">
                    尚無常模評估項目
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.key} className="hover:bg-slate-800/20 transition-colors">
                    <td className="py-2 px-2">
                      <div className="font-medium text-white">{item.label}</div>
                      <div className="text-[10px] text-slate-500 font-mono">{item.key}</div>
                    </td>
                    <td className="py-2 px-2 text-right font-mono font-bold text-slate-200">
                      {item.value !== null && item.value !== undefined ? (
                        item.key === 'ball_speed' ? (
                          <div className="flex flex-col items-end leading-tight">
                            <span>{item.value.toFixed(1)} km/h</span>
                            <span className="text-[10px] font-normal text-cyan-400">
                              {kphToMph(item.value).toFixed(1)} mph
                            </span>
                          </div>
                        ) : (
                          `${item.value.toFixed(1)} ${item.unit}`
                        )
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-2 px-2 text-center">{getZScoreBadge(item.z_score)}</td>
                    <td className="py-2 px-2">
                      {item.level === 'alert' || item.level === 'high' ? (
                        <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
                          示警
                        </span>
                      ) : item.level === 'watch' ? (
                        <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                          注意
                        </span>
                      ) : (
                        <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                          正常
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-[11px] text-slate-400 leading-snug">
                      <div>{item.rule}</div>
                      {item.note && <div className="text-[10px] text-slate-500">{item.note}</div>}
                      {item.source && item.source !== '—' && (
                        <div className="text-[10px] text-cyan-500/80">來源：{item.source}</div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 動力學校正係數與 CSV 數據匯出區 */}
      <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-3.5 shadow-md flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-bold text-white uppercase tracking-wider">
              動力學標定與數值校正
            </span>
          </div>
          <span className="text-xs font-mono font-bold text-cyan-400">
            {calibrationFactor.toFixed(2)}x
          </span>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[11px] text-slate-400 font-mono">0.5x</span>
          <input
            type="range"
            min="0.5"
            max="2.0"
            step="0.05"
            value={calibrationFactor}
            onChange={(e) => onCalibrationChange(parseFloat(e.target.value))}
            className="flex-1 h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-cyan-400"
          />
          <span className="text-[11px] text-slate-400 font-mono">2.0x</span>

          <button
            onClick={() => onCalibrationChange(1.0)}
            title="重設為 1.0x"
            className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
          <button
            onClick={onRecalculateDynamics}
            disabled={isRecalculating}
            className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-medium text-xs flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{isRecalculating ? '計算中…' : '重新執行逆動力學'}</span>
          </button>

          {/* 匯出按鈕群 */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-slate-500 mr-1 flex items-center gap-1">
              <Download className="w-3 h-3" />
              匯出 CSV:
            </span>
            <button
              onClick={() => onExportCsv('dynamics')}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[11px] font-mono transition-colors"
              title="匯出含力矩、力量、手速與時間序列之動力學資料"
            >
              Dynamics
            </button>
            <button
              onClick={() => onExportCsv('kinematics')}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[11px] font-mono transition-colors"
              title="匯出運動學角度與速度資料"
            >
              Kinematics
            </button>
            <button
              onClick={() => onExportCsv('raw')}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[11px] font-mono transition-colors"
              title="匯出原始關節點位座標"
            >
              Raw LM
            </button>
          </div>
        </div>
      </div>

      {/* 文獻依據與免責聲明（由 thresholds.py 的 AssessmentResult.references / disclaimer 提供） */}
      {(assessment?.references?.length > 0 || assessment?.disclaimer) && (
        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-3.5 shadow-md flex flex-col gap-2">
          <div className="flex items-center gap-2 border-b border-slate-800/80 pb-2">
            <Info className="w-4 h-4 text-cyan-400" />
            <span className="text-xs font-bold text-white uppercase tracking-wider">
              文獻依據與免責聲明
            </span>
          </div>
          {assessment?.references?.length > 0 && (
            <ol className="list-decimal list-inside text-[11px] text-slate-400 leading-relaxed space-y-1">
              {assessment.references.map((ref, idx) => (
                <li key={idx}>{ref}</li>
              ))}
            </ol>
          )}
          {assessment?.disclaimer && (
            <p className="text-[11px] text-slate-500 leading-relaxed border-t border-slate-800/80 pt-2">
              {assessment.disclaimer}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
