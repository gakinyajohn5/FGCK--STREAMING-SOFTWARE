/** Reads the built phone and stage pages from build/renderer once and keeps them in memory. */
import { readFileSync } from 'fs';
import { join } from 'path';

const NAME = /^(remote|stage|preacher|team)\/[a-z0-9.-]+$/;

export function makeAssetLoader(rendererDir: string): (name: string) => Buffer | null {
  const cache = new Map<string, Buffer>();
  return (name) => {
    if (!NAME.test(name) || name.includes('..')) return null;
    const hit = cache.get(name);
    if (hit) return hit;
    try {
      const data = readFileSync(join(rendererDir, name));
      cache.set(name, data);
      return data;
    } catch {
      return null;
    }
  };
}
