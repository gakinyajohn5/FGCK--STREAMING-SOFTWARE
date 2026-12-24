/**
 * verseParser — offline Scripture citation parsing.
 *
 * Turns typed or spoken citations ("1 Corinthians 13:4", "John 3:16-17",
 * "first Corinthians thirteen verse four", "Zaburi ishirini na tatu") into
 * structured references with a confidence score. Pure functions, no network,
 * no storage: everything here works fully offline.
 *
 * Output is only ever a *candidate*. Callers (bibleStore) turn candidates into
 * SuggestionItem[] for operator confirmation; nothing here touches live output.
 */

export const BOOK_IDS = [
  'GEN', 'EXO', 'LEV', 'NUM', 'DEU', 'JOS', 'JDG', 'RUT', '1SA', '2SA', '1KI', '2KI', '1CH', '2CH',
  'EZR', 'NEH', 'EST', 'JOB', 'PSA', 'PRO', 'ECC', 'SNG', 'ISA', 'JER', 'LAM', 'EZK', 'DAN', 'HOS',
  'JOL', 'AMO', 'OBA', 'JON', 'MIC', 'NAM', 'HAB', 'ZEP', 'HAG', 'ZEC', 'MAL', 'MAT', 'MRK', 'LUK',
  'JHN', 'ACT', 'ROM', '1CO', '2CO', 'GAL', 'EPH', 'PHP', 'COL', '1TH', '2TH', '1TI', '2TI', 'TIT',
  'PHM', 'HEB', 'JAS', '1PE', '2PE', '1JN', '2JN', '3JN', 'JUD', 'REV',
] as const;

export type BookId = (typeof BOOK_IDS)[number];
export type CitationLanguage = 'en' | 'sw';

export interface BookInfo {
  id: BookId;
  /** 1..66 canonical order. */
  order: number;
  /** English display name, e.g. "1 Corinthians". */
  name: string;
  /** Kiswahili display name, e.g. "1 Wakorintho". */
  swahiliName: string;
  chapters: number;
}

/**
 * A reference to a verse, verse range, chapter, or chapter range.
 *  - verseStart === null            -> whole chapter (through chapterEnd if set)
 *  - verseStart set, no ends        -> single verse
 *  - verseStart + verseEnd          -> range inside `chapter`
 *  - verseStart + chapterEnd (+verseEnd) -> range across chapters
 */
export interface ScriptureRef {
  bookId: BookId;
  chapter: number;
  verseStart: number | null;
  chapterEnd: number | null;
  verseEnd: number | null;
}

export interface ParsedCitation {
  ref: ScriptureRef;
  /** 0..1. Higher = more certain this is the citation the speaker meant. */
  confidence: number;
  /** Exact slice of the input that was recognised. */
  matchedText: string;
  start: number;
  end: number;
  /** True when number words ("sixteen", "kumi na sita") were used. */
  spoken: boolean;
  /** Language of the book name that matched. */
  language: CitationLanguage;
  bookMatch: 'name' | 'abbr' | 'fuzzy';
  warnings: string[];
}

// ---------------------------------------------------------------- book table

type RawBook = readonly [
  id: BookId,
  ord: 0 | 1 | 2 | 3,
  en: string,
  sw: string,
  chapters: number,
  enAliases: readonly string[],
  swAliases: readonly string[],
];

// Alias strings starting with "~" are abbreviations (slightly lower confidence).
// Names are added automatically. Numbered books list the base name only.
const RAW_BOOKS: readonly RawBook[] = [
  ['GEN', 0, 'Genesis', 'Mwanzo', 50, ['~gen', '~gn'], []],
  ['EXO', 0, 'Exodus', 'Kutoka', 40, ['~exo', '~exod'], []],
  ['LEV', 0, 'Leviticus', 'Walawi', 27, ['~lev', '~lv'], []],
  ['NUM', 0, 'Numbers', 'Hesabu', 36, ['~num', '~nm'], []],
  ['DEU', 0, 'Deuteronomy', 'Kumbukumbu la Torati', 34, ['~deut', '~deu', '~dt'], ['kumbukumbu']],
  ['JOS', 0, 'Joshua', 'Yoshua', 24, ['~josh', '~jos'], []],
  ['JDG', 0, 'Judges', 'Waamuzi', 21, ['~judg', '~jdg'], []],
  ['RUT', 0, 'Ruth', 'Ruthu', 4, ['~rut'], []],
  ['1SA', 1, 'Samuel', 'Samweli', 31, ['~sam', '~sa'], []],
  ['2SA', 2, 'Samuel', 'Samweli', 24, ['~sam', '~sa'], []],
  ['1KI', 1, 'Kings', 'Wafalme', 22, ['~kgs', '~ki', '~kin'], []],
  ['2KI', 2, 'Kings', 'Wafalme', 25, ['~kgs', '~ki', '~kin'], []],
  ['1CH', 1, 'Chronicles', 'Mambo ya Nyakati', 29, ['~chron', '~chr'], []],
  ['2CH', 2, 'Chronicles', 'Mambo ya Nyakati', 36, ['~chron', '~chr'], []],
  ['EZR', 0, 'Ezra', 'Ezra', 10, ['~ezr'], []],
  ['NEH', 0, 'Nehemiah', 'Nehemia', 13, ['~neh'], []],
  ['EST', 0, 'Esther', 'Esta', 10, ['~est', '~esth'], []],
  ['JOB', 0, 'Job', 'Ayubu', 42, [], []],
  ['PSA', 0, 'Psalms', 'Zaburi', 150, ['psalm', '~ps', '~psa', '~pss'], []],
  ['PRO', 0, 'Proverbs', 'Mithali', 31, ['proverb', '~prov', '~pro', '~prv'], []],
  ['ECC', 0, 'Ecclesiastes', 'Mhubiri', 12, ['~eccl', '~ecc', '~eccles'], []],
  ['SNG', 0, 'Song of Solomon', 'Wimbo Ulio Bora', 8, ['song of songs', 'songs of solomon', 'canticles', '~sos', '~sng'], []],
  ['ISA', 0, 'Isaiah', 'Isaya', 66, ['~isa'], []],
  ['JER', 0, 'Jeremiah', 'Yeremia', 52, ['~jer'], []],
  ['LAM', 0, 'Lamentations', 'Maombolezo', 5, ['~lam'], []],
  ['EZK', 0, 'Ezekiel', 'Ezekieli', 48, ['~ezek', '~eze', '~ezk'], []],
  ['DAN', 0, 'Daniel', 'Danieli', 12, ['~dan', '~dn'], []],
  ['HOS', 0, 'Hosea', 'Hosea', 14, ['~hos'], []],
  ['JOL', 0, 'Joel', 'Yoeli', 3, ['~joe', '~jl'], []],
  ['AMO', 0, 'Amos', 'Amosi', 9, ['~amo'], []],
  ['OBA', 0, 'Obadiah', 'Obadia', 1, ['~obad', '~oba'], []],
  ['JON', 0, 'Jonah', 'Yona', 4, ['~jon', '~jnh'], []],
  ['MIC', 0, 'Micah', 'Mika', 7, ['~mic'], []],
  ['NAM', 0, 'Nahum', 'Nahumu', 3, ['~nah'], []],
  ['HAB', 0, 'Habakkuk', 'Habakuki', 3, ['habakuk', '~hab'], []],
  ['ZEP', 0, 'Zephaniah', 'Sefania', 3, ['~zeph', '~zep'], []],
  ['HAG', 0, 'Haggai', 'Hagai', 2, ['~hag'], []],
  ['ZEC', 0, 'Zechariah', 'Zekaria', 14, ['~zech', '~zec'], []],
  ['MAL', 0, 'Malachi', 'Malaki', 4, ['~mal'], []],
  ['MAT', 0, 'Matthew', 'Mathayo', 28, ['~matt', '~mat', '~mt'], []],
  ['MRK', 0, 'Mark', 'Marko', 16, ['~mrk', '~mk', '~mar'], []],
  ['LUK', 0, 'Luke', 'Luka', 24, ['~luk', '~lk'], []],
  ['JHN', 0, 'John', 'Yohana', 21, ['~jn', '~jhn', '~joh'], []],
  ['ACT', 0, 'Acts', 'Matendo ya Mitume', 28, ['acts of the apostles', '~act'], ['matendo']],
  ['ROM', 0, 'Romans', 'Warumi', 16, ['~rom', '~rm'], []],
  ['1CO', 1, 'Corinthians', 'Wakorintho', 16, ['~cor', '~co'], []],
  ['2CO', 2, 'Corinthians', 'Wakorintho', 13, ['~cor', '~co'], []],
  ['GAL', 0, 'Galatians', 'Wagalatia', 6, ['~gal'], []],
  ['EPH', 0, 'Ephesians', 'Waefeso', 6, ['~eph'], []],
  ['PHP', 0, 'Philippians', 'Wafilipi', 4, ['~phil', '~php'], []],
  ['COL', 0, 'Colossians', 'Wakolosai', 4, ['~col'], []],
  ['1TH', 1, 'Thessalonians', 'Wathesalonike', 5, ['~thess', '~thes', '~th'], []],
  ['2TH', 2, 'Thessalonians', 'Wathesalonike', 3, ['~thess', '~thes', '~th'], []],
  ['1TI', 1, 'Timothy', 'Timotheo', 6, ['~tim', '~ti'], []],
  ['2TI', 2, 'Timothy', 'Timotheo', 4, ['~tim', '~ti'], []],
  ['TIT', 0, 'Titus', 'Tito', 3, ['~tit'], []],
  ['PHM', 0, 'Philemon', 'Filemoni', 1, ['~philem', '~phm'], []],
  ['HEB', 0, 'Hebrews', 'Waebrania', 13, ['~heb'], []],
  ['JAS', 0, 'James', 'Yakobo', 5, ['~jas', '~jam'], []],
  ['1PE', 1, 'Peter', 'Petro', 5, ['~pet', '~pe'], []],
  ['2PE', 2, 'Peter', 'Petro', 3, ['~pet', '~pe'], []],
  ['1JN', 1, 'John', 'Yohana', 5, ['~jn', '~jhn', '~joh'], []],
  ['2JN', 2, 'John', 'Yohana', 1, ['~jn', '~jhn', '~joh'], []],
  ['3JN', 3, 'John', 'Yohana', 1, ['~jn', '~jhn', '~joh'], []],
  ['JUD', 0, 'Jude', 'Yuda', 1, ['~jud'], []],
  ['REV', 0, 'Revelation', 'Ufunuo wa Yohana', 22, ['revelations', 'revelation of john', '~rev'], ['ufunuo']],
];

export const BIBLE_BOOKS: readonly BookInfo[] = RAW_BOOKS.map(
  ([id, ord, en, sw, chapters], index): BookInfo => ({
    id,
    order: index + 1,
    name: ord > 0 ? `${ord} ${en}` : en,
    swahiliName: ord > 0 ? `${ord} ${sw}` : sw,
    chapters,
  }),
);

const BOOK_BY_ID = new Map<string, BookInfo>(BIBLE_BOOKS.map((b) => [b.id, b]));

export function getBook(id: string): BookInfo | undefined {
  return BOOK_BY_ID.get(id);
}

// ------------------------------------------------------------ alias indexing

interface AliasEntry {
  book: BookInfo;
  kind: 'name' | 'abbr';
  lang: CitationLanguage;
}

interface FuzzyEntry {
  word: string;
  book: BookInfo;
  ord: number;
  lang: CitationLanguage;
}

const ROMAN = ['', 'i', 'ii', 'iii'];
const ORDINAL_EN = ['', 'first', 'second', 'third'];
const CARDINAL_EN = ['', 'one', 'two', 'three'];
const ORDINAL_SW = ['', 'kwanza', 'pili', 'tatu'];

const ALIASES = new Map<string, AliasEntry>();
const FUZZY: FuzzyEntry[] = [];
let maxAliasTokens = 1;

function normalizePhrase(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
}

function register(phrase: string, entry: AliasEntry): void {
  const key = normalizePhrase(phrase);
  if (key === '' || ALIASES.has(key)) return;
  ALIASES.set(key, entry);
  maxAliasTokens = Math.max(maxAliasTokens, key.split(' ').length);
}

function buildAliasIndex(): void {
  RAW_BOOKS.forEach((row, index) => {
    const [, ord, enName, swName, , enAliases, swAliases] = row;
    const book = BIBLE_BOOKS[index];

    const bases = (lang: CitationLanguage): Array<{ text: string; kind: 'name' | 'abbr' }> => {
      const name = lang === 'en' ? enName : swName;
      const extras = lang === 'en' ? enAliases : swAliases;
      const list: Array<{ text: string; kind: 'name' | 'abbr' }> = [{ text: name.toLowerCase(), kind: 'name' }];
      for (const a of extras) {
        list.push(a.startsWith('~') ? { text: a.slice(1), kind: 'abbr' } : { text: a, kind: 'name' });
      }
      return list;
    };

    for (const lang of ['en', 'sw'] as const) {
      for (const base of bases(lang)) {
        const entry: AliasEntry = { book, kind: base.kind, lang };
        if (ord === 0) {
          register(base.text, entry);
        } else if (lang === 'en') {
          for (const p of [String(ord), ROMAN[ord], ORDINAL_EN[ord], CARDINAL_EN[ord]]) {
            register(`${p} ${base.text}`, entry);
          }
        } else {
          register(`${ord} ${base.text}`, entry);
          register(`${base.text} wa ${ORDINAL_SW[ord]}`, entry);
          register(`${base.text} ya ${ORDINAL_SW[ord]}`, entry);
        }
        if (base.kind === 'name' && !base.text.includes(' ') && base.text.length >= 6) {
          FUZZY.push({ word: base.text, book, ord, lang });
        }
      }
    }
  });
}
buildAliasIndex();

/** Resolve a book name/abbreviation ("1 Cor", "Zaburi") to its id. Exact alias match only. */
export function resolveBook(name: string): BookInfo | null {
  const hit = ALIASES.get(normalizePhrase(name));
  if (hit) return hit.book;
  const byId = BOOK_BY_ID.get(name.trim().toUpperCase());
  return byId ?? null;
}

// ------------------------------------------------------------------ helpers

interface Token {
  t: string;
  s: number;
  e: number;
}

function tokenize(input: string): Token[] {
  // Replacements below keep string length identical, so offsets stay valid.
  const text = input.replace(/(\d)\.(\d)/g, '$1:$2').replace(/[–—]/g, '-');
  const re = /\p{L}+|\d+|[:\-]/gu;
  const tokens: Token[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const t = m[0].toLowerCase();
    const prev = tokens[tokens.length - 1];
    // Drop ordinal suffixes glued to digits: "1st", "2nd", "3rd".
    if (prev && /^\d+$/.test(prev.t) && prev.e === m.index && (t === 'st' || t === 'nd' || t === 'rd' || t === 'th')) {
      prev.e = m.index + m[0].length;
      continue;
    }
    tokens.push({ t, s: m.index, e: m.index + m[0].length });
  }
  return tokens;
}

function tt(tokens: Token[], i: number): string {
  return i >= 0 && i < tokens.length ? tokens[i].t : '';
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

// ---------------------------------------------------------- number reading

const EN_UNITS = new Map<string, number>([
  ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8], ['nine', 9],
]);
const EN_TEENS = new Map<string, number>([
  ['ten', 10], ['eleven', 11], ['twelve', 12], ['thirteen', 13], ['fourteen', 14], ['fifteen', 15],
  ['sixteen', 16], ['seventeen', 17], ['eighteen', 18], ['nineteen', 19],
]);
const EN_TENS = new Map<string, number>([
  ['twenty', 20], ['thirty', 30], ['forty', 40], ['fourty', 40], ['fifty', 50], ['sixty', 60],
  ['seventy', 70], ['eighty', 80], ['ninety', 90],
]);

const SW_UNITS = new Map<string, number>([
  ['moja', 1], ['mbili', 2], ['tatu', 3], ['nne', 4], ['tano', 5], ['sita', 6], ['saba', 7], ['nane', 8], ['tisa', 9],
]);
const SW_TENS = new Map<string, number>([
  ['kumi', 10], ['ishirini', 20], ['thelathini', 30], ['arobaini', 40], ['hamsini', 50],
  ['sitini', 60], ['sabini', 70], ['themanini', 80], ['tisini', 90],
]);
// Ordinals used for chapter/verse ("sura ya kwanza").
const SW_ORDINALS = new Map<string, number>([['kwanza', 1], ['pili', 2]]);

interface NumRead {
  value: number;
  next: number;
  spoken: boolean;
}

function readEnSubHundred(tokens: Token[], i: number): { value: number; next: number } | null {
  const a = tt(tokens, i);
  const teen = EN_TEENS.get(a);
  if (teen !== undefined) return { value: teen, next: i + 1 };
  const tens = EN_TENS.get(a);
  if (tens !== undefined) {
    if (tt(tokens, i + 1) === '-' && EN_UNITS.has(tt(tokens, i + 2))) {
      return { value: tens + (EN_UNITS.get(tt(tokens, i + 2)) as number), next: i + 3 };
    }
    const unit = EN_UNITS.get(tt(tokens, i + 1));
    if (unit !== undefined) return { value: tens + unit, next: i + 2 };
    return { value: tens, next: i + 1 };
  }
  const unit = EN_UNITS.get(a);
  if (unit !== undefined) return { value: unit, next: i + 1 };
  return null;
}

function readEnglishNumber(tokens: Token[], i: number): { value: number; next: number } | null {
  const a = tt(tokens, i);
  let value = 0;
  let j = i;
  const unit = EN_UNITS.get(a);
  if (unit !== undefined && tt(tokens, i + 1) === 'hundred') {
    value = unit * 100;
    j = i + 2;
  } else if (a === 'hundred') {
    value = 100;
    j = i + 1;
  } else {
    return readEnSubHundred(tokens, i);
  }
  let k = j;
  if (tt(tokens, k) === 'and') k += 1;
  const sub = readEnSubHundred(tokens, k);
  if (sub) return { value: value + sub.value, next: sub.next };
  return { value, next: j };
}

function readSwSub(tokens: Token[], i: number): { value: number; next: number } | null {
  const a = tt(tokens, i);
  const tens = SW_TENS.get(a);
  if (tens !== undefined) {
    if (tt(tokens, i + 1) === 'na' && SW_UNITS.has(tt(tokens, i + 2))) {
      return { value: tens + (SW_UNITS.get(tt(tokens, i + 2)) as number), next: i + 3 };
    }
    return { value: tens, next: i + 1 };
  }
  const unit = SW_UNITS.get(a);
  if (unit !== undefined) return { value: unit, next: i + 1 };
  return null;
}

function readSwahiliNumber(tokens: Token[], i: number): { value: number; next: number } | null {
  const a = tt(tokens, i);
  if (a === 'mia') {
    let value = 100;
    let j = i + 1;
    const unit = SW_UNITS.get(tt(tokens, j));
    if (unit !== undefined) {
      value = unit * 100;
      j += 1;
    }
    if (tt(tokens, j) === 'na') {
      const sub = readSwSub(tokens, j + 1);
      if (sub) return { value: value + sub.value, next: sub.next };
    }
    return { value, next: j };
  }
  const ord = SW_ORDINALS.get(a);
  if (ord !== undefined) return { value: ord, next: i + 1 };
  return readSwSub(tokens, i);
}

function readNumber(tokens: Token[], i: number): NumRead | null {
  const a = tt(tokens, i);
  if (a === '') return null;
  if (/^\d+$/.test(a)) {
    const v = parseInt(a, 10);
    return v >= 1 && v <= 999 && a.length <= 3 ? { value: v, next: i + 1, spoken: false } : null;
  }
  const en = readEnglishNumber(tokens, i);
  if (en) return { ...en, spoken: true };
  const sw = readSwahiliNumber(tokens, i);
  if (sw) return { ...sw, spoken: true };
  return null;
}

/** Parse number words/digits ("sixteen", "kumi na sita", "119"). Whole input must be the number. */
export function parseSpokenNumber(text: string): number | null {
  const tokens = tokenize(text);
  const r = readNumber(tokens, 0);
  return r !== null && r.next === tokens.length ? r.value : null;
}

// ------------------------------------------------------------- book matching

interface BookMatch {
  book: BookInfo;
  kind: 'name' | 'abbr' | 'fuzzy';
  lang: CitationLanguage;
  length: number;
}

function prefixValue(t: string): number {
  switch (t) {
    case '1': case 'i': case 'first': case 'one': return 1;
    case '2': case 'ii': case 'second': case 'two': return 2;
    case '3': case 'iii': case 'third': case 'three': return 3;
    default: return 0;
  }
}

function fuzzyMatchAt(tokens: Token[], i: number): BookMatch | null {
  let best: { entry: FuzzyEntry; dist: number; length: number } | null = null;
  const tryWord = (wi: number, ord: number, length: number): void => {
    const w = tt(tokens, wi);
    if (w.length < 6 || !/^\p{L}+$/u.test(w)) return;
    for (const entry of FUZZY) {
      if (entry.ord !== ord || Math.abs(entry.word.length - w.length) > 2) continue;
      const limit = entry.word.length >= 9 ? 2 : 1;
      const d = levenshtein(w, entry.word);
      if (d > 0 && d <= limit && (best === null || d < best.dist)) best = { entry, dist: d, length };
    }
  };
  tryWord(i, 0, 1);
  const pv = prefixValue(tt(tokens, i));
  if (pv > 0) tryWord(i + 1, pv, 2);
  if (best === null) return null;
  const found: { entry: FuzzyEntry; dist: number; length: number } = best;
  return { book: found.entry.book, kind: 'fuzzy', lang: found.entry.lang, length: found.length };
}

function matchBookAt(tokens: Token[], i: number): BookMatch | null {
  const maxLen = Math.min(maxAliasTokens, tokens.length - i);
  for (let len = maxLen; len >= 1; len -= 1) {
    const words: string[] = [];
    let ok = true;
    for (let k = 0; k < len; k += 1) {
      const t = tokens[i + k].t;
      if (t === ':' || t === '-') {
        ok = false;
        break;
      }
      words.push(t);
    }
    if (!ok) continue;
    const hit = ALIASES.get(words.join(' '));
    if (hit) return { book: hit.book, kind: hit.kind, lang: hit.lang, length: len };
  }
  return fuzzyMatchAt(tokens, i);
}

// ------------------------------------------------------------ citation parse

const CHAPTER_KW = new Set(['chapter', 'chapters', 'chap', 'ch', 'sura']);
const VERSE_KW = new Set(['verse', 'verses', 'v', 'vs', 'vv', 'mstari', 'mistari', 'aya']);
const FILLER = new Set(['ya', 'wa', 'the', 'of', 'ni']);
const RANGE_WORDS = new Set(['to', 'through', 'thru', 'till', 'until', 'hadi', 'mpaka']);
const MAX_VERSE = 176; // Psalm 119 is the longest chapter.

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function parseAfterBook(
  tokens: Token[],
  bookIdx: number,
  m: BookMatch,
  input: string,
): { cit: ParsedCitation; end: number } | null {
  const book = m.book;
  const single = book.chapters === 1;
  const warnings: string[] = [];
  let j = bookIdx + m.length;
  let spoken = false;

  let sawChapterKw = false;
  if (CHAPTER_KW.has(tt(tokens, j))) {
    sawChapterKw = true;
    j += 1;
    while (FILLER.has(tt(tokens, j))) j += 1;
  }

  const first = readNumber(tokens, j);
  if (!first) return null;
  let chapter = first.value;
  j = first.next;
  spoken = spoken || first.spoken;

  // Spoken "Psalm one nineteen" => Psalm 119 (Psalm 1 has only six verses).
  let heuristic = false;
  if (book.id === 'PSA' && first.spoken && first.value === 1 && !sawChapterKw) {
    const nxt = readNumber(tokens, j);
    if (nxt && nxt.spoken && nxt.value >= 10 && nxt.value <= 50) {
      chapter = 100 + nxt.value;
      j = nxt.next;
      heuristic = true;
      warnings.push('Read "one N" as Psalm 1NN');
    }
  }

  let verseStart: number | null = null;
  let verseEnd: number | null = null;
  let chapterEnd: number | null = null;
  let hasColon = false;
  let verseKw = false;
  let bare = false;

  const sep = tt(tokens, j);
  if (sep === ':') {
    const v = readNumber(tokens, j + 1);
    if (v) {
      verseStart = v.value;
      j = v.next;
      hasColon = true;
      spoken = spoken || v.spoken;
    }
  } else if (VERSE_KW.has(sep)) {
    let k = j + 1;
    while (FILLER.has(tt(tokens, k))) k += 1;
    const v = readNumber(tokens, k);
    if (v) {
      verseStart = v.value;
      j = v.next;
      verseKw = true;
      spoken = spoken || v.spoken;
    }
  } else if (!single) {
    const v = readNumber(tokens, j);
    if (v) {
      verseStart = v.value;
      j = v.next;
      bare = true;
      spoken = spoken || v.spoken;
    }
  }

  // Single-chapter books: "Jude 5" means verse 5 of chapter 1.
  let inferredSingle = false;
  if (single && verseStart === null) {
    if (chapter !== 1) {
      verseStart = chapter;
      chapter = 1;
      inferredSingle = true;
    } else {
      warnings.push('Single-chapter book: treated as the whole chapter');
    }
  }

  // Ranges.
  const rt = tt(tokens, j);
  const isAnd = (rt === 'and' || rt === 'na') && verseStart !== null;
  if (rt === '-' || RANGE_WORDS.has(rt) || isAnd) {
    let k = j + 1;
    if (VERSE_KW.has(tt(tokens, k))) k += 1;
    const r = readNumber(tokens, k);
    if (r) {
      if (verseStart !== null) {
        if (tt(tokens, r.next) === ':' && !isAnd) {
          const r2 = readNumber(tokens, r.next + 1);
          if (r2) {
            chapterEnd = r.value;
            verseEnd = r2.value;
            j = r2.next;
            spoken = spoken || r.spoken || r2.spoken;
          }
        } else if (!isAnd || r.value === verseStart + 1) {
          verseEnd = r.value;
          j = r.next;
          spoken = spoken || r.spoken;
        }
      } else if (!isAnd) {
        chapterEnd = r.value;
        j = r.next;
        spoken = spoken || r.spoken;
      }
    }
  }

  // Validation.
  if (chapter < 1 || chapter > book.chapters) return null;
  if (verseStart !== null && verseStart > MAX_VERSE) return null;
  if (chapterEnd !== null && (chapterEnd <= chapter || chapterEnd > book.chapters)) {
    warnings.push('Chapter range end ignored (out of range)');
    chapterEnd = null;
    verseEnd = null;
  }
  if (verseEnd !== null && verseEnd > MAX_VERSE) {
    verseEnd = null;
    warnings.push('Verse range end ignored (out of range)');
  }
  if (verseEnd !== null && chapterEnd === null && verseStart !== null && verseEnd <= verseStart) {
    warnings.push('Verse range end is not after start; ignored');
    verseEnd = null;
  }

  let c = m.kind === 'name' ? 0.93 : m.kind === 'abbr' ? 0.85 : 0.62;
  if (hasColon) c += 0.04;
  else if (verseKw || sawChapterKw) c += 0.02;
  else if (bare) c -= 0.1;
  else c -= 0.05;
  if (spoken) c -= 0.04;
  if (heuristic) c -= 0.1;
  if (inferredSingle) c -= 0.05;
  c -= 0.1 * warnings.length;

  const start = tokens[bookIdx].s;
  const end = tokens[j - 1].e;
  return {
    end: j,
    cit: {
      ref: { bookId: book.id, chapter, verseStart, chapterEnd, verseEnd },
      confidence: Math.round(clamp(c, 0.05, 0.99) * 100) / 100,
      matchedText: input.slice(start, end),
      start,
      end,
      spoken,
      language: m.lang,
      bookMatch: m.kind,
      warnings,
    },
  };
}

/** Find every Scripture citation in a transcript or typed text, in order of appearance. */
export function findCitations(input: string): ParsedCitation[] {
  const tokens = tokenize(input);
  const out: ParsedCitation[] = [];
  let i = 0;
  while (i < tokens.length) {
    const m = matchBookAt(tokens, i);
    if (!m) {
      i += 1;
      continue;
    }
    const r = parseAfterBook(tokens, i, m, input);
    if (r) {
      out.push(r.cit);
      i = r.end;
    } else {
      i += 1;
    }
  }
  return out;
}

/** Best (highest-confidence) citation in the input, or null. Earliest wins ties. */
export function parseCitation(input: string): ParsedCitation | null {
  const all = findCitations(input);
  let best: ParsedCitation | null = null;
  for (const c of all) {
    if (best === null || c.confidence > best.confidence) best = c;
  }
  return best;
}

// ------------------------------------------------------------ ref utilities

export function makeRef(
  bookId: BookId,
  chapter: number,
  verseStart: number | null = null,
  verseEnd: number | null = null,
): ScriptureRef {
  return { bookId, chapter, verseStart, chapterEnd: null, verseEnd };
}

export function isValidRef(ref: ScriptureRef): boolean {
  const book = getBook(ref.bookId);
  if (!book) return false;
  if (ref.chapter < 1 || ref.chapter > book.chapters) return false;
  if (ref.chapterEnd !== null && (ref.chapterEnd <= ref.chapter || ref.chapterEnd > book.chapters)) return false;
  if (ref.verseStart !== null && ref.verseStart < 1) return false;
  if (ref.verseEnd !== null) {
    if (ref.verseStart === null) return false;
    if (ref.chapterEnd === null && ref.verseEnd <= ref.verseStart) return false;
  }
  return true;
}

/** Stable key, e.g. "JHN.3.16", "JHN.3.16-17", "JHN.3.16-4.2", "PSA.23", "PSA.23-24". */
export function refKey(ref: ScriptureRef): string {
  let key = `${ref.bookId}.${ref.chapter}`;
  if (ref.verseStart !== null) key += `.${ref.verseStart}`;
  if (ref.chapterEnd !== null) {
    key += `-${ref.chapterEnd}`;
    if (ref.verseEnd !== null) key += `.${ref.verseEnd}`;
  } else if (ref.verseEnd !== null) {
    key += `-${ref.verseEnd}`;
  }
  return key;
}

/** Human-readable reference in English or Kiswahili book names. */
export function formatRef(ref: ScriptureRef, lang: CitationLanguage = 'en'): string {
  const book = getBook(ref.bookId);
  const name = book ? (lang === 'sw' ? book.swahiliName : book.name) : ref.bookId;
  let out = `${name} ${ref.chapter}`;
  if (ref.verseStart !== null) {
    out += `:${ref.verseStart}`;
    if (ref.chapterEnd !== null) out += `-${ref.chapterEnd}${ref.verseEnd !== null ? `:${ref.verseEnd}` : ''}`;
    else if (ref.verseEnd !== null) out += `-${ref.verseEnd}`;
  } else if (ref.chapterEnd !== null) {
    out += `-${ref.chapterEnd}`;
  }
  return out;
}
