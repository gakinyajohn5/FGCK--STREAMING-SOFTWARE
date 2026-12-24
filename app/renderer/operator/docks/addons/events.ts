/** Events docks can listen to. */
export type DockEvent = { type: 'countdownEnded' } | { type: 'videoFinished' } | { type: 'sceneSwitched'; sceneId: string };
type Listener = (e: DockEvent) => void;
const listeners = new Set<Listener>();

export function onDockEvent(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function emitDockEvent(e: DockEvent): void {
  for (const fn of listeners) {
    try { fn(e); } catch (err) { console.error(err); }
  }
}

/** Call about once a second. A countdown that was already over at startup does not count as ending. */
export function makeWatcher(): (sceneId: string, countdownEndMs: number, now: number) => void {
  let scene: string | null = null;
  let waiting = 0;
  return (sceneId, end, now) => {
    if (scene !== null && sceneId !== scene) emitDockEvent({ type: 'sceneSwitched', sceneId });
    scene = sceneId;
    if (end > now) waiting = end;
    else if (waiting && end === waiting) { waiting = 0; emitDockEvent({ type: 'countdownEnded' }); }
    else waiting = 0;
  };
}
