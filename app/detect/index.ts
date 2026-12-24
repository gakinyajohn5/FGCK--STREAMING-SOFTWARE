/**
 * Verse detection brain. AI 4 turns the microphone into text and calls `detector.push(text, final)`; this module finds verses in
 * that text and calls the listeners. It never shows anything: the Detections panel suggests, the operator clicks.
 *
 * Strategies: direct reference ("John 3:16"), quotation (the words of a verse), reading mode (lock to a chapter, voice commands).
 * See merger.ts for how they are combined.
 */
import { rangeText } from './bible';
import { parseDirect, parseSplit, tokenize } from './direct';
import { Merger, type Candidate } from './merger';
import { applyCommand, parseCommand } from './reading';
import { QuotationIndex } from './quotation';
import { SentenceBuffer } from './sentences';
import { parseTranslationRequest } from './translation';
import type { BibleIndex, Detection, Detector, DetectorOptions, ReadingState, TranslationInfo } from './types';

export { bookLabel } from './books';
export type {
  BibleIndex, Detection, Detector, DetectorOptions, ReadingState, Strategy, TranslationInfo, VerseRef,
} from './types';

const DEFAULT_THRESHOLD = 0.6;
const HEARD_MAX = 200;

interface Loaded {
  bible: BibleIndex;
  quote: QuotationIndex;
}

export function createDetector(opts: DetectorOptions): Detector {
  const now = opts.now ?? ((): number => Date.now());
  const merger = new Merger(now);
  const buffer = new SentenceBuffer();
  const listeners = new Set<(d: Detection) => void>();
  const translationListeners = new Set<(id: string) => void>();
  const readingListeners = new Set<(s: ReadingState | null) => void>();
  const loaded = new Map<string, Promise<Loaded>>();
  const knownLoaded = new Map<string, TranslationInfo>();
  let threshold = DEFAULT_THRESHOLD;
  let translation: string | undefined;
  let lock: ReadingState | null = null;
  let counter = 0;
  let chain: Promise<void> = Promise.resolve();
  const recent: Array<{ text: string; at: number }> = [];

  const emitReading = (): void => readingListeners.forEach((cb) => safe(() => cb(lock ? { ...lock } : null)));
  const setLock = (next: ReadingState | null): void => {
    const same = lock && next && lock.book === next.book && lock.chapter === next.chapter && lock.verse === next.verse;
    lock = next;
    if (!same) emitReading();
  };

  function load(): Promise<Loaded> {
    const key = translation ?? '';
    let p = loaded.get(key);
    if (!p) {
      p = opts.loadBible(translation).then((bible) => {
        knownLoaded.set(bible.info.id, { id: bible.info.id, name: bible.info.name });
        return { bible, quote: new QuotationIndex(bible) };
      });
      p.catch(() => loaded.delete(key)); // try again on the next sentence
      loaded.set(key, p);
    }
    return p;
  }

  const translations = (): TranslationInfo[] => {
    const listed = opts.listTranslations?.() ?? [];
    const ids = new Set(listed.map((t) => t.id));
    return [...listed, ...[...knownLoaded.values()].filter((t) => !ids.has(t.id))];
  };

  function candidatesFor(sentence: string, { bible, quote }: Loaded): Candidate[] {
    const heard = sentence.length > HEARD_MAX ? `${sentence.slice(0, HEARD_MAX)}…` : sentence;
    const t = now();

    // Voice commands only exist inside reading mode.
    if (lock) {
      const cmd = parseCommand(sentence);
      if (cmd?.kind === 'stop') {
        setLock(null);
        return [];
      }
      if (cmd) {
        const to = applyCommand(cmd, lock, bible);
        if (to) {
          setLock(to);
          return [{ ref: { book: to.book, chapter: to.chapter, verse: to.verse }, strategy: 'reading', confidence: 0.9, heard, explicit: true }];
        }
        return [];
      }
    }

    // "read in NIV"
    const asked = parseTranslationRequest(sentence, translations());
    if (asked) {
      translation = asked;
      translationListeners.forEach((cb) => safe(() => cb(asked)));
      return [];
    }

    const out: Candidate[] = [];
    let hits = parseDirect(sentence, bible);
    const before = recent[recent.length - 1];
    // "Turn to John" ... "chapter three verse sixteen": said in two breaths.
    if (!hits.length && before && t - before.at < 15_000) {
      const split = parseSplit(before.text, sentence, bible);
      if (split) {
        setLock(null);
        out.push({ ref: split.ref, strategy: 'direct', confidence: split.confidence - 0.05, heard: split.heard });
        recent.push({ text: '', at: t });
        return out;
      }
    }
    const used = new Set<number>();
    for (const h of hits) {
      for (let i = h.start; i < h.end; i++) used.add(i);
      if (h.chapterOnly) {
        // "let's turn to Romans 8": lock to the chapter, suggest its first verse
        setLock({ book: h.ref.book, chapter: h.ref.chapter, verse: 1 });
        out.push({ ref: h.ref, strategy: 'reading', confidence: Math.min(h.confidence, 0.85), heard: h.heard });
      } else {
        if (lock) setLock(null); // a new reference ends reading mode
        out.push({ ref: h.ref, strategy: 'direct', confidence: h.confidence, heard: h.heard });
      }
    }

    // Words of the sentence that are not part of a reference
    const rest = hits.length ? tokenize(sentence).filter((_w, i) => !used.has(i)).join(' ') : sentence;
    const context = recent.filter((r) => t - r.at < 15_000).slice(-1).map((r) => r.text);
    const windowText = [...context, rest].join(' ');
    if (lock) {
      const hit = quote.searchChapter(rest, lock.book, lock.chapter);
      if (hit && hit.confidence >= 0.5) {
        out.push({ ref: { book: hit.book, chapter: hit.chapter, verse: hit.verse }, strategy: 'reading', confidence: Math.min(1, hit.confidence + 0.1), heard });
      }
    }
    const q = quote.search(rest) ?? (context.length ? quote.search(windowText) : null);
    if (q) out.push({ ref: { book: q.book, chapter: q.chapter, verse: q.verse }, strategy: 'quotation', confidence: q.confidence, heard });
    recent.push({ text: rest, at: t });
    if (recent.length > 4) recent.shift();
    return out;
  }

  async function process(sentences: string[]): Promise<void> {
    if (sentences.length === 0) return;
    let l: Loaded;
    try {
      l = await load();
    } catch {
      return; // the Bible could not be loaded; the next push tries again
    }
    for (const s of sentences) {
      const cands = candidatesFor(s, l);
      for (const e of merger.ingest(cands, threshold)) {
        const r = e.candidate.ref;
        const text = rangeText(l.bible, r.book, r.chapter, r.verse, r.verseEnd);
        if (!text) continue;
        if (e.candidate.strategy === 'reading' && lock && lock.book === r.book && lock.chapter === r.chapter) {
          setLock({ book: r.book, chapter: r.chapter, verse: r.verse }); // follows the reader
        }
        const d: Detection = {
          id: `det-${now()}-${++counter}`,
          ref: { book: r.book, chapter: r.chapter, verse: r.verse, ...(r.verseEnd ? { verseEnd: r.verseEnd } : {}) },
          text,
          translation: l.bible.info.id,
          strategy: e.candidate.strategy,
          confidence: Math.round(e.score * 100) / 100,
          heard: e.candidate.heard,
          at: now(),
        };
        listeners.forEach((cb) => safe(() => cb(d)));
      }
    }
  }

  return {
    push(text: string, final: boolean): void {
      const sentences = buffer.feed(String(text ?? ''), !!final);
      if (sentences.length === 0) return;
      chain = chain.then(() => process(sentences)).catch(() => undefined);
    },
    onDetection(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    setThreshold(n: number): void {
      threshold = Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : DEFAULT_THRESHOLD;
    },
    setTranslation(id: string): void {
      translation = id || undefined;
    },
    reload(): void {
      loaded.clear();
      knownLoaded.clear();
    },
    setLanguage(_l: 'en' | 'sw'): void {
      // Names and number words of both languages are always understood; the language only has to be remembered
      // for the panel. Kept in the contract so a language-specific rule can be added without changing callers.
    },
    reset(): void {
      buffer.reset();
      merger.reset();
      recent.length = 0;
      setLock(null);
    },
    onTranslationRequest(cb) {
      translationListeners.add(cb);
      return () => translationListeners.delete(cb);
    },
    onReading(cb) {
      readingListeners.add(cb);
      return () => readingListeners.delete(cb);
    },
    reading: () => (lock ? { ...lock } : null),
    idle: () => chain,
  };
}

/** One broken listener must not stop the others. */
function safe(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.error('detect: a listener failed', err instanceof Error ? err.message : '');
  }
}
