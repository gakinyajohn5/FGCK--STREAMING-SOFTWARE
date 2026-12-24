/**
 * Direct reference strategy: finds "John 3:16", "Yohana mlango wa tatu mstari wa kumi na sita", "second Corinthians five seventeen",
 * "Psalm twenty three", "Romans chapter 8 verses 1 to 5" in a sentence.
 */
import { chapterCount, verseCount } from './bible';
import {
  AMBIGUOUS_BOOKS, matchBookExact, matchBookFuzzy, ONE_CHAPTER_BOOKS, type BookMatch,
} from './books';
import { isNumberWord, parseNumberAt } from './numbers';
import { fold } from './text';
import type { BibleIndex, VerseRef } from './types';

export interface DirectHit {
  ref: VerseRef;
  /** true when only a chapter was said ("Romans 8"): the caller starts reading mode. */
  chapterOnly: boolean;
  /** 0..1 before weighting. */
  confidence: number;
  /** Token range [start, end) of the sentence that the reference used. */
  start: number;
  end: number;
  heard: string;
}

/** Tokens: words, numbers ("3", "1st"), ":" and range dashes. "twenty-three" becomes two words; "3.16" and "3,16" become 3:16. */
export function tokenize(sentence: string): string[] {
  const s = fold(sentence)
    .replace(/[’'`]/g, '')
    .replace(/(?<=[a-z])-(?=[a-z])/g, ' ')
    .replace(/(\d)[.,](\d)/g, '$1:$2')
    .replace(/(\d)\s*[–—]\s*(\d)/g, '$1 - $2');
  return s.match(/\d+(?:st|nd|rd)?|[a-z]+|[:\-–—]/g) ?? [];
}

const ORD_PREFIX: Record<string, number> = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, '1': 1, '2': 2, '3': 3 };
const SW_ORD_SUFFIX: Record<string, number> = { kwanza: 1, pili: 2, tatu: 3 };
const CHAPTER_CUES = new Set(['chapter', 'chapters', 'mlango', 'sura']);
const VERSE_CUES = new Set(['verse', 'verses', 'versus', 'vs', 'mstari', 'mistari', 'aya']);
const FILLERS = new Set(['wa', 'ya', 'number', 'no']);
const RANGE = new Set(['to', 'through', 'thru', 'until', 'hadi', 'mpaka', '-', '–', '—']);
const LEAD_IN = new Set(['turn', 'open', 'read', 'reading', 'go', 'look', 'at', 'to', 'in', 'tufungue', 'fungua', 'soma', 'twende', 'tusome', 'ona', 'kutoka']);

interface Spec {
  chapter: number;
  verse?: number;
  verseEnd?: number;
  end: number;
  chapterDigits: boolean;
  chapterCue: boolean;
  colon: boolean;
  bareSecond: boolean;
}

/** After the book name: "chapter 3 verse 16", "3:16-18", "three sixteen", "mlango wa tatu mstari wa kumi na sita". */
function parseSpec(tokens: string[], k: number): Spec | null {
  let chapterCue = false;
  let skipped = 0;
  while (k < tokens.length && skipped < 4 && (CHAPTER_CUES.has(tokens[k]) || FILLERS.has(tokens[k]))) {
    if (CHAPTER_CUES.has(tokens[k])) chapterCue = true;
    k++;
    skipped++;
  }
  const n1 = parseNumberAt(tokens, k);
  if (!n1 || n1.value < 1) return null;
  const spec: Spec = { chapter: n1.value, end: k + n1.len, chapterDigits: n1.digits, chapterCue, colon: false, bareSecond: false };
  k += n1.len;

  let verseAt = -1;
  if (tokens[k] === ':' && /^\d/.test(tokens[k + 1] ?? '')) {
    spec.colon = true;
    verseAt = k + 1;
  } else if (VERSE_CUES.has(tokens[k] ?? '')) {
    verseAt = k + 1;
    while (FILLERS.has(tokens[verseAt] ?? '')) verseAt++;
  } else if (isNumberWord(tokens[k] ?? '') || /^\d{1,3}$/.test(tokens[k] ?? '')) {
    // "John three sixteen": a second number straight after the chapter. Not when a Swahili ordinal belongs to a following word.
    verseAt = k;
    spec.bareSecond = true;
  }
  if (verseAt < 0) return spec;
  const n2 = parseNumberAt(tokens, verseAt);
  if (!n2 || n2.value < 1) return spec;
  spec.verse = n2.value;
  spec.end = verseAt + n2.len;
  k = spec.end;
  if (RANGE.has(tokens[k] ?? '')) {
    let at = k + 1;
    if (VERSE_CUES.has(tokens[at] ?? '')) at++;
    while (FILLERS.has(tokens[at] ?? '')) at++;
    const n3 = parseNumberAt(tokens, at);
    if (n3 && n3.value > n2.value) {
      spec.verseEnd = n3.value;
      spec.end = at + n3.len;
    }
  }
  return spec;
}

function leadIn(tokens: string[], i: number): boolean {
  for (let j = Math.max(0, i - 4); j < i; j++) if (LEAD_IN.has(tokens[j])) return true;
  return false;
}

function resolveBook(m: BookMatch, ord: number, tokens: string[], after: number): { book: string; end: number } | null {
  const e = m.entry;
  if (ord) return e.ord[ord] ? { book: e.ord[ord], end: after } : null;
  // Kiswahili: "Wakorintho wa kwanza", "Yohana wa pili"
  if (tokens[after] === 'wa' && SW_ORD_SUFFIX[tokens[after + 1] ?? ''] && Object.keys(e.ord).length > 0) {
    const n = SW_ORD_SUFFIX[tokens[after + 1]];
    if (e.ord[n]) return { book: e.ord[n], end: after + 2 };
  }
  return e.plain ? { book: e.plain, end: after } : null;
}

/** Fixes "Psalm one nineteen" (said for Psalm 119) when 1:19 does not exist. */
function psalmFix(bible: BibleIndex, spec: Spec): void {
  if (spec.verse === undefined || spec.chapter !== 1 || spec.verseEnd !== undefined) return;
  if (verseCount(bible, 'PSA', 1) >= spec.verse) return;
  const ch = 100 + spec.verse;
  if (ch <= 150 && chapterCount(bible, 'PSA') >= ch) {
    spec.chapter = ch;
    spec.verse = undefined;
  }
}

function attempt(tokens: string[], start: number, nameAt: number, ord: number, bible: BibleIndex): DirectHit | null {
  let m: BookMatch | null = matchBookExact(tokens, nameAt);
  const misheard = m ? undefined : MISHEARD[tokens[nameAt] ?? ''];
  if (misheard && parseSpec(tokens, nameAt + 1)?.verse !== undefined) {
    const found = matchBookExact([misheard], 0);
    if (found) m = { ...found, dist: 1 };
  }
  if (!m) {
    const word = tokens[nameAt];
    // Mishearing is only tried where a chapter number follows, so ordinary words never turn into books.
    if (word && /^[a-z]{5,}$/.test(word) && parseSpec(tokens, nameAt + 1)) m = matchBookFuzzy(word);
  }
  if (!m) return null;
  const rb = resolveBook(m, ord, tokens, nameAt + m.len);
  if (!rb) return null;
  let spec = parseSpec(tokens, rb.end);
  if (!spec && ONE_CHAPTER_BOOKS.has(rb.book) && VERSE_CUES.has(tokens[rb.end] ?? '')) {
    // "Jude verse 5": one-chapter books have no chapter number
    const n = parseNumberAt(tokens, rb.end + 1);
    if (n) spec = { chapter: 1, verse: n.value, end: rb.end + 1 + n.len, chapterDigits: true, chapterCue: true, colon: true, bareSecond: false };
  }
  if (!spec) return null;

  // Abbreviations ("rom 8") and everyday-word books ("mark one") need more evidence than a spoken name.
  if (m.entry.abbr && !spec.chapterDigits) return null;
  if (AMBIGUOUS_BOOKS.has(rb.book) && m.len < 3 && !(spec.chapterDigits || spec.chapterCue || spec.colon || leadIn(tokens, start))) return null;

  if (rb.book === 'PSA') psalmFix(bible, spec);
  let { chapter, verse } = spec;
  if (ONE_CHAPTER_BOOKS.has(rb.book) && verse === undefined && !spec.chapterCue) {
    verse = chapter;
    chapter = 1;
  }
  if (chapter < 1 || chapter > chapterCount(bible, rb.book)) return null;
  const vc = verseCount(bible, rb.book, chapter);
  if (verse !== undefined && (verse > vc || verse < 1)) return null;
  let verseEnd = spec.verseEnd;
  if (verseEnd !== undefined) {
    if (verseEnd > vc) verseEnd = vc;
    if (verseEnd <= (verse ?? 1)) verseEnd = undefined;
    if (verseEnd !== undefined && verseEnd - (verse ?? 1) > 11) verseEnd = (verse ?? 1) + 11;
  }

  let confidence = 0.95;
  if (m.dist === 1) confidence -= 0.05;
  if (m.dist >= 2) confidence -= 0.1;
  if (spec.bareSecond) confidence -= 0.1;
  if (verse === undefined) confidence = Math.min(confidence, 0.85);
  if (AMBIGUOUS_BOOKS.has(rb.book) && m.len < 3 && !(spec.chapterDigits || spec.chapterCue || spec.colon)) confidence -= 0.15;

  const ref: VerseRef = { book: rb.book, chapter, verse: verse ?? 1 };
  if (verseEnd !== undefined) ref.verseEnd = verseEnd;
  return { ref, chapterOnly: verse === undefined, confidence, start, end: spec.end, heard: tokens.slice(start, spec.end).join(' ') };
}

/** A book name at the end of the last sentence, its chapter at the start of this one. */
export function parseSplit(previous: string, sentence: string, bible: BibleIndex): DirectHit | null {
  const next = tokenize(sentence);
  if (!CHAPTER_CUES.has(next[0] ?? '')) return null;
  const prev = tokenize(previous).slice(-6);
  const hits = parseDirect([...prev, ...next].join(' '), bible);
  return hits.find((h) => h.start < prev.length && h.end > prev.length && !h.chapterOnly) ?? null;
}

/** Common mishearings. Only trusted when a chapter AND a verse follow. */
const MISHEARD: Record<string, string> = { jon: 'john', romance: 'romans', romains: 'romans' };

/** All references in one sentence, left to right, no overlaps. */
export function parseDirect(sentence: string, bible: BibleIndex): DirectHit[] {
  const tokens = tokenize(sentence);
  const hits: DirectHit[] = [];
  let i = 0;
  while (i < tokens.length) {
    let hit: DirectHit | null = null;
    const ord = ORD_PREFIX[tokens[i]];
    if (ord && tokens[i + 1] !== undefined) hit = attempt(tokens, i, i + 1, ord, bible);
    if (!hit) hit = attempt(tokens, i, i, 0, bible);
    if (hit) {
      hits.push(hit);
      i = hit.end;
    } else i++;
  }
  return hits;
}
