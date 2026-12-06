import React, { useState, useEffect } from 'react';
import {
  X,
  ShieldAlert,
  UserCheck,
  FileWarning,
  Link2,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Copy,
  Check,
  Database,
  Sparkles,
  AlertTriangle,
  Send,
  Layers,
  FileCode2,
} from 'lucide-react';
import {
  CloudSyncDiagnostics,
  CloudSyncLiveProbeResult,
  runLiveCloudSyncDiagnostics,
} from '../services/cloudTeamService';
import { firebaseAuth, firebaseConfig } from '../services/firebaseClient';
import { buildAllSourceBundle, downloadTextFile } from '../utils/exportSourceCode';

interface CloudSyncDiagnosticModalProps {
  isOpen: boolean;
  onClose: () => void;
  diagnostics: CloudSyncDiagnostics | null;
  errorMessage: string;
  teamCode?: string;
  recordId?: string;
  onRetryWithOptions?: (opts: {
    forceNewRecordId?: boolean;
    skipPosePacket?: boolean;
  }) => Promise<void>;
  isRetrying?: boolean;
}

function parseFirestoreErrorJson(raw: string): Record<string, any> | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // ignore non-json errors
  }
  return null;
}

export const CloudSyncDiagnosticModal: React.FC<CloudSyncDiagnosticModalProps> = ({
  isOpen,
  onClose,
  diagnostics,
  errorMessage,
  teamCode,
  recordId,
  onRetryWithOptions,
  isRetrying = false,
}) => {
  const [liveProbe, setLiveProbe] = useState<CloudSyncLiveProbeResult | null>(
    diagnostics?.liveProbe ?? null
  );
  const [isProbing, setIsProbing] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const [isExportingSource, setIsExportingSource] = useState(false);
  const [exportSourceStatus, setExportSourceStatus] = useState<string | null>(null);

  useEffect(() => {
    setLiveProbe(diagnostics?.liveProbe ?? null);
  }, [diagnostics, isOpen]);

  if (!isOpen) return null;

  const parsedJson = parseFirestoreErrorJson(errorMessage);
  const effectiveUid =
    liveProbe?.authUid ||
    diagnostics?.liveProbe?.authUid ||
    parsedJson?.authInfo?.userId ||
    firebaseAuth.currentUser?.uid ||
    '未登入';
  const effectiveEmail =
    liveProbe?.authEmail ||
    diagnostics?.liveProbe?.authEmail ||
    parsedJson?.authInfo?.email ||
    firebaseAuth.currentUser?.email ||
    '—';
  const effectiveVerified =
    liveProbe?.emailVerified ??
    diagnostics?.liveProbe?.emailVerified ??
    parsedJson?.authInfo?.emailVerified ??
    firebaseAuth.currentUser?.emailVerified ??
    false;

  const effectivePath =
    diagnostics?.targetPath ||
    liveProbe?.recordPath ||
    parsedJson?.path ||
    (recordId ? `records/${recordId}` : 'records/(未知)');
  const effectiveTeamCode =
    diagnostics?.teamCode || liveProbe?.teamCode || teamCode || '—';

  const handleRunLiveProbe = async () => {
    setIsProbing(true);
    try {
      const targetRec =
        diagnostics?.targetRecordId ||
        recordId ||
        (typeof parsedJson?.path === 'string'
          ? parsedJson.path.replace(/^records\//, '')
          : undefined);
      const res = await runLiveCloudSyncDiagnostics({
        teamCode: effectiveTeamCode !== '—' ? effectiveTeamCode : undefined,
        recordId: targetRec,
      });
      setLiveProbe(res);
    } finally {
      setIsProbing(false);
    }
  };

  const handleCopyDiagnostics = () => {
    const report = {
      capturedAt: diagnostics?.capturedAt || new Date().toISOString(),
      errorMessage,
      parsedError: parsedJson,
      diagnostics,
      latestLiveProbe: liveProbe,
    };
    navigator.clipboard?.writeText(JSON.stringify(report, null, 2)).catch(() => {});
    setCopiedJson(true);
    window.setTimeout(() => setCopiedJson(false), 1800);
  };

  const handleCopyUid = () => {
    if (!effectiveUid || effectiveUid === '未登入') return;
    navigator.clipboard?.writeText(effectiveUid).catch(() => {});
    setCopiedUid(true);
    window.setTimeout(() => setCopiedUid(false), 1500);
  };

  const handleExportAllSource = async () => {
    setIsExportingSource(true);
    setExportSourceStatus(null);
    try {
      const diagReport = JSON.stringify(
        {
          capturedAt: diagnostics?.capturedAt || new Date().toISOString(),
          errorMessage,
          parsedError: parsedJson,
          diagnostics,
          latestLiveProbe: liveProbe,
        },
        null,
        2
      );
      const { content, fileCount, byteSize } = await buildAllSourceBundle({
        diagnosticSummaryJson: diagReport,
      });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadTextFile(`pitchmetrics-source-export-${stamp}.md`, content);
      setExportSourceStatus(`已匯出 ${fileCount} 個檔案 (${Math.round(byteSize / 1024)} KB)`);
      window.setTimeout(() => setExportSourceStatus(null), 4000);
    } finally {
      setIsExportingSource(false);
    }
  };

  const failedChecks = (diagnostics?.rulesChecks || []).filter((c) => !c.passed);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="bg-[#0b101d] border border-rose-500/40 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* 標題列 */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-rose-950/20">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-rose-400">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white flex flex-wrap items-center gap-2">
                <span>雲端同步權限診斷報告</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-950 text-rose-300 border border-rose-700/60">
                  Missing or insufficient permissions
                </span>
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                逐項核對 Firebase 身分、寫入路徑、重複上傳衝突、球隊代碼關聯與安全規則欄位檢查
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 內容捲動區 */}
        <div className="flex-1 overflow-y-auto p-5 flex flex-col gap-4 text-xs text-slate-300">
          {/* 3 大核心診斷卡：Auth / Target Path & Duplicate / Team Linkage */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* 1. Firebase 登入身分 */}
            <div className="bg-[#111726] border border-slate-800 rounded-lg p-3.5 flex flex-col gap-2">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <UserCheck className="w-4 h-4 text-cyan-400" />
                  <span>Firebase 登入身分</span>
                </span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                    effectiveVerified
                      ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/50'
                      : 'bg-rose-950/60 text-rose-300 border-rose-700/50'
                  }`}
                >
                  {effectiveVerified ? '已驗證信箱' : '未驗證信箱'}
                </span>
              </div>

              <div className="flex flex-col gap-1.5 font-mono text-[11px]">
                <div>
                  <div className="text-slate-500 text-[10px]">User ID (UID)</div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-cyan-300 break-all">{effectiveUid}</span>
                    {effectiveUid !== '未登入' && (
                      <button
                        type="button"
                        onClick={handleCopyUid}
                        className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 shrink-0"
                        title="複製 UID"
                      >
                        {copiedUid ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 text-[10px]">Email / Provider</div>
                  <div className="text-slate-200 break-all">{effectiveEmail}</div>
                </div>
                <div>
                  <div className="text-slate-500 text-[10px]">Firestore 資料庫 ID</div>
                  <div className="text-slate-400 break-all text-[10px]">
                    {liveProbe?.databaseId || firebaseConfig.firestoreDatabaseId || '(default)'}
                  </div>
                </div>
              </div>
            </div>

            {/* 2. 寫入路徑與重複上傳檢查 */}
            <div className="bg-[#111726] border border-slate-800 rounded-lg p-3.5 flex flex-col gap-2">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <FileWarning className="w-4 h-4 text-amber-400" />
                  <span>寫入路徑與重複衝突</span>
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 border border-slate-700">
                  {diagnostics?.writeMode || parsedJson?.operationType || 'write'}
                </span>
              </div>

              <div className="flex flex-col gap-1.5 font-mono text-[11px]">
                <div>
                  <div className="text-slate-500 text-[10px]">嘗試寫入路徑 (Path)</div>
                  <div className="text-amber-300 break-all mt-0.5">{effectivePath}</div>
                </div>
                <div>
                  <div className="text-slate-500 text-[10px]">重複上傳伺服器探測</div>
                  <div className="text-slate-200 font-sans text-[11px] leading-relaxed">
                    {liveProbe?.recordProbeError
                      ? `探測失敗：${liveProbe.recordProbeError}`
                      : liveProbe?.recordExistsOnServer === true
                      ? `伺服器已存在該文件 (athlete=${liveProbe.recordExistingAthleteUid || '—'}, team=${liveProbe.recordExistingTeamCode || '—'})`
                      : liveProbe?.recordExistsOnServer === false
                      ? '伺服器尚無此文件（非重複 ID 佔用衝突，為全新 create）'
                      : diagnostics?.duplicateCheckDetail || '尚未完成探測'}
                  </div>
                </div>
                {diagnostics && (
                  <div className="text-[10px] text-slate-400">
                    骨架封包: {diagnostics.hasPosePacket ? `${diagnostics.poseFrames} 幀` : '未附加'} · 大小約{' '}
                    {(diagnostics.payloadBytesApprox / 1024).toFixed(1)} KB
                  </div>
                )}
              </div>
            </div>

            {/* 3. 球隊代碼關聯性檢查 */}
            <div className="bg-[#111726] border border-slate-800 rounded-lg p-3.5 flex flex-col gap-2">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <Link2 className="w-4 h-4 text-emerald-400" />
                  <span>球隊代碼關聯性</span>
                </span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                    liveProbe?.teamSource === 'server' && liveProbe?.teamExistsOnServer
                      ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/50'
                      : 'bg-amber-950/60 text-amber-300 border-amber-700/50'
                  }`}
                >
                  {liveProbe?.teamSource === 'server'
                    ? liveProbe.teamExistsOnServer
                      ? '伺服器存在'
                      : '伺服器無此代碼'
                    : liveProbe?.teamSource === 'cache'
                    ? '僅本機快取'
                    : '未確認'}
                </span>
              </div>

              <div className="flex flex-col gap-1.5 font-mono text-[11px]">
                <div>
                  <div className="text-slate-500 text-[10px]">球隊代碼 / 名稱</div>
                  <div className="text-white mt-0.5">
                    <span className="text-cyan-300 font-bold">{effectiveTeamCode}</span>
                    {liveProbe?.teamName ? ` · ${liveProbe.teamName}` : ''}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 text-[10px]">Team Coach UID vs Payload</div>
                  <div className="text-slate-300 break-all text-[10px]">
                    伺服器教練: {liveProbe?.teamCoachUid || '—'}
                  </div>
                  {diagnostics?.payloadCoachUid && (
                    <div className="text-slate-400 break-all text-[10px]">
                      寫入帶入值: {diagnostics.payloadCoachUid}
                      {diagnostics.payloadCoachUid === liveProbe?.teamCoachUid
                        ? ' (相符)'
                        : ' (不符!)'}
                    </div>
                  )}
                </div>
                {diagnostics?.sameCoachAndAthlete && (
                  <div className="text-[10px] font-sans text-cyan-300/90 bg-cyan-950/40 border border-cyan-800/40 rounded px-2 py-1">
                    目前以「球隊建立者本人」帳號同步測試 (coach_uid == athlete_uid)。
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 運作版本差異核對表 (teams 成功 vs records 失敗) */}
          <div className="bg-[#0e1526] border border-slate-800 rounded-lg p-4 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-cyan-400" />
                <span>正常運作流程核對：為何「建立/查詢球隊 (teams)」成功而「上傳分析紀錄 (records)」被拒？</span>
              </div>
              <span className="text-[10px] font-mono text-slate-400">
                規則核對清單
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
              <div className="bg-[#090e1a] border border-emerald-800/40 rounded-lg p-3">
                <div className="font-bold text-emerald-300 mb-1 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>teams/&#123;teamCode&#125;（已正常運作）</span>
                </div>
                <ul className="text-slate-400 space-y-1 list-disc list-inside leading-relaxed">
                  <li>僅驗證 5 個基礎欄位、無選填欄位與無巢狀封包。</li>
                  <li>
                    無跨文件查詢（不呼叫 <code className="text-slate-200">exists()</code> /{' '}
                    <code className="text-slate-200">get()</code>）。
                  </li>
                  <li>單純比對 <code className="text-slate-200">coach_uid == request.auth.uid</code> 與伺服器時間。</li>
                </ul>
              </div>

              <div className="bg-[#090e1a] border border-rose-800/40 rounded-lg p-3">
                <div className="font-bold text-rose-300 mb-1 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>records/&#123;recordId&#125;（嚴格關聯與封包檢查）</span>
                </div>
                <ul className="text-slate-400 space-y-1 list-disc list-inside leading-relaxed">
                  <li>
                    額外執行跨文件驗證 <code className="text-slate-200">isLinkedToTeam</code>：必須於伺服器讀到{' '}
                    <code className="text-slate-200">teams/{effectiveTeamCode}</code> 且{' '}
                    <code className="text-slate-200">coach_uid</code> 相符。
                  </li>
                  <li>
                    強制檢查 11 個必填欄位 + 最多 22 個允許欄位、字串長度與{' '}
                    <code className="text-slate-200">flagged</code> 陣列上限 (≤20)。
                  </li>
                  <li>
                    若附加 <code className="text-slate-200">pose_packet</code>，額外檢查 17 個欄位、影格數量 (15~180) 與單行座標字串 (≤700 字元)。
                  </li>
                </ul>
              </div>
            </div>

            {failedChecks.length > 0 ? (
              <div className="bg-rose-950/40 border border-rose-700/50 rounded-lg px-3 py-2 text-rose-200">
                <strong>本次偵測到 {failedChecks.length} 項規則預檢異常：</strong>
                {failedChecks.map((c) => `${c.label} (${c.detail})`).join('；')}
              </div>
            ) : (
              <div className="bg-amber-950/30 border border-amber-700/40 rounded-lg px-3 py-2 text-amber-200 leading-relaxed">
                <strong>前端 11 項規則預檢皆已通過 (rulePre=ok)：</strong>
                表示所有傳送欄位與本地端型別皆符合規則。建議點擊下方「<strong>不含骨架封包測試同步</strong>」或「<strong>重新檢查伺服器狀態</strong>」，可立即區分是{' '}
                <code className="text-amber-100">pose_packet</code> 還是{' '}
                <code className="text-amber-100">isLinkedToTeam / 伺服器規則部署</code> 造成拒絕。
              </div>
            )}
          </div>

          {/* 逐項安全規則預檢明細 */}
          {diagnostics?.rulesChecks && diagnostics.rulesChecks.length > 0 && (
            <div className="bg-[#111726] border border-slate-800 rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between bg-[#0e1422]">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <Database className="w-4 h-4 text-cyan-400" />
                  <span>Firestore 安全規則逐項核對 ({diagnostics.rulesChecks.length} 項)</span>
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  通過 {diagnostics.rulesChecks.filter((c) => c.passed).length} /{' '}
                  {diagnostics.rulesChecks.length}
                </span>
              </div>
              <div className="divide-y divide-slate-800/80 max-h-60 overflow-y-auto">
                {diagnostics.rulesChecks.map((item) => (
                  <div
                    key={item.id}
                    className="px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <div className="flex items-center gap-2">
                      {item.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      )}
                      <span className={item.passed ? 'text-slate-200' : 'text-rose-300 font-bold'}>
                        {item.label}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-slate-400 break-all">
                      {item.detail}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 原始錯誤訊息檢視 */}
          <div className="bg-[#070a12] border border-slate-800 rounded-lg p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono text-slate-400">原始回傳錯誤載荷</span>
              <button
                type="button"
                onClick={() => setShowRawJson((prev) => !prev)}
                className="text-[11px] text-cyan-400 hover:text-cyan-300 font-medium"
              >
                {showRawJson ? '隱藏詳細 JSON' : '展開詳細 JSON'}
              </button>
            </div>
            {showRawJson && (
              <pre className="mt-2 p-2.5 rounded bg-black/50 border border-slate-800 text-[10px] font-mono text-rose-200 overflow-x-auto whitespace-pre-wrap break-all">
                {parsedJson ? JSON.stringify(parsedJson, null, 2) : errorMessage}
              </pre>
            )}
          </div>
        </div>

        {/* 底部除錯操作工具列 */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-[#080d18] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRunLiveProbe}
              disabled={isProbing || isRetrying}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-cyan-300 border border-cyan-700/40 text-xs font-medium flex items-center gap-1.5 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isProbing ? 'animate-spin' : ''}`} />
              <span>{isProbing ? '探測中…' : '重新檢查伺服器狀態'}</span>
            </button>

            <button
              type="button"
              onClick={handleCopyDiagnostics}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-medium flex items-center gap-1.5 transition-colors"
            >
              {copiedJson ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-300">已複製報告</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>複製完整診斷 JSON</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleExportAllSource}
              disabled={isExportingSource || isRetrying}
              className="px-3 py-1.5 rounded-lg bg-indigo-950/70 hover:bg-indigo-900/70 disabled:opacity-50 text-indigo-200 border border-indigo-600/50 text-xs font-medium flex items-center gap-1.5 transition-colors"
              title="匯出所有前端、規則與設定原始碼 (.md)，包含目前診斷報告"
            >
              <FileCode2 className="w-3.5 h-3.5 text-indigo-300" />
              <span>
                {isExportingSource
                  ? '打包原始碼中…'
                  : exportSourceStatus || '匯出所有程式碼 (.md)'}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 ml-auto">
            {onRetryWithOptions && (
              <>
                <button
                  type="button"
                  disabled={isRetrying}
                  onClick={() => onRetryWithOptions({ skipPosePacket: true })}
                  className="px-3 py-1.5 rounded-lg bg-amber-950/60 hover:bg-amber-900/60 disabled:opacity-50 text-amber-200 border border-amber-700/50 text-xs font-medium flex items-center gap-1.5 transition-colors"
                  title="排除骨架封包，僅測試基本紀錄與球隊關聯寫入"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>不含骨架封包測試同步</span>
                </button>

                <button
                  type="button"
                  disabled={isRetrying}
                  onClick={() => onRetryWithOptions({ forceNewRecordId: true })}
                  className="px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 transition-colors shadow-lg shadow-cyan-950/40"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isRetrying ? '重試上傳中…' : '改用新紀錄 ID 重試'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors"
            >
              關閉
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
