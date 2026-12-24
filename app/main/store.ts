import type { StudioState } from '../../types';
import type { StudioStore } from '../../host/ipcBridge';
import { INITIAL_STATE } from '../../state/reducer';
import { reduceApp, restoreState, sanitizeEvent, type AnyEvent } from '../shared/appEvents';
import { readJson, writeJsonAtomic } from './settings';
import { log } from './log';

const SAVE_FILE = 'studio-state.json';

/**
 * The single source of truth. Every change is validated, reduced, broadcast and
 * autosaved (debounced) so a power cut brings the service back where it was.
 */
export class AppStore implements StudioStore {
  private state: StudioState;
  private readonly listeners = new Set<() => void>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const saved = readJson(SAVE_FILE);
    this.state = saved === null ? INITIAL_STATE : restoreState(saved);
    if (saved !== null) log('Restored the last saved service state');
  }

  getState(): StudioState {
    return this.state;
  }

  /** Accepts engine events and app events. Anything invalid is ignored. */
  dispatch(event: AnyEvent): void {
    const safe = sanitizeEvent(event);
    if (safe === null) return;
    let next: StudioState;
    try {
      next = reduceApp(this.state, safe);
    } catch (error) {
      log(`Event ${String(safe.type)} failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      return;
    }
    if (next === this.state) return;
    this.state = next;
    this.listeners.forEach((l) => {
      try {
        l();
      } catch {
        // One broken listener must not stop the others.
      }
    });
    this.scheduleSave();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush(), 300);
  }

  /** Writes now. Also called when the app is quitting. */
  flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try {
      writeJsonAtomic(SAVE_FILE, this.state);
    } catch (error) {
      log(`Autosave failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }
}
