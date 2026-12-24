/** Serves the TV designer on this computer only and keeps panel, dock and output pages in step. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';

export const TV_PORT = 47831; // fixed, so saved names (kept by web address) survive a restart
export interface TvState { target: 'screen' | 'stream' | 'both'; design: Record<string, unknown> | null; presets?: Preset[]; active?: string; load?: number }
interface Preset { id: string; name: string; design: Record<string, unknown> }
const OFF = { showLt: false, showBug: false, showSoc: false, qrEnabled: false };
const FILES: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/designer.js': ['designer.js', 'text/javascript'],
  '/sync.js': ['sync.js', 'text/javascript'],
};
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function createTvServer(root: string, saveFile: string, port = TV_PORT) {
  let state: TvState = { target: 'both', design: null };
  const clients = new Set<ServerResponse>();
  let server: Server | null = null;
  try {
    const s: unknown = JSON.parse(readFileSync(saveFile, 'utf8'));
    if (obj(s)) {
      if (s.target === 'screen' || s.target === 'stream' || s.target === 'both') state.target = s.target;
      if (Array.isArray(s.presets)) state.presets = s.presets.filter((p) => obj(p) && typeof p.id === 'string' && typeof p.name === 'string' && obj(p.design));
      if (obj(s.design)) state.design = { ...s.design, showLt: false, showBug: false, showSoc: false, qrEnabled: false };
    }
  } catch { /* missing or damaged: defaults */ }

  // Show/Hide pressed before the designer has sent its first design: kept and applied when it arrives.
  let pending = {};
  const update = (patch: unknown): void => {
    if (!obj(patch)) return;
    const t = patch.target;
    if (t === 'screen' || t === 'stream' || t === 'both') state = { ...state, target: t };
    // A quick lower third changes only the words and style. With no design yet, everything else starts off.
    if (obj(patch.quick)) {
      const { ltId, ltCat, ltTitle, ltSub } = patch.quick;
      const words = {
        ...(Number.isInteger(ltId) && { ltId }),
        ...(typeof ltCat === 'string' && { ltCat: ltCat.slice(0, 80) }),
        ...(typeof ltTitle === 'string' && { ltTitle: ltTitle.slice(0, 80) }),
        ...(typeof ltSub === 'string' && { ltSub: ltSub.slice(0, 120) }),
      };
      state = { ...state, design: { ...(state.design ?? { showLt: false, showBug: false, showSoc: false, qrEnabled: false, ltShowTicker: false, ...pending }), ...words } };
      pending = {};
    }
    if (obj(patch.design)) {
      state = { ...state, design: { ...patch.design, ...pending } };
      pending = {};
    }
    // Saved designs: kept here so the main screen can list and select them.
    const list = state.presets ?? [];
    if (obj(patch.savePreset) && obj(patch.savePreset.design)) {
      const name = String(patch.savePreset.name ?? '').trim().slice(0, 40) || `Design ${list.length + 1}`;
      const old = list.find((p) => p.name === name);
      const item = { id: old?.id ?? `d${Date.now()}-${list.length}`, name, design: patch.savePreset.design };
      state = { ...state, presets: old ? list.map((p) => (p === old ? item : p)) : [...list, item].slice(-40) };
    }
    if (typeof patch.applyPreset === 'string') {
      const p = list.find((x) => x.id === patch.applyPreset);
      if (p) {
        const d = p.design;
        const chosen = d.showLt || d.showBug || d.showSoc || d.qrEnabled;
        state = { ...state, active: p.id, load: Date.now(), design: chosen ? { ...d } : { ...d, showLt: true } };
      }
    }
    if (patch.hidePreset === true) {
      state = { ...state, active: '', design: state.design && { ...state.design, ...OFF } };
    }
    if (typeof patch.deletePreset === 'string') state = { ...state, presets: list.filter((p) => p.id !== patch.deletePreset) };
    if (typeof patch.removePresetName === 'string') state = { ...state, presets: (state.presets ?? []).filter((p) => p.name !== patch.removePresetName) };
    if (obj(patch.show)) {
      const { showLt, showBug, showSoc, qrEnabled, qrData } = patch.show;
      const wanted = { ...(typeof showLt === 'boolean' && { showLt }), ...(typeof showBug === 'boolean' && { showBug }), ...(typeof showSoc === 'boolean' && { showSoc }), ...(typeof qrEnabled === 'boolean' && { qrEnabled }), ...(typeof qrData === 'string' && { qrData: qrData.slice(0, 300) }) };
      if (state.design) state.design = { ...state.design, ...wanted };
      else pending = { ...pending, ...wanted };
    }
    for (const c of clients) c.write(`data: ${JSON.stringify(state)}\n\n`);
    try {
      mkdirSync(dirname(saveFile), { recursive: true });
      writeFileSync(`${saveFile}.tmp`, JSON.stringify(state));
      renameSync(`${saveFile}.tmp`, saveFile);
    } catch { /* not remembered */ }
  };

  const start = () => new Promise<string>((resolve, reject) => {
    const url = `http://127.0.0.1:${port}/`;
    if (server) return resolve(url);
    const s = createServer((req, res) => {
      const own = `127.0.0.1:${port}`;
      if (req.headers.host !== own || (req.headers.origin && req.headers.origin !== `http://${own}`)) return void res.writeHead(403).end();
      const path = (req.url ?? '/').split('?')[0];
      if (path === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        res.write(`data: ${JSON.stringify(state)}\n\n`);
        clients.add(res);
        return void req.on('close', () => clients.delete(res));
      }
      if (path === '/state' && req.method === 'POST') {
        let body = '';
        req.on('data', (d) => { body += d; if (body.length > 16_000_000) req.destroy(); });
        return void req.on('end', () => {
          try { update(JSON.parse(body)); res.writeHead(204).end(); } catch { res.writeHead(400).end(); }
        });
      }
      const f = FILES[path];
      if (!f) return void res.writeHead(404).end();
      try { res.writeHead(200, { 'Content-Type': f[1], 'Cache-Control': 'no-cache' }).end(readFileSync(join(root, f[0]))); }
      catch { res.writeHead(404).end(); }
    });
    s.once('error', reject);
    s.listen(port, '127.0.0.1', () => { server = s; resolve(url); });
  });
  const close = () => { clients.forEach((c) => c.end()); server?.close(); server = null; };
  const visible = () => !!(state.design?.showLt || state.design?.showBug || state.design?.showSoc || state.design?.qrEnabled);
  const summary = () => ({ ...(state.design ?? {}), savedDesigns: (state.presets ?? []).map(({ id, name }) => ({ id, name })), activeDesign: state.active ?? '' });
  return { start, close, update, visible, summary, get: () => state };
}
