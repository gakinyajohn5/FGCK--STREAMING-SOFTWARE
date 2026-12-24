/** Tests for the phone remote and stage feed. No Electron: real HTTP against the real server module. */
import { request, type IncomingHttpHeaders } from 'http';
import { INITIAL_STATE } from '../../../state/reducer';
import type { SlideItem, StudioState } from '../../../types';
import { reduceApp, sanitizeEvent, type AnyEvent } from '../../shared/appEvents';
import { buildRemoteView, commandToEvents, parseRemoteCommand, REMOTE_COMMAND_NAMES } from '../../shared/remote';
import { pickLanAddresses } from './lan';
import { RemoteServer, type RemoteStore } from './server';

let fails = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) fails++;
};

const slide = (id: string, section: string, ...lines: string[]): SlideItem => ({ id, kind: 'lyric', section, lines });

class FakeStore implements RemoteStore {
  state: StudioState = {
    ...INITIAL_STATE,
    songTitle: 'Test song',
    slides: [slide('a', 'Verse 1', 'One', 'two'), slide('b', 'Chorus', 'Three'), slide('c', 'Verse 2', 'Four'), slide('d', 'Bridge', 'Five')],
    previewIndex: 0,
    liveIndex: 0,
  };
  listeners = new Set<() => void>();
  dispatched: AnyEvent[] = [];
  getState = (): StudioState => this.state;
  dispatch = (event: AnyEvent): void => {
    const safe = sanitizeEvent(event); // same gate the real store uses
    if (!safe) return;
    this.dispatched.push(safe);
    this.state = reduceApp(this.state, safe);
    this.listeners.forEach((l) => l());
  };
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
}

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  json: any;
  text: string;
}
function call(port: number, method: string, path: string, opts: { headers?: Record<string, string>; body?: string; from?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: opts.headers, localAddress: opts.from }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json: unknown = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, json, text });
      });
    });
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}
const post = (port: number, pin: string | null, body: unknown, extra: Record<string, string> = {}, from?: string): Promise<Reply> =>
  call(port, 'POST', '/api/cmd', {
    headers: { 'Content-Type': 'application/json', ...(pin === null ? {} : { 'x-pin': pin }), ...extra },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    from,
  });
const get = (port: number, pin: string | null, path = '/api/state', from?: string): Promise<Reply> =>
  call(port, 'GET', path, { headers: pin === null ? {} : { 'x-pin': pin }, from });

function make(over: Partial<ConstructorParameters<typeof RemoteServer>[0]> = {}): { server: RemoteServer; store: FakeStore; logs: string[]; clock: { t: number }; changes: number[] } {
  const store = new FakeStore();
  const logs: string[] = [];
  const changes: number[] = [];
  const clock = { t: 1_000_000 };
  const server = new RemoteServer({
    store,
    church: 'Test Church',
    asset: (n) => Buffer.from(`<!doctype html><title>${n}</title>`),
    host: '127.0.0.1',
    port: 0,
    now: () => clock.t,
    log: (m) => logs.push(m),
    onChange: () => changes.push(1),
    ...over,
  });
  return { server, store, logs, clock, changes };
}

async function main(): Promise<void> {
  // ---------------------------------------------------------------- command parsing
  check(REMOTE_COMMAND_NAMES.length === 8, 'exactly eight commands exist');
  for (const cmd of ['prev', 'next', 'take', 'blankWords', 'blackScreen', 'blackStream', 'clearAll']) {
    check(parseRemoteCommand({ cmd })?.cmd === cmd, `command ${cmd} is accepted`);
  }
  check(parseRemoteCommand({ cmd: 'takeSlide', n: 3 })?.cmd === 'takeSlide', 'takeSlide with a number is accepted');
  for (const bad of [
    { cmd: 'takeSlide' },
    { cmd: 'takeSlide', n: 0 },
    { cmd: 'takeSlide', n: 1.5 },
    { cmd: 'takeSlide', n: '2' },
    { cmd: 'takeSlide', n: 601 },
    { cmd: 'startStream' },
    { cmd: 'setStreamKey', key: 'x' },
    { cmd: 'stream:start', serverUrl: 'rtmps://x', streamKey: 'k' },
    { type: 'studio:dispatch', event: { type: 'APP_CLEAR_SLIDES' } },
    { cmd: 'APP_CLEAR_SLIDES' },
    { cmd: 'openFile', path: 'C:\\x' },
    'next',
    null,
    [],
    {},
  ]) {
    check(parseRemoteCommand(bad) === null, `refused: ${JSON.stringify(bad)}`);
  }
  // Extra fields cannot sneak through: the parsed command carries only its own fields.
  const sneaky = parseRemoteCommand({ cmd: 'next', event: { type: 'APP_CLEAR_SLIDES' }, streamKey: 'k' });
  check(sneaky !== null && Object.keys(sneaky).join() === 'cmd', 'extra fields are dropped');

  // ---------------------------------------------------------------- command -> events
  const base = new FakeStore().state;
  check(JSON.stringify(commandToEvents({ cmd: 'next' }, base)) === JSON.stringify([{ type: 'TAKE_LIVE', index: 1 }]), 'next goes live one slide on');
  check(commandToEvents({ cmd: 'prev' }, base)?.length === 0, 'prev at the first slide does nothing');
  check(commandToEvents({ cmd: 'next' }, { ...base, liveIndex: 3 })?.length === 0, 'next at the last slide does nothing');
  check(commandToEvents({ cmd: 'takeSlide', n: 5 }, base) === null, 'a slide that does not exist is refused');
  check(commandToEvents({ cmd: 'next' }, { ...base, slides: [] })?.length === 0, 'no slides: nothing to do');
  const lines = buildRemoteView({ ...base, liveIndex: 1 }, 'Test Church');
  check(lines.current?.n === 2 && lines.next?.n === 3 && lines.live === 1, 'view shows current and next slide');
  check(buildRemoteView({ ...base, liveIndex: 3 }, 'Test Church').next === null, 'last slide has no next');

  // ---------------------------------------------------------------- LAN address choice
  const mk = (address: string) => [{ address, family: 'IPv4', internal: false, netmask: '', mac: '', cidr: null }] as any;
  const picked = pickLanAddresses({ 'vEthernet (WSL)': mk('172.20.0.1'), 'Wi-Fi': mk('192.168.1.20'), Ethernet: mk('10.0.0.5'), Loopback: [{ ...mk('127.0.0.1')[0], internal: true }], Public: mk('41.90.1.1') });
  check(picked[0]?.address === '192.168.1.20' && picked.length === 3 && picked[2]?.address === '172.20.0.1', 'Wi-Fi address is chosen first, virtual adapters last, public addresses never');

  // ---------------------------------------------------------------- server: pages and PIN
  const { server, store, logs, clock, changes } = make();
  const port = await server.start();
  const pin = server.getPin();
  check(/^\d{4}$/.test(pin), 'the PIN is 4 digits');
  const page = await get(port, null, '/remote');
  check(page.status === 200 && /text\/html/.test(String(page.headers['content-type'])) && !!page.headers['content-security-policy'], 'the phone page loads without a PIN and has a strict content policy');
  check((await get(port, null, '/stage')).status === 200, 'the stage page loads');
  check((await get(port, null, '/etc/passwd')).status === 404 && (await get(port, null, '/../../package.json')).status === 404, 'no other files are served');
  check((await get(port, null)).status === 401, 'state without a PIN is refused (401)');
  const wrong = pin === '0000' ? '1111' : '0000';
  const w = await get(port, wrong);
  check(w.status === 403 && !('live' in (w.json ?? {})), 'state with a wrong PIN is refused (403) and shows nothing');
  const ok = await get(port, pin);
  check(ok.status === 200 && ok.json.live === 0 && ok.json.count === 4 && ok.json.current.lines[0] === 'One', 'state with the right PIN works');
  check(
    Object.keys(ok.json).sort().join() ===
      'blackScreen,blackStream,blankWords,church,count,countdownEndMs,current,list,live,next,preview,serverNow,title,tz,v',
    'the state holds only words and on/off flags (no stream, key, settings or file data)',
  );
  check(ok.headers['access-control-allow-origin'] === undefined, 'no CORS headers: other websites cannot read it');
  check((await call(port, 'OPTIONS', '/api/cmd')).status === 405, 'browser preflight is refused');
  check((await call(port, 'GET', '/api/state', { headers: { Host: 'evil.example', 'x-pin': pin } })).status === 400, 'a wrong Host header is refused');

  // ---------------------------------------------------------------- commands
  const cmd = async (c: unknown) => post(port, pin, c);
  clock.t += 5_000;
  let r = await cmd({ cmd: 'next' });
  check(r.status === 200 && store.state.liveIndex === 1 && r.json.state.live === 1, 'Next moves the live slide');
  clock.t += 5_000;
  r = await cmd({ cmd: 'prev' });
  check(store.state.liveIndex === 0, 'Prev moves it back');
  clock.t += 5_000;
  store.dispatch({ type: 'SELECT_PREVIEW', index: 2 });
  r = await cmd({ cmd: 'take' });
  check(store.state.liveIndex === 2, 'Take puts the preview slide live');
  clock.t += 5_000;
  r = await cmd({ cmd: 'takeSlide', n: 4 });
  check(store.state.liveIndex === 3, 'Take slide 4 puts the 4th slide live');
  clock.t += 5_000;
  r = await cmd({ cmd: 'takeSlide', n: 9 });
  check(r.status === 400 && store.state.liveIndex === 3, 'Take slide 9 is refused when there are 4 slides');
  clock.t += 5_000;
  await cmd({ cmd: 'blankWords' });
  check(store.state.screen.blankText && store.state.stream.blankText, 'Blank words blanks both outputs');
  clock.t += 5_000;
  await cmd({ cmd: 'blankWords' });
  check(!store.state.screen.blankText && !store.state.stream.blankText, 'Blank words again brings them back');
  clock.t += 5_000;
  await cmd({ cmd: 'blackScreen' });
  check(store.state.screen.blackout && !store.state.stream.blackout, 'Black screen touches only the projector');
  clock.t += 5_000;
  await cmd({ cmd: 'blackStream' });
  check(store.state.stream.blackout && store.state.screen.blackout, 'Black stream touches only the stream');
  clock.t += 5_000;
  store.dispatch({ type: 'APP_TICKER', text: 'hello' });
  await cmd({ cmd: 'clearAll' });
  check(!store.state.screen.blackout && !store.state.stream.blackout && store.state.overlays.tickerText === '', 'Clear all removes blackouts and overlays');
  const before = JSON.stringify(store.state);
  const dispatchedBefore = store.dispatched.length;
  clock.t += 5_000;
  for (const bad of [{ cmd: 'startStream' }, { cmd: 'setStreamKey', key: 'abc' }, { type: 'studio:dispatch', event: { type: 'APP_CLEAR_SLIDES' } }, 'garbage', '{']) {
    clock.t += 1_000;
    const rr = await post(port, pin, bad);
    check(rr.status === 400, `refused with 400: ${typeof bad === 'string' ? bad : JSON.stringify(bad).slice(0, 50)}`);
  }
  check(JSON.stringify(store.state) === before && store.dispatched.length === dispatchedBefore, 'refused commands changed nothing');
  clock.t += 5_000;
  check((await call(port, 'POST', '/api/cmd', { headers: { 'x-pin': pin, 'Content-Type': 'text/plain' }, body: '{"cmd":"next"}' })).status === 415, 'plain-text posts are refused');
  clock.t += 5_000;
  check((await post(port, pin, 'x'.repeat(2000))).status === 413, 'a large body is refused');
  clock.t += 5_000;
  const view = await call(port, 'GET', '/api/state', { headers: { 'x-view': server.getViewToken() } });
  check(view.status === 200, 'the stage token can read');
  const viewPost = await call(port, 'POST', '/api/cmd', { headers: { 'x-view': server.getViewToken(), 'Content-Type': 'application/json' }, body: '{"cmd":"next"}' });
  check(viewPost.status === 403, 'the stage token cannot send commands');
  check(server.clientCount() >= 1, 'phones using the PIN are counted');

  // ---------------------------------------------------------------- long wait
  const cur = (await get(port, pin)).json.v as number;
  const waiting = call(port, 'GET', `/api/state?since=${cur}&wait=5`, { headers: { 'x-pin': pin } });
  setTimeout(() => store.dispatch({ type: 'TAKE_LIVE', index: 0 }), 150);
  const changed = await waiting;
  check(changed.status === 200 && changed.json.v > cur && changed.json.live === 0, 'a waiting phone is answered as soon as the slide changes');
  const quiet = await call(port, 'GET', `/api/state?since=${changed.json.v}&wait=1`, { headers: { 'x-pin': pin } });
  check(quiet.json.unchanged === true, 'a quiet wait ends with "unchanged"');

  // ---------------------------------------------------------------- lockout
  const t0 = clock.t;
  for (let i = 0; i < 5; i++) {
    const f = await get(port, wrong, '/api/state', '127.0.0.2');
    check(f.status === 403, `wrong PIN ${i + 1}/5 from another address is refused`);
  }
  const locked = await get(port, pin, '/api/state', '127.0.0.2');
  check(locked.status === 429 && !!locked.headers['retry-after'], 'after 5 wrong PINs that address is locked, even with the right PIN');
  check((await get(port, pin, '/api/state', '127.0.0.3')).status === 200, 'another address is not affected');
  check((await get(port, pin)).status === 200, 'this computer is not affected either');
  clock.t = t0 + 61_000;
  check((await get(port, pin, '/api/state', '127.0.0.2')).status === 200, 'the lock ends after a minute');

  // ---------------------------------------------------------------- speed limit
  clock.t += 120_000;
  let slow = 0;
  for (let i = 0; i < 12; i++) if ((await post(port, pin, { cmd: 'blankWords' })).status === 429) slow++;
  check(slow >= 4, 'a flood of commands is slowed down (429)');
  clock.t += 120_000;
  check((await post(port, pin, { cmd: 'blankWords' })).status === 200, 'and works again after a pause');

  check(!logs.some((l) => l.includes(pin) || l.includes(server.getViewToken())), 'the PIN and the stage token are never logged');
  const changesBefore = changes.length;
  const oldPin = server.getPin();
  server.newPin();
  check(server.getPin() !== oldPin && changes.length > changesBefore, 'a new PIN replaces the old one and tells the operator window');
  check((await get(port, oldPin)).status === 403, 'the old PIN stops working');
  await server.stop();
  check(!server.running, 'the server stops');

  // ---------------------------------------------------------------- PIN changes itself under attack
  const b = make({ limits: { failuresBeforeLock: 1000, globalFailuresBeforeNewPin: 4 } });
  const p2 = await b.server.start();
  const first = b.server.getPin();
  const bad = first === '0000' ? '1111' : '0000';
  for (let i = 0; i < 4; i++) await get(p2, bad);
  check(b.server.getPin() !== first, 'too many wrong PINs from anywhere change the PIN by themselves');
  check(b.logs.some((l) => /PIN was changed/.test(l)) && !b.logs.some((l) => l.includes(b.server.getPin())), 'and say so in the log without showing the PIN');
  await b.server.stop();

  // ---------------------------------------------------------------- busy port
  const c1 = make();
  const busy = await c1.server.start();
  const c2 = make({ port: busy });
  const other = await c2.server.start();
  check(other !== busy && other > 0, 'a busy port falls back to a free one');
  await c1.server.stop();
  await c2.server.stop();

  console.log(fails ? `${fails} FAILED` : 'All remote checks passed.');
  process.exit(fails ? 1 : 0);
}

void main().catch((e) => {
  console.error('Test crashed:', e instanceof Error ? e.stack : e);
  process.exit(1);
});
