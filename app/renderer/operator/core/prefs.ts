/** Interface preferences kept on this computer. Never contains a stream key or any secret. */
import { STORE_ID } from '../../../../config/churchProfile';
import { emit } from './ctx';
import { cleanPresets, type DockPreset } from './dockPresetsModel';

export type DockId = 'library' | 'slides' | 'types' | 'sources' | 'camera' | 'layers' | 'mixer' | 'transitions' | 'log' | 'controls' | 'voice' | 'assist';
export const DOCK_IDS: DockId[] = ['library', 'slides', 'types', 'sources', 'camera', 'layers', 'mixer', 'transitions', 'log', 'controls', 'voice', 'assist'];
export const DOCK_NAMES: Record<DockId, string> = {
  camera: 'Camera',
  library: 'Library (songs and Bible)',
  slides: 'Slides',
  types: 'Service types',
  sources: 'Sources',
  layers: 'Layers',
  mixer: 'Audio mixer',
  transitions: 'Transitions',
  log: 'Service log',
  controls: 'Controls',
  voice: 'Voice (listens for Bible verses)',
  assist: 'Verses, Voice, Songs and Notes',
};

export type ActionId =
  | 'prev' | 'next' | 'take' | 'words' | 'panic' | 'blackScreen' | 'blackStream'
  | 'studioMode' | 'toggleStream' | 'toggleRecording' | 'settings' | 'fullscreen';

export const ACTIONS: { id: ActionId; label: string }[] = [
  { id: 'prev', label: 'Previous slide' },
  { id: 'next', label: 'Next slide' },
  { id: 'take', label: 'Show now (send chosen slide live)' },
  { id: 'words', label: 'Hide / show words' },
  { id: 'panic', label: 'Clear everything (panic)' },
  { id: 'blackScreen', label: 'Black out projector' },
  { id: 'blackStream', label: 'Black out stream' },
  { id: 'studioMode', label: 'Studio Mode on / off' },
  { id: 'toggleStream', label: 'Start / stop streaming' },
  { id: 'toggleRecording', label: 'Start / stop recording' },
  { id: 'settings', label: 'Open Settings' },
  { id: 'fullscreen', label: 'Full-screen interface' },
];

/** Key combos look like "Shift+C", "F9", "ArrowLeft", "Alt+1". One action may have several. */
export const DEFAULT_HOTKEYS: Record<ActionId, string[]> = {
  prev: ['ArrowLeft', 'ArrowUp', 'PageUp'],
  next: ['ArrowRight', 'ArrowDown', 'PageDown'],
  take: ['Enter'],
  words: ['B', '.'],
  panic: ['F9', 'Shift+C'],
  blackScreen: [],
  blackStream: [],
  studioMode: ['F8'],
  toggleStream: [],
  toggleRecording: [],
  settings: ['Ctrl+,'],
  fullscreen: ['F11'],
};

export interface Prefs {
  studioMode: boolean;
  statusBar: boolean;
  docks: Record<DockId, boolean>;
  locked: boolean;
  sizes: { left: number; right: number; bottom: number };
  liveView: 'screen' | 'stream';
  clickLive: boolean; // Studio Mode off: one click on a slide shows it at once
  hotkeys: Record<ActionId, string[]>;
  layerLocks: Record<string, boolean>;
  /** Layers was hidden once, after its controls moved. Reopening it from Docks is then remembered. */
  layersMoved: boolean;
  /** Widths of the bottom docks, set by dragging the bars between them. */
  widths: Record<string, number>;
  lastTicker: string;
  /** The user's own panel presets, and the name of the one used last. */
  presets: DockPreset[];
  activePreset: string;
  /** Microphone level meter in the Audio mixer (opens the chosen sound device for listening). */
  meter: boolean;
  /** The profile applied last from the Profile menu (name only, for the menu check mark). Never a secret. */
  activeProfile: { id: string; name: string } | null;
}

export const DEFAULT_SIZES = { left: 300, right: 300, bottom: 230 };

function defaults(): Prefs {
  return {
    studioMode: true,
    statusBar: true,
    docks: { library: true, slides: true, types: true, sources: true, camera: true, layers: false, mixer: true, transitions: true, log: true, controls: true, voice: false, assist: true },
    locked: false,
    sizes: { ...DEFAULT_SIZES },
    liveView: 'screen',
    clickLive: false,
    hotkeys: JSON.parse(JSON.stringify(DEFAULT_HOTKEYS)) as Record<ActionId, string[]>,
    layerLocks: {},
    layersMoved: true,
    widths: {},
    lastTicker: '',
    presets: [],
    activePreset: '',
    meter: true,
    activeProfile: null,
  };
}

const KEY = `${STORE_ID}:operator-ui:v1`;
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, lo: number, hi: number, fb: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : fb;

function load(): Prefs {
  const p = defaults();
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (!isRec(raw)) return p;
    if (typeof raw.studioMode === 'boolean') p.studioMode = raw.studioMode;
    if (typeof raw.statusBar === 'boolean') p.statusBar = raw.statusBar;
    if (typeof raw.locked === 'boolean') p.locked = raw.locked;
    if (typeof raw.clickLive === 'boolean') p.clickLive = raw.clickLive;
    if (typeof raw.meter === 'boolean') p.meter = raw.meter;
    if (isRec(raw.activeProfile) && typeof raw.activeProfile.id === 'string' && typeof raw.activeProfile.name === 'string') {
      p.activeProfile = { id: raw.activeProfile.id.slice(0, 120), name: raw.activeProfile.name.slice(0, 80) };
    }
    if (raw.liveView === 'screen' || raw.liveView === 'stream') p.liveView = raw.liveView;
    if (typeof raw.lastTicker === 'string') p.lastTicker = raw.lastTicker.slice(0, 300);
    if (isRec(raw.docks)) for (const id of DOCK_IDS) if (typeof raw.docks[id] === 'boolean') p.docks[id] = raw.docks[id] as boolean;
    if (raw.layersMoved !== true) p.docks.layers = false;
    if (isRec(raw.sizes)) {
      p.sizes = {
        left: num(raw.sizes.left, 200, 600, DEFAULT_SIZES.left),
        right: num(raw.sizes.right, 200, 600, DEFAULT_SIZES.right),
        bottom: num(raw.sizes.bottom, 130, 500, DEFAULT_SIZES.bottom),
      };
    }
    if (isRec(raw.hotkeys)) {
      for (const a of ACTIONS) {
        const v = raw.hotkeys[a.id];
        if (Array.isArray(v) && v.every((x) => typeof x === 'string' && x.length < 40)) p.hotkeys[a.id] = v.slice(0, 6) as string[];
      }
    }
    p.presets = cleanPresets(raw.presets);
    if (typeof raw.activePreset === 'string') p.activePreset = raw.activePreset.slice(0, 40);
    if (isRec(raw.widths)) for (const [k, v] of Object.entries(raw.widths)) if (typeof v === 'number' && v >= 120) p.widths[k] = v;
    if (isRec(raw.layerLocks)) for (const [k, v] of Object.entries(raw.layerLocks)) if (typeof v === 'boolean') p.layerLocks[k] = v;
  } catch {
    // Unreadable or blocked storage: use the defaults.
  }
  return p;
}

export const prefs: Prefs = load();
// Ensure the core production docks are visible after upgrading from older layouts.
// Sources was previously omitted from DockId, so saved layouts could never manage it.
try {
  const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { docks?: Record<string, unknown> } | null;
  if (!raw?.docks || typeof raw.docks.sources !== 'boolean') prefs.docks.sources = true;
} catch { prefs.docks.sources = true; }

export function savePrefs(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Not saved this time; the screen keeps working.
  }
  emit('prefs');
}

export function resetLayout(): void {
  const d = defaults();
  prefs.docks = d.docks;
  prefs.sizes = d.sizes;
  prefs.widths = {};
  prefs.activePreset = '';
  prefs.locked = false;
  prefs.studioMode = true;
  prefs.statusBar = true;
  savePrefs();
}

export function resetHotkeys(): void {
  prefs.hotkeys = defaults().hotkeys;
  savePrefs();
}
