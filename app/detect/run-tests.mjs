#!/usr/bin/env node
// Runs app/detect/*.test.ts with node:test. Bundles with esbuild (already a devDependency), no extra package.
//   node app/detect/run-tests.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tests = fs.readdirSync(here).filter((f) => f.endsWith('.test.ts')).map((f) => path.join(here, f));
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'detect-tests-'));
await build({ entryPoints: tests, outdir: out, bundle: true, platform: 'node', format: 'cjs', logLevel: 'error', loader: { '.json': 'json' } });
const files = fs.readdirSync(out).filter((f) => f.endsWith('.js')).map((f) => path.join(out, f));
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', cwd: path.resolve(here, '../..') });
fs.rmSync(out, { recursive: true, force: true });
process.exit(r.status ?? 1);
