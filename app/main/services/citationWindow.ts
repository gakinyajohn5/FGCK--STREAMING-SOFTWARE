import { findCitations, formatRef, isValidRef, refKey, type ScriptureRef } from '../../../state/verseParser';

const VERSE_WORDS = '(?:verses?|mstari|mistari|aya|ayat)';

/** Removes punctuation and filler words so "verse number sixteen" reads like "verse sixteen". */
function cleanSpoken(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[“”"]/g, ' ')
    .replace(/[,;!?]+/g, ' ')
    .replace(new RegExp(`\\b(?:and|na|ile)\\s+(${VERSE_WORDS})\\b`, 'gi'), '$1')
    .replace(new RegExp(`\\b(${VERSE_WORDS})\\s+(?:number|namba|nambari)\\s+`, 'gi'), '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Candidate {
  ref: ScriptureRef;
  key: string;
  label: string;
  heard: string;
  confidence: number;
  chapterOnly: boolean;
  language: 'en' | 'sw';
}
export interface CitationWindowOptions {
  windowMs?: number;
  minConfidence?: number;
}

/** Keeps the last few seconds of heard words, so "John chapter 3 ... verse 16" said in two breaths is still found. */
export class CitationWindow {
  private chunks: { at: number; text: string }[] = [];
  private readonly windowMs: number;
  private readonly minConfidence: number;

  constructor(o: CitationWindowOptions = {}) {
    this.windowMs = o.windowMs ?? 15000;
    this.minConfidence = o.minConfidence ?? 0.6;
  }

  /** Add what was just heard. Returns every acceptable reference in the current window, in order. */
  push(text: string, now: number): Candidate[] {
    this.chunks = this.chunks.filter((c) => now - c.at <= this.windowMs);
    const clean = cleanSpoken(text);
    if (clean) this.chunks.push({ at: now, text: clean });
    return this.scan();
  }

  /** Throw the text away (listening off, or a reference was accepted). */
  clear(): void {
    this.chunks = [];
  }

  /** Drop text older than the window, so heard words never stay in memory longer than that. */
  prune(now: number): void {
    this.chunks = this.chunks.filter((c) => now - c.at <= this.windowMs);
  }

  private scan(): Candidate[] {
    const joined = this.chunks.map((c) => c.text).join(' ');
    if (!joined) return [];
    const out: Candidate[] = [];
    for (const c of findCitations(joined)) {
      if (c.confidence < this.minConfidence || !isValidRef(c.ref)) continue;
      const lang = c.language === 'sw' ? 'sw' : 'en';
      out.push({
        ref: c.ref,
        key: refKey(c.ref),
        label: formatRef(c.ref, lang),
        heard: c.matchedText.slice(0, 120),
        confidence: Math.round(c.confidence * 100) / 100,
        chapterOnly: c.ref.verseStart === null,
        language: lang,
      });
    }
    return out;
  }
}

/** The speech engine sometimes "hears" these in silence or noise: they are never verse references. */
export function isHallucination(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (t.length < 2) return true;
  if (/^[\[(].*[\])]$/.test(t)) return true;
  return /^(thank you( so much)?( for watching)?\.?|thanks for watching\.?|asante( kwa kutazama)?\.?|you\.?|bye\.?)$/.test(t);
}
