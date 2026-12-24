/** Model lists: what a provider answers to "which models can this key use", and the biggest-to-smallest order. */
import type { ModelEntry, ProviderId } from './types';

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A number that grows with the size of the model. Rules (simple on purpose):
 *  - Gemini family: Pro (300) > Flash (200) > Flash-Lite (100), then the newer version first (2.5 before 2.0).
 *  - Others: the parameter count in the name (120b > 70b > 27b > 8b); "8x7b" counts as 56; "a3b" (active size) is ignored.
 *  - Unknown size: 1 (last).
 */
export function sizeScore(id: string): number {
  const s = id.toLowerCase().replace(/^models\//, '').replace(/^.*\//, '');
  if (/^gemini/.test(s)) {
    const tier = /flash[-_]?lite|lite/.test(s) ? 100 : /flash/.test(s) ? 200 : /pro/.test(s) ? 300 : 50;
    const v = /gemini-(\d+(?:\.\d+)?)/.exec(s);
    const version = v ? parseFloat(v[1]) * 10 : 0;
    return tier + version + (/preview|exp|experimental/.test(s) ? -0.5 : 0);
  }
  const moe = /(\d+)x(\d+(?:\.\d+)?)b/.exec(s);
  if (moe) return Number(moe[1]) * parseFloat(moe[2]);
  let best = 0;
  const re = /(?<![a-z])(\d+(?:\.\d+)?)b(?![a-z])/g;
  for (let m = re.exec(s); m; m = re.exec(s)) best = Math.max(best, parseFloat(m[1]));
  return best || 1;
}

/** Biggest first; ties by name so the order is stable. */
export function sortModels(ids: string[]): string[] {
  return Array.from(new Set(ids)).sort((a, b) => sizeScore(b) - sizeScore(a) || a.localeCompare(b));
}

/** The address and headers that ask a provider for its model list. */
export function listRequest(provider: ProviderId, key: string | null, baseUrl: string): { url: string; headers: Record<string, string> } | { error: string } {
  switch (provider) {
    case 'gemini':
      return { url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', headers: { 'x-goog-api-key': key ?? '' } };
    case 'groq':
      return { url: 'https://api.groq.com/openai/v1/models', headers: { authorization: `Bearer ${key ?? ''}` } };
    case 'openrouter':
      return { url: 'https://openrouter.ai/api/v1/models', headers: key ? { authorization: `Bearer ${key}` } : {} };
    case 'custom':
      if (!baseUrl) return { error: 'Type the address first.' };
      return { url: `${baseUrl.replace(/\/chat\/completions$/, '')}/models`, headers: key ? { authorization: `Bearer ${key}` } : {} };
  }
}

const NOT_TEXT = /embed|aqa|imagen|veo|tts|image|audio|live|whisper|guard|playai|orpheus|robotics|computer-use|moderation|transcri|speech/i;

/** Model ids a key can use for TEXT answers, from the provider's list answer. Never throws. */
export function parseModelList(provider: ProviderId, data: unknown): string[] {
  if (!isRec(data)) return [];
  const out: string[] = [];
  if (provider === 'gemini') {
    for (const m of Array.isArray(data.models) ? data.models : []) {
      if (!isRec(m) || typeof m.name !== 'string') continue;
      const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
      const id = m.name.replace(/^models\//, '');
      if (methods.includes('generateContent') && !NOT_TEXT.test(id)) out.push(id);
    }
  } else {
    for (const m of Array.isArray(data.data) ? data.data : []) {
      if (!isRec(m) || typeof m.id !== 'string') continue;
      if (provider === 'openrouter') {
        const arch = isRec(m.architecture) ? m.architecture : {};
        const outputs = Array.isArray(arch.output_modalities) ? arch.output_modalities : ['text'];
        if (m.id.endsWith(':free') && outputs.includes('text')) out.push(m.id);
      } else if (provider === 'groq') {
        if (m.active !== false && !NOT_TEXT.test(m.id)) out.push(m.id);
      } else out.push(m.id);
    }
  }
  return out.filter((id) => /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}$/.test(id)).slice(0, 200);
}

/** New list from a detect: biggest first. Models the operator switched off stay off; new ones are on. */
export function mergeDetected(previous: ModelEntry[], found: string[]): ModelEntry[] {
  const was = new Map(previous.map((m) => [m.id, m.on]));
  return sortModels(found).map((id) => ({ id, on: was.get(id) ?? true }));
}
