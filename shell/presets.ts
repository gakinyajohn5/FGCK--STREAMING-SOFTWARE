import type { StudioEvent, StudioState, ViewLayout } from '../types';
import { CHURCH_PROFILE, type ServicePreset } from '../config/churchProfile';

export type Dispatch = (event: StudioEvent) => void;
export type PresetStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface PresetResult {
  ok: boolean;
  message: string;
  preset?: ServicePreset;
}

const STORAGE_KEY = `${CHURCH_PROFILE.shortName.toLowerCase().replace(/\W+/g, '-')}:service-presets:v1`;
const LAYOUTS: ViewLayout[] = ['full', 'lower_third', 'split'];

function defaultStorage(): PresetStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

const builtIns = (): ServicePreset[] => CHURCH_PROFILE.presets.map((p) => ({ ...p }));
const isBuiltInId = (id: string) => CHURCH_PROFILE.presets.some((p) => p.id === id);

function isPreset(value: unknown): value is ServicePreset {
  const p = value as Partial<ServicePreset> | null;
  return !!p
    && typeof p.id === 'string'
    && typeof p.name === 'string'
    && LAYOUTS.includes(p.streamLayout as ViewLayout)
    && LAYOUTS.includes(p.screenLayout as ViewLayout);
}

/** Returns null when saved data exists but cannot be read, so it is not overwritten. */
function readCustom(storage: PresetStorage | null): ServicePreset[] | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(isPreset).filter((p) => !isBuiltInId(p.id))
      : null;
  } catch {
    return null;
  }
}

/** Church presets first (always available), then presets saved on this computer. */
export function loadPresets(storage = defaultStorage()): ServicePreset[] {
  return [...builtIns(), ...(readCustom(storage) ?? [])];
}

export function findPreset(id: string, storage = defaultStorage()): ServicePreset | undefined {
  return loadPresets(storage).find((p) => p.id === id);
}

/** Saves the current layouts under a name. The same name updates your saved preset. */
export function savePreset(
  name: string,
  state: StudioState,
  storage = defaultStorage(),
): PresetResult {
  const cleanName = name.trim();
  if (!cleanName) return { ok: false, message: 'Type a name for the preset.' };

  const lower = cleanName.toLowerCase();
  if (CHURCH_PROFILE.presets.some((p) => p.name.toLowerCase() === lower)) {
    return { ok: false, message: 'That is a church preset name. Choose a different name.' };
  }

  const custom = readCustom(storage);
  if (!storage || custom === null) {
    return { ok: false, message: 'Saved presets cannot be read. Church presets still work.' };
  }

  const existing = custom.find((p) => p.name.toLowerCase() === lower);
  const preset: ServicePreset = {
    id: existing?.id ?? `custom-${Date.now().toString(36)}`,
    name: cleanName,
    streamLayout: state.stream.layout,
    screenLayout: state.screen.layout,
  };
  const next = existing
    ? custom.map((p) => (p.id === existing.id ? preset : p))
    : [...custom, preset];

  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    return { ok: false, message: 'Could not save. Storage may be full or blocked.' };
  }
  return { ok: true, message: `Saved "${cleanName}".`, preset };
}

/** Removes all presets saved on this computer. Does not change what is live. */
export function resetPresets(storage = defaultStorage()): PresetResult {
  try {
    if (!storage) throw new Error('No storage');
    storage.removeItem(STORAGE_KEY);
    return { ok: true, message: 'Church presets restored. Saved presets were removed.' };
  } catch {
    return { ok: false, message: 'Could not reset saved presets.' };
  }
}

/**
 * A preset changes layouts once and then lets go. The operator can override
 * either output straight away. Slides, blackout and camera are not touched.
 */
export function presetEvents(preset: ServicePreset): StudioEvent[] {
  return [
    { type: 'SET_CHANNEL_LAYOUT', target: 'stream', layout: preset.streamLayout },
    { type: 'SET_CHANNEL_LAYOUT', target: 'screen', layout: preset.screenLayout },
  ];
}

export function applyPreset(preset: ServicePreset, dispatch: Dispatch): void {
  presetEvents(preset).forEach(dispatch);
}

/** Panic button: clears overlays. It never takes a new slide live or reveals hidden words. */
export function panicClear(dispatch: Dispatch): void {
  dispatch({ type: 'CLEAR_ALL_OVERLAYS' });
}

/** Hides words on both outputs, or shows them if both are already hidden. */
export function toggleWords(state: StudioState, dispatch: Dispatch): void {
  const bothHidden = state.stream.blankText && state.screen.blankText;
  dispatch({ type: 'BLANK_TEXT', target: 'both', value: !bothHidden });
}

export const SHORTCUT_HELP = [
  { keys: 'F9 or Shift + C', label: 'PANIC: clear all overlays' },
  { keys: 'B or . (full stop)', label: 'Hide / show words on both outputs' },
  { keys: 'Alt + 1 to 9', label: 'Choose a preset by its position in the list' },
] as const;

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

/** Returns true when the key was used. */
export function handleShortcut(
  event: KeyboardEvent,
  state: StudioState,
  dispatch: Dispatch,
  storage = defaultStorage(),
): boolean {
  if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey) return false;

  const key = event.key.toLowerCase();
  const typing = isTyping(event.target);
  let run: (() => void) | undefined;

  // F9 works even while typing; letter keys do not.
  if (!event.altKey && (key === 'f9' || (!typing && event.shiftKey && key === 'c'))) {
    run = () => panicClear(dispatch);
  } else if (!typing && !event.altKey && !event.shiftKey && (key === 'b' || key === '.')) {
    run = () => toggleWords(state, dispatch);
  } else if (!typing && event.altKey && !event.shiftKey) {
    const match = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
    const preset = match ? loadPresets(storage)[Number(match[1]) - 1] : undefined;
    if (preset) run = () => applyPreset(preset, dispatch);
  }

  if (!run) return false;
  event.preventDefault();
  run();
  return true;
}

/** Starts listening. Call the returned function to stop. */
export function attachShortcuts(
  getState: () => StudioState,
  dispatch: Dispatch,
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  const listener = (e: KeyboardEvent) => {
    handleShortcut(e, getState(), dispatch);
  };
  target.addEventListener('keydown', listener);
  return () => target.removeEventListener('keydown', listener);
}
