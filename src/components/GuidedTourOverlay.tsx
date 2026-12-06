import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  ChevronRight,
  ChevronLeft,
  BookOpen,
  SkipForward,
  Sparkles,
} from 'lucide-react';

export interface TourStep {
  id: string;
  selector: string;
  title: string;
  description: string;
  badge: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'new-analysis',
    selector: '[data-tour="new-analysis"]',
    badge: '步驟 1 / 5 · 影片匯入',
    title: '匯入實拍投球影片並調整儲存設定',
    description:
      '點擊右上角「分析新影片」上傳手機慢動作 MP4 / MOV 影片。您可自由裁切投球起訖秒數、選擇影格率，並依裝置空間選擇寫入本機資料庫或僅於記憶體播放。',
  },
  {
    id: 'pitch-viewer',
    selector: '[data-tour="pitch-viewer"]',
    badge: '步驟 2 / 5 · 骨架檢視器',
    title: '影片與 2D 骨架追蹤檢視器',
    description:
      '支援「重疊覆蓋」、「左右並排對比（原片 vs 分析）」與「純力學骨架」，並內建低倍速逐幀同步與時間軸微調；分析後可一鍵匯出高畫質 MP4 重合影片。',
  },
  {
    id: 'risk-panel',
    selector: '[data-tour="risk-panel"]',
    badge: '步驟 3 / 5 · 風險評估',
    title: '逆向動力學與受傷風險評估面板',
    description:
      '自動計算肘外翻力矩峰值 (PEVT)、肘內側關節剪力、跨步長度比與同儕 Z-Score 常模，並標示 FC、MER、BR 三大關鍵事件負荷與臨床警戒燈號。',
  },
  {
    id: 'ai-coach',
    selector: '[data-tour="ai-coach"]',
    badge: '步驟 4 / 5 · AI 動作教練',
    title: 'AI 動作修正教練即時諮詢',
    description:
      '點擊「開始諮詢」或上方 AI 教練頁籤，系統將自動帶入該次投球的動力學實測數據與錯誤警示，為您剖析機制缺陷並提供專屬修正訓練菜單。',
  },
  {
    id: 'mode-switch',
    selector: '[data-tour="mode-switch"]',
    badge: '步驟 5 / 5 · 教練與球隊同步',
    title: '選手分析模式 / 教練檢視模式切換',
    description:
      '切換至「教練檢視模式」即可一鍵產生球隊邀請碼；選手設定代碼後，分析完成的力學摘要與風險燈號將自動同步至教練雲端儀表板。',
  },
];

interface GuidedTourOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenFullManual: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const GuidedTourOverlay: React.FC<GuidedTourOverlayProps> = ({
  isOpen,
  onClose,
  onOpenFullManual,
}) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const [viewport, setViewport] = useState<{ w: number; h: number }>({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  });

  const currentStep = TOUR_STEPS[stepIdx] || TOUR_STEPS[0];

  const measureTarget = useCallback(() => {
    if (!isOpen) return;
    setViewport({ w: window.innerWidth, h: window.innerHeight });

    const el = document.querySelector(currentStep.selector) as HTMLElement | null;
    if (!el) {
      setTargetRect(null);
      return;
    }

    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) {
      setTargetRect(null);
      return;
    }

    const pad = 8;
    setTargetRect({
      top: Math.max(4, r.top - pad),
      left: Math.max(4, r.left - pad),
      width: Math.min(window.innerWidth - 8, r.width + pad * 2),
      height: Math.min(window.innerHeight - 8, r.height + pad * 2),
    });
  }, [isOpen, currentStep.selector]);

  useEffect(() => {
    if (!isOpen) {
      setStepIdx(0);
      return;
    }

    const el = document.querySelector(currentStep.selector) as HTMLElement | null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }

    const t1 = window.setTimeout(measureTarget, 80);
    const t2 = window.setTimeout(measureTarget, 320);

    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [isOpen, stepIdx, currentStep.selector, measureTarget]);

  if (!isOpen) return null;

  // 計算對話框與箭頭提示的精準擺放位置（不超出螢幕）
  const dialogW = Math.min(390, viewport.w - 24);
  const approxDialogH = 245;
  const arrowGap = 22;

  let dialogTop = Math.max(16, (viewport.h - approxDialogH) / 2);
  let dialogLeft = Math.max(12, (viewport.w - dialogW) / 2);
  let arrowDirection: 'up' | 'down' | 'none' = 'none';
  let arrowX = dialogLeft + dialogW / 2;
  let arrowY = dialogTop;

  if (targetRect) {
    const targetCenterX = targetRect.left + targetRect.width / 2;
    const spaceBelow = viewport.h - (targetRect.top + targetRect.height);
    const spaceAbove = targetRect.top;

    dialogLeft = Math.max(12, Math.min(viewport.w - dialogW - 12, targetCenterX - dialogW / 2));

    if (spaceBelow >= approxDialogH + arrowGap + 12) {
      // 置於目標下方，箭頭指向上方目標
      dialogTop = targetRect.top + targetRect.height + arrowGap;
      arrowDirection = 'up';
      arrowX = Math.max(dialogLeft + 24, Math.min(dialogLeft + dialogW - 24, targetCenterX));
      arrowY = targetRect.top + targetRect.height + 3;
    } else if (spaceAbove >= approxDialogH + arrowGap + 12) {
      // 置於目標上方，箭頭指向下方目標
      dialogTop = targetRect.top - approxDialogH - arrowGap;
      arrowDirection = 'down';
      arrowX = Math.max(dialogLeft + 24, Math.min(dialogLeft + dialogW - 24, targetCenterX));
      arrowY = targetRect.top - 21;
    } else {
      // 目標高度很大（例如整個播放器），浮動置於目標底部或視窗下方並指向目標
      dialogTop = Math.max(16, viewport.h - approxDialogH - 20);
      arrowDirection = 'up';
      arrowX = Math.max(dialogLeft + 24, Math.min(dialogLeft + dialogW - 24, targetCenterX));
      arrowY = Math.max(12, dialogTop - 20);
    }
  }

  const handleNext = () => {
    if (stepIdx < TOUR_STEPS.length - 1) {
      setStepIdx((s) => s + 1);
    } else {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] select-none"
      role="dialog"
      aria-modal="true"
      aria-label="互動式操作導覽"
    >
      {/* 互動攔截層：若無目標框時直接使用半透明黑色遮罩，有目標框時由 Spotlight boxShadow 形成無縫黑遮罩 */}
      <div
        className={`fixed inset-0 transition-opacity duration-200 ${
          targetRect ? 'bg-transparent' : 'bg-black/80 backdrop-blur-[2px]'
        }`}
        onClick={(e) => e.stopPropagation()}
      />

      {/* 強調聚光燈框 (Spotlight Cutout + 半透明黑色遮罩 Dimmer) */}
      {targetRect && (
        <div
          className="fixed pointer-events-none rounded-xl border-2 border-cyan-400 transition-all duration-300 ease-out z-[71]"
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
            boxShadow:
              '0 0 0 9999px rgba(0, 0, 0, 0.78), 0 0 28px rgba(34, 211, 238, 0.45), inset 0 0 12px rgba(34, 211, 238, 0.25)',
          }}
        />
      )}

      {/* 動態箭頭提示 (Arrow Indicator) */}
      {targetRect && arrowDirection !== 'none' && (
        <div
          className="fixed pointer-events-none z-[73] -translate-x-1/2 animate-bounce"
          style={{
            left: arrowX,
            top: arrowY,
          }}
        >
          {arrowDirection === 'up' ? (
            <svg width="28" height="22" viewBox="0 0 28 22" className="drop-shadow-[0_0_8px_rgba(34,211,238,0.9)]">
              <polygon points="14,1 26,18 18,18 18,21 10,21 10,18 2,18" fill="#22d3ee" stroke="#083344" strokeWidth="1.5" />
            </svg>
          ) : (
            <svg width="28" height="22" viewBox="0 0 28 22" className="drop-shadow-[0_0_8px_rgba(34,211,238,0.9)]">
              <polygon points="14,21 26,4 18,4 18,1 10,1 10,4 2,4" fill="#22d3ee" stroke="#083344" strokeWidth="1.5" />
            </svg>
          )}
        </div>
      )}

      {/* 教學對話框 (Dialog Box) */}
      <div
        className="fixed z-[72] bg-[#0b1120] border border-cyan-500/60 rounded-xl shadow-[0_20px_60px_rgba(0,0,0,0.85)] overflow-hidden transition-all duration-300 ease-out"
        style={{
          top: dialogTop,
          left: dialogLeft,
          width: dialogW,
        }}
      >
        {/* 對話框頂部 */}
        <div className="px-4 py-3 bg-[#10182d] border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="text-[11px] font-mono font-bold text-cyan-300">
              {currentStep.badge}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            title="關閉導覽"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 教學文字內容 */}
        <div className="p-4 flex flex-col gap-2.5">
          <h3 className="text-sm font-bold text-white leading-snug">
            {currentStep.title}
          </h3>
          <p className="text-xs text-slate-300 leading-relaxed">
            {currentStep.description}
          </p>

          {/* 步驟進度點 */}
          <div className="flex items-center gap-1.5 pt-1">
            {TOUR_STEPS.map((st, idx) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStepIdx(idx)}
                className={`h-1.5 rounded-full transition-all ${
                  idx === stepIdx
                    ? 'w-6 bg-cyan-400'
                    : idx < stepIdx
                      ? 'w-2.5 bg-cyan-700 hover:bg-cyan-500'
                      : 'w-2.5 bg-slate-700 hover:bg-slate-600'
                }`}
                aria-label={`跳至第 ${idx + 1} 步`}
              />
            ))}
          </div>
        </div>

        {/* 底部控制按鈕區：跳過 / 保留原本教學協助 / 上一步 / 下一步 */}
        <div className="px-4 py-3 bg-[#090d18] border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-medium flex items-center gap-1 transition-colors"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>跳過</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFullManual();
              }}
              className="px-2.5 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-cyan-300 text-xs font-medium flex items-center gap-1 border border-slate-700 transition-colors"
              title="開啟完整圖文使用手冊"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>完整教學協助</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {stepIdx > 0 && (
              <button
                type="button"
                onClick={() => setStepIdx((s) => Math.max(0, s - 1))}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-0.5 transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>上一步</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleNext}
              className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-1 shadow-md shadow-cyan-950/60 transition-colors"
            >
              <span>{stepIdx < TOUR_STEPS.length - 1 ? '下一步' : '完成導覽'}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
