/** One tidy tabbed panel for the helper docks (verse detections, voice, songs, sermon notes), so nothing floats or overlaps. */
const TABS: [id: string, label: string][] = [
  ['dock-detections', 'Verses'],
  ['dockVoice', 'Voice'],
  ['dock-song-search', 'Songs'],
  ['dock-sermon-notes', 'Notes'],
];

import { applyLayout, toggleDock } from '../core/layout';
import { prefs } from '../core/prefs';

export function initAssistants(): void {
  // Run after every dock has built itself.
  setTimeout(build, 0);
}

function build(): void {
  const row = document.getElementById('bottomRow');
  if (!row || document.getElementById('dockAssist')) return;
  const panel = document.createElement('section');
  panel.className = 'dock';
  panel.id = 'dockAssist';
  panel.setAttribute('aria-label', 'Assistants');
  const tabs = document.createElement('div');
  tabs.className = 'assist-tabs';
  tabs.setAttribute('role', 'tablist');
  const body = document.createElement('div');
  body.className = 'assist-body';
  const items: { tab: HTMLButtonElement; pane: HTMLElement }[] = [];
  const select = (i: number) => items.forEach((it, k) => { it.tab.setAttribute('aria-selected', String(k === i)); it.pane.hidden = k !== i; });
  for (const [id, label] of TABS) {
    const el = document.getElementById(id);
    if (!el) continue; // a dock that is not in this build just gets no tab
    el.hidden = false;
    el.classList.add('in-tab');
    const tab = document.createElement('button');
    tab.setAttribute('role', 'tab');
    tab.textContent = label;
    const i = items.length;
    tab.onclick = () => select(i);
    tabs.append(tab);
    body.append(el);
    items.push({ tab, pane: el });
  }
  if (items.length === 0) return;
  const close = document.createElement('button');
  close.className = 'dock-x';
  close.textContent = '×';
  close.title = 'Hide this dock';
  close.setAttribute('aria-label', 'Hide this dock');
  close.style.marginLeft = 'auto';
  close.onclick = () => { if (!prefs.locked) toggleDock('assist'); };
  tabs.append(close);
  panel.append(tabs, body);
  row.append(panel);
  select(0);
  applyLayout();
}
