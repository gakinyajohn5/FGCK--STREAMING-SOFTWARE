/** Shared state, a tiny event bus and small helpers used by every operator module. */
import type { RunnerStatus } from '../../../../host/streamRunner';
import { INITIAL_STATE } from '../../../../state/reducer';
import type { StudioEvent, StudioState } from '../../../../types';
import type { AnyEvent } from '../../../shared/appEvents';
import { DEFAULT_EXTRAS, type AppExtras } from '../../../shared/extras';
import type { AppInfo, AppStats, OperatorApi, RemoteInfo } from '../../../shared/ipc';

if (!window.studioApi) throw new Error('The studio bridge is missing');
export const api: OperatorApi = window.studioApi;

export type BusName = 'studio' | 'info' | 'runner' | 'extras' | 'stats' | 'prefs' | 'toast' | 'tick' | 'remote' | 'lang' | 'services' | 'bibles';
const listeners = new Map<BusName, Set<() => void>>();
export function on(name: BusName, fn: () => void): void {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name)?.add(fn);
}
export function emit(name: BusName): void {
  listeners.get(name)?.forEach((fn) => {
    try {
      fn();
    } catch (err) {
      // One broken panel must never stop the others (or the projector).
      console.error(`operator: a ${name} listener failed`, err instanceof Error ? err.message : '');
    }
  });
}

export type RunnerChannelKey = 'stream' | 'recording';
export interface Ctx {
  studio: StudioState;
  info: AppInfo | null;
  extras: AppExtras;
  stats: { value: AppStats; at: number } | null;
  remote: RemoteInfo | null;
  runner: Record<RunnerChannelKey, { status: RunnerStatus | null; at: number; liveSince: number | null }>;
  toast: { text: string; until: number } | null;
}

export const ctx: Ctx = {
  studio: INITIAL_STATE,
  info: null,
  extras: DEFAULT_EXTRAS,
  stats: null,
  remote: null,
  runner: {
    stream: { status: null, at: 0, liveSince: null },
    recording: { status: null, at: 0, liveSince: null },
  },
  toast: null,
};

export const send = (event: AnyEvent): void => api.send({ type: 'studio:dispatch', event });
export const sendStudio = (event: StudioEvent): void => send(event);

/** Shows a message in the banner area for a few seconds. Never put a stream key in `text`. */
export function note(text: string, ms = 8000): void {
  ctx.toast = { text, until: Date.now() + ms };
  emit('toast');
}

export const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
export const typing = (): boolean => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
};
export const dialogOpen = (): boolean => document.querySelector('dialog[open]') !== null;

export const busy = (state?: string | null): boolean => state === 'starting' || state === 'live' || state === 'backoff';
export const streamBusy = (): boolean => busy(ctx.runner.stream.status?.state);
export const recordingBusy = (): boolean => busy(ctx.runner.recording.status?.state);

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(h)}:${two(m)}:${two(s)}`;
}
