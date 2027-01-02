/** Starts the download of another developer's official installer in the user's own web browser. */
import { shell, type BrowserWindow } from 'electron';
import { APP_PAGES } from '../../shared/ipc';
import { APP_RELEASES, pickAsset, type ReleaseId } from './appRelease';

export async function installApp(id: ReleaseId, _win: BrowserWindow | null): Promise<void> {
  try {
    const res = await fetch(`https://api.github.com/repos/${APP_RELEASES[id].repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15_000),
    });
    const asset = res.ok ? pickAsset(id, await res.json()) : null;
    // The file address downloads straight away; the page is only a fallback.
    await shell.openExternal(process.platform === 'win32' && asset ? asset.url : APP_PAGES[id]);
  } catch {
    await shell.openExternal(APP_PAGES[id]);
  }
}
