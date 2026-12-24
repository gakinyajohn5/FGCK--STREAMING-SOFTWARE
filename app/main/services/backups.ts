/**
 * Backups: copies the autosaved state, settings, plans and profiles into <userData>/backups/backup-<time>/ and keeps the newest 20.
 * A backup identical to the last one is skipped, so the 20 slots hold 20 different versions.
 * settings.json is rewritten with a trimmed server address (no key part). No Electron imports.
 */
import { createHash } from 'crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'fs';
import { join } from 'path';
import { errorText, writeFileAtomic } from './fsutil';
import { sanitizeServerUrl } from './profiles';
import type { BackupInfo } from './contract';

export const KEEP_BACKUPS = 20;
const PREFIX = 'backup-';

export class BackupService {
  private lastHash = '';

  constructor(
    private readonly userData: string,
    private readonly log: (message: string) => void,
    private readonly now: () => Date = () => new Date(),
    private readonly keep = KEEP_BACKUPS,
  ) {
    this.lastHash = this.hashOfNewest();
  }

  private get root(): string {
    return join(this.userData, 'backups');
  }

  private sources(): { name: string; text: string }[] {
    const out: { name: string; text: string }[] = [];
    for (const name of ['studio-state.json', 'settings.json']) {
      const path = join(this.userData, name);
      if (!existsSync(path)) continue;
      let text = readFileSync(path, 'utf8');
      if (name === 'settings.json') {
        try {
          const parsed = JSON.parse(text) as Record<string, unknown>;
          parsed.serverUrl = sanitizeServerUrl(parsed.serverUrl);
          text = JSON.stringify(parsed, null, 2);
        } catch {
          // Copy as it is; a damaged file is still worth keeping.
        }
      }
      out.push({ name, text });
    }
    return out;
  }

  private folderFiles(folder: string): string[] {
    const dir = join(this.userData, folder);
    try {
      return existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json')).sort() : [];
    } catch {
      return [];
    }
  }

  private hashAll(): string {
    const h = createHash('sha256');
    for (const s of this.sources()) h.update(s.name).update(s.text);
    for (const folder of ['plans', 'profiles']) {
      for (const n of this.folderFiles(folder)) {
        h.update(`${folder}/${n}`).update(readFileSync(join(this.userData, folder, n)));
      }
    }
    return h.digest('hex');
  }

  private hashOfNewest(): string {
    try {
      const newest = this.list()[0];
      if (!newest) return '';
      const text = readFileSync(join(this.root, newest.id, '.hash'), 'utf8').trim();
      return text;
    } catch {
      return '';
    }
  }

  /** Makes a backup unless nothing changed since the last one (or `force`). Never throws. */
  run(force = false): BackupInfo | null {
    try {
      const hash = this.hashAll();
      if (!force && hash === this.lastHash) return null;
      const d = this.now();
      const p = (n: number) => String(n).padStart(2, '0');
      const base = `${PREFIX}${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
      let id = base;
      for (let n = 2; existsSync(join(this.root, id)); n++) id = `${base}-${n}`;
      const target = join(this.root, id);
      mkdirSync(target, { recursive: true });
      let files = 0;
      for (const s of this.sources()) {
        writeFileAtomic(join(target, s.name), s.text);
        files++;
      }
      for (const folder of ['plans', 'profiles']) {
        const src = join(this.userData, folder);
        if (this.folderFiles(folder).length > 0) {
          cpSync(src, join(target, folder), { recursive: true });
          files += this.folderFiles(folder).length;
        }
      }
      writeFileAtomic(join(target, '.hash'), hash);
      this.lastHash = hash;
      this.prune();
      this.log(`Backup ${id} (${files} files)`);
      return { id, createdAt: d.toISOString(), files };
    } catch (error) {
      this.log(`Backup failed: ${errorText(error)}`);
      return null;
    }
  }

  list(): BackupInfo[] {
    try {
      if (!existsSync(this.root)) return [];
      return readdirSync(this.root)
        .filter((n) => n.startsWith(PREFIX))
        .sort()
        .reverse()
        .map((id) => {
          const dir = join(this.root, id);
          let files = 0;
          try {
            files = readdirSync(dir).filter((n) => n.endsWith('.json')).length + this.countIn(join(dir, 'plans')) + this.countIn(join(dir, 'profiles'));
          } catch {
            // Count stays 0.
          }
          return { id, createdAt: new Date(statSync(dir).mtimeMs).toISOString(), files };
        });
    } catch (error) {
      this.log(`Could not list backups: ${errorText(error)}`);
      return [];
    }
  }

  private countIn(dir: string): number {
    try {
      return existsSync(dir) ? readdirSync(dir).length : 0;
    } catch {
      return 0;
    }
  }

  private prune(): void {
    const all = this.list();
    for (const old of all.slice(this.keep)) {
      try {
        rmSync(join(this.root, old.id), { recursive: true, force: true });
      } catch (error) {
        this.log(`Could not remove old backup ${old.id}: ${errorText(error)}`);
      }
    }
  }
}
