#!/usr/bin/env node
// Smoke test of the voice dock WITHOUT Electron: the dock is bundled with esbuild, outside modules are replaced by small
// stand-ins, and it runs inside jsdom. It checks: nothing is sent to Preview by itself, the typing test finds a verse,
// "Send to Preview" dispatches APP_ADD_SLIDES (Live is not touched), "Dismiss" goes to the history, the online engine
// does not start unless it was confirmed, the microphone is never opened for the typing test, and Stop ends everything.
//   node tools/uitest/voice-dock.mjs        (needs `npm i -D jsdom`; prints SKIPPED when jsdom is missing)
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
let JSDOM;
try {
  ({ JSDOM } = await import('jsdom'));
} catch {
  console.log('SKIPPED  voice-dock.mjs: jsdom is not installed (npm i -D jsdom)');
  process.exit(0);
}

const stubs = {
  churchProfile: `export const CHURCH_PROFILE = { shortName: 'Test church', defaultBible: 'KJV' };`,
  verseParser: `export function parseCitation(t) { return /^[1-3]?\\s?[A-Za-z ]+ \\d+(:\\d+(-\\d+)?)?$/.test(t) ? { ref: { text: t } } : null; }`,
  ctx: `export const ctx = { info: { audioDevice: null } };
export const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const note = (t) => { (globalThis.__notes ||= []).push(t); };
export const on = () => {};
export const send = (e) => { (globalThis.__sent ||= []).push(e); };`,
  i18n: `export const getLang = () => 'en';`,
  micMeter: `export const pickInput = () => null;`,
  library: `export const bible = { async refToSlides(ref) { (globalThis.__refs ||= []).push(ref.text); return [{ id: 'v:1', kind: 'verse', section: ref.text, lines: ['x'] }]; } };`,
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-dock-'));
for (const [k, v] of Object.entries(stubs)) fs.writeFileSync(path.join(dir, `${k}.js`), v);
const out = path.join(dir, 'dock.js');
await build({
  entryPoints: [path.join(root, 'app/renderer/operator/docks/voice.ts')],
  bundle: true,
  format: 'iife',
  globalName: 'VoiceDock',
  platform: 'browser',
  outfile: out,
  logLevel: 'error',
  plugins: [
    {
      name: 'stand-ins',
      setup(b) {
        const map = [
          [/config\/churchProfile$/, 'churchProfile'],
          [/state\/verseParser$/, 'verseParser'],
          [/core\/ctx$/, 'ctx'],
          [/core\/i18n$/, 'i18n'],
          [/core\/micMeter$/, 'micMeter'],
          [/\/library$/, 'library'],
        ];
        b.onResolve({ filter: /.*/ }, (a) => {
          for (const [re, name] of map) if (re.test(a.path)) return { path: path.join(dir, `${name}.js`) };
          return null;
        });
      },
    },
  ],
});

const pack = JSON.parse(fs.readFileSync(path.join(root, 'app/data/kjv.pack.json'), 'utf8'));
const dom = new JSDOM('<!doctype html><body><div id="voiceDock"></div></body>', { runScripts: 'outside-only', url: 'file:///app/renderer/operator/index.html' });
const w = dom.window;
let mics = 0;
w.eval(`globalThis.__sent = []; globalThis.__notes = []; globalThis.__refs = [];`);
Object.defineProperty(w.navigator, 'mediaDevices', {
  value: { enumerateDevices: async () => [], getUserMedia: async () => { mics++; throw new Error('no mic in test'); }, addEventListener() {} },
});
w.XMLHttpRequest = class {
  open(_m, url) { this.url = url; }
  send() { setTimeout(() => { this.response = this.url.endsWith('kjv.pack.json') ? pack : null; this.onload(); }, 0); }
};
// the vendored speech engine is not there: make the script tag fail at once instead of waiting forever
const append = w.document.head.appendChild.bind(w.document.head);
w.document.head.appendChild = (el) => (el.tagName === 'SCRIPT' ? (setTimeout(() => el.onerror?.(), 0), el) : append(el));
w.eval(fs.readFileSync(out, 'utf8'));
w.eval('VoiceDock.initVoice()');

let failed = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) failed++; };
const wait = async (cond, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (cond()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };
const $ = (s) => w.document.querySelector(s);
const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));

ok(!!$('#vxToggle') && $('#voiceDock').contains($('#vxToggle')), 'dock is drawn into #voiceDock');
ok($('#vxEngine').value === 'local' && !$('#vxOnlineOk'), 'offline engine is the default; no online switch shown');
ok(w.eval('__sent.length') === 0, 'nothing is sent to the projector or Preview at start');

click($('#vxToggle'));
ok(await wait(() => /not installed|model/i.test($('#vxStatus').textContent)), 'no offline speech model: honest message, typing test still available');
ok(mics === 0, 'microphone was not opened for the typing test');

$('#vxTest').value = 'turn with me to John chapter three verse sixteen';
click($('[data-vx="test"]'));
ok(await wait(() => $('#vxCards .card')), 'a card appears for a spoken reference');
ok(/John 3:16/.test($('#vxCards').textContent), 'card says John 3:16');
ok(w.eval('__sent.length') === 0, 'a suggestion is never sent by itself');

click($('[data-vx="send"]'));
ok(await wait(() => w.eval('__sent.length') === 1), 'Send to Preview dispatches one event');
const ev = JSON.parse(w.eval('JSON.stringify(__sent[0])'));
ok(ev.type === 'APP_ADD_SLIDES' && ev.slides.length === 1, 'the event is APP_ADD_SLIDES (Preview moves, Live is untouched)');
ok(!$('#vxCards .card') && /John 3:16/.test($('#vxHistory').textContent) && /sent/.test($('#vxHistory').textContent), 'card moved to history as sent');

$('#vxTest').value = 'the Lord is my shepherd I shall not want';
click($('[data-vx="test"]'));
ok(await wait(() => $('#vxCards .card')), 'a quoted verse (no reference) gives a card');
ok(/Psalms 23:1/.test($('#vxCards').textContent) && /shepherd/.test($('#vxCards').textContent), 'card names Psalms 23:1 and shows its text');
click($('[data-vx="dismiss"]'));
ok(!$('#vxCards .card') && /dismissed/.test($('#vxHistory').textContent), 'Dismiss clears the card and logs it');
ok(w.eval('__sent.length') === 1, 'dismissing sends nothing');

click($('#vxToggle'));
ok(await wait(() => /^Off/.test($('#vxStatus').textContent)), 'Stop: status is off');

$('#vxEngine').value = 'online';
$('#vxEngine').dispatchEvent(new w.Event('change', { bubbles: true }));
ok(!!$('.vx .badge') && /online/.test($('.vx .badge').textContent), 'online engine shows the "online" label');
click($('#vxToggle'));
ok(await wait(() => /not available|Stopped/.test($('#vxStatus').textContent)), 'online engine does not start without the confirmation box');
ok(mics === 0, 'microphone still never opened');

console.log(failed === 0 ? 'ALL PASS' : `${failed} FAILED`);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed === 0 ? 0 : 1);
