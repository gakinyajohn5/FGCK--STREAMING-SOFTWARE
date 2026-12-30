/**
 * Calls ONE model of one provider. MAIN PROCESS ONLY: the key is a parameter here and never leaves this module
 * except inside the request header. Errors are redacted. The failure kinds tell the router what to do next.
 */
import { redact } from './redact';
import type { ProviderId } from './types';

export interface ModelCall {
  provider: ProviderId;
  model: string;
  baseUrl: string;
  key: string | null;
}
export interface BuiltRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}
export interface CallOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxTokens?: number;
  now?: () => number;
}
export type FailKind = 'rate' | 'server' | 'timeout' | 'empty' | 'network' | 'billing' | 'notfound' | 'auth' | 'bad';
export type ModelResult =
  | { ok: true; text: string }
  | { ok: false; kind: FailKind; status?: number; retryAfterMs?: number; error: string };

const PRIVATE_V4 = /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** True for names that point at this computer or the local network. */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') ||
    PRIVATE_V4.test(h) || h === '::1' || h === '::' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h)
  );
}

/** Custom provider address: https, or http only for this computer / local network (for example Ollama). */
export function validateBaseUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, error: 'The address is not a valid web address.' };
  }
  if (u.username || u.password) return { ok: false, error: 'Do not put a user name or password in the address.' };
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocalHost(u.hostname))) {
    return { ok: false, error: 'Use an https:// address (http:// is only allowed for this computer or the local network).' };
  }
  u.hash = '';
  u.search = '';
  return { ok: true, url: u.toString().replace(/\/+$/, '') };
}

export const validModelId = (id: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}$/.test(id);

export function buildRequest(call: ModelCall, system: string, user: string, maxTokens = 3000): BuiltRequest | { error: string } {
  const json = { 'content-type': 'application/json' };
  const key = call.key ?? '';
  const chat = (url: string, extra: Record<string, string> = {}): BuiltRequest => ({
    url,
    headers: { ...json, ...(key ? { authorization: `Bearer ${key}` } : {}), ...extra },
    body: JSON.stringify({ model: call.model, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], max_tokens: maxTokens }),
  });
  switch (call.provider) {
    case 'gemini': {
      // Gemma models on this API do not accept a system instruction: the rules go in front of the text instead.
      const noSystem = /^gemma/i.test(call.model);
      return {
        // The key goes in a header, never in the address (addresses end up in error messages and logs).
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(call.model)}:generateContent`,
        headers: { ...json, 'x-goog-api-key': key },
        body: JSON.stringify({
          ...(noSystem ? {} : { systemInstruction: { parts: [{ text: system }] } }),
          contents: [{ role: 'user', parts: [{ text: noSystem ? `${system}\n\n${user}` : user }] }],
          generationConfig: { maxOutputTokens: maxTokens },
        }),
      };
    }
    case 'groq':
      return chat('https://api.groq.com/openai/v1/chat/completions');
    case 'openrouter':
      return chat('https://openrouter.ai/api/v1/chat/completions', { 'x-title': 'NodeFinity Church Studio' });
    case 'custom': {
      const v = validateBaseUrl(call.baseUrl);
      if (!v.ok) return { error: v.error };
      return chat(/\/chat\/completions$/.test(v.url) ? v.url : `${v.url}/chat/completions`);
    }
  }
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseResponse(provider: ProviderId, data: unknown): string | null {
  if (!isRec(data)) return null;
  if (provider === 'gemini') {
    const c = Array.isArray(data.candidates) ? data.candidates[0] : null;
    const parts = isRec(c) && isRec(c.content) && Array.isArray(c.content.parts) ? c.content.parts : [];
    const text = parts.map((p) => (isRec(p) && typeof p.text === 'string' ? p.text : '')).join('');
    return text.trim() ? text : null;
  }
  const ch = Array.isArray(data.choices) ? data.choices[0] : null;
  const msg = isRec(ch) && isRec(ch.message) ? ch.message.content : null;
  return typeof msg === 'string' && msg.trim() ? msg : null;
}

function providerMessage(data: unknown): string {
  if (!isRec(data)) return '';
  const e = data.error;
  if (typeof e === 'string') return e;
  if (isRec(e) && typeof e.message === 'string') return e.message;
  return '';
}

/** Seconds ("30") or a date, as milliseconds from now. */
export function retryAfterMs(value: string | null, now: number): number | undefined {
  if (!value) return undefined;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs, 3600) * 1000;
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.min(Math.max(0, at - now), 3_600_000);
}

const BILLING = /limit:\s*0\b|billing|payment required|insufficient (?:credits|quota|balance)|add credits|upgrade|not available (?:on|for) (?:the )?free|free tier is not|no free quota|credit balance/i;

/** What a failed answer means: wait and retry later (rate), try the next model (others), or never use this model (billing/notfound). */
export function classifyFailure(status: number, message: string, headers: { get(name: string): string | null }, now: number): { kind: FailKind; retryAfterMs?: number } {
  if (status === 402) return { kind: 'billing' };
  if (status === 429) return BILLING.test(message) ? { kind: 'billing' } : { kind: 'rate', retryAfterMs: retryAfterMs(headers.get('retry-after'), now) };
  if (status === 401) return { kind: 'auth' };
  if (status === 403) return BILLING.test(message) || /not (?:available|allowed|enabled)|permission|access to (?:the )?model/i.test(message) ? { kind: 'billing' } : { kind: 'auth' };
  if (status === 404) return { kind: 'notfound' };
  if (status === 408) return { kind: 'timeout' };
  if (status >= 500) return { kind: 'server', retryAfterMs: retryAfterMs(headers.get('retry-after'), now) };
  if (status === 400 && /api key (?:not valid|invalid)|invalid api key|expired/i.test(message)) return { kind: 'auth' };
  return { kind: 'bad' };
}

export async function callModel(call: ModelCall, system: string, user: string, opts: CallOptions = {}): Promise<ModelResult> {
  const req = buildRequest(call, system, user, opts.maxTokens);
  if ('error' in req) return { ok: false, kind: 'bad', error: req.error };
  const f = opts.fetch ?? fetch;
  const now = (opts.now ?? Date.now)();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 45_000);
  try {
    const res = await f(req.url, { method: 'POST', headers: req.headers, body: req.body, signal: ctl.signal });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const why = redact(providerMessage(data), [call.key]).slice(0, 200);
      const c = classifyFailure(res.status, providerMessage(data), res.headers, now);
      return { ok: false, kind: c.kind, status: res.status, ...(c.retryAfterMs !== undefined ? { retryAfterMs: c.retryAfterMs } : {}), error: `${res.status}${why ? ` ${why}` : ''}` };
    }
    const text = parseResponse(call.provider, data);
    if (!text) return { ok: false, kind: 'empty', status: res.status, error: 'empty answer' };
    return { ok: true, text: redact(text, [call.key]) };
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return { ok: false, kind: aborted ? 'timeout' : 'network', error: aborted ? 'timeout' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

/** Asks a provider which models a key can use. Returns the parsed JSON or a plain error. */
export async function fetchJson(url: string, headers: Record<string, string>, secrets: Array<string | null>, opts: CallOptions = {}): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  const f = opts.fetch ?? fetch;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 20_000);
  try {
    const res = await f(url, { method: 'GET', headers, signal: ctl.signal });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const why = redact(providerMessage(data), secrets).slice(0, 160);
      const hint = res.status === 401 || res.status === 403 ? ' Check the key.' : '';
      return { ok: false, error: `The provider answered ${res.status}.${hint}${why ? ` ${why}` : ''}`.trim() };
    }
    return { ok: true, data };
  } catch {
    return { ok: false, error: 'Could not reach the provider. Check the internet connection.' };
  } finally {
    clearTimeout(timer);
  }
}
