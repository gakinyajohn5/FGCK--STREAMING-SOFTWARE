/**
 * Book names as people say them, English and Kiswahili. Built from app/data/book-names.json (the same table the
 * rest of the app uses) plus spoken variants ("first John", "Yohana wa kwanza", "Waraka wa kwanza kwa Wakorintho").
 */
import names from '../data/book-names.json';

export interface BookName {
  id: string;
  en: string;
  sw: string;
}
export const BOOK_NAMES: BookName[] = names as BookName[];
const BY_ID = new Map(BOOK_NAMES.map((b) => [b.id, b]));
export const bookEnglish = (id: string): string => BY_ID.get(id)?.en ?? id;

/** Number of chapters per book. Checked against the shipped KJV pack by the tests. */
export const CHAPTER_COUNT: Record<string, number> = {
  GEN: 50, EXO: 40, LEV: 27, NUM: 36, DEU: 34, JOS: 24, JDG: 21, RUT: 4, '1SA': 31, '2SA': 24, '1KI': 22, '2KI': 25,
  '1CH': 29, '2CH': 36, EZR: 10, NEH: 13, EST: 10, JOB: 42, PSA: 150, PRO: 31, ECC: 12, SNG: 8, ISA: 66, JER: 52,
  LAM: 5, EZK: 48, DAN: 12, HOS: 14, JOL: 3, AMO: 9, OBA: 1, JON: 4, MIC: 7, NAM: 3, HAB: 3, ZEP: 3, HAG: 2, ZEC: 14,
  MAL: 4, MAT: 28, MRK: 16, LUK: 24, JHN: 21, ACT: 28, ROM: 16, '1CO': 16, '2CO': 13, GAL: 6, EPH: 6, PHP: 4, COL: 4,
  '1TH': 5, '2TH': 3, '1TI': 6, '2TI': 4, TIT: 3, PHM: 1, HEB: 13, JAS: 5, '1PE': 5, '2PE': 3, '1JN': 5, '2JN': 1,
  '3JN': 1, JUD: 1, REV: 22,
};

/** Splits text into lower-case word tokens. "3:16-18" becomes 3 : 16 - 18, "twenty-three" becomes twenty three. */
export function tokenize(text: string): string[] {
  const s = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2019']/g, '')
    .replace(/(\d)\s*[:.]\s*(?=\d)/g, '$1 : ')
    .replace(/(\d)\s*[-\u2013\u2014]\s*(?=\d)/g, '$1 - ')
    .replace(/([a-z])-(?=[a-z])/g, '$1 ')
    .replace(/[^a-z0-9:\- ]+/g, ' ');
  return s.split(/\s+/).filter((x) => x.length > 0);
}

const EN_ORD: [string, string[]][] = [
  ['1', ['1', 'first', '1st']],
  ['2', ['2', 'second', '2nd']],
  ['3', ['3', 'third', '3rd']],
];
const SW_ORD: [string, string[]][] = [
  ['1', ['1', 'kwanza']],
  ['2', ['2', 'pili']],
  ['3', ['3', 'tatu']],
];

/** Extra names that are not in the table (alternative spellings and short forms). */
const EXTRA: Record<string, string[]> = {
  PSA: ['psalm', 'psalms', 'psalter'],
  SNG: ['song of songs', 'songs of solomon', 'song of solomon', 'wimbo bora', 'wimbo ulio bora', 'nyimbo ya sulemani'],
  REV: ['revelation', 'revelations', 'ufunuo', 'ufunuo wa yohana'],
  ACT: ['acts', 'acts of the apostles', 'matendo', 'matendo ya mitume'],
  MAT: ['matthew', 'mathew', 'matayo'],
  MRK: ['marko', 'marco'],
  PRO: ['proverbs', 'proverb'],
  LEV: ['mambo ya walawi', 'walawi'],
  DEU: ['kumbukumbu la torati', 'kumbukumbu'],
  EZK: ['ezekiel', 'ezekieli'],
  JOL: ['yoeli'],
  PHP: ['philippians', 'wafilipi'],
  HEB: ['hebrews', 'waebrania'],
};

export interface Alias {
  tokens: string[];
  id: string;
  lang: 'en' | 'sw';
}

function stripNumber(name: string): string {
  return name.replace(/^[123]\s+/, '');
}

function buildAliases(): Alias[] {
  const out: Alias[] = [];
  const add = (phrase: string, id: string, lang: 'en' | 'sw'): void => {
    const tokens = tokenize(phrase);
    if (tokens.length > 0) out.push({ tokens, id, lang });
  };
  for (const b of BOOK_NAMES) {
    const numbered = /^[123]\s/.test(b.en);
    if (!numbered) {
      add(b.en, b.id, 'en');
      add(b.sw, b.id, 'sw');
    } else {
      const n = b.en[0];
      const enBase = stripNumber(b.en);
      const swBase = stripNumber(b.sw);
      for (const [num, words] of EN_ORD) if (num === n) for (const w of words) add(`${w} ${enBase}`, b.id, 'en');
      for (const [num, words] of SW_ORD) {
        if (num !== n) continue;
        for (const w of words) {
          add(`${w} ${swBase}`, b.id, 'sw');
          add(`${swBase} wa ${w}`, b.id, 'sw');
          add(`waraka wa ${w} wa ${swBase}`, b.id, 'sw');
          add(`waraka wa ${w} kwa ${swBase}`, b.id, 'sw');
          add(`barua ya ${w} kwa ${swBase}`, b.id, 'sw');
        }
      }
    }
  }
  for (const [id, list] of Object.entries(EXTRA)) {
    if (!BY_ID.has(id)) continue;
    for (const phrase of list) add(phrase, id, /^(wimbo|nyimbo|ufunuo|matendo|matayo|marko|marco|mambo|walawi|kumbukumbu|yoeli|ezekieli|wafilipi|waebrania)/.test(phrase) ? 'sw' : 'en');
  }
  return out;
}

export const ALIASES: Alias[] = buildAliases();

/** First token -> aliases that start with it, longest first. */
const BY_FIRST = new Map<string, Alias[]>();
for (const a of ALIASES) {
  const list = BY_FIRST.get(a.tokens[0]) ?? [];
  list.push(a);
  BY_FIRST.set(a.tokens[0], list);
}
for (const list of BY_FIRST.values()) list.sort((a, b) => b.tokens.length - a.tokens.length);

export interface BookHit {
  id: string;
  lang: 'en' | 'sw';
  /** index of the first token after the name */
  end: number;
  fuzzy: boolean;
}

/** Single-word names that may be matched with a small spelling error ("galations", "colosians"). */
const FUZZY_POOL = ALIASES.filter((a) => a.tokens.length === 1 && a.tokens[0].length >= 7 && /^[a-z]+$/.test(a.tokens[0]));

export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_v, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Finds a book name starting at tokens[i]. Longest exact name first, then a close spelling of a long one-word name. */
export function matchBook(tokens: string[], i: number): BookHit | null {
  const list = BY_FIRST.get(tokens[i]);
  if (list) {
    for (const a of list) {
      let ok = true;
      for (let k = 0; k < a.tokens.length; k++) {
        if (tokens[i + k] !== a.tokens[k]) {
          ok = false;
          break;
        }
      }
      if (ok) return { id: a.id, lang: a.lang, end: i + a.tokens.length, fuzzy: false };
    }
  }
  const tok = tokens[i];
  if (tok && tok.length >= 7 && /^[a-z]+$/.test(tok)) {
    const max = tok.length >= 10 ? 2 : 1;
    let best: { a: Alias; d: number } | null = null;
    for (const a of FUZZY_POOL) {
      const d = editDistance(tok, a.tokens[0], max);
      if (d <= max && (!best || d < best.d)) best = { a, d };
    }
    if (best) return { id: best.a.id, lang: best.a.lang, end: i + 1, fuzzy: true };
  }
  return null;
}
