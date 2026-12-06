import React, { useState } from 'react';
import {
  Download,
  Smartphone,
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  CheckCircle2,
  Terminal,
  FileCode2,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { buildAllSourceBundle, downloadTextFile } from '../utils/exportSourceCode';

interface DownloadPageProps {
  onBack: () => void;
}

export const DownloadPage: React.FC<DownloadPageProps> = ({ onBack }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);
  const [isExportingSource, setIsExportingSource] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const originUrl =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://ais-pre-mkldlz537boaibytigdpji-940902768047.asia-southeast1.run.app';
  const manifestUrl = `${originUrl}/manifest.webmanifest`;
  const bubblewrapCmd = `npm install -g @bubblewrap/cli && bubblewrap init --manifest ${manifestUrl} && bubblewrap build`;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleInstallClick = async () => {
    const ok = await install();
    if (ok) {
      setInstallFeedback('已觸發應用程式安裝，請依照裝置提示完成加入桌面。');
    }
  };

  const handleExportSource = async () => {
    setIsExportingSource(true);
    setExportNotice(null);
    try {
      const { content, fileCount, byteSize } = await buildAllSourceBundle();
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadTextFile(`pitchmetrics-source-export-${stamp}.md`, content);
      setExportNotice(`已匯出全部 ${fileCount} 個原始碼與規則設定檔（約 ${Math.round(byteSize / 1024)} KB）。`);
    } finally {
      setIsExportingSource(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto w-full flex flex-col gap-5 text-xs text-slate-300">
      <div className="bg-[#0e1424] border border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Download className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-white">PITCHMETRICS 應用程式下載與安裝頁面</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              將分析系統安裝至 Android / iOS / 電腦桌面，或取得簽章版 Android `.apk` 安裝檔
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onBack}
          className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium flex items-center gap-1.5 border border-slate-700 transition-colors"
        >
          <ArrowLeft className="w-4 h-4 text-cyan-400" />
          <span>返回分析畫面</span>
        </button>
      </div>

      {/* 裝置快速安裝區塊 */}
      <div className="bg-[#0b101d] border border-slate-800 rounded-xl p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-sm font-bold text-white">一鍵安裝本機應用程式 (PWA / WebAPK)</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                支援全螢幕獨立視窗、離線分析運算與 IndexedDB 資料庫儲存
              </p>
            </div>
          </div>

          {isInstalled ? (
            <span className="px-3 py-1.5 rounded-lg bg-emerald-950/50 border border-emerald-700/50 text-emerald-300 font-bold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              <span>已安裝為獨立應用程式</span>
            </span>
          ) : isInstallable ? (
            <button
              type="button"
              onClick={handleInstallClick}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold flex items-center gap-1.5 shadow-lg shadow-emerald-950/40 transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>立即下載並安裝 App</span>
            </button>
          ) : (
            <span className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-400 text-[11px]">
              請使用瀏覽器選單進行安裝
            </span>
          )}
        </div>

        {installFeedback && (
          <div className="bg-emerald-950/40 border border-emerald-700/50 rounded-lg px-3.5 py-2.5 text-emerald-300">
            {installFeedback}
          </div>
        )}

        {isIOS && !isInstalled && (
          <div className="bg-cyan-950/30 border border-cyan-800/50 rounded-lg p-3.5 space-y-1">
            <div className="font-bold text-cyan-300">iPhone / iPad (Safari) 安裝步驟</div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              點擊 Safari 工具列「分享按鈕」（方形向上箭頭圖示） → 向下捲動選擇{' '}
              <strong>「加入主畫面」</strong>（Add to Home Screen），即可完成安裝。
            </p>
          </div>
        )}
      </div>

      {/* Android APK 打包下載頁面 */}
      <div className="bg-[#0b101d] border border-slate-800 rounded-xl p-5 flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">Android `.apk` 實體安裝包下載</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              透過 PWABuilder 線上將目前 Web App 打包為可直接側載安裝的 signed `.apk`
            </p>
          </div>
          <a
            href="https://www.pwabuilder.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold flex items-center gap-1.5 transition-colors"
          >
            <span>前往 PWABuilder 下載 APK</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        <div className="flex items-center gap-2 bg-[#070a12] border border-slate-700 rounded-lg px-3 py-2">
          <code className="flex-1 text-[11px] text-cyan-300 font-mono truncate">{originUrl}</code>
          <button
            type="button"
            onClick={() => copyText('url', originUrl)}
            className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 text-[11px] shrink-0"
          >
            {copiedKey === 'url' ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span>已複製</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>複製網址</span>
              </>
            )}
          </button>
        </div>

        <ol className="list-decimal list-inside text-[11px] text-slate-300 space-y-1">
          <li>複製上方已發布之系統網址（Shared App URL）並開啟 PWABuilder。</li>
          <li>
            貼上網址後點擊 <strong>Package for Stores</strong> → <strong>Android</strong> →{' '}
            <strong>Generate Package</strong>。
          </li>
          <li>
            解壓縮取得 <code>signed.apk</code> 並安裝於 Android 裝置即可。
          </li>
        </ol>

        <div className="pt-2 border-t border-slate-800/80 space-y-2">
          <div className="font-bold text-slate-200 text-xs flex items-center gap-1.5">
            <Terminal className="w-3.5 h-3.5 text-cyan-400" />
            <span>本機 CLI 建置指令 (Google Bubblewrap)</span>
          </div>
          <div className="flex items-start gap-2 bg-[#070a12] border border-slate-700 rounded-lg p-2.5">
            <code className="flex-1 text-[11px] text-emerald-300 font-mono break-all">
              {bubblewrapCmd}
            </code>
            <button
              type="button"
              onClick={() => copyText('cmd', bubblewrapCmd)}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 text-[11px] shrink-0"
            >
              {copiedKey === 'cmd' ? (
                <>
                  <Check className="w-3 h-3 text-emerald-400" />
                  <span>已複製</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>複製指令</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* 完整專案原始碼匯出區 */}
      <div className="bg-[#0b101d] border border-indigo-500/30 rounded-xl p-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileCode2 className="w-5 h-5 text-indigo-400" />
            <div>
              <h2 className="text-sm font-bold text-white">匯出全部專案原始碼與安全規則 (.md)</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                將所有前端程式、Cloud Sync、骨架重建封包邏輯與 Firestore 規則打包為單一 Markdown 檔案下載檢視
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportSource}
            disabled={isExportingSource}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold flex items-center gap-1.5 transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>{isExportingSource ? '正在打包原始碼…' : '下載全部程式碼 (.md)'}</span>
          </button>
        </div>

        {exportNotice && (
          <div className="bg-indigo-950/40 border border-indigo-700/50 rounded-lg px-3.5 py-2 text-indigo-200 text-[11px]">
            {exportNotice}
          </div>
        )}
      </div>
    </div>
  );
};
