/** Small append-only log in the user data folder. Never pass keys, URLs with keys, or raw messages here. */
import { app } from 'electron';
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'fs';
import { join } from 'path';

let file: string | null = null;

function target(): string | null {
  if (file) return file;
  try {
    const dir = join(app.getPath('userData'), 'logs');
    mkdirSync(dir, { recursive: true });
    file = join(dir, 'studio.log');
    return file;
  } catch {
    return null;
  }
}

export function log(message: string): void {
  const path = target();
  const line = `${new Date().toISOString()} ${message.slice(0, 500)}\n`;
  try {
    if (path) {
      if (existsSync(path) && statSync(path).size > 1_000_000) renameSync(path, `${path}.old`);
      appendFileSync(path, line);
    }
  } catch {
    // Logging must never break the app.
  }
}
