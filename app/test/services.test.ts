/**
 * Claude 4 services test (no Electron): CSV, atomic files, profiles and plans (no stream key), service log + songs-used export,
 * backups (keep 20), stats, mixer merging, and the real feeder volume (live over azmq, and by restart) when ffmpeg is available.
 */
import { spawn, spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { MediaFeed } from '../main/mediaFeed';
import { BackupService } from '../main/services/backups';
import { JsonCollection } from '../main/services/collection';
import { csvCell, parseCsv } from '../main/services/csv';
import { slugify, writeFileAtomic } from '../main/services/fsutil';
import { MixerController, gainFor } from '../main/services/mixer';
import { profileFromSettings, sanitizeServerUrl, validatePlan, validateProfile } from '../main/services/profiles';
import { ServiceLog } from '../main/services/serviceLog';
import { StatsPump, cpuFromMetrics } from '../main/services/stats';
import { zmqRequest } from '../main/services/zmqLite';
import { DEFAULT_EXTRAS } from '../shared/extras';
import type { Profile, ServicePlan } from '../main/services/contract';

let failures = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const KEY = 'sk_live_SECRET123456';
const noLog = () => undefined;
const tmp = mkdtempSync(join(tmpdir(), 'fgck-svc-'));
const slide = (id: string, kind: 'lyric' | 'scripture' | 'blank' = 'lyric', lines = ['Amazing grace']) => ({ id, kind, section: 'Verse 1', lines, ...(kind === 'scripture' ? { ref: 'John 3:16' } : {}) });

async function main(): Promise<void> {
  // ---------------------------------------------------------------- csv + files
  check(csvCell('=SUM(A1)').startsWith("'="), 'csv: a leading = is neutralised');
  check(csvCell('a,"b"') === '"a,""b"""', 'csv: commas and quotes are quoted');
  const rows = parseCsv('\ufeffA,B\r\n"x, y","say ""hi""\nthere"\r\nMungu ni mwema,é\r\n');
  check(rows.length === 3 && rows[1][0] === 'x, y' && rows[1][1] === 'say "hi"\nthere' && rows[2][0] === 'Mungu ni mwema', 'csv: round trip with quotes, newline and BOM');
  check(slugify('Sunday Morning!  Ibada') === 'sunday-morning-ibada' && slugify('???') === 'untitled' && slugify('Ünï') === 'uni', 'slugify is file-safe');
  const af = join(tmp, 'atomic', 'a.json');
  writeFileAtomic(af, '{"a":1}');
  writeFileAtomic(af, '{"a":2}');
  check(readFileSync(af, 'utf8') === '{"a":2}' && readdirSync(join(tmp, 'atomic')).length === 1, 'atomic write replaces the file and leaves no temp file');

  // ---------------------------------------------------------------- profiles: no stream key, ever
  check(sanitizeServerUrl(`rtmps://live.example.com:443/app/${KEY}?k=1`) === 'rtmps://live.example.com:443/app', 'server url is cut to host + one folder');
  check(sanitizeServerUrl(`rtmp://user:${KEY}@live.example.com/app`) === '', 'server url with a password is dropped');
  check(sanitizeServerUrl('javascript:alert(1)') === '', 'non-rtmp url is dropped');
  const profiles = new JsonCollection<Profile>(join(tmp, 'profiles'), validateProfile, noLog);
  const dirty = {
    ...(profileFromSettings('x', 'Sunday', { extras: { ...DEFAULT_EXTRAS, mixer: { volume: 35, muted: true } }, audioDevice: 'Mixer (USB)', serverUrl: `rtmps://a.example.com/live/${KEY}`, projectorDisplayId: 2 }) as object),
    streamKey: KEY,
    key: KEY,
    nested: { secret: KEY },
  };
  const saved = profiles.save(profiles.chooseId('Sunday'), () => dirty);
  const onDisk = readFileSync(join(tmp, 'profiles', `${saved.id}.json`), 'utf8');
  check(!onDisk.includes(KEY) && !/streamKey|secret/i.test(onDisk), 'profile file never contains the stream key (even if offered one)');
  const back = profiles.load(saved.id);
  check(!!back && back.extras.mixer.volume === 35 && back.extras.mixer.muted && back.audioDevice === 'Mixer (USB)' && back.projectorDisplayId === 2 && back.serverUrl === 'rtmps://a.example.com/live', 'profile saves and loads (mixer, sound device, projector, server)');
  const second = profiles.chooseId('Sunday!');
  check(second !== saved.id, 'a different name with the same slug gets its own file');
  writeFileSync(join(tmp, 'profiles', 'broken.json'), '{not json');
  writeFileSync(join(tmp, 'profiles', 'wrong.json'), JSON.stringify({ version: 1, name: 5 }));
  check(profiles.list().length === 1 && profiles.load('broken') === null, 'damaged profile files are skipped, not fatal');
  let threw = false;
  try {
    profiles.load('../../etc/passwd');
  } catch {
    threw = true;
  }
  check(threw || profiles.load('../../etc/passwd') === null, 'an id with path parts is refused');

  // ---------------------------------------------------------------- plans
  const plans = new JsonCollection<ServicePlan>(join(tmp, 'plans'), validatePlan, noLog);
  const slides = [slide('a'), slide('b', 'scripture', ['For God so loved']), slide('c', 'blank', [''])];
  const p = plans.save(plans.chooseId('Sunday 13 Dec'), (id) => ({ version: 1, id, name: 'Sunday 13 Dec', savedAt: new Date().toISOString(), songTitle: 'Amazing Grace', slides }));
  const lp = plans.load(p.id);
  check(!!lp && lp.slides.length === 3 && lp.songTitle === 'Amazing Grace' && lp.slides[1].ref === 'John 3:16', 'plan saves and loads with its slides');
  let bad = false;
  try {
    plans.save('bad', () => ({ version: 1, name: 'Bad', slides: [{ id: 1 }] }));
  } catch {
    bad = true;
  }
  check(bad && plans.load('bad') === null, 'a plan with an invalid slide is refused');
  plans.delete(p.id);
  check(plans.list().length === 0, 'plan delete works');

  // ---------------------------------------------------------------- service log
  let clock = new Date(2026, 11, 13, 9, 30, 0);
  const slog = new ServiceLog(join(tmp, 'service-logs'), join(tmp, 'exports'), noLog, () => clock);
  const rec = (title: string, kind: string, id: string, line = 'line') => slog.record({ songTitle: title, kind, section: 'Verse 1', ref: kind === 'scripture' ? 'John 3:16' : '', firstLine: line, slideId: id });
  rec('Amazing Grace', 'lyric', 's1');
  clock = new Date(2026, 11, 13, 9, 31, 0);
  rec('Amazing Grace', 'lyric', 's2');
  rec('John 3:16', 'scripture', 'v1', 'For God so loved');
  rec('=HYPERLINK("x")', 'lyric', 'e1', '+cmd');
  rec('Mungu ni mwema', 'lyric', 'm1');
  rec('Amazing Grace', 'lyric', 's3');
  const info = slog.list();
  check(info.length === 1 && info[0].rows === 6 && info[0].current, 'service log has one file with one row per slide');
  const raw = readFileSync(join(tmp, 'service-logs', `${info[0].id}.csv`), 'utf8');
  check(raw.charCodeAt(0) === 0xfeff && raw.includes("'=HYPERLINK") && raw.includes("'+cmd"), 'log opens cleanly in Excel (BOM) and formulas are neutralised');
  const ex = slog.exportSongs();
  const exRows = parseCsv(readFileSync(ex.path, 'utf8'));
  check(ex.songs === 3 && exRows[1][1] === 'Amazing Grace' && exRows[1][2] === '3' && exRows[2][1] === '\'=HYPERLINK("x")' && exRows[3][1] === 'Mungu ni mwema', 'songs-used export: lyrics only, first-shown order, slide counts');
  clock = new Date(2026, 11, 13, 18, 0, 0);
  const second2 = slog.newService('Evening');
  rec('Evening Song', 'lyric', 'z1');
  check(second2 !== info[0].id && slog.list().length === 2 && slog.currentServiceId() === second2, 'a second service on the same day gets its own file');
  clock = new Date(2026, 11, 20, 9, 0, 0);
  rec('Next week', 'lyric', 'n1');
  check(slog.currentServiceId().startsWith('service-2026-12-20'), 'a new day after a long gap starts a new file');

  // ---------------------------------------------------------------- backups
  const ud = join(tmp, 'userdata');
  mkdirSync(join(ud, 'plans'), { recursive: true });
  writeFileSync(join(ud, 'studio-state.json'), '{"n":0}');
  writeFileSync(join(ud, 'settings.json'), JSON.stringify({ serverUrl: `rtmps://a.example.com/live/${KEY}`, audioDevice: null }));
  writeFileSync(join(ud, 'plans', 'one.json'), '{"x":1}');
  let bclock = new Date(2026, 11, 13, 10, 0, 0);
  const bk = new BackupService(ud, noLog, () => bclock);
  const first = bk.run();
  check(!!first && first.files === 3, 'backup copies state, settings and plans');
  check(bk.run() === null, 'an unchanged state is not backed up again');
  const bkText = readFileSync(join(ud, 'backups', first!.id, 'settings.json'), 'utf8');
  check(!bkText.includes(KEY) && bkText.includes('rtmps://a.example.com/live'), 'backed-up settings keep the server but never a key part');
  for (let i = 1; i <= 25; i++) {
    writeFileSync(join(ud, 'studio-state.json'), `{"n":${i}}`);
    bclock = new Date(bclock.getTime() + 1000);
    bk.run();
  }
  const kept = bk.list();
  check(kept.length === 20, `only the last 20 backups are kept (found ${kept.length})`);
  check(JSON.parse(readFileSync(join(ud, 'backups', kept[0].id, 'studio-state.json'), 'utf8')).n === 25, 'the newest backup is the latest state');
  check(new BackupService(ud, noLog, () => bclock).run() === null, 'after a restart an unchanged state is still not duplicated');

  // ---------------------------------------------------------------- stats
  check(cpuFromMetrics([{ cpu: { percentCPUUsage: 80 } }, { cpu: { percentCPUUsage: 40 } }], 4) === 30 && cpuFromMetrics([{ cpu: { percentCPUUsage: 900 } }], 2) === 100, 'cpu is a share of the whole computer, clamped');
  let state = 'idle';
  const listeners: ((s: { channel: 'stream' | 'recording'; state: string }) => void)[] = [];
  let now = 1_000;
  const got: { cpuPercent: number; streamUptimeMs: number; recordingUptimeMs: number; feedRunning: boolean }[] = [];
  const pump = new StatsPump({
    runner: { getStatus: (c) => ({ state: c === 'stream' ? state : 'idle' }), subscribe: (l) => (listeners.push(l), () => undefined) },
    readCpu: () => 12.5,
    feedRunning: () => true,
    send: (s) => got.push(s),
    now: () => now,
    periodMs: 20,
  });
  pump.start();
  await sleep(70);
  check(got.length >= 2 && got[0].cpuPercent === 12.5 && got[0].streamUptimeMs === 0 && got[0].feedRunning, 'stats arrive repeatedly with cpu and feed state');
  state = 'live';
  listeners.forEach((l) => l({ channel: 'stream', state: 'live' }));
  now += 5_000;
  check(pump.snapshot().streamUptimeMs === 5_000 && pump.snapshot().recordingUptimeMs === 0, 'stream uptime counts from the moment it went live');
  listeners.forEach((l) => l({ channel: 'stream', state: 'backoff' }));
  check(pump.snapshot().streamUptimeMs === 0, 'uptime restarts after a drop');
  pump.stop();
  const count = got.length;
  await sleep(60);
  check(got.length === count, 'stats stop when asked');

  // ---------------------------------------------------------------- mixer controller
  check(gainFor({ volume: 50, muted: false }) === 0.5 && gainFor({ volume: 80, muted: true }) === 0, 'volume maps to gain; mute is silence');
  const applied: number[] = [];
  const fakeFeed = { setGain: async (g: number) => (applied.push(g), await sleep(15), 'live' as const), hasLiveControl: () => true, getLastApply: () => 'live' as const };
  const mixer = new MixerController(fakeFeed, noLog, 10);
  for (let v = 100; v >= 40; v -= 10) mixer.sync({ ...DEFAULT_EXTRAS, mixer: { volume: v, muted: false } });
  await sleep(120);
  check(applied.length <= 3 && applied[applied.length - 1] === 0.4, `a fader drag is merged and ends on the last value (${applied.join(', ')})`);
  mixer.sync({ ...DEFAULT_EXTRAS, mixer: { volume: 40, muted: true } });
  await sleep(60);
  check(applied[applied.length - 1] === 0, 'mute is applied');
  mixer.dispose();

  // ---------------------------------------------------------------- real ffmpeg: live volume over azmq, and the restart route
  const ffmpeg = process.env.FGCK_FFMPEG_PATH || 'ffmpeg';
  const filters = spawnSync(ffmpeg, ['-hide_banner', '-filters'], { encoding: 'utf8' });
  if (filters.status !== 0 || !String(filters.stdout).includes('azmq')) {
    console.log('SKIP  ffmpeg with azmq not found: real-feeder tests skipped');
  } else {
    // 1. the zmq client against a real azmq filter: a sine wave goes silent, then half level.
    const port = 45000 + Math.floor(Math.random() * 1000);
    const proc = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '8', '-af', `azmq=bind_address=tcp\\\\://127.0.0.1\\\\:${port},volume@mix=volume=1.000:eval=once`, '-f', 's16le', '-ac', '1', 'pipe:1']);
    let level = 0;
    proc.stdout.on('data', (b: Buffer) => {
      let m = 0;
      for (let i = 0; i + 1 < b.length; i += 2) m = Math.max(m, Math.abs(b.readInt16LE(i)));
      level = m;
    });
    await sleep(1200);
    const full = level;
    const r1 = await zmqRequest(port, 'volume@mix volume 0.000').catch((e: Error) => e.message);
    await sleep(1200);
    const muted = level;
    const r2 = await zmqRequest(port, 'volume@mix volume 0.500').catch((e: Error) => e.message);
    await sleep(1200);
    const half = level;
    proc.kill();
    check(r1 === '0 Success' && r2 === '0 Success', `ffmpeg accepts the volume command over the built-in zmq client (${r1} / ${r2})`);
    check(full > 3000 && muted === 0 && half > full * 0.4 && half < full * 0.6, `the sound really follows: full ${full}, muted ${muted}, half ${half}`);

    // 2. MediaFeed: live route
    const logs: string[] = [];
    const feedOpts = (noControl: boolean) => ({ ffmpegPath: ffmpeg, width: 320, height: 180, fps: 5, streamPort: 46011, recordingPort: 46012, log: (m: string) => void logs.push(m), noControl });
    const feed = new MediaFeed(feedOpts(false));
    await feed.prepareControl();
    check((await feed.setGain(0.7)) === 'idle', 'feeder not running: the volume waits for the next start');
    feed.setWanted(true);
    await sleep(1500);
    check(feed.isRunning() && feed.hasLiveControl(), 'feeder starts with the control channel');
    const live = await feed.setGain(0.3);
    check(live === 'live' && feed.getLastApply() === 'live', `feeder volume changes without a restart (${live})`);
    check((await feed.setGain(0.3)) === 'unchanged', 'same value: nothing to do');
    await feed.dispose();

    // 3. MediaFeed: restart route when live control is unavailable
    const feed2 = new MediaFeed(feedOpts(true));
    await feed2.prepareControl();
    feed2.setWanted(true);
    await sleep(1500);
    const rs = await feed2.setGain(0.2);
    await sleep(1500);
    check(rs === 'restart' && feed2.isRunning() && !feed2.hasLiveControl(), `without the control channel the feeder restarts with the new volume (${rs})`);
    await feed2.dispose();
    // 4. an ffmpeg without azmq must not take the stream down: the feeder falls back to the restart route by itself
    if (process.platform !== 'win32') {
      const wrapper = join(tmp, 'ffmpeg-no-zmq.sh');
      writeFileSync(wrapper, `#!/bin/bash\nfor a in "$@"; do if [[ "$a" == *azmq* ]]; then echo "No such filter: 'azmq'" >&2; exit 1; fi; done\nexec "${ffmpeg}" "$@"\n`, { mode: 0o755 });
      const feed3 = new MediaFeed({ ...feedOpts(false), ffmpegPath: wrapper });
      await feed3.prepareControl();
      feed3.setWanted(true);
      await sleep(3500);
      check(feed3.isRunning() && !feed3.hasLiveControl(), 'an ffmpeg without azmq: the feeder still starts (falls back to restarts)');
      await feed3.dispose();
    }
    check(!logs.some((l) => l.includes(KEY)), 'feeder log never holds a key');
  }

  rmSync(tmp, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'All services checks passed.');
  process.exit(failures ? 1 : 0);
}

void main().catch((error) => {
  console.log(`FAIL  test crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
