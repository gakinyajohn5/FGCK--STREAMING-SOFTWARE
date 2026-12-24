// Headless test of the main-process media handlers (file picker, capture, NDI). No Electron, no NDI runtime.
// usage: node tools/uitest/run-main-test.mjs
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = join(mkdtempSync(join(tmpdir(), 'fgck-main-test-')), 'mediaIpc.test.cjs');
await build({
  entryPoints: [join(root, 'app/main/mediaIpc.test.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: out,
  logLevel: 'error',
});
const run = spawnSync(process.execPath, [out], { stdio: 'inherit' });
process.exit(run.status ?? 1);
