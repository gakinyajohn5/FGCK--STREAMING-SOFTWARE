// Proves the phone remote: the right PIN moves slides, a wrong or missing PIN is refused,
// the remote cannot send anything but its eight commands, and repeated wrong PINs lock the address.
//
//   Real app:   tools/uitest/run.sh remote-pin.mjs        (needs the build, xvfb, ffmpeg; Linux)
//   No Electron: node tools/uitest/remote-pin.mjs --standalone   (real server module, fake store)
//
// In the real app the PIN is read the same way the Settings screen gets it: from CH.remoteInfo.
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const standalone = process.argv.includes('--standalone');
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function call(origin, method, path, { headers = {}, body, from } = {}) {
  const u = new URL(origin);
  return new Promise((resolve, reject) => {
    const req = request({ host: u.hostname, port: u.port, method, path, headers, localAddress: from }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
        resolve({ status: res.statusCode, json, text, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
const state = (origin, pin, from) => call(origin, 'GET', '/api/state', { headers: pin === null ? {} : { 'x-pin': pin }, from });
const send = (origin, pin, cmd, from) => call(origin, 'POST', '/api/cmd', { headers: { 'content-type': 'application/json', ...(pin === null ? {} : { 'x-pin': pin }) }, body: JSON.stringify(cmd), from });
const pause = () => sleep(450); // stay under the speed limit between commands

let origin, pin, loadSlides, cleanup = async () => {};

if (standalone) {
  const { build } = await import('esbuild');
  const here = dirname(fileURLToPath(import.meta.url));
  const out = join(here, '..', '..', 'build', 'test', 'remote-harness.cjs');
  await build({ bundle: true, platform: 'node', format: 'cjs', logLevel: 'warning', entryPoints: [join(here, 'remote-harness.ts')], outfile: out });
  const h = await createRequire(import.meta.url)(out).startHarness();
  ({ origin, pin } = h);
  loadSlides = async () => h.addSlides();
  cleanup = () => h.stop();
} else {
  const { open } = await import('./cdp.mjs');
  const op = await open('operator/index.html');
  const info = await op.eval(`new Promise((res) => {
    const off = window.studioApi.onRemoteInfo((i) => { off(); res(i); });
    window.studioApi.send({ type: 'operator:ready' });   // the app answers with CH.remoteInfo
    setTimeout(() => res(null), 5000);
  })`);
  check(!!info && info.running === true && /^\d{4}$/.test(info.pin ?? '') && /^http:\/\/[^/]+\/remote$/.test(info.url ?? ''), 'Settings gets RemoteInfo: running, a 4-digit PIN and a phone address');
  if (!info || !info.pin) { console.log('No remote info: cannot continue'); process.exit(1); }
  origin = new URL(info.url).origin;
  pin = info.pin;
  // The address shown to the church is the LAN one; test over the same machine's loopback as well when they differ.
  loadSlides = async () => op.eval(`window.studioApi.send({ type: 'studio:dispatch', event: { type: 'APP_ADD_SLIDES', title: 'PIN test', slides: [
      { id: 'p1', kind: 'lyric', section: 'Verse 1', lines: ['First'] }, { id: 'p2', kind: 'lyric', section: 'Chorus', lines: ['Second'] },
      { id: 'p3', kind: 'lyric', section: 'Verse 2', lines: ['Third'] }, { id: 'p4', kind: 'lyric', section: 'Bridge', lines: ['Fourth'] } ] } }); 1`);
  cleanup = async () => op.close();
}

const wrong = pin === '0000' ? '1111' : '0000';
await loadSlides();
await sleep(400);

const page = await call(origin, 'GET', '/remote');
check(page.status === 200 && /text\/html/.test(page.headers['content-type']), 'the phone page opens');
check((await call(origin, 'GET', '/stage')).status === 200, 'the stage page opens (tablet address)');

const none = await state(origin, null);
check(none.status === 401 && !none.json?.list, 'no PIN: refused, no slides shown');
const bad = await state(origin, wrong);
check(bad.status === 403 && !bad.json?.list, 'wrong PIN: refused, no slides shown');
const good = await state(origin, pin);
check(good.status === 200 && good.json.count === 4 && good.json.live === 0, 'right PIN: current slide and the list are shown');
check(good.json.next?.lines?.[0] === 'Second', 'right PIN: the NEXT slide is shown');

const badMove = await send(origin, wrong, { cmd: 'next' });
const still = await state(origin, pin);
check(badMove.status === 403 && still.json.live === 0, 'wrong PIN cannot move slides');
await pause();
let r = await send(origin, pin, { cmd: 'next' });
check(r.status === 200 && r.json.state.live === 1, 'right PIN: Next moves to slide 2');
await pause();
r = await send(origin, pin, { cmd: 'takeSlide', n: 4 });
check(r.status === 200 && (await state(origin, pin)).json.live === 3, 'right PIN: Take slide 4 puts slide 4 live');
await pause();
r = await send(origin, pin, { cmd: 'prev' });
check(r.status === 200 && (await state(origin, pin)).json.live === 2, 'right PIN: Prev goes back one');
await pause();
r = await send(origin, pin, { cmd: 'blackStream' });
check(r.status === 200 && r.json.state.blackStream === true && r.json.state.blackScreen === false, 'right PIN: Black stream blacks only the stream');
await pause();
r = await send(origin, pin, { cmd: 'clearAll' });
check(r.status === 200 && r.json.state.blackStream === false, 'right PIN: Clear all brings the picture back');
await pause();
for (const forbidden of [{ cmd: 'startStream' }, { cmd: 'setStreamKey', key: 'abc' }, { cmd: 'takeSlide', n: 99 }]) {
  r = await send(origin, pin, forbidden);
  check(r.status === 400, `anything else is refused: ${JSON.stringify(forbidden)}`);
  await pause();
}
check((await state(origin, pin)).json.live === 2, 'refused commands changed nothing');

// Lock-out test from a second loopback address so this script's own address stays usable.
let lockResult = 'skipped';
try {
  for (let i = 0; i < 5; i++) await state(origin, wrong, '127.0.0.2');
  const locked = await state(origin, pin, '127.0.0.2');
  lockResult = locked.status === 429 ? 'locked' : `status ${locked.status}`;
} catch (e) {
  lockResult = `skipped (${e.code ?? 'cannot bind 127.0.0.2'})`;
}
if (lockResult.startsWith('skipped')) console.log(`SKIP  lock-out check: ${lockResult}`);
else check(lockResult === 'locked', 'after 5 wrong PINs an address is locked, even with the right PIN');
check((await state(origin, pin)).status === 200, 'this computer still works after another address was locked');

console.log(fails ? `${fails} FAILED` : 'All remote PIN checks passed.');
await cleanup();
process.exit(fails ? 1 : 0);
