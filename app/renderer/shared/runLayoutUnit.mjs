// Bundles layout.test.ts with esbuild and runs it in Node (no engine needed). Run: node app/renderer/shared/runLayoutUnit.mjs
import { build } from 'esbuild';
import { rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '.layout-unit.mjs');
await build({ entryPoints: [join(here, 'layout.test.ts')], outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'error' });
const { runChecks } = await import(pathToFileURL(out).href);
rmSync(out, { force: true });
let failed = 0;
const results = runChecks();
for (const [name, pass] of results) { console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`); if (!pass) failed++; }
console.log(failed ? `\n${failed} FAILED` : `\nAll ${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
