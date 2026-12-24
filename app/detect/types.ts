/** Shared types of the verse detector (pure TypeScript: no audio, no UI). */

/**
 * The Bible text the detector reads. Same shape as the app's Bible packs (`app/data/*.pack.json`,
 * written by tools/bible): `books[USFM id][chapter number as text][verse index 0 = verse 1]`.
 * A `null` verse means "not available locally". A loaded pack can be passed in as it is.
 */
export interface BibleIndex {
  info: {
    /** Translation id, for example "KJV". */
    id: string;
    name: string;
    /** "en", "sw", ... */
    language: string;
  };
  books: Record<string, Record<string, Array<string | null>>>;
}

export interface VerseRef {
  /** USFM book id, for example "JHN". */
  book: string;
  chapter: number;
  verse: number;
  verseEnd?: number;
}

export type Strategy = 'direct' | 'quotation' | 'reading';

export interface Detection {
  id: string;
  ref: { book: string; chapter: number; verse: number; verseEnd?: number };
  text: string;
  translation: string;
  strategy: Strategy;
  /** 0..1 */
  confidence: number;
  /** The words that were heard and led to this detection. */
  heard: string;
  /** Milliseconds since 1970 (from the detector clock). */
  at: number;
}

export interface TranslationInfo {
  id: string;
  name: string;
  /** Other spoken names, for example ["new international version"]. */
  aliases?: string[];
}

export interface ReadingState {
  book: string;
  chapter: number;
  verse: number;
}

export interface Detector {
  /** AI 4 calls this with the partial and the final transcript. */
  push(text: string, final: boolean): void;
  /** Returns the unsubscribe function. */
  onDetection(cb: (d: Detection) => void): () => void;
  /** 0..1, default 0.6 */
  setThreshold(n: number): void;
  setTranslation(id: string): void;
  /** Forget the loaded Bible text (a translation was installed or replaced). */
  reload(): void;
  setLanguage(l: 'en' | 'sw'): void;
  /** Forgets buffers, candidates, cool-downs and the reading lock. Keeps threshold, translation, language. */
  reset(): void;

  // ---- additions to the fixed contract (nothing in the contract was renamed) ----
  /** "read in NIV" / "soma kwa ...": called with the translation id (only ids that exist in the app). */
  onTranslationRequest(cb: (id: string) => void): () => void;
  /** Called when reading mode starts, moves or ends (null). */
  onReading(cb: (state: ReadingState | null) => void): () => void;
  /** The reading lock now, or null. */
  reading(): ReadingState | null;
  /** Resolves when everything pushed so far has been processed (used by tests and the panel). */
  idle(): Promise<void>;
}

export interface DetectorOptions {
  /** Loads the Bible text. `translation` is undefined for the default one. */
  loadBible(translation?: string): Promise<BibleIndex>;
  /** Translations that exist in the app, for the voice switch ("read in NIV"). Default: only what was loaded. */
  listTranslations?(): TranslationInfo[];
  /** Clock in ms, default Date.now (tests pass their own). */
  now?(): number;
}
