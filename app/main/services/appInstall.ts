/** Downloads another developer's official installer, checks it, and runs it after the user agrees. */
import { app, dialog, shell, type BrowserWindow } from 'electron';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { APP_PAGES } from '../../shared/ipc';
import { APP_RELEASES, pickAsset, type ReleaseId } from './appRelease';

let running: AbortController | null = null;

async function ask(message: string, detail: string, yes: string): Promise<boolean> {
  const r = await dialog.showMessageBox({ type: 'question', message, detail, buttons: [yes, 'Cancel'], defaultId: 0, cancelId: 1 });
  return r.response === 0;
}

export async function installApp(id: ReleaseId, win: BrowserWindow | null): Promise<void> {
  if (running) {
    if (await ask('A download is already running.', 'Do you want to stop it?', 'Stop download')) running?.abort();
    return;
  }
  const { name, repo } = APP_RELEASES[id];
  const abort = (running = new AbortController());
  let path = '';
  try {
    if (process.platform !== 'win32') throw new Error('Direct install works on Windows only.');
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' }, signal: abort.signal });
    if (!res.ok) throw new Error(`GitHub did not answer (${res.status}).`);
    const asset = pickAsset(id, await res.json());
    if (!asset) throw new Error('No Windows installer with a checksum was found.');
    const size = `${Math.round(asset.size / 1048576)} MB`;
    if (!(await ask(`Download ${name}?`, `${asset.name} (${size}) from ${repo}. It is made by its own developers. Click the button again to stop the download.`, 'Download'))) return;

    path = join(app.getPath('temp'), asset.name);
    const file = await fetch(asset.url, { signal: abort.signal });
    if (!file.ok || !file.body) throw new Error(`Download failed (${file.status}).`);
    const hash = createHash('sha256');
    let done = 0;
    const count = new Transform({
      transform(chunk: Buffer, _enc, next) {
        hash.update(chunk);
        done += chunk.length;
        if (asset.size) win?.setProgressBar(Math.min(1, done / asset.size));
        next(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(file.body as never), count, createWriteStream(path), { signal: abort.signal });
    if (hash.digest('hex') !== asset.sha256) throw new Error('The file did not match its checksum, so it was deleted.');
    win?.setProgressBar(-1);
    if (!(await ask(`${name} is ready to install.`, 'Do not install during a service.', 'Install now'))) return;
    const failed = await shell.openPath(path);
    if (failed) throw new Error(failed);
    path = ''; // the installer is using it
  } catch (error) {
    if (abort.signal.aborted) return;
    const why = error instanceof Error ? error.message : 'Something went wrong.';
    if (await ask(`Could not install ${name}.`, `${why} Check the internet, or use the official page.`, 'Open official page')) await shell.openExternal(APP_PAGES[id]);
  } finally {
    running = null;
    win?.setProgressBar(-1);
    if (path) await rm(path, { force: true }).catch(() => undefined);
  }
}
