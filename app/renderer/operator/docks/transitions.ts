/** Transitions dock: Cut or Fade and how long the fade lasts. Saved through the app extras. */
import { readMoveSpeed, type MoveSpeed } from '../../shared/sceneLayout';
import { $, api, ctx, on } from '../core/ctx';
import { initStingers } from './stingers';

const MOVES_KEY = 'smoothMoves.v1';

function loadSpeed(): MoveSpeed {
  try { return readMoveSpeed(localStorage.getItem(MOVES_KEY)); } catch { return 'off'; }
}

/** Adds the Smooth moves choice and tells the output windows. Repeated so a window opened later hears it too. */
function initMoves(): void {
  let speed = loadSpeed();
  // sent on the banner's message channel: the shared contract has no id of its own for this
  const send = () => window.dockApi?.send({ dock: 'banner', target: 'both', data: { type: 'moves', speed } });
  const select = document.createElement('select');
  for (const [value, label] of [['off', 'Off'], ['fast', 'Fast'], ['gentle', 'Gentle']]) select.add(new Option(label, value));
  select.value = speed;
  select.onchange = () => {
    speed = readMoveSpeed(select.value);
    try { localStorage.setItem(MOVES_KEY, speed); } catch { /* not remembered */ }
    send();
  };
  const field = document.createElement('label');
  field.className = 'field';
  field.append('Smooth moves between scenes', select);
  $('transitions').append(field);
  send();
  setInterval(send, 3000);
}

export function renderTransitions(): void {
  const t = ctx.extras.transition;
  const kind = $<HTMLSelectElement>('transKind');
  const dur = $<HTMLInputElement>('transDur');
  if (document.activeElement !== kind) kind.value = t.kind;
  if (document.activeElement !== dur) dur.value = String(t.durationMs);
  $('transDurWrap').hidden = t.kind === 'cut';
}

export function initTransitions(): void {
  $('transKind').addEventListener('change', (e) => void api.setExtras({ transition: { kind: (e.target as HTMLSelectElement).value as 'cut' | 'fade' } }));
  $('transDur').addEventListener('change', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v)) void api.setExtras({ transition: { durationMs: v } });
  });
  on('extras', renderTransitions);
  initMoves();
  initStingers();
  // Apply the saved/default transition values on first mount.
  renderTransitions();
}
