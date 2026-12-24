/** Book names (English, Kiswahili, spoken variants, abbreviations) and fuzzy matching of misheard names. */
import bookNames from '../data/book-names.json';
import { levenshtein, phon } from './text';

export interface BookInfo {
  id: string;
  en: string;
  sw: string;
  testament: string;
}
export const BOOKS: BookInfo[] = bookNames as BookInfo[];
export const BOOK_IDS: string[] = BOOKS.map((b) => b.id);

/** One spoken name. `plain` is the book with no number in front, `ord[n]` the "n <name>" book. */
export interface NameEntry {
  plain?: string;
  ord: Record<number, string>;
  /** Short written form ("rom", "gen"): only trusted when the chapter is written in digits. */
  abbr: boolean;
}

const NAMES = new Map<string, NameEntry>();
const MAX_WORDS = 4;

function add(name: string, ids: string[], abbr: boolean): void {
  const key = name.toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
  if (!key) return;
  const entry = NAMES.get(key) ?? { ord: {}, abbr };
  if (!abbr) entry.abbr = false;
  for (const id of ids) {
    const lead = /^([123])/.exec(id);
    if (lead) entry.ord[Number(lead[1])] = id;
    else entry.plain = id;
  }
  NAMES.set(key, entry);
}

/** "1 Samuel" -> base name "samuel" for the ids that start with a digit. */
function baseName(full: string): string {
  return full.replace(/^[123]\s+/, '');
}

for (const b of BOOKS) {
  add(baseName(b.en), [b.id], false);
  add(baseName(b.sw), [b.id], false);
}

// Spoken variants and other names in use. Full names (not abbreviations).
const VARIANTS: Array<[string, string[]]> = [
  ['psalm', ['PSA']], ['psalms', ['PSA']], ['proverb', ['PRO']], ['methali', ['PRO']], ['muhubiri', ['ECC']],
  ['song of songs', ['SNG']], ['songs of solomon', ['SNG']], ['song of solomon', ['SNG']], ['wimbo wa sulemani', ['SNG']], ['wimbo ulio bora', ['SNG']],
  ['revelations', ['REV']], ['ufunuo wa yohana', ['REV']], ['ufunuo wa yohane', ['REV']],
  ['acts of the apostles', ['ACT']], ['matendo', ['ACT']],
  ['yohane', ['JHN', '1JN', '2JN', '3JN']], ['yakobo', ['JAS']], ['yakobi', ['JAS']],
  ['walawi', ['LEV']], ['kumbukumbu', ['DEU']], ['mathayo', ['MAT']], ['mathew', ['MAT']],
  ['philippians', ['PHP']], ['phillipians', ['PHP']], ['nyakati', ['1CH', '2CH']],
  ['ezekiel', ['EZK']], ['habakkuk', ['HAB']], ['zephaniah', ['ZEP']], ['zechariah', ['ZEC']],
];
for (const [n, ids] of VARIANTS) add(n, ids, false);

// Abbreviations as written in notes and slides. Several ids = the numbered family in order 1, 2, 3.
const ABBR: Array<[string, string[]]> = [
  ['gen', ['GEN']], ['exo', ['EXO']], ['exod', ['EXO']], ['lev', ['LEV']], ['deut', ['DEU']], ['josh', ['JOS']], ['judg', ['JDG']],
  ['sam', ['1SA', '2SA']], ['kgs', ['1KI', '2KI']], ['chr', ['1CH', '2CH']], ['neh', ['NEH']], ['esth', ['EST']], ['ps', ['PSA']],
  ['pss', ['PSA']], ['prov', ['PRO']], ['eccl', ['ECC']], ['isa', ['ISA']], ['jer', ['JER']], ['lam', ['LAM']], ['ezek', ['EZK']],
  ['dan', ['DAN']], ['hos', ['HOS']], ['obad', ['OBA']], ['mic', ['MIC']], ['nah', ['NAM']], ['hab', ['HAB']], ['zeph', ['ZEP']],
  ['hag', ['HAG']], ['zech', ['ZEC']], ['mal', ['MAL']], ['matt', ['MAT']], ['mt', ['MAT']], ['mk', ['MRK']], ['lk', ['LUK']],
  ['jn', ['JHN', '1JN', '2JN', '3JN']], ['rom', ['ROM']], ['cor', ['1CO', '2CO']], ['gal', ['GAL']], ['eph', ['EPH']], ['phil', ['PHP']],
  ['col', ['COL']], ['thess', ['1TH', '2TH']], ['tim', ['1TI', '2TI']], ['tit', ['TIT']], ['phlm', ['PHM']], ['heb', ['HEB']],
  ['jas', ['JAS']], ['pet', ['1PE', '2PE']], ['rev', ['REV']],
  ['mwa', ['GEN']], ['kut', ['EXO']], ['hes', ['NUM']], ['zab', ['PSA']], ['mith', ['PRO']], ['yer', ['JER']], ['mdo', ['ACT']], ['ufu', ['REV']], ['yoh', ['JHN', '1JN', '2JN', '3JN']],
];
for (const [n, ids] of ABBR) add(n, ids, true);

/**
 * Names that are also everyday words ("number", "mark", "job", "acts", "judges"). They need a digit chapter, the word
 * "chapter", a colon or a lead-in like "turn to" before they count, and they are never matched by ear.
 */
export const AMBIGUOUS_BOOKS = new Set(['NUM', 'MRK', 'JOB', 'ACT', 'JDG', 'REV']);
export const NO_FUZZY_BOOKS = new Set(['NUM', 'MRK', 'JOB', 'ACT', 'JDG']);
export const ONE_CHAPTER_BOOKS = new Set(['OBA', 'PHM', '2JN', '3JN', 'JUD']);

export interface BookMatch {
  entry: NameEntry;
  /** Tokens used by the name. */
  len: number;
  /** 0 = exact, otherwise the number of mistakes tolerated. */
  dist: number;
}

/** Longest exact name at tokens[i] (up to four words). */
export function matchBookExact(tokens: string[], i: number): BookMatch | null {
  for (let n = Math.min(MAX_WORDS, tokens.length - i); n >= 1; n--) {
    const slice = tokens.slice(i, i + n);
    if (slice.some((t) => !/^[a-z]+$/.test(t))) continue;
    const entry = NAMES.get(slice.join(' '));
    if (entry) return { entry, len: n, dist: 0 };
  }
  return null;
}

const FUZZY_NAMES: Array<{ key: string; phon: string; entry: NameEntry }> = [];
for (const [key, entry] of NAMES) {
  if (key.includes(' ') || key.length < 5 || entry.abbr) continue;
  FUZZY_NAMES.push({ key, phon: phon(key), entry });
}

function entryBooks(e: NameEntry): string[] {
  return [...(e.plain ? [e.plain] : []), ...Object.values(e.ord)];
}

/** A misheard single word ("Filemon", "Yohanna", "Efesians") against all names of five letters or more. */
export function matchBookFuzzy(token: string): BookMatch | null {
  if (!/^[a-z]{5,}$/.test(token)) return null;
  const maxDist = token.length <= 7 ? 1 : 2;
  const p = phon(token);
  let best: { entry: NameEntry; dist: number } | null = null;
  let tie = false;
  for (const n of FUZZY_NAMES) {
    if (entryBooks(n.entry).every((id) => NO_FUZZY_BOOKS.has(id))) continue;
    const dist = Math.min(levenshtein(token, n.key), levenshtein(p, n.phon));
    if (dist > maxDist) continue;
    if (!best || dist < best.dist) {
      best = { entry: n.entry, dist };
      tie = false;
    } else if (dist === best.dist && entryBooks(n.entry).join() !== entryBooks(best.entry).join()) tie = true;
  }
  return best && !tie ? { entry: best.entry, len: 1, dist: best.dist } : null;
}

/** Book id -> display names in both languages (for tests and the panel). */
export function bookLabel(id: string, lang: 'en' | 'sw' = 'en'): string {
  const b = BOOKS.find((x) => x.id === id);
  return b ? b[lang] : id;
}
