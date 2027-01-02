import { ok, strictEqual } from 'node:assert';
import { EXPIRE_MS, PRIORITY_MS, TeamHub, parseAction, type Helper, type Item } from './hub';

async function main(): Promise<void> {
  let t = 1_000_000, runs = 0;
  const hub = new TeamHub(() => t);
  const prepare = async () => ({ summary: 's', lines: [], run: async () => (runs++, async () => true) });
  const join = (role: 'words' | 'graphics') => hub.join('1.1.1.1', 'Ann', hub.pins[role]) as Helper;
  const w = join('words'), g = join('graphics');
  const send = async (h: Helper, a: unknown) => hub.submit(h, parseAction(a)!, prepare);
  const song = { type: 'song', id: 'a' };

  for (const bad of [{ type: 'blackStream' }, { type: 'stream-start' }, { type: 'camera' }, { type: 'verse', book: 'x', chapter: 1, from: 1, to: 99 }]) strictEqual(parseAction(bad), null);
  strictEqual(await send(g, song), 'Your role cannot do that.');
  const first = (await send(w, song)) as Item;
  strictEqual(first.status, 'waiting');
  strictEqual(runs, 0, 'nothing runs before approval');

  w.direct = true;
  strictEqual(first.status, 'waiting', 'changing the switch sends nothing');
  strictEqual(((await send(w, song)) as Item).status, 'sent');
  strictEqual(((await send(w, { type: 'nav', step: 1 })) as Item).status, 'waiting', 'next has its own switch');
  hub.directorActed();
  strictEqual(((await send(w, song)) as Item).status, 'waiting', 'Director priority');
  t += PRIORITY_MS;

  hub.paused = true;
  ok(typeof (await send(w, song)) === 'string');
  hub.paused = false;

  t += EXPIRE_MS;
  const before = runs;
  await hub.approve(first.id);
  strictEqual(first.status, 'expired');
  strictEqual(runs, before);

  w.direct = false;
  const waiting = (await send(w, song)) as Item;
  hub.disconnect(w.id);
  await hub.approve(waiting.id);
  strictEqual(runs, before, 'cleared on disconnect');
  strictEqual(hub.byToken(w.token), null);

  for (let i = 0; i < 5; i++) strictEqual(hub.join('9.9.9.9', 'x', 'nope'), 'pin');
  strictEqual(hub.join('9.9.9.9', 'x', hub.pins.words), 'wait');
  console.log('PASS team hub');
}
void main().catch((e) => {
  console.error(e);
  process.exit(1);
});

// Job 6: saved data and camera layout are always asked for, even from a helper who sends direct.
void (async () => {
  const hub = new TeamHub();
  const w = hub.join('2.2.2.2', 'Bo', hub.pins.words) as Helper;
  w.direct = true;
  let ran = 0;
  const prepared = async () => ({ summary: 's', lines: [], run: async () => (ran++, null) });
  for (const action of [{ type: 'addSong', title: 't', artist: '', text: 'a\nb' }, { type: 'split', on: true }]) {
    const item = (await hub.submit(w, parseAction(action)!, prepared)) as Item;
    strictEqual(item.status, 'waiting');
  }
  strictEqual(ran, 0);
  strictEqual(parseAction({ type: 'addSong', title: 't', artist: '', text: '' }), null);
})();
