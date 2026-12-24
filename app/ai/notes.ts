/**
 * Sermon notes model (pure). Reads final speech text, makes note cards, keeps the order they were shown,
 * and exports text, slides and an SRT of the transcript. Nothing here touches the projector or the stream:
 * the dock decides what a click does.
 */
import { cleanPointText, detectPoint, sentences } from './points';
import type { AiPoint } from './prompts';

export type CardStatus = 'new' | 'shown' | 'dismissed';
export interface NoteCard {
  id: string;
  kind: 'point' | 'sub';
  n: number | null;
  text: string;
  verses: string[];
  source: 'rule' | 'ai' | 'manual';
  status: CardStatus;
  /** Order in which the card was shown (0 = not shown). */
  shownOrder: number;
  at: number;
  heard: string;
}
export interface Segment {
  at: number;
  text: string;
}
export interface SlideLike {
  id: string;
  kind: 'lyric';
  section: string;
  lines: string[];
  ref?: string;
}

const MAX_CARDS = 200;
const MAX_SEGMENTS = 6000;
const PENDING_MS = 20_000;
const MAX_LINE = 380;

const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
function similar(a: string, b: string): boolean {
  const x = new Set(norm(a).split(' ').filter((w) => w.length > 2));
  const y = new Set(norm(b).split(' ').filter((w) => w.length > 2));
  if (x.size === 0 || y.size === 0) return norm(a) === norm(b);
  let both = 0;
  for (const w of x) if (y.has(w)) both += 1;
  return both / (x.size + y.size - both) >= 0.6;
}

function splitLines(text: string): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + w.length > MAX_LINE) {
      out.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  return out.length ? out : [text.slice(0, MAX_LINE)];
}

export class SermonNotes {
  private list: NoteCard[] = [];
  private segs: Segment[] = [];
  private seq = 0;
  private shownSeq = 0;
  private pending: { kind: 'point' | 'sub'; n: number | null; at: number; heard: string } | null = null;
  private startedAt: number;

  constructor(private readonly now: () => number = Date.now) {
    this.startedAt = now();
  }

  /** Final speech text only: partial text repeats itself and would make duplicate cards. Returns the new cards. */
  feed(text: string, final: boolean): NoteCard[] {
    if (!final) return [];
    const t = this.now();
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    this.segs.push({ at: t, text: clean });
    if (this.segs.length > MAX_SEGMENTS) this.segs.splice(0, this.segs.length - MAX_SEGMENTS);
    const made: NoteCard[] = [];
    for (const sentence of sentences(clean)) {
      const p = detectPoint(sentence);
      if (this.pending && t - this.pending.at > PENDING_MS) this.pending = null;
      if (this.pending && !p) {
        const body = cleanPointText(sentence);
        if (body) {
          const c = this.add({ kind: this.pending.kind, n: this.pending.n, text: body, source: 'rule', heard: this.pending.heard }, t);
          if (c) made.push(c);
        }
        this.pending = null;
        continue;
      }
      this.pending = null;
      if (!p) continue;
      const n = p.kind === 'sub' ? p.n : p.n ?? this.nextNumber();
      if (p.needsNext) {
        this.pending = { kind: p.kind, n, at: t, heard: sentence };
        continue;
      }
      const c = this.add({ kind: p.kind, n, text: p.text, source: 'rule', heard: sentence }, t);
      if (c) made.push(c);
    }
    return made;
  }

  private nextNumber(): number {
    return this.list.filter((c) => c.kind === 'point' && c.status !== 'dismissed').reduce((m, c) => Math.max(m, c.n ?? 0), 0) + 1;
  }

  private add(c: { kind: 'point' | 'sub'; n: number | null; text: string; source: NoteCard['source']; heard: string; verses?: string[] }, at: number): NoteCard | null {
    const text = c.text.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!text) return null;
    if (this.list.some((x) => x.kind === c.kind && (x.text === text || similar(x.text, text)))) return null;
    const card: NoteCard = { id: `n${++this.seq}`, kind: c.kind, n: c.n, text, verses: c.verses ?? [], source: c.source, status: 'new', shownOrder: 0, at, heard: c.heard.slice(0, 300) };
    this.list.push(card);
    if (this.list.length > MAX_CARDS) this.list.splice(0, this.list.length - MAX_CARDS);
    return card;
  }

  /** Points found by the AI. Points the rules already found only gain their verses. */
  addAi(points: AiPoint[]): NoteCard[] {
    const t = this.now();
    const made: NoteCard[] = [];
    for (const p of points) {
      const kind = p.sub ? 'sub' : 'point';
      const same = this.list.find((x) => x.kind === kind && similar(x.text, p.text));
      if (same) {
        for (const v of p.verses) if (!same.verses.includes(v)) same.verses.push(v);
        continue;
      }
      const c = this.add({ kind, n: kind === 'point' ? this.nextNumber() : null, text: p.text, source: 'ai', heard: '', verses: p.verses }, t);
      if (c) made.push(c);
    }
    return made;
  }

  addManual(text: string): NoteCard | null {
    return this.add({ kind: 'point', n: this.nextNumber(), text, source: 'manual', heard: '' }, this.now());
  }

  get(id: string): NoteCard | undefined {
    return this.list.find((c) => c.id === id);
  }
  edit(id: string, text: string): boolean {
    const c = this.get(id);
    const v = text.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!c || !v) return false;
    c.text = v;
    return true;
  }
  dismiss(id: string): boolean {
    const c = this.get(id);
    if (!c) return false;
    c.status = 'dismissed';
    return true;
  }
  /** Marks the card as shown and puts it last in the shown order. A card shown again moves to the end. */
  markShown(id: string): boolean {
    const c = this.get(id);
    if (!c) return false;
    c.status = 'shown';
    c.shownOrder = ++this.shownSeq;
    return true;
  }
  fresh(): NoteCard[] {
    return this.list.filter((c) => c.status === 'new');
  }
  shown(): NoteCard[] {
    return this.list.filter((c) => c.status === 'shown').sort((a, b) => a.shownOrder - b.shownOrder);
  }
  all(): NoteCard[] {
    return this.list.slice();
  }
  segments(): Segment[] {
    return this.segs.slice();
  }
  /** Transcript text from `since` (ms), for the AI. */
  transcriptSince(since: number): string {
    return this.segs.filter((s) => s.at > since).map((s) => s.text).join(' ');
  }
  clear(): void {
    this.list = [];
    this.segs = [];
    this.pending = null;
    this.startedAt = this.now();
  }
  started(): number {
    return this.startedAt;
  }

  // ------------------------------------------------------------ saving on this computer
  snapshot(): { cards: NoteCard[]; segs: Segment[]; seq: number; shownSeq: number; startedAt: number } {
    return { cards: this.list, segs: this.segs.slice(-1500), seq: this.seq, shownSeq: this.shownSeq, startedAt: this.startedAt };
  }
  restore(raw: unknown): void {
    if (typeof raw !== 'object' || raw === null) return;
    const r = raw as Record<string, unknown>;
    if (Array.isArray(r.cards)) {
      this.list = (r.cards as NoteCard[])
        .filter((c) => c && typeof c.id === 'string' && typeof c.text === 'string' && ['new', 'shown', 'dismissed'].includes(c.status))
        .slice(-MAX_CARDS)
        .map((c) => ({ ...c, verses: Array.isArray(c.verses) ? c.verses.filter((v) => typeof v === 'string').slice(0, 6) : [] }));
    }
    if (Array.isArray(r.segs)) this.segs = (r.segs as Segment[]).filter((s) => s && typeof s.at === 'number' && typeof s.text === 'string').slice(-1500);
    if (typeof r.seq === 'number') this.seq = r.seq;
    if (typeof r.shownSeq === 'number') this.shownSeq = r.shownSeq;
    if (typeof r.startedAt === 'number') this.startedAt = r.startedAt;
  }

  // ------------------------------------------------------------ exports
  /** The shown notes in order; when nothing was shown yet, the cards that are still open. */
  forExport(): NoteCard[] {
    const s = this.shown();
    return s.length ? s : this.list.filter((c) => c.status !== 'dismissed');
  }

  exportText(title = 'Sermon notes', date = new Date(this.now())): string {
    const out = [title, date.toISOString().slice(0, 10), ''];
    let n = 0;
    for (const c of this.forExport()) {
      if (c.kind === 'point') {
        n += 1;
        out.push(`${c.n ?? n}. ${c.text}`);
      } else out.push(`   - ${c.text}`);
      if (c.verses.length) out.push(`   ${c.verses.join('; ')}`);
    }
    return `${out.join('\n')}\n`;
  }

  exportSlides(): SlideLike[] {
    let n = 0;
    return this.forExport().map((c) => {
      if (c.kind === 'point') n += 1;
      return this.exportSlidesFor(c, n);
    });
  }

  /** The slide of one card (the dock uses it for Show). */
  exportSlidesFor(c: NoteCard, counted = 0): SlideLike {
    const n = c.n ?? counted;
    const slide: SlideLike = {
      id: `note:${c.id}`,
      kind: 'lyric',
      section: c.kind === 'point' ? (n ? `Point ${n}` : 'Point') : 'Sub-point',
      lines: splitLines(`${c.kind === 'point' ? (n ? `${n}.` : '\u2022') : '-'} ${c.text}`),
    };
    if (c.verses.length) slide.ref = c.verses.join('; ').slice(0, 200);
    return slide;
  }

  exportSrt(): string {
    return buildSrt(this.segs, this.startedAt);
  }
}

// ---------------------------------------------------------------- SRT
function stamp(ms: number): string {
  const v = Math.max(0, Math.round(ms));
  const h = Math.floor(v / 3_600_000);
  const m = Math.floor((v % 3_600_000) / 60_000);
  const s = Math.floor((v % 60_000) / 1000);
  const two = (x: number): string => String(x).padStart(2, '0');
  return `${two(h)}:${two(m)}:${two(s)},${String(v % 1000).padStart(3, '0')}`;
}

/**
 * Captions for AI B. Each final text arrives at the END of the sentence, so a segment ends when it arrived and
 * starts about 0.4 s per word earlier (at least 1.5 s), but never before the end of the segment before it.
 * Long segments are cut at about 84 characters (two lines of 42) so a caption fits the screen.
 */
export function buildSrt(segs: Segment[], startedAt: number): string {
  const out: string[] = [];
  let prevEnd = 0;
  let index = 0;
  for (const seg of segs) {
    const end = Math.max(prevEnd + 500, seg.at - startedAt);
    const words = seg.text.split(' ').length;
    const start = Math.max(prevEnd, end - Math.max(1500, words * 400));
    const parts: string[] = [];
    let line = '';
    for (const w of seg.text.split(' ')) {
      if (line && line.length + 1 + w.length > 84) {
        parts.push(line);
        line = w;
      } else line = line ? `${line} ${w}` : w;
    }
    if (line) parts.push(line);
    const each = (end - start) / parts.length;
    parts.forEach((p, i) => {
      const a = start + each * i;
      const b = start + each * (i + 1);
      const mid = p.length > 42 ? p.lastIndexOf(' ', 42) : -1;
      const text = mid > 10 ? `${p.slice(0, mid)}\n${p.slice(mid + 1)}` : p;
      out.push(`${++index}\n${stamp(a)} --> ${stamp(b)}\n${text}\n`);
    });
    prevEnd = end;
  }
  return out.join('\n');
}
