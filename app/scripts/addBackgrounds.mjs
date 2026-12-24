// Reads every .txt / .ts file in my-backgrounds/ and writes app/renderer/shared/motion/mine.ts.
import { transformSync } from 'esbuild';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('my-backgrounds', { recursive: true });
const code = new Map(), rows = new Map();
const files = readdirSync('my-backgrounds').filter((f) => /\.(txt|ts)$/i.test(f) && !/^read-?me/i.test(f)).sort();
for (const file of files) {
  const text = readFileSync(`my-backgrounds/${file}`, 'utf8').replace(/\r\n/g, '\n');
  for (const [block, name] of text.matchAll(/^export function (bg\w+)\([\s\S]*?\n\}/gm)) {
    try { transformSync(block, { loader: 'ts' }); code.set(name, block); } // a later copy replaces an earlier one
    catch { console.warn(`my-backgrounds/${file}: ${name} is incomplete or broken, skipped`); }
  }
  for (const m of text.matchAll(/\[\s*'(\w+)',\s*(['"])(.*?)\2,\s*'(#\w+)',\s*'(#\w+)',\s*(bg\w+)\s*\]/g)) rows.set(m[1], [m[1], m[3], m[4], m[5], m[6]]);
}
const used = [...rows.values()].filter((r) => code.has(r[4]));
for (const r of rows.values()) if (!code.has(r[4])) console.warn(`${r[1]}: its code was not found, skipped`);
const list = used.map(([id, name, a, b, fn]) => `  [${JSON.stringify(id)}, ${JSON.stringify(name)}, '${a}', '${b}', ${fn}],`).join('\n');
writeFileSync('app/renderer/shared/motion/mine.ts', `// @ts-nocheck
// Made automatically from my-backgrounds/. Do not edit: change the files there instead.
import type { SceneFn } from './common';

${[...code.values()].join('\n\n')}

export const MINE: [string, string, string, string, SceneFn][] = [
${list}
];
`);
console.log(`My backgrounds: ${used.length}`);
