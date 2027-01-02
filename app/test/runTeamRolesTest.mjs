/** Background and Camera helpers: what they may send, approval by default, and Undo. */
import assert from 'node:assert';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = mkdtempSync(join(tmpdir(), 'team-'));
const load = async (entry) => {
  const r = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node' });
  const file = join(dir, `${Math.random().toString(36).slice(2)}.mjs`);
  writeFileSync(file, r.outputFiles[0].text);
  return import(pathToFileURL(file).href);
};
const { TeamService } = await load('app/main/team/service.ts');
const { parseAction } = await load('app/main/team/hub.ts');

assert.equal(parseAction({ type: 'camera', slot: 5, zoom: 1, x: 0, y: 0 }), null);
assert.equal(parseAction({ type: 'camera', slot: 0, zoom: 9, x: 0, y: 0 }), null);
assert.equal(parseAction({ type: 'camera', slot: 0, zoom: 2, x: 'a', y: 0 }), null);

const state = { slides: [], liveIndex: 0, overlays: { tickerText: '', countdownEndMs: 0, logoCorner: false },
  screen: { bgId: 'a', blackout: false, blankText: false }, stream: { bgId: 'b', blackout: false, blankText: false } };
const store = { getState: () => state, subscribe: () => () => {}, dispatch: (e) => {
  for (const t of e.target === 'both' ? ['screen', 'stream'] : [e.target]) state[t] = { ...state[t], bgId: e.bgId };
} };
const asked = [];
const lookup = async (q) => {
  asked.push(q.kind);
  if (q.kind === 'backgrounds') return [{ id: 'new', name: 'New one' }];
  if (q.kind === 'cameras') return [{ slot: 0, name: 'Pulpit', ready: true, live: false, frame: { zoom: 1, x: 0, y: 0 } }];
  if (q.kind === 'camera') return { live: -1, frame: null };
  return true;
};
const team = new TeamService({ store, lookup, tv: {}, church: () => 'C', address: () => null });
const join_ = async (role) => (await team.api('POST', '/api/team/join', null, { name: role, pin: team.view().pins[role] }, role)).body.token;
const bg = await join_('backgrounds');
const cam = await join_('camera');
const act = (token, body) => team.api('POST', '/api/team/act', token, body, 'x');

assert.equal((await act(cam, { type: 'background', id: 'new' })).status, 403);
assert.equal((await act(bg, { type: 'camera', slot: 0, zoom: 1, x: 0, y: 0 })).status, 403);
assert.equal((await act(bg, { type: 'background', id: 'nope' })).status, 403);

assert.equal((await act(bg, { type: 'background', id: 'new' })).body.status, 'waiting');
assert.equal(state.screen.bgId, 'a', 'nothing changes before approval');
let item = team.view().items.at(-1);
await team.control({ action: 'approve', item: item.id });
assert.deepEqual([state.screen.bgId, state.stream.bgId], ['new', 'new']);
await team.control({ action: 'undo', item: item.id });
assert.deepEqual([state.screen.bgId, state.stream.bgId], ['a', 'b']);
console.log('PASS  background helper: approval, send, undo');

assert.equal((await act(cam, { type: 'camera', slot: 0, zoom: 1.5, x: -0.5, y: 0 })).body.status, 'waiting');
assert.ok(!asked.includes('camera'), 'camera untouched before approval');
item = team.view().items.at(-1);
await team.control({ action: 'approve', item: item.id });
await team.control({ action: 'undo', item: item.id });
assert.ok(asked.includes('camera') && asked.includes('cameraUndo'));
await team.control({ action: 'pause', on: true });
assert.equal((await act(cam, { type: 'camera', slot: 0, zoom: 1, x: 0, y: 0 })).status, 403);
console.log('PASS  camera helper: approval, send, undo, pause');
