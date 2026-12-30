import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { StingerStore } from './stingers';
import { StingerRunner, type StingerCue, type StingerItem } from '../shared/stingers';

test('store: import, rename, limits, missing, delete, damaged list', () => {
  const root = mkdtempSync(join(tmpdir(), 'st-'));
  const good = join(root, 'Intro.webm');
  writeFileSync(good, Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0]));
  writeFileSync(join(root, 'bad.webm'), 'not a video');
  const store = new StingerStore(join(root, 'kept'));
  assert.equal(store.import(join(root, 'bad.webm')), 'type');
  assert.equal(store.import(join(root, 'none.webm')), 'copy');
  assert.equal(store.import(good), null);
  rmSync(good); // the app has its own copy
  const [s] = store.list();
  assert.equal(s!.name, 'Intro');
  assert.equal(s!.missing, false);
  const [u] = store.update(s!.id, { name: '   ', cutMs: -5, volume: 500 });
  assert.deepEqual([u!.name, u!.cutMs, u!.volume], ['Intro', 0, 100]);
  rmSync(join(root, 'kept', `${s!.id}.webm`));
  assert.equal(store.list()[0]!.missing, true);
  assert.deepEqual(store.remove(s!.id), []);
  writeFileSync(join(root, 'kept', 'index.json'), '{');
  assert.deepEqual(store.list(), []);
  assert.ok(readdirSync(join(root, 'kept')).includes('index.damaged.json'));
});

const item: StingerItem = { id: 'a', name: 'A', cutMs: 700, volume: 50, url: 'file:///a.webm', missing: false };
function rig(current: StingerItem | null | 'broken', length: number | null = 2000) {
  const log: string[] = [];
  const cues: StingerCue[] = [];
  let fire: (() => void) | null = null;
  const runner = new StingerRunner({
    current: () => current,
    probe: async () => length,
    cue: (c) => cues.push(c),
    cut: (change) => change(),
    wait: (ms, then) => { log.push(`wait ${ms}`); fire = then; return () => { fire = null; }; },
  });
  return { runner, log, cues, say: (w: string) => () => log.push(w), fire: () => fire?.() };
}
const tick = () => new Promise((r) => setImmediate(r));

test('runner: waits for the change moment and never stacks', async () => {
  const r = rig(item);
  r.runner.run('take', r.say('first'));
  r.runner.run('take', r.say('second'));
  await tick();
  assert.deepEqual(r.log, ['wait 700']);
  r.fire();
  assert.deepEqual(r.log, ['wait 700', 'second']);
  assert.equal(r.cues.length, 1);
});

test('runner: off, missing and broken files change at once; cancel drops the change', async () => {
  for (const [current, length] of [[null, 1], ['broken', 1], [{ ...item, missing: true }, 1], [item, null]] as const) {
    const r = rig(current, length);
    r.runner.run('take', r.say('now'));
    await tick();
    assert.deepEqual(r.log, ['now']);
    assert.equal(r.cues.length, 0);
  }
  const r = rig(item);
  r.runner.run('take', r.say('never'));
  await tick();
  r.runner.cancel();
  r.fire();
  assert.deepEqual(r.log, ['wait 700']);
  assert.equal(r.cues.at(-1), null);
});
