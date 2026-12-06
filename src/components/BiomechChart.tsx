import React, { useState, useRef, useMemo } from 'react';
import { TimeSeriesPoint, DynamicsEvents, SessionMeta, PITCH_TYPE_LABELS } from '../types/biomech';
import { TrendingUp, GitCompare } from 'lucide-react';

interface BiomechChartProps {
  data: TimeSeriesPoint[];
  events: DynamicsEvents;
  currentTimeMs: number;
  onSeekTime: (tMs: number) => void;
  isAdult?: boolean;
  compareData?: TimeSeriesPoint[] | null;
  compareEvents?: DynamicsEvents | null;
  compareLabel?: string | null;
  sessionALabel?: string;
  isCompareEnabled?: boolean;
  onToggleCompare?: (enabled: boolean) => void;
  availableSessions?: SessionMeta[];
  selectedCompareSid?: string | null;
  onSelectCompareSession?: (sid: string) => void;
  currentSessionSid?: string | null;
}

export const BiomechChart: React.FC<BiomechChartProps> = ({
  data,
  events,
  currentTimeMs,
  onSeekTime,
  isAdult = true,
  compareData,
  compareEvents,
  compareLabel = '對比投球 (Session B)',
  sessionALabel = '當前投球 (Session A)',
  isCompareEnabled = false,
  onToggleCompare,
  availableSessions = [],
  selectedCompareSid,
  onSelectCompareSession,
  currentSessionSid,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [showTorque, setShowTorque] = useState(true);
  const [showForce, setShowForce] = useState(true);
  const [showSpeed, setShowSpeed] = useState(true);

  const selectableSessions = useMemo(
    () =>
      availableSessions.filter(
        (s) => s.sid && s.sid !== currentSessionSid && s.summary !== undefined
      ),
    [availableSessions, currentSessionSid]
  );

  const hasCompare = Boolean(compareData && compareData.length > 0);

  // 計算兩組數據的極值範疇
  const { minT, maxT, maxTorque, maxForce, maxSpeed } = useMemo(() => {
    const allPts = hasCompare ? [...data, ...(compareData || [])] : data;
    if (!allPts.length) {
      return { minT: 0, maxT: 500, maxTorque: 80, maxForce: 400, maxSpeed: 30 };
    }
    const tValues = allPts.map((d) => d.t_ms);
    const minT = Math.min(...tValues);
    const maxT = Math.max(...tValues);

    const torques = allPts
      .map((d) => d.elbow_varus_torque_Nm)
      .filter((v): v is number => v !== null && isFinite(v));
    const forces = allPts
      .map((d) => d.elbow_medial_force_N)
      .filter((v): v is number => v !== null && isFinite(v));
    const speeds = allPts
      .map((d) => d.hand_speed_m_s)
      .filter((v): v is number => v !== null && isFinite(v));

    const maxTorque = Math.max(85, Math.ceil((Math.max(...torques, 0) * 1.15) / 10) * 10);
    const maxForce = Math.max(400, Math.ceil((Math.max(...forces, 0) * 1.15) / 50) * 50);
    const maxSpeed = Math.max(30, Math.ceil((Math.max(...speeds, 0) * 1.2) / 5) * 5);

    return { minT, maxT, maxTorque, maxForce, maxSpeed };
  }, [data, compareData, hasCompare]);

  const width = 1000;
  const height = 260;
  const padLeft = 55;
  const padRight = 55;
  const padTop = 25;
  const padBottom = 35;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;

  const tToX = (t: number) => {
    if (maxT === minT) return padLeft;
    return padLeft + ((t - minT) / (maxT - minT)) * plotWidth;
  };

  const xToT = (x: number) => {
    const clampedX = Math.max(padLeft, Math.min(padLeft + plotWidth, x));
    return minT + ((clampedX - padLeft) / plotWidth) * (maxT - minT);
  };

  const torqueToY = (val: number) => padTop + plotHeight - (val / maxTorque) * plotHeight;
  const forceToY = (val: number) => padTop + plotHeight - (val / maxForce) * plotHeight;
  const speedToY = (val: number) => padTop + plotHeight - (val / maxSpeed) * plotHeight;

  const normTorque = isAdult ? 64.0 : 43.3;
  const alertTorque = isAdult ? 76.0 : 51.2;

  // Session A 路徑 (實線)
  const torquePathA = useMemo(() => {
    const pts = data
      .filter((d) => d.elbow_varus_torque_Nm !== null && isFinite(d.elbow_varus_torque_Nm))
      .map((d) => `${tToX(d.t_ms).toFixed(1)},${torqueToY(d.elbow_varus_torque_Nm!).toFixed(1)}`);
    return pts.length ? `M ${pts.join(' L ')}` : '';
  }, [data, minT, maxT, maxTorque]);

  const forcePathA = useMemo(() => {
    const pts = data
      .filter((d) => d.elbow_medial_force_N !== null && isFinite(d.elbow_medial_force_N))
      .map((d) => `${tToX(d.t_ms).toFixed(1)},${forceToY(d.elbow_medial_force_N!).toFixed(1)}`);
    return pts.length ? `M ${pts.join(' L ')}` : '';
  }, [data, minT, maxT, maxForce]);

  const speedPathA = useMemo(() => {
    const pts = data
      .filter((d) => d.hand_speed_m_s !== null && isFinite(d.hand_speed_m_s))
      .map((d) => `${tToX(d.t_ms).toFixed(1)},${speedToY(d.hand_speed_m_s).toFixed(1)}`);
    return pts.length ? `M ${pts.join(' L ')}` : '';
  }, [data, minT, maxT, maxSpeed]);

  // Session B 對比路徑 (虛線)
  const torquePathB = useMemo(() => {
    if (!compareData || !compareData.length) return '';
    const pts = compareData
      .filter((d) => d.elbow_varus_torque_Nm !== null && isFinite(d.elbow_varus_torque_Nm))
      .map((d) => `${tToX(d.t_ms).toFixed(1)},${torqueToY(d.elbow_varus_torque_Nm!).toFixed(1)}`);
    return pts.length ? `M ${pts.join(' L ')}` : '';
  }, [compareData, minT, maxT, maxTorque]);

  const forcePathB = useMemo(() => {
    if (!compareData || !compareData.length) return '';
    const pts = compareData
      .filter((d) => d.elbow_medial_force_N !== null && isFinite(d.elbow_medial_force_N))
      .map((d) => `${tToX(d.t_ms).toFixed(1)},${forceToY(d.elbow_medial_force_N!).toFixed(1)}`);
    return pts.length ? `M ${pts.join(' L ')}` : '';
  }, [compareData, minT, maxT, maxForce]);

  const speedPathB = useMemo(() => {
    if (!compareData || !compareData.length) return '';
    const pts = compareData
      .filter((d) => d.hand_speed_m_s !== null && isFinite(d.hand_speed_m_s))
      .map((d) => `${tToX(d.t_ms).toFixed(1)},${speedToY(d.hand_speed_m_s).toFixed(1)}`);
    return pts.length ? `M ${pts.join(' L ')}` : '';
  }, [compareData, minT, maxT, maxSpeed]);

  const fcX = tToX(events.fc_ms);
  const merX = tToX(events.mer_ms);
  const brX = tToX(events.br_ms);
  const cursorX = tToX(currentTimeMs);

  const activeT = hoverTime !== null ? hoverTime : currentTimeMs;

  const nearestPointA = useMemo(() => {
    if (!data.length) return null;
    return data.reduce((prev, curr) =>
      Math.abs(curr.t_ms - activeT) < Math.abs(prev.t_ms - activeT) ? curr : prev
    );
  }, [data, activeT]);

  const nearestPointB = useMemo(() => {
    if (!compareData || !compareData.length) return null;
    return compareData.reduce((prev, curr) =>
      Math.abs(curr.t_ms - activeT) < Math.abs(prev.t_ms - activeT) ? curr : prev
    );
  }, [compareData, activeT]);

  const handlePointerAction = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const svgX = ((e.clientX - rect.left) / rect.width) * width;
    const t = xToT(svgX);
    setHoverTime(t);
    if (e.buttons === 1) {
      onSeekTime(t);
    }
  };

  return (
    <div className="bg-[#101623] border border-slate-800 rounded-xl p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-cyan-400" />
          <h4 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">
            投球動力學與速度時間序列 (Biomechanical Time-Series)
          </h4>
          {hasCompare && (
            <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[10px] font-mono font-bold flex items-center gap-1">
              <GitCompare className="w-3 h-3" />
              <span>雙投球對比中 (實線 A vs 虛線 B)</span>
            </span>
          )}
        </div>

        {/* 圖表曲線開關與對比圖例 */}
        <div className="flex items-center gap-2 text-xs">
          <button
            onClick={() => setShowTorque(!showTorque)}
            className={`px-2 py-0.5 rounded transition-opacity flex items-center gap-1.5 font-mono text-[11px] ${
              showTorque
                ? 'bg-cyan-500/10 text-cyan-400 border border-cyan-500/30'
                : 'text-slate-400 opacity-40 line-through'
            }`}
          >
            <span className="w-2.5 h-0.5 bg-cyan-400 rounded-full" />
            <span>外翻力矩 (N·m)</span>
          </button>

          <button
            onClick={() => setShowForce(!showForce)}
            className={`px-2 py-0.5 rounded transition-opacity flex items-center gap-1.5 font-mono text-[11px] ${
              showForce
                ? 'bg-indigo-500/10 text-indigo-300 border border-indigo-500/30'
                : 'text-slate-400 opacity-40 line-through'
            }`}
          >
            <span className="w-2.5 h-0.5 bg-indigo-400 rounded-full" />
            <span>肘內側力 (N)</span>
          </button>

          <button
            onClick={() => setShowSpeed(!showSpeed)}
            className={`px-2 py-0.5 rounded transition-opacity flex items-center gap-1.5 font-mono text-[11px] ${
              showSpeed
                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                : 'text-slate-400 opacity-40 line-through'
            }`}
          >
            <span className="w-2.5 h-0.5 bg-emerald-400 rounded-full" />
            <span>手部速度 (m/s)</span>
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="relative w-full overflow-hidden select-none touch-none cursor-crosshair"
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto block"
          onPointerDown={handlePointerAction}
          onPointerMove={handlePointerAction}
          onPointerLeave={() => setHoverTime(null)}
        >
          {/* 背景底圖 */}
          <rect
            x={padLeft}
            y={padTop}
            width={plotWidth}
            height={plotHeight}
            fill="#090d16"
            stroke="#1e293b"
            strokeWidth="1"
          />

          {/* Cocking 階段底色 (FC -> MER) */}
          {events.fc_ms && events.mer_ms && (
            <rect
              x={fcX}
              y={padTop}
              width={Math.max(0, merX - fcX)}
              height={plotHeight}
              fill="rgba(6, 182, 212, 0.05)"
            />
          )}

          {/* Acceleration 階段底色 (MER -> BR) */}
          {events.mer_ms && events.br_ms && (
            <rect
              x={merX}
              y={padTop}
              width={Math.max(0, brX - merX)}
              height={plotHeight}
              fill="rgba(244, 114, 182, 0.06)"
            />
          )}

          {/* 肘外翻力矩危險區間 (常模紅色警示底) */}
          {showTorque && (
            <rect
              x={padLeft}
              y={padTop}
              width={plotWidth}
              height={Math.max(0, torqueToY(alertTorque) - padTop)}
              fill="rgba(239, 68, 68, 0.06)"
            />
          )}

          {/* 網格水平線 */}
          {[0.25, 0.5, 0.75].map((r) => {
            const y = padTop + plotHeight * r;
            return (
              <line
                key={r}
                x1={padLeft}
                y1={y}
                x2={padLeft + plotWidth}
                y2={y}
                stroke="#1e293b"
                strokeDasharray="2 4"
                strokeWidth="1"
              />
            );
          })}

          {/* 肘外翻力矩常模參考線 (64 N·m) */}
          {showTorque && (
            <g>
              <line
                x1={padLeft}
                y1={torqueToY(normTorque)}
                x2={padLeft + plotWidth}
                y2={torqueToY(normTorque)}
                stroke="#06b6d4"
                strokeDasharray="4 4"
                strokeWidth="1.2"
                opacity={0.6}
              />
              <text
                x={padLeft + 8}
                y={torqueToY(normTorque) - 4}
                fill="#06b6d4"
                fontSize="9"
                fontFamily="monospace"
                opacity={0.8}
              >
                成人常模參考線: {normTorque.toFixed(1)} N·m
              </text>
            </g>
          )}

          {/* 關鍵事件垂直標記線 (FC, MER, BR) */}
          {events.fc_ms && (
            <g>
              <line
                x1={fcX}
                y1={padTop}
                x2={fcX}
                y2={padTop + plotHeight}
                stroke="#eab308"
                strokeWidth="1.5"
                strokeDasharray="3 3"
              />
              <text
                x={fcX + 3}
                y={padTop + 12}
                fill="#eab308"
                fontSize="9"
                fontFamily="monospace"
                fontWeight="bold"
              >
                FC ({events.fc_ms.toFixed(0)}ms)
              </text>
            </g>
          )}

          {events.mer_ms && (
            <g>
              <line
                x1={merX}
                y1={padTop}
                x2={merX}
                y2={padTop + plotHeight}
                stroke="#ec4899"
                strokeWidth="1.5"
                strokeDasharray="3 3"
              />
              <text
                x={merX + 3}
                y={padTop + 24}
                fill="#ec4899"
                fontSize="9"
                fontFamily="monospace"
                fontWeight="bold"
              >
                MER ({events.mer_ms.toFixed(0)}ms)
              </text>
            </g>
          )}

          {events.br_ms && (
            <g>
              <line
                x1={brX}
                y1={padTop}
                x2={brX}
                y2={padTop + plotHeight}
                stroke="#38bdf8"
                strokeWidth="2"
              />
              <text
                x={brX + 3}
                y={padTop + 36}
                fill="#38bdf8"
                fontSize="9"
                fontFamily="monospace"
                fontWeight="bold"
              >
                BR 出手 (0ms)
              </text>
            </g>
          )}

          {/* Session B 對比曲線 (虛線) */}
          {hasCompare && (
            <>
              {showForce && (
                <path
                  d={forcePathB}
                  fill="none"
                  stroke="#f472b6"
                  strokeWidth="2"
                  strokeDasharray="4 3"
                  opacity={0.85}
                />
              )}
              {showSpeed && (
                <path
                  d={speedPathB}
                  fill="none"
                  stroke="#a3e635"
                  strokeWidth="2"
                  strokeDasharray="4 3"
                  opacity={0.85}
                />
              )}
              {showTorque && (
                <path
                  d={torquePathB}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth="2.5"
                  strokeDasharray="4 3"
                  opacity={0.9}
                />
              )}
            </>
          )}

          {/* Session A 主曲線 (實線) */}
          {showForce && (
            <path d={forcePathA} fill="none" stroke="#818cf8" strokeWidth="2" opacity={0.85} />
          )}
          {showSpeed && (
            <path d={speedPathA} fill="none" stroke="#10b981" strokeWidth="2" opacity={0.85} />
          )}
          {showTorque && (
            <path d={torquePathA} fill="none" stroke="#06b6d4" strokeWidth="2.5" />
          )}

          {/* 當前播放頭游標 (Cursor Line) */}
          <line
            x1={cursorX}
            y1={padTop}
            x2={cursorX}
            y2={padTop + plotHeight}
            stroke="#ffffff"
            strokeWidth="1.5"
            opacity={0.9}
          />
          <circle cx={cursorX} cy={padTop + plotHeight} r="3" fill="#ffffff" />
        </svg>

        {/* 懸浮數值詳細資料卡片 (支援雙投球對比差異呈現) */}
        {nearestPointA && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 bg-[#0b0f19] p-2.5 rounded-lg border border-slate-800 text-xs font-mono">
            <div className="flex items-center gap-2">
              <span className="text-slate-400">目前時間:</span>
              <span className="text-white font-bold">{nearestPointA.t_ms.toFixed(1)} ms</span>
              <span className="text-slate-500">
                (τ = {(nearestPointA.t_ms - events.br_ms).toFixed(1)} ms)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              {showTorque && (
                <div className="flex items-center gap-1.5">
                  <span className="text-cyan-400">PEVT 力矩:</span>
                  <span className="text-white font-bold">
                    {nearestPointA.elbow_varus_torque_Nm !== null
                      ? `${nearestPointA.elbow_varus_torque_Nm.toFixed(1)} N·m`
                      : '—'}
                  </span>
                  {hasCompare && nearestPointB?.elbow_varus_torque_Nm !== null && (
                    <span className="text-amber-400 text-[11px]">
                      (對比: {nearestPointB?.elbow_varus_torque_Nm?.toFixed(1)} N·m, Δ
                      {(
                        (nearestPointA.elbow_varus_torque_Nm || 0) -
                        (nearestPointB?.elbow_varus_torque_Nm || 0)
                      ).toFixed(1)}
                      )
                    </span>
                  )}
                </div>
              )}

              {showForce && (
                <div className="flex items-center gap-1.5">
                  <span className="text-indigo-400">內側力:</span>
                  <span className="text-white font-bold">
                    {nearestPointA.elbow_medial_force_N !== null
                      ? `${nearestPointA.elbow_medial_force_N.toFixed(0)} N`
                      : '—'}
                  </span>
                </div>
              )}

              {showSpeed && (
                <div className="flex items-center gap-1.5">
                  <span className="text-emerald-400">手速:</span>
                  <span className="text-white font-bold">
                    {nearestPointA.hand_speed_m_s.toFixed(1)} m/s (
                    {(nearestPointA.hand_speed_m_s * 3.6).toFixed(0)} km/h /{' '}
                    {(nearestPointA.hand_speed_m_s * 2.23694).toFixed(1)} mph)
                  </span>
                  {hasCompare && nearestPointB && (
                    <span className="text-lime-400 text-[11px]">
                      (對比: {(nearestPointB.hand_speed_m_s * 3.6).toFixed(0)} km/h /{' '}
                      {(nearestPointB.hand_speed_m_s * 2.23694).toFixed(1)} mph, Δ
                      {(
                        (nearestPointA.hand_speed_m_s - nearestPointB.hand_speed_m_s) *
                        3.6
                      ).toFixed(1)}{' '}
                      km/h)
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 圖表下方：歷史紀錄疊加對比切換開關與選擇器 */}
        {onToggleCompare && (
          <div className="mt-3 pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
                <button
                  type="button"
                  role="switch"
                  aria-checked={isCompareEnabled}
                  onClick={() => {
                    const next = !isCompareEnabled;
                    onToggleCompare(next);
                    if (next && !selectedCompareSid && selectableSessions.length > 0) {
                      onSelectCompareSession?.(selectableSessions[0].sid);
                    }
                  }}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors ${
                    isCompareEnabled
                      ? 'bg-amber-500 border-amber-400'
                      : 'bg-slate-800 border-slate-600'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                      isCompareEnabled ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
                <span className={`font-medium flex items-center gap-1.5 ${isCompareEnabled ? 'text-amber-300' : 'text-slate-300'}`}>
                  <GitCompare className="w-3.5 h-3.5" />
                  <span>疊加歷史紀錄對比曲線</span>
                </span>
              </label>

              {isCompareEnabled && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={selectedCompareSid || ''}
                    onChange={(e) => {
                      if (e.target.value) {
                        onSelectCompareSession?.(e.target.value);
                      }
                    }}
                    className="bg-[#090d16] border border-amber-500/40 rounded-md px-2.5 py-1 text-white font-mono text-xs focus:border-amber-400 focus:outline-none max-w-full sm:max-w-md"
                  >
                    <option value="">
                      {selectableSessions.length > 0
                        ? '請選擇歷史記錄中已完成的分析紀錄…'
                        : '目前無其他已完成的歷史紀錄可供對比'}
                    </option>
                    {selectableSessions.map((s) => (
                      <option key={s.sid} value={s.sid}>
                        {s.pitcher_name} ·{' '}
                        {s.pitch_type ? PITCH_TYPE_LABELS[s.pitch_type] || s.pitch_type : '速球'} ·{' '}
                        {new Date(s.created_at).toLocaleDateString()}{' '}
                        {new Date(s.created_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        (PEVT: {s.summary?.varus_cocking?.toFixed(1) ?? '—'} N·m)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {isCompareEnabled && hasCompare && (
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono bg-[#090d16] px-2.5 py-1 rounded border border-slate-800">
                <span className="text-slate-300 flex items-center gap-1.5">
                  <span className="w-4 h-0.5 bg-cyan-400 inline-block" />
                  <span>{sessionALabel}: 實線 (青/靛藍/綠)</span>
                </span>
                <span className="text-amber-300 flex items-center gap-1.5">
                  <span className="w-4 border-t-2 border-dashed border-amber-400 inline-block" />
                  <span>{compareLabel || '歷史對比'}: 虛線 (琥珀/粉紅/萊姆)</span>
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
