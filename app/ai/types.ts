/** Shared types of the optional AI helpers (pure TypeScript: no Electron, no DOM). */

export const PROVIDER_IDS = ['gemini', 'groq', 'openrouter', 'custom'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
export type KeyStorageKind = 'secure' | 'session' | 'none';
export type Lang = 'en' | 'sw';

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  gemini: 'Google Gemini',
  groq: 'Groq',
  openrouter: 'OpenRouter',
  custom: 'Custom URL (OpenAI-compatible)',
};
export const PROVIDER_SITES: Record<ProviderId, string> = {
  gemini: 'aistudio.google.com',
  groq: 'console.groq.com',
  openrouter: 'openrouter.ai',
  custom: '',
};
/** Suggestions only: model names change. "Detect models" asks the provider what the key can really use. */
export const DEFAULT_MODELS: Record<ProviderId, string> = {
  gemini: 'gemini-3.5-flash-lite',
  groq: 'openai/gpt-oss-120b',
  openrouter: 'meta-llama/llama-3.3-70b-instruct:free',
  custom: '',
};
/** Free limits are small and change: these are starting values the operator can edit. 0 = no limit. */
export const DEFAULT_LIMITS: Record<ProviderId, number> = { gemini: 100, groq: 100, openrouter: 50, custom: 0 };
export const DEFAULT_ORDER: ProviderId[] = ['gemini', 'groq', 'openrouter', 'custom'];
/** Free tiers may use the text for the provider's own products; when unsure the studio assumes "may". */
export const DEFAULT_MAY_TRAIN: Record<ProviderId, boolean> = { gemini: true, groq: true, openrouter: true, custom: false };
export const WARN_AT = 0.8;

export interface ModelEntry {
  id: string;
  on: boolean;
}
/** What a window may know about a model. */
export interface ModelPublic extends ModelEntry {
  /** The provider said "no free quota / billing required / not found" for this key. Remembered until reset. */
  unavailable: boolean;
  usedToday: number;
  cooldownSeconds: number;
}
/** What a window may know about a provider. There is no field for the key: it only ever goes in, never out. */
export interface ProviderPublic {
  id: ProviderId;
  label: string;
  enabled: boolean;
  keySet: boolean;
  keyStorage: KeyStorageKind;
  baseUrl: string;
  models: ModelPublic[];
  dailyLimit: number;
  usedToday: number;
  /** 80% of the daily limit or more. */
  warn: boolean;
  mayTrain: boolean;
  cooldownSeconds: number;
  /** The provider refused the key; stays so until a new key is saved. */
  authFailed: boolean;
}
export interface AiSettingsPublic {
  order: ProviderId[];
  blockSermonOnTrainers: boolean;
  providers: Record<ProviderId, ProviderPublic>;
  /** At least one provider is on and has a key (or is the custom address). */
  ready: boolean;
  /** At least one provider could receive sermon text under the privacy setting. */
  sermonReady: boolean;
}
export interface ProviderUpdate {
  enabled?: boolean;
  /** Whole list, in the order wanted (drag order and the on/off switches). Also how a model is added or removed. */
  models?: ModelEntry[];
  dailyLimit?: number;
  mayTrain?: boolean;
  baseUrl?: string;
  /** Forget which models were found "not available on this key". */
  resetUnavailable?: boolean;
}
export interface AiSettingsUpdate {
  order?: ProviderId[];
  blockSermonOnTrainers?: boolean;
  providers?: Partial<Record<ProviderId, ProviderUpdate>>;
}
export type SettingsReply = { ok: true; settings: AiSettingsPublic } | { ok: false; error: string };
export interface KeyReply {
  ok: boolean;
  keySet: boolean;
  keyStorage: KeyStorageKind;
  error?: string;
}

/**
 * The renderer cannot send free-form prompts: it names a task and gives the text, and the main
 * process builds the prompt from fixed templates (app/ai/prompts.ts).
 */
export type AiTask =
  | { task: 'test' }
  | { task: 'lyrics'; text: string }
  | { task: 'songtitles'; text: string }
  | { task: 'translate'; text: string; from: Lang; to: Lang; content: 'song' | 'verse' }
  | { task: 'sermon'; text: string }
  | { task: 'help'; text: string };
export type AiReply =
  | { ok: true; text: string; provider?: ProviderId; model?: string; cached?: boolean }
  | { ok: false; error: string };
export type FetchReply = { ok: true; text: string } | { ok: false; error: string };

export const AI_CH = {
  getSettings: 'ai:getSettings',
  setSettings: 'ai:setSettings',
  setKey: 'ai:setKey',
  forgetKey: 'ai:forgetKey',
  detectModels: 'ai:detectModels',
  test: 'ai:test',
  ask: 'ai:ask',
  fetchUrl: 'ai:fetchUrl',
} as const;

/** What `window.studioApi` gets (see aiPreloadApi in preloadApi.ts). Every call is invoke/handle. */
export interface AiBridge {
  aiGetSettings(): Promise<AiSettingsPublic>;
  aiSetSettings(update: AiSettingsUpdate): Promise<SettingsReply>;
  /** Write-only: the key goes in and is never returned. */
  aiSetKey(provider: ProviderId, key: string): Promise<KeyReply>;
  aiForgetKey(provider: ProviderId): Promise<KeyReply>;
  /** Asks the provider which models this key can use and saves them, biggest first. */
  aiDetectModels(provider: ProviderId): Promise<SettingsReply>;
  /** Tries this provider only (its model chain), whether or not it is switched on. */
  aiTest(provider: ProviderId): Promise<AiReply>;
  aiAsk(task: AiTask): Promise<AiReply>;
  /** Downloads a web page in the main process and returns its text (for song import). */
  aiFetchUrl(url: string): Promise<FetchReply>;
}

export const LIMITS = { lyrics: 12_000, translate: 12_000, sermon: 6_000, key: 400, url: 500, models: 80 } as const;
export const BUSY_MESSAGE = 'All AI providers are busy; try again in a minute, or continue without AI.';
