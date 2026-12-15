import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export const DEFAULT_AI_MODEL_ID = 'gemini-4-hydrogen';

function resolveServerAiKey(): string {
  return (process.env.AI_API_KEY || process.env.GEMINI_API_KEY || '').trim();
}

export function isServerAiConfigured(): boolean {
  return Boolean(resolveServerAiKey());
}

export function isExternalAiAllowed(): boolean {
  return (process.env.EXTERNAL_AI_ALLOWED || '').trim().toLowerCase() === 'true';
}

export interface StructuredAiRequest {
  contents: string;
  systemInstruction?: string;
  model?: string;
  maxRetries?: number;
  logTag?: string;
}

export interface StructuredAiResult<T = unknown> {
  data: T;
  rawText: string;
  modelId: string;
}

function stripJsonCodeFence(rawText: string): string {
  return rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
}

/**
 * Sends a structured JSON analysis request through the configured server AI SDK.
 * Keeps external client construction, transient retries and JSON unwrapping in one place.
 */
export async function generateStructuredAiJson<T = unknown>(
  req: StructuredAiRequest,
): Promise<StructuredAiResult<T>> {
  const apiKey = resolveServerAiKey();
  if (!apiKey) {
    throw Object.assign(new Error('Server AI secret key is not configured.'), { statusCode: 400 });
  }

  const client = new GoogleGenAI({ apiKey });
  const modelId = req.model || DEFAULT_AI_MODEL_ID;
  const maxAttempts = Math.max(1, req.maxRetries ?? 1);
  let response: { text?: string } | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      response = await client.models.generateContent({
        model: modelId,
        contents: req.contents,
        config: {
          ...(req.systemInstruction ? { systemInstruction: req.systemInstruction } : {}),
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      if (response) break;
    } catch (err: any) {
      const msg = String(err?.message || '');
      const transient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('high demand') ||
        err?.status === 503 ||
        err?.statusCode === 503;
      if (transient && attempt < maxAttempts) {
        if (req.logTag) {
          console.log(`[${req.logTag}] AI service busy (attempt ${attempt}/${maxAttempts}); retrying in ${attempt * 2}s...`);
        }
        await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
        continue;
      }
      throw err;
    }
  }

  const rawText = (response?.text ?? '').trim();
  if (!rawText) {
    throw Object.assign(new Error('AI engine returned an empty response.'), { statusCode: 502 });
  }

  try {
    const data = JSON.parse(stripJsonCodeFence(rawText)) as T;
    return { data, rawText, modelId };
  } catch (parseErr: any) {
    throw Object.assign(
      new Error(`AI engine output could not be parsed as valid JSON: ${parseErr?.message || 'Syntax error'}`),
      { statusCode: 502, rawText },
    );
  }
}
