/**
 * Finds the verse that a speaker is quoting when no reference is said.
 * Words heard -> best verses in the installed Bible text, by weighted word overlap (rare words count more)
 * plus bigram (two words in a row) overlap, scored on the best stretch of the heard words so that
 * a preacher's own words around the quote do not spoil the match.
 *
 * Idea from the Rhema project's "quotation matching against known verse text" strategy; this is an
 * independent, lightweight implementation (no embeddings, no model download, works offline).
 */
import type { PackData, VerseRefData } from './types';

const STOP = new Set(
  (
    'a an and are as at be been but by do for from had has have he her him his i if in is it its me my no not of on or our ' +
    'she so that the their them then there they this to was we were what when which who will with you your ' +
    'na wa ya la kwa ni katika cha za kwamba au pia hii huyu yake wake yao'
  ).split(' '),
);

export function words(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2019']/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

/** Crude English stem so that "believeth" and "believes" meet. Only used for English text. */
export function stem(w: string): string {
  if (w.length > 5 && (w.endsWith('eth') || w.endsWith('est'))) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export interface VerseMatch {
  ref: VerseRefData;
  packId: string;
  text: string;
  confidence: number;
  /** the part of the heard words that matched */
  heard: string;
}

interface VerseRow {
  pack: number;
  book: string;
  chapter: number;
  verse: number;
  ids: Uint32Array;
  contentIdf: number;
}

export interface MatchOptions {
  /** drop matches below this (0..1) */
  minConfidence?: number;
  /** how many to return */
  limit?: number;
  /** a heard stretch needs at least this many matching content words (4 by default; 3 is accepted for a long in-order stretch) */
  minMatchedWords?: number;
}

const MAX_DF_RATIO = 0.05;

export class VerseIndex {
  private readonly vocab = new Map<string, number>();
  private readonly isStop: boolean[] = [];
  private idf: Float32Array = new Float32Array(0);
  private readonly rows: VerseRow[] = [];
  private readonly postings: number[][] = [];
  private readonly packs: PackData[] = [];
  private readonly englishPack: boolean[] = [];
  /** book id -> chapter -> verse count (from the first pack that has the book) */
  private readonly counts = new Map<string, Map<number, number>>();

  get verseCount(): number {
    return this.rows.length;
  }
  get packIds(): string[] {
    return this.packs.map((p) => p.info.id);
  }

  /** Largest verse number of a chapter, or 0 when the chapter is not in any installed Bible. */
  maxVerse = (book: string, chapter: number): number => this.counts.get(book)?.get(chapter) ?? 0;

  constructor(packs: PackData[]) {
    const df: number[] = [];
    const wordId = (w: string): number => {
      let id = this.vocab.get(w);
      if (id === undefined) {
        id = this.vocab.size;
        this.vocab.set(w, id);
        this.isStop.push(STOP.has(w));
        df.push(0);
        this.postings.push([]);
      }
      return id;
    };
    packs.forEach((pack, pi) => {
      this.packs.push(pack);
      const en = String(pack.info.language).toLowerCase().startsWith('en');
      this.englishPack.push(en);
      for (const [book, chapters] of Object.entries(pack.books)) {
        for (const [chKey, verses] of Object.entries(chapters)) {
          const chapter = Number(chKey);
          if (!Number.isFinite(chapter) || !Array.isArray(verses)) continue;
          if (!this.counts.has(book)) this.counts.set(book, new Map());
          const bookCounts = this.counts.get(book);
          if (bookCounts && !bookCounts.has(chapter)) bookCounts.set(chapter, verses.length);
          verses.forEach((text, vi) => {
            if (typeof text !== 'string') return;
            const ids = words(text).map((w) => wordId(en ? stem(w) : w));
            const seen = new Set<number>();
            const rowIndex = this.rows.length;
            for (const id of ids) {
              if (!seen.has(id)) {
                seen.add(id);
                df[id]++;
                this.postings[id].push(rowIndex);
              }
            }
            this.rows.push({ pack: pi, book, chapter, verse: vi + 1, ids: Uint32Array.from(ids), contentIdf: 0 });
          });
        }
      }
    });
    const n = Math.max(1, this.rows.length);
    this.idf = Float32Array.from(df, (d) => Math.log(1 + n / (1 + d)));
    for (const row of this.rows) {
      const seen = new Set<number>();
      let sum = 0;
      for (const id of row.ids) {
        if (!this.isStop[id] && !seen.has(id)) {
          seen.add(id);
          sum += this.idf[id];
        }
      }
      row.contentIdf = sum || 1;
    }
  }

  /** Text of one verse from the first installed Bible that has it ("" if none). */
  verseText(book: string, chapter: number, verse: number): { text: string; packId: string } {
    for (const p of this.packs) {
      const t = p.books[book]?.[String(chapter)]?.[verse - 1];
      if (typeof t === 'string') return { text: t, packId: p.info.id };
    }
    return { text: '', packId: '' };
  }

  private lookup(w: string): number {
    const plain = this.vocab.get(w);
    const stemmed = this.vocab.get(stem(w));
    // English text is stored stemmed, Kiswahili text as written.
    return stemmed ?? plain ?? -1;
  }

  /** Best verses for the heard words, strongest first. Heard text should be the last few sentences. */
  match(heard: string, opts: MatchOptions = {}): VerseMatch[] {
    const minConf = opts.minConfidence ?? 0.6;
    const limit = opts.limit ?? 3;
    const minWords = opts.minMatchedWords ?? 4;
    const spoken = words(heard);
    if (spoken.length < 6) return [];
    const q = spoken.map((w) => this.lookup(w));
    const content = new Set<number>();
    for (const id of q) if (id >= 0 && !this.isStop[id]) content.add(id);
    if (content.size < 3) return [];

    // 1. candidates: verses that share the rarer content words
    const maxDf = Math.max(50, this.rows.length * MAX_DF_RATIO);
    const score = new Map<number, number>();
    for (const id of content) {
      const list = this.postings[id];
      if (list.length > maxDf) continue;
      for (const r of list) score.set(r, (score.get(r) ?? 0) + this.idf[id]);
    }
    const top = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60);

    // 2. rescore each candidate on the best stretch of the heard words
    const best: VerseMatch[] = [];
    for (const [ri] of top) {
      const row = this.rows[ri];
      const inVerse = new Set(row.ids);
      // Kadane: reward words that are in the verse, charge for words that are not
      const gain = q.map((id) => (id < 0 ? -0.8 : inVerse.has(id) ? (this.isStop[id] ? 0.15 : this.idf[id]) : this.isStop[id] ? -0.05 : -1.2));
      let cur = 0;
      let curStart = 0;
      let bestSum = 0;
      let bs = 0;
      let be = 0;
      for (let i = 0; i < gain.length; i++) {
        if (cur <= 0) {
          cur = 0;
          curStart = i;
        }
        cur += gain[i];
        if (cur > bestSum) {
          bestSum = cur;
          bs = curStart;
          be = i + 1;
        }
      }
      if (be - bs < 7) continue; // a stretch of fewer than 7 words is too little to call a quote
      const seg = q.slice(bs, be);
      let matchedIdf = 0;
      let segIdf = 0;
      let matchedWords = 0;
      const seenSeg = new Set<number>();
      const seenHit = new Set<number>();
      for (const id of seg) {
        if (id < 0 || this.isStop[id]) {
          continue;
        }
        if (!seenSeg.has(id)) {
          seenSeg.add(id);
          segIdf += this.idf[id];
        }
        if (inVerse.has(id) && !seenHit.has(id)) {
          seenHit.add(id);
          matchedIdf += this.idf[id];
          matchedWords++;
        }
      }
      if (matchedWords < 3 || segIdf === 0) continue;
      const verseBigrams = new Set<number>();
      for (let i = 0; i + 1 < row.ids.length; i++) verseBigrams.add(row.ids[i] * 1_000_003 + row.ids[i + 1]);
      let bigramHits = 0;
      for (let i = 0; i + 1 < seg.length; i++) if (seg[i] >= 0 && seg[i + 1] >= 0 && verseBigrams.has(seg[i] * 1_000_003 + seg[i + 1])) bigramHits++;
      const P = matchedIdf / segIdf;
      const B = bigramHits / Math.max(1, seg.length - 1);
      const C = matchedIdf / row.contentIdf;
      // Three matching content words are enough only for a long, strictly in-order stretch (John 1:1 has just three).
      if (matchedWords < minWords && !(seg.length >= 12 && B >= 0.6)) continue;
      // Short stretches are weak evidence however well they fit: scale up to 10 words.
      const lengthFactor = Math.min(1, seg.length / 10);
      const confidence = Math.min(0.99, (0.5 * P + 0.3 * B + 0.2 * Math.min(1, C * 1.4)) * lengthFactor);
      if (confidence < minConf) continue;
      const verse = this.packs[row.pack].books[row.book]?.[String(row.chapter)]?.[row.verse - 1] ?? '';
      best.push({
        ref: { book: row.book, chapter: row.chapter, verseStart: row.verse, verseEnd: null },
        packId: this.packs[row.pack].info.id,
        text: verse,
        confidence: Math.round(confidence * 100) / 100,
        heard: spoken.slice(bs, be).join(' '),
      });
    }
    best.sort((a, b) => b.confidence - a.confidence);
    // the same verse in two installed Bibles is one suggestion
    const seen = new Set<string>();
    const out: VerseMatch[] = [];
    for (const m of best) {
      const key = `${m.ref.book} ${m.ref.chapter}:${m.ref.verseStart}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(m);
      if (out.length >= limit) break;
    }
    return out;
  }
}
