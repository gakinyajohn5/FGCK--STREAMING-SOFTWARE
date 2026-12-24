/** Markers dock: one key notes the moment, for YouTube chapters later. The key works with the dock closed. */
import { newId } from '../../../../shared/scenes';
import { ctx, dialogOpen, note, streamBusy, recordingBusy, typing } from '../../core/ctx';
import { askText } from '../../core/dialogs';
import { captureCombo, comboOf, prettyCombo } from '../../core/hotkeys';
import { ACTIONS, prefs } from '../../core/prefs';
import { btn, el, guard, line, makeStore } from './c4ui';
import { chapters, cleanMarkers, stamp, type Marker, type MarkerData } from './markersModel';
import type { AddonDock } from './shell';

const store = typeof window === 'undefined' ? undefined : makeStore<MarkerData>('markers', cleanMarkers);
const data = () => store!.get();

/** The stream's clock when streaming (it matches the YouTube video), otherwise the recording's. */
function clock(): { session: number; from: Marker['from'] } | null {
  const { stream, recording } = ctx.runner;
  if (streamBusy() && stream.liveSince !== null) return { session: stream.liveSince, from: 'stream' };
  if (recordingBusy() && recording.liveSince !== null) return { session: recording.liveSince, from: 'recording' };
  return null;
}

function addMarker(): void {
  if (!store?.loaded) return;
  const now = clock();
  if (!now) return note('No marker saved: start streaming or recording first.', 5000);
  const ms = Math.max(0, Date.now() - now.session);
  const count = data().markers.filter((m) => m.session === now.session).length;
  store.set({ ...data(), markers: [...data().markers, { id: newId('mark'), ...now, ms, name: `Marker ${count + 1}` }] });
  note(`Marker saved at ${stamp(ms)}.`, 3000);
}

const clashes = (combo: string): boolean => /^Alt\+[1-9]$/.test(combo) || combo === 'Escape' || ACTIONS.some((a) => prefs.hotkeys[a.id].includes(combo));

let choosing = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => guard(() => {
    if (e.defaultPrevented || e.repeat || e.metaKey || choosing || dialogOpen() || !store?.loaded) return;
    const combo = comboOf(e);
    if (!combo || combo !== data().key || clashes(combo)) return; // an app shortcut always wins
    if (typing() && !/^(Ctrl\+|Alt\+)|(^|\+)F\d{1,2}$/.test(combo)) return;
    e.preventDefault();
    addMarker();
  }));
}

/** The app blocks the newer clipboard call, so select the text and copy it the old way. */
function copy(box: HTMLTextAreaElement): boolean {
  box.focus();
  box.select();
  try { return document.execCommand('copy'); } catch { return false; }
}

export const markersDock: AddonDock = {
  id: 'markers',
  title: 'Markers',
  mount(body) {
    if (!store) return;
    const keyRow = el('div'), list = el('div');
    const warn = el('p'), out = el('textarea');
    out.readOnly = true;
    out.rows = 6;
    out.style.cssText = 'width:100%;box-sizing:border-box';
    out.hidden = true;
    out.setAttribute('aria-label', 'Chapter list');
    body.replaceChildren(keyRow, list, warn, out);

    const changeKey = async (button: HTMLButtonElement) => {
      choosing = true;
      button.textContent = 'Press a key… (Esc cancels)';
      try {
        const combo = await captureCombo();
        if (!combo) return;
        if (clashes(combo)) note(`${prettyCombo(combo)} is already used by the app. Choose another key.`, 5000);
        else store.set({ ...data(), key: combo });
      } finally {
        setTimeout(() => { choosing = false; render(); }, 0);
      }
    };
    const render = () => {
      if (!store.loaded) { list.textContent = 'Loading…'; return; }
      const { key, markers } = data();
      const change = btn('Change key', () => changeKey(change));
      const blocked = key && clashes(key);
      keyRow.replaceChildren(
        line(btn('Add marker now', addMarker), change),
        el('div', !key ? 'No marker key set.' : blocked ? `${prettyCombo(key)} is now used by another shortcut. Change the marker key.` : `Marker key: ${prettyCombo(key)}`),
      );
      // Newest service first.
      const sessions = [...new Set(markers.map((m) => m.session))].sort((a, b) => b - a);
      list.replaceChildren(...sessions.map((session) => {
        const mine = markers.filter((m) => m.session === session).sort((a, b) => a.ms - b.ms);
        const rows = mine.map((m) => line(
          el('b', stamp(m.ms)),
          Object.assign(el('span', m.name), { style: 'flex:1' }),
          btn('Rename', async () => {
            const name = await askText('Rename marker', 'Name', m.name);
            if (name) store.set({ ...data(), markers: data().markers.map((x) => (x.id === m.id ? { ...x, name: name.slice(0, 100) } : x)) });
          }),
          btn('Delete', () => { if (confirm(`Delete the marker “${m.name}”?`)) store.set({ ...data(), markers: data().markers.filter((x) => x.id !== m.id) }); }),
        ));
        const title = `${new Date(session).toLocaleString()} (${mine[0].from})`;
        return el('section', '', el('h4', title), ...rows, line(btn('Copy for YouTube', () => {
          const made = chapters(mine);
          out.value = made.text;
          out.hidden = false;
          const copied = copy(out);
          warn.textContent = [copied ? 'Copied.' : 'Could not copy. Select the text below and press Ctrl+C.', ...made.warnings].join(' ');
        })));
      }));
      if (sessions.length === 0) list.textContent = 'No markers yet.';
    };
    const stop = store.watch(render);
    render();
    return stop;
  },
};
