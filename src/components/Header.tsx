import React from 'react';
import {
  Activity,
  Layers,
  History,
  BookOpen,
  Sparkles,
  UploadCloud,
  LogOut,
  KeyRound,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { AuthSession } from '../services/authService';
import { PWAInstallButton } from './PWAInstallControl';

interface HeaderProps {
  appMode: 'athlete' | 'coach';
  setAppMode: (mode: 'athlete' | 'coach') => void;
  activeTab: 'analysis' | 'aicoach' | 'multicam' | 'history' | 'download';
  setActiveTab: (tab: 'analysis' | 'aicoach' | 'multicam' | 'history' | 'download') => void;
  onNewAnalysis: () => void;
  onOpenTutorial?: () => void;
  currentUser: AuthSession;
  onOpenChangePassword: () => void;
  onLogout: () => void;
  isProcessing?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  appMode,
  setAppMode,
  activeTab,
  setActiveTab,
  onNewAnalysis,
  onOpenTutorial,
  currentUser,
  onOpenChangePassword,
  onLogout,
  isProcessing = false,
}) => {
  return (
    <header className="border-b border-slate-800/80 bg-[#0b0f19]/95 backdrop-blur-md sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Zone 1: Brand Wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="w-9 h-9 rounded-lg bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shadow-sm shadow-cyan-950/40">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <div className="text-base font-bold tracking-tight text-slate-100 flex items-center gap-2">
              <span>PITCHMETRICS</span>
              <span className="text-[11px] font-mono text-cyan-400 font-semibold tracking-wider uppercase hidden sm:inline">
                BIOMECHANICS
              </span>
            </div>
            <div className="text-[11px] text-slate-400 hidden sm:block">棒球投手單鏡頭生物力學與受傷風險評估系統</div>
          </div>

          {/* 選手分析模式 / 教練檢視模式切換 */}
          <div data-tour="mode-switch" className="flex items-center bg-[#070a12] border border-slate-800 rounded-lg p-0.5 ml-1">
            <button
              type="button"
              onClick={() => setAppMode('athlete')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors whitespace-nowrap ${
                appMode === 'athlete'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              選手分析模式
            </button>
            <button
              type="button"
              onClick={() => setAppMode('coach')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors flex items-center gap-1 whitespace-nowrap ${
                appMode === 'coach'
                  ? 'bg-emerald-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-emerald-300'
              }`}
            >
              <Users className="w-3 h-3" />
              <span>教練檢視模式</span>
            </button>
          </div>
        </div>

        {/* Zone 2: Navigation Links (僅選手分析模式顯示) */}
        {appMode === 'athlete' && (
        <nav className="hidden md:flex items-center gap-1">
          <button
            onClick={() => setActiveTab('analysis')}
            className={`px-2.5 lg:px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === 'analysis'
                ? 'bg-slate-800/90 text-cyan-400 font-semibold border border-slate-700/60'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>動作分析</span>
          </button>
          <button
            onClick={() => setActiveTab('aicoach')}
            className={`px-2.5 lg:px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === 'aicoach'
                ? 'bg-gradient-to-r from-cyan-950/90 to-blue-950/90 text-cyan-300 font-semibold border border-cyan-700/60 shadow-sm shadow-cyan-950/50'
                : 'text-cyan-400 hover:text-cyan-200 hover:bg-cyan-950/30'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-cyan-400 animate-pulse" />
            <span>AI 教練</span>
          </button>
          <button
            onClick={() => setActiveTab('multicam')}
            className={`px-2.5 lg:px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === 'multicam'
                ? 'bg-slate-800/90 text-cyan-400 font-semibold border border-slate-700/60'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>多機位</span>
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`px-2.5 lg:px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === 'history'
                ? 'bg-slate-800/90 text-cyan-400 font-semibold border border-slate-700/60'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>投手履歷</span>
          </button>
        </nav>
        )}

        {/* Zone 3: Primary Actions & Security Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton
            onOpenDownloadPage={() => {
              setAppMode('athlete');
              setActiveTab('download');
            }}
            isActive={appMode === 'athlete' && activeTab === 'download'}
          />

          {onOpenTutorial && (
            <button
              onClick={onOpenTutorial}
              className="px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700 border border-slate-700/60 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              title="查看新手拍攝建議與使用教學"
            >
              <BookOpen className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden xl:inline">使用教學</span>
            </button>
          )}

          <button
            data-tour="new-analysis"
            onClick={onNewAnalysis}
            disabled={isProcessing}
            className="px-3 py-1.5 text-xs font-semibold text-slate-950 bg-cyan-400 hover:bg-cyan-300 rounded-lg transition-colors flex items-center gap-1.5 shadow-sm shadow-cyan-950/60 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <UploadCloud className="w-4 h-4" />
            <span>分析新影片</span>
          </button>

          {/* 使用者身分與密碼鎖定區 */}
          <div className="flex items-center gap-1 pl-2 ml-1 border-l border-slate-800">
            <div
              className="hidden lg:flex items-center gap-1.5 px-2 py-1 rounded bg-slate-900 border border-slate-800 text-[11px] text-slate-300"
              title={
                currentUser.provider === 'google'
                  ? `Google 已驗證帳號: ${currentUser.email || currentUser.displayName}`
                  : `已驗證帳號: ${currentUser.username}`
              }
            >
              {currentUser.provider === 'google' && currentUser.photoURL ? (
                <img
                  src={currentUser.photoURL}
                  alt={currentUser.displayName}
                  referrerPolicy="no-referrer"
                  className="w-4 h-4 rounded-full object-cover border border-slate-700"
                />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span className="font-medium max-w-[100px] truncate">{currentUser.displayName}</span>
            </div>
            {currentUser.provider !== 'google' && (
              <button
                onClick={onOpenChangePassword}
                disabled={isProcessing}
                title="變更登入密碼"
                className="p-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700/60 transition-colors disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5 text-cyan-400" />
              </button>
            )}
            <button
              onClick={onLogout}
              disabled={isProcessing}
              title="安全鎖定並登出，保護選手隱私資料"
              className="px-2.5 py-1.5 rounded-lg bg-slate-800/80 hover:bg-rose-950/70 text-slate-300 hover:text-rose-300 border border-slate-700/60 hover:border-rose-700/60 text-xs font-medium flex items-center gap-1 transition-colors disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">鎖定登出</span>
            </button>
          </div>
        </div>
      </div>

      {/* 手機版頁籤列 (僅選手分析模式顯示) */}
      {appMode === 'athlete' && (
      <div className="md:hidden border-t border-slate-800/60 px-4 py-1.5 flex items-center gap-1 overflow-x-auto">
        <button
          onClick={() => setActiveTab('analysis')}
          className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
            activeTab === 'analysis' ? 'bg-slate-800 text-cyan-400' : 'text-slate-400'
          }`}
        >
          動作分析
        </button>
        <button
          onClick={() => setActiveTab('aicoach')}
          className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
            activeTab === 'aicoach' ? 'bg-cyan-950 text-cyan-300' : 'text-cyan-400'
          }`}
        >
          AI 動作修正教練
        </button>
        <button
          onClick={() => setActiveTab('multicam')}
          className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
            activeTab === 'multicam' ? 'bg-slate-800 text-cyan-400' : 'text-slate-400'
          }`}
        >
          多機位同步
        </button>
        <button
          onClick={() => setActiveTab('history')}
          className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap ${
            activeTab === 'history' ? 'bg-slate-800 text-cyan-400' : 'text-slate-400'
          }`}
        >
          投手履歷
        </button>
      </div>
      )}
    </header>
  );
};
