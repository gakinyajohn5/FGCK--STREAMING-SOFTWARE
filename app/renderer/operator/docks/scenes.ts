/** OBS-style Scenes and Sources docks. */
import { withStinger } from '../core/stinger';
import { applyPreset, loadPresets } from '../../../../shell/presets';
import { defaultScenes, makeSource, newId, sanitizeScenes, type Scene, type SceneCollection, type Source, BLEND_MODES, type SourceFilters, FX_KINDS, type SourceFx } from '../../../shared/scenes';
import { WORDS_LAYOUTS, addOnTop, chooseScene, duplicateWords, isWords, readWordsProps, setWordsLayout, wordsLayoutFor } from '../../shared/sceneLayout';
import type { Channel, WordsLayout } from '../../shared/sceneLayout';
import { openFilters } from './filters';
import { openGreenScreen } from './greenScreen';
import { History } from '../core/history';
import { openAddSource } from './addSource';
import { openProperties } from './properties';
import { openTransform, transformItems } from './transform';
import { askText } from '../core/dialogs';
import { cameraControls } from '../core/cameraControls';
import { t } from '../core/i18n';
import { $, note, on, sendStudio } from '../core/ctx';
import { prefs } from '../core/prefs';
import { isOnlineVideo } from '../core/sourceKit';
import { lowerThirdControls, videoControls } from '../core/videoControls';
import { sep, showContextMenu, type MenuItem } from '../core/menu';
import { icon } from '../core/icons';

let col: SceneCollection = defaultScenes();
/** What the projector and stream have now. `col` is the working copy that Preview draws. */
let liveCol: SceneCollection = col;
let pending = false;
const draftListeners = new Set<(c: SceneCollection) => void>();
export const draftScenes = {
  get: async (): Promise<SceneCollection> => structuredClone(col),
  on: (cb: (c: SceneCollection) => void): (() => void) => { draftListeners.add(cb); return () => draftListeners.delete(cb); },
};
const showDraft = (): void => {
  if (pending) storeDraft();
  draftListeners.forEach((cb) => cb(structuredClone(col)));
};
/** Off unless switched on: scene changes wait in Preview for "Send changes live". */
const STRAIGHT_KEY = 'studio:sendStraight';
/** Changes not sent yet, so closing the app does not lose them. */
const DRAFT_KEY = 'studio:sceneDraft';
let sendStraight = false;
try { sendStraight = localStorage.getItem(STRAIGHT_KEY) === 'on'; } catch { /* stays off */ }
const immediate = (): boolean => sendStraight || !prefs.studioMode;
function storeDraft(): void {
  try {
    if (pending) localStorage.setItem(DRAFT_KEY, JSON.stringify(col));
    else localStorage.removeItem(DRAFT_KEY);
  } catch { /* this session only */ }
}
function straightSwitch(): HTMLElement {
  const label = document.createElement('label');
  label.className = 'se-line';
  label.title = 'Off: scene changes wait in Preview until you press "Send changes live".';
  const text = document.createElement('span');
  text.textContent = 'Send straight to live';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = sendStraight;
  box.onchange = () => {
    sendStraight = box.checked;
    try { localStorage.setItem(STRAIGHT_KEY, sendStraight ? 'on' : 'off'); } catch { /* this session only */ }
    if (sendStraight) publishScenes();
  };
  label.append(text, box);
  return label;
}
function markPending(on: boolean): void {
  pending = on;
  storeDraft();
  const bar = document.getElementById('pendingBar');
  if (bar) bar.hidden = !on;
}
export function publishScenes(): void {
  staged.clear();
  if (!pending) return;
  liveCol = structuredClone(col);
  markPending(false);
  void window.studioApi?.setScenes(liveCol);
}
/** "Send changes live" with the chosen stinger. Nothing waiting means nothing to animate. */
function sendWithStinger(): void {
  if (pending) withStinger('scenes', publishScenes);
}
function discardChanges(): void {
  staged.clear();
  col = structuredClone(liveCol);
  markPending(false);
  showDraft();
  render();
}
/** Camera look (zoom, mirror, brightness, contrast, layout) can skip the Preview step. On unless switched off. */
const CAM_LIVE_KEY = 'fgck.cameraLive.v2';
let cameraLive = false;
try { cameraLive = localStorage.getItem(CAM_LIVE_KEY) === 'on'; } catch { /* stays off */ }
const LOOK = ['layout', 'pipCorner', 'mirror', 'zoom', 'brightness', 'contrast'] as const;
let camTimer = 0;
/** Sends only the camera's look to the outputs. Anything else waiting in Preview stays there. */
function sendCameraLook(id: string): void {
  camTimer = 0;
  const find = (c: SceneCollection) => c.scenes.flatMap((x) => x.sources).find((x) => x.id === id);
  const now = find(col), live = find(liveCol);
  if (!now || !live) return; // a camera not yet on the outputs waits for "Send changes live"
  for (const k of LOOK) if (now.props[k] !== undefined) live.props[k] = now.props[k];
  void window.studioApi?.setScenes(liveCol);
}
/** The controls hold the source object they were built with, which a live update replaces: copy by id. */
function cameraChanged(s: Source): void {
  const cur = col.scenes.flatMap((x) => x.sources).find((x) => x.id === s.id);
  if (!cur || cur.locked) return;
  if (cur !== s) {
    for (const k of LOOK) if (s.props[k] !== undefined) cur.props[k] = s.props[k];
    cur.visible = s.visible;
    cur.outputs = s.outputs;
  }
  const live = liveCol.scenes.flatMap((x) => x.sources).find((x) => x.id === s.id);
  // Showing, hiding and "Show on" still follow the Preview rule.
  if (sendStraight) save();
  else if (!cameraLive || !live || live.visible !== cur.visible || live.outputs !== cur.outputs) save();
  if (cameraLive) sendCameraLook(s.id);
  else if (live && !sendStraight) markPending(true);
  showDraft();
}
/** While a slider moves: follow it on the outputs, a few times a second. */
function cameraMoving(s: Source): void {
  const cur = col.scenes.flatMap((x) => x.sources).find((x) => x.id === s.id);
  if (!cur || cur.locked) return;
  for (const k of LOOK) if (s.props[k] !== undefined) cur.props[k] = s.props[k];
  showDraft();
  if (cameraLive && !camTimer) camTimer = window.setTimeout(() => sendCameraLook(s.id), 100);
}
function cameraLiveSwitch(): HTMLElement {
  const label = document.createElement('label');
  label.className = 'se-line';
  const text = document.createElement('span');
  text.textContent = 'Zoom and camera changes go live at once';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = cameraLive;
  box.onchange = () => {
    cameraLive = box.checked;
    try { localStorage.setItem(CAM_LIVE_KEY, cameraLive ? 'on' : 'off'); } catch { /* this session only */ }
  };
  label.append(text, box);
  return label;
}
/** Words are hidden when a full-size picture sits above them. */
function coveringWords(): Source | undefined {
  const list = scene().sources, w = list.map((s) => s.type).lastIndexOf('words');
  return w < 0 ? undefined : list.slice(w + 1).find((s) => s.visible && s.type !== 'audioInput' && s.type !== 'text' && s.w >= 0.9 && s.h >= 0.9);
}
function wordsToFront(): void {
  const list = scene().sources;
  scene().sources = [...list.filter((s) => !isWords(s)), ...list.filter(isWords)];
  save();
}
let lookBtn: HTMLButtonElement | null = null;
let picked = '';
const scene = (): Scene => col.scenes.find((s) => s.id === col.activeSceneId) ?? col.scenes[0];
const source = (): Source | undefined => scene().sources.find((s) => s.id === picked);

/** For the other docks (Library > Media "Add to scene", the camera strip). */
export const sceneCollection = (): SceneCollection => col;
export const activeScene = (): Scene => scene();
export const selectedSource = (): Source | undefined => source();
/** The camera switcher: changes only its own two sources in the live scene. Other unsent edits stay in Preview. */
export function takeCamera(main: Source['props'] | null, pip: Source['props'] | null): void {
  for (const c of [col, liveCol]) applyCamera(c, main, pip);
  void window.studioApi?.setScenes(liveCol);
  showDraft();
  render();
}
/** Preview's scenes with the next camera in place, without changing anything. */
export function previewScenes(main: Source['props'] | null, pip: Source['props'] | null): SceneCollection {
  const copy = structuredClone(col);
  if (main) applyCamera(copy, main, pip);
  return copy;
}
function applyCamera(c: SceneCollection, main: Source['props'] | null, pip: Source['props'] | null): void {
    const sc = c.scenes.find((x) => x.id === liveCol.activeSceneId);
    if (!sc) return;
    for (const [id, name, props] of [['switcher-cam', 'Switcher camera', main], ['switcher-pip', 'Switcher small picture', pip]] as const) {
      const at = sc.sources.findIndex((x) => x.id === id);
      if (!props) { if (at >= 0) sc.sources.splice(at, 1); continue; }
      const item: Source = { id, name, type: 'camera', visible: true, locked: false, outputs: 'both', x: 0, y: 0, w: 1, h: 1, fit: 'cover', opacity: 1, props: { ...props } };
      if (at >= 0) { sc.sources[at] = { ...sc.sources[at], visible: true, props: item.props }; continue; }
      const words = sc.sources.findIndex(isWords);
      sc.sources.splice(words < 0 ? sc.sources.length : words, 0, item);
    }
}
/** Puts new sources on TOP of the active scene (the end of the list) and selects the last one. Nothing else is touched. */
export function addSources(list: Source[]): void {
  if (list.length === 0) return;
  const before = scene().sources.length;
  const all = addOnTop(scene().sources, list, () => newId('src'));
  const old = all.slice(0, before), fresh = all.slice(before);
  const onTop = (s: Source) => s.type === 'text' || s.type === 'browser' || s.type === 'audioInput';
  const w = old.findIndex(isWords);
  if (w >= 0) old.splice(w, 0, ...fresh.filter((s) => !onTop(s)));
  else old.push(...fresh.filter((s) => !onTop(s)));
  scene().sources = [...old, ...fresh.filter(onTop)];
  picked = fresh[fresh.length - 1]?.id ?? picked;
  // Everything new that can be seen waits in Preview until the operator puts it on screen.
  for (const s of fresh) {
    if (s.type !== 'audioInput') staged.add(s.id);
    if (s.type === 'media' || s.type === 'image') Object.assign(s, { x: 0, y: 0, w: 1, h: 1 }); // full screen to start with
  }
  if (scene().sources.length === before) return;
  save();
}

const listeners: (() => void)[] = [];
/** Layers and Audio mixer follow the active scene through this. */
export const onSceneChange = (fn: () => void): void => { listeners.push(fn); };
export type LayerAct = 'up' | 'down' | 'eye' | 'lock' | 'select';
export function actOnSource(id: string, act: LayerAct): void {
  const list = scene().sources, s = list.find((x) => x.id === id);
  if (!s) return;
  if (act === 'select') { picked = id; render(); return; }
  if (act === 'up' || act === 'down') { move(list, s, act === 'up' ? 1 : -1); return; }
  if (act === 'eye') { if (s.locked) return; s.visible = !s.visible; }
  else s.locked = !s.locked;
  save();
}
export function setSourceProps(id: string, props: Source['props']): void {
  const s = scene().sources.find((x) => x.id === id);
  if (!s || s.locked) return;
  s.props = { ...s.props, ...props };
  const live = liveCol.scenes.flatMap((x) => x.sources).find((x) => x.id === id);
  if (live) { live.props = { ...live.props, ...props }; void window.studioApi?.setScenes(liveCol); }
  showDraft();
  render();
}

const hasLook = (s: Scene): boolean => !!s.preset && loadPresets().some((p) => p.id === s.preset);
async function addScene(from?: Scene): Promise<void> {
  const name = await askText(from ? 'Duplicate scene' : 'New scene', 'Name', from ? `${from.name} copy` : `Scene ${col.scenes.length + 1}`);
  if (!name) return;
  const s: Scene = structuredClone(from ?? defaultScenes().scenes[0]);
  s.id = newId('scene');
  s.name = name;
  s.sources.forEach((x) => { x.id = newId('src'); });
  col.scenes.push(s);
  picked = '';
  choose(s);
}
function removeScene(s: Scene): void {
  if (col.scenes.length < 2 || !confirm(`Delete the scene "${s.name}"?`)) return;
  const i = col.scenes.indexOf(s);
  col.scenes.splice(i, 1);
  if (col.activeSceneId === s.id) col.activeSceneId = col.scenes[Math.max(0, i - 1)].id;
  picked = '';
  save();
}
async function rename(item: Scene | Source): Promise<void> {
  const name = await askText('Rename', 'Name', item.name);
  if (!name) return;
  item.name = name;
  save();
}
const removable = (s: Source): boolean => !s.locked;
function restore(type: 'background' | 'words'): void {
  const hidden = scene().sources.filter((s) => s.type === type);
  if (hidden.length) { hidden.forEach((s) => { s.visible = true; }); save(); return; }
  const x = makeSource(type, type === 'background' ? 'Background' : 'Words (songs and verses)');
  if (type === 'background') scene().sources.unshift(x); else scene().sources.push(x);
  save();
}
/** "Show on" for the words that carry Bible verses in the current scene. */
function setBibleOutput(outputs: Source['outputs']): void {
  for (const x of scene().sources) if (x.type === 'words' && x.props.only !== 'song') x.outputs = outputs;
  save();
}
/** A copy of the current scene under a new name. It is not switched to, so nothing changes on screen. */
function copyScene(name: string, arrange?: (s: Scene) => void): void {
  if (col.scenes.some((s) => s.name === name)) return;
  const s: Scene = structuredClone(scene());
  s.id = newId('scene');
  s.name = name;
  s.sources.forEach((x) => { x.id = newId('src'); });
  arrange?.(s);
  col.scenes.push(s);
}
function addChurchScenes(): void {
  for (const name of ['Bible', 'Worship', 'Sermon', 'Announcements']) copyScene(name);
  save();
  note('Added Bible, Worship, Sermon and Announcements. Click one to use it.');
}
/** The top two cameras, captures, videos or pictures side by side, fitted, over the background. */
function addSplitScene(): void {
  const usable = (x: Source) => x.visible && !['background', 'words', 'text', 'audioInput', 'browser'].includes(x.type);
  if (scene().sources.filter(usable).length < 2) { note('Add two things first, for example a camera and a window capture.'); return; }
  if (col.scenes.some((s) => s.name === 'Split screen')) { note('Delete the old Split screen scene first.'); return; }
  copyScene('Split screen', (s) => {
    s.sources.filter(usable).slice(-2).forEach((x, i) => Object.assign(x, { x: i ? 0.505 : 0.01, y: 0.14, w: 0.485, h: 0.72, fit: 'contain' }));
    if (!s.sources.some((x) => x.type === 'background')) s.sources.unshift(makeSource('background', 'Background'));
  });
  save();
  note('Split screen scene added. Click it to use it.');
}
/** A verse sent to Preview needs a words source; a new one carries the verse's name and waits like any new source. */
export function ensureWords(name: string, live = false): void {
  const carries = (x: Source) => x.type === 'words' && x.props.only !== 'song';
  if (!scene().sources.some(carries)) {
    const x = makeSource('words', name);
    if (!live) staged.add(x.id);
    scene().sources.push(x);
    save();
  }
  // A verse sent directly to Live needs its words on air now, even while other changes wait.
  const onAir = liveCol.scenes.find((s) => s.id === liveCol.activeSceneId);
  if (live && !immediate() && onAir && !onAir.sources.some(carries)) {
    onAir.sources.push(makeSource('words', name));
    void window.studioApi?.setScenes(liveCol);
  }
}
export function moveSource(from: string, to: string): void {
  const list = scene().sources, a = list.find((x) => x.id === from), b = list.find((x) => x.id === to);
  if (!a || !b || a === b || a.locked || b.locked) return;
  const i = list.indexOf(b);
  list.splice(list.indexOf(a), 1);
  list.splice(i, 0, a);
  save();
}
function removeSource(s: Source): void {
  if (!removable(s)) return;
  scene().sources = scene().sources.filter((x) => x.id !== s.id);
  if (picked === s.id) picked = '';
  save();
}
function duplicate(s: Source): void {
  if (s.type === 'background') return;
  if (isWords(s)) { scene().sources = duplicateWords(scene().sources, s, () => newId('src')); save(); return; }
  addSources([{ ...structuredClone(s), id: newId('src'), name: `${s.name} copy`, locked: false }]);
}
function properties(s: Source): void {
  if (s.type === 'background') return;
  openProperties(s, col, (next) => {
    scene().sources = scene().sources.map((x) => (x.id === next.id ? next : x));
    save();
    if (next.type === 'camera' && cameraLive) sendCameraLook(next.id);
  });
}
/**
 * Animated lower thirds: opens the control panel and makes sure the scene has the lower-thirds web source on top.
 * The source goes live at once. Other changes waiting in Preview stay there.
 */
async function openLowerThirds(): Promise<void> {
  const api = window.studioApi;
  if (!api?.lowerThirdsPanel) return;
  const r = await api.lowerThirdsPanel();
  if (!r.ok) {
    note(r.error, 6000);
    return;
  }
  const url = r.value.sourceUrl;
  const isLt = (s: Source) => s.type === 'browser' && typeof s.props.url === 'string' && s.props.url.endsWith('/lower%20thirds/browser-source.html');
  let src = col.scenes.flatMap((x) => x.sources).find(isLt);
  if (!src) {
    src = makeSource('browser', t('op.lt.source'), { url });
    scene().sources.push(src);
    picked = src.id;
  }
  // The port can change between runs.
  for (const c of [col, liveCol]) c.scenes.flatMap((x) => x.sources).filter(isLt).forEach((s) => { s.props.url = url; });
  const home = col.scenes.find((x) => x.sources.some((s) => s.id === src.id));
  const liveHome = liveCol.scenes.find((x) => x.id === home?.id);
  if (immediate() && liveHome && !liveHome.sources.some(isLt)) liveHome.sources.push(structuredClone(src));
  void api.setScenes(liveCol);
  showDraft();
  render();
  note(t('op.lt.added'), 4000);
}
const addCamera = (): void => openAddSource(col, addSources, 'camera');

// Undo covers scenes and their sources. Which scene is chosen is not a step.
const history = new History<Scene[]>();
let undoBtn: HTMLButtonElement | null = null;
let redoBtn: HTMLButtonElement | null = null;
function remember(): void {
  history.record(col.scenes);
  showHistory();
}
function showHistory(): void {
  if (undoBtn) undoBtn.disabled = !history.canUndo;
  if (redoBtn) redoBtn.disabled = !history.canRedo;
}
function step(way: 'undo' | 'redo'): void {
  const scenes = history[way]();
  if (!scenes) return;
  const active = scenes.some((x) => x.id === col.activeSceneId) ? col.activeSceneId : scenes[0]!.id;
  col = { scenes, activeSceneId: active };
  save();
}
function addHistoryControls(): void {
  const make = (label: string, tip: string, way: 'undo' | 'redo') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cbtn';
    b.title = tip;
    b.dataset.noi18n = '';
    b.textContent = label;
    b.onclick = () => step(way);
    document.querySelector('#dockControls .ctl')?.append(b);
    return b;
  };
  undoBtn = make('Undo', 'Undo a scene or source change (Ctrl+Z)', 'undo');
  redoBtn = make('Redo', 'Redo (Ctrl+Y)', 'redo');
  window.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (!(e.ctrlKey || e.metaKey) || e.altKey || (key !== 'z' && key !== 'y')) return;
    // Text boxes keep their own undo, and an open window must be closed first.
    const el = e.target as HTMLElement;
    if (el.isContentEditable || el.closest('input, textarea, select') || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    step(key === 'y' || e.shiftKey ? 'redo' : 'undo');
  });
  showHistory();
}
function save(): void {
  syncLinks();
  remember();
  render();
  showDraft();
  publishLive();
}
/** Live-first: everything goes out at once, except a camera's look when it is being previewed first. */
function publishLive(): void {
  if (!immediate()) {
    markPending(JSON.stringify(col) !== JSON.stringify(liveCol));
    return;
  }
  if (sendStraight) staged.clear();
  const next = structuredClone(col);
  // New videos and pictures wait in Preview until "Put on screen".
  for (const sc of next.scenes) sc.sources = sc.sources.filter((x) => !staged.has(x.id));
  let held = col.scenes.some((sc) => sc.sources.some((x) => staged.has(x.id)));
  for (const cam of next.scenes.flatMap((x) => x.sources)) {
    const was = liveCol.scenes.flatMap((x) => x.sources).find((x) => x.id === cam.id);
    if (cam.type !== 'camera' || !was || cameraLive || sendStraight) continue;
    for (const k of [...LOOK, 'transform'] as const) {
      const [from, to] = (k === 'transform' ? [was, cam] : [was.props, cam.props]) as unknown as Record<string, unknown>[];
      if (JSON.stringify(from![k]) === JSON.stringify(to![k])) continue;
      to![k] = structuredClone(from![k]);
      held = true;
    }
  }
  liveCol = next;
  markPending(held);
  void window.studioApi?.setScenes(liveCol);
}
function move<T>(a: T[], item: T, by: number): void {
  if ((item as { locked?: boolean }).locked === true) return; // a locked source stays where it is
  const i = a.indexOf(item), j = i + by;
  if (i < 0 || j < 0 || j >= a.length) return;
  a.splice(i, 1);
  a.splice(j, 0, item);
  save();
}
/**
 * Clicking a scene ONLY changes which scene is active, so only that scene's sources are shown.
 * It never overwrites or resets anything (no background or layout preset). The preset is the separate "Apply look" button.
 */
function choose(s: Scene): void {
  col = chooseScene(col, s.id);
  save();
}
/** Optional and explicit: applies the scene's saved look (background, layouts) from the church profile preset. */
function applyLook(s: Scene): void {
  const p = loadPresets().find((x) => x.id === s.preset);
  if (p) applyPreset(p, sendStudio);
}
function suggestScenes(x: number, y: number): void {
  showContextMenu(x, y, loadPresets().map((p) => ({
    label: p.name,
    run: () => {
      const s: Scene = { ...structuredClone(defaultScenes().scenes[0]), id: newId('scene'), name: p.name, preset: p.id };
      col.scenes.push(s);
      choose(s);
      applyLook(s);
    },
  })));
}

const LAYOUTS: [string, [number, number, number, number]][] = [
  ['Full', [0, 0, 1, 1]], ['Left half', [0, 0, 0.5, 1]], ['Right half', [0.5, 0, 0.5, 1]],
  ['Top half', [0, 0, 1, 0.5]], ['Bottom half', [0, 0.5, 1, 0.5]], ['Lower third', [0, 0.72, 1, 0.28]], ['Corner', [0.68, 0.66, 0.3, 0.3]],
];
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** Position and size choices for the right-click menu (replaces the strip that used to sit under the Sources dock). */
function positionItems(s: Source): { label: string; disabled?: boolean; run: () => void }[] {
  const set = (x: number, y: number, w: number, h: number) => { s.x = x; s.y = y; s.w = w; s.h = h; save(); };
  const items: { label: string; disabled?: boolean; run: () => void }[] = LAYOUTS.map(([label, [x, y, w, h]]) => ({ label, disabled: s.locked, run: () => set(x, y, w, h) }));
  items.push(
    { label: 'Bigger', disabled: s.locked, run: () => { const w = clamp(s.w * 1.1, 0.05, 1), h = clamp(s.h * 1.1, 0.05, 1); set(clamp(s.x - (w - s.w) / 2, 0, 1 - w), clamp(s.y - (h - s.h) / 2, 0, 1 - h), w, h); } },
    { label: 'Smaller', disabled: s.locked, run: () => { const w = clamp(s.w / 1.1, 0.05, 1), h = clamp(s.h / 1.1, 0.05, 1); set(s.x + (s.w - w) / 2, s.y + (s.h - h) / 2, w, h); } },
    { label: 'Move left', disabled: s.locked, run: () => set(clamp(s.x - 0.03, -s.w + 0.05, 0.95), s.y, s.w, s.h) },
    { label: 'Move right', disabled: s.locked, run: () => set(clamp(s.x + 0.03, -s.w + 0.05, 0.95), s.y, s.w, s.h) },
    { label: 'Move up', disabled: s.locked, run: () => set(s.x, clamp(s.y - 0.03, -s.h + 0.05, 0.95), s.w, s.h) },
    { label: 'Move down', disabled: s.locked, run: () => set(s.x, clamp(s.y + 0.03, -s.h + 0.05, 0.95), s.w, s.h) },
  );
  return items;
}

/** Camera, video and lower-third controls open in a small window from the right-click menu. */
function controlsFor(s: Source): HTMLElement | null {
  if (s.type === 'camera') return cameraControls(s, { change: () => cameraChanged(s), input: () => cameraMoving(s) });
  if (isOnlineVideo(s)) return videoControls(s, { change: save });
  if (s.type === 'text' && s.props.lt === true) return lowerThirdControls(s, { change: save });
  return null;
}
function openControls(s: Source): void {
  const body = controlsFor(s);
  if (!body) return;
  const d = document.createElement('dialog');
  d.className = 'src-controls';
  const title = document.createElement('h2');
  title.textContent = s.name;
  const close = document.createElement('button');
  close.className = 'plain';
  close.textContent = 'Close';
  close.onclick = () => d.close();
  d.onclose = () => d.remove();
  d.append(title, body, close);
  document.body.append(d);
  d.showModal();
}

const COLOURS: [string, string][] = [['Red', '#8c3a3f'], ['Yellow', '#83823a'], ['Green', '#35803b'], ['Teal', '#32808a'], ['Blue', '#3b3c8f'], ['Purple', '#7d378a'], ['Grey', '#6b6e76']];
let copiedSource: Source | null = null;
let copiedLook: { filters?: SourceFilters; opacity: number; blend?: Source['blend'] } | null = null;
function moveEnd(s: Source, top: boolean): void {
  const rest = scene().sources.filter((x) => x !== s);
  scene().sources = top ? [...rest, s] : [s, ...rest];
  save();
}

function fxItems(s: Source, key: 'showFx' | 'hideFx'): MenuItem[] {
  const now = s[key];
  const name = (k: string) => (k === 'wipe' ? 'Soft wipe' : k === 'black' ? 'Fade through black' : k[0].toUpperCase() + k.slice(1));
  return [
    { label: 'None', radio: true, checked: !now, run: () => { delete s[key]; save(); } },
    ...FX_KINDS.map((kind): MenuItem => ({ label: name(kind), radio: true, checked: now?.kind === kind, run: () => { s[key] = { kind, ms: now?.ms ?? 300 }; save(); } })),
    sep(),
    ...[150, 300, 700, 1500].map((ms): MenuItem => ({ label: `${ms} ms`, radio: true, checked: now?.ms === ms, disabled: !now, run: () => { if (now) { s[key] = { ...now, ms } as SourceFx; save(); } } })),
  ];
}
function customColour(s: Source): void {
  const input = document.createElement('input');
  input.type = 'color';
  input.value = s.color ?? '#284cb8';
  input.onchange = () => { s.color = input.value; save(); };
  input.click();
}
/** PNG of the source's own picture, at its own size, without the other layers. */
function screenshot(s: Source): void {
  const el = document.querySelector(`#monPreview [data-source-id="${CSS.escape(s.id)}"]`)?.querySelector<HTMLVideoElement | HTMLImageElement | HTMLCanvasElement>('video, img, canvas');
  const c = document.createElement('canvas');
  c.width = (el instanceof HTMLVideoElement ? el.videoWidth : el instanceof HTMLImageElement ? el.naturalWidth : el?.width) ?? 0;
  c.height = (el instanceof HTMLVideoElement ? el.videoHeight : el instanceof HTMLImageElement ? el.naturalHeight : el?.height) ?? 0;
  if (!el || !c.width || !c.height) { note('No picture to save yet. Show the source in Preview first.'); return; }
  try {
    c.getContext('2d')?.drawImage(el, 0, 0);
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = `${s.name.replace(/[^\w -]+/g, '')}-${Date.now()}.png`;
    a.click();
  } catch {
    note('This picture cannot be copied. For a picture file, use the original file.');
  }
}

/** A second copy that stays in step with the original: place it in any scene. */
function pasteReference(): void {
  if (!copiedSource) return;
  const link = copiedSource.link ?? newId('link');
  copiedSource.link = link;
  for (const x of col.scenes.flatMap((y) => y.sources)) if (x.id === copiedSource.id) x.link = link;
  addSources([{ ...structuredClone(copiedSource), id: newId('src'), link, locked: false }]);
}
/** Edits happen in the active scene; its linked sources carry them to the other scenes. */
function syncLinks(): void {
  for (const from of scene().sources) {
    if (!from.link) continue;
    for (const to of col.scenes.flatMap((x) => x.sources)) {
      if (to === from || to.link !== from.link) continue;
      Object.assign(to, structuredClone({ name: from.name, props: from.props, filters: from.filters, sharp: from.sharp }));
    }
  }
}

function sourceMenu(s: Source): MenuItem[] {
  const list = scene().sources;
  return [
    { label: 'Add source', icon: 'plus', run: () => openAddSource(col, addSources) },
    { label: 'Screenshot (source)', disabled: !['camera', 'display', 'window', 'media', 'image', 'slideshow', 'ndi'].includes(s.type), run: () => screenshot(s) },
    { label: 'Show transition', disabled: s.locked || isWords(s) || s.type === 'background', submenu: fxItems(s, 'showFx') },
    { label: 'Hide transition', disabled: s.locked || isWords(s) || s.type === 'background', submenu: fxItems(s, 'hideFx') },
    sep(),
    { label: 'Properties', icon: 'gear', disabled: s.type === 'background', run: () => properties(s) },
    ...(controlsFor(s) ? [{ label: 'Live controls', icon: 'sliders' as const, disabled: s.locked, run: () => openControls(s) }] : []),
    ...(isWords(s) ? [{ label: 'Reset words position', disabled: s.locked, run: () => { s.x = 0; s.y = 0; s.w = 1; s.h = 1; save(); } }] : []),
    { label: 'Rename', icon: 'rename', run: () => void rename(s) },
    { label: 'Duplicate', icon: 'copy', disabled: s.type === 'background', run: () => duplicate(s) },
    sep(),
    { label: s.visible ? 'Hide' : 'Show', icon: s.visible ? 'eyeOff' : 'eye', disabled: s.locked, run: () => { s.visible = !s.visible; save(); } },
    { label: s.locked ? 'Unlock' : 'Lock', icon: s.locked ? 'unlock' : 'lock', run: () => { s.locked = !s.locked; save(); } },
    { label: 'Order', icon: 'up', disabled: s.locked, submenu: [
      { label: 'Move up', run: () => move(list, s, 1) },
      { label: 'Move down', run: () => move(list, s, -1) },
      { label: 'Move to top', run: () => moveEnd(s, true) },
      { label: 'Move to bottom', run: () => moveEnd(s, false) },
    ] },
    { label: 'Set colour', submenu: [
      { label: 'Clear', radio: true, checked: !s.color, run: () => { delete s.color; save(); } },
      ...COLOURS.map(([label, c]): MenuItem => ({ label, swatch: c, radio: true, checked: s.color === c, run: () => { s.color = c; save(); } })),
      { label: 'Custom colour...', run: () => customColour(s) },
    ] },
    { label: 'Scale filtering', disabled: s.locked || isWords(s) || s.type === 'background', submenu: [
      { label: 'Smooth', radio: true, checked: !s.sharp, run: () => { delete s.sharp; save(); } },
      { label: 'Sharp (point)', radio: true, checked: !!s.sharp, run: () => { s.sharp = true; save(); } },
    ] },
    { label: 'Blending mode', disabled: s.locked || isWords(s) || s.type === 'background', submenu: BLEND_MODES.map((m): MenuItem => ({ label: m === 'plus-lighter' ? 'Additive' : m[0].toUpperCase() + m.slice(1), radio: true, checked: (s.blend ?? 'normal') === m, run: () => { s.blend = m; save(); } })) },
    sep(),
    { label: 'Copy', icon: 'copy', disabled: s.type === 'background', run: () => { copiedSource = structuredClone(s); } },
    { label: 'Paste (duplicate)', disabled: !copiedSource || isWords(copiedSource), run: () => { if (copiedSource) addSources([{ ...structuredClone(copiedSource), id: newId('src'), name: `${copiedSource.name} copy`, locked: false }]); } },
    { label: 'Paste (reference)', disabled: !copiedSource || isWords(copiedSource) || copiedSource.type === 'background', run: pasteReference },
    { label: 'Green screen', disabled: s.locked || (s.type !== 'camera' && s.type !== 'ndi'), run: () => openGreenScreen(s, scene().sources, (type, name, props) => ({ ...makeSource(type, name, props), id: newId('src') }), save) },
    { label: 'Filters', icon: 'sliders', disabled: s.locked || isWords(s) || s.type === 'background', run: () => openFilters(s, save) },
    { label: 'Copy filters', run: () => { copiedLook = structuredClone({ filters: s.filters, opacity: s.opacity, blend: s.blend }); } },
    { label: 'Paste filters', disabled: !copiedLook || s.locked || isWords(s) || s.type === 'background', run: () => { if (copiedLook) { Object.assign(s, structuredClone(copiedLook)); save(); } } },
    sep(),
    { label: 'Position and size', icon: 'move', disabled: s.locked, submenu: positionItems(s) },
    { label: 'Align on screen', disabled: s.locked, submenu: ['Top', 'Middle', 'Bottom'].flatMap((v, row) => ['left', 'centre', 'right'].map((h, col): MenuItem => ({ label: `${v} ${h}`, run: () => { s.x = (1 - s.w) * (col / 2); s.y = (1 - s.h) * (row / 2); save(); } }))) },
    { label: 'Transform', icon: 'rotate', disabled: s.locked, submenu: transformItems(s, save) },
    { label: 'Show on', icon: 'cast', disabled: s.locked, submenu: (['both', 'screen', 'stream'] as const).map((o) => ({ label: o === 'screen' ? 'Projector' : o === 'both' ? 'Both' : 'Stream', radio: true, checked: s.outputs === o, run: () => { s.outputs = o; save(); } })) },
    ...(isWords(s) ? [{ label: t('op.w.layout'), icon: 'text' as const, disabled: s.locked, submenu: WORDS_LAYOUTS.map((l) => ({ label: t(`op.w.layout.${l}`), radio: true, checked: readWordsProps(s.props).layout === l, run: () => { s.props = { ...s.props, layout: l }; save(); } })) }] : []),
    sep(),
    { label: s.locked ? 'Remove (unlock first)' : 'Remove', icon: 'trash', disabled: !removable(s), run: () => removeSource(s) },
  ];
}

async function toggleNdi(): Promise<void> {
  const api = window.studioApi, now = await api?.getNdiOutput();
  if (!api || !now) return;
  const next = await api.setNdiOutput(!now.on);
  alert(next.available ? `NDI output "${next.name}": ${next.on ? 'on' : 'off'}` : `NDI not available: ${next.reason ?? ''}`);
}

/** Quick words layout selector on the Preview: it acts on the output the Preview is showing (Projector or Stream). */
function renderWordsPicker(): void {
  const pick = document.getElementById('wordsLayoutPick') as HTMLSelectElement | null;
  if (!pick) return;
  const ch: Channel = prefs.liveView === 'stream' ? 'stream' : 'screen';
  if (pick.options.length === 0) {
    for (const l of WORDS_LAYOUTS) pick.append(new Option(t(`op.w.layout.${l}`), l));
    pick.onchange = () => {
      const channel: Channel = prefs.liveView === 'stream' ? 'stream' : 'screen';
      const target = scene().sources.find((x) => isWords(x) && (x.outputs === channel || x.outputs === 'both'));
      if (!target || target.locked) return;
      scene().sources = setWordsLayout(scene().sources, channel, pick.value as WordsLayout, () => newId('src'));
      save();
    };
  }
  const target = scene().sources.find((x) => isWords(x) && (x.outputs === ch || x.outputs === 'both'));
  pick.disabled = !target || target.locked;
  pick.title = target?.locked ? t('op.sc.locked') : t('op.pv.layout.tip', { output: ch === 'screen' ? t('op.bg.projector') : t('op.bg.stream') });
  const now = wordsLayoutFor(scene().sources, ch);
  if (pick.value !== now) pick.value = now;
}

function button(text: string, title: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'tool';
  if (text.startsWith('<svg')) b.innerHTML = text; else b.textContent = text;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.onclick = (e) => { e.stopPropagation(); run(); };
  return b;
}
function row(name: string, selected: boolean, click: () => void, ren: () => void, menu: (e: MouseEvent) => void, dbl?: () => void): HTMLLIElement {
  const li = document.createElement('li');
  li.tabIndex = 0;
  li.className = selected ? 'sel' : '';
  const label = document.createElement('span');
  label.className = 'ln';
  label.style.flex = '1';
  label.textContent = name;
  li.append(label);
  li.onclick = click;
  li.ondblclick = (e) => { e.stopPropagation(); (dbl ?? ren)(); };
  li.onkeydown = (e) => { if (e.key === 'F2') ren(); else if (e.key === 'Enter') { e.preventDefault(); click(); } };
  li.oncontextmenu = (e) => { e.preventDefault(); menu(e); };
  return li;
}

/** Camera dock: zoom, mirror, layout and so on for the selected (or first) camera of the scene. */
let camKey = '';
function renderCameraDock(): void {
  const body = document.getElementById('cameraBody');
  if (!body) return;
  const sel = source(), s = sel?.type === 'camera' ? sel : scene().sources.find((x) => x.type === 'camera');
  const key = s ? `${s.id}|${s.locked}|${s.name}` : 'none';
  // The Camera dock only exists while the scene has a camera source (Sources > + > Camera).
  const dock = document.getElementById('dockCamera');
  if (dock) dock.style.display = s ? '' : 'none';
  if (key === camKey) return;
  camKey = key;
  if (!s) {
    const add = document.createElement('button');
    add.className = 'plain';
    add.textContent = 'Add a camera';
    add.onclick = addCamera;
    body.replaceChildren(add);
    return;
  }
  const title = document.createElement('b');
  title.textContent = s.locked ? `${s.name} (locked)` : s.name;
  const controls = cameraControls(s, { change: () => cameraChanged(s), input: () => cameraMoving(s) });
  controls.inert = s.locked;
  body.replaceChildren(title, cameraLiveSwitch(), controls);
}

function render(): void {
  listeners.forEach((fn) => fn());
  const cover = coveringWords(), warn = document.getElementById('coverBar');
  if (warn) { warn.hidden = !cover; warn.querySelector('span')!.textContent = cover ? `Words are hidden behind “${cover.name}”.` : ''; }
  renderCameraDock();
  drawBox();
  renderWordsPicker();
  if (lookBtn) { lookBtn.disabled = !hasLook(scene()); lookBtn.title = hasLook(scene()) ? t('op.sc.applyLook.tip') : t('op.sc.lookNone'); }
  $('presets').replaceChildren(...col.scenes.map((s) =>
    row(s.name, s === scene(), () => { if (s !== scene()) choose(s); }, () => void rename(s), (e) =>
      showContextMenu(e.clientX, e.clientY, [
        { label: t('op.sc.applyLook'), disabled: !hasLook(s), run: () => applyLook(s) },
        { label: 'Rename', run: () => void rename(s) },
        { label: 'Duplicate', run: () => void addScene(s) },
        { label: 'Remove', disabled: col.scenes.length < 2, run: () => removeScene(s) },
      ]))));
  // Stored bottom to top; shown top first, as in OBS.
  $('sources').replaceChildren(...[...scene().sources].reverse().filter((s) => s.type !== 'background' && s.type !== 'words').map((s) => {
    const li = row(s.name, s.id === picked, () => { picked = s.id; render(); }, () => void rename(s), (e) => {
      picked = s.id;
      render();
      showContextMenu(e.clientX, e.clientY, sourceMenu(s));
    }, () => { picked = s.id; render(); properties(s); });
    li.draggable = !s.locked;
    if (s.color) li.style.background = s.color;
    li.ondragstart = (e) => e.dataTransfer?.setData('text/plain', s.id);
    li.ondragover = (e) => e.preventDefault();
    li.ondrop = (e) => {
      e.preventDefault();
      const list = scene().sources, from = list.find((x) => x.id === e.dataTransfer?.getData('text/plain'));
      if (!from || from === s || from.locked || s.locked) return; // locked sources do not move, and nothing is dropped onto them
      const to = list.indexOf(s);
      list.splice(list.indexOf(from), 1);
      list.splice(to, 0, from);
      save();
    };
    if (s.type === 'media' || (s.type as string) === 'video-online') {
      const muted = s.props.muted === true;
      li.append(button(icon(muted ? 'mute' : 'speaker'), muted ? 'Unmute' : 'Mute', () => { if (!s.locked) setSourceProps(s.id, { muted: !muted }); }));
    }
    li.append(
      button(icon(s.visible ? 'eye' : 'eyeOff'), s.visible ? 'Hide' : 'Show', () => { if (!s.locked) { s.visible = !s.visible; save(); } }),
      button(icon(s.locked ? 'lock' : 'unlock'), s.locked ? 'Unlock' : 'Lock', () => { s.locked = !s.locked; save(); }),
    );
    return li;
  }));
}

/** Box for the selected source on the Preview: drag to move, corners to resize. */
const box = document.createElement('div');
box.className = 'src-box';
function drawBox(): void {
  const s = source(), mon = document.getElementById('monPreview'), stage = mon;
  if (!mon || !stage) return;
  if (!s || s.locked || !s.visible || s.type === 'audioInput') { box.remove(); return; }
  if (box.parentElement !== mon) mon.append(box);
  const r = stage.getBoundingClientRect(), m = mon.getBoundingClientRect();
  box.style.transform = s.rot ? `rotate(${s.rot}deg)` : '';
  Object.assign(box.style, { left: `${r.left - m.left + s.x * r.width}px`, top: `${r.top - m.top + s.y * r.height}px`, width: `${s.w * r.width}px`, height: `${s.h * r.height}px` });
}
box.onpointerdown = (down) => {
  const s = source(), stage = document.getElementById('monPreview');
  if (!s || s.locked || !stage) return;
  down.preventDefault();
  down.stopPropagation();
  const r = stage.getBoundingClientRect(), from = { x: s.x, y: s.y, w: s.w, h: s.h };
  const corner = (down.target as HTMLElement).dataset.c;
  box.setPointerCapture(down.pointerId);
  box.onpointermove = (e) => {
    const dx = (e.clientX - down.clientX) / r.width, dy = (e.clientY - down.clientY) / r.height;
    if (!corner) { s.x = from.x + dx; s.y = from.y + dy; }
    else {
      s.w = Math.max(0.05, from.w + (corner.includes('w') ? -dx : corner.includes('e') ? dx : 0));
      s.h = Math.max(0.05, from.h + (corner.includes('n') ? -dy : corner.includes('s') ? dy : 0));
      if (e.shiftKey && corner.length === 2) s.h = from.h * (s.w / from.w); // Shift keeps the shape
      if (corner.includes('w')) s.x = from.x + from.w - s.w;
      if (corner.includes('n')) s.y = from.y + from.h - s.h;
    }
    drawBox();
  };
  box.onpointerup = box.onpointercancel = () => { box.onpointermove = null; save(); };
};
for (const c of ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w']) {
  const h = document.createElement('i');
  h.dataset.c = c;
  box.append(h);
}

export function initScenes(): void {
  const look = button(t('op.sc.applyLook'), t('op.sc.applyLook.tip'), () => applyLook(scene()));
  look.classList.add('txt');
  lookBtn = look;
  $('sceneTools').append(
    button(icon('plus'), 'Add scene', () => void addScene()),
    button(icon('minus'), 'Remove scene', () => removeScene(scene())),
    button(icon('up'), 'Move scene up', () => move(col.scenes, scene(), -1)),
    button(icon('down'), 'Move scene down', () => move(col.scenes, scene(), 1)),
    look,
  );
  // Suggestions and reset are hidden: right-click an empty spot in the Scenes list.
  const list = $('presets');
  list.oncontextmenu = (e) => {
    if (e.target !== list) return;
    e.preventDefault();
    showContextMenu(e.clientX, e.clientY, [
      { label: 'Add a suggested scene  ▸', run: () => suggestScenes(e.clientX, e.clientY) },
      { label: 'Reset scenes (start with one empty scene)', run: () => { if (confirm('Remove all scenes and sources and start with one empty scene?')) { col = defaultScenes(); picked = ''; save(); } } },
    ]);
  };
  // Right-click on the Preview, like OBS: the source under the pointer gets its menu.
  const mon = document.getElementById('monPreview');
  mon?.addEventListener('contextmenu', (e) => {
    const r = mon.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    const at = (ok: (x: Source) => boolean) => [...scene().sources].reverse().find((x) => x.visible && ok(x) && fx >= x.x && fx <= x.x + x.w && fy >= x.y && fy <= x.y + x.h);
    // cameras and pictures first, then what is already chosen, then words and background
    const s = at((x) => x.type !== 'background' && x.type !== 'words') ?? source() ?? at(() => true);
    if (!s) return;
    e.preventDefault();
    e.stopPropagation();
    picked = s.id;
    render();
    showContextMenu(e.clientX, e.clientY, sourceMenu(s));
  });
  document.getElementById('sendLive')!.onclick = sendWithStinger;
  document.getElementById('discardLive')!.onclick = discardChanges;
  document.getElementById('wordsFront')!.onclick = wordsToFront;
  on('prefs', () => { if (!prefs.studioMode) publishScenes(); });
  $('sourceTools').append(button(icon('plus'), 'Add source', () => openAddSource(col, addSources)));
  const textButton = (label: string, run: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'plain';
    b.textContent = label;
    b.onclick = run;
    return b;
  };
  $('sourceTools').append(Object.assign(textButton('Split screen', addSplitScene), { className: 'plain split-screen' }), Object.assign(textButton('Church scenes', addChurchScenes), { className: 'plain church-scenes' }), straightSwitch());
  document.getElementById('bibleOutput')?.addEventListener('change', (e) => setBibleOutput((e.target as HTMLSelectElement).value as Source['outputs']));
  const srcList = $('sources');
  $('sourceTools').append(button(icon('trash'), 'Delete the selected source', () => {
    const s = source();
    if (!s) note('Click a source first, then press the bin.');
    else if (s.locked) note('That source is locked. Unlock it first.');
    else removeSource(s);
  }));
  // Clicking redraws the rows, so keep the keyboard on the list itself: the Delete key then works.
  srcList.tabIndex = -1;
  srcList.addEventListener('click', () => srcList.focus());
  srcList.addEventListener('keydown', (e) => {
    const s = source();
    if (!s) return;
    if (e.key === 'Delete') { removeSource(s); return; }
    if (!e.ctrlKey) return;
    const key = e.key.toLowerCase();
    // the same keys as OBS
    const act = ({ r: 'Reset Transform', f: 'Fit to screen', s: 'Stretch to screen', d: 'Center to screen' } as Record<string, string>)[key];
    if (act) transformItems(s, save).find((x) => x.label === act && !x.disabled)?.run();
    else if (key === 'c' && s.type !== 'background') copiedSource = structuredClone(s);
    else if (key === 'v' && copiedSource && !isWords(copiedSource)) addSources([{ ...structuredClone(copiedSource), id: newId('src'), name: `${copiedSource.name} copy`, locked: false }]);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  srcList.oncontextmenu = (e) => {
    if (e.target !== srcList) return;
    e.preventDefault();
    showContextMenu(e.clientX, e.clientY, [
      { label: 'Add source', icon: 'plus', run: () => openAddSource(col, addSources) },
      { label: 'Add camera', icon: 'camera', run: addCamera },
      { label: 'Add lower third from a picture or video', icon: 'image', run: () => openAddSource(col, addSources, 'image') },
      { label: 'Add lower third from a web link', icon: 'cast', run: () => openAddSource(col, addSources, 'browser') },
      sep(),
      // Only offered when one is missing or hidden, so a saved scene can always be repaired.
      ...(['background', 'words'] as const).filter((type) => !scene().sources.some((x) => x.type === type && x.visible))
        .map((type) => ({ label: type === 'background' ? 'Show the background again' : 'Show the song and verse words again', run: () => restore(type) })),
      { label: 'Turn NDI output on or off', icon: 'cast', run: () => void toggleNdi() },
    ]);
  };
  const ltBtn = document.createElement('button');
  ltBtn.className = 'cbtn';
  ltBtn.title = t('op.lt.tip');
  ltBtn.innerHTML = `${icon('badge')}<span class="cl">${t('op.lt.btn')}</span>`;
  ltBtn.onclick = () => void openLowerThirds();
  document.querySelector('#dockControls .ctl')?.append(ltBtn);
  addHistoryControls();
  // Old installs saved the church's service types as ready-made scenes. If they were never touched
  // (every scene has a preset and only the two built-in sources), start with one empty scene instead.
  const untouched = (c: SceneCollection) => c.scenes.length > 0 && c.scenes.every((s) => s.preset && s.sources.length === 2 && s.sources.every((x) => x.type === 'background' || x.type === 'words'));
  const load = (c: SceneCollection) => { if (untouched(c)) { col = defaultScenes(); void window.studioApi?.setScenes(col); } else if (!pending) col = c; remember(); liveCol = structuredClone(c.scenes.length && !untouched(c) ? c : col); if (!pending) markPending(false); showDraft(); render(); };
  window.addEventListener('resize', drawBox);
  on('prefs', renderWordsPicker); // the Preview switched between Projector and Stream
  let draft: string | null = null;
  try { draft = localStorage.getItem(DRAFT_KEY); } catch { /* none */ }
  window.studioApi?.onScenes(load);
  void window.studioApi?.getScenes().then((c) => {
    load(c);
    if (!draft) return;
    try { col = sanitizeScenes(JSON.parse(draft)); } catch { return; }
    if (immediate()) { markPending(true); publishScenes(); } else markPending(JSON.stringify(col) !== JSON.stringify(liveCol));
    showDraft();
    render();
  });
  render();
}

/** Add-on dock commands: act on the live outputs at once, and keep the preview in step. False if refused. */
export function commandScene(id: string): boolean {
  if (!liveCol.scenes.some((s) => s.id === id)) return false;
  col = chooseScene(col, id);
  liveCol = chooseScene(liveCol, id);
  void window.studioApi?.setScenes(liveCol);
  showDraft();
  render();
  return true;
}
export function commandSource(id: string, change: { visible?: boolean; muted?: boolean }): boolean {
  let done = false;
  for (const c of new Set([col, liveCol])) {
    for (const s of c.scenes.flatMap((x) => x.sources)) {
      if (s.id !== id || s.locked) continue;
      if (change.visible !== undefined) s.visible = change.visible;
      if (change.muted !== undefined) s.props = { ...s.props, muted: change.muted };
      done = true;
    }
  }
  if (done) { void window.studioApi?.setScenes(liveCol); showDraft(); render(); }
  return done;
}
export const liveSceneId = (): string => liveCol.activeSceneId;

// ---- media player bar: what it shows and what it can do
const staged = new Set<string>();
const media = () => scene().sources.filter((x) => x.type === 'media' || x.type === 'image');
export function playerState(): { item: Source | undefined; waiting: boolean; count: number } {
  const list = media();
  const item = [...list].reverse().find((x) => x.visible);
  return { item: item ?? list[list.length - 1], waiting: !!item && staged.has(item.id), count: list.length };
}
export const putOnScreen = (): void => sendWithStinger();
/** Pause, play or jump: goes to every screen showing this video. */
export function playerSet(id: string, props: Record<string, unknown>): void {
  for (const c of [col, liveCol]) for (const x of c.scenes.flatMap((y) => y.sources)) if (x.id === id) Object.assign(x.props, props);
  void window.studioApi?.setScenes(liveCol);
  showDraft();
}
/** Previous or next video or picture. It waits in Preview if it has not been on screen yet. */
export function playerStep(by: number): void {
  const list = media();
  if (list.length < 2) return;
  const now = list.findIndex((x) => x.id === playerState().item?.id);
  const to = list[(now + by + list.length) % list.length]!;
  for (const x of list) x.visible = x === to;
  save();
}
