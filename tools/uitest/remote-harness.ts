/** Starts the real remote server on a fake store, for `remote-pin.mjs --standalone` (no Electron needed). */
import { INITIAL_STATE } from '../../state/reducer';
import type { StudioState } from '../../types';
import { reduceApp, sanitizeEvent, type AnyEvent } from '../../app/shared/appEvents';
import { RemoteServer, type RemoteStore } from '../../app/main/remote/server';

export async function startHarness(): Promise<{ origin: string; pin: string; addSlides: () => void; stop: () => Promise<void> }> {
  let state: StudioState = INITIAL_STATE;
  const listeners = new Set<() => void>();
  const store: RemoteStore = {
    getState: () => state,
    dispatch: (e: AnyEvent) => {
      const safe = sanitizeEvent(e);
      if (!safe) return;
      state = reduceApp(state, safe);
      listeners.forEach((l) => l());
    },
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  const server = new RemoteServer({ store, church: 'Harness Church', asset: (n) => Buffer.from(`<!doctype html><title>${n}</title>`), host: '127.0.0.1', port: 0 });
  const port = await server.start();
  return {
    origin: `http://127.0.0.1:${port}`,
    pin: server.getPin(),
    addSlides: () => store.dispatch(slides()),
    stop: () => server.stop(),
  };
}

function slides(): AnyEvent {
  const s = (id: string, section: string, line: string) => ({ id, kind: 'lyric' as const, section, lines: [line] });
  return { type: 'APP_ADD_SLIDES', title: 'PIN test', slides: [s('p1', 'Verse 1', 'First'), s('p2', 'Chorus', 'Second'), s('p3', 'Verse 2', 'Third'), s('p4', 'Bridge', 'Fourth')] };
}
