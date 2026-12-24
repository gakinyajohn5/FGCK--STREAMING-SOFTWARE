import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'fs';
import { join } from 'path';
import { isModelFileName } from './whisperServer';

const MAX_FILES = 4;
const MAX_BYTES = 2e9;
const MIN_BYTES = 1e6;

export interface ModelCopyResult {
  copied: string[];
  skipped: string[];
}

/** Copies speech model files (ggml-*.bin) from a folder (for example a USB stick) into the models folder. */
export function copyModelsFrom(source: string, modelsDir: string, log: (line: string) => void): ModelCopyResult {
  const found: { name: string; path: string; size: number }[] = [];
  const scan = (dir: string, depth: number): void => {
    let names: string[] = [];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      try {
        const st = statSync(path);
        if (st.isFile() && isModelFileName(name)) found.push({ name, path, size: st.size });
        else if (st.isDirectory() && depth < 1) scan(path, depth + 1);
      } catch {
        // unreadable entry
      }
    }
  };
  scan(source, 0);
  const result: ModelCopyResult = { copied: [], skipped: [] };
  if (found.length > 0) mkdirSync(modelsDir, { recursive: true });
  for (const f of found.slice(0, MAX_FILES)) {
    if (f.size < MIN_BYTES || f.size > MAX_BYTES) {
      result.skipped.push(f.name);
      continue;
    }
    const target = join(modelsDir, f.name);
    const tmp = `${target}.part`;
    try {
      copyFileSync(f.path, tmp);
      if (existsSync(target)) rmSync(target);
      renameSync(tmp, target);
      result.copied.push(f.name);
    } catch {
      try {
        rmSync(tmp, { force: true });
      } catch {
        // nothing to clean
      }
      result.skipped.push(f.name);
    }
  }
  result.skipped.push(...found.slice(MAX_FILES).map((f) => f.name));
  log(`speech: model copy finished (${result.copied.length} copied, ${result.skipped.length} skipped)`);
  return result;
}
