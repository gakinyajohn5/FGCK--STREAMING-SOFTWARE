import assert from 'node:assert';
import { build } from 'esbuild';

const load = async (f) => {
  const r = await build({ entryPoints: [`app/renderer/operator/docks/addons/${f}.ts`], bundle: true, write: false, format: 'esm' });
  return import(`data:text/javascript,${encodeURIComponent(r.outputFiles[0].text)}`);
};

// --- Layouts
const L = await load('layoutsModel');
for (const bad of [null, 7, 'x', {}, { layouts: 'no' }]) assert.deepStrictEqual(L.cleanLayouts(bad).map((l) => l.name), L.STARTERS);
assert.equal(L.cleanLayouts([null, { id: 1 }, { id: 'a', name: 'A', sources: [null, {}] }]).length, 1);
const src = (id, more = {}) => ({ id, name: id, type: 'image', visible: true, locked: false, outputs: 'both', x: 0, y: 0, w: 1, h: 1, fit: 'contain', opacity: 1, props: {}, ...more });
const col = { activeSceneId: 'two', scenes: [{ id: 'one', name: 'One', sources: [src('a'), src('b', { x: 0.5 }), src('c')] }, { id: 'two', name: 'Two', sources: [] }] };
const layout = { id: 'l', name: 'L', sceneId: 'one', sources: L.capture(col.scenes[0]) };
// delete c, add d, move things about, lock b
col.scenes[0].sources = [src('b', { x: 0.9, locked: true }), src('a', { visible: false, rot: 90 }), src('d', { x: 0.3 })];
assert.equal(L.applyLayout(col, layout), true);
assert.equal(col.activeSceneId, 'one');
const by = Object.fromEntries(col.scenes[0].sources.map((s) => [s.id, s]));
assert.equal(by.a.visible, true);
assert.equal(by.a.rot, undefined);
assert.equal(by.b.x, 0.9, 'locked source is left alone');
assert.equal(by.d.x, 0.3, 'new source is left alone');
assert.equal(col.scenes[0].sources.length, 3, 'deleted source is not brought back');
assert.equal(L.applyLayout(col, { ...layout, sceneId: 'gone' }), false);
// what is saved must load back the same
const reload = (x) => JSON.parse(JSON.stringify(x));
assert.deepStrictEqual(L.cleanLayouts(reload([layout])), [layout]);
console.log('layout tests passed');

// --- Sermon markers
const M = await load('markersModel');
for (const bad of [null, 'x', [], { markers: 5 }]) assert.deepStrictEqual(M.cleanMarkers(bad), { key: 'F7', markers: [] });
assert.equal(M.cleanMarkers({ key: '', markers: [{ id: 'a' }, null] }).markers.length, 0);
assert.equal(M.stamp(0), '00:00');
assert.equal(M.stamp(69_900), '01:09');
assert.equal(M.stamp(3_909_000), '1:05:09');
const mk = (ms, name) => ({ id: name, session: 1, from: 'stream', ms, name });
let made = M.chapters([mk(600_000, 'Sermon'), mk(120_000, 'Praise\nsongs')]);
assert.equal(made.text, '00:00 Start\n02:00 Praise songs\n10:00 Sermon');
assert.deepStrictEqual(made.warnings, []);
assert.equal(M.chapters([mk(100, 'A')]).text, '00:00 A');
assert.match(M.chapters([mk(100, 'A')]).warnings[0], /three/);
assert.match(M.chapters([mk(30_000, 'A'), mk(39_000, 'B')]).warnings[0], /10 seconds/);
assert.deepStrictEqual(M.chapters([mk(30_000, 'A'), mk(40_000, 'B')]).warnings, []);
const saved = { key: 'F6', markers: [mk(5000, 'A')] };
assert.deepStrictEqual(M.cleanMarkers(JSON.parse(JSON.stringify(saved))), saved);
console.log('marker tests passed');

// --- Rules
const R = await load('rulesModel');
for (const bad of [null, 'x', [], { rules: 1 }]) assert.deepStrictEqual(R.cleanRules(bad), { off: false, rules: [], log: [] });
assert.equal(R.cleanRules({ off: 'yes' }).off, true);
assert.equal(R.cleanRules({ rules: [{ id: 'a', when: 'time', time: '25:00', do: 'scene' }, { id: 'b', when: 'nope', do: 'scene' }] }).rules.length, 0);

const rule = (id, more) => ({ id, on: true, when: 'countdownEnded', whenScene: '', time: '', do: 'scene', target: 'B', lastDay: '', ...more });
function setup(rules, start = new Date(2026, 11, 27, 9, 59, 30).getTime()) {
  const w = { t: start, live: 'A', did: [], data: { off: false, rules, log: [] } };
  w.engine = R.makeEngine({
    data: () => w.data, save: (d) => { w.data = d; }, now: () => w.t, liveScene: () => w.live,
    act: (r) => { w.did.push(r.id); if (r.do !== 'scene') return { text: 'ok' }; w.live = r.target; return { text: 'ok', switchedTo: r.target }; },
  });
  return w;
}
// a rule's switch never triggers another rule; the same switch by a person does
let w = setup([rule('one'), rule('two', { when: 'sceneSwitched', whenScene: 'B', target: 'A' })]);
w.engine.event({ type: 'countdownEnded' });
w.t += 1000; w.engine.event({ type: 'sceneSwitched', sceneId: 'B' });
assert.deepStrictEqual(w.did, ['one']);
w.t += 1000; w.engine.event({ type: 'sceneSwitched', sceneId: 'B' });
assert.deepStrictEqual(w.did, ['one', 'two']);
// two rules at the same moment both run, in list order, and neither chains
w = setup([rule('x', { target: 'C' }), rule('y'), rule('z', { when: 'sceneSwitched', whenScene: 'B' }), rule('q', { when: 'sceneSwitched', whenScene: 'C' })]);
w.engine.event({ type: 'countdownEnded' });
w.t += 1000; w.engine.event({ type: 'sceneSwitched', sceneId: 'B' });
assert.deepStrictEqual(w.did, ['x', 'y']);
// off and disabled
w = setup([rule('one', { on: false })]); w.engine.event({ type: 'countdownEnded' });
w.data = { ...w.data, off: true, rules: [rule('one')] }; w.engine.event({ type: 'countdownEnded' });
assert.deepStrictEqual(w.did, []);
w.engine.test(rule('one'));
assert.deepStrictEqual(w.did, ['one'], 'Test still works with automation off');
// time rules: once a day, never late after a restart
const at = (d, h, m, s) => new Date(2026, 11, d, h, m, s).getTime();
w = setup([rule('t', { when: 'time', time: '10:00' })]);
w.t = at(27, 10, 0, 0); w.engine.tick(); w.t += 1000; w.engine.tick();
assert.deepStrictEqual(w.did, ['t']);
w.t = at(28, 10, 0, 1); w.engine.tick();
assert.deepStrictEqual(w.did, ['t', 't']);
for (const start of [at(27, 10, 0, 20), at(27, 10, 5, 0)]) {
  w = setup([rule('t', { when: 'time', time: '10:00' })], start);
  w.t += 1000; w.engine.tick();
  assert.deepStrictEqual(w.did, []);
}
for (let i = 0; i < 40; i++) w.engine.test(rule('t'));
assert.equal(w.data.log.length, 30);
assert.deepStrictEqual(R.cleanRules(JSON.parse(JSON.stringify(w.data))), w.data);
console.log('rule tests passed');

// --- The Markers dock itself, with a pretend live recording
const { JSDOM } = await import('jsdom');
const dom = new JSDOM('<body></body>', { url: 'http://localhost/', pretendToBeVisual: true });
const files = {};
let now = 1_000_000;
Date.now = () => now;
for (const k of ['window', 'document', 'localStorage', 'Option', 'HTMLElement', 'KeyboardEvent']) globalThis[k] = dom.window[k];
window.studioApi = { send() {} };
window.dockApi = { load: async (id) => files[id] ?? null, save: async (id, v) => { files[id] = JSON.parse(JSON.stringify(v)); return true; } };
document.execCommand = () => true;
const bundle = await build({
  stdin: { contents: "export { ctx } from './app/renderer/operator/core/ctx'; export { markersDock } from './app/renderer/operator/docks/addons/markers';", resolveDir: '.', loader: 'ts' },
  bundle: true, write: false, format: 'esm',
});
const app = await import(`data:text/javascript,${encodeURIComponent(bundle.outputFiles[0].text)}`);
await new Promise((r) => setTimeout(r, 20));
const press = () => window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'F7', bubbles: true }));
press();
assert.equal(files.markers, undefined, 'nothing saved when not recording');
app.ctx.runner.recording = { status: { state: 'live' }, at: now, liveSince: now };
now += 65_000; press(); // dock is closed
now += 30_000; press();
assert.deepStrictEqual(files.markers.markers.map((m) => [m.ms, m.from, m.name]), [[65_000, 'recording', 'Marker 1'], [95_000, 'recording', 'Marker 2']]);
const body = document.body.appendChild(document.createElement('div'));
const stopDock = app.markersDock.mount(body);
[...body.querySelectorAll('button')].find((b) => b.textContent === 'Copy for YouTube').click();
assert.equal(body.querySelector('textarea').value, '00:00 Start\n01:05 Marker 1\n01:35 Marker 2');
assert.match(body.querySelector('p').textContent, /^Copied/);
stopDock();
console.log('marker dock tests passed');
process.exit(0);
