/** First-start terms screen. Shown until accepted; shown again when POLICY_VERSION changes. No scripts, no preload. */
import { app, BrowserWindow, shell } from 'electron';
import { join } from 'path';
import policyText from '../legal/policy.txt';
import { readJson, writeJsonAtomic } from './settings';

const POLICY_VERSION = 1;

export const policyAccepted = (): boolean => (readJson('policy.json') as { version?: unknown } | null)?.version === POLICY_VERSION;

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

/** Resolves with accepted=false if declined or closed. Call close() only after another window exists. */
export function askPolicy(): Promise<{ accepted: boolean; close(): void }> {
  const data = app.getPath('userData');
  const videos = app.getPath('videos');
  const html = `<!doctype html><meta charset="utf-8"><title>Terms of use</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>body{margin:0;height:100vh;display:flex;flex-direction:column;background:#1d1f26;color:#f0f1f5;font:14px/1.5 "Segoe UI",sans-serif}
h2{margin:16px 20px 8px}pre{flex:1;overflow:auto;margin:0 20px;padding:12px;background:#14161b;white-space:pre-wrap;font:inherit}
p{margin:10px 20px 0;overflow-wrap:anywhere;color:#a2a7b8}nav{display:flex;gap:10px;justify-content:flex-end;padding:14px 20px}
a{color:#f0f1f5;text-decoration:none;border:1px solid #454a59;border-radius:5px;padding:8px 18px}a.go{background:#284cb8}a.folder{margin-right:auto}</style>
<h2>Before you start</h2><pre tabindex="0">${esc(policyText)}</pre>
<p>Data folder: ${esc(data)}<br>Videos folder: ${esc(videos)}</p>
<nav><a class="folder" href="https://policy.invalid/folder">Open data folder</a><a href="https://policy.invalid/decline">Decline and exit</a><a class="go" href="https://policy.invalid/accept">I agree</a></nav>`;

  const win = new BrowserWindow({
    width: 760, height: 680, minWidth: 520, minHeight: 480, autoHideMenuBar: true, backgroundColor: '#1d1f26',
    icon: join(app.getAppPath(), 'build/assets/icon.ico'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, javascript: false },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  return new Promise((resolve) => {
    const done = (accepted: boolean) => {
      win.removeAllListeners('closed');
      resolve({ accepted, close: () => { if (!win.isDestroyed()) win.destroy(); } });
    };
    win.webContents.on('will-navigate', (e, url) => {
      e.preventDefault();
      if (url.endsWith('/folder')) void shell.openPath(data);
      else if (url.endsWith('/decline')) done(false);
      else if (url.endsWith('/accept')) {
        try { writeJsonAtomic('policy.json', { version: POLICY_VERSION, acceptedAt: new Date().toISOString() }); } catch { /* asked again next start */ }
        done(true);
      }
    });
    win.on('closed', () => done(false));
    void win.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html).toString('base64')}`);
  });
}
