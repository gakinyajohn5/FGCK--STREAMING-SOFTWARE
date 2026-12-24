// AI 4: Extras shows one panel at a time and hidden panels stay mounted and running.
import assert from 'node:assert';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const out = await build({ entryPoints: ['app/renderer/operator/docks/addons/shell.ts'], bundle: true, write: false, format: 'esm' });
const { initAddonShell } = await import(`data:text/javascript,${encodeURIComponent(out.outputFiles[0].text)}`);
const dom = new JSDOM('<div id="topRow"></div><header></header>', { url: 'http://localhost/' });
Object.assign(globalThis, { document: dom.window.document, localStorage: dom.window.localStorage });
let stopped = 0;
const dock = (id) => ({ id, title: id, mount: (b) => { b.textContent = id; return () => { stopped++; }; } });
initAddonShell([dock('A'), dock('B')], document.querySelector('header'));
const item = (t) => [...document.querySelectorAll('.addon-item')].find((x) => x.textContent === t).click();
const visible = () => [...document.querySelectorAll('.addon-dock')].filter((p) => !p.hidden).map((p) => p.querySelector('.dock-b').textContent).join();
item('A'); item('B');
assert.equal(visible(), 'B');
assert.equal(document.querySelectorAll('.addon-dock').length, 2);
document.querySelector('.addon-tab').click();
assert.equal(visible(), 'A');
assert.equal(stopped, 0, 'hidden panels keep running');
item('B'); assert.equal(visible(), 'B'); assert.equal(stopped, 0);
item('B'); assert.equal(visible(), 'A'); assert.equal(stopped, 1);
console.log('ai4: all passed');
