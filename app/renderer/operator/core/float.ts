/** Panels can be pulled out of their place, moved and resized. They are kept off the screens where there is room. */
import { prefs } from './prefs';

interface Box { x: number; y: number; w: number; h: number }
const KEY = 'fgck.float.v1';
const PANELS = '#dockLibrary, #dockSlides, #bottomRow > .dock, .addon-stack';
const HEADS = '.dock-h, .assist-tabs, .addon-tabs';
let saved: Record<string, Box> = {};
try { saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Box>; } catch { /* start docked */ }
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* not remembered */ } };
const idOf = (el: HTMLElement) => el.id || 'extras';
const panels = () => Array.from(document.querySelectorAll<HTMLElement>(PANELS));
const panelOf = (head: Element) => head.closest<HTMLElement>('.addon-stack') ?? head.closest<HTMLElement>('#dockAssist, .dock:not(.in-tab)');

/** The nearest place beside, above or below the screens. */
function keepOff(b: Box): Box {
  const r = Array.from(document.querySelectorAll('#views .mon')).map((m) => m.getBoundingClientRect()).filter((m) => m.width > 0);
  const W = window.innerWidth, H = window.innerHeight;
  const c = { ...b, w: Math.min(b.w, W), h: Math.min(b.h, H) };
  c.x = Math.max(0, Math.min(W - c.w, c.x));
  c.y = Math.max(0, Math.min(H - c.h, c.y));
  if (!r.length) return c;
  const l = Math.min(...r.map((m) => m.left)), t = Math.min(...r.map((m) => m.top));
  const rt = Math.max(...r.map((m) => m.right)), bt = Math.max(...r.map((m) => m.bottom));
  if (c.x + c.w <= l || c.x >= rt || c.y + c.h <= t || c.y >= bt) return c;
  const tries: Box[] = [{ ...c, x: l - c.w }, { ...c, x: rt }, { ...c, y: t - c.h }, { ...c, y: bt }]
    .filter((p) => p.x >= 0 && p.y >= 0 && p.x + p.w <= W && p.y + p.h <= H);
  tries.sort((a, z) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(z.x - c.x, z.y - c.y));
  if (tries[0]) return tries[0];
  // no room at full size: shrink it under the screens
  const h = Math.max(120, H - bt);
  return { ...c, y: H - h, h };
}

function place(el: HTMLElement): void {
  const b = saved[idOf(el)];
  el.classList.toggle('floating', !!b);
  if (idOf(el) === 'extras') document.body.classList.toggle('extras-floating', !!b);
  const s = el.style;
  if (!b) { s.left = s.top = s.width = s.height = ''; return; }
  const p = keepOff(b);
  Object.assign(s, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.w}px`, height: `${p.h}px` });
}
const relayout = () => { window.dispatchEvent(new Event('resize')); setTimeout(() => panels().forEach(place), 80); };

function toggle(el: HTMLElement): void {
  if (prefs.locked) return;
  const id = idOf(el);
  if (saved[id]) delete saved[id];
  else {
    const r = el.getBoundingClientRect();
    saved[id] = { x: r.left + 20, y: r.top + 20, w: Math.max(240, r.width), h: Math.max(180, r.height) };
  }
  store();
  place(el);
  relayout();
}
export function dockAll(): void {
  saved = {};
  store();
  panels().forEach(place);
  relayout();
}

export function initFloat(): void {
  document.addEventListener('pointerdown', (down) => {
    const target = down.target as HTMLElement;
    const head = target.closest(HEADS);
    const el = head && panelOf(head);
    if (!el || prefs.locked || down.button !== 0 || target.closest('button, select, input')) return;
    let moved = false;
    let start = saved[idOf(el)];
    const move = (m: PointerEvent) => {
      const dx = m.clientX - down.clientX, dy = m.clientY - down.clientY;
      if (!moved && Math.hypot(dx, dy) < 8) return;
      moved = true;
      if (!start) { toggle(el); start = saved[idOf(el)]; }
      el.style.left = `${Math.max(0, start.x + dx)}px`;
      el.style.top = `${Math.max(0, start.y + dy)}px`;
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      if (!moved) return;
      const r = el.getBoundingClientRect();
      saved[idOf(el)] = { x: r.left, y: r.top, w: r.width, h: r.height };
      store();
      place(el);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });
  // double-click a title to pop out or put back
  document.addEventListener('dblclick', (e) => {
    const target = e.target as HTMLElement;
    const head = target.closest(HEADS);
    const el = head && panelOf(head);
    if (el && !target.closest('button')) toggle(el);
  });
  // the corner grip changes the size
  document.addEventListener('pointerup', () => {
    for (const el of panels()) {
      const b = saved[idOf(el)];
      if (!b) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || (Math.abs(r.width - b.w) < 2 && Math.abs(r.height - b.h) < 2)) continue;
      saved[idOf(el)] = { x: r.left, y: r.top, w: r.width, h: r.height };
      store();
      place(el);
    }
  });
  window.addEventListener('resize', () => setTimeout(() => panels().forEach(place), 80));
  // after the assistant and extra panels have been built
  setTimeout(() => {
    for (const el of panels()) {
      const head = el.querySelector(`:scope > :is(${HEADS})`);
      if (head) {
        const b = document.createElement('button');
        b.className = 'dock-x pop';
        b.textContent = '⧉';
        b.title = 'Pop out or put back';
        b.onclick = () => toggle(el);
        head.append(b);
      }
      place(el);
    }
    relayout();
  }, 200);
}
