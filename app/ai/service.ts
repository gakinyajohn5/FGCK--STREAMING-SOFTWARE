/**
 * The AI service of the main process. Everything the windows can do goes through these functions.
 * Rules (tested in ai.test.ts):
 *  - each provider key is stored through its own AiKeyVault (encrypted), never written to ai-settings.json, never logged
 *  - no reply, log line or error returned to a window contains a key
 *  - the app works with no key: every call fails politely and nothing else depends on it
 */
import { fetchJson, isLocalHost, validModelId, validateBaseUrl } from './client';
import { listRequest, mergeDetected, parseModelList } from './models';
import { buildPrompt } from './prompts';
import { redact } from './redact';
import { Router, emptyState, type RouterConfig, type RouterState } from './router';
import { htmlToText } from './songText';
import {
  DEFAULT_LIMITS, DEFAULT_MAY_TRAIN, DEFAULT_MODELS, DEFAULT_ORDER, LIMITS, PROVIDER_IDS, PROVIDER_LABELS, WARN_AT,
  type AiReply, type AiSettingsPublic, type AiTask, type FetchReply, type KeyReply, type ModelEntry, type ProviderId, type ProviderPublic, type SettingsReply,
} from './types';
import type { AiKeyVault } from './vault';

export interface AiStore {
  read(): unknown;
  write(value: unknown): void;
}
export interface AiServiceDeps {
  vaults: Record<ProviderId, AiKeyVault>;
  store: AiStore;
  stateStore: AiStore;
  fetch: typeof fetch;
  log: (line: string) => void;
  now?: () => number;
  timeoutMs?: number;
}

interface StoredProvider {
  enabled: boolean;
  baseUrl: string;
  models: ModelEntry[];
  dailyLimit: number;
  mayTrain: boolean;
}
interface Stored {
  v: 2;
  order: ProviderId[];
  blockSermonOnTrainers: boolean;
  providers: Record<ProviderId, StoredProvider>;
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isProvider = (v: unknown): v is ProviderId => PROVIDER_IDS.includes(v as ProviderId);

export function parseTask(raw: unknown): AiTask | null {
  if (!isRec(raw) || typeof raw.task !== 'string') return null;
  const text = typeof raw.text === 'string' ? raw.text : '';
  const lang = (v: unknown): v is 'en' | 'sw' => v === 'en' || v === 'sw';
  switch (raw.task) {
    case 'test':
      return { task: 'test' };
    case 'lyrics':
      return text.trim() && text.length <= LIMITS.lyrics ? { task: 'lyrics', text } : null;
    case 'help':
      return text.trim() && text.length <= 600 ? { task: 'help', text } : null;
    case 'sermon':
      return text.trim() && text.length <= LIMITS.sermon ? { task: 'sermon', text } : null;
    case 'songtitles': {
      const text = typeof raw.text === 'string' ? raw.text.trim() : '';
      return text && text.length <= 200 ? { task: 'songtitles', text } : null;
    }
    case 'translate':
      return text.trim() && text.length <= LIMITS.translate && lang(raw.from) && lang(raw.to) && raw.from !== raw.to && (raw.content === 'song' || raw.content === 'verse')
        ? { task: 'translate', text, from: raw.from, to: raw.to, content: raw.content }
        : null;
    default:
      return null;
  }
}

function cleanModels(list: unknown): ModelEntry[] | null {
  if (!Array.isArray(list) || list.length > LIMITS.models) return null;
  const seen = new Set<string>();
  const out: ModelEntry[] = [];
  for (const m of list) {
    if (!isRec(m) || typeof m.id !== 'string' || !validModelId(m.id.trim())) return null;
    const id = m.id.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, on: m.on !== false });
  }
  return out;
}

export function createAiService(deps: AiServiceDeps) {
  const { vaults, store, log } = deps;
  const now = deps.now ?? Date.now;
  const calls: number[] = [];
  let inFlight = 0;

  const secrets = (): string[] => PROVIDER_IDS.map((p) => vaults[p].get()).filter((k): k is string => !!k);
  const safe = (text: string): string => redact(text, secrets());
  const say = (line: string): void => log(safe(line));

  // ------------------------------------------------------------ stored settings
  function defaults(): Stored {
    const providers = {} as Record<ProviderId, StoredProvider>;
    for (const p of PROVIDER_IDS) {
      providers[p] = { enabled: false, baseUrl: '', models: DEFAULT_MODELS[p] ? [{ id: DEFAULT_MODELS[p], on: true }] : [], dailyLimit: DEFAULT_LIMITS[p], mayTrain: DEFAULT_MAY_TRAIN[p] };
    }
    return { v: 2, order: [...DEFAULT_ORDER], blockSermonOnTrainers: true, providers };
  }
  function normaliseOrder(list: unknown): ProviderId[] {
    const out: ProviderId[] = [];
    for (const p of Array.isArray(list) ? list : []) if (isProvider(p) && !out.includes(p)) out.push(p);
    for (const p of DEFAULT_ORDER) if (!out.includes(p)) out.push(p);
    return out;
  }
  function load(): Stored {
    const out = defaults();
    const raw = store.read();
    if (!isRec(raw) || raw.v !== 2) return out;
    out.order = normaliseOrder(raw.order);
    out.blockSermonOnTrainers = raw.blockSermonOnTrainers !== false;
    const rp = isRec(raw.providers) ? raw.providers : {};
    for (const p of PROVIDER_IDS) {
      const r = rp[p];
      if (!isRec(r)) continue; // never saved: keep the suggestions
      // Models the providers have retired are swapped for their named replacements.
      const retired: Record<string, string> = { 'llama-3.3-70b-versatile': 'openai/gpt-oss-120b' };
      const saved = cleanModels(r.models) ?? out.providers[p].models;
      const renamed = saved.map((m) => (p === 'groq' && retired[m.id] ? { ...m, id: retired[m.id] } : m));
      const models = renamed.filter((m, i) => renamed.findIndex((x) => x.id === m.id) === i);
      const url = typeof r.baseUrl === 'string' && validateBaseUrl(r.baseUrl).ok ? r.baseUrl.slice(0, 300) : '';
      const limit = typeof r.dailyLimit === 'number' && Number.isInteger(r.dailyLimit) && r.dailyLimit >= 0 && r.dailyLimit <= 100_000 ? r.dailyLimit : DEFAULT_LIMITS[p];
      out.providers[p] = { enabled: r.enabled === true, baseUrl: p === 'custom' ? url : '', models, dailyLimit: limit, mayTrain: typeof r.mayTrain === 'boolean' ? r.mayTrain : DEFAULT_MAY_TRAIN[p] };
    }
    return out;
  }
  const persist = (s: Stored): void => store.write(s);

  // ------------------------------------------------------------ router and its day counters
  function loadState(): RouterState {
    const raw = deps.stateStore.read();
    const base = emptyState(now());
    if (!isRec(raw) || typeof raw.day !== 'string') return base;
    const nums = (v: unknown): Record<string, number> => {
      const o: Record<string, number> = {};
      if (isRec(v)) for (const [k, n] of Object.entries(v)) if (typeof n === 'number' && Number.isFinite(n) && n >= 0) o[k.slice(0, 160)] = n;
      return o;
    };
    const unavailable: Record<string, true> = {};
    if (isRec(raw.unavailable)) for (const [k, v] of Object.entries(raw.unavailable)) if (v === true) unavailable[k.slice(0, 160)] = true;
    return { day: raw.day, providerCount: nums(raw.providerCount), modelCount: nums(raw.modelCount), unavailable };
  }
  const state = loadState();
  const router = new Router({
    config: (): RouterConfig => {
      const s = load();
      return { order: s.order, blockSermonOnTrainers: s.blockSermonOnTrainers, providers: s.providers };
    },
    key: (p) => vaults[p].get(),
    fetch: deps.fetch,
    now,
    state,
    save: () => {
      try {
        deps.stateStore.write(state);
      } catch {
        // Counters are a convenience: losing a write is not worth an error.
      }
    },
    log: say,
    ...(deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {}),
  });

  // ------------------------------------------------------------ what a window may see
  function publicSettings(): AiSettingsPublic {
    const s = load();
    const providers = {} as Record<ProviderId, ProviderPublic>;
    for (const p of PROVIDER_IDS) {
      const c = s.providers[p];
      const used = router.usedToday(p);
      providers[p] = {
        id: p,
        label: PROVIDER_LABELS[p],
        enabled: c.enabled,
        keySet: vaults[p].has(),
        keyStorage: vaults[p].storage(),
        baseUrl: c.baseUrl,
        models: c.models.map((m) => ({ ...m, unavailable: router.isUnavailable(p, m.id), usedToday: router.modelUsed(p, m.id), cooldownSeconds: router.modelCooldown(p, m.id) })),
        dailyLimit: c.dailyLimit,
        usedToday: used,
        warn: c.dailyLimit > 0 && used >= c.dailyLimit * WARN_AT,
        mayTrain: c.mayTrain,
        cooldownSeconds: router.providerCooldown(p),
        authFailed: router.isAuthFailed(p),
      };
    }
    const usable = (p: ProviderId): boolean => s.providers[p].enabled && (vaults[p].has() || p === 'custom') && !router.isAuthFailed(p);
    return {
      order: s.order,
      blockSermonOnTrainers: s.blockSermonOnTrainers,
      providers,
      ready: PROVIDER_IDS.some(usable),
      sermonReady: PROVIDER_IDS.some((p) => usable(p) && !(s.blockSermonOnTrainers && s.providers[p].mayTrain)),
    };
  }
  const getSettings = (): AiSettingsPublic => publicSettings();

  function setSettings(update: unknown): SettingsReply {
    if (!isRec(update)) return { ok: false, error: 'Bad request.' };
    const s = load();
    if (update.order !== undefined) {
      if (!Array.isArray(update.order) || !update.order.every(isProvider)) return { ok: false, error: 'Bad provider order.' };
      s.order = normaliseOrder(update.order);
    }
    if (update.blockSermonOnTrainers !== undefined) {
      if (typeof update.blockSermonOnTrainers !== 'boolean') return { ok: false, error: 'Bad request.' };
      s.blockSermonOnTrainers = update.blockSermonOnTrainers;
    }
    if (update.providers !== undefined) {
      if (!isRec(update.providers)) return { ok: false, error: 'Bad request.' };
      for (const [p, u] of Object.entries(update.providers)) {
        if (!isProvider(p) || !isRec(u)) return { ok: false, error: 'Unknown provider.' };
        const c = s.providers[p];
        if (u.enabled !== undefined) {
          if (typeof u.enabled !== 'boolean') return { ok: false, error: 'Bad request.' };
          c.enabled = u.enabled;
        }
        if (u.mayTrain !== undefined) {
          if (typeof u.mayTrain !== 'boolean') return { ok: false, error: 'Bad request.' };
          c.mayTrain = u.mayTrain;
        }
        if (u.dailyLimit !== undefined) {
          if (typeof u.dailyLimit !== 'number' || !Number.isInteger(u.dailyLimit) || u.dailyLimit < 0 || u.dailyLimit > 100_000) return { ok: false, error: 'The daily limit must be a whole number (0 = no limit).' };
          c.dailyLimit = u.dailyLimit;
        }
        if (u.models !== undefined) {
          const list = cleanModels(u.models);
          if (!list) return { ok: false, error: 'A model name has characters that are not allowed, or the list is too long.' };
          c.models = list;
        }
        if (u.baseUrl !== undefined) {
          if (typeof u.baseUrl !== 'string') return { ok: false, error: 'Bad address.' };
          if (p === 'custom') {
            const v = u.baseUrl.trim() === '' ? { ok: true as const, url: '' } : validateBaseUrl(u.baseUrl);
            if (!v.ok) return { ok: false, error: v.error };
            c.baseUrl = v.url.slice(0, 300);
          }
        }
        if (u.resetUnavailable === true) router.resetUnavailable(p);
      }
    }
    try {
      persist(s);
    } catch {
      return { ok: false, error: 'Could not save the settings.' };
    }
    say('AI settings saved');
    return { ok: true, settings: publicSettings() };
  }

  // ------------------------------------------------------------ keys
  function keyReply(p: ProviderId, ok: boolean, error?: string): KeyReply {
    return { ok, keySet: vaults[p].has(), keyStorage: vaults[p].storage(), ...(error ? { error } : {}) };
  }
  function setKey(provider: unknown, key: unknown): KeyReply {
    if (!isProvider(provider)) return { ok: false, keySet: false, keyStorage: 'none', error: 'Unknown provider.' };
    if (typeof key !== 'string' || key.trim().length < 8 || key.length > LIMITS.key || /\s/.test(key.trim())) {
      return keyReply(provider, false, 'That does not look like an API key.');
    }
    const hadKey = vaults[provider].has();
    const kept = vaults[provider].set(key);
    router.clearAuth(provider);
    // A provider that had no key before is switched on with its first key; the operator can switch it off.
    const s = load();
    if (!hadKey) s.providers[provider].enabled = true;
    try {
      persist(s);
    } catch {
      // The key is kept anyway.
    }
    say(kept ? `AI key stored (${provider}, encrypted)` : `AI key kept for this session only (${provider})`);
    return keyReply(provider, true);
  }
  function forgetKey(provider: unknown): KeyReply {
    if (!isProvider(provider)) return { ok: false, keySet: false, keyStorage: 'none', error: 'Unknown provider.' };
    vaults[provider].forget();
    router.clearAuth(provider);
    say(`AI key removed (${provider})`);
    return keyReply(provider, true);
  }

  // ------------------------------------------------------------ models
  async function detectModels(provider: unknown): Promise<SettingsReply> {
    if (!isProvider(provider)) return { ok: false, error: 'Unknown provider.' };
    const s = load();
    const key = vaults[provider].get();
    if (!key && provider !== 'openrouter' && provider !== 'custom') return { ok: false, error: 'Save the key for this provider first.' };
    const req = listRequest(provider, key, s.providers[provider].baseUrl);
    if ('error' in req) return { ok: false, error: req.error };
    const r = await fetchJson(req.url, req.headers, [key], { fetch: deps.fetch, ...(deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {}) });
    if (!r.ok) return { ok: false, error: safe(r.error) };
    const found = parseModelList(provider, r.data).slice(0, LIMITS.models);
    if (found.length === 0) return { ok: false, error: 'This key can not use any text model, or the provider sent a list the studio could not read.' };
    s.providers[provider].models = mergeDetected(s.providers[provider].models, found);
    try {
      persist(s);
    } catch {
      return { ok: false, error: 'Could not save the settings.' };
    }
    say(`AI models detected (${provider}): ${found.length}`);
    return { ok: true, settings: publicSettings() };
  }

  // ------------------------------------------------------------ asking
  function guard(): string | null {
    const t = now();
    while (calls.length && t - calls[0] > 60_000) calls.shift();
    if (calls.length >= 20 || inFlight >= 2) return 'Too many AI requests at once. Wait a moment.';
    calls.push(t);
    return null;
  }

  async function ask(raw: unknown): Promise<AiReply> {
    const task = parseTask(raw);
    if (!task) return { ok: false, error: 'The AI request was not valid.' };
    const busy = guard();
    if (busy) return { ok: false, error: busy };
    inFlight += 1;
    try {
      const p = buildPrompt(task);
      const cacheKey = task.task === 'test' ? null : JSON.stringify([task.task, 'from' in task ? task.from : '', 'to' in task ? task.to : '', 'content' in task ? task.content : '', 'text' in task ? task.text : '']);
      const reply = await router.route({ task: task.task, system: p.system, user: p.user, maxTokens: p.maxTokens, sensitive: task.task === 'sermon', cacheKey });
      return reply.ok ? reply : { ok: false, error: safe(reply.error) };
    } finally {
      inFlight -= 1;
    }
  }

  async function test(provider: unknown): Promise<AiReply> {
    if (!isProvider(provider)) return { ok: false, error: 'Unknown provider.' };
    const busy = guard();
    if (busy) return { ok: false, error: busy };
    inFlight += 1;
    try {
      const p = buildPrompt({ task: 'test' });
      const reply = await router.route({ task: 'test', system: p.system, user: p.user, maxTokens: p.maxTokens, sensitive: false, cacheKey: null }, { only: provider });
      return reply.ok ? reply : { ok: false, error: safe(reply.error) };
    } finally {
      inFlight -= 1;
    }
  }

  /** Song import from a web address. Public https pages only. */
  async function fetchUrl(raw: unknown): Promise<FetchReply> {
    if (typeof raw !== 'string' || raw.length > LIMITS.url) return { ok: false, error: 'That is not a web address.' };
    let u: URL;
    try {
      u = new URL(raw.trim());
    } catch {
      return { ok: false, error: 'That is not a web address.' };
    }
    if (u.protocol !== 'https:' || u.username || u.password || isLocalHost(u.hostname)) {
      return { ok: false, error: 'Only public https:// pages can be imported.' };
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15_000);
    try {
      const res = await deps.fetch(u.toString(), { redirect: 'follow', signal: ctl.signal, headers: { accept: 'text/html,text/plain;q=0.9', 'user-agent': 'FGCK-Studio/1.0' } });
      if (res.url) {
        let final: URL | null = null;
        try {
          final = new URL(res.url);
        } catch {
          final = null;
        }
        if (final && (final.protocol !== 'https:' || isLocalHost(final.hostname))) return { ok: false, error: 'The page moved somewhere that is not allowed.' };
      }
      if (!res.ok) return { ok: false, error: `The page answered ${res.status}.` };
      const type = (res.headers.get('content-type') ?? '').toLowerCase();
      if (type && !type.includes('text/html') && !type.includes('text/plain')) return { ok: false, error: 'That address is not a web page or a text file.' };
      if (Number(res.headers.get('content-length') ?? '0') > 2_000_000) return { ok: false, error: 'The page is too big.' };
      const body = (await res.text()).slice(0, 500_000);
      const text = (type.includes('text/plain') ? body : htmlToText(body)).slice(0, 60_000).trim();
      return text ? { ok: true, text } : { ok: false, error: 'No text was found on that page.' };
    } catch {
      return { ok: false, error: 'Could not download that page.' };
    } finally {
      clearTimeout(timer);
    }
  }

  return { getSettings, setSettings, setKey, forgetKey, detectModels, test, ask, fetchUrl };
}
export type AiService = ReturnType<typeof createAiService>;
