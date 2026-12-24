/**
 * Merger: combines what the strategies found.
 *  - overlapping candidates (same verse, or a range that contains it) are reduced to the strongest one
 *  - strategies have weights (direct highest)
 *  - evidence for the same verse adds up, and fades with time (half-life 12 s), so two weak hits in a row can count
 *  - at most one new detection per verse per 20 s
 * Explicit voice commands ("next verse") skip the threshold and the 20 s rule: the operator asked for them.
 */
import type { Strategy, VerseRef } from './types';

export interface Candidate {
  ref: VerseRef;
  strategy: Strategy;
  /** 0..1 before weighting */
  confidence: number;
  heard: string;
  explicit?: boolean;
}
export interface Emission {
  candidate: Candidate;
  /** Weighted and merged, 0..1 */
  score: number;
}

export const WEIGHTS: Record<Strategy, number> = { direct: 1, reading: 0.95, quotation: 0.85 };
export const HALF_LIFE_MS = 12_000;
export const COOLDOWN_MS = 20_000;
const POOL_MAX_AGE_MS = 60_000;
const MAX_RANGE = 12;

const last = (r: VerseRef): number => Math.min(r.verseEnd ?? r.verse, r.verse + MAX_RANGE - 1);
const keyOf = (r: VerseRef): string => `${r.book}.${r.chapter}.${r.verse}${r.verseEnd ? `-${last(r)}` : ''}`;
const overlaps = (a: VerseRef, b: VerseRef): boolean =>
  a.book === b.book && a.chapter === b.chapter && a.verse <= last(b) && b.verse <= last(a);

export class Merger {
  private pool = new Map<string, { score: number; at: number }>();
  private emitted = new Map<string, number>();

  constructor(private readonly now: () => number) {}

  reset(): void {
    this.pool.clear();
    this.emitted.clear();
  }

  private cooling(ref: VerseRef, t: number): boolean {
    for (let v = ref.verse; v <= last(ref); v++) {
      const at = this.emitted.get(`${ref.book}.${ref.chapter}.${v}`);
      if (at !== undefined && t - at < COOLDOWN_MS) return true;
    }
    return false;
  }

  ingest(candidates: Candidate[], threshold: number): Emission[] {
    const t = this.now();
    for (const [k, p] of this.pool) if (t - p.at > POOL_MAX_AGE_MS || this.decayed(p, t) < 0.05) this.pool.delete(k);
    for (const [k, at] of this.emitted) if (t - at > COOLDOWN_MS * 3) this.emitted.delete(k);

    const weighted = candidates
      .map((c) => ({ c, w: c.explicit ? Math.max(c.confidence, threshold) : c.confidence * WEIGHTS[c.strategy] }))
      .sort((a, b) => Number(b.c.explicit ?? false) - Number(a.c.explicit ?? false) || b.w - a.w);

    // 1. one candidate per overlapping group, the strongest
    const kept: typeof weighted = [];
    for (const item of weighted) if (!kept.some((k) => overlaps(k.c.ref, item.c.ref))) kept.push(item);

    // 2. add up evidence, 3. threshold and cool-down
    const out: Emission[] = [];
    for (const { c, w } of kept) {
      if (c.explicit) {
        out.push({ candidate: c, score: Math.min(1, c.confidence) });
        this.mark(c.ref, t);
        continue;
      }
      const key = keyOf(c.ref);
      const old = this.pool.get(key);
      const before = old ? this.decayed(old, t) : 0;
      const score = 1 - (1 - before) * (1 - w);
      if (score >= threshold && !this.cooling(c.ref, t)) {
        out.push({ candidate: c, score: Math.min(1, score) });
        this.mark(c.ref, t);
        this.pool.delete(key);
      } else if (score >= threshold) {
        this.pool.delete(key); // heard again inside the 20 s: not new
      } else {
        this.pool.set(key, { score, at: t });
      }
    }
    return out;
  }

  private decayed(p: { score: number; at: number }, t: number): number {
    return p.score * Math.pow(0.5, (t - p.at) / HALF_LIFE_MS);
  }

  private mark(ref: VerseRef, t: number): void {
    for (let v = ref.verse; v <= last(ref); v++) this.emitted.set(`${ref.book}.${ref.chapter}.${v}`, t);
  }
}
