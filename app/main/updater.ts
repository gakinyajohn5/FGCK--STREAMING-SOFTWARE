import { app, dialog, type BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';

/** Looks for a newer release once, at start-up. Never restarts the app: the update installs when it is closed. */
export function checkForUpdates(win: () => BrowserWindow | null, log: (m: string) => void): void {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('error', (e) => log(`Update check failed: ${e.message}`));
  autoUpdater.on('update-downloaded', () => log('Update downloaded; it installs when the app is closed'));
  autoUpdater.once('update-available', (info) => {
    const parent = win();
    if (!parent) return;
    void dialog
      .showMessageBox(parent, {
        type: 'info',
        message: `Version ${info.version} is available.`,
        detail: 'Downloading uses internet data. It installs when you close the app. Choose Later during a service.',
        buttons: ['Download', 'Later'],
        defaultId: 1,
        cancelId: 1,
      })
      .then(({ response }) => (response === 0 ? autoUpdater.downloadUpdate() : null))
      .catch((e: Error) => log(`Update download failed: ${e.message}`));
  });
  void autoUpdater.checkForUpdates().catch(() => undefined);
}
