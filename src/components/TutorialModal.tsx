import React, { useState } from 'react';
import {
  X,
  BookOpen,
  Camera,
  Scissors,
  Activity,
  AlertTriangle,
  Bot,
  Video,
  Download,
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
} from 'lucide-react';

interface TutorialModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStartUpload?: () => void;
  onStartGuidedTour?: () => void;
}

export const TutorialModal: React.FC<TutorialModalProps> = ({
  isOpen,
  onClose,
  onStartUpload,
  onStartGuidedTour,
}) => {
  const [activeStep, setActiveStep] = useState<number>(0);

  if (!isOpen) return null;

  const steps = [
    {
      title: '一、拍攝建議與相機架設 (Shooting Guidelines)',
      icon: Camera,
      tag: '第一步：拍攝規範',
      content: (
        <div className="flex flex-col gap-3 text-xs text-slate-300 leading-relaxed">
          <p>
            為獲得最精確的 MediaPipe 人體骨架點位與牛頓-歐拉動力學計算，建議遵循以下拍攝標準：
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            <div className="bg-[#111726] border border-cyan-900/40 rounded-lg p-3">
              <span className="font-bold text-white text-xs flex items-center gap-1.5 text-cyan-400">
                <Camera className="w-4 h-4" />
                側面投球視角 (Camera B - 最推薦)
              </span>
              <ul className="list-disc list-inside mt-2 space-y-1 text-slate-400 text-[11px]">
                <li><strong className="text-slate-200">角度：</strong>相機置於投手與本壘板連線呈 90° 垂直方向。</li>
                <li><strong className="text-slate-200">高度：</strong>與投手腰部至胸口齊平，鏡頭保持水平不仰角。</li>
                <li><strong className="text-slate-200">視野：</strong>全身入鏡，畫面需完整包含投手板、跨步著地點與出手空間。</li>
              </ul>
            </div>

            <div className="bg-[#111726] border border-slate-800 rounded-lg p-3">
              <span className="font-bold text-white text-xs flex items-center gap-1.5 text-slate-300">
                <Video className="w-4 h-4 text-emerald-400" />
                高速攝影影格率 (Capture FPS)
              </span>
              <ul className="list-disc list-inside mt-2 space-y-1 text-slate-400 text-[11px]">
                <li><strong className="text-slate-200">最佳設定：</strong>開啟手機內建「慢動作」模式（120 FPS 或 240 FPS）。</li>
                <li><strong className="text-slate-200">快門：</strong>光線充足的戶外或強照明環境，可有效消除手腕揮臂殘影。</li>
                <li><strong className="text-slate-200">格式：</strong>支援主流 MP4 / MOV / WebM 格式。</li>
              </ul>
            </div>
          </div>
        </div>
      ),
    },
    {
      title: '二、上傳影片與修剪投球區間 (Upload & Trim)',
      icon: Scissors,
      tag: '第二步：動作修剪',
      content: (
        <div className="flex flex-col gap-3 text-xs text-slate-300 leading-relaxed">
          <p>
            系統內建 QuickTime MP4 PTS 精確時間戳解析，僅需截取投球核心區間即可完成分析：
          </p>

          <div className="bg-[#111726] border border-slate-800 rounded-lg p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-cyan-400 font-bold text-xs">
              <Scissors className="w-4 h-4" />
              <span>建議修剪區間（Trim Range）</span>
            </div>
            <p className="text-slate-400 text-[11px]">
              建議起始時間設在<strong>「前腳抬起邁出前約 0.3 秒」</strong>，結束時間設在<strong>「球離手隨揮結束約 0.3 秒」</strong>（總長約 1.5 ~ 2.5 秒即可）。
            </p>
            <div className="bg-[#090d16] p-2.5 rounded border border-slate-800 text-[11px] font-mono text-slate-300">
              💡 提示：過長的等待發呆畫面會增加計算時間，修剪至投球動作區間可大幅提升 MediaPipe 追蹤精準度！
            </div>
          </div>
        </div>
      ),
    },
    {
      title: '三、三大關鍵事件標定 (FC, MER, BR)',
      icon: Activity,
      tag: '第三步：事件標定',
      content: (
        <div className="flex flex-col gap-3 text-xs text-slate-300 leading-relaxed">
          <p>
            系統會自動偵測關鍵事件，您也可以在播放器中精準微調以下三大瞬間：
          </p>

          <div className="space-y-2.5">
            <div className="bg-[#111726] border-l-4 border-yellow-400 p-2.5 rounded-r">
              <span className="font-bold text-yellow-300 text-xs">
                ⚡ FC 前腳著地 (Foot Contact)
              </span>
              <p className="text-slate-400 text-[11px] mt-0.5">
                投球前腳踩地實踩瞬間。檢視<strong>跨步長度佔比（正常 80%~92% 身高）</strong>、肩外展角度（約 90°）與前膝煞車力道。
              </p>
            </div>

            <div className="bg-[#111726] border-l-4 border-pink-500 p-2.5 rounded-r">
              <span className="font-bold text-pink-300 text-xs">
                🔥 MER 最大肩外旋 (Max External Rotation)
              </span>
              <p className="text-slate-400 text-[11px] mt-0.5">
                手臂向後拉倒至最極限角度瞬间。此為<strong>尺側副韌帶 (UCL) 承載最大肘外翻力矩 (PEVT)</strong> 的受傷最高風險點！
              </p>
            </div>

            <div className="bg-[#111726] border-l-4 border-cyan-400 p-2.5 rounded-r">
              <span className="font-bold text-cyan-300 text-xs">
                ⚾ BR 球離手瞬間 (Ball Release)
              </span>
              <p className="text-slate-400 text-[11px] mt-0.5">
                棒球離開投手指尖的瞬間（τ = 0 ms）。檢視手部末端極速、前膝伸直支撐煞車角度與軀幹前傾角。
              </p>
            </div>
          </div>
        </div>
      ),
    },
    {
      title: '四、生物力學常模指標與風險評估 (Biomechanics & Risk)',
      icon: AlertTriangle,
      tag: '第四步：常模判讀',
      content: (
        <div className="flex flex-col gap-3 text-xs text-slate-300 leading-relaxed">
          <p>
            系統基於牛頓-歐拉逆向動力學與人體肢段慣量模型提供以下核心評估：
          </p>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="bg-[#111726] p-2.5 rounded border border-slate-800">
              <span className="text-slate-400 block font-medium">肘外翻力矩 (PEVT)</span>
              <span className="text-white font-mono font-bold mt-1 block">常模 55 ~ 65 N·m</span>
              <span className="text-slate-500 text-[10px]">反映 UCL 撕裂應變負載</span>
            </div>
            <div className="bg-[#111726] p-2.5 rounded border border-slate-800">
              <span className="text-slate-400 block font-medium">跨步長度比</span>
              <span className="text-white font-mono font-bold mt-1 block">80% ~ 92% 身高</span>
              <span className="text-slate-500 text-[10px]">92~98%注意前膝煞車，&gt;98%示警</span>
            </div>
            <div className="bg-[#111726] p-2.5 rounded border border-slate-800">
              <span className="text-slate-400 block font-medium">GIRD 關節內旋赤字</span>
              <span className="text-white font-mono font-bold mt-1 block">赤字 &lt; 18° 正常</span>
              <span className="text-slate-500 text-[10px]">非投球臂內旋 - 投球臂內旋</span>
            </div>
            <div className="bg-[#111726] p-2.5 rounded border border-slate-800">
              <span className="text-slate-400 block font-medium">Z-Score 風險分級</span>
              <span className="text-white font-mono font-bold mt-1 block">&lt;1.5σ 正常 / ≥2.0σ 示警</span>
              <span className="text-slate-500 text-[10px]">統計學同儕層級常模</span>
            </div>
          </div>
        </div>
      ),
    },
    {
      title: '五、AI 動作修正教練與重合影片匯出 (AI Coach & Export)',
      icon: Bot,
      tag: '第五步：教練諮詢與分享',
      content: (
        <div className="flex flex-col gap-3 text-xs text-slate-300 leading-relaxed">
          <p>
            系統提供兩大獨家旗艦功能，幫助教練與選手直觀掌握修正方向：
          </p>

          <div className="space-y-3">
            <div className="bg-[#111726] border border-cyan-800/50 rounded-lg p-3">
              <div className="flex items-center gap-2 text-cyan-400 font-bold text-xs mb-1">
                <Bot className="w-4 h-4" />
                <span>Gemini 3.8 Flash 生物力學 AI 教練</span>
              </div>
              <p className="text-slate-400 text-[11px]">
                點擊「AI 動作修正教練」，系統自動將目前選手的力學實測數據帶入，即時為您分析倒 W、提早開體、手肘拖後等問題，並開立專屬訓練菜單 (Drills)。
              </p>
            </div>

            <div className="bg-[#111726] border border-slate-800 rounded-lg p-3">
              <div className="flex items-center gap-2 text-white font-bold text-xs mb-1">
                <Download className="w-4 h-4 text-emerald-400" />
                <span>匯出原影片與骨架重合之分析影片</span>
              </div>
              <p className="text-slate-400 text-[11px]">
                點擊播放器上方<strong>「📹 匯出重合 MP4」</strong>按鈕，即可自動將實體影片、2D 骨架連線與錯誤點光環合成匯出為 MP4 檔案，直接下載至手機或電腦分享！
              </p>
            </div>
          </div>
        </div>
      ),
    },
  ];

  const current = steps[activeStep];
  const StepIcon = current.icon;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="bg-[#0b101d] border border-slate-800 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* 頂部標題 */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-[#101626]">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white tracking-wide">
                系統使用教學與新手操作指南
              </h2>
              <p className="text-[11px] text-slate-400">
                掌握單鏡頭生物力學、動作缺陷可視化與 AI 輔助修正
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {onStartGuidedTour && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartGuidedTour();
                }}
                className="px-3 py-1.5 rounded-lg bg-cyan-950/60 hover:bg-cyan-900/70 text-cyan-300 border border-cyan-700/50 text-xs font-semibold transition-colors"
              >
                啟動畫面箭頭導覽
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 步驟指示器 (Stepper Dots) */}
        <div className="px-6 py-3 bg-[#090d16] border-b border-slate-800 flex items-center justify-between gap-1 overflow-x-auto">
          {steps.map((st, i) => (
            <button
              key={i}
              onClick={() => setActiveStep(i)}
              className={`flex items-center gap-1.5 px-3 py-1 rounded text-[11px] font-medium transition-colors shrink-0 ${
                activeStep === i
                  ? 'bg-cyan-950/80 text-cyan-300 border border-cyan-800/60 font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-mono ${
                  activeStep === i ? 'bg-cyan-500 text-slate-950 font-bold' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {i + 1}
              </span>
              <span>{st.tag.split('：')[1]}</span>
            </button>
          ))}
        </div>

        {/* 內容主體 */}
        <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
              <StepIcon className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-white tracking-wide">{current.title}</h3>
          </div>

          <div className="pt-1">{current.content}</div>
        </div>

        {/* 底部按鈕控制列 */}
        <div className="px-6 py-3.5 bg-[#101626] border-t border-slate-800 flex items-center justify-between">
          <button
            onClick={() => setActiveStep((p) => Math.max(0, p - 1))}
            disabled={activeStep === 0}
            className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium flex items-center gap-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>上一步</span>
          </button>

          <div className="flex items-center gap-2">
            {activeStep < steps.length - 1 ? (
              <button
                onClick={() => setActiveStep((p) => Math.min(steps.length - 1, p + 1))}
                className="px-4 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs flex items-center gap-1 transition-colors shadow-md shadow-cyan-950"
              >
                <span>下一步</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                onClick={() => {
                  onClose();
                  if (onStartUpload) onStartUpload();
                }}
                className="px-4 py-1.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-1 transition-colors shadow-md shadow-cyan-950"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>開始分析投球影片</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
