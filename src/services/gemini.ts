import { GoogleGenAI, Modality } from "@google/genai";

export const getGeminiModel = (apiKey: string) => {
  const genAI = new GoogleGenAI({ apiKey });
  return genAI;
};

export interface ClickData {
  x: number;
  y: number;
  timestamp: number;
  color: string;
}

export const generateInterpretation = async (apiKey: string, clicks: ClickData[]) => {
  const genAI = new GoogleGenAI({ apiKey });

  const prompt = `
    用户通过点击漂浮的光球与音乐界面进行了交互。
    点击数据（归一化 0-1）：
    ${clicks.map(c => `x: ${c.x.toFixed(2)}, y: ${c.y.toFixed(2)}, 时间: ${c.timestamp}`).join('\n')}

    请分析以下模式：
    - 点击速度（节奏感）
    - 空间分布（音高/和谐度 - Y轴越高音高越高）
    - 强度（点击次数）

    请提供一个 JSON 响应，包含以下字段（请务必使用中文）：
    1. "musicInterpretation": 对用户刚刚完成的“创作”进行诗意的描述（2-3 句话）。
    2. "moodInterpretation": 基于用户的交互模式，对用户当前心境进行深度、感性的解读（2-3 句话）。

    仅返回有效的 JSON。
  `;

  const result = await genAI.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: { responseMimeType: "application/json" }
  });

  return JSON.parse(result.text);
};
