// Round 4 UI test for the operator screen (AI 1): one-window Add Source, media preview and "Add to scene",
// camera control strip, three previews at once, Backgrounds "Use for" / "Preview first" / "Take".
//   tools/uitest/run.sh p4-operator.mjs        (real app, virtual display, fake camera; needs ffmpeg for the media part)
import { open } from './cdp.mjs';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const op = await open('operator/index.html');
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };
const skip = (what) => console.log(`SKIP  ${what}`);
const ev = (js) => op.eval(`(async()=>{${js}})()`);
const q = (sel) => JSON.stringify(sel);
const click = (sel) => ev(`document.querySelector(${q(sel)}).click()`);
const exists = (sel) => ev(`return !!document.querySelector(${q(sel)})`);
const scenes = () => ev(`return await window.studioApi.getScenes()`);
const activeSources = async () => { const c = await scenes(); return c.scenes.find((s) => s.id === c.activeSceneId).sources; };
const setValue = (sel, v, evt = 'change') => ev(`const e=document.querySelector(${q(sel)});e.value=${JSON.stringify(v)};e.dispatchEvent(new Event(${q(evt)},{bubbles:true}))`);
await sleep(1500);
await ev(`window.confirm=()=>true`);

// ---- 1. three previews at once
const boxes = await ev(`return ['monPreview','monLive','monLiveStream'].map(id=>{const e=document.getElementById(id);const r=e.getBoundingClientRect();return {id,w:Math.round(r.width),h:Math.round(r.height)}})`);
check(boxes.every((b) => b.w > 40 && b.h > 20), `Preview, Live Projector and Live Stream are all visible together (${boxes.map((b) => `${b.id}:${b.w}x${b.h}`).join(' ')})`);
const caps = await ev(`return [...document.querySelectorAll('#views figcaption .vt')].map(x=>x.textContent).join('|')`);
check(caps === 'Preview|Live Projector|Live Stream', `captions read Preview / Live Projector / Live Stream (${caps})`);
await click('#tabSongs').catch(() => {});
await click('[data-act="song-new"]');
await ev(`document.getElementById('songTitle').value='P4 Song';document.getElementById('songText').value='Verse 1\\nLine one\\nLine two';document.getElementById('songForm').requestSubmit()`); await sleep(500);
await ev(`document.querySelector('[data-act="song-add"]').click()`); await sleep(600);
await click('#btnTake'); await sleep(800);
const drawn = await ev(`return ['monPreview','monLive','monLiveStream'].map(id=>document.querySelector('#'+id+' .stage').childElementCount)`);
check(drawn.every((n) => n > 0), `each of the three boxes drew something (${drawn.join(',')})`);
await op.shot('/tmp/p4-previews.png');

// ---- 2. Add Source in one window
const n0 = (await activeSources()).length;
await click('#sourceTools button[title="Add source"]'); await sleep(300);
check(await exists('dialog.as[open]'), 'Add Source opens');
await click('dialog.as nav button[data-type="colour"]'); await sleep(200);
check(await ev(`return document.querySelector('dialog.as .as-name').value==='Colour'`) && await exists('dialog.as .se-swatch'), 'choosing a type shows the name, the settings and the live view in the same window');
check(await ev(`const l=[...document.querySelectorAll('dialog.as footer label')].map(x=>x.textContent);return l.some(x=>/Make source visible/.test(x))&&l.some(x=>/Show on/.test(x))`), '"Make source visible" and "Show on" are in that window');
await setValue('dialog.as .as-name', 'Cream Panel', 'input');
await click('dialog.as .as-add'); await sleep(500);
const s1 = await activeSources();
check(s1.length === n0 + 1 && s1[s1.length - 1].name === 'Cream Panel' && s1[s1.length - 1].type === 'colour', 'one Add click created the source with the edited name');
check(!(await exists('dialog[open]')), 'no second window (name box or Properties) opens after Add');

// ---- 3. NDI and screen capture in Add Source
await click('#sourceTools button[title="Add source"]'); await sleep(300);
check(await exists('dialog.as nav button[data-type="ndi"]:not(.later)'), 'NDI Source is in the catalog');
await click('dialog.as nav button[data-type="ndi"]'); await sleep(700);
const ndiText = await ev(`return document.querySelector('dialog.as').textContent`);
const ndiBtnOff = await ev(`return document.querySelector('dialog.as .as-add').disabled`);
check(ndiBtnOff, `NDI: Add stays disabled until a source is chosen or while it is unavailable (${ndiText.includes('not available') || ndiText.includes('NDI needs') ? 'reason shown' : 'list shown'})`);
await click('dialog.as nav button[data-type="display"]'); await sleep(1200);
const capOk = await ev(`const r=await window.studioApi.listCaptureSources();return r.ok`);
if (capOk) {
  const tiles = await ev(`return document.querySelectorAll('dialog.as .cap-grid .as-tile').length`);
  check(tiles >= 1 && await exists('dialog.as .cap-grid .as-tile img'), `Display Capture lists screens with thumbnails (${tiles})`);
  check(await exists('dialog.as .cap-head button'), 'Display Capture has a Refresh button');
  await click('dialog.as .cap-grid .as-tile'); await sleep(1200);
  check(await ev(`return !document.querySelector('dialog.as .as-add').disabled`), 'choosing a screen enables Add; the live view starts');
  await op.shot('/tmp/p4-display.png');
} else skip('Display Capture grid: listCaptureSources() is not built yet (AI 2)');
await click('dialog.as footer .as-btn:not(.as-add)'); await sleep(200);

// ---- 4. camera: Add Source on camera, then the control strip
await click('#sourceTools button[title="Add camera"]'); await sleep(1200);
check(await exists('dialog.as .cam-controls'), 'camera button opens Add Source with the camera controls');
await op.shot('/tmp/p4-camera-add.png');
await click('dialog.as .as-add'); await sleep(600);
const cam = (await activeSources()).filter((s) => s.type === 'camera').pop();
check(!!cam, 'camera source created');
check(await ev(`return !document.getElementById('camStrip').hidden && !!document.querySelector('#camStrip .cam-controls')`), 'the control strip appears under the Sources dock when the camera is selected');
const selects = `#camStrip .cam-controls select`;
await ev(`const s=document.querySelectorAll(${q(selects)});s[0].value='pip';s[0].dispatchEvent(new Event('change',{bubbles:true}))`); await sleep(400);
await ev(`const s=document.querySelectorAll(${q(selects)});s[1].value='tl';s[1].dispatchEvent(new Event('change',{bubbles:true}))`); await sleep(400);
await ev(`const c=document.querySelector('#camStrip .cam-controls input[type=checkbox]');c.click()`); await sleep(400);
await ev(`const r=document.querySelector('#camStrip .cam-controls input[type=range]');r.value='1.5';r.dispatchEvent(new Event('change',{bubbles:true}))`); await sleep(400);
await ev(`const s=document.querySelectorAll(${q(selects)});s[2].value='screen';s[2].dispatchEvent(new Event('change',{bubbles:true}))`); await sleep(500);
const cam2 = (await activeSources()).find((s) => s.id === cam.id);
check(cam2.props.layout === 'pip' && cam2.props.pipCorner === 'tl', `layout and corner saved (${cam2.props.layout}/${cam2.props.pipCorner})`);
check(cam2.props.mirror === true && cam2.props.zoom === 1.5, `mirror and zoom saved (${cam2.props.mirror}/${cam2.props.zoom})`);
check(cam2.outputs === 'screen', `"Show on" saved (${cam2.outputs})`);
await op.shot('/tmp/p4-camera-strip.png');

// ---- 5. media preview and "Add to scene"
await click('#tabMedia'); await sleep(400);
const folder = `${homedir()}/${(await ev(`return document.getElementById('mediaFolder').textContent`)).replace('Folder: ', '')}`;
let haveFfmpeg = true;
try {
  mkdirSync(folder, { recursive: true });
  execSync(`ffmpeg -y -loglevel error -f lavfi -i color=c=red:s=320x180 -frames:v 1 "${folder}/P4 Photo.png"`);
  execSync(`ffmpeg -y -loglevel error -f lavfi -i color=c=green:s=320x180:d=2 -pix_fmt yuv420p "${folder}/P4 Clip.mp4"`);
} catch { haveFfmpeg = false; }
if (haveFfmpeg) {
  await click('[data-act="media-refresh"]'); await sleep(900);
  await ev(`[...document.querySelectorAll('#mediaList li')].find(l=>l.textContent.includes('P4 Photo')).click()`); await sleep(500);
  check(await ev(`return !document.getElementById('mediaPreview').hidden && !!document.querySelector('#mediaPrevBox img')`), 'clicking a photo shows a big preview first');
  const before = (await activeSources()).length;
  await click('#mediaAddScene'); await sleep(500);
  const after = await activeSources();
  check(after.length === before + 1 && after[after.length - 1].type === 'image' && after[after.length - 1].name === 'P4 Photo', '"Add to scene" makes an Image source in the active scene');
  await ev(`[...document.querySelectorAll('#mediaList li')].find(l=>l.textContent.includes('P4 Clip')).click()`); await sleep(500);
  check(await exists('#mediaPrevBox video') && await exists('#mediaPrevBox .mp-play') && await exists('#mediaPrevBox input.mp-seek'), 'a video preview has play/pause and a seek bar');
  await click('#mediaPrevBox .mp-play'); await sleep(500);
  check(await ev(`return !document.querySelector('#mediaPrevBox video').paused`), 'the play button plays the video');
  await click('#mediaPrevBox .mp-play');
  const slides = await ev(`return document.querySelectorAll('#slides .slide').length`);
  await click('#mediaShowSel'); await sleep(600);
  check((await ev(`return document.querySelectorAll('#slides .slide').length`)) === slides + 1, '"Show as slide" keeps the old behaviour');
  await op.shot('/tmp/p4-media.png');
} else skip('media preview: ffmpeg not found');

// ---- 6. Backgrounds: Use for, Preview first, Take
await click('#tabBg'); await sleep(400);
const live0 = await ev(`return (await window.studioApi.getInfo(), document.querySelector('#bgGrid .bgchip.sel')?.dataset.id ?? null)`);
await click('[data-act="bg-target"][data-v="screen"]'); await sleep(200);
const pick = await ev(`const c=[...document.querySelectorAll('#bgGrid .bgchip')].find(x=>x.dataset.id!==${JSON.stringify(live0)});c.click();return c.dataset.id`); await sleep(500);
check(await ev(`return !document.getElementById('bgBar').hidden`), 'a click only previews: the Take bar appears');
check(await ev(`return !document.querySelector('#bgGrid .bgchip.sel') || document.querySelector('#bgGrid .bgchip.sel').dataset.id!==${JSON.stringify(pick)}`), 'the background is not live yet');
await click('[data-act="bg-take"]'); await sleep(600);
check(await ev(`return document.querySelector('#bgGrid .bgchip.sel')?.dataset.id===${JSON.stringify(pick)}`) && await ev(`return document.getElementById('bgBar').hidden`), 'Take sends it live and clears the preview');
await op.shot('/tmp/p4-backgrounds.png');

console.log(fails ? `\n${fails} check(s) FAILED` : '\nAll Round 4 operator checks passed.');
process.exit(fails ? 1 : 0);
