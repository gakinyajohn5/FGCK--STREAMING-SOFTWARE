import type { SpeechSuggestion, SpeechSuggestionMessage } from '../../shared/speechTypes';
import type { ScriptureRef } from '../../../state/verseParser';
import type { Candidate } from './citationWindow';

export interface SuggestionBookOptions {
  ttlMs?: number;
  cooldownMs?: number;
  max?: number;
  now?: () => number;
}

/** The few suggestion buttons shown to the operator: they expire, replace each other, and stay quiet after use. */
export class SuggestionBook {
  private items: SpeechSuggestion[] = [];
  private readonly keys = new Map<string, string>(); // suggestion id -> ref key
  private readonly quiet = new Map<string, number>(); // ref key -> quiet until
  private seq = 0;
  private readonly ttl: number;
  private readonly cooldown: number;
  private readonly max: number;
  private readonly now: () => number;

  constructor(o: SuggestionBookOptions = {}) {
    this.ttl = o.ttlMs ?? 30000;
    this.cooldown = o.cooldownMs ?? 60000;
    this.max = o.max ?? 3;
    this.now = o.now ?? Date.now;
  }

  count(): number {
    return this.items.length;
  }
  list(): SpeechSuggestion[] {
    return [...this.items];
  }

  /** Offer what the window found. Returns the messages to send to the operator. */
  offer(candidates: Candidate[]): SpeechSuggestionMessage[] {
    const out: SpeechSuggestionMessage[] = [];
    const t = this.now();
    for (const c of candidates) {
      if ((this.quiet.get(c.key) ?? 0) > t) continue;
      const sameChapter = this.items.find((s) => s.ref.bookId === c.ref.bookId && s.ref.chapter === c.ref.chapter);
      if (sameChapter) {
        const key = this.keys.get(sameChapter.id) ?? '';
        if (key === c.key) {
          sameChapter.expiresAt = t + this.ttl;
          continue;
        }
        const upgrade = sameChapter.chapterOnly && !c.chapterOnly;
        const downgrade = !sameChapter.chapterOnly && c.chapterOnly;
        if (downgrade) continue;
        if (upgrade || (!sameChapter.chapterOnly && !c.chapterOnly)) {
          const updated = this.make(sameChapter.id, c, t);
          this.items = this.items.map((s) => (s.id === updated.id ? updated : s));
          this.keys.set(updated.id, c.key);
          out.push({ type: 'upsert', suggestion: updated });
          continue;
        }
      }
      const fresh = this.make(`s${++this.seq}`, c, t);
      this.items.push(fresh);
      this.keys.set(fresh.id, c.key);
      out.push({ type: 'upsert', suggestion: fresh });
      while (this.items.length > this.max) {
        const gone = this.items.shift();
        if (gone) {
          this.keys.delete(gone.id);
          out.push({ type: 'remove', id: gone.id });
        }
      }
    }
    return out;
  }

  /** Remove the ones that ran out of time. Call about once a second. */
  expire(): SpeechSuggestionMessage[] {
    const t = this.now();
    const gone = this.items.filter((s) => s.expiresAt <= t);
    if (gone.length === 0) return [];
    this.items = this.items.filter((s) => s.expiresAt > t);
    return gone.map((s): SpeechSuggestionMessage => {
      this.keys.delete(s.id);
      return { type: 'remove', id: s.id };
    });
  }

  /** Operator pressed the button: returns the ref (for Preview) and starts the quiet time for it. */
  accept(id: string): ScriptureRef | null {
    return this.close(id)?.ref ?? null;
  }
  dismiss(id: string): boolean {
    return this.close(id) !== null;
  }
  clear(): SpeechSuggestionMessage[] {
    const out = this.items.map((s): SpeechSuggestionMessage => ({ type: 'remove', id: s.id }));
    this.items = [];
    this.keys.clear();
    return out;
  }

  private close(id: string): SpeechSuggestion | null {
    const item = this.items.find((s) => s.id === id);
    if (!item) return null;
    const key = this.keys.get(id);
    if (key) this.quiet.set(key, this.now() + this.cooldown);
    this.items = this.items.filter((s) => s.id !== id);
    this.keys.delete(id);
    return item;
  }

  private make(id: string, c: Candidate, t: number): SpeechSuggestion {
    return { id, ref: c.ref, label: c.label, heard: c.heard, confidence: c.confidence, chapterOnly: c.chapterOnly, expiresAt: t + this.ttl };
  }
}
