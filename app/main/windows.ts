import { PRODUCT_NAME } from '../../config/churchProfile';
import { app, BrowserWindow, type Display, type WebContents, type WebPreferences, shell } from 'electron';
import { join } from 'path';
import { CHURCH_PROFILE } from '../../config/churchProfile';
import { log } from './log';

const NDI_PAGES = ['https://ndi.video/tools/', 'https://ndi.video/'];

const renderer = (...parts: string[]) => join(__dirname, '..', 'renderer', ...parts);
const preload = (name: string) => join(__dirname, '..', 'preload', name);

function securePrefs(preloadName: string, extra: Partial<WebPreferences> = {}): WebPreferences {
  return {
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    spellcheck: false,
    preload: preload(preloadName),
    ...extra,
  };
}

/** Windows may only show our own local pages and may never open new windows. */
export function hardenWebContents(contents: WebContents): void {
  contents.setWindowOpenHandler(({ url }) => {
    if (NDI_PAGES.includes(url)) void shell.openExternal(url); // in the computer's browser, never inside the app
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event) => event.preventDefault());
  contents.on('render-process-gone', (_e, details) => log(`A window process stopped (${details.reason})`));
}

export function createOperatorWindow(): BrowserWindow {
  app.setAppUserModelId('ke.fgck.kiserian.studio'); // lets Windows show our icon on the taskbar
  const win = new BrowserWindow({
    icon: join(app.getAppPath(), 'build/assets/icon.ico'),
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#0e1a22',
    title: PRODUCT_NAME,
    autoHideMenuBar: true,
    webPreferences: securePrefs('operator.js'),
  });
  hardenWebContents(win.webContents);
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => win.show());
  void win.loadFile(renderer('operator', 'index.html'));
  return win;
}

/**
 * The projector picture. On a second monitor it is borderless and full screen.
 * With no second monitor it is an ordinary window, so it never covers the controls.
 */
export function createScreenWindow(display: Display | null): BrowserWindow {
  const common = {
    show: false,
    backgroundColor: '#000000',
    title: `${CHURCH_PROFILE.shortName} - Projector`,
    autoHideMenuBar: true,
    webPreferences: securePrefs('output.js', { backgroundThrottling: false }),
  };
  const win = display
    ? new BrowserWindow({
        ...common,
        x: display.bounds.x,
        y: display.bounds.y,
        width: display.bounds.width,
        height: display.bounds.height,
        frame: false,
        resizable: false,
        movable: false,
        skipTaskbar: true,
        fullscreenable: true,
      })
    : new BrowserWindow({ ...common, width: 960, height: 540, minWidth: 480, minHeight: 270 });
  hardenWebContents(win.webContents);
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => {
    win.show();
    if (display) {
      win.setBounds(display.bounds);
      win.setFullScreen(true);
    }
  });
  void win.loadFile(renderer('output', 'output.html'), { query: { channel: 'screen' } });
  return win;
}

/** The picture that goes online. Never shown; frames are read straight from its paint events. */
export function createStreamWindow(width: number, height: number, fps: number): BrowserWindow {
  const win = new BrowserWindow({
    width,
    height,
    useContentSize: true,
    show: false,
    frame: false,
    backgroundColor: '#000000',
    webPreferences: securePrefs('output.js', { offscreen: true, backgroundThrottling: false }),
  });
  hardenWebContents(win.webContents);
  win.webContents.setFrameRate(fps);
  void win.loadFile(renderer('output', 'output.html'), { query: { channel: 'stream' } });
  return win;
}
