import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, screen } from 'electron';
import { DOCK_CH } from '../../shared/docks';
import { createTvServer } from './tvGraphicsServer';

export function installTvGraphics() {
  const root = app.isPackaged ? join(process.resourcesPath, 'tv-graphics') : join(__dirname, '..', '..', 'app', 'resources', 'tv-graphics');
  const tv = createTvServer(root, join(app.getPath('userData'), 'docks', 'tvGraphics.json'));
  let panel: BrowserWindow | null = null;

  // A small picture of each saved design, drawn out of sight, one at a time. Redrawn only when the design changes.
  const pictures = new Map<string, { design: string; image: string }>();
  let drawing = false;
  const draw = async (url: string): Promise<void> => {
    if (drawing) return;
    const next = (tv.get().presets ?? []).find((p) => pictures.get(p.id)?.design !== JSON.stringify(p.design));
    if (!next) return;
    drawing = true;
    const design = JSON.stringify(next.design);
    const win = new BrowserWindow({ show: false, width: 320, height: 180, useContentSize: true, frame: false, backgroundColor: '#3a3f4b', webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    let image = '';
    try {
      await win.loadURL(`${url}?view=screen&preview=${encodeURIComponent(next.id)}`);
      await new Promise((done) => setTimeout(done, 1500)); // the entrance animation
      image = `data:image/jpeg;base64,${(await win.webContents.capturePage()).resize({ width: 240 }).toJPEG(70).toString('base64')}`;
    } catch (err) {
      console.error('tv graphics picture:', err);
    } finally {
      win.destroy();
      pictures.set(next.id, { design, image });
      drawing = false;
    }
  };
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
  ipcMain.handle('dock:tvState', async () => {
    const url = await tv.start(); // the preview needs the server running
    void draw(url);
    const summary = tv.summary();
    return { ...summary, savedDesigns: summary.savedDesigns.map((d) => ({ ...d, picture: pictures.get(d.id)?.image ?? '' })) };
  });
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
    presets: async () => {
      void draw(await tv.start());
      return (tv.get().presets ?? []).map(({ id, name }) => ({ id, name, picture: pictures.get(id)?.image ?? '' }));
    },
    /** Saves a copy of a design with new words. What is on screen does not change. */
    create: async (from: string, name: string, title: string, sub: string) => {
      await tv.start();
      const list = tv.get().presets ?? [];
      const base = list.find((p) => p.id === from);
      if (!base || list.length >= 40 || list.some((p) => p.name === name)) return false;
      tv.update({ savePreset: { name, design: { ...base.design, ltTitle: title, ltSub: sub } } });
      return true;
    },
    show: async (id: string, title: string, sub: string) => {
      await apply({ applyPreset: id });
      if (title || sub) await apply({ quick: { ...(title && { ltTitle: title }), ...(sub && { ltSub: sub }) } });
    },
    hide: () => apply({ hidePreset: true }),
  };
}
