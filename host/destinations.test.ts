import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validServer } from './destinations';
import { StreamRunner, type EncoderHooks, type EncoderRunner, type RunnerStatus } from './streamRunner';

const ports = { youtube: 1, facebook: 2, tiktok: 3, custom: 4 };

test('only TikTok and Custom may use plain rtmp', () => {
  assert.equal(validServer('youtube', 'rtmp://x/y'), false);
  assert.equal(validServer('tiktok', 'rtmp://x/y'), true);
  assert.equal(validServer('custom', 'http://x'), false);
});

test('one platform failing leaves the others, and no key appears in status', async () => {
  const procs: { url: string; hooks: EncoderHooks; stopped: boolean }[] = [];
  const fake: EncoderRunner = {
    launch(spec, hooks) {
      const p = { url: spec.args.at(-1)!, hooks, stopped: false };
      procs.push(p);
      return { requestStop: () => { p.stopped = true; hooks.onExit(0); }, kill: () => hooks.onExit(null) };
    },
  };
  const runner = new StreamRunner(fake, { baseDelayMs: 60_000 });
  let last: RunnerStatus | undefined;
  runner.subscribe((s) => (last = s));
  await runner.startStream({
    inputArgs: [], relayPorts: ports,
    destinations: [{ id: 'youtube', server: 'rtmps://y/live2', key: 'SECRET-YT' }, { id: 'facebook', server: 'rtmps://f/rtmp/', key: 'SECRET-FB' }],
  });
  assert.equal(procs.length, 3); // one encoder, two senders
  const [main, yt, fb] = procs;
  assert.equal(fb!.url, 'rtmps://f/rtmp/SECRET-FB');
  main!.hooks.onProgress(1);
  yt!.hooks.onProgress(1);
  fb!.hooks.onLog('failed to open rtmps://f/rtmp/SECRET-FB: SECRET-FB rejected');
  fb!.hooks.onExit(1);
  assert.equal(last!.state, 'live');
  assert.deepEqual(last!.destinations!.map((d) => d.state), ['live', 'backoff']);
  assert.ok(!JSON.stringify(last).includes('SECRET'));
  await runner.setDestination('facebook', null);
  assert.equal(yt!.stopped, false);
  assert.equal(main!.stopped, false);
  await runner.stopStream();
  assert.ok(yt!.stopped && main!.stopped);
});

test('quick changes to one platform never leave two senders', async () => {
  let running = 0;
  const fake: EncoderRunner = {
    launch(spec, hooks) {
      const sender = spec.args.includes('flv');
      if (sender) running++;
      return { requestStop: () => setTimeout(() => { if (sender) running--; hooks.onExit(0); }, 5), kill: () => hooks.onExit(null) };
    },
  };
  const runner = new StreamRunner(fake);
  const d = (key: string) => ({ id: 'youtube' as const, server: 'rtmps://y/live2', key });
  await runner.startStream({ inputArgs: [], relayPorts: ports, destinations: [d('a')] });
  await Promise.all([runner.setDestination('youtube', d('b')), runner.setDestination('youtube', d('c'))]);
  assert.equal(running, 1);
  await runner.stopStream();
  assert.equal(running, 0);
});
