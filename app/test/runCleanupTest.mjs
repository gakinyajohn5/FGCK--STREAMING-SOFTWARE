/** Measures the voice clean-up filters with generated sound, and checks the mixer passes the checkboxes on. Needs ffmpeg. */
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

const load = async (entry) => {
  const r = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node' });
  return import(`data:text/javascript,${encodeURIComponent(r.outputFiles[0].text)}`);
};
const { FLAT, toneFilter } = await load('app/shared/tone.ts');
const { MixerController } = await load('app/main/services/mixer.ts');

const R = 44100;
function run(signal, tone, gain = 1) {
  const input = Buffer.alloc(R * 4 * 8);
  for (let i = 0; i < R * 4; i++) { const v = signal(i / R); input.writeFloatLE(v, i * 8); input.writeFloatLE(v, i * 8 + 4); }
  const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'f32le', '-ar', String(R), '-ac', '2', '-i', '-',
    '-af', `${toneFilter({ ...FLAT, ...tone })},volume=${gain}`, '-f', 'f32le', '-'], { input, maxBuffer: 1 << 27 });
  assert.equal(r.status, 0, String(r.stderr));
  const out = [];
  for (let i = R * 2; i < R * 4 - R / 10; i++) out.push(r.stdout.readFloatLE(i * 8));
  return out;
}
const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));
const rms = (a) => db(Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length));
const peak = (a) => db(a.reduce((m, v) => Math.max(m, Math.abs(v)), 0));
const sine = (level, hz = 1000) => (t) => Math.sin(2 * Math.PI * hz * t) * 10 ** (level / 20);
let seed = 7;
const noise = (level) => () => { // bell-shaped random noise at the given RMS level
  let s = 0;
  for (let i = 0; i < 12; i++) { seed = (seed * 16807) % 2147483647; s += seed / 2147483647; }
  return (s - 6) * 10 ** (level / 20);
};
const change = (sig, tone) => rms(run(sig, tone)) - rms(run(sig, {}));
const check = (name, ok, value) => { assert.ok(ok, `${name}: ${value}`); console.log(`PASS  ${name} (${value.toFixed(1)} dB)`); };

for (const level of [-30, -40, -50]) { const c = change(noise(level), { denoise: 1 }); check(`noise at ${level} dB is reduced`, c < -8, c); }
for (const hz of [50, 100]) { const c = change(sine(-30, hz), { denoise: 1 }); check(`${hz} Hz hum is reduced`, c < -8, c); }
{ const c = change(sine(-20, 440), { denoise: 1 }); check('a held note is kept', c > -1.5, c); }
{ const c = change(sine(-20), { gate: 1 }); check('gate keeps speech level', c > -1, c); }
{ const c = change(sine(-50), { gate: 1 }); check('gate quietens pauses', c < -18, c); }
{ const p = peak(run(sine(0), { comp: 1 })); check('compressor holds a loud tone down', p < -5, p); }
{ const p = peak(run((t) => (t > 2.5 && t < 3 ? sine(0)(t) : sine(-40)(t)), { comp: 1 })); check('limiter catches a sudden shout', p < -0.3, p); }
{ const p = peak(run(sine(-3, 100), { comp: 1, low: 12 })); check('limiter works after a bass boost', p < -0.3, p); }

const sent = [];
const mixer = new MixerController({ setGain: async () => 'idle', hasLiveControl: () => false, getLastApply: () => 'idle', setTone: async (m) => sent.push(`${m.denoise ?? 0}${m.gate ?? 0}${m.comp ?? 0}`) }, () => {}, 1);
const base = { volume: 100, muted: false, ...FLAT };
for (const extra of [{}, { denoise: 1 }, { gate: 1 }, { comp: 1 }]) {
  mixer.sync({ mixer: { ...base, ...extra } });
  await new Promise((r) => setTimeout(r, 30));
}
assert.deepStrictEqual(sent, ['000', '100', '010', '001']);
console.log('PASS  each checkbox reaches the sound program');
