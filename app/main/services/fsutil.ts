/** Small file helpers with no Electron dependency (so tests can run them). */
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, unlinkSync, writeSync } from 'fs';
import { dirname } from 'path';

/** Writes to a temporary file, flushes it to disk, then renames over the target. A power cut leaves the old file or the new one, never half. */
export function writeFileAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeSync(fd, text, 0, 'utf8');
    try {
      fsyncSync(fd);
    } catch {
      // Some file systems refuse fsync; the rename below is still atomic.
    }
  } catch (error) {
    closeSync(fd);
    try {
      unlinkSync(tmp);
    } catch {
      // Nothing to clean.
    }
    throw error;
  }
  closeSync(fd);
  renameSync(tmp, path);
}

/** "Sunday Morning!" -> "sunday-morning". Safe as a file name on Windows. Empty input gives "untitled". */
export function slugify(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || 'untitled';
}

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 200) : 'unknown error';
}
