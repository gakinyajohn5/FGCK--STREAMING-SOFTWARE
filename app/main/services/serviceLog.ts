/**
 * Service log: one CSV per service in <userData>/service-logs, one row each time a slide goes live.
 * "Songs used" is built from that file, ready for CCLI-style reporting or the church secretary.
 * No Electron imports; the caller gives the folders. Every method is safe to call: errors are logged, never thrown into the app.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';
import { csvLine, parseCsv } from './csv';
import { ID_PATTERN, errorText, slugify, writeFileAtomic } from './fsutil';
import type { ExportResult, ServiceLogInfo } from './contract';

const BOM = '\ufeff';
const HEADER = ['Time', 'Service', 'Song or title', 'Kind', 'Section', 'Reference', 'First line', 'Slide id'];
const NEW_SERVICE_AFTER_MS = 6 * 3_600_000;

export interface LiveEntry {
  songTitle: string;
  kind: string;
  section: string;
  ref: string;
  firstLine: string;
  slideId: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const stamp = (d: Date) => `${dayOf(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export class ServiceLog {
  private currentId: string;
  private lastAppend = 0;

  constructor(
    private readonly dir: string,
    private readonly exportsDir: string,
    private readonly log: (message: string) => void,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.currentId = this.pickStartId();
  }

  private pathFor(id: string): string {
    if (!ID_PATTERN.test(id)) throw new Error('Invalid service name');
    return join(this.dir, `${id}.csv`);
  }

  /** Today's most recent file if there is one, otherwise a fresh name for today. */
  private pickStartId(): string {
    const day = `service-${dayOf(this.now())}`;
    try {
      if (existsSync(this.dir)) {
        const mine = readdirSync(this.dir)
          .filter((n) => n.startsWith(day) && n.endsWith('.csv'))
          .map((n) => ({ id: n.slice(0, -4), t: statSync(join(this.dir, n)).mtimeMs }))
          .sort((a, b) => b.t - a.t);
        if (mine.length > 0) return mine[0].id;
      }
    } catch (error) {
      this.log(`Service log folder unreadable: ${errorText(error)}`);
    }
    return day;
  }

  currentServiceId(): string {
    return this.currentId;
  }

  /** Starts a fresh file, for a second service on the same day. */
  newService(label?: string): string {
    const d = this.now();
    const suffix = label && label.trim() ? `-${slugify(label).slice(0, 30)}` : '';
    let id = `service-${dayOf(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${suffix}`;
    for (let n = 2; existsSync(this.pathFor(id)); n++) id = `${id.replace(/-\d+$/, '')}-${n}`.slice(0, 64);
    this.currentId = id;
    this.lastAppend = 0;
    return id;
  }

  /** Appends one row. Returns false when the row could not be written (already logged). */
  record(entry: LiveEntry): boolean {
    try {
      const d = this.now();
      // A new day after a long gap means a new service; a late-running service keeps its file.
      if (!this.currentId.startsWith(`service-${dayOf(d)}`) && d.getTime() - this.lastAppend > NEW_SERVICE_AFTER_MS) {
        this.currentId = `service-${dayOf(d)}`;
      }
      mkdirSync(this.dir, { recursive: true });
      const path = this.pathFor(this.currentId);
      const fresh = !existsSync(path);
      const row = csvLine([stamp(d), this.currentId, entry.songTitle, entry.kind, entry.section, entry.ref, entry.firstLine.slice(0, 120), entry.slideId]);
      appendFileSync(path, (fresh ? BOM + csvLine(HEADER) : '') + row, 'utf8');
      this.lastAppend = d.getTime();
      return true;
    } catch (error) {
      this.log(`Service log write failed: ${errorText(error)}`);
      return false;
    }
  }

  private rows(id: string): string[][] {
    const path = this.pathFor(id);
    if (!existsSync(path)) return [];
    return parseCsv(readFileSync(path, 'utf8')).slice(1);
  }

  list(): ServiceLogInfo[] {
    try {
      if (!existsSync(this.dir)) return [];
      return readdirSync(this.dir)
        .filter((n) => n.endsWith('.csv') && ID_PATTERN.test(n.slice(0, -4)))
        .map((n) => {
          const id = n.slice(0, -4);
          const rows = this.rows(id);
          return { id, rows: rows.length, startedAt: rows[0]?.[0] ?? '', current: id === this.currentId };
        })
        .sort((a, b) => (a.id < b.id ? 1 : -1))
        .slice(0, 100);
    } catch (error) {
      this.log(`Could not list service logs: ${errorText(error)}`);
      return [];
    }
  }

  /** Songs in the order they were first shown: time, title, how many lyric slides were shown. */
  songsUsed(id: string): { time: string; title: string; slides: number }[] {
    const out: { time: string; title: string; slides: number }[] = [];
    const seen = new Map<string, number>();
    for (const r of this.rows(id)) {
      const kind = r[3];
      const title = (r[2] ?? '').replace(/^'(?=[=+\-@\t])/, '');
      if (kind !== 'lyric' || !title) continue;
      const at = seen.get(title);
      if (at === undefined) {
        seen.set(title, out.length);
        out.push({ time: r[0] ?? '', title, slides: 1 });
      } else out[at].slides++;
    }
    return out;
  }

  exportSongs(id?: string): ExportResult {
    const use = id ?? this.currentId;
    const songs = this.songsUsed(use);
    const text = BOM + csvLine(['Time first shown', 'Song', 'Slides shown']) + songs.map((s) => csvLine([s.time, s.title, s.slides])).join('');
    const path = join(this.exportsDir, `songs-used-${use.replace(/^service-/, '')}.csv`);
    writeFileAtomic(path, text);
    return { path, songs: songs.length };
  }
}
