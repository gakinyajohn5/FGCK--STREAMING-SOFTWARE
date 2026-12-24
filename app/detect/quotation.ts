/**
 * Quotation strategy: finds the verse whose words match what was heard. In-memory inverted index (no native module),
 * BM25 to pick candidates, then a closer check (word coverage + neighbouring-word pairs) to give a confidence.
 */
import { verseText } from './bible';
import { isContent, wordsOf } from './text';
import type { BibleIndex } from './types';

export interface QuoteHit {
  book: string;
  chapter: number;
  verse: number;
  /** 0..1 */
  confidence: number;
}

interface Doc {
  book: string;
  chapter: number;
  verse: number;
}

const K1 = 1.2;
const B = 0.75;
const MIN_CONTENT = 3;
const TOP = 15;

/** How well a verse explains the heard words. */
function closeness(q: string[], qContent: string[], v: string[]): number {
  const vSet = new Set(v);
  const vContent = new Set(v.filter(isContent));
  const matched = qContent.filter((w) => vSet.has(w)).length;
  const qCover = matched / qContent.length;
  const pairs = new Set<string>();
  for (let i = 0; i + 1 < v.length; i++) pairs.add(`${v[i]} ${v[i + 1]}`);
  let pairHits = 0;
  for (let i = 0; i + 1 < q.length; i++) if (pairs.has(`${q[i]} ${q[i + 1]}`)) pairHits++;
  const pairRatio = q.length > 1 ? pairHits / (q.length - 1) : 0;
  const vCover = vContent.size ? Math.min(1, matched / vContent.size) : 0;
  const lengthFactor = Math.min(1, Math.sqrt(qContent.length / 6));
  let score = (0.55 * qCover + 0.3 * pairRatio + 0.15 * vCover) * lengthFactor;
  // Very short quotes must follow the verse word for word, or they are just common words.
  if (qContent.length < 5 && pairRatio < 0.6) score *= 0.6;
  return score;
}

export class QuotationIndex {
  private docs: Doc[] = [];
  private lens: number[] = [];
  private postings = new Map<string, number[]>();
  private avgLen = 1;

  constructor(readonly bible: BibleIndex) {
    let total = 0;
    for (const [book, chapters] of Object.entries(bible.books)) {
      for (const [ch, verses] of Object.entries(chapters)) {
        verses.forEach((text, i) => {
          if (typeof text !== 'string' || !text) return;
          const id = this.docs.length;
          this.docs.push({ book, chapter: Number(ch), verse: i + 1 });
          const terms = new Set<string>();
          let n = 0;
          for (const w of wordsOf(text)) {
            if (!isContent(w)) continue;
            n++;
            terms.add(w);
          }
          this.lens.push(n);
          total += n;
          for (const t of terms) {
            const list = this.postings.get(t);
            if (list) list.push(id);
            else this.postings.set(t, [id]);
          }
        });
      }
    }
    this.avgLen = this.docs.length ? total / this.docs.length : 1;
  }

  get size(): number {
    return this.docs.length;
  }

  private queryParts(text: string): { q: string[]; content: string[] } {
    const q = wordsOf(text);
    return { q, content: [...new Set(q.filter(isContent))] };
  }

  /** Best verse for the heard text, or null. Long texts are checked in windows of 30 words. */
  search(heard: string, minConfidence = 0.3): QuoteHit | null {
    const all = wordsOf(heard);
    if (all.length < MIN_CONTENT) return null;
    const windows: string[][] = [];
    if (all.length <= 45) windows.push(all);
    else for (let s = 0; s < all.length - 10; s += 10) windows.push(all.slice(s, s + 30));
    let best: QuoteHit | null = null;
    for (const w of windows) {
      const hit = this.searchWords(w, MIN_CONTENT);
      if (hit && hit.confidence >= minConfidence && (!best || hit.confidence > best.confidence)) best = hit;
    }
    return best;
  }

  private searchWords(q: string[], minContent: number): QuoteHit | null {
    const content = [...new Set(q.filter(isContent))];
    if (content.length < minContent) return null;
    const scores = new Map<number, number>();
    const N = this.docs.length;
    for (const term of content) {
      const list = this.postings.get(term);
      if (!list || list.length > N * 0.2) continue;
      const idf = Math.log(1 + (N - list.length + 0.5) / (list.length + 0.5));
      for (const id of list) {
        const norm = K1 * (1 - B + (B * this.lens[id]) / this.avgLen);
        scores.set(id, (scores.get(id) ?? 0) + (idf * (K1 + 1)) / (1 + norm));
      }
    }
    if (scores.size === 0) return null;
    const top = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP);
    const ranked: Array<{ id: number; conf: number }> = [];
    for (const [id] of top) {
      const d = this.docs[id];
      const text = verseText(this.bible, d.book, d.chapter, d.verse);
      if (!text) continue;
      ranked.push({ id, conf: closeness(q, content, wordsOf(text)) });
    }
    ranked.sort((a, b) => b.conf - a.conf);
    const first = ranked[0];
    if (!first) return null;
    let conf = first.conf;
    // Two verses that fit almost equally well (parallel passages): not sure which one was meant.
    if (ranked[1] && ranked[1].conf >= first.conf * 0.92) conf *= 0.8;
    const d = this.docs[first.id];
    return { book: d.book, chapter: d.chapter, verse: d.verse, confidence: Math.min(1, conf) };
  }

  /** Reading mode: only the verses of one chapter are candidates, so three heard content words are enough. */
  searchChapter(heard: string, book: string, chapter: number): QuoteHit | null {
    const q = wordsOf(heard);
    const content = [...new Set(q.filter(isContent))];
    if (content.length < 3) return null;
    const verses = this.bible.books[book]?.[String(chapter)];
    if (!verses) return null;
    let best: QuoteHit | null = null;
    verses.forEach((text, i) => {
      if (typeof text !== 'string' || !text) return;
      const conf = closeness(q, content, wordsOf(text));
      if (!best || conf > best.confidence) best = { book, chapter, verse: i + 1, confidence: Math.min(1, conf) };
    });
    return best;
  }
}
