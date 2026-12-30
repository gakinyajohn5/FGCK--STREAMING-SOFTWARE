import { dialog, type BrowserWindow } from 'electron';
import { STINGER_CH, type StingerCue } from '../shared/stingers';
import { StingerStore } from './stingers';

type Handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>) => void;

export function installStingers(o: { handle: Handle; dir: string; outputs: () => Array<BrowserWindow | null> }): void {
  const store = new StingerStore(o.dir);
  o.handle(STINGER_CH.list, () => store.list());
  o.handle(STINGER_CH.import, async () => {
    // The path comes from the file window only, never from a page.
    const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'WebM', extensions: ['webm'] }] });
    const error = r.canceled || !r.filePaths[0] ? null : store.import(r.filePaths[0]);
    return { items: store.list(), ...(error ? { error } : {}) };
  });
  o.handle(STINGER_CH.update, (id: unknown, change: unknown) => store.update(id, change));
  o.handle(STINGER_CH.remove, (id: unknown) => store.remove(id));
  o.handle(STINGER_CH.cue, (cue: StingerCue) => {
    const safe = cue && typeof cue.url === 'string' && store.list().some((s) => s.url === cue.url) ? { url: cue.url, volume: Number(cue.volume) || 0 } : null;
    for (const w of o.outputs()) if (w && !w.isDestroyed()) w.webContents.send(STINGER_CH.cue, safe);
  });
}
