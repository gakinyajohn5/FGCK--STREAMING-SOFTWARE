import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { DOCK_CH, DOCK_IDS, type DockId } from '../shared/docks';

/** One JSON file per dock. A missing or damaged file loads as null so the dock uses its defaults. */
export function initDockIpc(): void {
  const dir = () => join(app.getPath('userData'), 'docks');
  const known = (id: unknown): id is DockId => DOCK_IDS.includes(id as DockId);
  const all = (channel: string, ...args: unknown[]) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(channel, ...args));
  ipcMain.handle(DOCK_CH.load, (_e, id) => {
    if (!known(id)) return null;
    try { return JSON.parse(readFileSync(join(dir(), `${id}.json`), 'utf8')); } catch { return null; }
  });
  ipcMain.handle(DOCK_CH.save, (_e, id, value) => {
    if (!known(id)) return false;
    try {
      mkdirSync(dir(), { recursive: true });
      const file = join(dir(), `${id}.json`);
      writeFileSync(`${file}.tmp`, JSON.stringify(value));
      renameSync(`${file}.tmp`, file);
      return true;
    } catch { return false; }
  });
  ipcMain.on(DOCK_CH.send, (_e, message) => all(DOCK_CH.message, message));
  ipcMain.on(DOCK_CH.videoEnded, () => all(DOCK_CH.videoEnded));
}
