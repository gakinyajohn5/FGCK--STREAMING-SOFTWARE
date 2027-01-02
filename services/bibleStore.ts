import { CHURCH_PROFILE } from '../config/churchProfile';
import {
  BOOK_IDS,
  findCitations,
  formatRef,
  getBook,
  makeRef,
  parseCitation,
  refKey,
  resolveBook,
} from '../state/verseParser';
import type { BookId, ParsedCitation, ScriptureRef } from '../state/verseParser';
import type { SlideItem, SuggestionItem } from '../types';

/**
 * bibleStore — local, offline Bible and song storage.
 *
 * Everything here reads and writes a local StorageAdapter (IndexedDB by
 * default in the browser, with localStorage / in-memory fallbacks). No network.
 * Scripture and lyrics are converted into SlideItem[]; speech-derived
 * suggestions are returned as SuggestionItem[] for operator confirmation and
 * are never applied to live output here.
 */

export type BibleLanguage = 'en' | 'sw';

// ------------------------------------------------------------------ storage

export interface StorageAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  keys(prefix?: string): Promise<string[]>;
}

export function createMemoryStorage(): StorageAdapter {
  const data = new Map<string, string>();
  return {
    async get(key) {
      return data.has(key) ? (data.get(key) as string) : null;
    },
    async set(key, value) {
      data.set(key, value);
    },
    async remove(key) {
      data.delete(key);
    },
    async keys(prefix = '') {
      return Array.from(data.keys()).filter((k) => k.startsWith(prefix));
    },
  };
}

export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Note: browsers cap localStorage at roughly 5 MB, which a full Bible can exceed. Prefer IndexedDB. */
export function createLocalStorageAdapter(storage: StorageLike): StorageAdapter {
  return {
    async get(key) {
      return storage.getItem(key);
    },
    async set(key, value) {
      storage.setItem(key, value);
    },
    async remove(key) {
      storage.removeItem(key);
    },
    async keys(prefix = '') {
      const out: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const k = storage.key(i);
        if (k !== null && k.startsWith(prefix)) out.push(k);
      }
      return out;
    },
  };
}

export function createIndexedDbStorage(factory: IDBFactory, dbName = 'fgck-offline-store'): StorageAdapter {
  const STORE = 'kv';
  let dbPromise: Promise<IDBDatabase> | null = null;

  const open = (): Promise<IDBDatabase> => {
    if (dbPromise === null) {
      dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const req = factory.open(dbName, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      });
    }
    return dbPromise;
  };

  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  };

  return {
    async get(key) {
      const v = await run<unknown>('readonly', (s) => s.get(key));
      return typeof v === 'string' ? v : null;
    },
    async set(key, value) {
      await run<IDBValidKey>('readwrite', (s) => s.put(value, key));
    },
    async remove(key) {
      await run<undefined>('readwrite', (s) => s.delete(key));
    },
    async keys(prefix = '') {
      const all = await run<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
      return all.filter((k): k is string => typeof k === 'string' && k.startsWith(prefix));
    },
  };
}

/** IndexedDB when available, else localStorage, else memory (nothing persists). */
export function createDefaultStorage(): StorageAdapter {
  const g = globalThis as unknown as { indexedDB?: IDBFactory; localStorage?: StorageLike };
  try {
    if (g.indexedDB) return createIndexedDbStorage(g.indexedDB);
  } catch {
    /* fall through */
  }
  try {
    if (g.localStorage) return createLocalStorageAdapter(g.localStorage);
  } catch {
    /* fall through */
  }
  return createMemoryStorage();
}

// ------------------------------------------------------------- Bible types

export interface BibleTranslationInfo {
  /** Short unique id, e.g. "KJV". Letters, digits, "_" or "-". */
  id: string;
  name: string;
  language: BibleLanguage;
}

/** Verses of one chapter; index 0 is verse 1. null = verse not available locally. */
export type ChapterVerses = Array<string | null>;
/** Chapter number (as string) -> verses. */
export type BookVerses = Record<string, ChapterVerses>;

export interface BiblePack {
  info: BibleTranslationInfo;
  books: Partial<Record<BookId, BookVerses>>;
}

export interface PassageVerse {
  chapter: number;
  verse: number;
  text: string;
}

export interface Passage {
  ref: ScriptureRef;
  translationId: string;
  translationName: string;
  language: BibleLanguage;
  verses: PassageVerse[];
  /** True if any verse in the requested range is not available locally. */
  missing: boolean;
}

export interface VerseHit {
  ref: ScriptureRef;
  translationId: string;
  text: string;
  /** 0..1 */
  score: number;
}

export interface SlideOptions {
  translationId?: string;
  /** Add the other language (from CHURCH_PROFILE.languages) under each verse, where installed. */
  bilingual?: boolean;
  secondaryTranslationId?: string;
  maxVersesPerSlide?: number;
  maxCharsPerSlide?: number;
}

export interface SpeechSuggestionOptions extends SlideOptions {
  /** Ignore citations below this confidence. Default 0.5. */
  minConfidence?: number;
  /** Default 5. */
  maxSuggestions?: number;
}

// ----------------------------------------------------------------- Song types

export interface SongSection {
  name: string;
  lines: string[];
}

export interface SongRecord {
  id: string;
  title: string;
  language: BibleLanguage | 'mixed';
  sections: SongSection[];
  author?: string;
  /** Where the words came from. */
  source?: { name: string; url: string };
  tags: string[];
  /** Id of the same song in the other language, for bilingual display. */
  pairedSongId?: string;
  updatedAt: number;
  origin: 'local' | 'ai';
}

export interface SongInput {
  source?: { name: string; url: string };
  id?: string;
  title: string;
  /** Raw lyrics text; parsed into sections. Ignored if `sections` is given. */
  text?: string;
  sections?: SongSection[];
  language?: BibleLanguage | 'mixed';
  author?: string;
  tags?: string[];
  pairedSongId?: string;
  origin?: 'local' | 'ai';
}

export interface SongHit {
  song: SongRecord;
  /** 0..1 */
  score: number;
  matchedOn: 'title' | 'lyrics';
}

// ----------------------------------------------------------- text utilities

const SW_WORDS = new Set([
  'na', 'ya', 'wa', 'kwa', 'ni', 'bwana', 'mungu', 'yesu', 'sisi', 'wewe', 'mimi', 'utukufu', 'aleluya',
  'moyo', 'wako', 'wangu', 'wetu', 'katika', 'kwenye', 'milele', 'baba', 'roho', 'mtakatifu', 'tunakuabudu',
]);
const EN_WORDS = new Set([
  'the', 'and', 'you', 'my', 'lord', 'god', 'your', 'we', 'i', 'is', 'of', 'to', 'in', 'for', 'with', 'jesus',
  'holy', 'praise', 'heart', 'love',
]);

/** Heuristic language guess for lyrics. */
export function detectLanguage(text: string): BibleLanguage | 'mixed' {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  let sw = 0;
  let en = 0;
  for (const w of words) {
    if (SW_WORDS.has(w)) sw += 1;
    if (EN_WORDS.has(w)) en += 1;
  }
  if (sw >= 2 && sw > en * 1.5) return 'sw';
  if (en >= 2 && en > sw * 1.5) return 'en';
  return 'mixed';
}

function slugify(s: string): string {
  const slug = s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'song' : slug.slice(0, 60);
}

function normalizeForSearch(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim();
}

const SECTION_HEADER =
  /^\[?\s*(verse|chorus|bridge|pre-?chorus|refrain|intro|outro|ending|tag|interlude|kiitikio|ubeti|utangulizi|daraja)\s*(\d+)?\s*\]?\s*:?\s*$/i;

function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

/**
 * Split pasted lyrics into sections. Blank lines separate blocks; header
 * lines such as "Chorus", "[Verse 2]" or "Kiitikio:" name the next block.
 * Unnamed blocks become "Verse 1", "Verse 2", ... A header with no lines
 * after it repeats the earlier section of that name (e.g. a chorus repeat).
 */
export function parseSongText(text: string): SongSection[] {
  const sections: SongSection[] = [];
  let lines: string[] = [];
  let pendingName: string | null = null;
  let verseCount = 0;

  const flush = (): void => {
    if (lines.length > 0) {
      const name = pendingName ?? `Verse ${(verseCount += 1)}`;
      sections.push({ name, lines });
    } else if (pendingName !== null) {
      const earlier = sections.find((s) => s.name.toLowerCase() === pendingName?.toLowerCase());
      if (earlier) sections.push({ name: earlier.name, lines: earlier.lines.slice() });
    }
    lines = [];
    pendingName = null;
  };

  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (line === '') {
      if (lines.length > 0) flush();
      continue;
    }
    const header = SECTION_HEADER.exec(line);
    if (header) {
      flush();
      const label = titleCase(header[1].replace('-', ''));
      pendingName = header[2] ? `${label} ${header[2]}` : label;
      continue;
    }
    lines.push(line);
  }
  flush();
  return sections;
}

export function sectionsToSlides(idPrefix: string, sections: readonly SongSection[], maxLinesPerSlide = 4): SlideItem[] {
  const per = Math.max(1, Math.floor(maxLinesPerSlide));
  const slides: SlideItem[] = [];
  sections.forEach((section, si) => {
    for (let ci = 0, start = 0; start < section.lines.length; ci += 1, start += per) {
      slides.push({
        id: `${idPrefix}:${si}:${ci}`,
        kind: 'lyric',
        section: ci === 0 ? section.name : `${section.name} (cont.)`,
        lines: section.lines.slice(start, start + per),
      });
    }
  });
  return slides;
}

export function songToSlides(song: SongRecord, maxLinesPerSlide = 4): SlideItem[] {
  return sectionsToSlides(`song:${song.id}`, song.sections, maxLinesPerSlide);
}

// -------------------------------------------------------------- seed data

function sparse(verses: Record<number, string>): ChapterVerses {
  const max = Math.max(...Object.keys(verses).map(Number));
  const arr: ChapterVerses = Array.from({ length: max }, () => null);
  for (const [k, v] of Object.entries(verses)) arr[Number(k) - 1] = v;
  return arr;
}

/** A few well-known KJV (public domain) verses so lookups work before a full Bible is imported. */
export const SEED_KJV_PACK: BiblePack = {
  info: { id: 'KJV', name: 'King James Version (sample verses)', language: 'en' },
  books: {
    GEN: { '1': sparse({ 1: 'In the beginning God created the heaven and the earth.' }) },
    PSA: {
      '23': sparse({
        1: 'The LORD is my shepherd; I shall not want.',
        2: 'He maketh me to lie down in green pastures: he leadeth me beside the still waters.',
        3: "He restoreth my soul: he leadeth me in the paths of righteousness for his name's sake.",
        4: 'Yea, though I walk through the valley of the shadow of death, I will fear no evil: for thou art with me; thy rod and thy staff they comfort me.',
        5: 'Thou preparest a table before me in the presence of mine enemies: thou anointest my head with oil; my cup runneth over.',
        6: 'Surely goodness and mercy shall follow me all the days of my life: and I will dwell in the house of the LORD for ever.',
      }),
    },
    JHN: {
      '3': sparse({
        16: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.',
        17: 'For God sent not his Son into the world to condemn the world; but that the world through him might be saved.',
      }),
    },
    ROM: {
      '8': sparse({
        28: 'And we know that all things work together for good to them that love God, to them who are the called according to his purpose.',
      }),
    },
    '1CO': {
      '13': sparse({
        4: 'Charity suffereth long, and is kind; charity envieth not; charity vaunteth not itself, is not puffed up,',
        5: 'Doth not behave itself unseemly, seeketh not her own, is not easily provoked, thinketh no evil;',
        6: 'Rejoiceth not in iniquity, but rejoiceth in the truth;',
        7: 'Beareth all things, believeth all things, hopeth all things, endureth all things.',
      }),
    },
    PHP: { '4': sparse({ 13: 'I can do all things through Christ which strengtheneth me.' }) },
  },
};

// -------------------------------------------------------------- the store

const K_BIBLE_INDEX = 'bible:index';
const bookKey = (translationId: string, bookId: string): string => `bible:${translationId}:${bookId}`;
const songKey = (id: string): string => `song:${id}`;
const VALID_TRANSLATION_ID = /^[A-Za-z0-9_-]{1,24}$/;

export interface BibleStoreOptions {
  storage?: StorageAdapter;
  /** Install SEED_KJV_PACK when no Bible is installed yet. Default true. */
  seedSampleVerses?: boolean;
  now?: () => number;
}

export class BibleStore {
  private readonly storage: StorageAdapter;
  private readonly seedSamples: boolean;
  private readonly clock: () => number;
  private translations: BibleTranslationInfo[] = [];
  private readonly bookCache = new Map<string, BookVerses | null>();
  private readonly songs = new Map<string, SongRecord>();
  private initPromise: Promise<void> | null = null;

  constructor(options: BibleStoreOptions = {}) {
    this.storage = options.storage ?? createDefaultStorage();
    this.seedSamples = options.seedSampleVerses ?? true;
    this.clock = options.now ?? (() => Date.now());
  }

  /** Load the local index and songs. Safe to call repeatedly; other methods call it for you. */
  init(): Promise<void> {
    if (this.initPromise === null) this.initPromise = this.load();
    return this.initPromise;
  }

  private async load(): Promise<void> {
    this.translations = await this.readJson<BibleTranslationInfo[]>(K_BIBLE_INDEX, []);
    if (this.translations.length === 0 && this.seedSamples) {
      await this.writePack(SEED_KJV_PACK);
    }
    for (const key of await this.storage.keys('song:')) {
      const song = await this.readJson<SongRecord | null>(key, null);
      if (song && typeof song.id === 'string') this.songs.set(song.id, song);
    }
  }

  private async readJson<T>(key: string, fallback: T): Promise<T> {
    try {
      const raw = await this.storage.get(key);
      return raw === null ? fallback : (JSON.parse(raw) as T);
    } catch {
      return fallback;
    }
  }

  // ------------------------------------------------------------ Bible data

  async listBibles(): Promise<BibleTranslationInfo[]> {
    await this.init();
    return this.translations.map((t) => ({ ...t }));
  }

  /** One whole installed translation (the wanted one, else the default), for the verse detector. null = none. */
  async exportPack(translationId?: string): Promise<BiblePack | null> {
    await this.init();
    const info = this.resolveTranslation(translationId);
    if (info === null) return null;
    const books: Partial<Record<BookId, BookVerses>> = {};
    for (const id of BOOK_IDS) {
      const book = await this.loadBook(info.id, id);
      if (book) books[id] = book;
    }
    return { info, books };
  }

  /** Import (or replace, book by book) a translation. Invalid books/chapters are skipped. */
  async importBible(pack: BiblePack): Promise<{ booksImported: number }> {
    await this.init();
    return this.writePack(pack);
  }

  /** Import flat rows, e.g. from a CSV/JSON dump. `book` may be an id or any book name/abbreviation. */
  async importBibleRows(
    info: BibleTranslationInfo,
    rows: ReadonlyArray<{ book: string; chapter: number; verse: number; text: string }>,
  ): Promise<{ booksImported: number; skipped: number }> {
    const books: Partial<Record<BookId, BookVerses>> = {};
    let skipped = 0;
    for (const row of rows) {
      const book = getBook(row.book.toUpperCase()) ?? resolveBook(row.book);
      if (!book || !Number.isInteger(row.chapter) || !Number.isInteger(row.verse) || row.chapter < 1 || row.verse < 1) {
        skipped += 1;
        continue;
      }
      const bv = (books[book.id] ??= {});
      const ch = (bv[String(row.chapter)] ??= []);
      while (ch.length < row.verse) ch.push(null);
      ch[row.verse - 1] = row.text;
    }
    const { booksImported } = await this.importBible({ info, books });
    return { booksImported, skipped };
  }

  async removeBible(translationId: string): Promise<void> {
    await this.init();
    for (const id of BOOK_IDS) {
      await this.storage.remove(bookKey(translationId, id));
      this.bookCache.delete(bookKey(translationId, id));
    }
    this.translations = this.translations.filter((t) => t.id !== translationId);
    await this.storage.set(K_BIBLE_INDEX, JSON.stringify(this.translations));
  }

  private async writePack(pack: BiblePack): Promise<{ booksImported: number }> {
    const { info } = pack;
    if (!VALID_TRANSLATION_ID.test(info.id)) throw new Error(`Invalid translation id: ${info.id}`);
    if (info.language !== 'en' && info.language !== 'sw') throw new Error(`Unsupported language: ${String(info.language)}`);

    let booksImported = 0;
    for (const id of BOOK_IDS) {
      const raw = pack.books[id];
      const book = getBook(id);
      if (!raw || !book) continue;
      const clean: BookVerses = {};
      for (const [chKey, verses] of Object.entries(raw)) {
        const chNum = Number(chKey);
        if (!Number.isInteger(chNum) || chNum < 1 || chNum > book.chapters || !Array.isArray(verses)) continue;
        clean[String(chNum)] = verses.map((v) => (typeof v === 'string' && v.trim() !== '' ? v : null));
      }
      if (Object.keys(clean).length === 0) continue;
      await this.storage.set(bookKey(info.id, id), JSON.stringify(clean));
      this.bookCache.set(bookKey(info.id, id), clean);
      booksImported += 1;
    }

    const entry: BibleTranslationInfo = { id: info.id, name: info.name, language: info.language };
    this.translations = [...this.translations.filter((t) => t.id !== info.id), entry];
    await this.storage.set(K_BIBLE_INDEX, JSON.stringify(this.translations));
    return { booksImported };
  }

  private async loadBook(translationId: string, bookId: BookId): Promise<BookVerses | null> {
    const key = bookKey(translationId, bookId);
    if (this.bookCache.has(key)) return this.bookCache.get(key) ?? null;
    const data = await this.readJson<BookVerses | null>(key, null);
    this.bookCache.set(key, data);
    return data;
  }

  /** Requested id -> profile default -> first installed. */
  private resolveTranslation(preferred?: string): BibleTranslationInfo | null {
    const find = (id: string | undefined): BibleTranslationInfo | undefined =>
      id === undefined ? undefined : this.translations.find((t) => t.id.toLowerCase() === id.toLowerCase());
    return find(preferred) ?? find(CHURCH_PROFILE.defaultBible) ?? this.translations[0] ?? null;
  }

  /** Installed translation in the other congregation language, if any. */
  private resolveSecondary(primary: BibleTranslationInfo, preferred?: string): BibleTranslationInfo | null {
    if (preferred !== undefined) {
      const hit = this.translations.find((t) => t.id.toLowerCase() === preferred.toLowerCase());
      if (hit && hit.id !== primary.id) return hit;
    }
    const otherLang = CHURCH_PROFILE.languages.find((l) => l !== primary.language);
    if (otherLang === undefined) return null;
    return this.translations.find((t) => t.language === otherLang) ?? null;
  }

  async getPassage(ref: ScriptureRef, translationId?: string): Promise<Passage | null> {
    await this.init();
    const info = this.resolveTranslation(translationId);
    if (info === null) return null;
    const book = await this.loadBook(info.id, ref.bookId);

    const verses: PassageVerse[] = [];
    let missing = false;
    const lastChapter = ref.chapterEnd ?? ref.chapter;
    for (let ch = ref.chapter; ch <= lastChapter; ch += 1) {
      const arr = book?.[String(ch)];
      if (!arr) {
        missing = true;
        continue;
      }
      let from = 1;
      let to = arr.length;
      if (ref.verseStart !== null) {
        if (ch === ref.chapter) from = ref.verseStart;
        if (ref.chapterEnd === null) to = ref.verseEnd ?? ref.verseStart;
        else if (ch === lastChapter && ref.verseEnd !== null) to = ref.verseEnd;
      }
      for (let v = from; v <= to; v += 1) {
        const text = arr[v - 1];
        if (typeof text === 'string' && text !== '') verses.push({ chapter: ch, verse: v, text });
        else missing = true;
      }
    }
    return { ref, translationId: info.id, translationName: info.name, language: info.language, verses, missing };
  }

  /** Parse typed/spoken text and fetch the first confident citation's passage. Offline. */
  async lookupByText(
    text: string,
    translationId?: string,
  ): Promise<{ citation: ParsedCitation; passage: Passage } | null> {
    const citation = parseCitation(text);
    if (citation === null) return null;
    const passage = await this.getPassage(citation.ref, translationId);
    return passage === null ? null : { citation, passage };
  }

  /**
   * Convert a reference to Scripture slides. Returns [] if no verse text is
   * installed locally. Bilingual verses are one line each: "primary // secondary".
   * Slide `section` is the verse span (e.g. "John 3:16-17");
   * `ref` adds the translation, e.g. "John 3:16-17 (KJV / SUV)".
   */
  async refToSlides(ref: ScriptureRef, options: SlideOptions = {}): Promise<SlideItem[]> {
    const primary = await this.getPassage(ref, options.translationId);
    if (primary === null || primary.verses.length === 0) return [];

    let secondary: Passage | null = null;
    if (options.bilingual === true) {
      const info = this.resolveSecondary(
        { id: primary.translationId, name: primary.translationName, language: primary.language },
        options.secondaryTranslationId,
      );
      if (info !== null) {
        const p = await this.getPassage(ref, info.id);
        if (p !== null && p.verses.length > 0) secondary = p;
      }
    }

    const maxVerses = Math.max(1, Math.floor(options.maxVersesPerSlide ?? 3));
    const maxChars = Math.max(40, Math.floor(options.maxCharsPerSlide ?? 260));
    const secondaryByKey = new Map<string, string>();
    for (const v of secondary?.verses ?? []) secondaryByKey.set(`${v.chapter}:${v.verse}`, v.text);

    const groups: PassageVerse[][] = [];
    let current: PassageVerse[] = [];
    let chars = 0;
    for (const v of primary.verses) {
      const len = v.text.length + (secondaryByKey.get(`${v.chapter}:${v.verse}`)?.length ?? 0);
      if (current.length > 0 && (current.length >= maxVerses || chars + len > maxChars)) {
        groups.push(current);
        current = [];
        chars = 0;
      }
      current.push(v);
      chars += len;
    }
    if (current.length > 0) groups.push(current);

    const tag = secondary ? `${primary.translationId} / ${secondary.translationId}` : primary.translationId;
    const idTag = secondary ? `${primary.translationId}+${secondary.translationId}` : primary.translationId;

    return groups.map((group): SlideItem => {
      const first = group[0];
      const last = group[group.length - 1];
      const sliceRef: ScriptureRef =
        first.chapter === last.chapter
          ? makeRef(ref.bookId, first.chapter, first.verse, last.verse === first.verse ? null : last.verse)
          : { bookId: ref.bookId, chapter: first.chapter, verseStart: first.verse, chapterEnd: last.chapter, verseEnd: last.verse };
      const label = formatRef(sliceRef, primary.language);
      const numbered = group.length > 1;
      const lines: string[] = [];
      for (const v of group) {
        const primaryLine = numbered ? `${v.verse} ${v.text}` : v.text;
        const second = secondaryByKey.get(`${v.chapter}:${v.verse}`);
        // "primary // secondary" is the bilingual line format render/outputs.ts splits and colours.
        lines.push(second !== undefined ? `${primaryLine} // ${second}` : primaryLine);
      }
      return {
        id: `scripture:${idTag}:${refKey(sliceRef)}`,
        kind: 'scripture',
        section: label,
        lines,
        ref: `${label} (${tag})`,
      };
    });
  }

  /** Offline keyword search over installed Bible text (all words must match; falls back to any word). */
  async searchVerses(
    query: string,
    options: { translationId?: string; limit?: number } = {},
  ): Promise<VerseHit[]> {
    await this.init();
    const info = this.resolveTranslation(options.translationId);
    if (info === null) return [];
    const words = Array.from(new Set(normalizeForSearch(query).split(' ').filter((w) => w.length >= 3)));
    if (words.length === 0) return [];
    const phrase = words.join(' ');
    const limit = Math.max(1, options.limit ?? 20);

    const all: VerseHit[] = [];
    for (const bookId of BOOK_IDS) {
      const book = await this.loadBook(info.id, bookId);
      if (!book) continue;
      for (const [chKey, verses] of Object.entries(book)) {
        verses.forEach((text, idx) => {
          if (typeof text !== 'string') return;
          const norm = normalizeForSearch(text);
          const matched = words.filter((w) => norm.includes(w)).length;
          if (matched === 0) return;
          let score = matched / words.length;
          if (norm.includes(phrase)) score = Math.min(1, score + 0.25);
          all.push({ ref: makeRef(bookId, Number(chKey), idx + 1), translationId: info.id, text, score });
        });
      }
    }
    const strict = all.filter((h) => h.score >= 1);
    const pool = strict.length > 0 ? strict : all;
    return pool.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /**
   * Spoken Scripture assist: find citations in a transcript and return them as
   * suggestions. Only citations whose verse text exists locally are returned.
   * Each suggestion's slide covers the first slide of the passage (long ranges
   * continue via refToSlides once the operator accepts). Nothing goes live here.
   */
  async suggestFromSpeech(text: string, options: SpeechSuggestionOptions = {}): Promise<SuggestionItem[]> {
    await this.init();
    const minConfidence = options.minConfidence ?? 0.5;
    const max = Math.max(1, options.maxSuggestions ?? 5);
    const out = new Map<string, SuggestionItem>();

    for (const citation of findCitations(text)) {
      if (citation.confidence < minConfidence) continue;
      const slides = await this.refToSlides(citation.ref, {
        ...options,
        maxVersesPerSlide: options.maxVersesPerSlide ?? 4,
        maxCharsPerSlide: options.maxCharsPerSlide ?? 420,
      });
      if (slides.length === 0) continue;
      const info = this.resolveTranslation(options.translationId);
      const tid = info?.id ?? 'local';
      const id = `speech_verse:${tid}:${refKey(citation.ref)}`;
      const prior = out.get(id);
      if (prior && prior.confidence >= citation.confidence) continue;
      out.set(id, {
        id,
        source: 'speech_verse',
        label: `${formatRef(citation.ref, info?.language ?? 'en')} (${tid})`,
        confidence: citation.confidence,
        slide: slides[0],
      });
    }
    return Array.from(out.values())
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, max);
  }

  // ------------------------------------------------------------------ songs

  async listSongs(): Promise<SongRecord[]> {
    await this.init();
    return Array.from(this.songs.values()).sort((a, b) => a.title.localeCompare(b.title));
  }

  async getSong(id: string): Promise<SongRecord | null> {
    await this.init();
    return this.songs.get(id) ?? null;
  }

  async saveSong(input: SongInput): Promise<SongRecord> {
    await this.init();
    const sections = input.sections ?? parseSongText(input.text ?? '');
    const cleanSections = sections
      .map((s) => ({ name: s.name.trim() || 'Verse', lines: s.lines.map((l) => l.trim()).filter((l) => l !== '') }))
      .filter((s) => s.lines.length > 0);
    const title = input.title.trim();
    if (title === '') throw new Error('Song title is required');

    let id = input.id;
    if (id === undefined) {
      const base = slugify(title);
      id = base;
      for (let n = 2; this.songs.has(id); n += 1) id = `${base}-${n}`;
    }
    const existing = this.songs.get(id);
    const song: SongRecord = {
      id,
      title,
      language: input.language ?? detectLanguage(cleanSections.flatMap((s) => s.lines).join(' ')),
      sections: cleanSections,
      author: input.author ?? existing?.author,
      source: input.source ?? existing?.source,
      tags: input.tags ?? existing?.tags ?? [],
      pairedSongId: input.pairedSongId ?? existing?.pairedSongId,
      updatedAt: this.clock(),
      origin: input.origin ?? existing?.origin ?? 'local',
    };
    this.songs.set(id, song);
    await this.storage.set(songKey(id), JSON.stringify(song));
    return song;
  }

  async deleteSong(id: string): Promise<void> {
    await this.init();
    this.songs.delete(id);
    await this.storage.remove(songKey(id));
  }

  /** Link two songs (e.g. English + Kiswahili versions) so they can be shown together offline. */
  async pairSongs(idA: string, idB: string): Promise<boolean> {
    await this.init();
    const a = this.songs.get(idA);
    const b = this.songs.get(idB);
    if (!a || !b || idA === idB) return false;
    await this.saveSong({ ...a, id: a.id, title: a.title, sections: a.sections, pairedSongId: b.id });
    await this.saveSong({ ...b, id: b.id, title: b.title, sections: b.sections, pairedSongId: a.id });
    return true;
  }

  /** Offline song search by title and lyrics. */
  async searchSongs(query: string, limit = 10): Promise<SongHit[]> {
    await this.init();
    const q = normalizeForSearch(query);
    if (q === '') return [];
    const words = q.split(' ').filter((w) => w.length >= 2);
    const hits: SongHit[] = [];
    for (const song of this.songs.values()) {
      const title = normalizeForSearch(song.title);
      const lyrics = normalizeForSearch(song.sections.flatMap((s) => s.lines).join(' '));
      let score = 0;
      let matchedOn: 'title' | 'lyrics' = 'lyrics';
      if (title === q) {
        score = 1;
        matchedOn = 'title';
      } else if (title.startsWith(q)) {
        score = 0.85;
        matchedOn = 'title';
      } else if (title.includes(q)) {
        score = 0.7;
        matchedOn = 'title';
      } else if (lyrics.includes(q)) {
        score = 0.55;
      } else if (words.length > 0) {
        const inTitle = words.filter((w) => title.includes(w)).length;
        const inLyrics = words.filter((w) => lyrics.includes(w)).length;
        const best = Math.max(inTitle, inLyrics) / words.length;
        score = best * 0.45;
        matchedOn = inTitle >= inLyrics ? 'title' : 'lyrics';
      }
      if (score >= 0.2) hits.push({ song, score, matchedOn });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
