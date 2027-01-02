/** Docks: show/hide, resize by dragging the bars, lock, Studio Mode and status bar switches. */
import { $, on } from './ctx';
import { DEFAULT_SIZES, DOCK_IDS, prefs, savePrefs, type DockId } from './prefs';

const DOCK_EL: Record<DockId, string> = {
  library: 'dockLibrary', slides: 'dockSlides', types: 'dockTypes', sources: 'dockSources', camera: 'dockCamera', layers: 'dockLayers',
  mixer: 'dockMixer', transitions: 'dockTransitions', log: 'dockLog', controls: 'dockControls', voice: 'dockVoice', assist: 'dockAssist',
};
const BOTTOM: DockId[] = ['types', 'sources', 'camera', 'layers', 'mixer', 'transitions', 'log', 'controls', 'voice', 'assist'];
const SPLIT = 5;

export function applyLayout(): void {
  for (const id of DOCK_IDS) {
    const el = document.getElementById(DOCK_EL[id]);
    if (!el) continue; // the tabbed panel is built just after start-up
    if (!el.classList.contains('in-tab')) el.hidden = !prefs.docks[id]; // tabs are shown and hidden by docks/assistants.ts
  }

  const floating = (id: string) => $(id).classList.contains('floating');
  const left = prefs.docks.library && !floating('dockLibrary');
  const right = prefs.docks.slides && !floating('dockSlides');
  $('splitL').hidden = !left;
  $('splitR').hidden = !right;
  const cols: string[] = [];
  if (left) cols.push(`${prefs.sizes.left}px`, `${SPLIT}px`);
  cols.push('minmax(0, 1fr)');
  if (right) cols.push(`${SPLIT}px`, `${prefs.sizes.right}px`);
  $('topRow').style.gridTemplateColumns = cols.join(' ');

  const anyBottom = BOTTOM.some((id) => prefs.docks[id]);
  $('bottomRow').hidden = !anyBottom;
  $('splitB').hidden = !anyBottom;
  const inRow = bottomDocks().some((d) => !d.hidden && !d.classList.contains('floating'));
  $('bottomRow').style.height = inRow ? `${prefs.sizes.bottom}px` : '0';
  $('splitB').hidden = !inRow;

  document.body.classList.toggle('locked', prefs.locked);
  $('statusbar').classList.toggle('off', !prefs.statusBar);
  $('views').classList.toggle('studio', prefs.studioMode);
  $('btnTakeBar').hidden = prefs.studioMode;
  $('btnStudio').setAttribute('aria-pressed', String(prefs.studioMode));
  layoutBottom();
  fitMonitors();
}

const bottomDocks = () => Array.from($('bottomRow').querySelectorAll<HTMLElement>(':scope > .dock'));

/** A drag bar between each pair of visible bottom docks, with the saved widths. */
function layoutBottom(): void {
  const row = $('bottomRow');
  row.querySelectorAll('.split').forEach((b) => b.remove());
  const shown = bottomDocks().filter((d) => !d.hidden && !d.classList.contains('floating'));
  for (const d of bottomDocks()) if (!d.classList.contains('floating')) d.style.flex = prefs.widths[d.id] ? `${prefs.widths[d.id]} 1 ${prefs.widths[d.id]}px` : '';
  shown.slice(1).forEach((right, i) => {
    const left = shown[i];
    const bar = document.createElement('div');
    bar.className = 'split v';
    bar.setAttribute('role', 'separator');
    row.insertBefore(bar, right);
    bar.onpointerdown = (e) => {
      if (prefs.locked) return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      // Freeze every dock at its present width, then move space between the two neighbours.
      const sizes = shown.map((d) => [d, d.getBoundingClientRect().width] as const);
      for (const [d, w] of sizes) { prefs.widths[d.id] = Math.round(w); d.style.flex = `0 0 ${w}px`; }
      const a = left.getBoundingClientRect().width, b = right.getBoundingClientRect().width;
      bar.onpointermove = (m) => {
        const dx = Math.max(130 - a, Math.min(b - 130, m.clientX - e.clientX));
        prefs.widths[left.id] = Math.round(a + dx);
        prefs.widths[right.id] = Math.round(b - dx);
        for (const d of [left, right]) d.style.flex = `0 0 ${prefs.widths[d.id]}px`;
      };
      bar.onpointerup = bar.onpointercancel = () => { bar.onpointermove = null; savePrefs(); };
    };
    bar.ondblclick = () => { if (!prefs.locked) { prefs.widths = {}; savePrefs(); } };
  });
}

/** Sizes the preview canvases so they fill the centre without scrolling. */
export function fitMonitors(): void {
  const area = $('viewArea');
  const studio = prefs.studioMode;
  const stream = document.body.matches('.show-stream, .streaming');
  // Studio Mode: Preview | transitions | Projector on one line, the Stream under the Projector.
  const cols = studio || stream ? 2 : 1;
  const rows = studio && stream ? 2 : 1;
  const side = studio ? 116 : 0;
  const size = (across: number, down: number) => Math.min((area.clientWidth - side - 20) / across, ((area.clientHeight - (down === 2 ? 72 : 48)) / down) * 16 / 9);
  // With the stream open, use whichever arrangement gives bigger screens: stream underneath, or three in a row.
  const three = studio && stream && size(3, 1) > size(cols, rows);
  $('views').classList.toggle('three', three);
  const w = Math.max(96, Math.floor(three ? size(3, 1) : size(cols, rows)));
  area.style.setProperty('--monw', `${w}px`);
}

export function toggleDock(id: DockId): void {
  prefs.docks[id] = !prefs.docks[id];
  savePrefs();
}
export function setStudioMode(value: boolean): void {
  prefs.studioMode = value;
  savePrefs();
}

/** sign = +1 when dragging right/down makes the dock bigger, -1 when it makes it smaller. */
function dragBar(bar: HTMLElement, axis: 'x' | 'y', sign: 1 | -1, read: () => number, write: (v: number) => void, reset: () => void): void {
  bar.addEventListener('pointerdown', (e) => {
    if (prefs.locked) return;
    e.preventDefault();
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('drag');
    const start = axis === 'x' ? e.clientX : e.clientY;
    const startVal = read();
    const move = (m: PointerEvent) => {
      write(startVal + sign * ((axis === 'x' ? m.clientX : m.clientY) - start));
      applyLayout();
    };
    const up = () => {
      bar.classList.remove('drag');
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      bar.removeEventListener('pointercancel', up);
      savePrefs();
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  });
  bar.addEventListener('dblclick', () => {
    if (prefs.locked) return;
    reset();
    applyLayout();
    savePrefs();
  });
}

export function initLayout(): void {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  const maxSide = () => Math.max(200, Math.min(600, window.innerWidth - 500));
  dragBar($('splitL'), 'x', 1, () => prefs.sizes.left, (v) => { prefs.sizes.left = clamp(v, 200, maxSide()); }, () => { prefs.sizes.left = DEFAULT_SIZES.left; });
  dragBar($('splitR'), 'x', -1, () => prefs.sizes.right, (v) => { prefs.sizes.right = clamp(v, 200, maxSide()); }, () => { prefs.sizes.right = DEFAULT_SIZES.right; });
  dragBar($('splitB'), 'y', -1, () => prefs.sizes.bottom, (v) => { prefs.sizes.bottom = clamp(v, 130, Math.max(130, Math.min(500, window.innerHeight - 280))); }, () => { prefs.sizes.bottom = DEFAULT_SIZES.bottom; });

  new ResizeObserver(fitMonitors).observe($('viewArea'));
  new MutationObserver(fitMonitors).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', applyLayout);
  on('prefs', applyLayout);
  applyLayout();
}
