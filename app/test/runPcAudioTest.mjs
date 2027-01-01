/** Buffer behaviour, then the real feeder mixing a test tone with computer sound sent over UDP. Needs ffmpeg. */
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = mkdtempSync(join(tmpdir(), 'pc-'));
const load = async (entry) => {
  const r = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node' });
  const file = join(dir, `${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, r.outputFiles[0].text);
  return import(pathToFileURL(file).href);
};
const { PcBuffer, readPc } = await load('app/shared/pcAudio.ts');
assert.equal(readPc({ on: 'yes', volume: 500, delay: -1 }).volume, 100);
const b = new PcBuffer();
assert.ok(b.pull(480, 1, 0).every((v) => v === 0));
b.push(new Int16Array(9600 * 2).fill(1000));
assert.equal(b.pull(480, 0.5, 0)[0], 500);
b.clear();
b.push(new Int16Array(9600 * 2).fill(1000));
const d = b.pull(4800, 1, 50);
assert.equal(d[2399 * 2], 0);
assert.equal(d[2400 * 2], 1000);
console.log('PASS  buffer: silence, volume, delay');

const { MediaFeed } = await load('app/main/mediaFeed.ts');
const port = () => new Promise((res) => { const s = createSocket('udp4'); s.bind(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const streamPort = await port();
const recordingPort = await port();
const got = join(dir, 'out.ts');
const receiver = spawn('ffmpeg', ['-v', 'error', '-y', '-i', `udp://127.0.0.1:${streamPort}?timeout=4000000`, '-vn', '-f', 'wav', got]);
const feed = new MediaFeed({ ffmpegPath: 'ffmpeg', width: 320, height: 180, fps: 10, streamPort, recordingPort, log: () => {},
  audioInputOverride: ['-re', '-f', 'lavfi', '-i', 'sine=f=300:r=44100'] });
feed.setPc({ on: true, volume: 100, delay: 0 }, await port());
feed.setWanted(true);
const chunk = new Int16Array(2048 * 2);
let n = 0;
const started = Date.now();
const timer = setInterval(() => {
  while (n < ((Date.now() - started) / 1000) * 48000) {
    for (let i = 0; i < 2048; i++, n++) chunk[i * 2] = chunk[i * 2 + 1] = Math.sin((2 * Math.PI * 2000 * n) / 48000) * 8000;
    feed.pushPc(chunk.slice());
  }
}, 10);
await new Promise((r) => setTimeout(r, 7000));
clearInterval(timer);
await feed.dispose();
await new Promise((r) => receiver.on('close', r));
const level = (hz) => new Promise((res) => {
  let err = '';
  const p = spawn('ffmpeg', ['-hide_banner', '-ss', '3', '-t', '2', '-i', got, '-af', `bandpass=f=${hz}:w=100:t=h,volumedetect`, '-f', 'null', '-']);
  p.stderr.on('data', (x) => (err += x));
  p.on('close', () => res(Number(/mean_volume: (-?[\d.]+)/.exec(err)?.[1] ?? -99)));
});
const [mic, pc, none] = [await level(300), await level(2000), await level(5000)];
console.log({ mic, pc, none });
assert.ok(mic > none + 15 && pc > none + 15, 'both sounds must be in the stream');
console.log('PASS  feeder mixes microphone input and computer sound');
process.exit(0);
