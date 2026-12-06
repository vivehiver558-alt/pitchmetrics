import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const rawPort =
  process.env.NODE_ENV !== 'production' && process.env.PORT === '8080'
    ? undefined
    : process.env.PORT;
const PORT = Number(rawPort || process.env.DEFAULT_APP_PORT || 3000);

app.use(express.json({ limit: '20mb' }));

// 初始化 Google GenAI SDK (Server-Side)
const apiKey = process.env.GEMINI_API_KEY || '';
const ai = new GoogleGenAI({
  apiKey,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// 健康檢查
app.get('/healthz', (_req: Request, res: Response) => {
  res.json({ ok: true, mode: 'fullstack', hasApiKey: !!apiKey });
});

// 棒球動作修正 AI 專屬教練對話端點
app.post('/api/gemini/chat', async (req: Request, res: Response) => {
  try {
    const { messages, context, currentFrameInfo } = req.body;

    if (!messages || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: '請提供對話訊息內容 (messages)' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error: '伺服器未檢測到 GEMINI_API_KEY，請在 AI Studio 的 Settings > Secrets 面板中設定。',
      });
    }

    // 構建生物力學教練 System Instruction
    const systemInstruction = `你是一位世界頂尖的棒球運動生物力學專家兼一線投手動作教練（專精棒球投球運動科學、生物力學診斷與動作調整指導）。
你的任務是根據投手的實測 2D/3D 骨架運動學、牛頓-歐拉逆向動力學計算數據（肘外翻力矩 PEVT、肘內側拉力、手部極速、跨步長度百分比、MER/BR 關節角度、GIRD 關節活動度等），精準剖析投球動作中的缺陷、受傷高風險點（UCL 與肩袖撕裂機制）以及動力鏈傳導障礙（Kinetic Chain Energy Leaks），並給出具體、可立即實踐的動作修正指導、口訣與訓練菜單（Drills）。

回答規範：
1. 語氣專業、嚴謹且富有鼓勵性，兼具運動生物力學深度與教練實務傳達力。
2. 結構清晰，建議分段包含：
   - 【動作問題診斷】: 點出關鍵問題（如：前腳著地時倒 W/倒 V、軀幹提早旋轉、跨步過大過小、手肘拖後 Arm Drag、前膝未煞車支撐等）。
   - 【受傷機制與力學風險】: 解釋為何該動作會導致肘外翻力矩 (PEVT) 或肩關節剪切力激增（連結 UCL 與關節唇應變）。
   - 【具體動作修正指導】: 提供口訣（Cues）與身體感覺感知引導。
   - 【推薦輔助訓練菜單】: 包含具體器材（如 Connection Ball, Plyo Ball, Towel Drill, 水平旋轉投擲等）與組數次數建議。
3. 若用戶提及特定影格或關鍵期（FC, MER, BR），請針對該瞬間的肢段幾何角度進行深入評估。
4. 使用繁體中文回答，專業英文術語（如 Foot Contact, MER, UCL, Lead Leg Block）可括號附上。`;

    // 準備上下文摘要
    let contextPrompt = '';
    if (context) {
      contextPrompt = `
【當前投手基本資料與生物力學實測數據】：
- 投手: ${context.pitcher_name || '未知'} (${context.handedness === 'R' ? '右投' : '左投'}, ${context.height_cm || 185}cm / ${context.weight_kg || 80}kg, 年齡: ${context.age || 20}歲)
- 球種/球速: ${context.pitch_type || '速球'} (${context.ball_speed_kph ? `${context.ball_speed_kph} km/h` : '未記錄'})
- 肘外翻力矩峰值 (PEVT): ${context.pevt_Nm ? `${context.pevt_Nm.toFixed(1)} N·m` : '未知'} (成人常模約 55~65 N·m)
- 肘內側拉力峰值: ${context.medial_force_N ? `${context.medial_force_N.toFixed(0)} N` : '未知'}
- 手部末端速度: ${context.hand_speed_ms ? `${context.hand_speed_ms.toFixed(1)} m/s (${(context.hand_speed_ms * 3.6).toFixed(0)} km/h)` : '未知'}
- 跨步長度: ${context.stride_pct ? `${context.stride_pct.toFixed(1)}% 身高` : '未知'} (成人標準 80%~92%, 偏長 92%~98%, 示警 >98%)
- GIRD 內旋赤字: ${context.gird_deficit_deg ? `${context.gird_deficit_deg.toFixed(1)}°` : '未知'} (赤字 ≥18° 為受傷高風險)
- 標記事件影格: FC(前腳著地)=${context.events?.fc_ms ? `${context.events.fc_ms.toFixed(0)}ms` : '—'}, MER(最大外旋)=${context.events?.mer_ms ? `${context.events.mer_ms.toFixed(0)}ms` : '—'}, BR(球離手)=${context.events?.br_ms ? `${context.events.br_ms.toFixed(0)}ms` : '—'}
- 系統示警項目: ${context.flagged && context.flagged.length > 0 ? context.flagged.join(', ') : '無重大示警'}
`;
    }

    if (currentFrameInfo) {
      contextPrompt += `
【使用者目前停留檢視的影片影格】：
- 影格號: #${currentFrameInfo.frameIndex + 1} (${currentFrameInfo.timeMs?.toFixed(1)} ms)
- 當前分期: ${currentFrameInfo.phaseName || '一般運作中'}
- 當前肘屈曲角度: ${currentFrameInfo.elbowAngle ? `${currentFrameInfo.elbowAngle.toFixed(1)}°` : '—'}
- 當前肩外展角度: ${currentFrameInfo.shoulderAngle ? `${currentFrameInfo.shoulderAngle.toFixed(1)}°` : '—'}
`;
    }

    // 將歷史訊息格式化給 Gemini
    const contents: any[] = [];

    // 第一條訊息加入當前數據上下文
    messages.forEach((m: { role: string; content: string }, idx: number) => {
      let text = m.content;
      if (idx === 0 && contextPrompt) {
        text = `${contextPrompt}\n\n使用者提問：${m.content}`;
      }
      contents.push({
        role: m.role === 'model' || m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text }],
      });
    });

    const wantStream = Boolean(req.body?.stream);
    const modelsToTry = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
    let lastError: any = null;

    if (wantStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      let streamedAny = false;
      for (const modelName of modelsToTry) {
        try {
          const config: any = { systemInstruction };
          if (modelName === 'gemini-4-hydrogen') {
            config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }
          const stream = await ai.models.generateContentStream({
            model: modelName,
            contents,
            config,
          });
          for await (const chunk of stream) {
            const delta = chunk.text;
            if (delta) {
              streamedAny = true;
              res.write(`data: ${JSON.stringify({ delta })}\n\n`);
            }
          }
          if (streamedAny) break;
        } catch (err: any) {
          lastError = err;
          if (streamedAny) break;
        }
      }

      if (!streamedAny) {
        res.write(
          `data: ${JSON.stringify({
            error: lastError?.message || 'AI 教練模型生成失敗，請稍後重試',
          })}\n\n`
        );
      } else {
        res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      }
      res.end();
      return;
    }

    let response: any = null;
    for (const modelName of modelsToTry) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const config: any = { systemInstruction };
          if (modelName === 'gemini-4-hydrogen') {
            config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }
          response = await ai.models.generateContent({
            model: modelName,
            contents,
            config,
          });
          if (response && response.text) break;
        } catch (err: any) {
          lastError = err;
          if (attempt < 2 && (err?.status === 503 || err?.message?.includes('503') || err?.status === 429)) {
            await new Promise((r) => setTimeout(r, 800));
          } else {
            break;
          }
        }
      }
      if (response && response.text) break;
    }

    if (!response || !response.text) {
      throw lastError || new Error('AI 教練模型生成失敗，請稍後重試');
    }

    const replyText = response.text || '教練分析運算完成，但未能產生有效文字內容，請再試一次。';

    return res.json({ reply: replyText });
  } catch (error: any) {
    console.error('Gemini API 處理錯誤:', error);
    if (!res.headersSent) {
      return res.status(500).json({
        error: error?.message || 'Gemini 動作修正 AI 連線逾時或失敗，請稍後重試。',
      });
    }
    res.end();
    return;
  }
});

// Vite 開發模式 vs 生產模式整合
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`⚾ 棒球投手生物力學與 AI 教練系統運行中: http://localhost:${PORT}`);
  });
}

startServer();
