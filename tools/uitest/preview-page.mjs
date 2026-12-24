// Page test of the shared drawing code in a real Chromium (Electron), no app needed.
//   node tools/uitest/preview-page.mjs        (Linux without a display: uses xvfb-run)
// Bundles preview-page.entry.ts (mountOutputPreview, mountMotionPreview, camera layouts, sources) and
// output-page.entry.ts (the real output page entry with a fake outputApi). When the repo has no real engine
// (render/outputs.ts) the tiny fake in tools/uitest/fake-engine is used instead. Screenshots: /tmp/preview-page.png, /tmp/output-page.png
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const fake = join(here, 'fake-engine', 'engine.ts');
const useFake = !existsSync(join(root, 'render', 'outputs.ts'));
const alias = {
  name: 'fake-engine',
  setup(b) {
    if (!useFake) return;
    b.onResolve({ filter: /(config\/churchProfile|render\/outputs|render\/backgrounds|state\/reducer)$/ }, () => ({ path: fake }));
  },
};
if (useFake) console.log('(real engine not found: using tools/uitest/fake-engine)');

const dir = mkdtempSync(join(tmpdir(), 'fgck-p3-'));
const css = join(root, 'app', 'renderer', 'shared', 'stage.css');
const pages = [
  { name: 'preview-page', entry: join(here, 'preview-page.entry.ts'), body: '' },
  { name: 'output-page', entry: join(here, 'output-page.entry.ts'), body: '<div id="root"></div>' },
];
let failed = 0;
for (const p of pages) {
  await build({ entryPoints: [p.entry], outfile: join(dir, `${p.name}.js`), bundle: true, format: 'iife', platform: 'browser', logLevel: 'error', plugins: [alias] });
  writeFileSync(join(dir, `${p.name}.html`), `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="file://${css}"><style>html,body{margin:0;background:#111;color:#ddd;font:12px sans-serif}#root{position:absolute;left:0;top:0;width:1280px;height:720px;overflow:hidden}</style></head><body>${p.body}<script src="${p.name}.js"></script></body></html>`);
  const electron = process.env.ELECTRON_BIN || join(root, 'node_modules', 'electron', 'dist', 'electron');
  const args = [electron, '--no-sandbox', join(here, 'preview-page.main.cjs'), join(dir, `${p.name}.html`), `/tmp/${p.name}.png`];
  const needX = process.platform === 'linux' && !process.env.DISPLAY;
  console.log(`\n== ${p.name}`);
  const r = needX ? spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1920x1080x24', ...args], { stdio: 'inherit' }) : spawnSync(args[0], args.slice(1), { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
process.exit(failed ? 1 : 0);
