/** The church's own details, kept in <userData>/church.json. */
import { app, ipcMain } from 'electron';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHURCH_PROFILE, cleanChurch, type ChurchSettings } from '../../config/churchProfile';

const file = () => join(app.getPath('userData'), 'church.json');
const builtInFolder = CHURCH_PROFILE.shortName;

function load(): ChurchSettings {
  try { return cleanChurch(JSON.parse(readFileSync(file(), 'utf8'))); } catch { return {}; }
}

function write(c: ChurchSettings): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeFileSync(`${file()}.tmp`, JSON.stringify(c), 'utf8');
  renameSync(`${file()}.tmp`, file());
}

/** Call once at start-up, before any window opens. A brand-new install is asked to set up. */
export function installChurch(freshInstall: boolean): void {
  if (freshInstall && !load().churchName) {
    try { write({ needsSetup: true }); } catch { /* asked again only if this can be saved */ }
  }
  Object.assign(CHURCH_PROFILE, load());
  ipcMain.on('church:get', (e) => { e.returnValue = load(); });
  ipcMain.handle('church:save', (_e, raw: unknown) => {
    const next = cleanChurch(raw);
    delete next.needsSetup;
    if (!next.churchName || !next.shortName) return false;
    const old = load();
    // Existing installs keep their recordings folder; a new church gets its own.
    next.folder = old.folder ?? (old.needsSetup ? next.shortName : builtInFolder);
    try { write(next); return true; } catch { return false; }
  });
}
