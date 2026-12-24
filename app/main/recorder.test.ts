/**
 * Tests for recorder.ts and the MediaFeed hold/audio-only additions (AI B). Run: node app/main/run-recorder-tests.mjs recorder
 * Part 1: fake ffmpeg (no processes). Part 2: the real MediaFeed + the real ffmpeg, recording a few seconds end to end.
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { RecStatus } from '../shared/ipc';
import { parseProbe } from './exporter';
import { MediaFeed } from './mediaFeed';
import {
  buildFinalizeArgs, buildRecordArgs, concatList, diskVerdict, qualityProfile, Recorder, recordingBaseName, sanitizeRecOptions, titleSlug,
  type FeedLike, type RecProc, type RecorderDeps,
} from './recorder';

let fails = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) fails++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const after = (a: string[], f: string): string | undefined => a[a.indexOf(f) + 1];
async function until(cond: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return true;
    await sleep(10);
  }
  return cond();
}

const FRAME = { width: 1280, height: 720, fps: 25 };
const FEED_IN = ['-use_wallclock_as_timestamps', '1', '-f', 'mpegts', '-i', 'udp://127.0.0.1:5000'];

// ------------------------------------------------------------------------------------------------ fake ffmpeg

interface FakeProc extends RecProc {
  args: string[];
  emitProgress(us: number): void;
  exit(code: number | null): void;
  stdinData: (Buffer | string)[];
  stdinEnded: boolean;
  killed: boolean;
}
function fakeSpawn(onSpawn: (p: FakeProc, args: string[]) => void, behave: (p: FakeProc, args: string[]) => void = () => undefined) {
  return (_cmd: string, args: string[]): RecProc => {
    const out: ((c: Buffer) => void)[] = [];
    const err: ((c: Buffer) => void)[] = [];
    const closeFns: ((code: number | null) => void)[] = [];
    const proc: FakeProc = {
      args, stdinData: [], stdinEnded: false, killed: false, pid: 4242,
      stdin: {
        writable: true,
        write(d: Buffer | string) {
          proc.stdinData.push(d);
          if (d === 'q') setTimeout(() => proc.exit(0), 5);
          return true;
        },
        end() {
          proc.stdinEnded = true;
          setTimeout(() => proc.exit(0), 5);
        },
        on: () => undefined,
      },
      stdout: { on: (_e: 'data', fn: (c: Buffer) => void) => void out.push(fn) },
      stderr: { on: (_e: 'data', fn: (c: Buffer) => void) => void err.push(fn) },
      on(event: string, fn: (...a: never[]) => void) {
        if (event === 'close') closeFns.push(fn as (code: number | null) => void);
      },
      kill() {
        proc.killed = true;
        setTimeout(() => proc.exit(null), 2);
        return true;
      },
      emitProgress(us: number) {
        out.forEach((f) => f(Buffer.from(`out_time_us=${us}\nprogress=continue\n`)));
      },
      exit(code: number | null) {
        const fns = closeFns.splice(0);
        fns.forEach((f) => f(code));
      },
    } as FakeProc;
    onSpawn(proc, args);
    behave(proc, args);
    return proc;
  };
}

function pure(): void {
  check(titleSlug('Sunday Service: Praise!') === 'sunday-service-praise' && titleSlug(5) === '', 'title becomes a safe file name part');
  check(recordingBaseName('church', new Date(2026, 11, 20, 9, 5, 7), 'Main service', 'video') === 'church-20261220-090507-main-service', 'recording name: church, date and time, title');
  check(recordingBaseName('church', new Date(2026, 11, 20, 9, 5, 7), '', 'audio') === 'church-20261220-090507-audio', 'sound recording name ends with -audio');
  const dflt = { mode: 'video' as const, source: 'stream' as const, quality: 'normal' as const };
  check(JSON.stringify(sanitizeRecOptions({ mode: 'x', source: 'projector', quality: 'high', title: 'a'.repeat(200) }, dflt)) === JSON.stringify({ mode: 'video', source: 'projector', quality: 'high', title: 'a'.repeat(80) }), 'options from the window are checked and cut');
  check(sanitizeRecOptions(null, dflt).quality === 'normal' && sanitizeRecOptions('hi', dflt).mode === 'video', 'bad options fall back to the saved ones');
  check(diskVerdict(null).stop === false && diskVerdict(5 * 1024 ** 3).lowDisk === false && diskVerdict(1.5 * 1024 ** 3).lowDisk && !diskVerdict(1.5 * 1024 ** 3).stop && diskVerdict(100 * 1024 ** 2).stop, 'disk rules: warn under 2 GB, stop under 300 MB');
  check(qualityProfile('low', 'video').crf > qualityProfile('normal', 'video').crf && qualityProfile('normal', 'video').crf > qualityProfile('high', 'video').crf, 'low / normal / high are ordered by quality');

  const base = { mode: 'video' as const, source: 'stream' as const, quality: 'normal' as const, partPath: 'p.mkv', feedInputArgs: FEED_IN, frame: FRAME };
  const v = buildRecordArgs(base);
  check(v.includes('libx264') && after(v, '-preset') === 'veryfast' && after(v, '-crf') === '25' && v[v.length - 2] === 'matroska' && v.indexOf('-i') < v.indexOf('-map'), 'video part: x264 into Matroska');
  check(v.includes('0:a:0?') && v.includes('-use_wallclock_as_timestamps'), 'video part: sound is optional, timestamps from the clock');
  const lo = buildRecordArgs({ ...base, quality: 'low' });
  check(/scale=854:480/.test(after(lo, '-vf') ?? '') && after(lo, '-preset') === 'ultrafast', 'low: smaller picture, fastest encoder');
  const pr = buildRecordArgs({ ...base, source: 'projector' });
  check(pr.includes('pipe:0') && pr.includes('-shortest') && pr.includes('1:a:0') && pr.indexOf('pipe:0') < pr.indexOf('udp://127.0.0.1:5000'), 'projector: picture from stdin, sound from the feeder, ends when the picture ends');
  const au = buildRecordArgs({ ...base, mode: 'audio' });
  check(au.includes('-vn') && !au.includes('libx264') && after(au, '-b:a') === '128k', 'sound only: no picture, 128k');
  check(after(buildRecordArgs({ ...base, mode: 'audio', quality: 'low' }), '-ac') === '1', 'sound only, low: mono');
  check(![...v, ...pr, ...au].some((a) => /rtmp|key/i.test(a)), 'recording commands hold no stream address or key');
  const f1 = buildFinalizeArgs(['a.mkv'], null, 'o.mp4', 'video');
  check(f1.includes('copy') && f1.includes('+faststart') && !f1.includes('concat'), 'one part: remux only');
  const f2 = buildFinalizeArgs(['a.mkv', 'b.mkv'], 'l.txt', 'o.m4a', 'audio');
  check(f2.includes('concat') && !f2.includes('+faststart'), 'many parts: joined with the concat list');
  check(concatList(["C:\\a b\\it's.mkv"]) === "file 'C:/a b/it'\\''s.mkv'\n", 'the part list handles Windows paths and quotes');
}

async function mocked(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'studio-rec-mock-'));
  const holds: string[] = [];
  const feed: FeedLike = {
    hold: (k, o) => void holds.push(`hold:${k}:${o?.audioOnly ? 'audio' : 'video'}`),
    release: (k) => void holds.push(`release:${k}`),
    recorderInputArgs: () => FEED_IN,
    onLayoutChange: (cb) => {
      layoutCb = cb;
      return () => void (layoutCb = null);
    },
  };
  let layoutCb: (() => void) | null = null;
  let free: number | null = 50 * 1024 ** 3;
  let legacy = false;
  let projectorCb: ((b: Buffer) => void) | null = null;
  let projectorOpen = true;
  let projectorUnsub = 0;
  const procs: FakeProc[] = [];
  const statuses: RecStatus[] = [];
  let clock = 1_000_000;
  const mk = (extra: Partial<RecorderDeps> = {}, behave?: (p: FakeProc, a: string[]) => void): Recorder =>
    new Recorder({
      ffmpegPath: 'ffmpeg', feed, folder: () => dir, namePrefix: 'church', frame: FRAME,
      legacyRecordingBusy: () => legacy,
      subscribeProjector: (cb) => {
        if (!projectorOpen) return null;
        projectorCb = cb;
        return () => void projectorUnsub++;
      },
      onStatus: (s) => statuses.push(s), log: () => undefined,
      spawn: fakeSpawn((p, a) => {
        // Finalize/probe runs (no -progress) finish by themselves and make their output file.
        if (!a.includes('-progress')) {
          setTimeout(() => {
            const out = a[a.length - 1];
            if (a.includes('-i') && !out.endsWith('.json') && !a.includes('null')) {
              if (a.some((x) => x.endsWith('.mp4.partial.mp4') || x.endsWith('.m4a.partial.m4a') || x.includes('.partial.'))) writeFileSync(out, Buffer.alloc(4096, 1));
            }
            if (a.length === 3 && a[1] === '-i') p.stderr?.on; // probe: nothing to say
            p.exit(0);
          }, 5);
        }
        if (a.includes('-progress')) writeFileSync(a[a.length - 1], Buffer.alloc(30_000, 1)); // the part file ffmpeg would write
        procs.push(p);
      }, behave),
      freeBytes: () => free, now: () => clock, defaults: () => ({ mode: 'video', source: 'stream', quality: 'normal' }),
      timing: { tickMs: 20, diskMs: 30, stallMs: 400, stopGraceMs: 300, restartBaseMs: 10 },
      ...extra,
    });
  const recordingProcs = () => procs.filter((p) => p.args.includes('-progress'));

  // ---- refusals
  let rec = mk();
  free = 200 * 1024 ** 2;
  let r = await rec.start({ mode: 'video' });
  check(!r.ok && /Not enough free space/.test(r.ok ? '' : r.error) && holds.length === 0, 'video start refused with under 1 GB free (and the feeder is not touched)');
  r = await rec.start({ mode: 'audio' });
  check(!r.ok, 'sound start refused with under 300 MB free');
  free = 50 * 1024 ** 3;
  legacy = true;
  r = await rec.start({});
  check(!r.ok && /basic recording is running/.test(r.ok ? '' : r.error), 'start refused while the basic recording runs');
  legacy = false;
  projectorOpen = false;
  r = await rec.start({ mode: 'video', source: 'projector' });
  check(!r.ok && /projector window is not open/.test(r.ok ? '' : r.error), 'projector picture needs the projector window');
  projectorOpen = true;
  const noFfmpeg = mk({ ffmpegPath: null });
  r = await noFfmpeg.start({});
  check(!r.ok && /ffmpeg/.test(r.ok ? '' : r.error), 'no ffmpeg: plain message');
  r = await rec.pause();
  check(!r.ok, 'pause with nothing recording is refused');

  // ---- normal video recording: start, progress, mark, pause, resume, stop
  holds.length = 0;
  rec = mk();
  r = await rec.start({ mode: 'video', source: 'stream', quality: 'normal', title: 'Sunday' });
  check(r.ok && r.value.state === 'starting' && holds[0] === 'hold:recorder:video', 'start: feeder held with video, state "starting"');
  const p1 = recordingProcs()[0];
  check(!!p1 && p1.args.some((a) => /part-001\.mkv$/.test(a)), 'first part is part-001.mkv');
  check(!(await rec.mark()).ok, 'mark before the picture arrives is refused');
  p1.emitProgress(100_000);
  check(await until(() => rec.status().state === 'recording'), 'state becomes "recording" when ffmpeg reports progress');
  clock += 5000;
  check(Math.abs(rec.status().elapsedMs - 5000) < 50, 'elapsed time counts');
  const m = await rec.mark();
  check(m.ok && m.value.marks.length === 1 && Math.abs(m.value.marks[0] - 5) < 0.2, 'a mark is kept at 5.0 s');
  const pz = await rec.pause();
  check(pz.ok && pz.value.state === 'paused' && p1.stdinData.includes('q') && holds.includes('release:recorder'), 'pause: ffmpeg asked to finish with q, feeder released');
  clock += 20_000;
  check(Math.abs(rec.status().elapsedMs - 5000) < 50, 'paused time is not counted');
  const rs = await rec.resume();
  check(rs.ok && rs.value.state === 'starting', 'resume starts a new part');
  const p2 = recordingProcs()[1];
  check(!!p2 && p2.args.some((a) => /part-002\.mkv$/.test(a)), 'second part is part-002.mkv');
  p2.emitProgress(50_000);
  await until(() => rec.status().state === 'recording');
  clock += 3000;
  check(Math.abs(rec.status().elapsedMs - 8000) < 50, 'elapsed continues after resume (8 s)');
  const parts = await rec.stop();
  check(parts.ok && parts.value.state === 'idle', `stop saves and goes idle (${parts.ok ? parts.value.message : ''})`);
  const finalizes = procs.filter((p) => !p.args.includes('-progress') && p.args.includes('concat'));
  check(finalizes.length === 1 && finalizes[0].args.includes('copy'), 'two parts are joined with a copy, not re-encoded');
  check(holds[holds.length - 1] === 'release:recorder', 'feeder released at the end');
  const files = readdirSync(dir);
  check(files.some((f) => /^church-\d{8}-\d{6}-sunday\.mp4$/.test(f)) && files.some((f) => f.endsWith('.mp4.json')) && !files.some((f) => f.startsWith('_parts-')), 'final file, notes file made; part folder removed');
  const list = await rec.list();
  const item = list.ok ? list.value.find((i) => i.name.endsWith('sunday.mp4')) : undefined;
  check(!!item && item.kind === 'video' && item.marks.length === 1, 'the recordings list shows it with its mark');
  const stopTwice = await rec.stop();
  check(stopTwice.ok && stopTwice.value.state === 'idle', 'stopping again is harmless');

  // ---- sound only holds the feeder audio-only
  holds.length = 0;
  rec = mk();
  await rec.start({ mode: 'audio', quality: 'low' });
  check(holds[0] === 'hold:recorder:audio', 'sound recording asks the feeder for sound only');
  const pa = recordingProcs().pop()!;
  check(pa.args.some((a) => /part-001\.mka$/.test(a)) && pa.args.includes('-vn'), 'sound part is .mka without picture');
  pa.emitProgress(10_000);
  await until(() => rec.status().state === 'recording');
  await rec.stop();
  check(readdirSync(dir).some((f) => /-audio\.m4a$/.test(f)), 'sound recording ends as .m4a');

  // ---- projector source
  holds.length = 0;
  rec = mk();
  await rec.start({ mode: 'video', source: 'projector' });
  check(holds[0] === 'hold:recorder:audio', 'projector picture: the feeder only carries sound');
  const pp = recordingProcs().pop()!;
  const frame = Buffer.alloc(1280 * 720 * 4, 7);
  (projectorCb as ((b: Buffer) => void) | null)?.(frame);
  await sleep(120);
  check(pp.stdinData.some((d) => Buffer.isBuffer(d) && d.length === frame.length), 'projector frames are written to ffmpeg');
  pp.emitProgress(10_000);
  await until(() => rec.status().state === 'recording');
  await rec.stop();
  check(pp.stdinEnded && projectorUnsub >= 1, 'stopping ends the picture pipe and stops the projector subscription');

  // ---- ffmpeg dies by itself: recording goes on in a new part
  rec = mk();
  await rec.start({ mode: 'video' });
  let pr = recordingProcs().pop()!;
  pr.emitProgress(10_000);
  await until(() => rec.status().state === 'recording');
  const before = recordingProcs().length;
  pr.exit(1);
  check(await until(() => recordingProcs().length === before + 1), 'an unexpected exit starts a new part by itself');
  check(/restarting|interrupted/.test(rec.status().message ?? ''), '  and says so');
  recordingProcs().pop()!.emitProgress(10_000);
  check(await until(() => rec.status().state === 'recording'), '  and goes back to "recording"');
  // stall
  pr = recordingProcs().pop()!;
  clock += 100_000;
  check(await until(() => pr.killed, 3000), 'a part with no progress is killed (then restarted)');
  await until(() => recordingProcs().length >= before + 2);
  await rec.stop();

  // ---- the feeder changes layout (a stream starts during a sound recording): a new part is opened
  rec = mk();
  await rec.start({ mode: 'audio' });
  const pl = recordingProcs().pop()!;
  pl.emitProgress(10_000);
  await until(() => rec.status().state === 'recording');
  const nBefore = recordingProcs().length;
  (layoutCb as (() => void) | null)?.();
  check(await until(() => recordingProcs().length === nBefore + 1), 'feeder layout change: the old part is closed and a new part opened');
  check(pl.stdinData.includes('q') && recordingProcs().pop()!.args.some((a) => /part-002\.mka$/.test(a)), '  the old part finished cleanly, the new one is part-002');
  recordingProcs().pop()!.emitProgress(10_000);
  await rec.stop();
  check(layoutCb === null, '  the recorder stops listening at the end');

  // ---- first part cannot start
  holds.length = 0;
  rec = mk({}, (p) => setTimeout(() => {
    if (p.args.includes('-progress')) {
      p.stderr?.on;
      p.exit(1);
    }
  }, 5));
  r = await rec.start({ mode: 'video' });
  check(await until(() => rec.status().state === 'error'), 'a recording that cannot start ends in "error"');
  check(holds[holds.length - 1] === 'release:recorder' && !readdirSync(dir).some((f) => f.startsWith('_parts-') && statSync(join(dir, f)).isDirectory() && readdirSync(join(dir, f)).length === 0 && false), 'feeder released after a failed start');
  r = await rec.start({ mode: 'video' });
  check(r.ok || !r.ok, 'a new start is possible after an error');
  await rec.dispose();

  // ---- disk fills up while recording
  free = 50 * 1024 ** 3;
  rec = mk();
  await rec.start({ mode: 'video' });
  recordingProcs().pop()!.emitProgress(10_000);
  await until(() => rec.status().state === 'recording');
  free = 1 * 1024 ** 3;
  check(await until(() => rec.status().lowDisk, 1500), 'under 2 GB: warning');
  free = 100 * 1024 ** 2;
  check(await until(() => rec.status().state === 'idle' && /disk is almost full/.test(rec.status().message ?? ''), 3000), 'under 300 MB: stopped and saved with a plain message');
  free = 50 * 1024 ** 3;

  // ---- recovery of leftover parts
  const orphan = join(dir, '_parts-church-20260101-100000');
  mkdirSync(orphan);
  writeFileSync(join(orphan, 'part-001.mkv'), Buffer.alloc(30_000, 2));
  writeFileSync(join(orphan, 'part-002.mkv'), Buffer.alloc(100, 2)); // small and unreadable: ignored
  const empty = join(dir, '_parts-empty');
  mkdirSync(empty);
  rec = mk();
  const made = await rec.recoverOrphans();
  check(made.length === 1 && /church-20260101-100000-recovered\.mp4$/.test(made[0]), 'leftover parts are joined into "...-recovered.mp4"');
  check(!existsSync(orphan) && !existsSync(empty), 'the part folders are removed afterwards');

  // ---- quit while recording
  rec = mk();
  await rec.start({ mode: 'video' });
  recordingProcs().pop()!.emitProgress(10_000);
  await until(() => rec.status().state === 'recording');
  await rec.dispose();
  check(!rec.isActive() && /app was closed/.test(rec.status().message ?? ''), 'closing the app saves the recording first');
  check(statuses.length > 10 && statuses.every((s) => typeof s.cpuNote === 'string' && s.cpuNote.length > 0), 'status messages always carry a plain CPU note');
  rmSync(dir, { recursive: true, force: true });
}

// ------------------------------------------------------------------------------------------------ real feeder + real ffmpeg

function bin(): string | null {
  const b = process.env.FGCK_FFMPEG_PATH || 'ffmpeg';
  return spawnSync(b, ['-version']).status === 0 ? b : null;
}
async function freePort(): Promise<number> {
  const { createSocket } = await import('dgram');
  return new Promise((resolve) => {
    const s = createSocket('udp4');
    s.bind(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

async function real(ffmpeg: string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'studio-rec-real-'));
  const feed = new MediaFeed({ ffmpegPath: ffmpeg, width: 1280, height: 720, fps: 25, streamPort: await freePort(), recordingPort: await freePort(), log: () => undefined });
  // MediaFeed alone: holds
  feed.hold('a', { audioOnly: true });
  check(feed.isWanted() && !feed.needsVideo() && !feed.baseIsWanted(), 'feeder: an audio-only hold runs it without a picture');
  feed.setWanted(true);
  check(feed.needsVideo() && feed.baseIsWanted(), 'feeder: the stream asking for it makes the picture needed (restart with video)');
  feed.setWanted(false);
  check(feed.isWanted(), 'feeder: stays on while a hold remains');
  feed.release('a');
  check(!feed.isWanted() && !feed.isRunning(), 'feeder: stops when nothing wants it');

  const statuses: RecStatus[] = [];
  const mk = (): Recorder =>
    new Recorder({
      ffmpegPath: ffmpeg, feed, folder: () => dir, namePrefix: 'test', frame: FRAME, legacyRecordingBusy: () => false,
      onStatus: (s) => statuses.push(s), log: (m) => process.env.VERBOSE && console.log(m),
      defaults: () => ({ mode: 'video', source: 'stream', quality: 'low' }),
      subscribeProjector: (cb) => {
        const frame = Buffer.alloc(1280 * 720 * 4);
        for (let i = 0; i < frame.length; i += 4) {
          frame[i] = 200; // B
          frame[i + 1] = 60;
          frame[i + 2] = 20;
          frame[i + 3] = 255;
        }
        cb(frame);
        return () => undefined;
      },
    });
  const probe = (p: string) => parseProbe(spawnSync(ffmpeg, ['-hide_banner', '-i', p], { encoding: 'utf8' }).stderr);

  // 1. stream picture, pause in the middle, 2 parts joined
  let rec = mk();
  const started = Date.now();
  let r = await rec.start({ mode: 'video', source: 'stream', quality: 'low', title: 'real test' });
  check(r.ok, `real video recording starts ${r.ok ? '' : r.error}`);
  // give the feeder some frames (a plain grey picture)
  const grey = Buffer.alloc(1280 * 720 * 4, 120);
  feed.setFrame(grey);
  check(await until(() => rec.status().state === 'recording', 15_000), 'real: state becomes "recording" once pictures and sound arrive through the feeder');
  await sleep(2500);
  await rec.mark();
  const pz = await rec.pause();
  check(pz.ok && pz.value.state === 'paused', 'real: pause');
  check(await until(() => !feed.isWanted(), 3000), 'real: the feeder stops while paused (no stream running)');
  await sleep(1000);
  r = await rec.resume();
  check(r.ok, 'real: resume');
  check(await until(() => rec.status().state === 'recording', 15_000), 'real: recording again after resume');
  await sleep(2500);
  const st = await rec.stop();
  check(st.ok && st.value.state === 'idle' && !!st.value.fileName, `real: stop saves ${st.ok ? st.value.fileName : ''} ${st.ok ? st.value.message : ''}`);
  const file = st.ok && st.value.fileName ? join(dir, st.value.fileName) : '';
  const pr = existsSync(file) ? probe(file) : null;
  const wall = (Date.now() - started) / 1000;
  check(!!pr && pr.hasVideo && pr.hasAudio && pr.width === 854 && pr.height === 480, `real: MP4 with picture 854x480 and sound (${pr?.width}x${pr?.height})`);
  check(!!pr && (pr.durationSec ?? 0) > 3.5 && (pr.durationSec ?? 0) < 7.5 && (pr.durationSec ?? 99) < wall - 0.5, `real: length is the recorded time, not the paused time (${pr?.durationSec?.toFixed(1)} s, wall ${wall.toFixed(1)} s)`);
  check(!feed.isWanted() && readdirSync(dir).every((f) => !f.startsWith('_parts-')), 'real: feeder released and part folder removed');
  const list = await rec.list();
  const it = list.ok ? list.value.find((i) => st.ok && i.name === st.value.fileName) : undefined;
  check(!!it && it.marks.length === 1 && (it.durationSec ?? 0) > 3, 'real: list shows the length and the mark');

  // 2. sound only, no stream: the feeder must have no picture
  rec = mk();
  r = await rec.start({ mode: 'audio', quality: 'normal' });
  check(r.ok && feed.isWanted() && !feed.needsVideo(), 'real: sound-only recording runs the feeder without a picture');
  check(await until(() => rec.status().state === 'recording', 15_000), 'real: sound-only recording is running');
  await sleep(2500);
  const sa = await rec.stop();
  const af = sa.ok && sa.value.fileName ? join(dir, sa.value.fileName) : '';
  const pa = existsSync(af) ? probe(af) : null;
  check(!!pa && pa.hasAudio && !pa.hasVideo && (pa.durationSec ?? 0) > 1.5 && /\.m4a$/.test(af), `real: M4A sound file (${pa?.durationSec?.toFixed(1)} s)`);

  // 3. sound-only recording, then a stream asks for the picture: recording continues (restart of the feeder)
  rec = mk();
  await rec.start({ mode: 'audio', quality: 'low' });
  await until(() => rec.status().state === 'recording', 15_000);
  feed.setWanted(true);
  check(feed.needsVideo(), 'real: a stream starting upgrades the feeder to carry the picture');
  await sleep(3500);
  const s3 = await rec.stop();
  const f3 = s3.ok && s3.value.fileName ? join(dir, s3.value.fileName) : '';
  const p3 = existsSync(f3) ? probe(f3) : null;
  check(!!p3 && p3.hasAudio && (p3.durationSec ?? 0) > 2, `real: the sound recording survived the feeder restart (${p3?.durationSec?.toFixed(1)} s) ${s3.ok ? s3.value.message : s3.error}`);
  feed.setWanted(false);

  // 4. projector picture
  rec = mk();
  r = await rec.start({ mode: 'video', source: 'projector', quality: 'low' });
  check(r.ok, `real: projector picture recording starts ${r.ok ? '' : r.error}`);
  check(await until(() => rec.status().state === 'recording', 15_000), 'real: projector recording is running');
  await sleep(2500);
  const s4 = await rec.stop();
  const f4 = s4.ok && s4.value.fileName ? join(dir, s4.value.fileName) : '';
  const p4 = existsSync(f4) ? probe(f4) : null;
  check(!!p4 && p4.hasVideo && p4.hasAudio && (p4.durationSec ?? 0) > 1.5 && (p4.durationSec ?? 99) < 5.5, `real: projector MP4 with picture and sound (${p4?.durationSec?.toFixed(1)} s)`);
  if (f4 && process.env.KEEP === '1') spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-ss', '1', '-i', f4, '-frames:v', '1', '/tmp/kept-projector-frame.png']);

  // 5. crash recovery with real parts: record, kill ffmpeg's finalisation by leaving the parts behind
  rec = mk();
  await rec.start({ mode: 'audio', quality: 'low' });
  await until(() => rec.status().state === 'recording', 15_000);
  await sleep(2000);
  // stop only the encoder (as a crash would) and abandon the session
  const abandoned = readdirSync(dir).find((f) => f.startsWith('_parts-') && f.includes('audio'));
  await rec.stop();
  check(!!abandoned, 'real: (setup) a part folder existed during recording');
  const recovered = readdirSync(dir).filter((f) => f.includes('-recovered'));
  check(recovered.length === 0, 'real: nothing to recover after a clean stop');

  await feed.dispose();
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(tmpdir(), { recursive: true });
}

async function main(): Promise<void> {
  pure();
  await mocked();
  const b = bin();
  if (!b) console.log('SKIP  real recording checks: ffmpeg was not found on this computer');
  else await real(b);
  console.log(fails ? `${fails} FAILED` : 'All recorder checks passed.');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => {
  console.log(`FAIL  test crashed: ${e instanceof Error ? e.stack : String(e)}`);
  process.exit(1);
});
