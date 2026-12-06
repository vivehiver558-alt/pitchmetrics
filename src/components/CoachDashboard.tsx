import React, { useState, useEffect, useCallback, useMemo } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  Users,
  Plus,
  Search,
  Copy,
  Check,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
  Eye,
  Trash2,
  RefreshCw,
  Cloud,
  LogIn,
  LogOut,
  X,
  Activity,
} from 'lucide-react';
import {
  CloudTeam,
  CloudPitchRecord,
  ReconstructedCoachSession,
  createTeam,
  listMyCoachTeams,
  fetchTeamRecordsForCoach,
  deleteCloudRecord,
  reconstructCoachDataFromRecord,
  normalizeTeamCode,
  isValidTeamCodeFormat,
} from '../services/cloudTeamService';
import { runInverseDynamics } from '../services/pyodideService';
import {
  parseDynamicsCsvToTimeSeries,
  applyLandmarksToRawCsv,
  formatBallSpeedDual,
} from '../utils/dynamicsParser';
import { PitchViewer } from './PitchViewer';
import {
  DynamicsMetrics,
  LandmarksRecord,
  PITCH_TYPE_LABELS,
  RiskLevel,
  TimeSeriesPoint,
} from '../types/biomech';

interface CoachDashboardProps {
  cloudUser: FirebaseUser | null;
  onConnectGoogle: () => Promise<void>;
  onDisconnectGoogle: () => Promise<void>;
}

const RISK_BADGE: Record<RiskLevel, { label: string; cls: string }> = {
  high: {
    label: '高風險',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  },
  alert: {
    label: '示警',
    cls: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
  },
  watch: {
    label: '注意',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  },
  normal: {
    label: '正常',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  },
  info: {
    label: '參考',
    cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
  },
  'n/a': {
    label: '未評估',
    cls: 'bg-slate-700/40 text-slate-400 border-slate-600/40',
  },
};

export const CoachDashboard: React.FC<CoachDashboardProps> = ({
  cloudUser,
  onConnectGoogle,
  onDisconnectGoogle,
}) => {
  const [myTeams, setMyTeams] = useState<CloudTeam[]>([]);
  const [newTeamName, setNewTeamName] = useState('');
  const [isCreatingTeam, setIsCreatingTeam] = useState(false);

  const [queryCode, setQueryCode] = useState('');
  const [activeTeam, setActiveTeam] = useState<CloudTeam | null>(null);
  const [records, setRecords] = useState<CloudPitchRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const [searchName, setSearchName] = useState('');
  const [filterRisk, setFilterRisk] = useState<string>('all');
  const [selectedRecord, setSelectedRecord] = useState<CloudPitchRecord | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // 教練端重現骨架與重算力學狀態
  const [reconstructed, setReconstructed] = useState<ReconstructedCoachSession | null>(null);
  const [coachFrame, setCoachFrame] = useState<number>(0);
  const [coachMarkers, setCoachMarkers] = useState<{ fc?: number; mer?: number; br?: number }>({});
  const [coachMetrics, setCoachMetrics] = useState<DynamicsMetrics | null>(null);
  const [coachTimeSeries, setCoachTimeSeries] = useState<TimeSeriesPoint[]>([]);
  const [isCoachComputing, setIsCoachComputing] = useState<boolean>(false);
  const [coachComputeError, setCoachComputeError] = useState<string | null>(null);

  const runCoachReconstruction = useCallback(
    async (
      session: ReconstructedCoachSession,
      markers: { fc?: number; mer?: number; br?: number }
    ) => {
      setIsCoachComputing(true);
      setCoachComputeError(null);
      try {
        const fps = session.landmarks.capture_fps || 120;
        const fcMs =
          markers.fc !== undefined ? (markers.fc / fps) * 1000 : session.initialEvents.fc_ms;
        const merMs =
          markers.mer !== undefined ? (markers.mer / fps) * 1000 : session.initialEvents.mer_ms;
        const brMs =
          markers.br !== undefined ? (markers.br / fps) * 1000 : session.initialEvents.br_ms;

        const res = await runInverseDynamics(session.rawCsv, JSON.stringify(session.meta), {
          fc_ms: Number.isFinite(fcMs) ? fcMs : null,
          mer_ms: Number.isFinite(merMs) ? merMs : null,
          br_ms: Number.isFinite(brMs) ? brMs : null,
          calibration_factor: session.calibrationFactor,
        });

        setCoachMetrics(res.metrics);
        setCoachTimeSeries(
          parseDynamicsCsvToTimeSeries(res.csv, res.metrics?.events?.br_ms || brMs || 0)
        );
      } catch (err: any) {
        setCoachComputeError(err?.message || '教練端逆動力學重算失敗');
      } finally {
        setIsCoachComputing(false);
      }
    },
    []
  );

  const handleCoachJointCorrections = useCallback(
    async (updatedLandmarks: LandmarksRecord) => {
      if (!reconstructed) return;
      const updatedRawCsv = applyLandmarksToRawCsv(reconstructed.rawCsv, updatedLandmarks);
      const nextSession: ReconstructedCoachSession = {
        ...reconstructed,
        landmarks: updatedLandmarks,
        rawCsv: updatedRawCsv,
      };
      setReconstructed(nextSession);
      await runCoachReconstruction(nextSession, coachMarkers);
    },
    [reconstructed, coachMarkers, runCoachReconstruction]
  );

  useEffect(() => {
    if (!selectedRecord) {
      setReconstructed(null);
      setCoachMetrics(null);
      setCoachTimeSeries([]);
      setCoachFrame(0);
      setCoachMarkers({});
      setCoachComputeError(null);
      return;
    }

    const session = reconstructCoachDataFromRecord(selectedRecord);
    setReconstructed(session);
    setCoachFrame(0);
    setCoachMarkers({});
    setCoachMetrics(null);
    setCoachTimeSeries([]);
    setCoachComputeError(null);

    if (session) {
      void runCoachReconstruction(session, {});
    }
  }, [selectedRecord, runCoachReconstruction]);

  const loadMyTeams = useCallback(async () => {
    if (!cloudUser) {
      setMyTeams([]);
      return;
    }
    try {
      const list = await listMyCoachTeams();
      setMyTeams(list);
      if (list.length > 0 && !activeTeam && !queryCode) {
        const firstCode = list[0].team_code;
        setQueryCode(firstCode);
        const res = await fetchTeamRecordsForCoach(firstCode);
        setActiveTeam(res.team);
        setRecords(res.records);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || '讀取球隊列表失敗');
    }
  }, [cloudUser, activeTeam, queryCode]);

  useEffect(() => {
    if (cloudUser) {
      loadMyTeams();
    } else {
      setMyTeams([]);
      setActiveTeam(null);
      setRecords([]);
    }
  }, [cloudUser]);

  const handleQueryTeam = async (codeOverride?: string) => {
    const code = normalizeTeamCode(codeOverride ?? queryCode);
    setQueryCode(code);
    setErrorMsg(null);
    if (!isValidTeamCodeFormat(code)) {
      setErrorMsg('請輸入英數字球隊邀請碼（例如 P8X4M2）');
      return;
    }

    setIsLoading(true);
    try {
      const res = await fetchTeamRecordsForCoach(code);
      if (!res.team) {
        setActiveTeam(null);
        setRecords([]);
        setErrorMsg(`查無球隊代碼「${code}」，請確認代碼是否正確`);
      } else {
        setActiveTeam(res.team);
        setRecords(res.records);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || '查詢球隊數據失敗');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!newTeamName.trim()) return;

    setIsCreatingTeam(true);
    try {
      const created = await createTeam(newTeamName);
      setNewTeamName('');
      setMyTeams((prev) => [created, ...prev]);
      setQueryCode(created.team_code);
      setActiveTeam(created);
      setRecords([]);
    } catch (err: any) {
      setErrorMsg(err?.message || '建立球隊失敗');
    } finally {
      setIsCreatingTeam(false);
    }
  };

  const handleCopyCode = (code: string) => {
    navigator.clipboard?.writeText(code).catch(() => {});
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1800);
  };

  const handleDeleteRecord = async (recordId: string) => {
    try {
      await deleteCloudRecord(recordId);
      setRecords((prev) => prev.filter((r) => r.record_id !== recordId));
      if (selectedRecord?.record_id === recordId) {
        setSelectedRecord(null);
      }
      setConfirmDeleteId(null);
    } catch (err: any) {
      setErrorMsg(err?.message || '刪除雲端紀錄失敗');
    }
  };

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      if (searchName.trim() && !r.pitcher_name.toLowerCase().includes(searchName.trim().toLowerCase())) {
        return false;
      }
      if (filterRisk !== 'all' && r.overall !== filterRisk) {
        return false;
      }
      return true;
    });
  }, [records, searchName, filterRisk]);

  const summaryStats = useMemo(() => {
    const total = records.length;
    const highOrAlert = records.filter((r) => r.overall === 'high' || r.overall === 'alert').length;
    const torques = records
      .map((r) => r.peak_elbow_varus_torque_Nm)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const strides = records
      .map((r) => r.stride_pct_height)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

    const avgTorque = torques.length > 0 ? torques.reduce((a, b) => a + b, 0) / torques.length : null;
    const avgStride = strides.length > 0 ? strides.reduce((a, b) => a + b, 0) / strides.length : null;
    return { total, highOrAlert, avgTorque, avgStride };
  }, [records]);

  return (
    <div className="flex flex-col gap-5">
      {/* 頂部雲端連線與身份列 */}
      <div className="bg-[#0e1424] border border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-white flex items-center gap-2">
              <span>教練雲端儀表板 (Coach Dashboard)</span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-800/60">
                跨裝置 Firestore 同步
              </span>
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              建立球隊邀請碼讓選手上傳輕量化動作座標與風險指標（不上傳影片檔），教練端可直接運算並重現 2D 骨架。
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {cloudUser ? (
            <>
              <div className="px-3 py-1.5 rounded-lg bg-emerald-950/40 border border-emerald-700/40 text-xs text-emerald-300 flex items-center gap-2">
                <Cloud className="w-4 h-4 text-emerald-400" />
                <span>{cloudUser.displayName || cloudUser.email}</span>
              </div>
              <button
                type="button"
                onClick={onDisconnectGoogle}
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium flex items-center gap-1.5 border border-slate-700"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>中斷 Google 雲端</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onConnectGoogle}
              className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-lg shadow-cyan-950/50 transition-colors"
            >
              <LogIn className="w-4 h-4" />
              <span>使用 Google 帳號登入以啟用教練雲端</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-950/50 border border-rose-500/40 rounded-lg px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-300 hover:text-white text-[11px] px-2 py-0.5 rounded bg-rose-900/50"
          >
            關閉
          </button>
        </div>
      )}

      {!cloudUser ? (
        <div className="bg-[#0b101d] border border-slate-800 rounded-xl p-10 text-center flex flex-col items-center gap-4">
          <Cloud className="w-12 h-12 text-cyan-400/70" />
          <div className="max-w-md space-y-1.5">
            <h2 className="text-sm font-bold text-white">尚未連結 Google 雲端帳號</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              為確保跨裝置資料安全與存取權限隔離，請先點擊上方按鈕以 Google 帳號驗證登入，即可建立專屬球隊邀請碼並查看所有隊員同步的投球力學數據。
            </p>
          </div>
          <button
            type="button"
            onClick={onConnectGoogle}
            className="px-5 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-2"
          >
            <LogIn className="w-4 h-4" />
            <span>立即連結 Google 帳號</span>
          </button>
        </div>
      ) : (
        <>
          {/* 建立球隊 & 查詢球隊控制區 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* 建立新球隊 */}
            <form
              onSubmit={handleCreateTeam}
              className="lg:col-span-5 bg-[#0b101d] border border-slate-800 rounded-xl p-5 flex flex-col gap-3"
            >
              <div className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <Plus className="w-4 h-4 text-cyan-400" />
                <span>建立新球隊並生成邀請碼</span>
              </div>
              <p className="text-[11px] text-slate-400">
                一鍵生成英數字代碼（如 P8X4M2），交給選手填入「投手參數 &gt; 球隊代碼」。
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={newTeamName}
                  onChange={(e) => setNewTeamName(e.target.value)}
                  placeholder="輸入球隊名稱（例：國立體大一軍）"
                  className="flex-1 bg-[#070a12] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isCreatingTeam}
                  className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs whitespace-nowrap disabled:opacity-50"
                >
                  {isCreatingTeam ? '建立中…' : '一鍵生成'}
                </button>
              </div>
            </form>

            {/* 查詢球隊與我的球隊快捷 */}
            <div className="lg:col-span-7 bg-[#0b101d] border border-slate-800 rounded-xl p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
                  <Search className="w-4 h-4 text-cyan-400" />
                  <span>查詢球隊分析紀錄</span>
                </span>
                <button
                  type="button"
                  onClick={() => (activeTeam ? handleQueryTeam(activeTeam.team_code) : loadMyTeams())}
                  disabled={isLoading}
                  className="text-[11px] text-slate-400 hover:text-cyan-300 flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                  <span>重新整理</span>
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={queryCode}
                  onChange={(e) => setQueryCode(normalizeTeamCode(e.target.value))}
                  placeholder="輸入邀請碼（如 P8X4M2）"
                  className="w-56 bg-[#070a12] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono tracking-widest uppercase focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handleQueryTeam()}
                  disabled={isLoading}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 font-bold text-xs flex items-center gap-1.5"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>查詢球隊數據</span>
                </button>
              </div>

              {myTeams.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-[11px] text-slate-500">我建立的球隊:</span>
                  {myTeams.map((t) => (
                    <button
                      key={t.team_code}
                      type="button"
                      onClick={() => handleQueryTeam(t.team_code)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition-colors flex items-center gap-1.5 ${
                        activeTeam?.team_code === t.team_code
                          ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200 font-bold'
                          : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      <span>{t.team_name}</span>
                      <span className="text-cyan-400">{t.team_code}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 當前球隊資訊與 KPI 摘要 */}
          {activeTeam && (
            <div className="flex flex-col gap-4">
              <div className="bg-[#0e1424] border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="px-3 py-1.5 rounded-lg bg-cyan-950/60 border border-cyan-500/40 font-mono text-base font-bold text-cyan-300 tracking-widest">
                    {activeTeam.team_code}
                  </div>
                  <div>
                    <div className="text-sm font-bold text-white">{activeTeam.team_name}</div>
                    <div className="text-[11px] text-slate-400">
                      建立教練：{activeTeam.coach_name} · 分享此邀請碼給選手即可自動同步
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyCode(activeTeam.team_code)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 border border-slate-700"
                >
                  {copiedCode === activeTeam.team_code ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-300">已複製代碼</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-cyan-400" />
                      <span>複製邀請碼</span>
                    </>
                  )}
                </button>
              </div>

              {/* 4 格統計卡 */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-[#0b101d] border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] text-slate-400">已同步投球紀錄</div>
                  <div className="text-xl font-bold font-mono text-white mt-1">
                    {summaryStats.total} <span className="text-xs font-normal text-slate-500">筆</span>
                  </div>
                </div>
                <div className="bg-[#0b101d] border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] text-slate-400">高風險 / 示警人次</div>
                  <div className="text-xl font-bold font-mono text-rose-400 mt-1">
                    {summaryStats.highOrAlert} <span className="text-xs font-normal text-slate-500">筆</span>
                  </div>
                </div>
                <div className="bg-[#0b101d] border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] text-slate-400">團隊平均肘內翻力矩</div>
                  <div className="text-xl font-bold font-mono text-cyan-400 mt-1">
                    {summaryStats.avgTorque !== null ? summaryStats.avgTorque.toFixed(1) : '—'}{' '}
                    <span className="text-xs font-normal text-slate-500">N·m</span>
                  </div>
                </div>
                <div className="bg-[#0b101d] border border-slate-800 rounded-xl p-4">
                  <div className="text-[11px] text-slate-400">團隊平均跨步百分比</div>
                  <div className="text-xl font-bold font-mono text-emerald-400 mt-1">
                    {summaryStats.avgStride !== null ? summaryStats.avgStride.toFixed(1) : '—'}{' '}
                    <span className="text-xs font-normal text-slate-500">% 身高</span>
                  </div>
                </div>
              </div>

              {/* 選手紀錄篩選與表格 */}
              <div className="bg-[#0b101d] border border-slate-800 rounded-xl overflow-hidden shadow-xl">
                <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-bold text-white flex items-center gap-2">
                    <Activity className="w-4 h-4 text-cyan-400" />
                    <span>全隊投球同步分析列表 ({filteredRecords.length})</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <input
                      type="text"
                      value={searchName}
                      onChange={(e) => setSearchName(e.target.value)}
                      placeholder="搜尋選手姓名…"
                      className="bg-[#070a12] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none"
                    />
                    <select
                      value={filterRisk}
                      onChange={(e) => setFilterRisk(e.target.value)}
                      className="bg-[#070a12] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="all">全部風險等級</option>
                      <option value="high">高風險</option>
                      <option value="alert">示警</option>
                      <option value="watch">注意</option>
                      <option value="normal">正常</option>
                    </select>
                  </div>
                </div>

                {filteredRecords.length === 0 ? (
                  <div className="p-10 text-center text-xs text-slate-500">
                    目前尚無符合條件的選手同步紀錄。請讓選手在「投手參數」填入代碼{' '}
                    <span className="font-mono text-cyan-400">{activeTeam.team_code}</span> 並執行影片分析。
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#090d16] text-slate-400 border-b border-slate-800 font-mono text-[11px]">
                        <tr>
                          <th className="py-3 px-4">選手姓名</th>
                          <th className="py-3 px-4">投球時間</th>
                          <th className="py-3 px-4">肘內翻力矩峰值</th>
                          <th className="py-3 px-4">肘內側力 / 手速</th>
                          <th className="py-3 px-4">跨步 %</th>
                          <th className="py-3 px-4">整體風險燈號</th>
                          <th className="py-3 px-4 text-right">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {filteredRecords.map((rec) => {
                          const badge = RISK_BADGE[rec.overall] || RISK_BADGE['n/a'];
                          return (
                            <tr
                              key={rec.record_id}
                              onClick={() => setSelectedRecord(rec)}
                              className="hover:bg-slate-900/60 cursor-pointer transition-colors"
                            >
                              <td className="py-3 px-4">
                                <div className="font-bold text-white flex items-center gap-2">
                                  <span>{rec.pitcher_name}</span>
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                                    {rec.handedness === 'L' ? '左投' : '右投'}
                                  </span>
                                  {rec.pose_packet && (
                                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-950/70 text-cyan-300 border border-cyan-700/50">
                                      可重現骨架
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {rec.pitch_type ? PITCH_TYPE_LABELS[rec.pitch_type] || rec.pitch_type : '速球'}
                                  {rec.ball_speed_kph ? ` · ${formatBallSpeedDual(rec.ball_speed_kph)}` : ''}
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono text-slate-300 text-[11px]">
                                {new Date(rec.analyzed_at).toLocaleString()}
                              </td>
                              <td className="py-3 px-4 font-mono font-bold text-cyan-300">
                                {rec.peak_elbow_varus_torque_Nm !== undefined
                                  ? `${rec.peak_elbow_varus_torque_Nm.toFixed(1)} N·m`
                                  : '—'}
                              </td>
                              <td className="py-3 px-4 font-mono text-slate-300 text-[11px]">
                                {rec.peak_elbow_medial_force_N !== undefined
                                  ? `${rec.peak_elbow_medial_force_N.toFixed(0)} N`
                                  : '—'}{' '}
                                /{' '}
                                {rec.peak_hand_speed_m_s !== undefined
                                  ? `${rec.peak_hand_speed_m_s.toFixed(1)} m/s`
                                  : '—'}
                              </td>
                              <td className="py-3 px-4 font-mono text-slate-200">
                                {rec.stride_pct_height !== undefined
                                  ? `${rec.stride_pct_height.toFixed(1)}%`
                                  : '—'}
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`px-2 py-0.5 rounded border text-[11px] font-bold ${badge.cls}`}
                                  >
                                    {badge.label}
                                  </span>
                                  {rec.flagged.length > 0 && (
                                    <span className="text-[10px] font-mono text-slate-400">
                                      ({rec.flagged.length} 項)
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td
                                className="py-3 px-4 text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedRecord(rec)}
                                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 text-[11px] flex items-center gap-1"
                                  >
                                    <Eye className="w-3 h-3" />
                                    <span>詳情</span>
                                  </button>
                                  {confirmDeleteId === rec.record_id ? (
                                    <div className="inline-flex items-center gap-1 bg-rose-950/70 border border-rose-700/50 rounded px-1.5 py-0.5">
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteRecord(rec.record_id)}
                                        className="text-[10px] text-rose-200 font-bold px-1"
                                      >
                                        確認
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(null)}
                                        className="text-[10px] text-slate-400 px-1"
                                      >
                                        取消
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(rec.record_id)}
                                      className="p-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20"
                                      title="刪除此筆雲端紀錄"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* 詳細指標與教練端骨架重現彈窗 */}
      {selectedRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div
            className={`bg-[#0b101d] border border-slate-800 rounded-xl w-full ${
              reconstructed ? 'max-w-5xl' : 'max-w-2xl'
            } max-h-[92vh] flex flex-col shadow-2xl overflow-hidden`}
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <ShieldAlert className="w-5 h-5 text-cyan-400" />
                <div>
                  <div className="text-sm font-bold text-white flex items-center gap-2">
                    <span>{selectedRecord.pitcher_name} — 教練端雲端力學與骨架重現</span>
                    <span
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                        (RISK_BADGE[selectedRecord.overall] || RISK_BADGE['n/a']).cls
                      }`}
                    >
                      {(RISK_BADGE[selectedRecord.overall] || RISK_BADGE['n/a']).label}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 font-mono">
                    球隊 {selectedRecord.team_code} · {new Date(selectedRecord.analyzed_at).toLocaleString()}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex flex-col gap-5 text-xs">
              {/* 教練端 2D 骨架重現與逆動力學重算區 */}
              {reconstructed ? (
                <div className="flex flex-col gap-3">
                  <div className="bg-[#0e1526] border border-cyan-800/50 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Activity className={`w-4 h-4 text-cyan-400 ${isCoachComputing ? 'animate-spin' : ''}`} />
                      <div>
                        <div className="text-xs font-bold text-white">
                          教練端即時逆動力學重算 &amp; 2D 骨架重現 ({reconstructed.landmarks.n_frames} 幀 @{' '}
                          {reconstructed.landmarks.capture_fps.toFixed(0)} Hz)
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {isCoachComputing
                            ? '正在於教練端執行 Pyodide 逆向動力學運算並校準肢段受力…'
                            : coachMetrics
                              ? `教練端重算完成：PEVT ${coachMetrics.peak_elbow_varus_torque_Nm?.toFixed(1) ?? '—'} N·m · 內側力 ${coachMetrics.peak_elbow_medial_force_N?.toFixed(0) ?? '—'} N · 手速 ${coachMetrics.peak_hand_speed_m_s?.toFixed(1) ?? '—'} m/s`
                              : '已從選手端同步資料還原關節座標序列'}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isCoachComputing}
                      onClick={() => runCoachReconstruction(reconstructed, coachMarkers)}
                      className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-[11px] flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isCoachComputing ? 'animate-spin' : ''}`} />
                      <span>{isCoachComputing ? '教練端計算中…' : '由教練端重新計算骨架與力學'}</span>
                    </button>
                  </div>

                  {coachComputeError && (
                    <div className="bg-rose-950/50 border border-rose-500/40 rounded-lg px-3 py-2 text-rose-200 text-[11px]">
                      {coachComputeError}
                    </div>
                  )}

                  <PitchViewer
                    landmarks={reconstructed.landmarks}
                    videoBlob={null}
                    initialViewMode="skeleton"
                    events={
                      coachMetrics?.events || {
                        fc_ms: reconstructed.initialEvents.fc_ms,
                        mer_ms: reconstructed.initialEvents.mer_ms,
                        br_ms: reconstructed.initialEvents.br_ms,
                        source: 'auto',
                        mer_source: 'auto',
                      }
                    }
                    timeSeriesData={coachTimeSeries}
                    dynamicsMetrics={coachMetrics}
                    currentFrame={coachFrame}
                    setCurrentFrame={setCoachFrame}
                    manualMarkers={coachMarkers}
                    onSetMarker={(type, frame) => {
                      const nextMarkers = { ...coachMarkers, [type]: frame };
                      setCoachMarkers(nextMarkers);
                      void runCoachReconstruction(reconstructed, nextMarkers);
                    }}
                    onClearMarkers={() => {
                      setCoachMarkers({});
                      void runCoachReconstruction(reconstructed, {});
                    }}
                    pitcherName={selectedRecord.pitcher_name}
                    onApplyJointCorrections={handleCoachJointCorrections}
                    isApplyingJointCorrections={isCoachComputing}
                  />
                </div>
              ) : (
                <div className="bg-slate-900/60 border border-slate-800 rounded-lg px-4 py-3 text-[11px] text-slate-400">
                  此筆為純數值摘要紀錄（未包含骨架座標封包）。若要於教練端重算並重現 2D 骨架，請選手端將上傳模式切換為「完整骨架」後重新同步至教練端。
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-[#111726] border border-slate-800 rounded-lg p-3">
                  <div className="text-[10px] text-slate-400">肘內翻力矩峰值</div>
                  <div className="text-base font-bold font-mono text-cyan-300 mt-1">
                    {coachMetrics?.peak_elbow_varus_torque_Nm ?? selectedRecord.peak_elbow_varus_torque_Nm ?? '—'} N·m
                  </div>
                </div>
                <div className="bg-[#111726] border border-slate-800 rounded-lg p-3">
                  <div className="text-[10px] text-slate-400">肘內側拉力峰值</div>
                  <div className="text-base font-bold font-mono text-white mt-1">
                    {coachMetrics?.peak_elbow_medial_force_N ?? selectedRecord.peak_elbow_medial_force_N ?? '—'} N
                  </div>
                </div>
                <div className="bg-[#111726] border border-slate-800 rounded-lg p-3">
                  <div className="text-[10px] text-slate-400">手腕極速</div>
                  <div className="text-base font-bold font-mono text-emerald-300 mt-1">
                    {coachMetrics?.peak_hand_speed_m_s ?? selectedRecord.peak_hand_speed_m_s ?? '—'} m/s
                  </div>
                  {(coachMetrics?.peak_hand_speed_m_s ?? selectedRecord.peak_hand_speed_m_s) !==
                    undefined && (
                    <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                      {(
                        ((coachMetrics?.peak_hand_speed_m_s ??
                          selectedRecord.peak_hand_speed_m_s) as number) * 3.6
                      ).toFixed(0)}{' '}
                      km/h /{' '}
                      {(
                        ((coachMetrics?.peak_hand_speed_m_s ??
                          selectedRecord.peak_hand_speed_m_s) as number) * 2.23694
                      ).toFixed(1)}{' '}
                      mph
                    </div>
                  )}
                </div>
                <div className="bg-[#111726] border border-slate-800 rounded-lg p-3">
                  <div className="text-[10px] text-slate-400">跨步 / 身高</div>
                  <div className="text-base font-bold font-mono text-white mt-1">
                    {coachMetrics?.kinematics?.stride_pct_height ?? selectedRecord.stride_pct_height ?? '—'} %
                  </div>
                  {coachMetrics?.kinematics?.stride_m !== null &&
                    coachMetrics?.kinematics?.stride_m !== undefined && (
                      <div className="text-[10px] font-mono text-cyan-300 mt-0.5">
                        {(coachMetrics.kinematics.stride_m * 100).toFixed(1)} cm /{' '}
                        {coachMetrics.kinematics.stride_m.toFixed(2)} m
                      </div>
                    )}
                </div>
                <div className="bg-[#111726] border border-slate-800 rounded-lg p-3">
                  <div className="text-[10px] text-slate-400">MER 髖肩分離</div>
                  <div className="text-base font-bold font-mono text-slate-200 mt-1">
                    {coachMetrics?.kinematics?.hip_shoulder_sep_at_mer_deg ?? selectedRecord.hip_shoulder_sep_at_mer_deg ?? '—'} °
                  </div>
                </div>
                <div className="bg-[#111726] border border-slate-800 rounded-lg p-3">
                  <div className="text-[10px] text-slate-400">FC 肩外展角</div>
                  <div className="text-base font-bold font-mono text-slate-200 mt-1">
                    {coachMetrics?.kinematics?.shoulder_abduction_at_fc_deg ?? selectedRecord.shoulder_abduction_at_fc_deg ?? '—'} °
                  </div>
                </div>
                <div className="bg-[#111726] border border-slate-800 rounded-lg p-3">
                  <div className="text-[10px] text-slate-400">動態最大外旋</div>
                  <div className="text-base font-bold font-mono text-amber-300 mt-1">
                    {coachMetrics?.video_rom?.dynamic_mer_deg ?? selectedRecord.dynamic_mer_deg ?? '—'} °
                  </div>
                </div>
                <div className="bg-[#111726] border border-slate-800 rounded-lg p-3">
                  <div className="text-[10px] text-slate-400">球速 / 球種</div>
                  <div className="text-sm font-bold font-mono text-slate-200 mt-1">
                    {selectedRecord.ball_speed_kph
                      ? formatBallSpeedDual(selectedRecord.ball_speed_kph)
                      : selectedRecord.pitch_type
                        ? PITCH_TYPE_LABELS[selectedRecord.pitch_type] || selectedRecord.pitch_type
                        : '—'}
                  </div>
                  {selectedRecord.ball_speed_kph && selectedRecord.pitch_type && (
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {PITCH_TYPE_LABELS[selectedRecord.pitch_type] || selectedRecord.pitch_type}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-cyan-400" />
                  <span>示警項目與風險判斷依據</span>
                </div>
                {selectedRecord.flagged_summaries.length === 0 ? (
                  <div className="bg-emerald-950/30 border border-emerald-700/40 rounded-lg p-3 text-emerald-300">
                    本次投球各項評估指標均在安全／正常範圍內，無觸發風險示警項目。
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {selectedRecord.flagged_summaries.map((line, i) => (
                      <div
                        key={i}
                        className="bg-[#111726] border border-amber-500/30 rounded-lg px-3 py-2 text-slate-200 leading-relaxed"
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
