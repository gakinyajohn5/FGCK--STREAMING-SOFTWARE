// Banner and smooth moves checks. Run: node tools/docktest/claude3.mjs
import assert from 'node:assert';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const load = async (entry) => {
  const r = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm' });
  return import(`data:text/javascript,${encodeURIComponent(r.outputFiles[0].text)}`);
};
const dom = new JSDOM('<div id="stage"></div>', { url: 'http://localhost/' });
const win = dom.window;
Object.assign(globalThis, { window: win, document: win.document, Option: win.Option, HTMLVideoElement: win.HTMLVideoElement, getComputedStyle: win.getComputedStyle });
win.HTMLMediaElement.prototype.load = function () {};
win.HTMLMediaElement.prototype.pause = function () {};
win.HTMLMediaElement.prototype.play = async function () {};
win.HTMLCanvasElement.prototype.getContext = () => null;

const L = await load('app/renderer/shared/sceneLayout.ts');
const src = (id, type, props = {}) => ({ id, type, props });
assert.deepStrictEqual(L.pairSources([src('1', 'camera', { deviceId: 'x' }), src('2', 'colour', { color: '#000' })], [src('9', 'camera', { deviceId: 'x' }), src('8', 'colour', { color: '#fff' })]), [0, -1]);
assert.deepStrictEqual(L.pairSources([src('a', 'image', { url: 'u' }), src('b', 'image', { url: 'u' })], [src('b', 'image', { url: 'u' }), src('c', 'image', { url: 'u' })]), [1, 0]);
assert.equal(L.readMoveSpeed('{damaged'), 'off');

const B = await load('app/renderer/shared/bannerLayer.ts');
assert.equal(B.readSpec({ videoUrl: 'https://example.com/a.webm' }).videoUrl, '');
assert.equal(B.readSpec(null).size, 48);
const stage = document.getElementById('stage');
const layer = new B.BannerLayer(stage);
const el = stage.querySelector('.fgck-banner');
const video = () => [...el.children].map((c) => c.shadowRoot?.querySelector('video')).find(Boolean);
const show = (target, seq = 1, url = 'file:///a.webm') => ({ dock: 'banner', target, data: { type: 'show', spec: { seq, videoUrl: url, name: 'A' } } });
layer.receive(show('both'), 'screen');
const first = video();
assert.ok(first);
layer.receive(show('both'), 'screen');
assert.equal(video(), first, 'the repeat message does not restart the video');
layer.receive(show('both', 2), 'screen');
assert.equal(el.querySelectorAll('div').length > 0 && [...el.children].filter((c) => c.shadowRoot).length, 1, 'only one plays');
layer.setCovered(true);
assert.equal(el.style.display, 'none');
layer.setCovered(false);
layer.receive(show('stream'), 'screen');
assert.equal(el.style.display, 'none');
assert.equal(video(), undefined, 'a hidden banner has no video left');
layer.receive(show('both', 3), 'screen');
video().onerror();
assert.equal(video(), undefined);
assert.match(el.textContent, /A/);
layer.receive({ dock: 'tvGraphics', target: 'both', data: { type: 'hide' } }, 'screen');
assert.equal(el.style.display, 'block', 'other docks do not touch the banner');

const D = await load('app/renderer/operator/docks/addons/banner.ts');
for (const bad of [null, 5, 'x', { people: 'no', x: 'far', target: 7 }]) {
  const s = D.readSettings(bad);
  assert.equal(s.target, 'both');
  assert.deepStrictEqual(s.people, []);
}
const sent = [];
window.dockApi = { load: async () => ({ name: 'Saved', people: [{ name: 'P' }] }), save: async () => true, send: (m) => sent.push(m) };
const body = document.createElement('div');
const stop = D.bannerDock.mount(body);
await new Promise((r) => setTimeout(r, 20));
const press = (label) => [...body.querySelectorAll('button')].find((b) => b.textContent === label).click();
press('Banner: OFF');
assert.equal(sent.at(-1).data.type, 'show');
stop();
assert.equal(sent.at(-1).data.type, 'hide', 'closing the dock takes the banner down');

const T = await load('app/renderer/shared/transition.ts');
const host = document.createElement('div');
document.body.append(host);
let made = 0;
win.HTMLElement.prototype.animate = () => { made++; return { cancel() {} }; };
const box = (id) => { const d = document.createElement('div'); d.style.left = '0px'; host.append(d); return { src: src(id, 'colour', { color: id }), el: d }; };
const mover = new T.Mover(host, null, () => true);
assert.ok(mover.ready);
assert.equal(new T.Mover(host, null, () => false).ready, false, 'safe graphics cuts');
const old = [box('one'), box('two')];
for (let i = 0; i < 5; i++) mover.play(mover.snapshot(old), [old[0], box('three')], 250);
assert.ok(host.querySelector('.fgck-moves').childElementCount <= 1, 'no ghost pile-up');
mover.stop();
assert.equal(host.querySelector('.fgck-moves').childElementCount, 0);
console.log('banner and smooth move tests passed');
process.exit(0);
