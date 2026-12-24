/**
 * The detector: heard words in, ranked suggestions (max 3) out. Never shows anything by itself.
 * Keeps a short rolling window of what was said so a reference split across two sentences
 * ("John chapter three." ... "Verse sixteen.") is still found, and remembers what it already suggested so the
 * same verse does not pop up again and again while the preacher keeps talking.
 *
 * Idea from the Rhema project: sentence buffering, "direct reference" and "quotation" strategies merged into one
 * ranked list, a confidence floor and a cooldown. Independent implementation.
 */
import { bookEnglish } from './books';
import { canonicalLabel, parseSpokenReferences } from './refParser';
import type { FromDetector, PackData, Suggestion, ToDetector, VerseRefData } from './types';
import { VerseIndex, words } from './verseMatcher';

export interface DetectorOptions {
  /** suggestions below this confidence are dropped (0..1) */
  threshold: number;
  /** the same verse is not suggested again for this long */
  cooldownMs: number;
  /** words kept for reference parsing */
  tailWords: number;
  /** words used for quote matching */
  quoteWords: number;
}

export const DEFAULT_OPTIONS: DetectorOptions = { threshold: 0.6, cooldownMs: 30_000, tailWords: 120, quoteWords: 40 };

const refKey = (r: VerseRefData): string => canonicalLabel(r);

export class Detector {
  private index: VerseIndex | null = null;
  private opts: DetectorOptions;
  /** finished sentences, as words, with an absolute counter so "consumed" marks survive trimming */
  private tail: string[] = [];
  private dropped = 0;
  private refFrom = 0;
  private quoteFrom = 0;
  private readonly shown = new Map<string, { at: number; id: string; chapterOnly: boolean }>();
  private counter = 0;

  constructor(opts: Partial<DetectorOptions> = {}) {
    this.opts = { ...DEFAULT_OPTIONS, ...opts };
  }

  setIndex(index: VerseIndex | null): void {
    this.index = index;
  }
  setThreshold(v: number): void {
    this.opts.threshold = Math.min(0.95, Math.max(0.3, v));
  }
  reset(): void {
    this.tail = [];
    this.dropped = 0;
    this.refFrom = 0;
    this.quoteFrom = 0;
    this.shown.clear();
  }

  private end(): number {
    return this.dropped + this.tail.length;
  }

  /**
   * Feed one piece of recognised speech. `final` = the engine is sure about it; partial text is looked at too
   * (so a card can appear while the sentence is still being said) but is not remembered.
   */
  feed(text: string, final: boolean, now: number = Date.now()): Suggestion[] {
    const fresh = words(text);
    if (fresh.length === 0) return [];
    const window = [...this.tail, ...fresh];
    const base = this.dropped;
    const out: Suggestion[] = [];

    // --- spoken references (only the part that was not consumed by an earlier card)
    const refStart = Math.max(0, this.refFrom - base);
    const refText = window.slice(refStart).join(' ');
    // Partial text can still change ("verse one" may become "verse sixteen"), so references wait for the final text.
    const refs = final ? parseSpokenReferences(refText, { counts: this.index ? this.index.maxVerse : undefined }) : [];
    let advance = -1;
    for (const r of refs) {
      if (r.confidence < this.opts.threshold) continue;
      const ref: VerseRefData = { book: r.book, chapter: r.chapter, verseStart: r.verseStart, verseEnd: r.verseEnd };
      const s = this.make('reference', ref, r.confidence, window.slice(refStart).slice(Math.max(0, r.from - 2), r.to + 1).join(' '), now);
      if (s) out.push(s);
      if (r.verseStart !== null) advance = Math.max(advance, base + refStart + r.to);
    }
    if (final && advance >= 0) this.refFrom = Math.max(this.refFrom, advance);

    // --- quoted text with no reference
    if (this.index && out.length === 0) {
      const qStart = Math.max(0, this.quoteFrom - base, window.length - this.opts.quoteWords);
      const heard = window.slice(qStart).join(' ');
      // While a sentence is still being said only a very sure quote may show a card.
      const hits = this.index.match(heard, { minConfidence: final ? this.opts.threshold : Math.max(0.8, this.opts.threshold) });
      for (const h of hits) {
        const s = this.make('quote', h.ref, h.confidence, h.heard, now, h.text);
        // The best match was suggested a moment ago: do not offer its weaker look-alikes instead.
        if (!s && out.length === 0) break;
        if (s) out.push(s);
      }
      if (final && out.length > 0) this.quoteFrom = base + window.length;
    }

    if (final) {
      this.tail = window;
      if (this.tail.length > this.opts.tailWords) {
        const cut = this.tail.length - this.opts.tailWords;
        this.tail = this.tail.slice(cut);
        this.dropped += cut;
      }
    }
    out.sort((a, b) => b.confidence - a.confidence);
    return out.slice(0, 3);
  }

  private make(kind: Suggestion['kind'], ref: VerseRefData, confidence: number, heard: string, now: number, text?: string): Suggestion | null {
    const key = refKey(ref);
    const seen = this.shown.get(key);
    if (seen && now - seen.at < this.opts.cooldownMs) return null;
    // "John 3" was shown and now "John 3:16" arrives: the new card replaces the old one
    let supersedes: string | undefined;
    if (ref.verseStart !== null) {
      for (const [k, v] of this.shown) {
        if (v.chapterOnly && k === `${bookEnglish(ref.book)} ${ref.chapter}` && now - v.at < this.opts.cooldownMs) supersedes = v.id;
      }
    }
    const id = `v${++this.counter}-${now.toString(36)}`;
    this.shown.set(key, { at: now, id, chapterOnly: ref.verseStart === null });
    let preview = text ?? '';
    if (!preview && this.index) preview = this.index.verseText(ref.book, ref.chapter, ref.verseStart ?? 1).text;
    return {
      id,
      kind,
      ref,
      label: key,
      confidence,
      heard: heard.slice(0, 160),
      preview: preview.slice(0, 220),
      at: now,
      ...(supersedes ? { supersedes } : {}),
    };
  }
}

/** Message wrapper: the same code runs in the worker and (fallback) on the main thread. */
export class DetectionHost {
  private readonly detector = new Detector();
  constructor(private readonly post: (m: FromDetector) => void) {}

  handle(m: ToDetector): void {
    try {
      switch (m.type) {
        case 'init': {
          if (m.threshold !== undefined) this.detector.setThreshold(m.threshold);
          const packs: PackData[] = m.packs.filter((p) => p && p.info && p.books);
          const index = new VerseIndex(packs);
          this.detector.setIndex(index);
          this.post({ type: 'ready', verses: index.verseCount, packs: index.packIds });
          break;
        }
        case 'text': {
          const s = this.detector.feed(m.text, m.final);
          if (s.length > 0) this.post({ type: 'suggest', suggestions: s });
          break;
        }
        case 'threshold':
          this.detector.setThreshold(m.value);
          break;
        case 'reset':
          this.detector.reset();
          break;
      }
    } catch (err) {
      this.post({ type: 'error', message: err instanceof Error ? err.message : 'detector failed' });
    }
  }
}
