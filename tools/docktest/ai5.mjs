import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<body><div id="dock"></div></body>', { url: 'http://localhost/', pretendToBeVisual: true });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, Option: dom.window.Option, KeyboardEvent: dom.window.KeyboardEvent });
Object.assign(globalThis, { localStorage: dom.window.localStorage });
window.studioApi = {};
const bundle = await build({ entryPoints: ['app/renderer/operator/docks/addons/tvGraphics.ts'], bundle: true, write: false, format: 'esm' });
const mod = await import(`data:text/javascript,${encodeURIComponent(bundle.outputFiles[0].text)}`);
const clean = mod.readQuickLowerThirdSettings;
assert.deepEqual(clean(null), { target: 'both', entries: [], autoHideSeconds: 0, shortcut: '' });
assert.equal(clean({ target: 'bad', autoHideSeconds: 999, shortcut: 'AB', entries: [null, { name: '', style: 3 }, { name: '  Grace  ', role: ' Pastor ', style: 99 }] }).entries.length, 1);
assert.deepEqual(clean({ entries: [{ name: 'Grace', role: 'Pastor', style: 99 }] }).entries[0], { id: 'quick-1', name: 'Grace', role: 'Pastor', style: 1 });
assert.equal(clean({ target: 'stream', autoHideSeconds: 25, shortcut: 'k' }).target, 'stream');

const saved = {};
const sent = [];
let design = { ltId: 4, ltTitle: 'Old', ltSub: 'Existing', showLt: false, ltCat: 'Existing category' };
window.dockApi = {
  load: async () => ({ target: 'both', entries: [{ id: 'a', name: 'Grace', role: 'Pastor', style: 2 }, { id: 'b', name: 'Peter', role: 'Guest', style: 3 }] }),
  save: async (_id, value) => { saved.value = structuredClone(value); return true; },
  send: (message) => sent.push(message),
  tvState: async () => design,
};
const body = document.getElementById('dock');
const stop = mod.tvGraphicsDock.mount(body);
await new Promise((resolve) => setTimeout(resolve, 20));
assert.match(body.textContent, /Grace/);
const button = (label) => [...body.querySelectorAll('button')].find((b) => b.textContent === label);
button('Grace — Pastor').click();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(sent.at(-1).data.patch.quick.ltTitle, 'Grace');
assert.equal(sent.at(-1).data.patch.quick.ltId, 2);
assert.equal(sent.at(-1).data.patch.quick.ltCat, 'FGCK KISERIAN');
assert.equal(sent.at(-1).data.patch.show.showLt, true);
assert.match(body.querySelector('p[aria-live]').textContent, /ON/);
button('Grace — Pastor').click();
assert.equal(sent.at(-1).data.patch.show.showLt, false, 'second click hides');
button('↑').disabled;
button('Next').click();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(sent.at(-1).data.patch.quick.ltTitle, 'Grace');
stop();
console.log('AI 5 quick lower thirds tests passed');
process.exit(0);
