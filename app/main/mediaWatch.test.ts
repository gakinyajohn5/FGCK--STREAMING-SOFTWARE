/**
 * Tests for mediaWatch.ts (AI B). Run: node app/main/run-recorder-tests.mjs mediaWatch
 * Uses the real fs.watch on a temporary folder and real (tiny shell script) "programs".
 */
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, appendFileSync, utimesSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { WatchedMedia } from '../shared/ipc';
import { isLaunchable, isTemporaryName, launchEditor, MediaWatcher, watchKind } from './mediaWatch';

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
    await sleep(15);
  }
  return cond();
}

async function main(): Promise<void> {
  check(watchKind('a.PNG') === 'image' && watchKind('a.mkv') === 'video' && watchKind('a.flac') === 'audio' && watchKind('a.docx') === null && watchKind('noext') === null, 'file kinds come from the extension');
  check(isTemporaryName('.hidden.png') && isTemporaryName('~$x.png') && isTemporaryName('a.png.tmp') && isTemporaryName('pic.png~') && isTemporaryName('x.crdownload') && !isTemporaryName('pic.png'), 'temporary and hidden names are ignored');

  const dir = mkdtempSync(join(tmpdir(), 'studio-media-test-'));
  writeFileSync(join(dir, 'old.png'), Buffer.alloc(100, 1));
  writeFileSync(join(dir, 'notes.txt'), 'x');
  const events: WatchedMedia[] = [];
  const w = new MediaWatcher({ emit: (m) => events.push(m), log: () => undefined, debounceMs: 60, settleMs: 80, maxWaitMs: 3000 });
  check(!w.setFolder(join(dir, 'missing')).ok, 'a missing folder is refused with a message');
  check(w.setFolder(dir).ok, 'a folder can be watched');
  check(w.list().length === 1 && w.list()[0].name === 'old.png' && w.list()[0].kind === 'image', 'the list shows media files only');
  await sleep(300);
  check(events.length === 0, 'files that were already there are not announced again');

  // new file
  writeFileSync(join(dir, 'banner.jpg'), Buffer.alloc(500, 2));
  check(await until(() => events.some((e) => e.name === 'banner.jpg')), 'a new picture is announced');
  const first = events.find((e) => e.name === 'banner.jpg')!;
  check(first.updated === false && first.kind === 'image' && first.url.startsWith('file://') && !first.url.includes('?v=') && first.sizeBytes === 500, '  as new, with a file:// URL');
  // saved again (same file name, new content): announced as updated, URL changes
  await sleep(150);
  writeFileSync(join(dir, 'banner.jpg'), Buffer.alloc(900, 3));
  utimesSync(join(dir, 'banner.jpg'), new Date(), new Date(Date.now() + 5000));
  check(await until(() => events.some((e) => e.name === 'banner.jpg' && e.updated)), 'saving the same file again is announced as updated');
  const upd = events.find((e) => e.name === 'banner.jpg' && e.updated)!;
  check(/\?v=\d+$/.test(upd.url) && upd.sizeBytes === 900 && upd.version > first.version, '  the URL carries a new version so the source reloads');
  // a file still being written is announced once, when it stops growing
  const growing = join(dir, 'sermon.mp4');
  writeFileSync(growing, Buffer.alloc(1000, 4));
  for (let i = 0; i < 5; i++) {
    await sleep(40);
    appendFileSync(growing, Buffer.alloc(1000, 4));
  }
  check(await until(() => events.some((e) => e.name === 'sermon.mp4')), 'a file that is still being copied is announced after it is complete');
  check(events.filter((e) => e.name === 'sermon.mp4').length === 1 && events.find((e) => e.name === 'sermon.mp4')!.sizeBytes === 6000, '  once, with the full size');
  // ignored
  writeFileSync(join(dir, 'doc.txt'), 'hello');
  writeFileSync(join(dir, 'x.png.tmp'), 'tmp');
  writeFileSync(join(dir, '.hidden.png'), Buffer.alloc(50));
  writeFileSync(join(dir, 'empty.png'), '');
  await sleep(500);
  check(!events.some((e) => ['doc.txt', 'x.png.tmp', '.hidden.png', 'empty.png'].includes(e.name)), 'text, temp, hidden and empty files are not announced');
  // audio
  writeFileSync(join(dir, 'song.mp3'), Buffer.alloc(400, 5));
  check(await until(() => events.some((e) => e.name === 'song.mp3' && e.kind === 'audio')), 'sound files are announced too');
  // temp then rename (what editors do)
  writeFileSync(join(dir, 'logo.png.tmp'), Buffer.alloc(300, 6));
  renameSync(join(dir, 'logo.png.tmp'), join(dir, 'logo.png'));
  check(await until(() => events.some((e) => e.name === 'logo.png')), 'write-then-rename (how editors save) is seen');
  // the folder can be switched off
  w.setFolder(null);
  const n = events.length;
  writeFileSync(join(dir, 'late.png'), Buffer.alloc(100, 7));
  await sleep(400);
  check(events.length === n && w.list().length === 0, 'after stopping, nothing is announced');

  // ---- editor watching: a file somewhere else, saved by an outside program
  const other = mkdtempSync(join(tmpdir(), 'studio-edit-test-'));
  const pic = join(other, 'poster.png');
  writeFileSync(pic, Buffer.alloc(200, 1));
  const w2events: WatchedMedia[] = [];
  const w2 = new MediaWatcher({ emit: (m) => w2events.push(m), log: () => undefined, debounceMs: 60, settleMs: 80 });
  check(w2.watchFile(pic), 'a single file can be watched');
  writeFileSync(join(other, 'other.png'), Buffer.alloc(100, 1));
  writeFileSync(pic, Buffer.alloc(260, 2)); // the editor saves
  utimesSync(pic, new Date(), new Date(Date.now() + 3000));
  check(await until(() => w2events.some((e) => e.name === 'poster.png' && e.updated)), 'saving a watched file announces it as updated (the source refreshes)');
  check(!w2events.some((e) => e.name === 'other.png'), '  other files in that folder are not announced');
  writeFileSync(join(other, 'poster.png.new'), Buffer.alloc(10));
  const before = w2events.length;
  writeFileSync(pic, Buffer.alloc(260, 2)); // saved again, identical content and size, same second: not a change
  await sleep(400);
  check(w2events.length <= before + 1, '  a save that changes nothing is not announced twice');
  // save through rename
  writeFileSync(join(other, 'poster.tmp.png'), Buffer.alloc(333, 9));
  renameSync(join(other, 'poster.tmp.png'), pic);
  check(await until(() => w2events.some((e) => e.name === 'poster.png' && e.sizeBytes === 333)), 'a save through a temporary file and a rename is seen');
  w2.unwatchFile(pic);
  const m = w2events.length;
  writeFileSync(pic, Buffer.alloc(444, 1));
  await sleep(400);
  check(w2events.length === m, 'after unwatching, saves are not announced');
  // limit
  const w3 = new MediaWatcher({ emit: () => undefined, log: () => undefined });
  let accepted = 0;
  for (let i = 0; i < 14; i++) {
    const f = join(other, `f${i}.png`);
    writeFileSync(f, 'x');
    if (w3.watchFile(f)) accepted++;
  }
  check(accepted === 10, 'at most 10 files are watched at once');
  w3.dispose();
  w2.dispose();
  w.dispose();

  // ---- launching programs
  const prog = join(other, 'fake-editor.sh');
  const out = join(other, 'argv.txt');
  writeFileSync(prog, `#!/bin/sh\nfor a in "$@"; do echo "[$a]" >> "${out}"; done\n`);
  chmodSync(prog, 0o755);
  const notExec = join(other, 'notexec.sh');
  writeFileSync(notExec, '#!/bin/sh\n');
  check(isLaunchable(prog, 'linux') && !isLaunchable(notExec, 'linux') && !isLaunchable('relative/prog', 'linux') && !isLaunchable('//server/share/p', 'linux') && !isLaunchable(other, 'linux') && !isLaunchable(5, 'linux'), 'only an absolute, executable file can be launched');
  check(isLaunchable('C:\\x\\a.exe', 'win32') === false && !isLaunchable('C:\\Windows\\notepad.bat', 'win32') && !isLaunchable('\\\\srv\\share\\a.exe', 'win32'), 'Windows: .exe on a local drive only (a missing file fails, a share or .bat is refused)');
  const odd = join(other, 'name with spaces & "quotes".png');
  writeFileSync(odd, 'x');
  const r = await launchEditor(prog, odd);
  check(r.ok && r.value.program === 'fake-editor.sh', 'the program starts');
  check(await until(() => { try { return readFileSync(out, 'utf8').length > 0; } catch { return false; } }), '  and gets the file');
  check(readFileSync(out, 'utf8') === `[${odd}]\n`, '  as its one and only argument, with spaces and quotes untouched (no shell)');
  const bad = await launchEditor(join(other, 'gone.sh'), odd);
  check(!bad.ok && /cannot be found any more/.test(bad.ok ? '' : bad.error), 'a program that is gone gives a plain message');
  const nofile = await launchEditor(prog, join(other, 'nothing.png'));
  check(!nofile.ok, 'a missing file is refused');
  // spawn failure
  const boom = await launchEditor(prog, odd, { spawn: (() => { throw new Error('x'); }) as never });
  check(!boom.ok, 'a spawn error is reported, not thrown');

  rmSync(dir, { recursive: true, force: true });
  rmSync(other, { recursive: true, force: true });
  mkdirSync(tmpdir(), { recursive: true });
  console.log(fails ? `${fails} FAILED` : 'All media watcher checks passed.');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => {
  console.log(`FAIL  test crashed: ${e instanceof Error ? e.stack : String(e)}`);
  process.exit(1);
});
