/** Puts the church's logo and name on the desktop and Start menu shortcuts of an installed Windows app. */
import { app, BrowserWindow, nativeImage, shell, type NativeImage } from 'electron';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChurchSettings } from '../../config/churchProfile';
import { shortcutName } from './shortcutName';
import { log } from './log';

const SIZES = [16, 32, 48, 64, 128, 256];

/** The logo centred on a clear square, so wide logos are not stretched. */
function square(logo: NativeImage, side: number): Buffer {
  const { width, height } = logo.getSize();
  const scale = side / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const small = logo.resize({ width: w, height: h, quality: 'best' }).toBitmap();
  const out = Buffer.alloc(side * side * 4);
  const x = Math.floor((side - w) / 2);
  const y = Math.floor((side - h) / 2);
  for (let row = 0; row < h; row++) small.copy(out, ((y + row) * side + x) * 4, row * w * 4, (row + 1) * w * 4);
  return nativeImage.createFromBitmap(out, { width: side, height: side }).toPNG();
}

/** A Windows .ico file holding PNG pictures. */
function ico(logo: NativeImage): Buffer {
  const pictures = SIZES.map((s) => square(logo, s));
  const head = Buffer.alloc(6 + 16 * SIZES.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(SIZES.length, 4);
  let offset = head.length;
  SIZES.forEach((s, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(s % 256, at);
    head.writeUInt8(s % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(pictures[i].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += pictures[i].length;
  });
  return Buffer.concat([head, ...pictures]);
}

function pointsHere(link: string): boolean {
  try { return shell.readShortcutLink(link).target.toLowerCase() === process.execPath.toLowerCase(); } catch { return false; }
}

export function applyChurchShortcut(church: ChurchSettings): void {
  if (process.platform !== 'win32' || !app.isPackaged || church.needsSetup) return;
  try {
    let icon = process.execPath;
    const logo = church.logo ? nativeImage.createFromDataURL(church.logo) : null;
    if (logo && !logo.isEmpty()) {
      const data = ico(logo);
      // A new file name for a new logo, so Windows does not show the old picture from its cache.
      icon = join(app.getPath('userData'), `church-icon-${createHash('sha1').update(data).digest('hex').slice(0, 8)}.ico`);
      writeFileSync(icon, data);
      BrowserWindow.getAllWindows().forEach((w) => w.setIcon(icon));
      app.removeAllListeners('browser-window-created');
      app.on('browser-window-created', (_e, w) => w.setIcon(icon));
    }
    const name = shortcutName(church.churchName ?? '');
    const made: string[] = [];
    const places = [app.getPath('desktop'), join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')];
    for (const dir of places) {
      const ours = readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.lnk')).map((f) => join(dir, f)).filter(pointsHere);
      if (ours.length === 0) continue; // the user removed it: leave it removed
      const wanted = name ? join(dir, `${name}.lnk`) : ours[0];
      if (existsSync(wanted) && !pointsHere(wanted)) continue; // never replace another program's shortcut
      const ok = shell.writeShortcutLink(wanted, existsSync(wanted) ? 'replace' : 'create', { target: process.execPath, icon, iconIndex: 0, appUserModelId: 'ke.fgck.kiserian.studio' });
      if (!ok) continue;
      made.push(wanted);
      ours.filter((old) => old.toLowerCase() !== wanted.toLowerCase()).forEach((old) => unlinkSync(old));
    }
    // The uninstaller reads this list to remove the renamed shortcuts.
    if (made.length) writeFileSync(join(app.getPath('userData'), 'shortcuts.txt'), `\ufeff${made.join('\r\n')}\r\n`, 'utf16le');
  } catch {
    log('Could not put the church logo and name on the shortcut');
  }
}
