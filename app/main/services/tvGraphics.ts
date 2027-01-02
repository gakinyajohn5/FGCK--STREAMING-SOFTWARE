import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, screen } from 'electron';
import { DOCK_CH } from '../../shared/docks';
import { createTvServer } from './tvGraphicsServer';

export function installTvGraphics() {
  const root = app.isPackaged ? join(process.resourcesPath, 'tv-graphics') : join(__dirname, '..', '..', 'app', 'resources', 'tv-graphics');
  const tv = createTvServer(root, join(app.getPath('userData'), 'docks', 'tvGraphics.json'));
  let panel: BrowserWindow | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  // Output windows opened later get nothing replayed, so repeat the address while something is on.
  const tell = (url: string) => BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(DOCK_CH.message, { dock: 'tvGraphics', target: 'both', data: { url } }));
  const run = async (cmd: unknown, patch: unknown) => {
    const url = await tv.start();
    const quick = typeof patch === 'object' && patch !== null && 'quick' in patch;
    if (cmd === 'open' || (!tv.get().design && !quick)) {
      if (panel && !panel.isDestroyed()) panel.focus();
      else {
        const area = screen.getPrimaryDisplay().workAreaSize; // never taller than the screen
        panel = new BrowserWindow({ width: Math.min(1280, area.width), height: Math.min(820, area.height), useContentSize: false, title: 'TV Graphics Designer', autoHideMenuBar: true, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
        panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        panel.webContents.on('will-navigate', (e, to) => { if (!to.startsWith(url)) e.preventDefault(); });
        void panel.loadURL(url);
      }
    }
    tv.update(patch);
    tell(url);
    timer ??= setInterval(() => { if (tv.visible()) tell(url); }, 3000);
  };
  ipcMain.handle('dock:tvUrl', async () => (tv.visible() ? await tv.start() : null));
  ipcMain.handle('dock:tvState', async () => { await tv.start(); return tv.summary(); }); // the preview needs the server running
  ipcMain.on(DOCK_CH.send, (_e, m) => {
    const data = m?.dock === 'tvGraphics' ? m.data : null;
    if (data?.cmd) void run(data.cmd, data.patch).catch((err) => console.error('tv graphics:', err));
  });
  app.on('before-quit', () => { if (timer) clearInterval(timer); tv.close(); });

  // For team helpers: change what is showing without opening the designer or altering a saved design.
  const apply = async (patch: unknown) => {
    const url = await tv.start();
    tv.update(patch);
    tell(url);
    timer ??= setInterval(() => { if (tv.visible()) tell(url); }, 3000);
  };
  return {
    presets: async () => (await tv.start(), (tv.get().presets ?? []).map(({ id, name }) => ({ id, name }))),
    show: async (id: string, title: string, sub: string) => {
      await apply({ applyPreset: id });
      if (title || sub) await apply({ quick: { ...(title && { ltTitle: title }), ...(sub && { ltSub: sub }) } });
    },
    hide: () => apply({ hidePreset: true }),
  };
}
