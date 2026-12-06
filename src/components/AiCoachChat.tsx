import React, { useState, useRef, useEffect } from 'react';
import {
  Sparkles,
  Send,
  User,
  Bot,
  RotateCcw,
  AlertCircle,
  Copy,
  Check,
  ChevronRight,
  Target,
  Activity,
  Flame,
  Zap,
} from 'lucide-react';
import { PitcherProfile, SessionMeta, DynamicsMetrics } from '../types/biomech';
import { kphToMph, formatBallSpeedDual } from '../utils/dynamicsParser';

interface AiCoachChatProps {
  pitcher: PitcherProfile;
  currentMeta: SessionMeta;
  dynamicsMetrics: DynamicsMetrics;
  currentFrame: number;
  totalFrames: number;
  fps: number;
  onSeekToFrame?: (frame: number) => void;
  isCompact?: boolean;
}

interface Message {
  id: string;
  role: 'user' | 'model';
  content: string;
  timestamp: string;
}

export const AiCoachChat: React.FC<AiCoachChatProps> = ({
  pitcher,
  currentMeta,
  dynamicsMetrics,
  currentFrame,
  totalFrames,
  fps,
  onSeekToFrame,
  isCompact = false,
}) => {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      role: 'model',
      content: `你好！我是 **PITCHMETRICS 棒球生物力學 AI 教練**（搭載 Gemini 4 Flash）。

我已即時同步載入投手 **${pitcher.name || '未設定選手'}**（${pitcher.handedness === 'R' ? '右投' : '左投'}, ${pitcher.height_cm ? `${pitcher.height_cm}cm` : '身高未填'} / ${pitcher.weight_kg ? `${pitcher.weight_kg}kg` : '體重未填'}）的牛頓-歐拉逆向動力學實測數據：
- **肘外翻力矩峰值 (PEVT)**: ${
        dynamicsMetrics.peak_elbow_varus_torque_Nm
          ? `${dynamicsMetrics.peak_elbow_varus_torque_Nm.toFixed(1)} N·m`
          : '—'
      }
- **肘內側關節力**: ${
        dynamicsMetrics.peak_elbow_medial_force_N
          ? `${dynamicsMetrics.peak_elbow_medial_force_N.toFixed(0)} N`
          : '—'
      }
- **實測球速**: ${formatBallSpeedDual(currentMeta.ball_speed_kph)}
- **跨步距離**: ${
        dynamicsMetrics.kinematics?.stride_pct_height
          ? `${dynamicsMetrics.kinematics.stride_pct_height.toFixed(1)}% 身高${
              dynamicsMetrics.kinematics?.stride_m
                ? `（${(dynamicsMetrics.kinematics.stride_m * 100).toFixed(1)} cm / ${dynamicsMetrics.kinematics.stride_m.toFixed(2)} m）`
                : ''
            }`
          : '—'
      }
- **目前播放影格**: 第 **${currentFrame + 1}** 幀 / 共 ${totalFrames} 幀

請在下方輸入你想詢問的動作疑問，或點擊快捷按鈕，我會針對你的投球影片點位與力學曲線，提供具體的動作修正指南與訓練菜單！`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);

  const [inputPrompt, setInputPrompt] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const quickPrompts = [
    '請深入診斷我目前的投球動作缺陷與受傷風險',
    '我的肘外翻力矩 (PEVT) 偏高，該如何調整揮臂軌跡保護 UCL？',
    `分析我目前停留的第 ${currentFrame + 1} 幀（約 ${(
      (currentFrame / (fps || 240)) *
      1000
    ).toFixed(0)}ms）的關節幾何與問題`,
    '如何改善跨步前膝煞車 (Lead-leg block) 避免骨盆能量洩漏？',
    '請為我開立 3 項動作修正的專屬輔助訓練菜單 (Drills)',
  ];

  // 計算目前影格對應的生物力學分期
  const getCurrentPhaseName = () => {
    const events = dynamicsMetrics.events;
    if (!events) return '動作準備期';
    const currentMs = (currentFrame / (fps || 240)) * 1000;
    if (Math.abs(currentMs - events.fc_ms) < 15) return 'FC 前腳著地瞬間 (Foot Contact)';
    if (Math.abs(currentMs - events.mer_ms) < 15) return 'MER 最大肩外旋 (Max External Rotation)';
    if (Math.abs(currentMs - events.br_ms) < 15) return 'BR 球離手瞬間 (Ball Release)';
    if (currentMs < events.fc_ms) return '跨步期 (Stride Phase)';
    if (currentMs >= events.fc_ms && currentMs < events.mer_ms) return '揮臂後拉期 (Arm Cocking Phase)';
    if (currentMs >= events.mer_ms && currentMs <= events.br_ms) return '極速加速期 (Arm Acceleration Phase)';
    return '投球隨揮期 (Follow-Through)';
  };

  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend || inputPrompt).trim();
    if (!text || isLoading) return;

    setErrorNotice(null);
    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInputPrompt('');
    setIsLoading(true);

    try {
      // 收集完整力學數據作為上下文
      const girdDeficit =
        (pitcher.ir_rom_other_deg ?? 62) - (pitcher.ir_rom_throw_deg ?? 48);

      const contextPayload = {
        pitcher_name: pitcher.name,
        handedness: pitcher.handedness,
        height_cm: pitcher.height_cm,
        weight_kg: pitcher.weight_kg,
        age: pitcher.age,
        pitch_type: currentMeta.pitch_type,
        ball_speed_kph: currentMeta.ball_speed_kph,
        ball_speed_mph:
          currentMeta.ball_speed_kph !== undefined
            ? Number(kphToMph(currentMeta.ball_speed_kph).toFixed(1))
            : undefined,
        pevt_Nm: dynamicsMetrics.peak_elbow_varus_torque_Nm,
        medial_force_N: dynamicsMetrics.peak_elbow_medial_force_N,
        hand_speed_ms: dynamicsMetrics.peak_hand_speed_m_s,
        stride_pct: dynamicsMetrics.kinematics?.stride_pct_height,
        stride_m: dynamicsMetrics.kinematics?.stride_m,
        stride_cm:
          dynamicsMetrics.kinematics?.stride_m !== null &&
          dynamicsMetrics.kinematics?.stride_m !== undefined
            ? Number((dynamicsMetrics.kinematics.stride_m * 100).toFixed(1))
            : undefined,
        gird_deficit_deg: girdDeficit,
        events: dynamicsMetrics.events,
        flagged: dynamicsMetrics.assessment?.flagged || [],
      };

      const currentFrameInfo = {
        frameIndex: currentFrame,
        timeMs: (currentFrame / (fps || 240)) * 1000,
        phaseName: getCurrentPhaseName(),
        elbowAngle: dynamicsMetrics.kinematics?.elbow_flexion_at_fc_deg,
        shoulderAngle: dynamicsMetrics.kinematics?.shoulder_abduction_at_fc_deg,
      };

      // 傳遞歷史紀錄
      const historyPayload = [...messages, userMessage].map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const res = await fetch('/api/gemini/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream, application/json',
        },
        body: JSON.stringify({
          stream: true,
          messages: historyPayload,
          context: contextPayload,
          currentFrameInfo,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `HTTP ${res.status}: 動作教練服務連線失敗`);
      }

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/event-stream') && res.body) {
        const streamMsgId = crypto.randomUUID();
        const timestamp = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        });
        let accumulated = '';
        let inserted = false;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;
            let evt: { delta?: string; done?: boolean; error?: string };
            try {
              evt = JSON.parse(jsonStr);
            } catch {
              continue;
            }
            if (evt.error) {
              throw new Error(evt.error);
            }
            if (evt.delta) {
              accumulated += evt.delta;
              if (!inserted) {
                inserted = true;
                setIsLoading(false);
                setMessages((prev) => [
                  ...prev,
                  {
                    id: streamMsgId,
                    role: 'model',
                    content: accumulated,
                    timestamp,
                  },
                ]);
              } else {
                const snapshot = accumulated;
                setMessages((prev) =>
                  prev.map((m) => (m.id === streamMsgId ? { ...m, content: snapshot } : m))
                );
              }
            }
          }
        }

        if (!inserted) {
          setMessages((prev) => [
            ...prev,
            {
              id: streamMsgId,
              role: 'model',
              content: accumulated || '分析完成。',
              timestamp,
            },
          ]);
        }
      } else {
        const data = await res.json();
        const modelMessage: Message = {
          id: crypto.randomUUID(),
          role: 'model',
          content: data.reply || '分析完成。',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };
        setMessages((prev) => [...prev, modelMessage]);
      }
    } catch (err: any) {
      console.error('AI 教練回覆異常', err);
      setErrorNotice(err.message || '連線至 Gemini 動作教練失敗，請確認網路或 API Key 設定。');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleClearHistory = () => {
    setMessages([
      {
        id: 'reset',
        role: 'model',
        content: `已重設對話紀錄。目前投球分析數據（PEVT: ${
          dynamicsMetrics.peak_elbow_varus_torque_Nm?.toFixed(1) || '—'
        } N·m）依然維持即時連線。請問想從哪個動作面向開始探討？`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
  };

  // 簡易 Markdown 格式化渲染
  const renderFormattedContent = (content: string) => {
    const lines = content.split('\n');
    return (
      <div className="space-y-2 text-xs leading-relaxed font-sans">
        {lines.map((line, idx) => {
          if (line.startsWith('### ')) {
            return (
              <h4 key={idx} className="font-bold text-cyan-300 text-sm mt-3 mb-1">
                {line.replace('### ', '')}
              </h4>
            );
          }
          if (line.startsWith('## ')) {
            return (
              <h3 key={idx} className="font-bold text-white text-sm mt-3 mb-1 border-b border-slate-700/60 pb-1">
                {line.replace('## ', '')}
              </h3>
            );
          }
          if (line.startsWith('# ')) {
            return (
              <h2 key={idx} className="font-bold text-white text-base mt-3 mb-1 border-b border-slate-700 pb-1">
                {line.replace('# ', '')}
              </h2>
            );
          }
          if (line.startsWith('- ') || line.startsWith('* ')) {
            const raw = line.replace(/^[-*]\s+/, '');
            return (
              <div key={idx} className="flex items-start gap-1.5 pl-1.5">
                <span className="text-cyan-400 font-bold shrink-0">•</span>
                <span dangerouslySetInnerHTML={{ __html: formatInline(raw) }} />
              </div>
            );
          }
          if (/^\d+\.\s/.test(line)) {
            const num = line.match(/^(\d+\.)\s/)?.[1] || '';
            const raw = line.replace(/^\d+\.\s+/, '');
            return (
              <div key={idx} className="flex items-start gap-1.5 pl-1.5">
                <span className="text-amber-400 font-mono font-bold shrink-0">{num}</span>
                <span dangerouslySetInnerHTML={{ __html: formatInline(raw) }} />
              </div>
            );
          }
          if (!line.trim()) {
            return <div key={idx} className="h-1" />;
          }
          return (
            <p key={idx} dangerouslySetInnerHTML={{ __html: formatInline(line) }} />
          );
        })}
      </div>
    );
  };

  const formatInline = (text: string) => {
    // 粗體 **text**
    let formatted = text.replace(/\*\*(.*?)\*\*/g, '<strong class="text-white font-semibold">$1</strong>');
    // 行內代碼 `code`
    formatted = formatted.replace(/`([^`]+)`/g, '<code class="px-1 py-0.5 rounded bg-slate-800 text-cyan-300 font-mono text-[11px]">$1</code>');
    return formatted;
  };

  return (
    <div
      className={`flex flex-col bg-[#0b101d] border border-slate-800 rounded-xl overflow-hidden shadow-xl ${
        isCompact ? 'h-[600px]' : 'min-h-[720px] max-w-5xl mx-auto w-full'
      }`}
    >
      {/* 頂部標題列與當前連線狀態 */}
      <div className="bg-[#101626] border-b border-slate-800 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-500/20 to-blue-600/30 border border-cyan-500/40 flex items-center justify-center text-cyan-400 shadow-sm">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-white tracking-wide">
                AI 動作修正生物力學教練
              </span>
              <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-cyan-950/80 text-cyan-300 border border-cyan-800/40">
                Gemini 4 Flash · 串流
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              結合牛頓-歐拉逆向動力學實測曲線 · 專項動作缺陷診斷與防傷指導
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleClearHistory}
            title="清空對話"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white bg-slate-800/60 hover:bg-slate-700 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 投手數據同步徽章條 */}
      <div className="bg-[#090d16] border-b border-slate-800/80 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex flex-wrap items-center gap-3 text-slate-400">
          <span className="text-white font-bold">{pitcher.name || '未設定選手'}</span>
          <span>·</span>
          <span>
            PEVT:{' '}
            <span className="text-cyan-400 font-bold">
              {dynamicsMetrics.peak_elbow_varus_torque_Nm
                ? `${dynamicsMetrics.peak_elbow_varus_torque_Nm.toFixed(1)} N·m`
                : '—'}
            </span>
          </span>
          <span>·</span>
          <span>
            內側力:{' '}
            <span className="text-white">
              {dynamicsMetrics.peak_elbow_medial_force_N
                ? `${dynamicsMetrics.peak_elbow_medial_force_N.toFixed(0)} N`
                : '—'}
            </span>
          </span>
          <span>·</span>
          <span>
            跨步:{' '}
            <span className="text-emerald-400">
              {dynamicsMetrics.kinematics?.stride_pct_height
                ? `${dynamicsMetrics.kinematics.stride_pct_height.toFixed(1)}%`
                : '—'}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-1.5 bg-slate-900 px-2 py-0.5 rounded border border-slate-800 text-slate-300">
          <Activity className="w-3 h-3 text-cyan-400" />
          <span>停留: 幀 #{currentFrame + 1} ({getCurrentPhaseName().split(' ')[0]})</span>
        </div>
      </div>

      {/* 對話訊息區 */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={msg.id}
              className={`flex items-start gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}
            >
              {/* 頭像 */}
              <div
                className={`w-7 h-7 rounded-lg shrink-0 flex items-center justify-center text-xs shadow-sm ${
                  isUser
                    ? 'bg-cyan-600 text-white'
                    : 'bg-gradient-to-br from-cyan-950 to-slate-900 border border-cyan-800/50 text-cyan-300'
                }`}
              >
                {isUser ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4 text-cyan-400" />}
              </div>

              {/* 氣泡本體 */}
              <div
                className={`max-w-[85%] sm:max-w-[80%] rounded-xl p-3.5 shadow-md flex flex-col gap-1.5 ${
                  isUser
                    ? 'bg-cyan-600/90 text-white rounded-tr-none'
                    : 'bg-[#121828] border border-slate-800 text-slate-200 rounded-tl-none'
                }`}
              >
                <div className="flex items-center justify-between gap-3 text-[10px] opacity-75 font-mono">
                  <span>{isUser ? '你' : 'Gemini 生物力學教練'}</span>
                  <span>{msg.timestamp}</span>
                </div>

                <div className="mt-0.5">
                  {isUser ? (
                    <p className="text-xs leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                  ) : (
                    renderFormattedContent(msg.content)
                  )}
                </div>

                {!isUser && msg.id !== 'welcome' && (
                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-800/60 mt-1">
                    <button
                      onClick={() => handleCopy(msg.id, msg.content)}
                      className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 text-[10px] flex items-center gap-1 transition-colors"
                      title="複製回答"
                    >
                      {copiedId === msg.id ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-400" />
                          <span className="text-emerald-400">已複製</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>複製</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {/* 思考中動畫 */}
        {isLoading && (
          <div className="flex items-start gap-3">
            <div className="w-7 h-7 rounded-lg shrink-0 bg-gradient-to-br from-cyan-950 to-slate-900 border border-cyan-800/50 flex items-center justify-center text-cyan-400 animate-pulse">
              <Bot className="w-4 h-4" />
            </div>
            <div className="bg-[#121828] border border-slate-800 rounded-xl rounded-tl-none p-3.5 flex items-center gap-2 text-xs text-slate-300">
              <Sparkles className="w-4 h-4 text-cyan-400 animate-spin" />
              <span>Gemini 正在分析牛頓-歐拉動力學數據與關節運動鏈…</span>
            </div>
          </div>
        )}

        {errorNotice && (
          <div className="bg-rose-500/10 border border-rose-500/30 rounded-lg p-3 text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <div className="flex-1">{errorNotice}</div>
            <button
              onClick={() => handleSendMessage()}
              className="px-2 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-medium text-[11px]"
            >
              重試
            </button>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* 快捷提問按鈕區 (Horizontal scroll chips) */}
      <div className="px-4 py-2 bg-[#0d121f] border-t border-slate-800/80 overflow-x-auto flex items-center gap-1.5 scrollbar-none">
        <span className="text-[11px] text-slate-500 shrink-0 font-medium">推薦諮詢:</span>
        {quickPrompts.map((prompt, i) => (
          <button
            key={i}
            disabled={isLoading}
            onClick={() => handleSendMessage(prompt)}
            className="px-2.5 py-1 rounded-full bg-slate-800 hover:bg-cyan-950/60 hover:border-cyan-700/60 hover:text-cyan-300 border border-slate-700 text-slate-300 text-[11px] shrink-0 transition-colors whitespace-nowrap disabled:opacity-50"
          >
            {prompt}
          </button>
        ))}
      </div>

      {/* 輸入框 */}
      <div className="p-3.5 bg-[#101626] border-t border-slate-800">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendMessage();
          }}
          className="flex items-center gap-2"
        >
          <textarea
            ref={inputRef}
            rows={1}
            value={inputPrompt}
            onChange={(e) => setInputPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSendMessage();
              }
            }}
            placeholder="請教練分析我的揮臂時機、前膝煞車或指引動作訓練菜單… (Enter 發送)"
            className="flex-1 bg-[#090d16] border border-slate-700 rounded-lg px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none resize-none font-sans"
          />

          <button
            type="submit"
            disabled={isLoading || !inputPrompt.trim()}
            className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0 shadow-md shadow-cyan-950"
          >
            <Send className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">諮詢教練</span>
          </button>
        </form>
      </div>
    </div>
  );
};
