/** Shared types for the voice detector (no DOM, no Electron: runs in a worker, on the main thread and in tests). */

export type VoiceLang = 'en' | 'sw';

/** A verse (or a run of verses) by book id (GEN..REV, the ids in app/data/book-names.json), chapter and verse numbers. */
export interface VerseRefData {
  book: string;
  chapter: number;
  /** null = the whole chapter was named */
  verseStart: number | null;
  verseEnd: number | null;
}

export type SuggestionKind = 'reference' | 'quote';

/** One card for the operator. Never shown on the projector by itself: the operator clicks it. */
export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  ref: VerseRefData;
  /** Canonical English label that the app's existing citation parser understands, e.g. "John 3:16-18". */
  label: string;
  /** 0..1 */
  confidence: number;
  /** The words that triggered it (a short excerpt of what was heard). */
  heard: string;
  /** First verse text (from the installed Bible) so the operator can check it at a glance; may be empty. */
  preview: string;
  at: number;
  /** Id of an earlier, less exact card that this one replaces (for example "John 3" -> "John 3:16"). */
  supersedes?: string;
}

/** Same shape as app/data/kjv.pack.json and the packs the Bible importer accepts. */
export interface PackData {
  info: { id: string; name: string; language: string };
  books: Record<string, Record<string, string[]>>;
}

export type ToDetector =
  | { type: 'init'; packs: PackData[]; threshold?: number; cooldownMs?: number }
  | { type: 'text'; text: string; final: boolean }
  | { type: 'threshold'; value: number }
  | { type: 'reset' };

export type FromDetector =
  | { type: 'ready'; verses: number; packs: string[] }
  | { type: 'suggest'; suggestions: Suggestion[] }
  | { type: 'error'; message: string };
