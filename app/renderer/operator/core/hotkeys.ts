/** Editable keyboard shortcuts. F9 and presets (Alt+1..9) work as they did before. */
import { loadPresets, applyPreset } from '../../../../shell/presets';
import { ACTIONS, prefs, type ActionId } from './prefs';
import { dialogOpen, sendStudio, typing } from './ctx';

/** Keys with a fixed job. They cannot be given to another action. */
export const reserved = (c: string): boolean => /^(Alt\+[1-9]|[1-5])$/.test(c) || ['Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+Alt+S', 'Escape', 'Tab'].includes(c);

export type ActionRunner = Record<ActionId, () => void>;

/** Turns a key event into a combo string such as "Shift+C" or "F9". Returns null for a lone modifier. */
export function comboOf(e: KeyboardEvent): string | null {
  if (['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return null;
  let key = e.key;
  if (key === ' ') key = 'Space';
  if (key.length === 1) key = key.toUpperCase();
  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

/** Readable name of a combo for menus and lists. */
export const prettyCombo = (c: string): string => c.replace('ArrowLeft', 'Left').replace('ArrowRight', 'Right').replace('ArrowUp', 'Up').replace('ArrowDown', 'Down').replace(/\+/g, ' + ');
export const firstKey = (id: ActionId): string => (prefs.hotkeys[id][0] ? prettyCombo(prefs.hotkeys[id][0]) : '');

export function attachHotkeys(run: ActionRunner): void {
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.repeat || e.metaKey) return;
    if (dialogOpen() || capturing) return;
    const isTyping = typing();

    // Presets: Alt + 1 to 9 (not while typing).
    if (!isTyping && e.altKey && !e.shiftKey && !e.ctrlKey) {
      const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
      const preset = m ? loadPresets()[Number(m[1]) - 1] : undefined;
      if (preset) {
        e.preventDefault();
        applyPreset(preset, sendStudio);
        return;
      }
    }

    const combo = comboOf(e);
    if (!combo) return;
    for (const a of ACTIONS) {
      if (!prefs.hotkeys[a.id].includes(combo)) continue;
      // F-keys and Ctrl/Alt combos work while typing; plain keys and letters do not.
      const global = /^(?:Ctrl\+|Alt\+)?F\d{1,2}$/.test(combo) || combo.startsWith('Ctrl+') || combo.startsWith('Alt+');
      if (isTyping && !global) continue;
      if (a.id === 'take' && isTyping) continue;
      e.preventDefault();
      run[a.id]();
      return;
    }
  });
}

let capturing = false;
/** Waits for the next key press and returns its combo (Escape cancels). */
export function captureCombo(): Promise<string | null> {
  capturing = true;
  return new Promise((resolve) => {
    const done = (v: string | null) => {
      window.removeEventListener('keydown', onKey, true);
      setTimeout(() => { capturing = false; }, 0);
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return done(null);
      const c = comboOf(e);
      if (c) done(c);
    };
    window.addEventListener('keydown', onKey, true);
  });
}

