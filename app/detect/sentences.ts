/**
 * Sentence buffer: only whole sentences (or a final transcript) go on, so half-heard words never flicker.
 * The transcript source may send the same growing text again and again; each sentence is handed out once.
 */

const TERMINAL = /[.!?…;]["')\]]*$/;

/** Splits at . ! ? ; … followed by a space, but not inside "3.16" and not after "Rom." in "Rom. 8:28". */
export function splitSentences(text: string): string[] {
  const parts = text.split(/(?<=[.!?…;]["')\]]?)\s+/).filter((p) => p.trim().length > 0);
  const out: string[] = [];
  for (const p of parts) {
    const prev = out[out.length - 1];
    if (prev !== undefined && /\b[A-Za-z]{1,5}\.$/.test(prev) && /^\d/.test(p)) out[out.length - 1] = `${prev} ${p}`;
    else out.push(p);
  }
  return out;
}

export class SentenceBuffer {
  private seen = new Set<string>();

  /** Max words in an unfinished sentence before it counts as whole. */
  constructor(private readonly maxOpenWords = 25) {}

  /** New whole sentences in `text` that were not handed out before. */
  feed(text: string, final: boolean): string[] {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) {
      if (final) this.seen.clear();
      return [];
    }
    const parts = splitSentences(clean);
    const out: string[] = [];
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      const whole = !last || final || TERMINAL.test(p) || p.split(' ').length >= this.maxOpenWords;
      if (!whole) return;
      const key = p.toLowerCase();
      if (this.seen.has(key)) return;
      this.seen.add(key);
      out.push(p);
    });
    if (final) this.seen.clear();
    if (this.seen.size > 60) this.seen = new Set([...this.seen].slice(-30));
    return out;
  }

  reset(): void {
    this.seen.clear();
  }
}
