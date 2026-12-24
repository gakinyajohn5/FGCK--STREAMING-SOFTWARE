// Headless tests of the speech service and the voice-to-card path (no Electron, no engine, no microphone).
// usage: node tools/uitest/run-speech-test.mjs
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
// Built inside node_modules so that the test can load jsdom.
mkdirSync(join(root, 'node_modules/.cache'), { recursive: true });
const dir = mkdtempSync(join(root, 'node_modules/.cache/fgck-speech-test-'));
let status = 0;
for (const entry of ['app/main/services/speech.test.ts', 'app/test/voiceToCard.test.ts']) {
  const out = join(dir, entry.split('/').pop().replace('.ts', '.cjs'));
  await build({ entryPoints: [join(root, entry)], bundle: true, platform: 'node', format: 'cjs', outfile: out, logLevel: 'error', external: ['jsdom'] });
  const run = spawnSync(process.execPath, [out], { stdio: 'inherit', cwd: root });
  status ||= run.status ?? 1;
}
rmSync(dir, { recursive: true, force: true });
process.exit(status);
