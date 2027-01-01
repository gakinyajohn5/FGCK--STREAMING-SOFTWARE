/** Runs the real Going out filter in ffmpeg and measures when a beep comes out. Needs ffmpeg (set FFMPEG to choose one). */
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

const built = await build({ entryPoints: ['app/shared/tone.ts'], bundle: true, write: false, format: 'esm' });
const { FLAT, readTone, toneFilter } = await import(`data:text/javascript,${encodeURIComponent(built.outputFiles[0].text)}`);

assert.equal(readTone({ delay: 99999 }).delay, 2000);
assert.equal(readTone({ delay: -5 }).delay, undefined);
assert.equal(readTone({ delay: 0 }, { ...FLAT, delay: 300 }).delay, undefined);
assert.equal(readTone({}, { ...FLAT, delay: 300 }).delay, 300);

const RATE = 44100;
function onsetMs(delay) {
  const graph = `${toneFilter({ ...FLAT, delay })},aresample=async=1:first_pts=0`;
  const r = spawnSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=f=800:r=${RATE}:d=1`,
    '-filter_complex', `[0:a]${graph}[o]`, '-map', '[o]', '-ac', '1', '-f', 's16le', '-'], { maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, String(r.stderr));
  for (let i = 0; i < r.stdout.length / 2; i++) if (Math.abs(r.stdout.readInt16LE(i * 2)) > 300) return (i * 1000) / RATE;
  throw new Error('no sound came out');
}
const start = onsetMs(0);
for (const ms of [40, 250, 2000]) {
  const got = onsetMs(ms) - start;
  assert.ok(Math.abs(got - ms) < 3, `asked ${ms} ms, measured ${got.toFixed(1)} ms`);
  console.log(`PASS  delay ${ms} ms measured ${got.toFixed(1)} ms`);
}
