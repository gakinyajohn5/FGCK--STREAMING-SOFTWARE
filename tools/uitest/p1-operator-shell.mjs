// Phase 1 UI test for the OBS-style operator shell. Copy next to cdp.mjs in tools/uitest and run:
//   tools/uitest/run.sh p1-operator-shell.mjs
import { open } from './cdp.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const op = await open('operator/index.html');
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };
const ev = (js) => op.eval(`(async()=>{${js}})()`);
const key = (k, extra = {}) => ev(`window.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},code:${JSON.stringify(extra.code ?? '')},bubbles:true,cancelable:true,shiftKey:${!!extra.shift},altKey:${!!extra.alt},ctrlKey:${!!extra.ctrl}}))`);
const click = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
const text = (sel) => ev(`return document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);

await sleep(1500);
// ---- shell structure
const menus = await ev(`return [...document.querySelectorAll('#menubar .mb-btn')].map(b=>b.textContent)`);
check(JSON.stringify(menus) === JSON.stringify(['File','Edit','View','Docks','Profile','Service plans','Tools','Help']), 'menu bar has all 8 menus');
const docks = await ev(`return [...document.querySelectorAll('.dock')].filter(d=>d.offsetParent!==null).map(d=>d.dataset.dock)`);
for (const d of ['library','slides','types','layers','mixer','transitions','controls']) check(docks.includes(d), `dock visible: ${d}`);
check(await ev(`return document.getElementById('statusbar').offsetParent!==null`), 'status bar visible');
check((await text('#churchName'))?.length > 0 && !(await ev(`return document.body.innerText.includes('Aba' + 'na')`)), 'church name from profile, no hard-coded name');
check(await ev(`return document.getElementById('views').classList.contains('studio')`), 'Studio Mode on: Preview, Show now and Live shown');
await op.shot('/tmp/p1-shell-empty.png');

// ---- song: create, add, select, take live
await click('[data-act="song-new"]');
await ev(`document.getElementById('songTitle').value='Test Song';document.getElementById('songText').value='Verse 1\\nLine one\\nLine two\\n\\nChorus\\nSing out\\nSing loud';document.getElementById('songForm').requestSubmit()`);
await sleep(600);
check((await text('#songResults'))?.includes('Test Song'), 'song saved and listed');
await ev(`document.querySelector('[data-act="song-add"]').click()`);
await sleep(600);
const n = await ev(`return document.querySelectorAll('#slides .slide').length`);
check(n >= 2, `song added ${n} slides`);
check(await ev(`return document.querySelector('#slides .slide.preview')?.dataset.i==='0'`), 'first slide is chosen after adding a song');
await key('Enter'); await sleep(400);
check(await ev(`return !!document.querySelector('#slides .slide.live')`), 'Enter shows chosen slide live (LIVE tag)');
await key('ArrowRight'); await sleep(300);
check(await ev(`return document.querySelector('#slides .slide.preview')?.dataset.i==='1'`), 'Right arrow chooses next slide');
await key('ArrowLeft'); await sleep(300);
check(await ev(`return document.querySelector('#slides .slide.preview')?.dataset.i==='0'`), 'Left arrow chooses previous slide');
const before = await text('#btnBlank');
await key('b'); await sleep(300);
check((await text('#btnBlank')) !== before, 'B hides words');
await key('b'); await sleep(200);
await key('F9'); await sleep(200);

// ---- Show now button + context menu: duplicate, remove
await ev(`document.querySelector('#slides .slide[data-i="1"]').click()`); await sleep(300);
await click('#btnTake'); await sleep(300);
check(await ev(`return document.querySelector('#slides .slide.live')?.dataset.i==='1'`), 'Show now button sends slide 2 live');
await ev(`document.querySelector('#slides .slide[data-i="0"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:600,clientY:300}))`);
await sleep(200);
const items = await ev(`return [...document.querySelectorAll('.menu-pop .menu-label')].map(x=>x.textContent)`);
check(items.includes('Show now') && items.includes('Duplicate') && items.includes('Remove'), 'slide right-click menu: Show now, Duplicate, Remove');
await ev(`[...document.querySelectorAll('.menu-pop .menu-item')].find(b=>b.textContent.includes('Duplicate')).click()`);
await sleep(500);
check((await ev(`return document.querySelectorAll('#slides .slide').length`)) === n + 1, 'Duplicate adds one slide');
await ev(`document.querySelector('#slides .slide[data-i="1"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:600,clientY:300}))`);
await ev(`[...document.querySelectorAll('.menu-pop .menu-item')].find(b=>b.textContent.includes('Remove')).click()`);
await sleep(500);
check((await ev(`return document.querySelectorAll('#slides .slide').length`)) === n, 'Remove takes it away again');

// ---- Bible
await click('#tabBible');
await ev(`document.getElementById('bibleSearch').value='John 3:16'`); await click('[data-act="bible-go"]'); await sleep(700);
const hasVerse = await ev(`return !!document.querySelector('#bibleResults [data-act="verse-ref"]')`);
check(hasVerse, 'Bible finds John 3:16');
if (hasVerse) { await click('#bibleResults [data-act="verse-ref"]'); await sleep(500); check((await ev(`return document.querySelectorAll('#slides .slide').length`)) > n, 'verse added to slide list'); }

// ---- Studio Mode off / on
await click('#btnStudio'); await sleep(300);
check(!(await ev(`return document.getElementById('views').classList.contains('studio')`)) && await ev(`return !document.getElementById('btnTakeBar').hidden`), 'Studio Mode off: single canvas, Show now in transport row');
await key('F8'); await sleep(300);
check(await ev(`return document.getElementById('views').classList.contains('studio')`), 'F8 turns Studio Mode back on');
await click('[data-act="live-view"][data-v="stream"]'); await sleep(300);
check(await ev(`return document.querySelector('[data-act="live-view"][data-v="stream"]').getAttribute('aria-pressed')==='true'`), 'Live canvas can show the stream');

// ---- service types, layers, mixer, transitions
await ev(`document.querySelector('#presets li:nth-child(2)').click()`); await sleep(300);
check(await ev(`return document.querySelector('#presets li.sel')?.textContent.includes('Sermon')`), 'service type click applies layouts and highlights');
await ev(`document.querySelector('[data-act="layer-eye"][data-l="logo"]').click()`); await sleep(400);
check(await ev(`return document.querySelector('[data-act="layer-eye"][data-l="logo"]').getAttribute('aria-pressed')==='true'`), 'Layers: logo eye turns logo on');
await ev(`document.querySelector('[data-act="layer-lock"][data-l="logo"]').click()`); await sleep(200);
check(await ev(`return document.querySelector('[data-act="layer-eye"][data-l="logo"]').disabled`), 'Layers: lock disables the eye');
await ev(`document.querySelector('[data-act="layer-lock"][data-l="logo"]').click()`);
await ev(`document.querySelector('[data-act="layer-eye"][data-l="logo"]').click()`);
await ev(`const r=document.querySelector('[data-vol="master"]'); r.value=40; r.dispatchEvent(new Event('input',{bubbles:true})); r.dispatchEvent(new Event('change',{bubbles:true}))`); await sleep(500);
check((await ev(`return window.studioApi.getExtras()`)).mixer.volume === 40, 'Mixer master volume is saved');
await ev(`const s=document.getElementById('transKind'); s.value='cut'; s.dispatchEvent(new Event('change',{bubbles:true}))`); await sleep(400);
check((await ev(`return window.studioApi.getExtras()`)).transition.kind === 'cut', 'Transitions: Cut saved');

// ---- menus
await ev(`document.querySelector('#menubar .mb-btn[data-m="2"]').click()`); await sleep(200);
check(await ev(`return [...document.querySelectorAll('.menu-pop .menu-label')].some(x=>x.textContent==='Studio Mode')`), 'View menu opens');
await key('Escape'); await sleep(100);
await ev(`document.querySelector('#menubar .mb-btn[data-m="3"]').click()`); await sleep(200);
await ev(`[...document.querySelectorAll('.menu-pop .menu-item')].find(b=>b.textContent.includes('Audio mixer')).click()`); await sleep(300);
check(await ev(`return document.getElementById('dockMixer').hidden`), 'Docks menu hides a dock');
await ev(`document.querySelector('#menubar .mb-btn[data-m="3"]').click()`); await sleep(200);
await ev(`[...document.querySelectorAll('.menu-pop .menu-item')].find(b=>b.textContent.includes('Reset dock layout')).click()`); await sleep(300);
check(await ev(`return !document.getElementById('dockMixer').hidden`), 'Docks > Reset brings it back');
await ev(`document.getElementById('viewArea').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:500,clientY:250}))`); await sleep(200);
check(await ev(`return [...document.querySelectorAll('.menu-pop .menu-label')].some(x=>x.textContent.includes('Fullscreen projector'))`), 'Preview right-click: Fullscreen projector on monitor');
await key('Escape');

// ---- stream without key opens Stream settings; key never shown
await click('#btnStream'); await sleep(500);
check(await ev(`return document.getElementById('settingsDialog').open && document.getElementById('setTitle').textContent==='Stream'`), 'Start Streaming without a key opens Settings > Stream');
await ev(`document.getElementById('streamKey').value='SECRETKEY123'`);
await ev(`document.getElementById('settingsDialog').close()`);
await sleep(200);
check((await ev(`return document.getElementById('streamKey').value`)) === '', 'stream key box is cleared on close');
check(!(await ev(`return document.documentElement.innerHTML.includes('SECRETKEY123')`)), 'stream key is not left in the page');
// ---- Settings panes
await key(',', { ctrl: true }); await sleep(300);
for (const p of ['general','stream','output','audio','video','hotkeys','advanced']) {
  await ev(`document.querySelector('#setNav [data-set="${p}"]').click()`);
  check(await ev(`return !document.querySelector('.set-pane[data-pane="${p}"]').hidden`), `Settings pane: ${p}`);
}
await op.shot('/tmp/p1-settings.png');
await ev(`document.getElementById('settingsDialog').close()`);

// ---- recording button is wired; pre-service check
await click('[data-act="preflight"]').catch?.(() => {});
await ev(`document.querySelector('#menubar .mb-btn[data-m="6"]').click()`); await sleep(200);
await ev(`[...document.querySelectorAll('.menu-pop .menu-item')].find(b=>b.textContent.includes('Pre-service')).click()`); await sleep(900);
check(await ev(`return document.getElementById('preflight').children.length>0`), 'Pre-service check runs');
await ev(`document.getElementById('checkDialog').close()`);


// ---- notices, words on top, camera prompt, hotkey rebinding, recording
await ev(`document.querySelector('#menubar .mb-btn[data-m="6"]').click()`); await sleep(200);
await ev(`[...document.querySelectorAll('.menu-pop .menu-item')].find(b=>b.textContent.includes('Notices loop')).click()`); await sleep(300);
await ev(`document.getElementById('noticeTitle').value='Welcome';document.getElementById('noticeBody').value='Good morning';document.querySelector('[data-act="notice-add"]').click()`); await sleep(700);
check((await text('#noticeList')).includes('Welcome'), 'Notices: notice added');
await click('#btnNotices'); await sleep(900);
check((await text('#btnNotices')) === 'Stop notices', 'Notices: loop starts');
await click('#btnNotices'); await sleep(700);
check((await text('#btnNotices')) === 'Start notices', 'Notices: loop stops');
await ev(`document.getElementById('noticesDialog').close()`);
await ev(`document.querySelector('[data-act="layer-props"]').click()`); await sleep(200);
await ev(`document.getElementById('tickerText').value='Tea after service';document.querySelector('[data-act="ticker-show"]').click()`); await sleep(500);
check(await ev(`return document.querySelector('[data-act="layer-eye"][data-l="ticker"]').getAttribute('aria-pressed')==='true'`), 'Words on top: message line shows, Layers eye follows');
await ev(`document.getElementById('wordsDialog').close()`);
await ev(`document.querySelector('[data-act="layer-eye"][data-l="ticker"]').click()`); await sleep(400);
check(await ev(`return document.querySelector('[data-act="layer-eye"][data-l="ticker"]').getAttribute('aria-pressed')==='false'`), 'Layers: ticker eye hides message line');
await ev(`document.querySelector('[data-act="layer-eye"][data-l="ticker"]').click()`); await sleep(400);
check(await ev(`return document.querySelector('[data-act="layer-eye"][data-l="ticker"]').getAttribute('aria-pressed')==='true'`), 'Layers: ticker eye brings the same message back');
// camera prompt
await ev(`const s=document.getElementById('cameraDevice'); const o=[...s.options].find(x=>x.value); if(o){s.value=o.value; s.dispatchEvent(new Event('change',{bubbles:true}));} return !!o`);
await sleep(6000);
check(await ev(`return !!document.querySelector('#banner [data-act="cam"]')`), 'Camera prompt banner appears for a camera');
await ev(`document.querySelector('[data-act="cam"][data-d="hide"]').click()`); await sleep(400);
// hotkey rebinding
await ev(`window.__hk=1`);
await key(',', { ctrl: true }); await sleep(300);
await ev(`document.querySelector('#setNav [data-set="hotkeys"]').click()`);
await ev(`document.querySelector('[data-act="hk-change"][data-a="words"]').click()`); await sleep(200);
await key('h'); await sleep(300);
check((await text('#hotkeyList')).includes('H'), 'Hotkeys: Hide words rebound to H');
await ev(`document.getElementById('settingsDialog').close()`); await sleep(200);
const b0 = await text('#btnBlank');
await key('H', {}); await sleep(300);
check((await text('#btnBlank')) !== b0, 'Hotkeys: new key works');
const b1 = await text('#btnBlank');
await key('b'); await sleep(300);
check((await text('#btnBlank')) === b1, 'Hotkeys: old key B no longer toggles');
await key('H'); await sleep(300);
await ev(`document.querySelector('[data-act="hotkeys-reset"]').click()`);
await key('H'); await sleep(200);
// recording
await click('#btnRec'); await sleep(2500);
check(/Stop Recording|Starting/.test(await text('#btnRec')), 'Recording start is wired (button changes)');
await click('#btnRec'); await sleep(1500);

await op.shot('/tmp/p1-shell-full.png');
console.log(fails ? `${fails} FAILED` : 'All shell checks passed.');
op.close();
