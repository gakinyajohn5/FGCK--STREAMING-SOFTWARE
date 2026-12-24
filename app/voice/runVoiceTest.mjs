#!/usr/bin/env node
// Unit tests of the voice detector.  node app/voice/runVoiceTest.mjs
// Bundles voice.test.ts with esbuild (already a devDependency) and runs it with Node. No Electron, no network.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-test-'));
const out = path.join(dir, 'voice.test.mjs');
await build({
  entryPoints: [path.join(here, 'voice.test.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: out,
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  // import.meta.url must point at the real folder (the test reads ../data/kjv.pack.json)
  define: { 'import.meta.url': JSON.stringify(new URL(`file://${here.replace(/\\/g, '/').replace(/^([A-Za-z]):/, '/$1:')}/voice.test.ts`).href) },
  logLevel: 'error',
});
const r = spawnSync(process.execPath, [out], { stdio: 'inherit' });
fs.rmSync(dir, { recursive: true, force: true });
process.exit(r.status ?? 1);
