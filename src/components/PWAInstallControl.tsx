import React from 'react';
import { Download } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface PWAInstallButtonProps {
  onOpenDownloadPage: () => void;
  isActive?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  onOpenDownloadPage,
  isActive = false,
}) => {
  return (
    <button
      type="button"
      onClick={onOpenDownloadPage}
      className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
        isActive
          ? 'bg-emerald-500 text-slate-950 border-emerald-400 font-bold shadow-sm'
          : 'text-emerald-300 hover:text-emerald-200 bg-emerald-950/50 hover:bg-emerald-900/60 border-emerald-700/60'
      }`}
      title="前往應用程式與 APK 下載頁面"
    >
      <Download className="w-3.5 h-3.5" />
      <span className="hidden xl:inline">下載頁</span>
    </button>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600/95 border border-amber-400/50 px-3 py-1.5 text-xs font-medium text-white shadow-lg">
      <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
      <span>離線模式 — 目前使用本機快取執行</span>
    </div>
  );
};
