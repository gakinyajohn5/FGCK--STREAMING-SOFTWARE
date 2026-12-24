// Real-Electron check of capture (AI 2): the REAL app/main/capture.ts against a real session and desktopCapturer.
// Run: tools/uitest/run-capture-harness.sh   (Linux, needs xvfb; Windows behaviour still needs a hand check)
import { app, BrowserWindow, desktopCapturer, ipcMain, session, webContents } from 'electron';
import { join } from 'path';
import { ArmedCapture, installCaptureAccess, listCaptureSources } from '../../../app/main/capture';

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const armed = new ArmedCapture();
  installCaptureAccess({
    session: session.defaultSession as unknown as Parameters<typeof installCaptureAccess>[0]['session'],
    capturer: desktopCapturer,
    armed,
    windowOfRequest: (request) => {
      const frame = (request as { frame?: Electron.WebFrameMain | null }).frame;
      return frame ? (webContents.fromFrame(frame)?.id ?? null) : null;
    },
    log: (m) => console.log(`[log] ${m}`),
  });

  // Something recognisable to capture: a plain green window.
  const target = new BrowserWindow({ width: 480, height: 270, x: 20, y: 20, title: 'CAPTURE TARGET', show: true });
  await target.loadURL('data:text/html,<title>CAPTURE TARGET</title><body style="margin:0;background:%2300c800"><h1>capture me</h1>');

  // HARNESS_OFFSCREEN=1 makes the page run in a hidden offscreen window, like the stream picture window.
  const offscreen = process.env.HARNESS_OFFSCREEN === '1';
  const win = new BrowserWindow({
    width: 640,
    height: 360,
    x: 600,
    y: 20,
    show: !offscreen,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen, backgroundThrottling: false, preload: join(__dirname, 'preload.cjs') },
  });
  console.log(`[harness] page window: ${offscreen ? 'offscreen (like the stream window)' : 'normal'}`);
  ipcMain.handle('h:list', () => listCaptureSources(desktopCapturer, [win.getMediaSourceId()], (m) => console.log(`[log] ${m}`)));
  ipcMain.handle('h:arm', (e, id: string) => armed.arm(e.sender.id, id));
  ipcMain.on('h:result', (_e, result: { ok: boolean }) => {
    console.log(`RESULT ${JSON.stringify(result, null, 1)}`);
    app.exit(result.ok ? 0 : 1);
  });
  await win.loadFile(join(__dirname, 'page.html'));
  setTimeout(() => {
    console.log('RESULT timeout: the page never answered');
    app.exit(2);
  }, 45_000);
});
