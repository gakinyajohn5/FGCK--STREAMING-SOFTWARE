import { BrowserWindow } from 'electron';
import { createReadStream, statSync } from 'fs';
import { createServer, type Server } from 'http';
import { extname, join, normalize, sep } from 'path';

/**
 * "Animated Lower Thirds" (open-source tool, MIT) built into the app.
 * Its control panel and its on-screen page talk through BroadcastChannel, which needs ONE web address (origin) for both, so the app
 * serves the tool's folder on this computer only (127.0.0.1, GET only, nothing outside the folder). The port is fixed when it can be,
 * so the tool's saved settings (kept per address) are still there next time.
 */
const FIRST_PORT = 48731;
const TRIES = 20;
const SOURCE_PAGE = '/lower%20thirds/browser-source.html';
const PANEL_PAGE = '/lower%20thirds/control-panel.html';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.json': 'application/json; charset=utf-8',
};

export interface LowerThirdsInfo {
  sourceUrl: string;
  panelUrl: string;
}

/** Maps a request path to a file inside `root`, or null (outside the folder, odd characters, not a known file type). */
export function resolveRequest(root: string, rawPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath.split('?')[0].split('#')[0]);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const full = normalize(join(root, decoded));
  if (full !== root && !full.startsWith(root.endsWith(sep) ? root : root + sep)) return null;
  return TYPES[extname(full).toLowerCase()] ? full : null;
}

export class LowerThirdsServer {
  private server: Server | null = null;
  private port = 0;
  private starting: Promise<number> | null = null;
  private panel: BrowserWindow | null = null;
  private readonly root: string;

  constructor(root: string, private readonly log: (line: string) => void) {
    this.root = normalize(root);
  }

  private handle(url: string | undefined, method: string | undefined, res: import('http').ServerResponse): void {
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const file = resolveRequest(this.root, url ?? '/');
    let size = -1;
    try {
      if (file) {
        const st = statSync(file);
        if (st.isFile()) size = st.size;
      }
    } catch {
      size = -1;
    }
    if (!file || size < 0) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()], 'Content-Length': size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
    if (method === 'HEAD') {
      res.end();
      return;
    }
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  /** Starts listening (once). Resolves to the port. */
  start(): Promise<number> {
    if (this.server) return Promise.resolve(this.port);
    if (this.starting) return this.starting;
    this.starting = (async () => {
      for (let i = 0; i < TRIES; i++) {
        const port = FIRST_PORT + i;
        const server = createServer((req, res) => this.handle(req.url, req.method, res));
        const ok = await new Promise<boolean>((resolve) => {
          server.once('error', () => resolve(false));
          server.listen(port, '127.0.0.1', () => resolve(true));
        });
        if (ok) {
          server.on('error', () => undefined);
          this.server = server;
          this.port = port;
          this.log(`lower thirds: serving on 127.0.0.1:${port}`);
          return port;
        }
        server.close();
      }
      throw new Error('No free local port for the lower thirds');
    })().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  async info(): Promise<LowerThirdsInfo> {
    const port = await this.start();
    const base = `http://127.0.0.1:${port}`;
    return { sourceUrl: base + SOURCE_PAGE, panelUrl: base + PANEL_PAGE };
  }

  /** Opens the control panel in its own window (one only; a second request brings it to the front). */
  async openPanel(parent: BrowserWindow | null): Promise<LowerThirdsInfo> {
    const info = await this.info();
    if (this.panel && !this.panel.isDestroyed()) {
      if (this.panel.isMinimized()) this.panel.restore();
      this.panel.focus();
      return info;
    }
    const origin = new URL(info.panelUrl).origin;
    const win = new BrowserWindow({
      width: 520,
      height: 820,
      title: 'Lower thirds',
      ...(parent && !parent.isDestroyed() ? { parent } : {}),
      autoHideMenuBar: true,
      backgroundColor: '#1e1e1e',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false },
    });
    win.setMenuBarVisibility(false);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e, target) => {
      if (new URL(target).origin !== origin) e.preventDefault();
    });
    win.on('closed', () => {
      if (this.panel === win) this.panel = null;
    });
    this.panel = win;
    void win.loadURL(info.panelUrl);
    return info;
  }

  close(): void {
    try {
      if (this.panel && !this.panel.isDestroyed()) this.panel.destroy();
    } catch {
      // already gone
    }
    this.panel = null;
    this.server?.close();
    this.server = null;
  }
}
