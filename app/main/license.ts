/** Device activation: a code is a signature of this computer's ID, checked offline at every start. */
import { app, clipboard, dialog } from 'electron';
import { execFileSync } from 'node:child_process';
import { createHash, verify } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { LICENSE_SERVER_URL } from './licenseServer';
import { LICENSE_PUBLIC_KEY } from './licenseKey';

export function deviceIdFrom(machineGuid: string): string {
  const h = createHash('sha256').update(`fgck-studio:${machineGuid.trim().toLowerCase()}`).digest('hex');
  return h.slice(0, 20).toUpperCase().match(/.{5}/g)!.join('-');
}

export function codeIsValid(code: string, deviceId: string, publicKey: string): boolean {
  try {
    return verify('sha256', Buffer.from(deviceId), publicKey, Buffer.from(code.trim(), 'base64url'));
  } catch {
    return false;
  }
}

function machineGuid(): string {
  const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  const out = execFileSync(reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'], { encoding: 'utf8', windowsHide: true });
  const found = /MachineGuid\s+REG_SZ\s+(\S+)/.exec(out);
  if (!found) throw new Error('MachineGuid not found');
  return found[1]!;
}

/** Sends the Device ID; returns the code once the administrator has approved it, else null. */
async function askServer(id: string): Promise<string | null> {
  try {
    const res = await fetch(LICENSE_SERVER_URL, { method: 'POST', body: JSON.stringify({ id, name: hostname() }), signal: AbortSignal.timeout(15000) });
    const { code } = (await res.json()) as { code?: string };
    return code && codeIsValid(code, id, LICENSE_PUBLIC_KEY) ? code : null;
  } catch {
    return null; // no internet, or the server is not set up: "Paste code" still works
  }
}

/** True when this computer may run the app. Unpackaged (developer) runs are not checked. */
export async function ensureActivated(): Promise<boolean> {
  if (!app.isPackaged) return true;
  let id: string;
  try {
    id = deviceIdFrom(machineGuid());
  } catch {
    dialog.showErrorBox('Activation', 'This computer could not be identified.');
    return false;
  }
  const file = join(app.getPath('userData'), 'activation.txt');
  try {
    if (codeIsValid(readFileSync(file, 'utf8'), id, LICENSE_PUBLIC_KEY)) return true;
  } catch { /* not activated yet */ }

  const save = (code: string): true => {
    try {
      mkdirSync(app.getPath('userData'), { recursive: true });
      writeFileSync(file, code, 'utf8');
    } catch {
      dialog.showErrorBox('Activation', 'The code could not be saved. You will be asked again next time.');
    }
    return true;
  };

  let approved = await askServer(id);
  let note = 'Your request is sent automatically when this computer is online. Keep this window open: the app starts by itself once approved.';
  for (;;) {
    if (approved) return save(approved);
    // Ask again every 15 seconds; an approval closes the dialog.
    const close = new AbortController();
    let open = true;
    let timer: NodeJS.Timeout | undefined;
    const poll = (): void => {
      timer = setTimeout(async () => {
        approved = await askServer(id);
        if (!open) return;
        if (approved) close.abort();
        else poll();
      }, 15000);
    };
    poll();
    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: 'Activate NodeFinity Church Studio',
      message: `Waiting for approval. Device ID: ${id}`,
      detail: note,
      buttons: ['Copy Device ID', 'Paste code', 'Quit'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
      signal: close.signal,
    });
    open = false;
    clearTimeout(timer);
    if (approved) return save(approved);
    if (response === 2) return false;
    if (response === 0) {
      clipboard.writeText(id);
      note = 'Device ID copied.';
      continue;
    }
    const code = clipboard.readText().trim();
    if (codeIsValid(code, id, LICENSE_PUBLIC_KEY)) return save(code);
    note = 'That code is not for this computer. Copy the whole code and try again.';
  }
}
