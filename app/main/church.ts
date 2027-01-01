/** The church's own details, kept in <userData>/church.json. */
import { app, ipcMain } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { USED_MARKS } from './dataFolder';
import { log } from './log';
import { applyChurch, cleanChurch, type ChurchSettings } from '../../config/churchProfile';

const file = () => join(app.getPath('userData'), 'church.json');

/** What earlier releases had built in. Written once into an existing install so it keeps its identity. */
const EARLIER = { churchName: 'Full Gospel Churches of Kenya — Kiserian', shortName: 'FGCK Kiserian', location: 'Kiserian, Kajiado', folder: 'FGCK Kiserian' };

function keepEarlierChurch(): void {
  const has = (name: string) => existsSync(join(app.getPath('userData'), name));
  const saved = load();
  const upgrade = !has('church.json') && USED_MARKS.some(has);
  const sameChurchNoLogo = !saved.logo && /fgck|kiserian/i.test(`${saved.churchName ?? ''} ${saved.shortName ?? ''}`);
  if (!upgrade && !sameChurchNoLogo) return;
  const logo = `data:image/png;base64,${readFileSync(join(__dirname, '..', 'assets', 'legacy-logo.png')).toString('base64')}`;
  write(upgrade ? { ...EARLIER, logo } : { ...saved, logo });
}

function load(): ChurchSettings {
  try { return cleanChurch(JSON.parse(readFileSync(file(), 'utf8'))); } catch { return {}; }
}

function write(c: ChurchSettings): void {
  mkdirSync(app.getPath('userData'), { recursive: true });
  writeFileSync(`${file()}.tmp`, JSON.stringify(c), 'utf8');
  renameSync(`${file()}.tmp`, file());
}

/** Name and logo as saved now, for pages outside the app window (the phone remote). */
export function churchBrand(): { name: string; logo: string } {
  const c = load();
  return { name: c.churchName ?? c.shortName ?? '', logo: c.logo ?? '' };
}

/** Call once at start-up, before any window opens. A brand-new install is asked to set up. */
export function installChurch(freshInstall: boolean): void {
  try { keepEarlierChurch(); } catch { log('Could not keep the earlier church details; they can be entered in Settings'); }
  if (freshInstall && !load().churchName) {
    try { write({ needsSetup: true }); } catch { /* asked again only if this can be saved */ }
  }
  applyChurch(load());
  ipcMain.on('church:get', (e) => { e.returnValue = load(); });
  ipcMain.handle('church:save', (_e, raw: unknown) => {
    const next = cleanChurch(raw);
    delete next.needsSetup;
    if (!next.churchName || !next.shortName) return false;
    const old = load();
    // Existing installs keep their recordings folder; a new church gets its own.
    next.folder = old.folder ?? next.shortName;
    try { write(next); return true; } catch { return false; }
  });
}
