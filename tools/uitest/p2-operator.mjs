// Phase 2 UI test for the operator screen (Claude 2). Copy next to cdp.mjs in tools/uitest and run:
//   tools/uitest/run.sh p2-operator.mjs
import { open } from './cdp.mjs';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const op = await open('operator/index.html');
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };
const ev = (js) => op.eval(`(async()=>{${js}})()`);
const text = (sel) => ev(`return document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);
const click = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
await sleep(1500);
await ev(`window.confirm=()=>true`);
const menuItems = async (m) => {
  await ev(`document.querySelectorAll('#menubar .mb-btn')[${m}].click()`); await sleep(250);
  const items = await ev(`return [...document.querySelectorAll('.menu-pop[data-depth="0"] .menu-item')].map(b=>({t:b.querySelector('.menu-label').textContent,d:b.disabled}))`);
  return items;
};
const pick = async (m, label) => {
  await ev(`document.querySelectorAll('#menubar .mb-btn')[${m}].click()`); await sleep(250);
  await ev(`[...document.querySelectorAll('.menu-pop .menu-item')].find(b=>b.querySelector('.menu-label').textContent===${JSON.stringify(label)}).click()`); await sleep(300);
};
const closeMenus = () => ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);

// ---- language
check((await ev(`return [...document.querySelectorAll('#menubar .mb-btn')].map(b=>b.textContent).join()`)) === 'File,Edit,View,Docks,Profile,Service plans,Tools,Help', 'English by default');
await ev(`const s=document.getElementById('uiLang');s.value='sw';s.dispatchEvent(new Event('change',{bubbles:true}))`); await sleep(500);
const sw = await ev(`return [...document.querySelectorAll('#menubar .mb-btn')].map(b=>b.textContent).join()`);
check(sw === 'Faili,Hariri,Mwonekano,Paneli,Wasifu,Mipango ya ibada,Zana,Msaada', `Kiswahili menu bar (${sw})`);
check((await text('#btnStream .cl')) === 'Anza Kurusha Mtandaoni', 'Kiswahili: Start Streaming button (drawn by code)');
check((await text('#btnTake')) === 'Onyesha sasa', 'Kiswahili: static HTML text swapped');
check((await ev(`return document.querySelector('#tabSongs').textContent`)) === 'Nyimbo', 'Kiswahili: shared table word (Songs)');
check((await ev(`return document.documentElement.lang`)) === 'sw', 'html lang = sw');
await op.shot('/tmp/p2-sw.png');
await ev(`const s=document.getElementById('uiLang');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}))`); await sleep(400);
check((await text('#btnStream .cl')) === 'Start Streaming', 'English again');

// ---- slides to work with
await click('[data-act="song-new"]');
await ev(`document.getElementById('songTitle').value='Plan Song';document.getElementById('songText').value='Verse 1\\nLine one\\nLine two\\n\\nChorus\\nSing out';document.getElementById('songForm').requestSubmit()`);
await sleep(500);
await ev(`document.querySelector('[data-act="song-add"]').click()`); await sleep(500);
const n0 = await ev(`return document.querySelectorAll('#slides .slide').length`);
check(n0 >= 2, `song added ${n0} slides`);

// ---- plans
let items = await menuItems(5); await closeMenus();
check(items.some((i) => i.t === 'Save current slides as plan…' && !i.d), 'Service plans menu: Save is enabled with slides');
check(!items.some((i) => /sample/i.test(i.t)), 'no sample items left in Service plans');
await ev(`document.querySelectorAll('#menubar .mb-btn')[5].click()`); await sleep(250);
await ev(`[...document.querySelectorAll('.menu-pop .menu-item')].find(b=>b.textContent.includes('Save current slides')).click()`); await sleep(300);
await ev(`document.getElementById('nameInput').value='Sunday Test';document.getElementById('nameForm').requestSubmit()`); await sleep(800);
const plans = await ev(`const r=await window.servicesApi.listPlans();return r.ok?r.value.map(p=>p.name):null`);
check(plans && plans.includes('Sunday Test'), `plan saved through servicesApi (${JSON.stringify(plans)})`);
await click('[data-act="clear-list"]'); await sleep(400);
check((await ev(`return document.querySelectorAll('#slides .slide').length`)) === 0, 'slide list cleared');
await sleep(1600);
await ev(`document.querySelector('#menubar').dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))`); await sleep(600);
await ev(`document.querySelectorAll('#menubar .mb-btn')[5].click()`); await sleep(250);
await ev(`[...document.querySelectorAll('.menu-pop .menu-item')].find(b=>b.textContent.includes('Open plan')).dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))`); await sleep(250);
const sub = await ev(`return [...document.querySelectorAll('.menu-pop[data-depth="1"] .menu-label')].map(x=>x.textContent)`);
check(sub.includes('Sunday Test'), `Open plan lists the saved plan (${JSON.stringify(sub)})`);
await ev(`[...document.querySelectorAll('.menu-pop[data-depth="1"] .menu-item')].find(b=>b.textContent==='Sunday Test').click()`); await sleep(700);
check((await ev(`return document.querySelectorAll('#slides .slide').length`)) === n0, 'opening the plan brings the slides back');

// ---- profiles
const k0 = await ev(`return (await window.studioApi.getExtras()).transition.kind`);
await pick(4, 'Save current settings as profile…');
await ev(`document.getElementById('nameInput').value='Test Profile';document.getElementById('nameForm').requestSubmit()`); await sleep(800);
const profs = await ev(`const r=await window.servicesApi.listProfiles();return r.ok?r.value.map(p=>p.name):null`);
check(profs && profs.includes('Test Profile'), `profile saved (${JSON.stringify(profs)})`);
const saved = await ev(`const l=await window.servicesApi.listProfiles();const r=await window.servicesApi.loadProfile(l.value[0].id);return JSON.stringify(r.value)`);
check(!/key/i.test(Object.keys(JSON.parse(saved)).join()), 'profile has no stream key field');
const k1 = k0 === 'fade' ? 'cut' : 'fade';
await ev(`await window.studioApi.setExtras({transition:{kind:${JSON.stringify(k1)}}})`); await sleep(300);
check((await ev(`return (await window.studioApi.getExtras()).transition.kind`)) === k1, `setup: transition changed ${k0} -> ${k1}`);
await sleep(1600);
await ev(`document.querySelector('#menubar').dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))`); await sleep(600);
items = await menuItems(4);
check(items.some((i) => i.t === 'Test Profile'), 'Profile menu lists the saved profile');
await ev(`[...document.querySelectorAll('.menu-pop .menu-item[role="menuitemradio"]')].find(b=>b.textContent.includes('Test Profile')).click()`); await sleep(900);
check((await ev(`return (await window.studioApi.getExtras()).transition.kind`)) === k0, `applying a profile restores its extras (${k1} -> ${k0})`);
check((await text('#banner'))?.includes('Test Profile'), 'applied message shown');
await op.shot('/tmp/p2-profile.png');

// ---- manage dialog
await pick(1 + 0, 'Edit').catch(() => {}); await closeMenus();
await ev(`document.querySelectorAll('#menubar .mb-btn')[0].click()`); await sleep(250);
await ev(`[...document.querySelectorAll('.menu-pop .menu-item')].find(b=>b.textContent.includes('Manage plans')).click()`); await sleep(900);
check(await ev(`return document.getElementById('manageDialog').open && document.getElementById('manageBody').textContent.includes('Sunday Test')`), 'Manage window lists plans');
await op.shot('/tmp/p2-manage.png');
await click('#manageDialog [data-d="manageDialog"]'); await sleep(200);

// ---- mixer
const mix = await ev(`return document.getElementById('mixer').textContent`);
check(!mix.includes('Music / Aux') && !mix.includes('sample'), 'no sample channels in the mixer');
check(mix.includes('Microphone') && mix.includes('Master'), 'mixer has Microphone and Master');
await ev(`await window.studioApi.setAudioDevice('No Such Microphone')`); await sleep(1500);
check((await text('[data-mstate="mic"]'))?.includes('could not find'), 'unknown device: the row explains it, nothing breaks');
const label = await ev(`const d=await navigator.mediaDevices.enumerateDevices();return d.filter(x=>x.kind==='audioinput'&&x.deviceId!=='default'&&x.deviceId!=='communications')[0]?.label||''`);
await ev(`await window.studioApi.setAudioDevice(${JSON.stringify(label)})`); await sleep(2500);
const seen = new Set();
for (let i = 0; i < 12; i++) { seen.add(await ev(`return document.querySelector('[data-meter="mic"]').style.width`)); await sleep(150); }
check(seen.size > 1 && [...seen].some((w) => w !== '0%'), `microphone meter moves with the real device (${[...seen].slice(0, 4).join(' ')})`);
check(/-?\d+ dB/.test(await text('[data-db="mic"]')), 'microphone shows a dB reading');
await ev(`await window.studioApi.setExtras({mixer:{muted:true}})`); await sleep(500);
check((await ev(`return document.querySelector('[data-meter="master"]').style.width`)) === '0%', 'muted master meter reads empty');
await ev(`await window.studioApi.setExtras({mixer:{muted:false}})`);
await ev(`const c=document.getElementById('prefMeter');c.checked=false;c.dispatchEvent(new Event('change',{bubbles:true}))`); await sleep(600);
check((await ev(`return document.querySelector('[data-meter="mic"]').style.width`)) === '0%', 'meter switch in Settings turns the meter off');
await ev(`const c=document.getElementById('prefMeter');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);

// ---- media + backgrounds
await click('#tabMedia'); await sleep(500);
const folderText = await text('#mediaFolder'); // "Folder: Videos/<shortName>/media"
const folder = `${homedir()}/${folderText.replace('Folder: ', '')}`;
mkdirSync(folder, { recursive: true });
execSync(`ffmpeg -y -loglevel error -f lavfi -i color=c=blue:s=320x180 -frames:v 1 "${folder}/Easter Photo.png"`);
execSync(`ffmpeg -y -loglevel error -f lavfi -i color=c=green:s=320x180:d=1 -pix_fmt yuv420p "${folder}/Welcome Clip.mp4"`);
await click('[data-act="media-refresh"]'); await sleep(800);
const mediaText = await text('#mediaList');
check(mediaText.includes('Easter Photo.png') && mediaText.includes('Welcome Clip.mp4'), `Media tab lists the folder (${mediaText.slice(0, 60)})`);
check((await ev(`return document.querySelectorAll('#mediaList li img.th').length`)) === 1 && (await ev(`return document.querySelectorAll('#mediaList li video.th').length`)) === 1, 'photo and video each get a small preview');
const nSlides = await ev(`return document.querySelectorAll('#slides .slide').length`);
await ev(`document.querySelector('[data-act="media-show"]').click()`); await sleep(600);
check((await ev(`return document.querySelectorAll('#slides .slide').length`)) === nSlides + 1, 'Show adds one slide to the list');
const lastText = await text('#slides .slide:last-child');
check(lastText.includes('Easter Photo.png') && !lastText.includes('file:'), `media slide shows the file name, not the file address (${lastText.slice(0, 60)})`);
await ev(`document.querySelector('[data-act="media-bg"]').click()`); await sleep(600);
check((await text('#banner'))?.includes('Easter Photo.png'), 'As background gives a message');
await click('#tabBg'); await sleep(300);
const chips = await ev(`return document.querySelectorAll('#bgGrid .bgchip').length`);
check(chips >= 4, `Backgrounds tab shows ${chips} swatches`);
const before = await ev(`return document.querySelector('#bgGrid .bgchip.sel')?.dataset.id ?? null`);
await ev(`const c=[...document.querySelectorAll('#bgGrid .bgchip')].find(x=>x.dataset.id!==${JSON.stringify(before)});c.click()`); await sleep(300);
await click('[data-act="bg-take"]'); await sleep(500); // Round 4: a click previews first, Take sends it live
const after = await ev(`return document.querySelector('#bgGrid .bgchip.sel')?.dataset.id ?? null`);
check(after && after !== before, `picking a swatch changes the background (${before} -> ${after})`);
await op.shot('/tmp/p2-backgrounds.png');

// ---- service log
await sleep(1800);
const log = await text('#serviceLog');
check(log.includes('Today’s log'), 'Service log dock shows today’s log');
await ev(`document.querySelector('#slides .slide').click()`); await ev(`document.getElementById('btnTake').click()`); await sleep(2500);
const log2 = await text('#serviceLog');
check(/\d+ entr/.test(log2), `log shows entries after a slide goes live (${log2.match(/\d+ entr\w+ so far/)?.[0]})`);
await click('[data-act="log-export"]'); await sleep(900);
check((await text('#banner'))?.length > 0, `Export songs used gives a message (${(await text('#banner'))?.slice(0, 80)})`);
await click('[data-act="log-new"]'); await sleep(1200);
check((await text('#banner'))?.length > 0, 'New service gives a message');
await op.shot('/tmp/p2-final.png');

console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll Phase 2 checks passed.');
process.exit(fails ? 1 : 0);
