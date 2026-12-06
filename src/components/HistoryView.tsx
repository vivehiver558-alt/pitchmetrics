import React, { useState } from 'react';
import {
  History,
  Filter,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Play,
  Trash2,
} from 'lucide-react';
import { SessionMeta, RiskLevel, PITCH_TYPE_LABELS } from '../types/biomech';
import { formatBallSpeedDual } from '../utils/dynamicsParser';

interface HistoryViewProps {
  sessions: SessionMeta[];
  onSelectSession: (sid: string) => void;
  onDeleteSession?: (sid: string) => Promise<void> | void;
  pitcherName: string;
}

export const HistoryView: React.FC<HistoryViewProps> = ({
  sessions,
  onSelectSession,
  onDeleteSession,
  pitcherName,
}) => {
  const [pitchTypeFilter, setPitchTypeFilter] = useState<string>('all');
  const [searchKeyword, setSearchKeyword] = useState<string>('');
  const [confirmSid, setConfirmSid] = useState<string | null>(null);

  const filteredSessions = sessions.filter((s) => {
    if (pitchTypeFilter !== 'all' && s.pitch_type !== pitchTypeFilter) return false;
    if (searchKeyword) {
      const q = searchKeyword.toLowerCase();
      const dateStr = new Date(s.created_at).toLocaleDateString().toLowerCase();
      const pitchStr = (s.pitch_type || '速球').toLowerCase();
      const camStr = (s.camera_role || '').toLowerCase();
      if (!dateStr.includes(q) && !pitchStr.includes(q) && !camStr.includes(q)) {
        return false;
      }
    }
    return true;
  });

  const getRiskBadge = (level?: RiskLevel) => {
    switch (level) {
      case 'alert':
      case 'high':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
            <ShieldAlert className="w-3 h-3" />
            示警
          </span>
        );
      case 'watch':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
            <AlertTriangle className="w-3 h-3" />
            注意
          </span>
        );
      case 'normal':
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
            <ShieldCheck className="w-3 h-3" />
            正常
          </span>
        );
    }
  };

  return (
    <div className="flex flex-col gap-6 text-slate-200">
      {/* 標題與篩選控制條 */}
      <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 shadow-lg flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <History className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white tracking-wide">
                歷史投球分析資料庫 (Pitch History)
              </h2>
              <p className="text-xs text-slate-400">
                目前投手: <span className="text-cyan-400 font-bold">{pitcherName}</span> · 共儲存{' '}
                {sessions.length} 筆投球記錄於受保護本機資料庫
              </p>
            </div>
          </div>

          {/* 搜尋與球種篩選 */}
          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1.5 bg-[#111726] border border-slate-700 rounded px-2.5 py-1">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={pitchTypeFilter}
                onChange={(e) => setPitchTypeFilter(e.target.value)}
                className="bg-transparent text-xs text-white focus:outline-none font-mono"
              >
                <option value="all">所有球種 (All Pitches)</option>
                <option value="fastball">四縫線速球 (Fastball)</option>
                <option value="twoseam">二縫線速球 (Two-seam)</option>
                <option value="sinker">伸卡球 (Sinker)</option>
                <option value="cutter">卡特球 (Cutter)</option>
                <option value="slider">滑球 (Slider)</option>
                <option value="sweeper">橫掃滑球 (Sweeper)</option>
                <option value="curve">曲球 (Curveball)</option>
                <option value="knuckle_curve">彈指曲球 (Knuckle Curve)</option>
                <option value="change">變速球 (Changeup)</option>
                <option value="splitter">指叉球 (Splitter)</option>
                <option value="other">其他 (Other)</option>
              </select>
            </div>

            <input
              type="text"
              placeholder="搜尋日期或相機視角…"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              className="bg-[#111726] border border-slate-700 rounded px-3 py-1 text-xs text-white placeholder-slate-500 font-mono focus:border-cyan-500 focus:outline-none"
            />
          </div>
        </div>

        {/* 歷史清單表格 */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono text-[11px]">
                <th className="py-2.5 px-3 font-medium">分析時間</th>
                <th className="py-2.5 px-3 font-medium">相機視角</th>
                <th className="py-2.5 px-3 font-medium">球種 / 球速</th>
                <th className="py-2.5 px-3 font-medium text-right">肘外翻力矩 (PEVT)</th>
                <th className="py-2.5 px-3 font-medium text-right">跨步百分比</th>
                <th className="py-2.5 px-3 font-medium text-center">綜合受傷風險</th>
                <th className="py-2.5 px-3 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50 font-sans">
              {filteredSessions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500 text-xs">
                    尚無符合條件的歷史投球資料。請點擊上方「分析新影片」開始分析並儲存紀錄。
                  </td>
                </tr>
              ) : (
                filteredSessions.map((s) => (
                  <tr key={s.sid} className="hover:bg-slate-800/20 transition-colors">
                    <td className="py-3 px-3 font-mono text-slate-300">
                      <div className="text-white font-medium">
                        {new Date(s.created_at).toLocaleDateString()}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {new Date(s.created_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-400">{s.camera_role}</td>
                    <td className="py-3 px-3">
                      <div className="text-white font-medium">
                        {s.pitch_type ? PITCH_TYPE_LABELS[s.pitch_type] || s.pitch_type : '速球'}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        {formatBallSpeedDual(s.ball_speed_kph)} ·{' '}
                        {s.spin_rpm ? `${s.spin_rpm} rpm` : '—'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-slate-200">
                      {s.summary?.varus_cocking
                        ? `${s.summary.varus_cocking.toFixed(1)} N·m`
                        : '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-300">
                      {s.summary?.stride_pct ? `${s.summary.stride_pct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-3 px-3 text-center">{getRiskBadge(s.summary?.overall)}</td>
                    <td className="py-3 px-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => onSelectSession(s.sid)}
                          className="px-3 py-1 rounded bg-cyan-600/80 hover:bg-cyan-500 text-white font-bold text-xs transition-colors flex items-center gap-1.5"
                        >
                          <Play className="w-3 h-3" />
                          <span>載入分析</span>
                        </button>
                        {onDeleteSession && (
                          confirmSid === s.sid ? (
                            <div className="flex items-center gap-1 bg-rose-950/70 border border-rose-700/60 rounded px-1.5 py-0.5 text-[11px]">
                              <button
                                onClick={async () => {
                                  await onDeleteSession(s.sid);
                                  setConfirmSid(null);
                                }}
                                className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold"
                              >
                                確認刪除
                              </button>
                              <button
                                onClick={() => setConfirmSid(null)}
                                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setConfirmSid(s.sid)}
                              className="p-1.5 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 transition-colors"
                              title="刪除這筆投球紀錄"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
