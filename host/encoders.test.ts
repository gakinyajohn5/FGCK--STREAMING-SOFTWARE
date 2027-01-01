import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectEncoder, videoArgs } from './encoders';
import { StreamRunner, type EncoderHooks, type EncoderRunner } from './streamRunner';

test('detection takes the first encoder that works, else x264', async () => {
  assert.equal(await detectEncoder(async (e) => e === 'h264_qsv'), 'h264_qsv');
  assert.equal(await detectEncoder(async () => { throw new Error('x'); }), 'libx264');
  assert.ok(videoArgs('libx264').includes('veryfast'));
});

function rig() {
  const used: string[] = [];
  let hooks: EncoderHooks;
  const fake: EncoderRunner = {
    launch(spec, h) {
      if (!spec.args.includes('-c:v')) return { requestStop: () => h.onExit(0), kill: () => h.onExit(null) };
      hooks = h;
      used.push(spec.args[spec.args.indexOf('-c:v') + 1]!);
      return { requestStop: () => h.onExit(0), kill: () => h.onExit(null) };
    },
  };
  const runner = new StreamRunner(fake, { baseDelayMs: 1, maxDelayMs: 1 }, () => {}, () => 'h264_nvenc');
  const start = () => runner.startStream({ destinations: [{ id: 'custom', server: 'rtmps://x/y', key: 'k' }], relayPorts: { youtube: 1, facebook: 2, tiktok: 3, custom: 4 }, inputArgs: [] });
  const wait = () => new Promise((r) => setTimeout(r, 15));
  return { used, runner, start, wait, hooks: () => hooks };
}

test('an encoder error falls back to x264 at the next try', async () => {
  const r = rig();
  await r.start();
  r.hooks().onLog('[h264_nvenc @ 0x1] No capable devices found');
  r.hooks().onExit(1);
  await r.wait();
  assert.deepEqual(r.used, ['h264_nvenc', 'libx264']);
  await r.runner.shutdown();
});

test('two failures with no output fall back; one failure after output does not; stop resets', async () => {
  const r = rig();
  await r.start();
  r.hooks().onProgress(1);
  r.hooks().onExit(1);
  await r.wait();
  r.hooks().onExit(1);
  await r.wait();
  r.hooks().onExit(1);
  await r.wait();
  assert.deepEqual(r.used, ['h264_nvenc', 'h264_nvenc', 'h264_nvenc', 'libx264']);
  await r.runner.stopStream();
  await r.start();
  assert.equal(r.used.at(-1), 'h264_nvenc');
  await r.runner.shutdown();
});
