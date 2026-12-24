// Smoke test for the extras contract: validation, persistence and delivery to an output window.
import { open } from './cdp.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const op = await open('operator/index.html');
const out = await open('channel=screen');
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };

const def = await op.eval('window.studioApi.getExtras()');
check(def.transition.kind === 'fade' && def.mixer.volume === 100, 'defaults are returned');
await out.eval(`window.__got = null; window.outputApi.onExtras((e) => { window.__got = e; }); 1`);
const next = await op.eval(`window.studioApi.setExtras({ transition: { kind: 'cut', durationMs: 99999 }, mixer: { volume: 40, muted: true }, motion: { fps: 7 } })`);
check(next.transition.kind === 'cut' && next.transition.durationMs === 2000, 'duration is clamped to 2000');
check(next.mixer.volume === 40 && next.mixer.muted === true, 'mixer values accepted');
check(next.motion.fps === 15, 'invalid fps is ignored');
await sleep(300);
const got = await out.eval('window.__got');
check(got && got.mixer.volume === 40, 'the output window received the update');
const bad = await op.eval(`window.studioApi.setExtras('nonsense')`);
check(bad.mixer.volume === 40, 'garbage input changes nothing');
const viaOutput = await out.eval('window.outputApi.getExtras()');
check(viaOutput.mixer.muted === true, 'outputs can read extras');
console.log(fails ? `${fails} FAILED` : 'All extras checks passed.');
op.close(); out.close();
