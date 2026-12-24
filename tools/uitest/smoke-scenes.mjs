// Scenes contract: defaults, validation (bad url, bad type, cycles), persistence, delivery to an output.
import { open } from './cdp.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const op = await open('operator/index.html');
const out = await open('channel=screen');
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };
const c0 = await op.eval('window.studioApi.getScenes()');
check(c0.scenes.length >= 1 && c0.scenes[0].sources.map((s) => s.type).join() === 'background,words', 'default scenes: one per service type with Background + Words');
await out.eval(`window.__sc = null; window.outputApi.onScenes((c) => { window.__sc = c; }); 1`);
const bad = JSON.parse(JSON.stringify(c0));
bad.scenes[0].sources.push(
  { id: 'x1', name: 'Pic', type: 'image', props: { url: 'file:///C:/pics/a.png' }, x: 0.1, y: 0.1, w: 0.3, h: 0.3 },
  { id: 'x2', name: 'Evil', type: 'browser', props: { url: 'javascript:alert(1)' } },
  { id: 'x3', name: 'Nope', type: 'rocket', props: {} },
  { id: 'x4', name: 'Self', type: 'scene', props: { sceneId: bad.scenes[0].id } });
const saved = await op.eval(`window.studioApi.setScenes(${JSON.stringify(bad)})`);
const src = saved.scenes[0].sources;
check(src.some((s) => s.type === 'image' && s.props.url.startsWith('file:')), 'a picture source is kept');
check(!src.some((s) => s.type === 'rocket'), 'unknown source type dropped');
check(src.find((s) => s.id === 'x2')?.props.url === undefined, 'javascript: address removed');
check(src.find((s) => s.id === 'x4')?.visible === false, 'a scene inside itself is switched off');
await sleep(300);
const got = await out.eval('window.__sc');
check(got && got.scenes[0].sources.length === src.length, 'the output window received the scenes');
const garbage = await op.eval(`window.studioApi.setScenes('nonsense')`);
check(garbage.scenes.length >= 1, 'garbage input gives back valid default scenes');
console.log(fails ? `${fails} FAILED` : 'All scenes checks passed.');
op.close(); out.close();
