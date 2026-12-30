/** The operator's side of stingers: which one is chosen, and running it around a scene change. */
import { StingerRunner, type StingerApi, type StingerItem } from '../../../shared/stingers';
import { api, ctx, on } from './ctx';

const USE_KEY = 'stinger.use';
export const stingerApi = (): StingerApi | undefined => (window as unknown as { stingerApi?: StingerApi }).stingerApi;

let items: StingerItem[] = [];
export const setItems = (list: StingerItem[]): void => { items = list; };
export const chosen = (): string => { try { return localStorage.getItem(USE_KEY) ?? ''; } catch { return ''; } };
export const choose = (id: string): void => { try { localStorage.setItem(USE_KEY, id); } catch { /* not remembered */ } };

/** Loads the file's details only. Null means it cannot be played. */
export function probe(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const end = (result: number | null): void => {
      clearTimeout(timer);
      v.onloadedmetadata = v.onerror = null;
      v.removeAttribute('src');
      v.load();
      resolve(result);
    };
    const timer = setTimeout(() => end(null), 1000);
    v.preload = 'metadata';
    v.onloadedmetadata = () => end(v.videoWidth === 0 ? null : Number.isFinite(v.duration) ? v.duration * 1000 : 0);
    v.onerror = () => end(null);
    v.src = url;
  });
}

let restore: ReturnType<typeof setTimeout> | undefined;
let before: 'cut' | 'fade' | null = null;
/** Makes one change as a cut, then puts the operator's Cut / Fade choice back. */
async function cut(change: () => void): Promise<void> {
  clearTimeout(restore);
  before ??= ctx.extras.transition.kind;
  await api.setExtras({ transition: { kind: 'cut' } });
  change();
  restore = setTimeout(() => {
    if (before) void api.setExtras({ transition: { kind: before } });
    before = null;
  }, 600);
}

const runner = new StingerRunner({
  current: () => (!chosen() ? null : items.find((s) => s.id === chosen()) ?? 'broken'),
  probe,
  cue: (c) => stingerApi()?.cue(c),
  cut: (change) => void cut(change),
  wait: (ms, then) => { const h = setTimeout(then, ms); return () => clearTimeout(h); },
});
export const withStinger = (kind: 'take' | 'scenes', change: () => void): void => runner.run(kind, change);
export const cancelStinger = (): void => runner.cancel();

let wasBlack = false;
export function initStingerState(): void {
  void stingerApi()?.list().then(setItems);
  // Black must win at once: the animation goes and the change happens underneath the black.
  on('studio', () => {
    const black = ctx.studio.screen.blackout || ctx.studio.stream.blackout;
    if (black && !wasBlack) { runner.flush(); stingerApi()?.cue(null); }
    wasBlack = black;
  });
}
