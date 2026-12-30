import { BrowserWindow, screen } from 'electron';
import { readFileSync } from 'fs';
import { extname, join } from 'path';
import { CHURCH_PROFILE } from '../../config/churchProfile';
import { log } from './log';

/** Small logo window shown while the app starts. Never blocks start-up: if anything fails it is skipped. */
const SPLASH_LOGO = 'logo-placeholder.png';
const SPLASH_MIN_MS = 2000;
const SPLASH_FADE_MS = 300;
const SPLASH_MAX_MS = 45000;
const LOGO_PX = 200;
const WIN_W = 320;
const WIN_H = 300;

export interface SplashOptions {
  minMs?: number;
  fadeMs?: number;
  maxMs?: number;
  now?: () => number;
  assetsDir?: string;
}
export interface SplashHandle {
  close(): Promise<void>;
  isOpen(): boolean;
  abort(): void;
  whenShown(maxMs?: number): Promise<void>;
}

/** The sharp logo for high-DPI screens (the @2x file), the normal one otherwise. */
export function logoFileFor(scaleFactor: number): { file: string; scale: 1 | 2 } {
  if (scaleFactor > 1) {
    const ext = extname(SPLASH_LOGO);
    return { file: `${SPLASH_LOGO.slice(0, SPLASH_LOGO.length - ext.length)}@2x${ext}`, scale: 2 };
  }
  return { file: SPLASH_LOGO, scale: 1 };
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

export function splashHtml(logoDataUrl: string, label: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>fgck-splash</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;user-select:none;-webkit-user-select:none}
body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;opacity:0;animation:in ${SPLASH_FADE_MS}ms ease-out forwards}
body.out{animation:none;opacity:1;transition:opacity ${SPLASH_FADE_MS}ms ease-in}
body.out.go{opacity:0}
img{width:${LOGO_PX}px;height:auto;display:block}
p{margin:0;font:14px "Segoe UI",system-ui,sans-serif;color:#fff;letter-spacing:.04em;text-shadow:0 1px 3px rgba(0,0,0,.85),0 0 8px rgba(0,0,0,.6)}
@keyframes in{from{opacity:0}to{opacity:1}}
</style></head><body>${logoDataUrl ? `<img alt="" src="${logoDataUrl}">` : ''}<p id="t">${esc(label)}</p></body></html>`;
}

const NOOP: SplashHandle = { close: () => Promise.resolve(), isOpen: () => false, abort: () => undefined, whenShown: () => Promise.resolve() };

export function showSplash(opts: SplashOptions = {}): SplashHandle {
  const minMs = opts.minMs ?? SPLASH_MIN_MS;
  const fadeMs = opts.fadeMs ?? SPLASH_FADE_MS;
  const now = opts.now ?? Date.now;
  let win: BrowserWindow | null = null;
  let shownAt = 0;
  let closing: Promise<void> | null = null;
  let guard: ReturnType<typeof setTimeout> | null = null;

  const destroy = (): void => {
    if (guard) clearTimeout(guard);
    guard = null;
    const w = win;
    win = null;
    try {
      if (w && !w.isDestroyed()) w.destroy();
    } catch {
      // already gone
    }
  };

  try {
    const display = screen.getPrimaryDisplay();
    const { file, scale } = logoFileFor(display.scaleFactor);
    const dir = opts.assetsDir ?? join(__dirname, '..', 'assets');
    let logo = '';
    try { logo = `data:image/png;base64,${readFileSync(join(dir, file)).toString('base64')}`; } catch { /* no logo file: the splash shows the church name only */ }
    const html = splashHtml(logo, `Loading ${CHURCH_PROFILE.churchName}...`);
    const b = display.bounds;
    win = new BrowserWindow({
      width: WIN_W,
      height: WIN_H,
      x: Math.round(b.x + (b.width - WIN_W) / 2),
      y: Math.round(b.y + (b.height - WIN_H) / 2),
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      backgroundColor: '#00000000',
      skipTaskbar: true,
      alwaysOnTop: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      title: 'fgck-splash',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false },
    });
    const w = win;
    w.setMenuBarVisibility(false);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (ev) => ev.preventDefault());
    w.on('closed', () => {
      win = null;
    });
    w.once('ready-to-show', () => {
      try {
        shownAt = now();
        w.setAlwaysOnTop(true, 'screen-saver');
        w.showInactive();
        log(`Splash shown (${scale}x logo)`);
      } catch {
        destroy();
      }
    });
    w.webContents.on('did-fail-load', () => destroy());
    w.webContents.on('render-process-gone', () => destroy());
    void w.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString('base64')}`).catch(() => destroy());
    guard = setTimeout(destroy, opts.maxMs ?? SPLASH_MAX_MS);
  } catch (error) {
    log(`Splash skipped: ${error instanceof Error ? error.message.slice(0, 100) : 'error'}`);
    destroy();
    return NOOP;
  }

  return {
    isOpen: () => !!win && !win.isDestroyed(),
    abort: destroy,
    async whenShown(maxMs = 1500): Promise<void> {
      const end = Date.now() + maxMs;
      while (win && shownAt === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
    },
    close(): Promise<void> {
      if (closing) return closing;
      closing = (async () => {
        try {
          if (!win) return;
          for (let i = 0; i < 40 && shownAt === 0 && win; i++) await new Promise((r) => setTimeout(r, 50));
          if (shownAt > 0) {
            const wait = minMs - (now() - shownAt);
            if (wait > 0) await new Promise((r) => setTimeout(r, wait));
          }
          const w = win as BrowserWindow | null;
          if (w && !w.isDestroyed()) {
            try {
              await w.webContents.executeJavaScript("document.body.classList.add('out');void document.body.offsetWidth;document.body.classList.add('go');0");
              await new Promise((r) => setTimeout(r, fadeMs + 40));
            } catch {
              // page already gone
            }
          }
        } catch {
          // closing must never throw
        } finally {
          destroy();
          log('Splash closed');
        }
      })();
      return closing;
    },
  };
}
