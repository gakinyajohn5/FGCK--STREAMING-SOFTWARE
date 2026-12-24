/** The singers' stage display as a window on this computer. It reads the same LAN page a tablet does. */
import { BrowserWindow, type Display } from 'electron';
import { CHURCH_PROFILE } from '../../../config/churchProfile';

export function createStageWindow(url: string, display: Display | null): BrowserWindow {
  const common = {
    show: false,
    backgroundColor: '#000000',
    title: `${CHURCH_PROFILE.shortName} - Stage`,
    autoHideMenuBar: true,
    webPreferences: {
      // No preload and no Node: the page only reads words from the local server.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  };
  const win = display
    ? new BrowserWindow({ ...common, x: display.bounds.x, y: display.bounds.y, width: display.bounds.width, height: display.bounds.height, frame: false, skipTaskbar: true })
    : new BrowserWindow({ ...common, width: 1100, height: 650, minWidth: 480, minHeight: 300 });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event: { preventDefault(): void }) => event.preventDefault());
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => {
    win.show();
    if (display) {
      win.setBounds(display.bounds);
      win.setFullScreen(true);
    }
  });
  void win.loadURL(url);
  return win;
}
