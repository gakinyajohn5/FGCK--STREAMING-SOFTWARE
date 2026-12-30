/** Keeps the church's own copies of imported stingers in the user data folder. */
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { basename, extname, join } from 'path';
import { pathToFileURL } from 'url';
import type { Stinger, StingerItem } from '../shared/stingers';

export const MAX_BYTES = 200 * 1024 * 1024;
const num = (v: unknown, min: number, max: number, or: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : or;
const cleanName = (v: unknown, or: string): string => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 60) : or);

/** Every WebM starts with these four bytes. */
function looksLikeWebm(path: string): boolean {
  const head = Buffer.alloc(4);
  const fd = openSync(path, 'r');
  try {
    readSync(fd, head, 0, 4, 0);
  } finally {
    closeSync(fd);
  }
  return head.equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
}

export class StingerStore {
  constructor(private readonly dir: string) {}

  private get index(): string {
    return join(this.dir, 'index.json');
  }
  private file(id: string): string {
    return join(this.dir, `${id}.webm`);
  }

  private read(): Stinger[] {
    if (!existsSync(this.index)) return [];
    try {
      const raw: unknown = JSON.parse(readFileSync(this.index, 'utf8'));
      if (!Array.isArray(raw)) throw new Error('not a list');
      return raw
        .filter((s): s is Stinger => !!s && typeof s.id === 'string' && /^[a-f0-9-]{36}$/.test(s.id))
        .map((s) => ({ id: s.id, name: cleanName(s.name, 'Stinger'), cutMs: num(s.cutMs, 0, 10_000, 500), volume: num(s.volume, 0, 100, 80) }));
    } catch {
      renameSync(this.index, join(this.dir, 'index.damaged.json')); // kept, so nothing is silently lost
      return [];
    }
  }

  private write(items: Stinger[]): void {
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(`${this.index}.tmp`, JSON.stringify(items, null, 2));
    renameSync(`${this.index}.tmp`, this.index);
  }

  list(): StingerItem[] {
    return this.read().map((s) => ({ ...s, url: pathToFileURL(this.file(s.id)).href, missing: !existsSync(this.file(s.id)) }));
  }

  import(path: string): 'type' | 'size' | 'copy' | null {
    try {
      if (extname(path).toLowerCase() !== '.webm' || !looksLikeWebm(path)) return 'type';
      if (statSync(path).size > MAX_BYTES) return 'size';
      const id = randomUUID();
      mkdirSync(this.dir, { recursive: true });
      copyFileSync(path, `${this.file(id)}.tmp`);
      renameSync(`${this.file(id)}.tmp`, this.file(id));
      this.write([...this.read(), { id, name: cleanName(basename(path, extname(path)), 'Stinger'), cutMs: 500, volume: 80 }]);
      return null;
    } catch {
      return 'copy';
    }
  }

  update(id: unknown, change: unknown): StingerItem[] {
    const c = (change ?? {}) as Partial<Stinger>;
    this.write(this.read().map((s) => (s.id !== id ? s : { id: s.id, name: cleanName(c.name, s.name), cutMs: num(c.cutMs, 0, 10_000, s.cutMs), volume: num(c.volume, 0, 100, s.volume) })));
    return this.list();
  }

  remove(id: unknown): StingerItem[] {
    const items = this.read();
    const found = items.find((s) => s.id === id);
    if (found) {
      this.write(items.filter((s) => s !== found));
      try {
        rmSync(this.file(found.id), { force: true });
      } catch {
        /* in use: the entry is gone, the copy is only left on disk */
      }
    }
    return this.list();
  }
}
