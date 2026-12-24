// Bundles phase2.test.ts with esbuild and runs it in Node. Also scans app/renderer for "Abana" and network calls.
import { build } from 'esbuild';
import { readFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '.phase2-unit.mjs');
await build({ entryPoints: [join(here, 'phase2.test.ts')], outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'error' });
const { runChecks } = await import(pathToFileURL(out).href);
rmSync(out, { force: true });
const results = runChecks();

const files = [];
const walk = (d) => readdirSync(d).forEach((f) => { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.(ts|html|css)$/.test(f) && files.push(p); });
walk(join(here, '..', 'output'));
walk(here);
// Online video needs these exact addresses, in onlineVideo.ts only. Every other address still fails.
const ALLOWED = /https:\/\/(www\.youtube\.com(\/embed\/|\/watch\?v=)?|player\.vimeo\.com(\/video\/)?|vimeo\.com\/|(?=\$\{text\}))(?=['`]|\$\{)/g;
const src = files.filter((f) => !f.endsWith('.test.ts')).map((f) => { const t = readFileSync(f, 'utf8'); return f.endsWith('onlineVideo.ts') ? t.replace(ALLOWED, '') : t; }).join('\n');
results.push(['no "Abana" anywhere in output/ or shared/', !/abana/i.test(src)]);
results.push(['no network calls (fetch/XMLHttpRequest/WebSocket/http URLs) in output/ or shared/', !/\bfetch\(|XMLHttpRequest|WebSocket|https?:\/\/(?!www\.w3\.org)/.test(src)]);

let failed = 0;
for (const [name, pass] of results) { console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`); if (!pass) failed++; }
console.log(failed ? `\n${failed} FAILED` : `\nAll ${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
