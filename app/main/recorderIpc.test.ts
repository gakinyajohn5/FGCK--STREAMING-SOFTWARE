/**
 * Headless test of the recorder / export / media-folder handlers (AI B). No Electron, no real ffmpeg:
 * the real handler code runs against mocks. Run: node app/main/run-recorder-tests.mjs recorderIpc
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { CH, type ExportProgress, type RecPrefs, type RecStatus, type Reply, type WatchedMedia } from '../shared/ipc';
import type { ProcLike } from './exporter';
import { installRecorder, isInside, sanitizeExport, sanitizeStored, toLocalPath, type StoredPrefs } from './recorderIpc';
import type { RecProc } from './recorder';

let fails = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) fails++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 4000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (cond()) return true;
    await sleep(10);
  }
  return cond();
}

type Who = 'operator' | 'output';
const handlers = new Map<string, (event: { who: Who }, ...args: unknown[]) => unknown>();
const ipcMain = { handle: (channel: string, fn: (event: any, ...args: any[]) => unknown) => void handlers.set(channel, fn) };
async function call<T = unknown>(channel: string, who: Who, ...args: unknown[]): Promise<T | { threw: string }> {
  const fn = handlers.get(channel);
  if (!fn) return { threw: 'no handler' };
  try {
    return (await fn({ who }, ...args)) as T;
  } catch (e) {
    return { threw: e instanceof Error ? e.message : 'error' };
  }
}
const threw = (v: unknown): boolean => typeof v === 'object' && v !== null && 'threw' in v;
const op = <T = unknown>(channel: string, ...args: unknown[]) => call<T>(channel, 'operator', ...args);

/** ffmpeg stand-in for exports: answers the probe with a fake stream list, finishes the encode at once and writes the output file. */
function exportSpawn(log: string[][]) {
  return (_c: string, args: string[]): ProcLike => {
    log.push(args);
    const err: ((c: Buffer) => void)[] = [];
    const close: ((c: number | null) => void)[] = [];
    const isProbe = !args.includes('-progress');
    setTimeout(() => {
      if (isProbe) err.forEach((f) => f(Buffer.from("Input #0, mov,mp4, from 'x':\n  Duration: 00:00:30.00, start: 0\n  Stream #0:0: Video: h264, yuv420p, 1280x720, 25 fps\n  Stream #0:1: Audio: aac, 44100 Hz, stereo\n")));
      else {
        const out = args[args.length - 1];
        try {
          writeFileSync(out, Buffer.alloc(2000, 1));
        } catch {
          // folder missing: the job reports it
        }
      }
      close.forEach((f) => f(isProbe ? 1 : 0));
    }, 10);
    return { stdout: { on: () => undefined }, stderr: { on: (_e: 'data', fn: (c: Buffer) => void) => void err.push(fn) }, on: (e: string, fn: never) => { if (e === 'close') close.push(fn); }, kill: () => true, pid: 1 } as ProcLike;
  };
}

async function main(): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'studio-ipc-test-'));
  const recDir = join(root, 'Recordings');
  const mediaDir = join(root, 'media-in');
  const media = join(root, 'files');
  mkdirSync(media);
  mkdirSync(mediaDir);
  const video = join(media, 'service.mp4');
  const sound = join(media, 'sermon.mp3');
  const pic = join(media, 'logo.png');
  const srt = join(media, 'words.srt');
  const doc = join(media, 'notes.docx');
  for (const f of [video, sound, pic, srt, doc]) writeFileSync(f, Buffer.alloc(300, 1));

  // ---------------------------------------------------------------- pure checks
  check(toLocalPath('file:///tmp/a%20b.png?v=123') === '/tmp/a b.png' && toLocalPath(pathToFileURL('/x/y.mp4').href) === '/x/y.mp4', 'file:// URLs (with ?v=) become local paths');
  check(toLocalPath('file://server/share/a.png') === null && toLocalPath('//server/share/a.png') === null && toLocalPath('relative.png') === null && toLocalPath(5) === null && toLocalPath('') === null, 'network and relative paths are refused');
  check(isInside('/a/b', '/a/b/c.mp4', 'linux') && !isInside('/a/b', '/a/bc/c.mp4', 'linux') && !isInside('/a/b', '/a/b/../x.mp4', 'linux') && isInside('C:\\Rec', 'c:\\rec\\x.mp4', 'win32'), 'inside-folder check: no prefix or .. tricks, Windows is case-insensitive');
  const st = sanitizeStored({ recordingsDir: join(root, 'gone'), mediaDir, editors: { image: '/nope', video: 5 }, defaults: { mode: 'audio', source: 'zzz', quality: 'high' } }, 'linux');
  check(st.recordingsDir === null && st.mediaDir === mediaDir && st.editors.image === null && st.defaults.mode === 'audio' && st.defaults.source === 'stream' && st.defaults.quality === 'high', 'saved choices: folders or programs that are gone are dropped, bad words fall back');
  check(sanitizeStored('garbage').defaults.mode === 'video', 'a damaged choices file gives defaults');

  const bad = (raw: unknown, re: RegExp, what: string) => {
    const r = sanitizeExport(raw);
    check(!r.ok && re.test(r.ok ? '' : r.error), what);
  };
  bad(null, /Nothing/, 'export: nothing');
  bad({ kind: 'format-disk' }, /not known/, 'export: unknown kind');
  bad({ kind: 'preset', preset: 'rm -rf', input: video }, /Choose a format/, 'export: unknown preset');
  bad({ kind: 'preset', preset: 'youtube', input: 'relative.mp4' }, /on this computer/, 'export: relative path');
  bad({ kind: 'preset', preset: 'youtube', input: '//srv/share/a.mp4' }, /on this computer/, 'export: network path');
  bad({ kind: 'preset', preset: 'youtube', input: join(media, 'nothing.mp4') }, /cannot be found/, 'export: missing file');
  bad({ kind: 'preset', preset: 'youtube', input: doc }, /cannot be used/, 'export: not a media file');
  bad({ kind: 'preset', preset: 'youtube', input: sound }, /cannot be used/, 'export: a sound file for a video format');
  bad({ kind: 'preset', preset: 'youtube', input: video, start: -1 }, /not valid/, 'export: negative start');
  bad({ kind: 'preset', preset: 'youtube', input: video, start: 'x' }, /not valid/, 'export: start that is not a number');
  bad({ kind: 'preset', preset: 'youtube', input: video, start: 10, end: 5 }, /after the start/, 'export: end before start');
  bad({ kind: 'trim', input: video, start: 5, end: 5 }, /after the start/, 'trim: empty cut');
  bad({ kind: 'join', items: [{ path: video }] }, /at least two/, 'join: one file');
  bad({ kind: 'join', items: Array.from({ length: 31 }, () => ({ path: video })) }, /At most 30/, 'join: 31 files');
  bad({ kind: 'join', items: [{ path: video }, { path: sound }] }, /File 2/, 'join: a sound file in the list');
  bad({ kind: 'clip', input: video, start: 0, end: 20 * 60, format: 'vertical' }, /15 minutes/, 'clip: longer than 15 minutes');
  bad({ kind: 'clip', input: video, start: 0, end: 10, format: 'vertical', captionsPath: doc }, /\.srt or \.txt/, 'clip: captions must be .srt or .txt');
  bad({ kind: 'startingSoon', minutes: 0 }, /1 to 120/, 'starting soon: 0 minutes');
  bad({ kind: 'startingSoon', minutes: 500 }, /1 to 120/, 'starting soon: 500 minutes');
  bad({ kind: 'startingSoon', minutes: 5, music: video }, /Music/, 'starting soon: a video as music');
  const big = join(media, 'big.srt');
  writeFileSync(big, Buffer.alloc(3 * 1024 * 1024, 65));
  bad({ kind: 'clip', input: video, start: 0, end: 10, format: 'vertical', captionsPath: big }, /empty or too big/, 'clip: captions file over 2 MB');
  const good = sanitizeExport({ kind: 'clip', input: pathToFileURL(video).href, start: 1, end: 10, format: 'vertical', captionsPath: srt, vertical: { mode: 'crop', cropX: 7 }, extra: '--evil' });
  check(good.ok && good.value.req.kind === 'clip' && good.value.req.vertical?.cropX === 1 && !('extra' in good.value.req), 'a good clip is accepted; cropX is clamped; unknown fields are dropped');
  const ss = sanitizeExport({ kind: 'startingSoon', minutes: 9.6, title: "Hello\u0000\n'world'", background: pic, music: sound });
  check(ss.ok && ss.value.req.kind === 'startingSoon' && ss.value.req.minutes === 10 && !/[\u0000\n]/.test(ss.value.req.title ?? ''), 'starting soon: minutes rounded, control characters removed from the title');

  // ---------------------------------------------------------------- handlers
  const sent: { channel: string; payload: unknown }[] = [];
  const logs: string[] = [];
  const exportLog: string[][] = [];
  let storedPrefs: StoredPrefs | null = null;
  const sp = (): StoredPrefs => storedPrefs as unknown as StoredPrefs;
  let dialogResult: { canceled: boolean; filePaths: string[] } = { canceled: true, filePaths: [] };
  let lastDialog: unknown = null;
  const revealed: string[] = [];
  let streamLive = false;
  let projectorOpen = true;
  const holds: string[] = [];
  const recProcs: { args: string[]; exit: (c: number | null) => void; emit: (us: number) => void }[] = [];
  const recSpawn = (_c: string, args: string[]): RecProc => {
    const out: ((c: Buffer) => void)[] = [];
    const close: ((c: number | null) => void)[] = [];
    const isRec = args.includes('-progress');
    const proc = {
      stdin: { writable: true, write: (d: unknown) => { if (d === 'q') setTimeout(() => close.forEach((f) => f(0)), 5); return true; }, end: () => setTimeout(() => close.forEach((f) => f(0)), 5), on: () => undefined },
      stdout: { on: (_e: 'data', fn: (c: Buffer) => void) => void out.push(fn) }, stderr: { on: () => undefined },
      on: (e: string, fn: never) => { if (e === 'close') close.push(fn); }, kill: () => true, pid: 2,
    };
    if (isRec) {
      writeFileSync(args[args.length - 1], Buffer.alloc(30_000, 1));
      recProcs.push({ args, exit: (c) => close.forEach((f) => f(c)), emit: (us) => out.forEach((f) => f(Buffer.from(`out_time_us=${us}\n`))) });
    } else setTimeout(() => { try { writeFileSync(args[args.length - 1], Buffer.alloc(30_000, 1)); } catch { /* ignore */ } close.forEach((f) => f(0)); }, 5);
    return proc as unknown as RecProc;
  };
  const fake = join(root, 'krita.sh');
  const argv = join(root, 'krita-argv.txt');
  writeFileSync(fake, `#!/bin/sh\necho "[$1]" >> "${argv}"\n`);
  chmodSync(fake, 0o755);

  const ctl = installRecorder<string>({
    ipcMain, platform: 'linux',
    dialog: { showOpenDialog: (async (a: unknown, b?: unknown) => { lastDialog = b ?? a; return dialogResult; }) as never },
    shell: { showItemInFolder: (p) => void revealed.push(p) },
    operatorWindow: () => 'operator-window',
    fromOperator: (e) => (e as { who: Who }).who === 'operator',
    send: (channel, payload) => void sent.push({ channel, payload }),
    ffmpegPath: 'ffmpeg',
    feed: { hold: (k, o) => void holds.push(`hold:${o?.audioOnly ? 'audio' : 'video'}`), release: () => void holds.push('release'), recorderInputArgs: () => ['-i', 'x'] },
    namePrefix: 'church', defaultRecordingsDir: recDir, frame: { width: 1280, height: 720, fps: 25 },
    legacyRecordingBusy: () => false, streamLive: () => streamLive,
    subscribeProjector: () => (projectorOpen ? () => undefined : null),
    loadPrefs: () => storedPrefs, savePrefs: (p) => void (storedPrefs = structuredClone(p)),
    log: (m) => void logs.push(m),
    spawn: recSpawn, exportSpawn: exportSpawn(exportLog), freeBytes: () => 100 * 1024 ** 3, tempRoot: root,
    watchDeps: { debounceMs: 40, settleMs: 60 },
    recorderTiming: { tickMs: 1000, diskMs: 60_000, stallMs: 60_000, stopGraceMs: 300 },
  });
  await ctl.start();

  // every channel: operator only
  const channels = [CH.recStart, CH.recStop, CH.recPause, CH.recResume, CH.recMark, CH.recStatus, CH.listRecordings, CH.exportFile, CH.exportCancel, CH.pickFolder, CH.getRecPrefs, CH.setRecPrefs, CH.pickEditorProgram, CH.openInEditor, CH.revealFile, CH.listWatchedMedia];
  const results = await Promise.all(channels.map((c) => call(c, 'output', {})));
  check(results.every(threw) && results.every((r) => (r as { threw: string }).threw === 'Not allowed'), 'all 16 handlers refuse any window that is not the operator window');
  check(channels.every((c) => handlers.has(c)), 'all handlers are registered');

  // prefs
  let prefs = (await op<RecPrefs>(CH.getRecPrefs)) as RecPrefs;
  check(prefs.recordingsDir === recDir && prefs.exportsDir === join(recDir, 'exports') && prefs.mediaDir === null && prefs.editors.image === null, 'prefs start with the default folder');
  prefs = (await op<RecPrefs>(CH.setRecPrefs, { defaults: { quality: 'high', mode: 'bogus' }, mediaDir: '/etc', editors: { image: '/bin/sh' } })) as RecPrefs;
  check(prefs.defaults.quality === 'high' && prefs.defaults.mode === 'video' && prefs.mediaDir === null && prefs.editors.image === null, 'the window cannot set a folder or a program (only forget them); bad words are ignored');
  check(storedPrefs !== null && sp().defaults.quality === 'high', 'changes are saved');

  // folders
  let r = (await op<Reply<string>>(CH.pickFolder, 'weird')) as Reply<string>;
  check(!r.ok, 'unknown folder purpose refused');
  dialogResult = { canceled: true, filePaths: [] };
  r = (await op<Reply<string>>(CH.pickFolder, 'media')) as Reply<string>;
  check(!r.ok && /No folder/.test(r.ok ? '' : r.error), 'cancel in the folder window: nothing changes');
  dialogResult = { canceled: false, filePaths: ['//server/share/media'] };
  r = (await op<Reply<string>>(CH.pickFolder, 'media')) as Reply<string>;
  check(!r.ok && /not a network/.test(r.ok ? '' : r.error), 'a network folder is refused');
  dialogResult = { canceled: false, filePaths: [video] };
  r = (await op<Reply<string>>(CH.pickFolder, 'media')) as Reply<string>;
  check(!r.ok && /not a folder/.test(r.ok ? '' : r.error), 'a file is not a folder');
  check(JSON.stringify((lastDialog as { properties: string[] }).properties) === '["openDirectory","createDirectory"]', 'the folder window is opened for folders');
  dialogResult = { canceled: false, filePaths: [mediaDir] };
  r = (await op<Reply<string>>(CH.pickFolder, 'media')) as Reply<string>;
  check(r.ok && r.value === mediaDir && ctl.mediaDir() === mediaDir && sp().mediaDir === mediaDir, 'a media folder is chosen, watched and saved');
  // watched folder: new file -> media:added to the operator, and listed
  sent.length = 0;
  writeFileSync(join(mediaDir, 'welcome.png'), Buffer.alloc(300, 3));
  check(await until(() => sent.some((s) => s.channel === CH.mediaAdded)), 'a file dropped into the media folder reaches the operator as media:added');
  const added = sent.find((s) => s.channel === CH.mediaAdded)!.payload as WatchedMedia;
  check(added.name === 'welcome.png' && added.kind === 'image' && added.updated === false, '  with name, kind and updated:false');
  const lw = (await op<Reply<WatchedMedia[]>>(CH.listWatchedMedia)) as Reply<WatchedMedia[]>;
  check(lw.ok && lw.value.length === 1 && lw.value[0].name === 'welcome.png', 'the watched list shows it');
  prefs = (await op<RecPrefs>(CH.setRecPrefs, { mediaDir: null })) as RecPrefs;
  check(prefs.mediaDir === null && ctl.watcher.folder() === null, 'the media folder can be forgotten');
  const newRec = join(root, 'MyRecs');
  mkdirSync(newRec);
  dialogResult = { canceled: false, filePaths: [newRec] };
  r = (await op<Reply<string>>(CH.pickFolder, 'recordings')) as Reply<string>;
  check(r.ok && ctl.recordingsDir() === newRec, 'the recordings folder is changed');

  // recording through IPC
  const rs = (await op<Reply<RecStatus>>(CH.recStart, { mode: 'audio', quality: 'low', title: 'Prayer' })) as Reply<RecStatus>;
  check(rs.ok && rs.value.state === 'starting' && rs.value.folder === newRec && holds[0] === 'hold:audio', 'recStart works and uses the chosen folder');
  check(ctl.isRecording() && sp().defaults.mode === 'audio', '  the last choice is remembered');
  dialogResult = { canceled: false, filePaths: [mediaDir] };
  r = (await op<Reply<string>>(CH.pickFolder, 'recordings')) as Reply<string>;
  check(!r.ok && /Stop the recording/.test(r.ok ? '' : r.error), 'the recordings folder cannot change during a recording');
  const rs2 = (await op<Reply<RecStatus>>(CH.recStart, {})) as Reply<RecStatus>;
  check(!rs2.ok, 'a second start is refused');
  recProcs[recProcs.length - 1].emit(10_000);
  await until(() => ((handlers.get(CH.recStatus)!({ who: 'operator' }) as RecStatus).state === 'recording'));
  check(sent.some((s) => s.channel === CH.recStatusEvent && (s.payload as RecStatus).state === 'recording'), 'status changes are pushed to the operator');
  const stop = (await op<Reply<RecStatus>>(CH.recStop)) as Reply<RecStatus>;
  check(stop.ok && stop.value.state === 'idle' && /Saved/.test(stop.value.message ?? ''), 'recStop saves');
  const list = (await op<Reply<{ name: string }[]>>(CH.listRecordings)) as Reply<{ name: string }[]>;
  check(list.ok && list.value.some((i) => /prayer-audio\.m4a$/.test(i.name)), 'the recording is listed');

  // exports through IPC: output only in <folder>/exports
  const progress: ExportProgress[] = [];
  const stopWatching = setInterval(() => sent.filter((s) => s.channel === CH.exportProgress).forEach((s) => progress.push(s.payload as ExportProgress)), 5);
  streamLive = true;
  const ex = (await op<Reply<{ id: string }>>(CH.exportFile, { kind: 'preset', preset: 'whatsapp', input: video, cleanup: { normalize: true } })) as Reply<{ id: string }>;
  check(ex.ok && /^job/.test(ex.ok ? ex.value.id : ''), 'a valid export starts and returns a job id');
  check(await until(() => sent.some((s) => s.channel === CH.exportProgress && (s.payload as ExportProgress).state === 'done')), 'its progress arrives and ends in "done"');
  clearInterval(stopWatching);
  const done = sent.filter((s) => s.channel === CH.exportProgress).map((s) => s.payload as ExportProgress).find((p) => p.state === 'done')!;
  check(!!done.outputPath && isInside(join(newRec, 'exports'), done.outputPath, 'linux') && existsSync(done.outputPath), 'the result is inside the exports folder');
  const enc = exportLog.find((a) => a.includes('-progress'))!;
  check(enc.includes('-threads') && enc[enc.indexOf('-threads') + 1] === '2', 'while the stream is live the export is limited to 2 threads');
  check(enc[enc.indexOf('-i') + 1] === video, 'the input is the chosen file, passed as one argument');
  const refused = (await op<Reply<{ id: string }>>(CH.exportFile, { kind: 'preset', preset: 'youtube', input: '/etc/passwd' })) as Reply<{ id: string }>;
  check(!refused.ok, 'an export of a non-media file is refused');
  check((await op<boolean>(CH.exportCancel, 'job-does-not-exist')) === false && (await op<boolean>(CH.exportCancel, 5)) === false, 'cancel with an unknown id does nothing');

  // editors
  let e = (await op<Reply<{ program: string }>>(CH.openInEditor, pic)) as Reply<{ program: string }>;
  check(!e.ok && /Choose a picture program in Settings/.test(e.ok ? '' : e.error), 'Edit in...: asks for a program first');
  dialogResult = { canceled: false, filePaths: [join(root, 'notexe.sh')] };
  writeFileSync(join(root, 'notexe.sh'), '#!/bin/sh');
  let pe = (await op<Reply<string>>(CH.pickEditorProgram, 'image')) as Reply<string>;
  check(!pe.ok && /not a program/.test(pe.ok ? '' : pe.error), 'a file that is not a program is refused');
  pe = (await op<Reply<string>>(CH.pickEditorProgram, 'audio')) as Reply<string>;
  check(!pe.ok, 'programs are chosen for pictures or videos only');
  dialogResult = { canceled: false, filePaths: [fake] };
  pe = (await op<Reply<string>>(CH.pickEditorProgram, 'image')) as Reply<string>;
  check(pe.ok && sp().editors.image === fake, 'a program is chosen and saved');
  e = (await op<Reply<{ program: string }>>(CH.openInEditor, pathToFileURL(pic).href + '?v=99')) as Reply<{ program: string }>;
  check(e.ok && e.value.program === 'krita.sh', 'Edit in...: launches the program (a file:// URL with ?v= is fine)');
  check(await until(() => existsSync(argv) && readFileSync(argv, 'utf8') === `[${pic}]\n`), '  the program got the picture file');
  sent.length = 0;
  await sleep(100);
  writeFileSync(pic, Buffer.alloc(777, 8)); // the editor "saves"
  check(await until(() => sent.some((s) => s.channel === CH.mediaAdded && (s.payload as WatchedMedia).updated)), '  saving the file in the program refreshes the source (media:added, updated:true)');
  e = (await op<Reply<{ program: string }>>(CH.openInEditor, video)) as Reply<{ program: string }>;
  check(!e.ok && /Choose a video program/.test(e.ok ? '' : e.error), 'a video needs its own program');
  e = (await op<Reply<{ program: string }>>(CH.openInEditor, sound)) as Reply<{ program: string }>;
  check(!e.ok && /Only pictures and videos/.test(e.ok ? '' : e.error), 'sound files are not opened');
  e = (await op<Reply<{ program: string }>>(CH.openInEditor, 'file://server/share/a.png')) as Reply<{ program: string }>;
  check(!e.ok, 'a network file is not opened');
  e = (await op<Reply<{ program: string }>>(CH.openInEditor, '/etc/passwd')) as Reply<{ program: string }>;
  check(!e.ok && /Only pictures/.test(e.ok ? '' : e.error), 'a random system file is not opened');
  prefs = (await op<RecPrefs>(CH.setRecPrefs, { editors: { image: null } })) as RecPrefs;
  check(prefs.editors.image === null && sp().editors.image === null, 'a program choice can be forgotten');

  // reveal
  const inside = list.ok ? join(newRec, list.value[0].name) : '';
  check((await op<boolean>(CH.revealFile, inside)) === true && revealed[0] === inside, 'reveal: a recording is shown in the folder window');
  check((await op<boolean>(CH.revealFile, '/etc/passwd')) === false && (await op<boolean>(CH.revealFile, join(newRec, '..', 'files', 'service.mp4'))) === false && revealed.length === 1, 'reveal: files outside our folders are refused');

  // recovery at start
  const orphan = join(newRec, '_parts-church-20260101-000000-audio');
  mkdirSync(orphan);
  writeFileSync(join(orphan, 'part-001.mka'), Buffer.alloc(40_000, 1));
  await ctl.start();
  check(existsSync(newRec) && !existsSync(orphan), 'at start-up leftover recording parts are recovered');

  await ctl.dispose();
  check(!logs.join('\n').match(/streamKey|stream key|rtmp|key=/i), 'nothing about stream keys reached the log');
  check(!JSON.stringify(sent).match(/rtmp|streamKey/i), 'nothing about stream keys was sent to the window');
  rmSync(root, { recursive: true, force: true });
  console.log(fails ? `${fails} FAILED` : 'All recorder IPC checks passed.');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => {
  console.log(`FAIL  test crashed: ${e instanceof Error ? e.stack : String(e)}`);
  process.exit(1);
});
