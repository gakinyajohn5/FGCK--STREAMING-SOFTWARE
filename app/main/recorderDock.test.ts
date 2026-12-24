/**
 * DOM test of the Recorder dock (AI B) with jsdom and a fake window.studioApi. Run: node app/main/run-recorder-tests.mjs recorderDock
 * (needs the dev dependency jsdom; the test says so and skips when it is missing)
 */
let fails = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) fails++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  let JSDOM: typeof import('jsdom').JSDOM;
  try {
    const { createRequire } = await import('module');
    JSDOM = (createRequire(`${process.cwd()}/package.json`)('jsdom') as typeof import('jsdom')).JSDOM;
  } catch (e) {
    console.log(`SKIP  jsdom could not be loaded (npm i -D jsdom): ${e instanceof Error ? e.message.slice(0, 120) : ''}`);
    process.exit(0);
  }
  const dom = new JSDOM('<!doctype html><body><div id="toast"></div></body>', { url: 'http://localhost/', pretendToBeVisual: true });
  const g = globalThis as Record<string, unknown>;
  for (const k of ['window', 'document', 'HTMLElement', 'MouseEvent', 'CustomEvent', 'Node']) g[k] = (dom.window as unknown as Record<string, unknown>)[k];
  // jsdom has no <dialog>.showModal: give it one
  (dom.window.HTMLDialogElement.prototype as unknown as { showModal: () => void }).showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  (dom.window.HTMLDialogElement.prototype as unknown as { close: () => void }).close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };

  const calls: { fn: string; arg: unknown }[] = [];
  let onStatus: (s: unknown) => void = () => undefined;
  let onProgress: (p: unknown) => void = () => undefined;
  let onMedia: (m: unknown) => void = () => undefined;
  const status = (over: Record<string, unknown> = {}) => ({ state: 'idle', mode: 'video', source: 'stream', quality: 'normal', elapsedMs: 0, fileName: null, folder: 'C:\\Rec', freeBytes: 20 * 1024 ** 3, lowDisk: false, marks: [], message: null, cpuNote: 'Medium: test note', ...over });
  const rec = { name: 'church-1.mp4', path: 'C:\\Rec\\church-1.mp4', kind: 'video', sizeBytes: 5_000_000, modifiedMs: 1, durationSec: 3725, marks: [60, 125.5] };
  const rec2 = { name: 'church-2-audio.m4a', path: 'C:\\Rec\\church-2-audio.m4a', kind: 'audio', sizeBytes: 900_000, modifiedMs: 0, durationSec: 600, marks: [] };
  const rpc = (fn: string, value: unknown = { ok: true, value: status() }) => async (arg?: unknown) => { calls.push({ fn, arg }); return value; };
  (dom.window as unknown as Record<string, unknown>).studioApi = {
    recStart: rpc('recStart'), recStop: rpc('recStop'), recPause: rpc('recPause'), recResume: rpc('recResume'), recMark: rpc('recMark'),
    recStatus: async () => status(), onRecStatus: (cb: (s: unknown) => void) => { onStatus = cb; return () => undefined; },
    listRecordings: async () => ({ ok: true, value: [rec, rec2] }),
    exportFile: rpc('exportFile', { ok: true, value: { id: 'job1' } }), cancelExport: rpc('cancelExport', true),
    onExportProgress: (cb: (p: unknown) => void) => { onProgress = cb; return () => undefined; },
    pickFolder: rpc('pickFolder', { ok: true, value: 'D:\\X' }),
    getRecPrefs: async () => ({ recordingsDir: 'C:\\Rec', exportsDir: 'C:\\Rec\\exports', mediaDir: null, editors: { image: null, video: null }, defaults: { mode: 'video', source: 'stream', quality: 'low' } }),
    setRecPrefs: async (u: unknown) => { calls.push({ fn: 'setRecPrefs', arg: u }); return { recordingsDir: 'C:\\Rec', exportsDir: 'x', mediaDir: null, editors: { image: null, video: null }, defaults: { mode: 'video', source: 'stream', quality: 'low' } }; },
    pickEditorProgram: rpc('pickEditorProgram', { ok: true, value: 'C:\\krita.exe' }),
    openInEditor: async (p: string) => { calls.push({ fn: 'openInEditor', arg: p }); return p.includes('bad') ? { ok: false, error: 'Choose a picture program in Settings first' } : { ok: true, value: { program: 'krita.exe' } }; },
    revealFile: async (p: string) => { calls.push({ fn: 'revealFile', arg: p }); return true; },
    listWatchedMedia: async () => ({ ok: true, value: [] }), onMediaAdded: (cb: (m: unknown) => void) => { onMedia = cb; return () => undefined; },
    pickMedia: async (kind: string) => ({ ok: true, value: kind === 'audio' ? [{ url: 'file:///C:/m/song.mp3', kind: 'audio', name: 'song.mp3' }] : [{ url: 'file:///C:/m/intro.png', kind: 'image', name: 'intro.png' }, { url: 'file:///C:/m/talk.mp4', kind: 'video', name: 'talk.mp4' }] }),
    send: () => undefined,
  };

  const { initActs } = await import('../renderer/operator/core/acts');
  const dock = await import('../renderer/operator/docks/recorder');
  check(dock.parseTime('90') === 90 && dock.parseTime('1:30') === 90 && dock.parseTime('1:02:03') === 3723 && dock.parseTime('1:30.5') === 90.5 && dock.parseTime('1,5') === 1.5 && dock.parseTime('') === null && dock.parseTime('a') === null && dock.parseTime('1:2:3:4') === null && dock.parseTime('-5') === null, 'times: 90, 1:30, 1:02:03 are understood; nonsense is not');
  check(dock.clock(3725) === '1:02:05' && dock.clock(65) === '1:05' && dock.clock(null) === '–' && dock.clock(-1) === '–', 'clock text');
  initActs();
  dock.initRecorder();
  const click = (sel: string, extra?: (el: HTMLElement) => void): void => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`no element ${sel}`);
    extra?.(el);
    el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
  };
  const opener = document.createElement('button');
  opener.dataset.act = 'recorder-open';
  document.body.append(opener);
  opener.click();
  await sleep(50);
  const dlg = document.getElementById('recorderDialog') as HTMLDialogElement;
  check(!!dlg && dlg.hasAttribute('open'), 'the button opens the dialog');
  check((document.querySelector('#rcQuality') as HTMLSelectElement).value === 'low', 'the saved quality choice is shown');
  check((document.querySelector('#rcPause') as HTMLButtonElement).disabled && (document.querySelector('#rcStop') as HTMLButtonElement).disabled && !(document.querySelector('#rcStart') as HTMLButtonElement).disabled, 'idle: only Start is available');
  check(document.querySelector('#rcCpu')!.textContent === 'Medium: test note' && /20\.0 GB/.test(document.querySelector('#rcDisk')!.textContent ?? ''), 'the CPU note and free space are shown');
  check(document.querySelectorAll('#rcList li').length === 2 && /1:02:05/.test(document.querySelector('#rcList')!.textContent ?? ''), 'recordings are listed with their length');

  // start sound only
  (document.querySelector('input[name="rcMode"][value="audio"]') as HTMLInputElement).checked = true;
  (document.querySelector('#rcTitle') as HTMLInputElement).value = 'Sermon';
  click('#rcStart');
  await sleep(20);
  const start = calls.find((c) => c.fn === 'recStart')!.arg as Record<string, unknown>;
  check(start.mode === 'audio' && start.quality === 'low' && start.title === 'Sermon', 'Start sends mode, quality and name');
  onStatus(status({ state: 'recording', elapsedMs: 65_000, marks: [30], message: 'Hello', lowDisk: true, freeBytes: 1.5 * 1024 ** 3 }));
  check(document.querySelector('#rcClock')!.textContent === '1:05' && document.querySelector('#rcState')!.textContent === 'Recording', 'status updates the clock and state');
  check(!(document.querySelector('#rcPause') as HTMLButtonElement).disabled && !(document.querySelector('#rcMark') as HTMLButtonElement).disabled && (document.querySelector('#rcStart') as HTMLButtonElement).hasAttribute('disabled') && (document.querySelector('input[name="rcMode"]') as HTMLInputElement).disabled, 'recording: pause, mark, stop on; start and the choices locked');
  check(document.querySelector('#rcDisk')!.className.includes('rc-warn') && /0:30/.test(document.querySelector('#rcDisk')!.textContent ?? ''), 'low disk is shown as a warning, with the marks');
  click('#rcMark');
  click('#rcPause');
  onStatus(status({ state: 'paused' }));
  check(!(document.querySelector('#rcResume') as HTMLButtonElement).disabled && (document.querySelector('#rcPause') as HTMLButtonElement).disabled, 'paused: Resume is available');
  click('#rcResume');
  click('#rcStop');
  await sleep(20);
  check(['recMark', 'recPause', 'recResume', 'recStop'].every((f) => calls.some((c) => c.fn === f)), 'Mark, Pause, Resume and Stop call the app');
  onStatus(status({ state: 'idle' }));

  // choose the recording, make a WhatsApp file with a cut
  click('[data-act="rec-use"][data-i="0"]');
  check(/church-1\.mp4/.test(document.querySelector('#rcChosen')!.textContent ?? '') && document.querySelectorAll('#rcMarks button').length === 2, 'choosing a recording shows its marks');
  click('[data-act="rec-mark-use"][data-i="0"]');
  check((document.querySelector('#rcFrom') as HTMLInputElement).value === '1:00' && (document.querySelector('#rcTo') as HTMLInputElement).value === '2:05', 'a mark fills the start, the next mark the end');
  (document.querySelector('#rcPreset') as HTMLSelectElement).value = 'whatsapp';
  (document.querySelector('#rcNorm') as HTMLInputElement).checked = true;
  click('#rcGo');
  await sleep(20);
  let ex = calls.filter((c) => c.fn === 'exportFile').pop()!.arg as Record<string, unknown>;
  check(ex.kind === 'preset' && ex.preset === 'whatsapp' && ex.input === rec.path && ex.start === 60 && ex.end === 125 && (ex.cleanup as Record<string, boolean>).normalize === true, 'WhatsApp export request: file, cut times, clean-up');
  // clip
  const action = document.querySelector('#rcAction') as HTMLSelectElement;
  action.value = 'clip';
  action.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  (document.querySelector('#rcFrom') as HTMLInputElement).value = '0:10';
  (document.querySelector('#rcTo') as HTMLInputElement).value = '';
  click('#rcGo');
  check(/Type where it ends/.test(document.getElementById('toast')?.textContent ?? '') || calls.filter((c) => c.fn === 'exportFile').length === 1, 'a clip without an end is refused with a plain message (not sent)');
  (document.querySelector('#rcTo') as HTMLInputElement).value = '0:40';
  click('#rcGo');
  await sleep(20);
  ex = calls.filter((c) => c.fn === 'exportFile').pop()!.arg as Record<string, unknown>;
  check(ex.kind === 'clip' && ex.start === 10 && ex.end === 40 && ex.format === 'vertical', 'clip request: vertical by default');
  (document.querySelector('#rcFrom') as HTMLInputElement).value = 'abc';
  const n = calls.filter((c) => c.fn === 'exportFile').length;
  click('#rcGo');
  await sleep(20);
  check(calls.filter((c) => c.fn === 'exportFile').length === n, 'a time that is not a time is refused before sending');
  // sound file for video format
  click('[data-act="rec-use"][data-i="1"]');
  action.value = 'preset';
  action.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  (document.querySelector('#rcFrom') as HTMLInputElement).value = '';
  (document.querySelector('#rcPreset') as HTMLSelectElement).value = 'youtube';
  const n2 = calls.filter((c) => c.fn === 'exportFile').length;
  click('#rcGo');
  await sleep(20);
  check(calls.filter((c) => c.fn === 'exportFile').length === n2, 'a sound file cannot be sent as video: refused with a message');
  (document.querySelector('#rcPreset') as HTMLSelectElement).value = 'mp3';
  click('#rcGo');
  await sleep(20);
  ex = calls.filter((c) => c.fn === 'exportFile').pop()!.arg as Record<string, unknown>;
  check(ex.preset === 'mp3' && ex.input === rec2.path, 'a sound file can be exported as MP3');
  // join
  action.value = 'join';
  action.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  click('#rcGo');
  await sleep(10);
  check(calls.filter((c) => c.fn === 'exportFile').pop()!.arg === ex, 'join with no files is refused');
  click('[data-act="rec-join-add"]');
  await sleep(30);
  check(document.querySelectorAll('#rcJoinList li').length === 2, 'files are added to the join list');
  click('[data-act="rec-join-up"][data-i="1"]');
  click('#rcGo');
  await sleep(20);
  const j = calls.filter((c) => c.fn === 'exportFile').pop()!.arg as { kind: string; items: { path: string }[] };
  check(j.kind === 'join' && j.items.length === 2 && j.items[0].path === 'file:///C:/m/talk.mp4', 'join: order can be changed, files are sent');
  // starting soon
  action.value = 'soon';
  action.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  click('[data-act="rec-pick-music"]');
  await sleep(30);
  (document.querySelector('#rcMinutes') as HTMLInputElement).value = '15';
  click('#rcGo');
  await sleep(20);
  const soon = calls.filter((c) => c.fn === 'exportFile').pop()!.arg as Record<string, unknown>;
  check(soon.kind === 'startingSoon' && soon.minutes === 15 && soon.music === 'file:///C:/m/song.mp3' && soon.title === 'Service starts in', 'starting soon: minutes, title, music');
  (document.querySelector('#rcMinutes') as HTMLInputElement).value = '0';
  const n3 = calls.filter((c) => c.fn === 'exportFile').length;
  click('#rcGo');
  await sleep(10);
  check(calls.filter((c) => c.fn === 'exportFile').length === n3, 'starting soon with 0 minutes is refused');

  // progress + cancel + done
  onProgress({ id: 'job1', state: 'running', percent: 42, step: 'Making the video', label: 'WhatsApp: church-1' });
  check(/42%/.test(document.querySelector('#rcJobs')!.textContent ?? '') && !!document.querySelector('#rcJobs progress'), 'a progress bar shows the percent and step');
  click('[data-act="rec-job-cancel"]');
  check(calls.some((c) => c.fn === 'cancelExport' && c.arg === 'job1'), 'Cancel is sent for that job');
  onProgress({ id: 'job1', state: 'done', percent: 100, step: 'Done', label: 'WhatsApp: church-1', outputName: 'church-1-whatsapp.mp4', outputPath: 'C:\\Rec\\exports\\church-1-whatsapp.mp4' });
  click('[data-act="rec-job-reveal"]');
  check(/church-1-whatsapp\.mp4/.test(document.querySelector('#rcJobs')!.textContent ?? '') && calls.some((c) => c.fn === 'revealFile' && c.arg === 'C:\\Rec\\exports\\church-1-whatsapp.mp4'), 'a finished job shows the file and can show it in the folder');
  onProgress({ id: 'job2', state: 'error', percent: 0, step: 'Could not finish', label: 'Cut', error: 'This file could not be read.' });
  check(/could not be read/.test(document.querySelector('#rcJobs')!.textContent ?? ''), 'an error is shown in plain words');

  // settings
  click('[data-act="rec-pick-recdir"]');
  await sleep(20);
  check(calls.some((c) => c.fn === 'pickFolder' && c.arg === 'recordings'), 'Change recordings folder opens the folder window');
  click('[data-act="rec-pick-edimg"]');
  click('[data-act="rec-forget-edvid"]');
  click('[data-act="rec-forget-mediadir"]');
  await sleep(20);
  check(calls.some((c) => c.fn === 'pickEditorProgram' && c.arg === 'image') && calls.filter((c) => c.fn === 'setRecPrefs').length === 2, 'program and media-folder choices can be changed and forgotten');
  // edit-in action for the source menu + media events
  const edit = document.createElement('button');
  edit.dataset.act = 'edit-in-program';
  edit.dataset.url = 'file:///C:/m/poster.png';
  document.body.append(edit);
  edit.click();
  await sleep(20);
  check(calls.some((c) => c.fn === 'openInEditor' && c.arg === 'file:///C:/m/poster.png'), 'data-act="edit-in-program" opens the file in the program');
  edit.dataset.url = 'file:///C:/m/bad.png';
  edit.click();
  await sleep(20);
  const seen: string[] = [];
  document.addEventListener('studio:media-added', (e) => seen.push(`added:${(e as CustomEvent).detail.name}`));
  document.addEventListener('studio:media-updated', (e) => seen.push(`updated:${(e as CustomEvent).detail.url}`));
  onMedia({ name: 'new.png', kind: 'image', path: 'C:\\m\\new.png', url: 'file:///C:/m/new.png', sizeBytes: 5, updated: false, version: 1 });
  onMedia({ name: 'poster.png', kind: 'image', path: 'C:\\m\\poster.png', url: 'file:///C:/m/poster.png?v=9', sizeBytes: 5, updated: true, version: 9 });
  check(seen.join('|') === 'added:new.png|updated:file:///C:/m/poster.png?v=9', 'new and changed media files become document events for the library and the sources');
  console.log(fails ? `${fails} FAILED` : 'All recorder dock checks passed.');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => {
  console.log(`FAIL  test crashed: ${e instanceof Error ? e.stack : String(e)}`);
  process.exit(1);
});
