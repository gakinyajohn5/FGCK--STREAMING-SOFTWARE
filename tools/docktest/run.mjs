import assert from 'node:assert';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const load = async (f) => {
  const r = await build({ entryPoints: [`app/renderer/operator/docks/addons/${f}.ts`], bundle: true, write: false, format: 'esm' });
  return import(`data:text/javascript,${encodeURIComponent(r.outputFiles[0].text)}`);
};
const ev = await load('events');
const seen = [];
ev.onDockEvent(() => { throw new Error('bad listener'); });
ev.onDockEvent((e) => seen.push(e.type));
console.error = () => {};
const watch = ev.makeWatcher();
watch('a', 50, 100); // already over at startup
watch('a', 200, 150);
watch('b', 200, 250);
watch('b', 200, 300);
assert.deepStrictEqual(seen, ['sceneSwitched', 'countdownEnded']);

const dom = new JSDOM('<header></header>', { url: 'http://localhost/' });
globalThis.document = dom.window.document;
globalThis.localStorage = dom.window.localStorage;
localStorage.setItem('addonDocks.v1', '{damaged');
const { initAddonShell } = await load('shell');
let stopped = 0;
initAddonShell([{ id: 'ok', title: 'Ok', mount: () => () => stopped++ }, { id: 'bad', title: 'Bad', mount: () => { throw new Error('x'); } }], document.querySelector('header'));
const [ok, bad] = document.querySelectorAll('.addon-item');
ok.click(); bad.click();
assert.equal(document.querySelectorAll('.addon-dock').length, 2);
assert.match(document.body.textContent, /had a problem/);
document.querySelector('.addon-tab').click(); // show Ok first: the menu then closes it
ok.click();
assert.equal(stopped, 1);
assert.equal(localStorage.getItem('addonDocks.v1'), '["bad"]');
console.log('dock tests passed');
await import('./health.mjs');
await import('./ai2.mjs');
