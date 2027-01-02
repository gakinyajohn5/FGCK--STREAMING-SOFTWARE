import { BrowserWindow, Menu, dialog } from 'electron';
import { pageToWords } from '../ai/songText';

const SITES: Record<string, string> = {
  sifa: 'sifalyrics.com',
  genius: 'genius.com',
  songbooks: 'mysongbooks.scaptedesigns.com',
  sauti: 'sauti.gafkosoft.com',
};

/** Runs inside the song page: highlighted words first, otherwise the block with the most short lines. */
export const EXTRACT = `(() => {
  const title = (document.querySelector('h1')?.innerText || document.title).split('\\n')[0].replace(/\\s*lyrics.*$/i, '').trim().slice(0, 120);
  let text = String(window.getSelection()).trim();
  if (!text) text = [...document.querySelectorAll('[data-lyrics-container]')].map((e) => e.innerText).join('\\n').trim();
  if (!text) {
    const found = [];
    for (const el of document.querySelectorAll('article, main, section, div, pre, p')) {
      const t = el.innerText || '';
      const links = [...el.querySelectorAll('a')].reduce((n, a) => n + (a.innerText || '').length, 0);
      if (!t || links > t.length * 0.2) continue;
      const score = t.split('\\n').filter((l) => l.trim().length > 1 && l.trim().length < 90).length;
      if (score >= 4) found.push({ t, score });
    }
    const best = Math.max(0, ...found.map((f) => f.score));
    text = found.filter((f) => f.score >= best * 0.75).sort((a, b) => a.t.length - b.t.length)[0]?.t || '';
  }
  return { title, url: location.href, site: location.hostname.replace(/^www\\./, ''), text: text.replace(/\\r/g, '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 20000) };
})()`;

let open: BrowserWindow | null = null;

/** Shows the website. Resolves with the words when the operator chooses "Copy", or null if the window is closed. */
export function findLyrics(site: unknown, query: unknown, parent: BrowserWindow | null): Promise<{ title: string; text: string; site: string; url: string } | null> {
  const q = String(query ?? '').trim().slice(0, 120);
  if (!q) return Promise.resolve(null);
  // 'all' asks for the four sites at once; one key asks for that site only.
  const search = (key: string): string => {
    if (key === 'web') return `https://duckduckgo.com/?q=${encodeURIComponent(`${q} lyrics`)}`;
    const hosts = SITES[key] ? [SITES[key]] : Object.values(SITES);
    return `https://duckduckgo.com/?q=${encodeURIComponent(`${q} lyrics ${hosts.map((h) => `site:${h}`).join(' OR ')}`)}`;
  };
  open?.close();
  const win = new BrowserWindow({
    width: 1000, height: 750, parent: parent ?? undefined, title: 'Find song words',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'lyrics' },
  });
  open = win;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.session.setPermissionRequestHandler((_wc, _p, done) => done(false));
  return new Promise((resolve) => {
    const copy = async (): Promise<void> => {
      if (/(^|\.)genius\.com$/.test(new URL(win.webContents.getURL()).hostname)) {
        await dialog.showMessageBox(win, { message: 'Genius does not allow its words to be copied by apps. Choose another website, or read it in your own browser.' });
        return;
      }
      const r = (await win.webContents.executeJavaScript(EXTRACT).catch(() => null)) as { title: string; text: string; site: string; url: string } | null;
      if (!r?.text) {
        await dialog.showMessageBox(win, { message: 'No words found. Highlight the words with your mouse, then press Copy again.' });
        return;
      }
      resolve(r);
      win.close();
    };
    win.setMenu(Menu.buildFromTemplate([
      { label: '✓ COPY THESE WORDS (Ctrl+Enter)', accelerator: 'CmdOrCtrl+Return', click: () => void copy() },
      { label: '◀ Back', accelerator: 'Alt+Left', click: () => win.webContents.navigationHistory.goBack() },
      { label: 'My websites', click: () => void win.loadURL(search('all')).catch(() => undefined) },
      { label: 'MORE WEBSITES ▶', click: () => void win.loadURL(search('web')).catch(() => undefined) },
      ...Object.entries(SITES).map(([key, host]) => ({ label: host.replace('.scaptedesigns', ''), click: () => void win.loadURL(search(key)).catch(() => undefined) })),
    ]));
    win.webContents.on('did-fail-load', (_e, code, _d, _u, isMainFrame) => {
      if (isMainFrame && code !== -3) void dialog.showMessageBox(win, { message: 'The website did not open. Check the internet, then try again.' });
    });
    win.on('closed', () => { if (open === win) open = null; resolve(null); });
    void win.loadURL(search(String(site))).catch(() => undefined);
  });
}

// Wikisource: a library of public-domain and openly licensed texts that allows apps to read it (older hymns, mostly).
const WIKI = 'https://en.wikisource.org';

async function wiki(params: Record<string, string>): Promise<any> {
  const res = await fetch(`${WIKI}/w/api.php?${new URLSearchParams({ ...params, format: 'json', formatversion: '2' })}`, {
    headers: { 'User-Agent': 'ChurchStudio (https://github.com/gakinyajohn5/FGCK--STREAMING-SOFTWARE)' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Wikisource answered ${res.status}`);
  return res.json();
}

/** Page names that match. An empty list means nothing was found; a network problem throws. */
export async function searchFreeSongs(query: unknown): Promise<string[]> {
  const q = String(query ?? '').trim().slice(0, 120);
  if (!q) return [];
  const data = await wiki({ action: 'query', list: 'search', srsearch: q, srnamespace: '0', srlimit: '8' });
  return (data?.query?.search ?? []).map((r: { title: string }) => r.title);
}

export async function getFreeSong(page: unknown): Promise<{ title: string; text: string; site: string; url: string } | null> {
  const name = String(page ?? '').trim().slice(0, 250);
  if (!name) return null;
  const data = await wiki({ action: 'parse', page: name, prop: 'text', redirects: '1' });
  const text = pageToWords(String(data?.parse?.text ?? ''));
  if (!text) return null;
  const title = String(data.parse.title);
  return { title: title.split('/').pop()!.replace(/\s*\(.*\)$/, ''), text, site: 'Wikisource', url: `${WIKI}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}` };
}
