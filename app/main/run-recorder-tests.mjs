// Runs AI B's headless tests (no Electron). usage: node app/main/run-recorder-tests.mjs [name ...]
// names: exporter recorder mediaWatch recorderIpc recorderDock   (default: all)
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
// Files the operator window needs that are not part of every bundle (the full repo has them): stub them for the DOM test only.
const stubs = {
  plugins: [{
    name: 'stub-missing',
    setup(b) {
      b.onResolve({ filter: /(state\/reducer|config\/churchProfile|i18n\/(en|sw)\.json)$/ }, (a) => {
        const base = resolve(dirname(a.importer), a.path);
        if (['', '.ts', '.js', '.json'].some((x) => existsSync(base + x))) return null; // the real file exists
        return { path: a.path, namespace: 'stub' };
      });
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({
        contents: /churchProfile/.test(a.path) ? "export const CHURCH_PROFILE = { shortName: 'Church' };" : /reducer/.test(a.path) ? 'export const INITIAL_STATE = {};' : '{}',
        loader: /json$/.test(a.path) ? 'json' : 'js',
      }));
    },
  }],
};
const all = ['exporter', 'recorder', 'mediaWatch', 'recorderIpc', 'recorderDock'];
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : all;
const dir = mkdtempSync(join(tmpdir(), 'studio-b-tests-'));
let failed = 0;
for (const name of wanted) {
  console.log(`\n=== ${name} ===`);
  const out = join(dir, `${name}.test.cjs`);
  await build({ entryPoints: [join(root, `app/main/${name}.test.ts`)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'error', ...stubs, external: ['electron', 'jsdom'] });
  const run = spawnSync(process.execPath, [out], { stdio: 'inherit', env: { ...process.env, NODE_PATH: join(root, 'node_modules') } });
  if (run.status !== 0) failed++;
}
console.log(failed ? `\n${failed} test file(s) FAILED` : '\nAll test files passed.');
process.exit(failed ? 1 : 0);
