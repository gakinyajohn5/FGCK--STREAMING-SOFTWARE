import { CHURCH_PROFILE } from '../config/churchProfile';
import { findCitations, formatRef, refKey } from '../state/verseParser';
import type { SlideItem, SuggestionItem } from '../types';
import { BibleStore, detectLanguage, parseSongText, sectionsToSlides, songToSlides } from './bibleStore';
import type { BibleLanguage, SongSection } from './bibleStore';

/**
 * aiClient — OPTIONAL online helpers (song search/cleanup, English/Kiswahili
 * pairing, Bible topic suggestions).
 *
 * Rules this module follows:
 *  - Every method resolves; none throws. With no network, no transport, a
 *    timeout, or a bad AI reply, it returns local/offline results and says why
 *    (`fallbackReason`).
 *  - Core lookups stay local. Bible verse TEXT is always read from the local
 *    BibleStore; the AI only proposes references. Lyric cleanup is rejected if
 *    the AI changes the words, and falls back to a local formatter.
 *  - Results are SuggestionItem[] / SlideItem[] only. Nothing here changes
 *    live output; the operator confirms every suggestion.
 */

export type AiLanguage = BibleLanguage;

export interface AiRequest {
  system: string;
  prompt: string;
  signal?: AbortSignal;
}

/** Wire this to any LLM backend. Must resolve with the model's text reply. */
export type AiTransport = (request: AiRequest) => Promise<string>;

export type FallbackReason =
  | 'offline'
  | 'no_transport'
  | 'timeout'
  | 'transport_error'
  | 'bad_response'
  | 'empty_input'
  | 'unresolved';

export interface AiResult<T> {
  data: T;
  /** 'online' = AI contributed; 'local' = produced from local data only. */
  source: 'online' | 'local';
  /** Present when online help was wanted but not used. */
  fallbackReason?: FallbackReason;
}

export interface AiClientOptions {
  store: BibleStore;
  transport?: AiTransport | null;
  /** Defaults to navigator.onLine when available, else true. */
  isOnline?: () => boolean;
  /** Per-request timeout. Default 8000 ms. */
  timeoutMs?: number;
  /** AI-derived confidence never exceeds this. Default 0.85. */
  confidenceCap?: number;
}

export interface FetchTransportConfig {
  endpoint: string;
  apiKey?: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

/**
 * POSTs {system, prompt} as JSON to your endpoint and accepts a reply that is
 * plain text, {"text": "..."} or {"output": "..."}. No vendor URL is built in.
 */
export function createFetchTransport(config: FetchTransportConfig): AiTransport {
  return async ({ system, prompt, signal }) => {
    const f = config.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
    if (f === undefined) throw new Error('fetch is not available');
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(config.headers ?? {}) };
    if (config.apiKey !== undefined) headers.Authorization = `Bearer ${config.apiKey}`;
    const res = await f(config.endpoint, { method: 'POST', headers, body: JSON.stringify({ system, prompt }), signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.text();
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'string') return parsed;
      if (isRecord(parsed)) {
        if (typeof parsed.text === 'string') return parsed.text;
        if (typeof parsed.output === 'string') return parsed.output;
      }
    } catch {
      /* not JSON: the reply itself is the text */
    }
    return raw;
  };
}

// ------------------------------------------------------------------- helpers

class TimeoutError extends Error {}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function cleanText(v: unknown, max = 200): string {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function extractJson(text: string): unknown {
  const stripped = text.replace(/```(?:json)?/gi, '').trim();
  const candidates: string[] = [stripped];
  const firstObj = stripped.indexOf('{');
  const lastObj = stripped.lastIndexOf('}');
  if (firstObj >= 0 && lastObj > firstObj) candidates.push(stripped.slice(firstObj, lastObj + 1));
  const firstArr = stripped.indexOf('[');
  const lastArr = stripped.lastIndexOf(']');
  if (firstArr >= 0 && lastArr > firstArr) candidates.push(stripped.slice(firstArr, lastArr + 1));
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {
      /* try next */
    }
  }
  return null;
}

function normalizedWords(s: string): string[] {
  return (s.toLowerCase().match(/\p{L}+/gu) ?? []).filter((w) => w.length > 0);
}

/** Share of the original's words still present in the candidate, plus a length sanity check. */
function preservesWords(original: string, candidate: string): boolean {
  const o = normalizedWords(original);
  const c = normalizedWords(candidate);
  if (o.length === 0) return false;
  const pool = new Map<string, number>();
  for (const w of c) pool.set(w, (pool.get(w) ?? 0) + 1);
  let kept = 0;
  for (const w of o) {
    const n = pool.get(w) ?? 0;
    if (n > 0) {
      kept += 1;
      pool.set(w, n - 1);
    }
  }
  return kept / o.length >= 0.9 && c.length <= o.length * 1.15 + 3;
}

function suggestion(
  source: SuggestionItem['source'],
  key: string,
  label: string,
  confidence: number,
  slide: SlideItem,
): SuggestionItem {
  return {
    id: `${source}:${key}`,
    source,
    label: label.slice(0, 120),
    confidence: Math.round(clamp(confidence, 0.05, 0.99) * 100) / 100,
    slide,
  };
}

const SYSTEM_PROMPT =
  `You assist the worship operator at ${CHURCH_PROFILE.churchName} (${CHURCH_PROFILE.shortName}), ` +
  `${CHURCH_PROFILE.location}. The congregation uses English and Kiswahili. ` +
  'Reply with ONE JSON value only: no commentary, no markdown. Never invent Bible text or song lyrics.';

// -------------------------------------------------------------------- client

export interface SongSearchOptions {
  limit?: number;
}

export interface CleanupOptions {
  title?: string;
  maxLinesPerSlide?: number;
}

export interface PairOptions {
  /** Defaults to the opposite of the detected source language. */
  targetLanguage?: AiLanguage;
  /**
   * 'inline' (default) joins each pair as "original // translation", the bilingual line format
   * render/outputs.ts understands. 'stack' lists all translated lines after the originals.
   */
  style?: 'inline' | 'stack';
}

export interface TopicOptions {
  limit?: number;
  translationId?: string;
  bilingual?: boolean;
}

type AskResult = { ok: true; text: string } | { ok: false; reason: FallbackReason };

export class AiClient {
  private readonly store: BibleStore;
  private readonly transport: AiTransport | null;
  private readonly onlineCheck: () => boolean;
  private readonly timeoutMs: number;
  private readonly cap: number;

  constructor(options: AiClientOptions) {
    this.store = options.store;
    this.transport = options.transport ?? null;
    this.timeoutMs = options.timeoutMs !== undefined && options.timeoutMs > 0 ? options.timeoutMs : 8000;
    this.cap = clamp(options.confidenceCap ?? 0.85, 0.1, 0.99);
    this.onlineCheck =
      options.isOnline ??
      (() => {
        const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
        return typeof nav?.onLine === 'boolean' ? nav.onLine : true;
      });
  }

  /** Whether an online call would currently be attempted. */
  canUseOnline(): boolean {
    return this.transport !== null && this.safeOnline();
  }

  private safeOnline(): boolean {
    try {
      return this.onlineCheck();
    } catch {
      return false;
    }
  }

  private unavailableReason(): FallbackReason | null {
    if (this.transport === null) return 'no_transport';
    if (!this.safeOnline()) return 'offline';
    return null;
  }

  private async ask(prompt: string): Promise<AskResult> {
    const blocked = this.unavailableReason();
    if (blocked !== null || this.transport === null) return { ok: false, reason: blocked ?? 'no_transport' };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new TimeoutError('AI request timed out'));
      }, this.timeoutMs);
    });
    try {
      const text = await Promise.race([
        this.transport({ system: SYSTEM_PROMPT, prompt, signal: controller.signal }),
        timeout,
      ]);
      return typeof text === 'string' && text.trim() !== '' ? { ok: true, text } : { ok: false, reason: 'bad_response' };
    } catch (err) {
      return { ok: false, reason: err instanceof TimeoutError ? 'timeout' : 'transport_error' };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private aiConfidence(v: unknown, fallback = 0.55): number {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return clamp(n, 0.05, this.cap);
  }

  // ------------------------------------------------------------ song search

  /**
   * Song suggestions. Saved songs are searched locally first (always works);
   * the AI then adds candidate titles when online. AI candidates without
   * lyrics become a title slide only, so no unverified lyrics are projected.
   */
  async searchSongs(query: string, options: SongSearchOptions = {}): Promise<AiResult<SuggestionItem[]>> {
    const limit = Math.max(1, options.limit ?? 6);
    const q = query.trim();
    if (q === '') return { data: [], source: 'local', fallbackReason: 'empty_input' };

    const out: SuggestionItem[] = [];
    const seenTitles = new Set<string>();
    for (const hit of await this.store.searchSongs(q, limit)) {
      const slides = songToSlides(hit.song);
      if (slides.length === 0) continue;
      seenTitles.add(hit.song.title.toLowerCase());
      out.push(
        suggestion('ai_song', `local:${hit.song.id}`, `${hit.song.title} (saved)`, 0.4 + 0.55 * hit.score, slides[0]),
      );
    }

    const reply = await this.ask(
      `Find up to ${limit} worship songs matching this title or lyric fragment: ${JSON.stringify(q)}.\n` +
        'Return {"songs":[{"title":string,"artist":string,"language":"en"|"sw","confidence":number 0-1,' +
        '"lyrics":string (ONLY if the song is public domain, otherwise omit)}]}.',
    );
    if (!reply.ok) return { data: out.slice(0, limit), source: 'local', fallbackReason: reply.reason };

    const parsed = extractJson(reply.text);
    const list = isRecord(parsed) && Array.isArray(parsed.songs) ? parsed.songs : null;
    if (list === null) return { data: out.slice(0, limit), source: 'local', fallbackReason: 'bad_response' };

    let added = 0;
    for (const item of list) {
      if (!isRecord(item)) continue;
      const title = cleanText(item.title, 100);
      if (title === '' || seenTitles.has(title.toLowerCase())) continue;
      const artist = cleanText(item.artist, 80);
      const lyrics = typeof item.lyrics === 'string' ? item.lyrics.slice(0, 6000) : '';
      const sections = lyrics !== '' ? parseSongText(lyrics) : [];
      const slide: SlideItem =
        sections.length > 0
          ? sectionsToSlides(`ai-song:${title}`, sections)[0]
          : {
              id: `ai-song:${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}:title`,
              kind: 'lyric',
              section: 'Title',
              lines: artist !== '' ? [title, artist] : [title],
            };
      seenTitles.add(title.toLowerCase());
      out.push(
        suggestion(
          'ai_song',
          `online:${title.toLowerCase()}`,
          `${title}${artist !== '' ? ` — ${artist}` : ''} (online suggestion)`,
          this.aiConfidence(item.confidence),
          slide,
        ),
      );
      added += 1;
    }
    out.sort((a, b) => b.confidence - a.confidence);
    return added > 0
      ? { data: out.slice(0, limit), source: 'online' }
      : { data: out.slice(0, limit), source: 'local', fallbackReason: 'bad_response' };
  }

  // ---------------------------------------------------------- lyric cleanup

  /**
   * Clean pasted lyrics into labelled slides. Online, the AI may fix line
   * breaks, casing and section labels, but its output is discarded if it
   * changes the words. Offline (or on rejection), a local formatter is used.
   */
  async cleanupLyrics(rawText: string, options: CleanupOptions = {}): Promise<AiResult<SlideItem[]>> {
    const maxLines = options.maxLinesPerSlide ?? 4;
    const idPrefix = `cleanup:${(options.title ?? 'song').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const localSlides = (): SlideItem[] => sectionsToSlides(idPrefix, parseSongText(rawText), maxLines);

    if (rawText.trim() === '') return { data: [], source: 'local', fallbackReason: 'empty_input' };

    const reply = await this.ask(
      'Reformat these song lyrics into sections. Do NOT add, remove, translate or reword any words; only fix line ' +
        'breaks, capitalisation, obvious typos, and label sections (Verse 1, Chorus, Bridge...).\n' +
        'Return {"sections":[{"name":string,"lines":[string]}]}.\n' +
        `Lyrics:\n${rawText.slice(0, 8000)}`,
    );
    if (!reply.ok) return { data: localSlides(), source: 'local', fallbackReason: reply.reason };

    const parsed = extractJson(reply.text);
    const rawSections = isRecord(parsed) && Array.isArray(parsed.sections) ? parsed.sections : null;
    const sections: SongSection[] = [];
    for (const s of rawSections ?? []) {
      if (!isRecord(s) || !Array.isArray(s.lines)) continue;
      const lines = s.lines.map((l) => cleanText(l, 200)).filter((l) => l !== '');
      if (lines.length > 0) sections.push({ name: cleanText(s.name, 40) || 'Verse', lines });
    }
    const aiText = sections.flatMap((s) => s.lines).join(' ');
    if (sections.length === 0 || !preservesWords(rawText, aiText)) {
      return { data: localSlides(), source: 'local', fallbackReason: 'bad_response' };
    }
    return { data: sectionsToSlides(idPrefix, sections, maxLines), source: 'online' };
  }

  // -------------------------------------------------------- translation pairing

  /**
   * Pair lyric slides with the other language (English <-> Kiswahili).
   * Order of preference: a locally paired song (offline, authoritative), then
   * the AI online, else the slides unchanged. Scripture and blank slides are
   * never machine-translated; use BibleStore.refToSlides({ bilingual: true }).
   */
  async pairTranslation(slides: readonly SlideItem[], options: PairOptions = {}): Promise<AiResult<SlideItem[]>> {
    const style = options.style ?? 'inline';
    const lyric = slides.filter((s) => s.kind === 'lyric' && s.lines.length > 0);
    const unchanged = (reason: FallbackReason): AiResult<SlideItem[]> => ({
      data: slides.map((s) => ({ ...s, lines: s.lines.slice() })),
      source: 'local',
      fallbackReason: reason,
    });
    if (lyric.length === 0) return unchanged('empty_input');

    const source = detectLanguage(lyric.flatMap((s) => s.lines).join(' '));
    const target: AiLanguage = options.targetLanguage ?? (source === 'sw' ? 'en' : 'sw');

    const local = await this.pairFromLocalSong(slides, lyric, target, style);
    if (local !== null) return { data: local, source: 'local' };

    const payload = lyric.map((s) => ({ id: s.id, lines: s.lines }));
    const reply = await this.ask(
      `Translate each line into ${target === 'sw' ? 'Kiswahili' : 'English'}, keeping a natural worship register. ` +
        'Keep exactly one translated line per original line, in order.\n' +
        'Return {"slides":[{"id":string,"translations":[string]}]}.\n' +
        `Input: ${JSON.stringify(payload)}`,
    );
    if (!reply.ok) return unchanged(reply.reason);

    const parsed = extractJson(reply.text);
    const list = isRecord(parsed) && Array.isArray(parsed.slides) ? parsed.slides : null;
    if (list === null) return unchanged('bad_response');

    const byId = new Map<string, string[]>();
    for (const item of list) {
      if (!isRecord(item) || typeof item.id !== 'string' || !Array.isArray(item.translations)) continue;
      byId.set(item.id, item.translations.map((t) => cleanText(t, 200)));
    }
    const result: SlideItem[] = [];
    for (const s of slides) {
      if (!lyric.includes(s)) {
        result.push({ ...s, lines: s.lines.slice() });
        continue;
      }
      const trans = byId.get(s.id);
      if (trans === undefined || trans.length !== s.lines.length || trans.some((t) => t === '')) {
        return unchanged('bad_response');
      }
      result.push({ ...s, id: `${s.id}+${target}`, lines: combineLines(s.lines, trans, style) });
    }
    return { data: result, source: 'online' };
  }

  private async pairFromLocalSong(
    slides: readonly SlideItem[],
    lyric: SlideItem[],
    target: AiLanguage,
    style: 'inline' | 'stack',
  ): Promise<SlideItem[] | null> {
    const first = lyric.find((s) => s.id.startsWith('song:'));
    if (first === undefined) return null;
    const song = await this.store.getSong(first.id.split(':')[1] ?? '');
    if (!song || song.pairedSongId === undefined) return null;
    const paired = await this.store.getSong(song.pairedSongId);
    if (!paired) return null;
    const pairedSlides = songToSlides(paired).filter((s) => s.lines.length > 0);
    if (pairedSlides.length !== lyric.length) return null;

    const result: SlideItem[] = [];
    let i = 0;
    for (const s of slides) {
      if (!lyric.includes(s)) {
        result.push({ ...s, lines: s.lines.slice() });
        continue;
      }
      result.push({ ...s, id: `${s.id}+${target}`, lines: combineLines(s.lines, pairedSlides[i].lines, style) });
      i += 1;
    }
    return result;
  }

  // ------------------------------------------------------ Bible topic ideas

  /**
   * Suggest verses for a topic. Online, the AI proposes references and each is
   * resolved against local Bible text (references with no local text are
   * dropped). Offline, a local keyword search over installed Bibles is used.
   */
  async suggestBibleTopic(topic: string, options: TopicOptions = {}): Promise<AiResult<SuggestionItem[]>> {
    const limit = Math.max(1, options.limit ?? 5);
    const q = topic.trim();
    if (q === '') return { data: [], source: 'local', fallbackReason: 'empty_input' };

    const local = await this.localTopicSuggestions(q, options, limit);
    const reply = await this.ask(
      `Suggest up to ${limit} Bible references about: ${JSON.stringify(q)}. ` +
        'Return {"references":[{"ref":"John 3:16","reason":string (max 12 words),"confidence":number 0-1}]}. ' +
        'References only; do not quote verse text.',
    );
    if (!reply.ok) return { data: local, source: 'local', fallbackReason: reply.reason };

    const parsed = extractJson(reply.text);
    const refs = isRecord(parsed) && Array.isArray(parsed.references) ? parsed.references : null;
    if (refs === null) return { data: local, source: 'local', fallbackReason: 'bad_response' };

    const out = new Map<string, SuggestionItem>();
    for (const item of refs) {
      if (!isRecord(item)) continue;
      const citation = findCitations(cleanText(item.ref, 60))[0];
      if (citation === undefined) continue;
      const slides = await this.store.refToSlides(citation.ref, {
        translationId: options.translationId,
        bilingual: options.bilingual,
        maxVersesPerSlide: 4,
        maxCharsPerSlide: 420,
      });
      if (slides.length === 0) continue;
      const reason = cleanText(item.reason, 80);
      const id = `bible_topic:${refKey(citation.ref)}`;
      out.set(
        id,
        suggestion(
          'bible_topic',
          refKey(citation.ref),
          `${formatRef(citation.ref)}${reason !== '' ? ` — ${reason}` : ''}`,
          Math.min(this.aiConfidence(item.confidence), citation.confidence),
          slides[0],
        ),
      );
    }
    if (out.size === 0) return { data: local, source: 'local', fallbackReason: 'unresolved' };
    for (const s of local) if (!out.has(s.id)) out.set(s.id, s);
    const merged = Array.from(out.values())
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, limit);
    return { data: merged, source: 'online' };
  }

  private async localTopicSuggestions(topic: string, options: TopicOptions, limit: number): Promise<SuggestionItem[]> {
    const hits = await this.store.searchVerses(topic, { translationId: options.translationId, limit });
    const out: SuggestionItem[] = [];
    for (const hit of hits) {
      const slides = await this.store.refToSlides(hit.ref, {
        translationId: hit.translationId,
        bilingual: options.bilingual,
      });
      if (slides.length === 0) continue;
      out.push(
        suggestion(
          'bible_topic',
          refKey(hit.ref),
          `${formatRef(hit.ref)} (keyword match)`,
          0.25 + 0.35 * hit.score,
          slides[0],
        ),
      );
    }
    return out;
  }
}

function combineLines(original: readonly string[], translated: readonly string[], style: 'inline' | 'stack'): string[] {
  if (style === 'stack') return [...original, ...translated];
  const out: string[] = [];
  const n = Math.max(original.length, translated.length);
  for (let i = 0; i < n; i += 1) {
    const o = original[i];
    const t = translated[i];
    if (o !== undefined && t !== undefined) out.push(`${o} // ${t}`);
    else if (o !== undefined) out.push(o);
    else if (t !== undefined) out.push(t);
  }
  return out;
}
