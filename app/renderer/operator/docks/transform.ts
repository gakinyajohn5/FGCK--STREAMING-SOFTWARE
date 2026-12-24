/** OBS-style Transform: menu actions and the Edit Transform window. */
import { makeSource, type Source } from '../../../shared/scenes';

type Look = Pick<Source, 'x' | 'y' | 'w' | 'h' | 'fit' | 'rot' | 'flipH' | 'flipV' | 'crop'>;
let copied: Look | null = null;
const W = 1920, H = 1080; // the window shows pixels of a 1920 x 1080 picture, like OBS
const pick = (s: Source): Look => structuredClone({ x: s.x, y: s.y, w: s.w, h: s.h, fit: s.fit, rot: s.rot, flipH: s.flipH, flipV: s.flipV, crop: s.crop });
const apply = (s: Source, l: Look) => { Object.assign(s, structuredClone(l)); };
const norm = (d: number) => ((Math.round(d) % 360) + 360) % 360;

/** Items for the right-click "Transform" menu. `changed` saves and redraws. */
export function transformItems(s: Source, changed: () => void): { label: string; disabled?: boolean; run: () => void }[] {
  const run = (f: () => void) => () => { f(); changed(); };
  const off = s.locked;
  return [
    { label: 'Edit Transform...', disabled: off, run: () => openTransform(s, changed) },
    { label: 'Reset Transform', disabled: off, run: run(() => { const d = makeSource(s.type, s.name); apply(s, { x: d.x, y: d.y, w: d.w, h: d.h, fit: d.fit }); delete s.rot; delete s.flipH; delete s.flipV; delete s.crop; }) },
    { label: 'Rotate 90° clockwise', disabled: off, run: run(() => { s.rot = norm((s.rot ?? 0) + 90); }) },
    { label: 'Rotate 90° counter-clockwise', disabled: off, run: run(() => { s.rot = norm((s.rot ?? 0) - 90); }) },
    { label: 'Rotate 180°', disabled: off, run: run(() => { s.rot = norm((s.rot ?? 0) + 180); }) },
    { label: 'Flip horizontal', disabled: off, run: run(() => { s.flipH = !s.flipH; }) },
    { label: 'Flip vertical', disabled: off, run: run(() => { s.flipV = !s.flipV; }) },
    { label: 'Fit to screen', disabled: off, run: run(() => { s.x = 0; s.y = 0; s.w = 1; s.h = 1; s.fit = 'contain'; }) },
    { label: 'Stretch to screen', disabled: off, run: run(() => { s.x = 0; s.y = 0; s.w = 1; s.h = 1; s.fit = 'stretch'; }) },
    { label: 'Center to screen', disabled: off, run: run(() => { s.x = (1 - s.w) / 2; s.y = (1 - s.h) / 2; }) },
    { label: 'Center vertically', disabled: off, run: run(() => { s.y = (1 - s.h) / 2; }) },
    { label: 'Center horizontally', disabled: off, run: run(() => { s.x = (1 - s.w) / 2; }) },
    { label: 'Copy Transform', run: () => { copied = pick(s); } },
    { label: 'Paste Transform', disabled: off || !copied, run: run(() => { if (copied) apply(s, copied); }) },
  ];
}

export function openTransform(s: Source, changed: () => void): void {
  const before = pick(s);
  const d = document.createElement('dialog');
  d.className = 'as props';
  d.setAttribute('aria-label', 'Edit Transform');
  const body = document.createElement('div');
  body.className = 'pr-body';
  const line = (label: string, el: HTMLElement) => { const l = document.createElement('label'); const sp = document.createElement('span'); sp.textContent = label; l.append(sp, el); body.append(l); };
  const num = (label: string, get: () => number, set: (v: number) => void, step = 1) => {
    const e = document.createElement('input');
    e.type = 'number'; e.step = String(step); e.value = String(Math.round(get() * 100) / 100);
    e.onchange = () => { const v = Number(e.value); if (Number.isFinite(v)) { set(v); changed(); } };
    line(label, e);
  };
  const crop = () => (s.crop ??= { l: 0, t: 0, r: 0, b: 0 });
  num('Position X (px)', () => s.x * W, (v) => { s.x = v / W; });
  num('Position Y (px)', () => s.y * H, (v) => { s.y = v / H; });
  num('Width (px)', () => s.w * W, (v) => { s.w = Math.max(0.01, v / W); });
  num('Height (px)', () => s.h * H, (v) => { s.h = Math.max(0.01, v / H); });
  num('Rotation (degrees)', () => s.rot ?? 0, (v) => { s.rot = norm(v); });
  const fit = document.createElement('select');
  fit.append(new Option('Stretch to bounds', 'stretch'), new Option('Scale to inner bounds (whole picture visible)', 'contain'), new Option('Scale to outer bounds (fills, edges cut)', 'cover'));
  fit.value = s.fit;
  fit.onchange = () => { s.fit = fit.value as Source['fit']; changed(); };
  line('Bounding box type', fit);
  for (const [k, label] of [['l', 'Crop left'], ['r', 'Crop right'], ['t', 'Crop top'], ['b', 'Crop bottom']] as const) {
    num(`${label} (% of the box)`, () => crop()[k] * 100, (v) => { crop()[k] = Math.min(90, Math.max(0, v)) / 100; });
  }
  for (const [k, label] of [['flipH', 'Flip horizontal'], ['flipV', 'Flip vertical']] as const) {
    const e = document.createElement('input');
    e.type = 'checkbox'; e.checked = Boolean(s[k]);
    e.onchange = () => { s[k] = e.checked; changed(); };
    line(label, e);
  }
  const mk = (text: string, run: () => void) => { const b = document.createElement('button'); b.className = 'as-btn'; b.textContent = text; b.onclick = run; return b; };
  const foot = document.createElement('footer');
  foot.append(
    mk('Reset', () => { apply(s, before); changed(); d.close(); openTransform(s, changed); }),
    mk('Cancel', () => { apply(s, before); changed(); d.close(); }),
    mk('Close', () => d.close()),
  );
  const head = document.createElement('header');
  head.textContent = `Edit Transform: ${s.name}`;
  d.onclose = () => d.remove();
  d.append(head, body, foot);
  document.body.append(d);
  d.showModal();
}
