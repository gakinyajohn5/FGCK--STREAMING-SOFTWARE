/** Small read-only helpers over a BibleIndex. */
import type { BibleIndex } from './types';

export function chapterCount(b: BibleIndex, book: string): number {
  const chs = b.books[book];
  // The highest chapter number, so an incomplete imported Bible (say only chapter 8 of a book) still works.
  return chs ? Math.max(0, ...Object.keys(chs).map(Number)) : 0;
}

export function verseCount(b: BibleIndex, book: string, chapter: number): number {
  return b.books[book]?.[String(chapter)]?.length ?? 0;
}

export function verseText(b: BibleIndex, book: string, chapter: number, verse: number): string | null {
  const t = b.books[book]?.[String(chapter)]?.[verse - 1];
  return typeof t === 'string' && t.length > 0 ? t : null;
}

/** Text of verse..verseEnd joined with a space; null when the first verse is missing. */
export function rangeText(b: BibleIndex, book: string, chapter: number, verse: number, verseEnd?: number): string | null {
  const last = verseEnd !== undefined && verseEnd > verse ? verseEnd : verse;
  const parts: string[] = [];
  for (let v = verse; v <= last; v++) {
    const t = verseText(b, book, chapter, v);
    if (t) parts.push(t);
    else if (v === verse) return null;
  }
  return parts.join(' ');
}
