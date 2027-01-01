/** The camera view window: an operator screen, so it must never be on the projector or in a capture. */
import { BrowserWindow, screen, type Display } from 'electron';

let view: BrowserWindow | null = null;

export const closeCameraView = (): void => { if (view && !view.isDestroyed()) view.destroy(); view = null; };
export const cameraViewWindow = (): BrowserWindow | null => (view && !view.isDestroyed() ? view : null);

export function allowCameraView(operator: BrowserWindow, projector: () => Display | null): void {
  operator.webContents.setWindowOpenHandler(({ url, frameName }) => {
    const m = /^cameraview-(\d+)$/.exec(frameName);
    if (url !== 'about:blank' || !m) return { action: 'deny' };
    const target = screen.getAllDisplays().find((d) => d.id === Number(m[1]));
    // "0" means an ordinary window. A named monitor must exist and must not be the projector's.
    if (m[1] !== '0' && (!target || target.id === projector()?.id)) return { action: 'deny' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...(target ? { ...target.bounds, frame: false } : { width: 1100, height: 700 }),
        backgroundColor: '#000000',
        autoHideMenuBar: true,
        title: 'Camera view',
      },
    };
  });
  operator.webContents.on('did-create-window', (win, { frameName }) => {
    closeCameraView();
    view = win;
    win.setContentProtection(true); // left out of screen captures (Windows and macOS)
    win.setMenuBarVisibility(false);
    if (frameName !== 'cameraview-0') win.setFullScreen(true);
    operator.webContents.setBackgroundThrottling(false); // the view is drawn by the operator window
    win.on('closed', () => { if (view === win) view = null; });
  });
}
