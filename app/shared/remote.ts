/**
 * Phone remote and singers' stage display: the contract between the LAN server and its pages.
 *
 * The remote may send ONLY the eight commands below. Nothing here can reach the stream key,
 * the settings or any file. Pure code (no Electron, no Node) so the server, the pages and the
 * tests all share one definition.
 */
import type { SlideItem, StudioState } from '../../types';
import type { AnyEvent } from './appEvents';

export const REMOTE_HEADER_PIN = 'x-pin';
export const REMOTE_HEADER_VIEW = 'x-view';
export const REMOTE_MAX_SLIDE_NUMBER = 600;

/** What a phone may ask for. `takeSlide.n` counts from 1, like the numbers on the phone. */
export type RemoteCommand =
  | { cmd: 'prev' }
  | { cmd: 'next' }
  | { cmd: 'take' }
  | { cmd: 'takeSlide'; n: number }
  | { cmd: 'blankWords' }
  | { cmd: 'blackScreen' }
  | { cmd: 'blackStream' }
  | { cmd: 'clearAll' };

export type RemoteCommandName = RemoteCommand['cmd'];

export const REMOTE_COMMAND_NAMES: readonly RemoteCommandName[] = [
  'prev',
  'next',
  'take',
  'takeSlide',
  'blankWords',
  'blackScreen',
  'blackStream',
  'clearAll',
];

/** Returns a clean command, or null for anything else (unknown names, extra power, bad numbers). */
export function parseRemoteCommand(raw: unknown): RemoteCommand | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  switch (r.cmd) {
    case 'prev':
    case 'next':
    case 'take':
    case 'blankWords':
    case 'blackScreen':
    case 'blackStream':
    case 'clearAll':
      return { cmd: r.cmd };
    case 'takeSlide':
      return typeof r.n === 'number' && Number.isInteger(r.n) && r.n >= 1 && r.n <= REMOTE_MAX_SLIDE_NUMBER
        ? { cmd: 'takeSlide', n: r.n }
        : null;
    default:
      return null;
  }
}

/**
 * Turns a command into engine events, using the current state (so a retried tap never flips a
 * toggle the wrong way twice in one request). Returns null when the command cannot apply
 * (for example a slide number that does not exist). An empty list means "nothing to do".
 */
export function commandToEvents(command: RemoteCommand, state: StudioState): AnyEvent[] | null {
  const count = state.slides.length;
  switch (command.cmd) {
    case 'prev':
    case 'next': {
      if (count === 0) return [];
      const target = Math.max(0, Math.min(count - 1, state.liveIndex + (command.cmd === 'next' ? 1 : -1)));
      return target === state.liveIndex ? [] : [{ type: 'TAKE_LIVE', index: target }];
    }
    case 'take':
      return count === 0 ? [] : [{ type: 'TAKE_LIVE' }];
    case 'takeSlide':
      return command.n <= count ? [{ type: 'TAKE_LIVE', index: command.n - 1 }] : null;
    case 'blankWords':
      return [{ type: 'BLANK_TEXT', target: 'both', value: !(state.screen.blankText || state.stream.blankText) }];
    case 'blackScreen':
      return [{ type: 'APP_BLACKOUT', target: 'screen', value: !state.screen.blackout }];
    case 'blackStream':
      return [{ type: 'APP_BLACKOUT', target: 'stream', value: !state.stream.blackout }];
    case 'clearAll':
      return [{ type: 'CLEAR_ALL_OVERLAYS' }];
    default:
      return null;
  }
}

export interface RemoteSlideBody {
  /** Slide number, counting from 1. */
  n: number;
  kind: SlideItem['kind'];
  section: string;
  ref?: string;
  lines: string[];
}

export interface RemoteSlideRow {
  n: number;
  kind: SlideItem['kind'];
  section: string;
  /** First words of the slide, for the list on the phone. */
  text: string;
}

/** Everything a phone or tablet may know about the service. Words only, nothing private. */
export interface RemoteViewCore {
  church: string;
  title: string;
  count: number;
  /** Live slide, counting from 0; -1 when there are no slides. */
  live: number;
  preview: number;
  current: RemoteSlideBody | null;
  next: RemoteSlideBody | null;
  list: RemoteSlideRow[];
  blankWords: boolean;
  blackScreen: boolean;
  blackStream: boolean;
  /** Epoch ms from the studio computer's clock; 0 when no countdown is running. */
  countdownEndMs: number;
}

/** What the server sends: the core plus a version number and the studio computer's clock. */
export interface RemoteView extends RemoteViewCore {
  v: number;
  serverNow: number;
  tz: string;
}

/** Sent when nothing changed during a long wait. */
export interface RemoteUnchanged {
  v: number;
  unchanged: true;
  serverNow: number;
  tz: string;
}

const MAX_LINE = 300;
const MAX_ROW = 90;

function body(slide: SlideItem, index: number): RemoteSlideBody {
  return {
    n: index + 1,
    kind: slide.kind,
    section: slide.section.slice(0, 80),
    ...(slide.ref ? { ref: slide.ref.slice(0, 80) } : {}),
    lines: slide.lines.slice(0, 40).map((l) => l.slice(0, MAX_LINE)),
  };
}

export function buildRemoteView(state: StudioState, church: string): RemoteViewCore {
  const count = state.slides.length;
  const live = count === 0 ? -1 : Math.max(0, Math.min(state.liveIndex, count - 1));
  const current = live >= 0 ? state.slides[live] : undefined;
  const next = live >= 0 ? state.slides[live + 1] : undefined;
  return {
    church: church.slice(0, 80),
    title: state.songTitle.slice(0, 200),
    count,
    live,
    preview: count === 0 ? -1 : Math.max(0, Math.min(state.previewIndex, count - 1)),
    current: current ? body(current, live) : null,
    next: next ? body(next, live + 1) : null,
    list: state.slides.map((s, i) => ({
      n: i + 1,
      kind: s.kind,
      section: s.section.slice(0, 80),
      text: (s.kind === 'blank' ? '' : s.lines.join(' / ')).slice(0, MAX_ROW),
    })),
    blankWords: state.screen.blankText || state.stream.blankText,
    blackScreen: state.screen.blackout,
    blackStream: state.stream.blackout,
    countdownEndMs: state.overlays.countdownEndMs > 0 ? state.overlays.countdownEndMs : 0,
  };
}
