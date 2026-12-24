// Pan, EQ and headphone settings. Run: npm run test:audio
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const load = async (entry) => {
  const r = await build({ entryPoints: [entry], bundle: true, write: false, format: 'cjs', platform: 'node' });
  const m = { exports: {} };
  new Function('module', 'exports', 'require', r.outputFiles[0].text)(m, m.exports, require);
  return m.exports;
};

const T = await load('app/shared/tone.ts');
assert.deepStrictEqual(T.readTone(null), T.FLAT);
assert.deepStrictEqual(T.readTone({ pan: 900, low: 'x', mid: NaN, high: -99 }), { pan: 100, low: 0, mid: 0, high: -12 });
assert.deepStrictEqual(T.panGains(0), { left: 1, right: 1 });
assert.deepStrictEqual(T.panGains(-100), { left: 1, right: 0 });

const E = await load('app/shared/extras.ts');
const damaged = E.sanitizeExtras({ mixer: 'broken' });
assert.equal(damaged.mixer.pan, 0);
assert.equal(damaged.mixer.volume, 100);
const set = E.sanitizeExtras({ mixer: { pan: -50 } }, E.sanitizeExtras({ mixer: { low: 6 } }));
assert.equal(set.mixer.low, 6, 'changing one setting keeps the others');
assert.equal(set.mixer.pan, -50);

const F = await load('app/main/mediaFeed.ts');
const feed = new F.MediaFeed({ ffmpegPath: 'none', width: 2, height: 2, fps: 1, streamPort: 1, recordingPort: 2, log: () => {} });
assert.equal(await feed.setTone({ pan: 10 }), 'idle');
assert.equal(await feed.setTone({ pan: 10 }), 'unchanged');
feed.proc = { kill() {} }; // running without a control channel: never restarted
let restarted = false;
feed.restartNow = () => { restarted = true; };
assert.equal(await feed.setTone({ high: 3 }), 'locked');
assert.equal(restarted, false);

// The real filter chain, measured (needs ffmpeg-static or FFMPEG_BIN).
const ffmpeg = require('ffmpeg-static');
const level = (tone, hz) => {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `aevalsrc=0.1*sin(2*PI*${hz}*t)|0.1*sin(2*PI*${hz}*t):s=44100:d=1`, '-af', T.toneFilter(tone), '-f', 'f32le', '-'], { maxBuffer: 1 << 24 });
  assert.equal(r.status, 0, String(r.stderr));
  const d = new Float32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.length / 4);
  return [0, 1].map((c) => {
    let sum = 0, n = 0;
    for (let i = 44100 + c; i < d.length; i += 2, n++) sum += d[i] ** 2;
    return 20 * Math.log10(Math.max(1e-9, Math.sqrt((2 * sum) / n) / 0.1));
  });
};
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.7, `${a} is not near ${b}`);
for (const hz of [60, 1000, 10000]) level(T.FLAT, hz).forEach((v) => near(v, 0));
near(level({ ...T.FLAT, low: 12 }, 40)[0], 12);
near(level({ ...T.FLAT, mid: -12 }, 1000)[0], -12);
near(level({ ...T.FLAT, high: 12 }, 14000)[0], 12);
const left = level({ ...T.FLAT, pan: -100 }, 1000);
near(left[0], 0);
assert.ok(left[1] < -80, 'right side silent');
console.log('audio tests passed');
