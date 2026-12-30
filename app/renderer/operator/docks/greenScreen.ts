/** The Green screen window for one camera or NDI source. */
import type { Chroma, Source } from '../../../shared/scenes';
import { acquire } from '../../shared/mediaHub';

const START: Chroma = { color: '#00b140', strength: 0.35, edge: 0.3, spill: 0.5 };
type Preset = { name: string; chroma: Chroma; crop?: Source['crop']; x: number; y: number; w: number; h: number; bg?: { type: Source['type']; props: Source['props'] } };

export function openGreenScreen(s: Source, list: Source[], make: (type: 'image' | 'media', name: string, props: Source['props']) => Source, changed: () => void): void {
  const d = document.createElement('dialog');
  d.className = 'as props';
  const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', parent: HTMLElement = d) => { const e = document.createElement(tag); e.textContent = text; parent.append(e); return e; };
  const row = (label: string) => { const l = add('label'); l.className = 'se-line'; add('span', label, l); return l; };
  const button = (text: string, run: () => void, parent: HTMLElement = d) => { const b = add('button', text, parent); b.className = 'as-btn'; b.onclick = run; return b; };
  const refresh: (() => void)[] = [];
  const set = (patch: Partial<Chroma>) => {
    s.filters = { brightness: 1, contrast: 1, saturate: 1, blur: 0, ...s.filters, chroma: { ...START, ...s.filters?.chroma, ...patch } };
    delete s.filters.key;
    refresh.forEach((f) => f()); changed();
  };
  add('header', `Green screen: ${s.name}`);
  const colour = add('input', '', row('Key colour')); colour.type = 'color';
  colour.oninput = () => set({ color: colour.value });
  refresh.push(() => { colour.value = s.filters?.chroma?.color ?? START.color; });
  for (const [k, label] of [['strength', 'Strength'], ['edge', 'Edge softness'], ['spill', 'Spill removal']] as const) {
    const i = add('input', '', row(label)); i.type = 'range'; i.min = '0'; i.max = '1'; i.step = '0.01';
    i.oninput = () => set({ [k]: Number(i.value) });
    refresh.push(() => { i.value = String(s.filters?.chroma?.[k] ?? START[k]); });
  }
  for (const [k, label] of [['l', 'Crop left'], ['r', 'Crop right'], ['t', 'Crop top'], ['b', 'Crop bottom']] as const) {
    const i = add('input', '', row(label)); i.type = 'range'; i.min = '0'; i.max = '0.45'; i.step = '0.01';
    i.oninput = () => { s.crop = { l: 0, t: 0, r: 0, b: 0, ...s.crop, [k]: Number(i.value) }; changed(); };
    refresh.push(() => { i.value = String(s.crop?.[k] ?? 0); });
  }

  // Click the live camera picture to take the key colour from it.
  let release = () => {};
  if (s.type === 'camera' && typeof s.props.deviceId === 'string' && s.props.deviceId) {
    add('p', 'Or click the green cloth in this picture:');
    const video = add('video'); video.muted = true; video.autoplay = true; video.style.cssText = 'width:100%;cursor:crosshair';
    const handle = acquire('camera', s.props.deviceId, (m) => { video.srcObject = m; });
    release = () => handle.release();
    video.onclick = (e) => {
      const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
      const g = c.getContext('2d');
      if (!g || !c.width) return;
      g.drawImage(video, 0, 0);
      const r = video.getBoundingClientRect();
      const p = g.getImageData(((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height, 1, 1).data;
      set({ color: `#${[p[0]!, p[1]!, p[2]!].map((n) => n.toString(16).padStart(2, '0')).join('')}` });
    };
  }

  // The background is an ordinary source placed directly behind this one.
  const behind = () => list.find((x) => x.props.greenBgFor === s.id);
  const setBackground = (bg: Preset['bg'], name = 'Green screen background') => {
    const old = behind();
    if (old) list.splice(list.indexOf(old), 1);
    if (bg && (bg.type === 'image' || bg.type === 'media')) {
      const src = make(bg.type, name, { ...bg.props, greenBgFor: s.id });
      Object.assign(src, { x: 0, y: 0, w: 1, h: 1, fit: 'cover' });
      list.splice(list.indexOf(s), 0, src);
    }
    changed();
  };
  const pick = add('select', '', row('Background'));
  pick.append(new Option('Keep as it is', ''), new Option('Remove', 'none'));
  const media = window as unknown as { studioApi?: { listMedia(): Promise<{ ok: boolean; value?: { name: string; kind: string; url: string }[] }> } };
  void media.studioApi?.listMedia().then((res) => {
    const files = (res.value ?? []).filter((f) => f.kind === 'image' || f.kind === 'video');
    files.forEach((f) => pick.append(new Option(f.name, f.url)));
    pick.onchange = () => {
      const f = files.find((x) => x.url === pick.value);
      if (pick.value === 'none') setBackground(undefined);
      else if (f) setBackground({ type: f.kind === 'image' ? 'image' : 'media', props: f.kind === 'image' ? { url: f.url } : { url: f.url, loop: true, muted: true, volume: 0 } }, f.name);
    };
  });

  const saved = add('select', '', row('Saved presets'));
  let presets: Preset[] = [];
  const list2 = () => { saved.replaceChildren(new Option('Choose a preset', ''), ...presets.map((p, i) => new Option(p.name, String(i)))); };
  list2();
  void window.dockApi?.load('greenScreen').then((v) => { if (Array.isArray(v)) presets = (v as Preset[]).filter((p) => p && typeof p.name === 'string' && p.chroma); list2(); });
  const store = () => { void window.dockApi?.save('greenScreen', presets); list2(); };
  saved.onchange = () => {
    const p = saved.value === '' ? undefined : presets[Number(saved.value)];
    if (!p) return;
    Object.assign(s, { x: p.x, y: p.y, w: p.w, h: p.h, crop: p.crop ? { ...p.crop } : undefined });
    setBackground(p.bg);
    set(p.chroma);
  };
  const name = add('input', '', row('New preset name')); name.maxLength = 40;
  button('Save preset', () => {
    const n = name.value.trim();
    if (!n) return;
    const bg = behind();
    presets = [...presets.filter((p) => p.name !== n), { name: n, chroma: { ...START, ...s.filters?.chroma }, crop: s.crop, x: s.x, y: s.y, w: s.w, h: s.h, ...(bg ? { bg: { type: bg.type, props: bg.props } } : {}) }];
    store();
  });
  button('Delete preset', () => { if (saved.value !== '') { presets.splice(Number(saved.value), 1); store(); } });
  button('Turn green screen off', () => { delete s.filters?.chroma; changed(); d.close(); });
  button('Close', () => d.close());
  d.onclose = () => { release(); d.remove(); };
  document.body.append(d);
  refresh.forEach((f) => f());
  d.showModal();
}
