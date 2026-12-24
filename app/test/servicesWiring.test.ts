/** installServices end to end in plain Node (fake electron): IPC handlers, operator-only access, stats, service log, mixer sync, backups, no key on disk. */
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { cpus, tmpdir } from 'os';
import { join } from 'path';
import { handlers, quitListeners } from './fakeElectron';
import { installServices } from '../main/services/install';
import { SVC, type Result } from '../main/services/contract';
import { AppStore } from '../main/store';
import { DEFAULT_SETTINGS, saveSettings, type Settings } from '../main/settings';
import { CH } from '../shared/ipc';

let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const KEY = 'sk_live_WIRING_SECRET_42';
const OP = { sender: 'operator' };
const call = async <T>(channel: string, who: unknown = OP, ...args: unknown[]) => (await handlers.get(channel)!(who, ...args)) as Result<T>;

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'fgck-wire-'));
  process.env.FAKE_USERDATA = dir;
  const settings: Settings = { ...DEFAULT_SETTINGS, serverUrl: 'rtmps://live.example.com:443/app', extras: { ...DEFAULT_SETTINGS.extras } };
  saveSettings(settings);
  const store = new AppStore();
  const gains: number[] = [];
  const feed = {
    prepareControl: async () => undefined,
    setGain: async (g: number) => (gains.push(g), 'live' as const),
    hasLiveControl: () => true,
    getLastApply: () => 'live' as const,
    isRunning: () => false,
  };
  const sent: { channel: string; payload: { cpuPercent: number; feedRunning: boolean } }[] = [];
  const services = installServices({
    store,
    runner: { getStatus: () => ({ state: 'idle' }), subscribe: () => () => undefined },
    feed: feed as never,
    getSettings: () => settings,
    isOperator: (e) => (e as unknown as { sender?: string }).sender === 'operator',
    sendToOperator: (channel, payload) => sent.push({ channel, payload: payload as never }),
  });

  check((await call(SVC.plansList, { sender: 'screen' })).ok === false, 'a non-operator window is refused');
  await sleep(2300);
  check(sent.length >= 2 && sent.every((s) => s.channel === CH.stats) && sent[0].payload.cpuPercent === Math.min(100, Math.round((60 / cpus().length) * 10) / 10) && sent[0].payload.feedRunning === false, `stats go out on CH.stats about once a second (${sent.length} in 2.3 s, cpu ${sent[0]?.payload.cpuPercent})`);

  const slides = [
    { id: 'a1', kind: 'lyric' as const, section: 'Verse 1', lines: ['Amazing grace'] },
    { id: 'a2', kind: 'lyric' as const, section: 'Chorus', lines: ['Mungu ni mwema'] },
  ];
  store.dispatch({ type: 'APP_REPLACE_ALL', title: 'Amazing Grace', slides, previewIndex: 0, liveIndex: 0 });
  store.dispatch({ type: 'APP_REPLACE_ALL', title: 'Amazing Grace', slides, previewIndex: 1, liveIndex: 1 });
  const logs = await call<{ id: string; rows: number }[]>(SVC.logList);
  check(logs.ok && logs.value[0].rows === 2, `going live writes service log rows (${logs.ok ? logs.value[0].rows : 'error'})`);
  const exp = await call<{ path: string; songs: number }>(SVC.logExportSongs);
  check(exp.ok && exp.value.songs === 1 && readFileSync(exp.value.path, 'utf8').includes('Amazing Grace'), 'songs-used export works through IPC');

  const plan = await call<{ id: string }>(SVC.plansSave, OP, { name: 'Sunday 13 Dec' });
  const loaded = await call<{ slides: unknown[]; songTitle: string }>(SVC.plansLoad, OP, plan.ok ? plan.value.id : '');
  check(plan.ok && loaded.ok && loaded.value.slides.length === 2 && loaded.value.songTitle === 'Amazing Grace', 'plan saves from the current slides and loads');
  check((await call(SVC.plansSave, OP, { name: 'x', slides: [{ id: 1 }] })).ok === false, 'a plan with garbage slides is refused with an error, not a crash');
  check((await call(SVC.plansSave, OP, { name: '   ' })).ok === false && (await call(SVC.plansLoad, OP, '../x')).ok === false, 'empty names and path-like ids are refused');

  settings.serverUrl = `rtmps://live.example.com:443/app/${KEY}`;
  const prof = await call<{ id: string }>(SVC.profilesSave, OP, 'Main');
  const pl = await call<{ serverUrl: string }>(SVC.profilesLoad, OP, prof.ok ? prof.value.id : '');
  check(prof.ok && pl.ok && pl.value.serverUrl === 'rtmps://live.example.com:443/app', 'profile server address is trimmed of any key part');
  settings.serverUrl = 'rtmps://live.example.com:443/app';

  settings.extras = { ...settings.extras, mixer: { volume: 35, muted: false } };
  await sleep(1300);
  check(gains.includes(0.35), `a change to extras.mixer reaches the feeder without any hook (${gains.join(', ')})`);
  const mx = await call<{ volume: number; liveControl: boolean }>(SVC.mixerStatus);
  check(mx.ok && mx.value.volume === 35 && mx.value.liveControl, 'mixer status reports the volume');

  const bk = await call<{ id: string; files: number } | null>(SVC.backupsRun);
  check(bk.ok && !!bk.value && bk.value.files >= 3, 'backup now works through IPC');
  quitListeners.forEach((f) => f());
  check((await call<unknown[]>(SVC.backupsList)).ok, 'quit hook runs a backup without error');

  // speech (3.0): the control channel exists, is operator-only and refuses bad commands
  check(handlers.has(CH.speechControl), 'the speech control channel is registered');
  check((await call(CH.speechControl, { sender: 'screen' }, { action: 'status' })).ok === false, 'speech control: a non-operator window is refused');
  check((await call(CH.speechControl, OP, { action: 'setModel', model: '../x.exe' })).ok === false, 'speech control: a bad command is refused');

  // animated lower thirds: local page server, operator-only, nothing outside the folder
  check((await call(CH.lowerThirdsInfo, { sender: 'screen' })).ok === false, 'lower thirds: a non-operator window is refused');
  const lt = await call(CH.lowerThirdsInfo, OP);
  const ltUrl = lt.ok ? (lt.value as { sourceUrl: string }).sourceUrl : '';
  check(lt.ok === true && ltUrl.startsWith('http://127.0.0.1:') && ltUrl.endsWith('/lower%20thirds/browser-source.html'), `lower thirds: the page address is on this computer (${ltUrl})`);
  const get = async (url: string, method = 'GET'): Promise<{ status: number; type: string }> => {
    const r = await fetch(url, { method });
    await r.arrayBuffer();
    return { status: r.status, type: r.headers.get('content-type') ?? '' };
  };
  const base = ltUrl.replace('/lower%20thirds/browser-source.html', '');
  check((await get(ltUrl)).status === 200 && (await get(ltUrl)).type.startsWith('text/html'), 'lower thirds: the on-screen page is served');
  check((await get(`${base}/common/js/jquery.js`)).status === 200 && (await get(`${base}/logos/logo_1.png`)).type === 'image/png', 'lower thirds: its scripts and logos are served');
  check((await get(`${base}/..%2f..%2fpackage.json`)).status === 404 && (await get(`${base}/%2e%2e/%2e%2e/package.json`)).status === 404 && (await get(`${base}/lower%20thirds/nothing.html`)).status === 404, 'lower thirds: nothing outside its folder can be read');
  check((await get(ltUrl, 'POST')).status === 405, 'lower thirds: only GET is allowed');

  services.dispose();
  check(!handlers.has(SVC.plansSave), 'dispose removes the handlers');
  check(!handlers.has(CH.speechControl) && !handlers.has(CH.lowerThirdsInfo), 'dispose removes the speech and lower-thirds handlers');
  const leaks: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (readFileSync(p).includes(KEY)) leaks.push(p);
    }
  };
  walk(dir);
  check(leaks.length === 0, `the stream key is in no file (profiles, plans, logs, backups)${leaks.length ? ': ' + leaks.join(', ') : ''}`);
  rmSync(dir, { recursive: true, force: true });
  writeFileSync(join(tmpdir(), 'fgck-wire-done'), '1');
  console.log(failures ? `${failures} FAILED` : 'All wiring checks passed.');
  process.exit(failures ? 1 : 0);
}
void main().catch((e) => {
  console.log(`FAIL  crashed: ${e instanceof Error ? e.stack : String(e)}`);
  process.exit(1);
});
