/** A folder of small JSON documents (one file per id): atomic writes, validated on load. Used for profiles and plans. */
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import { ID_PATTERN, errorText, slugify, writeFileAtomic } from './fsutil';
import type { ItemSummary } from './contract';

interface Doc {
  id: string;
  name: string;
  savedAt: string;
}

export class JsonCollection<T extends Doc> {
  constructor(
    private readonly dir: string,
    /** Returns a clean, complete document or null when the raw data is not valid. Must copy known fields only. */
    private readonly validate: (raw: unknown) => T | null,
    private readonly log: (message: string) => void,
    private readonly maxFiles = 200,
  ) {}

  private pathFor(id: string): string {
    if (!ID_PATTERN.test(id)) throw new Error('Invalid name');
    return join(this.dir, `${id}.json`);
  }

  private read(id: string): T | null {
    try {
      const path = this.pathFor(id);
      if (!existsSync(path)) return null;
      const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
      const doc = this.validate(raw);
      if (!doc) this.log(`Ignored damaged file ${id}.json`);
      return doc ? { ...doc, id } : null;
    } catch (error) {
      this.log(`Could not read ${id}.json: ${errorText(error)}`);
      return null;
    }
  }

  list(): ItemSummary[] {
    let names: string[] = [];
    try {
      if (!existsSync(this.dir)) return [];
      names = readdirSync(this.dir).filter((n) => n.endsWith('.json'));
    } catch (error) {
      this.log(`Could not list ${this.dir}: ${errorText(error)}`);
      return [];
    }
    const out: ItemSummary[] = [];
    for (const n of names.slice(0, this.maxFiles)) {
      const doc = this.read(n.slice(0, -5));
      if (doc) out.push({ id: doc.id, name: doc.name, savedAt: doc.savedAt });
    }
    return out.sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0));
  }

  load(id: string): T | null {
    return this.read(id);
  }

  /** Picks the id: the given one, or a slug of the name (made unique when another document already uses it). */
  chooseId(name: string, wanted?: string): string {
    if (wanted && ID_PATTERN.test(wanted)) return wanted;
    const base = slugify(name);
    let id = base;
    let n = 2;
    for (;;) {
      const existing = this.read(id);
      if (!existing || existing.name === name) return id;
      id = `${base}-${n++}`.slice(0, 64);
      if (n > 99) return `${base.slice(0, 50)}-${Date.now()}`;
    }
  }

  /** `build` receives the final id and returns the document; it is validated again before it touches the disk. */
  save(id: string, build: (id: string) => unknown): T {
    mkdirSync(this.dir, { recursive: true });
    if (!existsSync(this.pathFor(id)) && readdirSync(this.dir).filter((n) => n.endsWith('.json')).length >= this.maxFiles) {
      throw new Error('Too many saved items. Delete some first.');
    }
    const doc = this.validate(build(id));
    if (!doc) throw new Error('Nothing valid to save');
    const final = { ...doc, id };
    writeFileAtomic(this.pathFor(id), JSON.stringify(final, null, 2));
    return final;
  }

  delete(id: string): void {
    const path = this.pathFor(id);
    if (existsSync(path)) unlinkSync(path);
  }
}
