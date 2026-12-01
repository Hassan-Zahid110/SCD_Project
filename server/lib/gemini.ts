import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

// Shared server-side Gemini client with mandatory aistudio-build User-Agent header.
export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export const PRIMARY_MODEL = 'gemini-4-hydrogen';
export const FAST_MODEL = 'gemini-3.1-flash-lite';
export const EMBEDDING_MODEL = 'gemini-embedding-2';

// Pricing estimates (USD per 1M tokens) for AgenticOps cost accounting
const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  'gemini-4-hydrogen': { input: 0.3, output: 1.2 },
  'gemini-3.1-flash-lite': { input: 0.08, output: 0.3 },
  'gemini-embedding-2': { input: 0.02, output: 0.0 },
};

export function estimateCostUsd(model: string, tokensIn: number, tokensOut: number): number {
  const rates = MODEL_PRICING[model] ?? { input: 0.3, output: 1.2 };
  const cost = (tokensIn / 1_000_000) * rates.input + (tokensOut / 1_000_000) * rates.output;
  return Number(cost.toFixed(6));
}

export interface StructuredCallOptions {
  model?: string;
  systemInstruction: string;
  prompt: string;
  responseSchema: Record<string, unknown>;
  thinkingLevel?: ThinkingLevel;
  maxRetries?: number;
}

export interface StructuredCallResult<T> {
  data: T;
  rawText: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
  retries: number;
  model: string;
  fallbackUsed: boolean;
}

export async function generateStructuredJSON<T>(
  options: StructuredCallOptions
): Promise<StructuredCallResult<T>> {
  const ai = getGeminiClient();
  const model = options.model ?? PRIMARY_MODEL;
  const maxRetries = options.maxRetries ?? 1;
  let retries = 0;
  let lastError: unknown = null;
  const startAll = Date.now();

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const start = Date.now();
    try {
      const config: Record<string, unknown> = {
        systemInstruction: options.systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: options.responseSchema,
      };
      if (model === PRIMARY_MODEL && options.thinkingLevel) {
        config.thinkingConfig = { thinkingLevel: options.thinkingLevel };
      }

      const response = await ai.models.generateContent({
        model,
        contents: options.prompt,
        config,
      });

      const rawText = (response.text ?? '').trim();
      const parsed = JSON.parse(rawText) as T;
      const usage = response.usageMetadata;
      const tokensIn = usage?.promptTokenCount ?? Math.ceil((options.prompt.length + options.systemInstruction.length) / 4);
      const tokensOut = usage?.candidatesTokenCount ?? Math.ceil(rawText.length / 4);
      const latencyMs = Date.now() - start;

      return {
        data: parsed,
        rawText,
        tokensIn,
        tokensOut,
        costUsd: estimateCostUsd(model, tokensIn, tokensOut),
        latencyMs,
        retries,
        model,
        fallbackUsed: false,
      };
    } catch (err) {
      lastError = err;
      retries++;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }

  // Fallback to secondary model if primary failed due to invalid JSON or transient error
  if (model !== FAST_MODEL) {
    const startFb = Date.now();
    try {
      const response = await ai.models.generateContent({
        model: FAST_MODEL,
        contents: options.prompt,
        config: {
          systemInstruction: options.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: options.responseSchema,
        },
      });
      const rawText = (response.text ?? '').trim();
      const parsed = JSON.parse(rawText) as T;
      const usage = response.usageMetadata;
      const tokensIn = usage?.promptTokenCount ?? Math.ceil(options.prompt.length / 4);
      const tokensOut = usage?.candidatesTokenCount ?? Math.ceil(rawText.length / 4);
      return {
        data: parsed,
        rawText,
        tokensIn,
        tokensOut,
        costUsd: estimateCostUsd(FAST_MODEL, tokensIn, tokensOut),
        latencyMs: Date.now() - startFb,
        retries,
        model: FAST_MODEL,
        fallbackUsed: true,
      };
    } catch (fbErr) {
      lastError = fbErr;
    }
  }

  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`Gemini structured call failed after ${retries} retries (${Date.now() - startAll}ms): ${msg}`);
}

export async function runGoogleSearchGrounding(query: string): Promise<{
  summary: string;
  sources: Array<{ title: string; uri: string }>;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
}> {
  const ai = getGeminiClient();
  const start = Date.now();
  const response = await ai.models.generateContent({
    model: PRIMARY_MODEL,
    contents: `Research current products, user complaints, and market signals for: ${query}. Summarize concrete competitors, user pain points, and market demand with factual detail.`,
    config: {
      tools: [{ googleSearch: {} }],
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
    },
  });

  const summary = (response.text ?? '').trim();
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources: Array<{ title: string; uri: string }> = [];
  for (const ch of chunks) {
    const web = (ch as { web?: { uri?: string; title?: string } }).web;
    if (web?.uri) {
      sources.push({ title: web.title || web.uri, uri: web.uri });
    }
  }
  const usage = response.usageMetadata;
  const tokensIn = usage?.promptTokenCount ?? Math.ceil(query.length / 4);
  const tokensOut = usage?.candidatesTokenCount ?? Math.ceil(summary.length / 4);

  return {
    summary,
    sources,
    tokensIn,
    tokensOut,
    costUsd: estimateCostUsd(PRIMARY_MODEL, tokensIn, tokensOut),
    latencyMs: Date.now() - start,
  };
}

export async function embedTexts(texts: string[]): Promise<number[][] | null> {
  if (!texts.length) return [];
  try {
    const ai = getGeminiClient();
    const res = await ai.models.embedContent({
      model: EMBEDDING_MODEL,
      contents: texts,
    });
    const embeddings = res.embeddings?.map((e) => e.values ?? []) ?? [];
    if (embeddings.length === texts.length && embeddings[0]?.length > 0) {
      return embeddings;
    }
    return null;
  } catch {
    return null;
  }
}

export { Type, ThinkingLevel };
