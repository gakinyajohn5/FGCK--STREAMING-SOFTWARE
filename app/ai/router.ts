/**
 * Which model answers. The rules (tested in ai.test.ts):
 *  1. Providers are tried in the operator's order; inside a provider the models are tried in the saved order
 *     (biggest to smallest). Free quotas are per model, so going down the chain gives more requests.
 *  2. 429 / 5xx / timeout / empty answer: that model rests (Retry-After if the provider sent it, else 60 s) and the
 *     next model is tried. "No free quota / billing required / not found" marks the model "not available on this key"
 *     and it is remembered. A refused key stops that provider until a new key is saved.
 *  3. When a provider's chain is finished and nothing worked, the provider rests too. One pass only: it never loops.
 *  4. Same task + same text = the answer from memory, no request. The cache is not written to disk.
 *  5. A request counter per provider and per model for the day. A provider at its daily limit is skipped.
 *  6. Sermon text is not sent to a provider marked "may train on my data" when the privacy setting is on.
 */
import { callModel, type FailKind, type ModelResult } from './client';
import { BUSY_MESSAGE, type AiReply, type ModelEntry, type ProviderId } from './types';

export interface RouterProviderCfg {
  enabled: boolean;
  baseUrl: string;
  models: ModelEntry[];
  dailyLimit: number;
  mayTrain: boolean;
}
export interface RouterConfig {
  order: ProviderId[];
  blockSermonOnTrainers: boolean;
  providers: Record<ProviderId, RouterProviderCfg>;
}
export interface RouterState {
  day: string;
  providerCount: Record<string, number>;
  modelCount: Record<string, number>;
  unavailable: Record<string, true>;
}
export interface RouterDeps {
  config(): RouterConfig;
  key(p: ProviderId): string | null;
  fetch: typeof fetch;
  now(): number;
  state: RouterState;
  save(): void;
  log(line: string): void;
  timeoutMs?: number;
}
export interface RouteInput {
  task: string;
  system: string;
  user: string;
  maxTokens: number;
  /** Sermon text: kept away from providers that may train on it (when the setting is on). */
  sensitive: boolean;
  cacheKey: string | null;
}

const TRANSIENT: FailKind[] = ['rate', 'server', 'timeout', 'empty', 'network'];
const DEFAULT_REST_MS = 60_000;
const CACHE_MAX = 200;
const CACHE_TTL_MS = 24 * 3_600_000;

export function dayOf(ms: number): string {
  const d = new Date(ms);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
export const emptyState = (now: number): RouterState => ({ day: dayOf(now), providerCount: {}, modelCount: {}, unavailable: {} });
const mk = (p: ProviderId, m: string): string => `${p}/${m}`;

export class Router {
  private modelRest = new Map<string, number>();
  private providerRest = new Map<ProviderId, number>();
  private authFailed = new Set<ProviderId>();
  private cache = new Map<string, { text: string; provider: ProviderId; model: string; at: number }>();

  constructor(private readonly d: RouterDeps) {}

  private roll(): void {
    const today = dayOf(this.d.now());
    if (this.d.state.day !== today) {
      this.d.state.day = today;
      this.d.state.providerCount = {};
      this.d.state.modelCount = {};
      this.d.save();
    }
  }

  // ------------------------------------------------------------ read side (for the settings screen)
  usedToday(p: ProviderId): number {
    this.roll();
    return this.d.state.providerCount[p] ?? 0;
  }
  modelUsed(p: ProviderId, m: string): number {
    this.roll();
    return this.d.state.modelCount[mk(p, m)] ?? 0;
  }
  isUnavailable(p: ProviderId, m: string): boolean {
    return this.d.state.unavailable[mk(p, m)] === true;
  }
  modelCooldown(p: ProviderId, m: string): number {
    return Math.max(0, Math.ceil(((this.modelRest.get(mk(p, m)) ?? 0) - this.d.now()) / 1000));
  }
  providerCooldown(p: ProviderId): number {
    return Math.max(0, Math.ceil(((this.providerRest.get(p) ?? 0) - this.d.now()) / 1000));
  }
  isAuthFailed(p: ProviderId): boolean {
    return this.authFailed.has(p);
  }
  clearAuth(p: ProviderId): void {
    this.authFailed.delete(p);
    this.providerRest.delete(p);
  }
  resetUnavailable(p: ProviderId): void {
    for (const k of Object.keys(this.d.state.unavailable)) if (k.startsWith(`${p}/`)) delete this.d.state.unavailable[k];
    for (const k of [...this.modelRest.keys()]) if (k.startsWith(`${p}/`)) this.modelRest.delete(k);
    this.providerRest.delete(p);
    this.d.save();
  }

  // ------------------------------------------------------------ the call
  private count(p: ProviderId, m: string): void {
    this.roll();
    this.d.state.providerCount[p] = (this.d.state.providerCount[p] ?? 0) + 1;
    this.d.state.modelCount[mk(p, m)] = (this.d.state.modelCount[mk(p, m)] ?? 0) + 1;
    this.d.save();
  }

  /** `only`: try that provider alone, whether or not it is on (the Test button). */
  async route(input: RouteInput, opts: { only?: ProviderId } = {}): Promise<AiReply> {
    const now = (): number => this.d.now();
    if (input.cacheKey && !opts.only) {
      const hit = this.cache.get(input.cacheKey);
      if (hit && now() - hit.at < CACHE_TTL_MS) return { ok: true, text: hit.text, provider: hit.provider, model: hit.model, cached: true };
    }
    const cfg = this.d.config();
    this.roll();
    const skipped = { noKey: 0, privacy: 0, limit: 0, resting: 0, off: 0 };
    let attempts = 0;
    let authProblem = false;
    let otherFailure = false;
    const order = opts.only ? [opts.only] : cfg.order;

    for (const p of order) {
      const pc = cfg.providers[p];
      const key = this.d.key(p);
      if (!opts.only && !pc.enabled) { skipped.off++; continue; }
      if (this.authFailed.has(p)) { authProblem = true; continue; }
      if (!key && p !== 'custom') { skipped.noKey++; continue; }
      if (!opts.only) {
        if (input.sensitive && cfg.blockSermonOnTrainers && pc.mayTrain) { skipped.privacy++; continue; }
        if (pc.dailyLimit > 0 && this.usedToday(p) >= pc.dailyLimit) { skipped.limit++; continue; }
        if (this.providerCooldown(p) > 0) { skipped.resting++; continue; }
      }
      const chain = pc.models.filter((m) => m.on && !this.isUnavailable(p, m.id));
      let tried = 0;
      let transientOnly = true;
      let restMs = 0;
      for (const m of chain) {
        if (!opts.only && this.modelCooldown(p, m.id) > 0) continue;
        if (opts.only && tried >= 5) break;
        tried++;
        attempts++;
        const r: ModelResult = await callModel({ provider: p, model: m.id, baseUrl: pc.baseUrl, key }, input.system, input.user, {
          fetch: this.d.fetch, maxTokens: input.maxTokens, now, ...(this.d.timeoutMs ? { timeoutMs: this.d.timeoutMs } : {}),
        });
        if (r.ok) {
          this.count(p, m.id);
          this.d.log(`AI ${input.task}: ok via ${p}/${m.id}`);
          if (input.cacheKey && !opts.only) {
            this.cache.set(input.cacheKey, { text: r.text, provider: p, model: m.id, at: now() });
            if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
          }
          return { ok: true, text: r.text, provider: p, model: m.id };
        }
        if (r.kind !== 'network' && r.kind !== 'timeout') this.count(p, m.id);
        this.d.log(`AI ${p}/${m.id}: ${r.kind}${r.status ? ` ${r.status}` : ''}`);
        if (r.kind !== 'auth') otherFailure = true;
        if (TRANSIENT.includes(r.kind)) {
          const rest = r.retryAfterMs ?? (r.kind === 'rate' ? DEFAULT_REST_MS : 30_000);
          this.modelRest.set(mk(p, m.id), now() + rest);
          restMs = Math.max(restMs, rest, r.kind === 'rate' || r.kind === 'server' ? DEFAULT_REST_MS : 0);
          if (r.kind === 'network') break; // no connection: the other models of this provider will fail the same way
        } else {
          transientOnly = false;
          if (r.kind === 'billing' || r.kind === 'notfound') {
            this.d.state.unavailable[mk(p, m.id)] = true;
            this.d.save();
          } else if (r.kind === 'auth') {
            this.authFailed.add(p);
            authProblem = true;
            break;
          } else this.modelRest.set(mk(p, m.id), now() + 300_000);
        }
      }
      if (tried > 0 && transientOnly && !opts.only) this.providerRest.set(p, now() + (restMs || DEFAULT_REST_MS));
    }

    if (attempts > 0 && (otherFailure || !authProblem)) return { ok: false, error: BUSY_MESSAGE };
    if (authProblem) return { ok: false, error: 'An AI key was refused. Check the key in AI settings, or continue without AI.' };
    if (skipped.privacy > 0 && skipped.noKey + skipped.limit + skipped.resting === 0) {
      return { ok: false, error: 'Sermon text is not sent to providers that may train on your data (AI settings). Continue without AI, or change that setting.' };
    }
    if (skipped.limit > 0 && skipped.resting === 0) return { ok: false, error: "Today's AI limit is used up for the providers that are on. Raise the limit in AI settings, or continue without AI." };
    if (skipped.resting > 0 || skipped.limit > 0) return { ok: false, error: BUSY_MESSAGE };
    if (opts.only) return { ok: false, error: this.d.key(opts.only) || opts.only === 'custom' ? 'No model is switched on for this provider.' : 'No key is set for this provider.' };
    return { ok: false, error: 'No AI key is set. The studio works without one.' };
  }
}
