/**
 * Spoken Bible references -> structured references ("John chapter three verse sixteen", "Yohana mlango wa tatu mstari wa kumi na sita").
 * Pure functions: no DOM, no Electron. Used in the worker, on the main thread (fallback) and in the tests.
 *
 * Idea taken from the Rhema project's "direct reference" strategy (book-name matching first, then chapter/verse
 * patterns after it, a confidence for how exact the reference was, a floor below which detections are dropped).
 * Nothing is copied from its code: this is a separate TypeScript implementation for English and Kiswahili.
 */
import { CHAPTER_COUNT, bookEnglish, matchBook, tokenize } from './books';
import { isNumberWord, parseNumber } from './numbers';
import type { VerseRefData } from './types';

const CHAPTER_WORDS = new Set(['chapter', 'chapters', 'mlango', 'sura', 'ch']);
const VERSE_WORDS = new Set(['verse', 'verses', 'versus', 'vs', 'v', 'mstari', 'mistari', 'aya', 'mst']);
const CONNECT = new Set(['wa', 'ya', 'of', 'la', 'cha']);
const RANGE_WORDS = new Set(['to', 'through', 'thru', 'until', 'till', 'mpaka', 'hadi', 'hata', '-']);
const AND_WORDS = new Set(['and', 'na']);

export interface SpokenRef extends VerseRefData {
  confidence: number;
  /** token positions in the tokenised text (end is exclusive) */
  from: number;
  to: number;
  fuzzyBook: boolean;
  lang: 'en' | 'sw';
}

/** maxVerse(book, chapter) -> number of verses, or 0 when unknown. Optional: lets the parser drop impossible references. */
export type VerseCounter = (book: string, chapter: number) => number;

export interface ParseOptions {
  counts?: VerseCounter;
}

export function canonicalLabel(ref: VerseRefData): string {
  const name = bookEnglish(ref.book);
  if (ref.verseStart === null) return `${name} ${ref.chapter}`;
  const tail = ref.verseEnd !== null && ref.verseEnd > ref.verseStart ? `-${ref.verseEnd}` : '';
  return `${name} ${ref.chapter}:${ref.verseStart}${tail}`;
}

function skipConnectors(t: string[], p: number): number {
  while (p < t.length && CONNECT.has(t[p])) p++;
  return p;
}

interface Tail {
  chapter: number;
  verseStart: number | null;
  verseEnd: number | null;
  end: number;
  sawChapterWord: boolean;
  sawVerseMarker: boolean;
}

function parseTail(t: string[], start: number, book: string): Tail | null {
  const single = CHAPTER_COUNT[book] === 1;
  let p = start;
  let sawChapterWord = false;
  let sawVerseMarker = false;

  if (CHAPTER_WORDS.has(t[p])) {
    sawChapterWord = true;
    p = skipConnectors(t, p + 1);
  }

  let chapter: number;
  if (single && VERSE_WORDS.has(t[p])) {
    chapter = 1; // "Jude verse 3"
  } else {
    const ch = parseNumber(t, p, { hundredStyle: book === 'PSA' });
    if (!ch) return null;
    chapter = ch.value;
    p = ch.end;
  }

  let verseStart: number | null = null;
  let verseEnd: number | null = null;

  const readVerse = (at: number): number => {
    const v = parseNumber(t, at, { hundredStyle: book === 'PSA' && chapter === 119 });
    if (!v) return at;
    verseStart = v.value;
    return v.end;
  };

  if (t[p] === ':') {
    sawVerseMarker = true;
    p = readVerse(p + 1);
  } else {
    let q = p;
    if (AND_WORDS.has(t[q]) && VERSE_WORDS.has(t[q + 1])) q++;
    q = skipConnectors(t, q);
    if (VERSE_WORDS.has(t[q])) {
      sawVerseMarker = true;
      const after = skipConnectors(t, q + 1);
      const next = readVerse(after);
      if (next !== after) p = next;
    } else if (isNumberWord(t[p]) && !sawChapterWord) {
      const next = readVerse(p); // "John 3 16"
      if (next !== p) p = next;
    }
  }

  // "Jude 3" means verse 3 of the only chapter
  if (single && verseStart === null && chapter > 1) {
    verseStart = chapter;
    chapter = 1;
  }

  if (verseStart !== null) {
    let q = p;
    if (RANGE_WORDS.has(t[q])) {
      q = skipConnectors(t, q + 1);
      if (VERSE_WORDS.has(t[q])) q = skipConnectors(t, q + 1);
      const e = parseNumber(t, q, { hundredStyle: book === 'PSA' && chapter === 119 });
      if (e && e.value > verseStart) {
        verseEnd = e.value;
        p = e.end;
      }
    } else if (AND_WORDS.has(t[q])) {
      let r = q + 1;
      if (VERSE_WORDS.has(t[r])) r = skipConnectors(t, r + 1);
      const e = parseNumber(t, r);
      if (e && e.value === verseStart + 1) {
        verseEnd = e.value;
        p = e.end;
      }
    }
  }
  return { chapter, verseStart, verseEnd, end: p, sawChapterWord, sawVerseMarker };
}

/** Finds every Bible reference in `text`, in the order spoken. */
export function parseSpokenReferences(text: string, opts: ParseOptions = {}): SpokenRef[] {
  const t = tokenize(text);
  const found: SpokenRef[] = [];
  let i = 0;
  while (i < t.length) {
    const book = matchBook(t, i);
    if (!book) {
      i++;
      continue;
    }
    const tail = parseTail(t, book.end, book.id);
    if (!tail) {
      i = book.end;
      continue;
    }
    const maxCh = CHAPTER_COUNT[book.id] ?? 0;
    let ok = tail.chapter >= 1 && tail.chapter <= maxCh;
    if (ok && tail.verseStart !== null) {
      ok = tail.verseStart >= 1;
      const max = opts.counts ? opts.counts(book.id, tail.chapter) : 0;
      if (ok && max > 0 && (tail.verseStart > max || (tail.verseEnd !== null && tail.verseEnd > max))) ok = false;
    }
    if (!ok) {
      i = book.end;
      continue;
    }
    let confidence: number;
    if (tail.verseStart === null) confidence = tail.sawChapterWord ? 0.62 : 0.5;
    else if (tail.sawVerseMarker || tail.sawChapterWord) confidence = tail.verseEnd !== null ? 0.95 : 0.96;
    else confidence = 0.88; // bare numbers: "John three sixteen"
    if (book.fuzzy) confidence *= 0.9;
    found.push({
      book: book.id,
      chapter: tail.chapter,
      verseStart: tail.verseStart,
      verseEnd: tail.verseEnd,
      confidence: Math.round(confidence * 100) / 100,
      from: i,
      to: tail.end,
      fuzzyBook: book.fuzzy,
      lang: book.lang,
    });
    i = Math.max(tail.end, book.end);
  }
  return found;
}
