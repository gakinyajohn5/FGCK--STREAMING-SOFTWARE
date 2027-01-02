/**
 * Team roles: who is connected, what each role may ask for, approval, pause, lock and expiry.
 * Pure logic (no Electron, no network). Every permission is decided here, on the main computer.
 */
import { randomBytes, randomInt } from 'node:crypto';

export type Role = 'words' | 'graphics' | 'backgrounds' | 'camera';
export const ROLES: readonly Role[] = ['words', 'graphics', 'backgrounds', 'camera'];
export const EXPIRE_MS = 120_000;
export const PRIORITY_MS = 5_000;
const MAX_HELPERS = 12;
const MAX_WAITING_EACH = 5;

export type Action =
  | { type: 'song'; id: string }
  | { type: 'verse'; book: string; chapter: number; from: number; to: number }
  | { type: 'nav'; step: 1 | -1 }
  | { type: 'lower'; preset: string; title: string; sub: string }
  | { type: 'lowerHide' }
  | { type: 'ticker'; text: string }
  | { type: 'countdown'; minutes: number }
  | { type: 'logo'; on: boolean }
  | { type: 'goto'; index: number }
  | { type: 'addSong'; title: string; artist: string; text: string }
  | { type: 'split'; on: boolean }
  | { type: 'newLower'; from: string; name: string; title: string; sub: string }
  | { type: 'background'; id: string }
  | { type: 'camera'; slot: number; zoom: number; x: number; y: number };
/** These change what is saved or the screen layout, so the Director is always asked. */
const ALWAYS_ASK: Action['type'][] = ['addSong', 'split', 'newLower'];

const ALLOWED: Record<Role, Action['type'][]> = { words: ['song', 'verse', 'nav', 'goto', 'addSong', 'split'], graphics: ['newLower', 'lower', 'lowerHide', 'ticker', 'countdown', 'logo'], backgrounds: ['background'], camera: ['camera'] };

const text = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : null);
// A very long line would stop the song from showing, so each line is wrapped. Blank lines are kept.
const wrap = (words: string): string => words.split('\n').map((line) => line.replace(/(.{1,120})(?:\s+|$)/g, '$1\n').replace(/\n$/, '')).join('\n');
const int = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

const within = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && v >= min && v <= max;

/** A clean action, or null. Anything not listed (streaming, settings) does not exist here. For cameras: only choosing one, zoom and framing. */
export function parseAction(raw: unknown): Action | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  switch (r.type) {
    case 'goto':
      return int(r.index, 0, 500) ? { type: 'goto', index: r.index } : null;
    case 'addSong': {
      const title = text(r.title, 100), artist = text(r.artist, 60);
      const words = typeof r.text === 'string' ? r.text.replace(/\r/g, '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim(): '';
      return title && artist !== null && words && words.length <= 6000 ? { type: 'addSong', title, artist, text: wrap(words) } : null;
    }
    case 'split':
      return typeof r.on === 'boolean' ? { type: 'split', on: r.on } : null;
    case 'newLower': {
      const from = text(r.from, 64), name = text(r.name, 40), title = text(r.title, 80), sub = text(r.sub, 120);
      return from && name && title && sub !== null ? { type: 'newLower', from, name, title, sub } : null;
    }
    case 'song': {
      const id = text(r.id, 100);
      return id ? { type: 'song', id } : null;
    }
    case 'verse': {
      const book = text(r.book, 20);
      return book && int(r.chapter, 1, 150) && int(r.from, 1, 176) && int(r.to, r.from, r.from + 29) && r.to <= 176 ? { type: 'verse', book, chapter: r.chapter, from: r.from, to: r.to } : null;
    }
    case 'nav':
      return r.step === 1 || r.step === -1 ? { type: 'nav', step: r.step } : null;
    case 'lower': {
      const preset = text(r.preset, 60), title = text(r.title, 80), sub = text(r.sub, 120);
      return preset && title !== null && sub !== null ? { type: 'lower', preset, title, sub } : null;
    }
    case 'lowerHide':
      return { type: 'lowerHide' };
    case 'ticker': {
      const t = text(r.text, 200);
      return t === null ? null : { type: 'ticker', text: t };
    }
    case 'countdown':
      return int(r.minutes, 0, 180) ? { type: 'countdown', minutes: r.minutes } : null;
    case 'logo':
      return typeof r.on === 'boolean' ? { type: 'logo', on: r.on } : null;
    case 'background': {
      const id = text(r.id, 100);
      return id ? { type: 'background', id } : null;
    }
    case 'camera':
      return int(r.slot, 0, 4) && within(r.zoom, 1, 3) && within(r.x, -1, 1) && within(r.y, -1, 1) ? { type: 'camera', slot: r.slot, zoom: r.zoom, x: r.x, y: r.y } : null;
    default:
      return null;
  }
}

/** An action made ready to run: what the Director sees, and how to do it. */
export interface Prepared {
  summary: string;
  lines: string[];
  /** Returns how to undo it, or null if it can no longer be applied (the screen has moved on). */
  run(): Promise<null | (() => Promise<boolean>)>;
}

export interface Helper {
  id: string;
  token: string;
  name: string;
  role: Role;
  locked: boolean;
  /** true = Send direct. The default is Needs approval. */
  direct: boolean;
  navDirect: boolean;
  seen: number;
}

export type Status = 'waiting' | 'sent' | 'rejected' | 'expired' | 'undone';
export interface Item {
  id: string;
  helper: string;
  name: string;
  kind: Action['type'];
  summary: string;
  lines: string[];
  status: Status;
  at: number;
  prepared: Prepared;
  undo?: () => Promise<boolean>;
}

const newPin = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

export class TeamHub {
  pins: Record<Role, string> = { words: newPin(), graphics: newPin(), backgrounds: newPin(), camera: newPin() };
  paused = false;
  readonly helpers = new Map<string, Helper>();
  items: Item[] = [];
  private lastDirector = -Infinity;
  private fails = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  directorActed(): void {
    this.lastDirector = this.now();
  }

  join(ip: string, name: unknown, pin: unknown): Helper | 'wait' | 'pin' | 'full' {
    const recent = (this.fails.get(ip) ?? []).filter((t) => t > this.now() - 60_000);
    // Also a limit across all addresses, so changing address does not help a guesser.
    const all = [...this.fails.values()].flat().filter((t) => t > this.now() - 60_000).length;
    if (recent.length >= 5 || all >= 30) return 'wait';
    const role = ROLES.find((r) => this.pins[r] === pin);
    if (!role) {
      this.fails.set(ip, [...recent, this.now()]);
      return 'pin';
    }
    if (this.helpers.size >= MAX_HELPERS) return 'full';
    const helper: Helper = { id: randomBytes(6).toString('hex'), token: randomBytes(24).toString('hex'), name: text(name, 30) || 'Helper', role, locked: false, direct: false, navDirect: false, seen: this.now() };
    this.helpers.set(helper.id, helper);
    return helper;
  }

  byToken(token: string | null): Helper | null {
    const h = [...this.helpers.values()].find((x) => x.token === token) ?? null;
    if (h) h.seen = this.now();
    return h;
  }

  disconnect(id: string): void {
    this.helpers.delete(id);
    this.items = this.items.filter((i) => !(i.helper === id && i.status === 'waiting'));
  }

  changePin(role: Role): void {
    this.pins[role] = newPin();
    for (const h of [...this.helpers.values()]) if (h.role === role) this.disconnect(h.id);
  }

  requireApprovalForAll(): void {
    for (const h of this.helpers.values()) h.direct = h.navDirect = false;
  }

  expire(): void {
    for (const i of this.items) if (i.status === 'waiting' && this.now() - i.at >= EXPIRE_MS) i.status = 'expired';
  }

  /** Why this helper may not do this right now, or null. */
  refusal(h: Helper, action: Action): string | null {
    if (!ALLOWED[h.role].includes(action.type)) return 'Your role cannot do that.';
    if (this.paused) return 'The Director has paused all helpers.';
    if (h.locked) return 'The Director has locked you.';
    return null;
  }

  async submit(h: Helper, action: Action, prepare: () => Promise<Prepared | string>): Promise<Item | string> {
    const no = this.refusal(h, action);
    if (no) return no;
    this.expire();
    if (this.items.filter((i) => i.helper === h.id && i.status === 'waiting').length >= MAX_WAITING_EACH) return 'You already have several items waiting.';
    const prepared = await prepare();
    if (typeof prepared === 'string') return prepared;
    // Looking a song up takes a moment: the Director may have paused, locked or disconnected meanwhile.
    const late = !this.helpers.has(h.id) ? 'You were disconnected.' : this.refusal(h, action);
    if (late) return late;
    const item: Item = { id: randomBytes(6).toString('hex'), helper: h.id, name: h.name, kind: action.type, summary: prepared.summary, lines: prepared.lines.slice(0, 12), status: 'waiting', at: this.now(), prepared };
    this.items = [...this.items, item].slice(-60);
    const direct = !ALWAYS_ASK.includes(action.type) && (action.type === 'nav' || action.type === 'goto' ? h.navDirect : h.direct);
    if (direct && this.now() - this.lastDirector >= PRIORITY_MS) await this.send(item);
    return item;
  }

  private async send(item: Item): Promise<void> {
    item.status = 'sent'; // set first, so two quick approvals cannot send it twice
    const undo = await item.prepared.run();
    if (undo) item.undo = undo;
    else item.status = 'expired';
  }

  async approve(id: string): Promise<void> {
    this.expire();
    const item = this.items.find((i) => i.id === id && i.status === 'waiting');
    if (item && this.helpers.has(item.helper)) await this.send(item);
  }

  reject(id: string): void {
    const item = this.items.find((i) => i.id === id && i.status === 'waiting');
    if (item) item.status = 'rejected';
  }

  async undo(id: string): Promise<void> {
    const item = this.items.find((i) => i.id === id && i.status === 'sent');
    if (item?.undo && (await item.undo())) item.status = 'undone';
  }
}
