/**
 * Watched media folder and "Edit in..." (AI B).
 *
 *  - MediaWatcher watches ONE folder the user picked. A new picture, video or sound file (or the same file saved again)
 *    is announced once it has stopped growing, as a WatchedMedia event (`media:added`, updated:false / updated:true).
 *  - It can also watch single files that an outside program was asked to open (Krita, Inkscape, Kdenlive ...), so a source
 *    that uses the file can reload it when the program saves. Programs saving through "write a temp file, then rename"
 *    are handled because the folder is watched, not the file.
 *  - launchEditor() only STARTS the program the user chose, with the file as its one argument. No shell, no other arguments,
 *    nothing of the program is bundled.
 * No Electron imports: tests run it on a temporary folder.
 */
import { spawn } from 'child_process';
import { existsSync, readdirSync, statSync, watch as fsWatch, type FSWatcher } from 'fs';
import { basename, dirname, extname, join } from 'path';
import { pathToFileURL } from 'url';
import type { Reply, WatchedMedia } from '../shared/ipc';

export const WATCH_EXTENSIONS: Record<'image' | 'video' | 'audio', string[]> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'],
  video: ['mp4', 'webm', 'm4v', 'mov', 'mkv'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'],
};

export function watchKind(path: string): WatchedMedia['kind'] | null {
  const ext = extname(path).slice(1).toLowerCase();
  for (const k of ['image', 'video', 'audio'] as const) if (WATCH_EXTENSIONS[k].includes(ext)) return k;
  return null;
}

/** Files programs write on the way (temp, partial, backups, hidden): never announced. */
export function isTemporaryName(name: string): boolean {
  return name.startsWith('.') || name.startsWith('~$') || /~$/.test(name) || /\.(tmp|temp|part|partial|crdownload|download|bak|swp|lock)$/i.test(name);
}

export interface MediaWatcherDeps {
  emit(media: WatchedMedia): void;
  log(message: string): void;
  /** Test switch: fs.watch replacement. */
  watch?: (dir: string, listener: (event: string, filename: string | null) => void) => { close(): void };
  /** Wait after the last change before looking at a file (ms). */
  debounceMs?: number;
  /** A file counts as finished when its size and time did not change for this long (ms). */
  settleMs?: number;
  /** Give up on a file that keeps changing for this long (ms). */
  maxWaitMs?: number;
}

const MAX_EDIT_WATCHES = 10;
const EDIT_WATCH_LIFETIME_MS = 12 * 3600 * 1000;
const MAX_LIST = 300;

export class MediaWatcher {
  private dir: string | null = null;
  private dirWatcher: { close(): void } | null = null;
  private readonly known = new Map<string, string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly editFiles = new Map<string, { expires: number }>();
  private readonly editDirWatchers = new Map<string, { watcher: { close(): void }; files: Set<string> }>();
  private disposed = false;

  constructor(private readonly d: MediaWatcherDeps) {}

  folder(): string | null {
    return this.dir;
  }

  /** Starts watching `dir` (null stops). Files already there are remembered silently: only later changes are announced. */
  setFolder(dir: string | null): { ok: true } | { ok: false; error: string } {
    this.closeDir();
    this.dir = null;
    if (dir === null) return { ok: true };
    try {
      if (!statSync(dir).isDirectory()) return { ok: false, error: 'That is not a folder.' };
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        const sig = this.signature(path);
        if (sig && watchKind(path) && !isTemporaryName(name)) this.known.set(path, sig);
      }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message.slice(0, 160) : 'The folder cannot be read.' };
    }
    this.dir = dir;
    try {
      this.dirWatcher = this.startWatch(dir, (_event, filename) => {
        if (filename) this.touched(join(dir, filename), false);
        else this.rescan(dir);
      });
    } catch (error) {
      this.dir = null;
      return { ok: false, error: error instanceof Error ? error.message.slice(0, 160) : 'The folder cannot be watched.' };
    }
    this.d.log('media folder: watching');
    return { ok: true };
  }

  /** What is in the watched folder now (newest first). */
  list(): WatchedMedia[] {
    if (!this.dir) return [];
    const out: WatchedMedia[] = [];
    try {
      for (const name of readdirSync(this.dir)) {
        const path = join(this.dir, name);
        const kind = watchKind(path);
        if (!kind || isTemporaryName(name)) continue;
        let st;
        try {
          st = statSync(path);
        } catch {
          continue;
        }
        if (!st.isFile() || st.size <= 0) continue;
        out.push({ name, kind, path, url: pathToFileURL(path).href, sizeBytes: st.size, updated: false, version: Math.round(st.mtimeMs) });
      }
    } catch {
      return [];
    }
    out.sort((a, b) => b.version - a.version);
    return out.slice(0, MAX_LIST);
  }

  /** Watch one file that an editor was asked to open. Returns false when too many files are already watched. */
  watchFile(path: string): boolean {
    this.pruneEdits();
    if (!this.editFiles.has(path) && this.editFiles.size >= MAX_EDIT_WATCHES) return false;
    const sig = this.signature(path);
    if (sig) this.known.set(path, sig);
    this.editFiles.set(path, { expires: Date.now() + EDIT_WATCH_LIFETIME_MS });
    const dir = dirname(path);
    let entry = this.editDirWatchers.get(dir);
    if (!entry) {
      try {
        const files = new Set<string>();
        const watcher = this.startWatch(dir, (_e, filename) => {
          if (!filename) return;
          const p = join(dir, filename);
          if (this.editFiles.has(p)) this.touched(p, true);
        });
        entry = { watcher, files };
        this.editDirWatchers.set(dir, entry);
      } catch {
        this.editFiles.delete(path);
        return false;
      }
    }
    entry.files.add(path);
    return true;
  }

  unwatchFile(path: string): void {
    this.editFiles.delete(path);
    const dir = dirname(path);
    const entry = this.editDirWatchers.get(dir);
    if (!entry) return;
    entry.files.delete(path);
    if (entry.files.size === 0) {
      entry.watcher.close();
      this.editDirWatchers.delete(dir);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.closeDir();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const e of this.editDirWatchers.values()) e.watcher.close();
    this.editDirWatchers.clear();
    this.editFiles.clear();
  }

  // ---------------------------------------------------------------- internals

  private startWatch(dir: string, listener: (event: string, filename: string | null) => void): { close(): void } {
    if (this.d.watch) return this.d.watch(dir, listener);
    const w: FSWatcher = fsWatch(dir, { persistent: false }, (event, filename) => listener(event, filename === null ? null : String(filename)));
    w.on('error', () => this.d.log('media folder: the watcher stopped'));
    return w;
  }

  private closeDir(): void {
    this.dirWatcher?.close();
    this.dirWatcher = null;
  }

  private pruneEdits(): void {
    const now = Date.now();
    for (const [p, e] of [...this.editFiles]) if (e.expires < now) this.unwatchFile(p);
  }

  private signature(path: string): string | null {
    try {
      const st = statSync(path);
      return st.isFile() ? `${Math.round(st.mtimeMs)}|${st.size}` : null;
    } catch {
      return null;
    }
  }

  private rescan(dir: string): void {
    try {
      for (const name of readdirSync(dir)) this.touched(join(dir, name), false);
    } catch {
      // The folder may be gone.
    }
  }

  /** Something happened to `path`: wait until it is quiet and complete, then announce it. */
  private touched(path: string, forceUpdated: boolean): void {
    if (this.disposed) return;
    const name = basename(path);
    if (!watchKind(path) || isTemporaryName(name)) return;
    const wait = this.d.debounceMs ?? 600;
    const old = this.timers.get(path);
    if (old) clearTimeout(old);
    this.timers.set(
      path,
      setTimeout(() => {
        this.timers.delete(path);
        void this.settle(path, forceUpdated || this.editFiles.has(path), Date.now());
      }, wait),
    );
  }

  private async settle(path: string, forceUpdated: boolean, startedAt: number): Promise<void> {
    if (this.disposed) return;
    const settleMs = this.d.settleMs ?? 700;
    const maxWait = this.d.maxWaitMs ?? 60_000;
    let prev = this.signature(path);
    if (prev === null) return; // deleted
    for (;;) {
      await new Promise<void>((r) => setTimeout(r, settleMs));
      if (this.disposed) return;
      const now = this.signature(path);
      if (now === null) return;
      if (now === prev) break;
      prev = now;
      if (Date.now() - startedAt > maxWait) {
        this.d.log('media folder: a file kept changing, skipped');
        return;
      }
    }
    let st;
    try {
      st = statSync(path);
    } catch {
      return;
    }
    if (st.size <= 0) return;
    const sig = `${Math.round(st.mtimeMs)}|${st.size}`;
    const had = this.known.get(path);
    if (had === sig) return; // nothing new (both the folder and an editor watch can see the same save)
    this.known.set(path, sig);
    const kind = watchKind(path);
    if (!kind) return;
    const updated = had !== undefined || forceUpdated;
    const version = Math.round(st.mtimeMs);
    const url = pathToFileURL(path).href + (updated ? `?v=${version}` : '');
    try {
      this.d.emit({ name: basename(path), kind, path, url, sizeBytes: st.size, updated, version });
    } catch {
      // A broken listener must not stop the watcher.
    }
  }
}

// ------------------------------------------------------------------------------------------------ editors

/** A program we are willing to start: an absolute local path to a real file (Windows: an .exe). */
export function isLaunchable(program: unknown, platform: NodeJS.Platform = process.platform): program is string {
  if (typeof program !== 'string' || program.length === 0 || program.length > 1000) return false;
  if (/^[\\/]{2}/.test(program)) return false; // network shares and device paths
  const absolute = platform === 'win32' ? /^[a-zA-Z]:[\\/]/.test(program) : program.startsWith('/');
  if (!absolute) return false;
  if (platform === 'win32' && !/\.exe$/i.test(program)) return false;
  try {
    const st = statSync(program);
    if (!st.isFile()) return false;
    if (platform !== 'win32' && (st.mode & 0o111) === 0) return false;
    return true;
  } catch {
    return false;
  }
}

export interface LaunchDeps {
  spawn?: typeof spawn;
}

/**
 * Starts `program` with `file` as its only argument, detached, without a shell. Resolves once the program has started
 * (or could not). The studio does not wait for it and does not read anything it prints.
 */
export function launchEditor(program: string, file: string, d: LaunchDeps = {}): Promise<Reply<{ program: string }>> {
  return new Promise((resolve) => {
    if (!isLaunchable(program)) {
      resolve({ ok: false, error: 'The program chosen in Settings cannot be found any more. Choose it again.' });
      return;
    }
    if (!existsSync(file)) {
      resolve({ ok: false, error: 'The file cannot be found.' });
      return;
    }
    try {
      const child = (d.spawn ?? spawn)(program, [file], { detached: true, stdio: 'ignore', shell: false, windowsHide: false });
      let done = false;
      const finish = (r: Reply<{ program: string }>): void => {
        if (done) return;
        done = true;
        resolve(r);
      };
      child.once('error', () => finish({ ok: false, error: 'The program could not be started.' }));
      child.once('spawn', () => {
        child.unref();
        finish({ ok: true, value: { program: basename(program) } });
      });
    } catch {
      resolve({ ok: false, error: 'The program could not be started.' });
    }
  });
}
