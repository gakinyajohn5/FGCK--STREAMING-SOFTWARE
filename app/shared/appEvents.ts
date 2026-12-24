/**
 * App-level events.
 *
 * The engine's StudioEvent has no way to load slides, black out an output, set the
 * ticker/countdown/test pattern/logos or change the dimmer. types.ts must not be
 * edited, so these live here and fall through to the engine's reduce() for
 * everything else. Every event coming from a window is validated by
 * sanitizeEvent() before it reaches the reducer.
 */
import type {
  CameraPromptState,
  OutputTarget,
  SlideItem,
  StudioEvent,
  StudioState,
} from '../../types';
import { INITIAL_STATE, reduce } from '../../state/reducer';

export type TickerPos = StudioState['overlays']['tickerPos'];
export type CountdownPos = StudioState['overlays']['countdownPos'];

export type AppEvent =
  | { type: 'APP_ADD_SLIDES'; title: string; slides: SlideItem[] }
  | { type: 'APP_SHOW_SONG'; title: string; slides: SlideItem[] }
  | { type: 'APP_REMOVE_SLIDE'; index: number }
  | { type: 'APP_CLEAR_SLIDES' }
  | { type: 'APP_REPLACE_ALL'; title: string; slides: SlideItem[]; previewIndex: number; liveIndex: number }
  | { type: 'APP_BLACKOUT'; target: OutputTarget; value?: boolean }
  | { type: 'APP_DIMMER'; target: OutputTarget; value: number }
  | { type: 'APP_TICKER'; text: string; pos?: TickerPos }
  | { type: 'APP_COUNTDOWN'; endMs: number; pos?: CountdownPos }
  | { type: 'APP_TEST_PATTERN'; value?: boolean }
  | { type: 'APP_LOGO'; logoFull?: boolean; logoCorner?: boolean };

export type AnyEvent = StudioEvent | AppEvent;

const MAX_SLIDES = 600;
const MAX_LINES = 40;
const MAX_TEXT = 600;

function updateTargets<K extends 'stream' | 'screen'>(
  state: StudioState,
  target: OutputTarget,
  fn: (ch: StudioState[K]) => StudioState[K],
): Pick<StudioState, 'stream' | 'screen'> {
  return {
    stream: target === 'stream' || target === 'both' ? fn(state.stream as StudioState[K]) : state.stream,
    screen: target === 'screen' || target === 'both' ? fn(state.screen as StudioState[K]) : state.screen,
  };
}

function clamp(i: number, len: number): number {
  if (len === 0 || !Number.isFinite(i)) return 0;
  return Math.max(0, Math.min(Math.trunc(i), len - 1));
}

/** Keeps ids unique so the list never has two slides with the same id. */
function withUniqueIds(existing: SlideItem[], incoming: SlideItem[]): SlideItem[] {
  const used = new Set(existing.map((s) => s.id));
  return incoming.map((s) => {
    let id = s.id;
    let n = 2;
    while (used.has(id)) id = `${s.id}~${n++}`;
    used.add(id);
    return id === s.id ? s : { ...s, id };
  });
}

export function reduceApp(state: StudioState, event: AnyEvent): StudioState {
  switch (event.type) {
    case 'APP_ADD_SLIDES': {
      if (event.slides.length === 0) return state;
      // An empty list has nothing live: put a blank there, so the first song or verse waits in Preview.
      if (state.slides.length === 0) state = { ...state, slides: [{ id: 'blank-start', kind: 'blank', section: 'Blank', lines: [] }], liveIndex: 0 };
      const added = withUniqueIds(state.slides, event.slides);
      const slides = [...state.slides, ...added].slice(0, MAX_SLIDES);
      // Live is never touched: loading a song must not change what the congregation sees.
      return { ...state, songTitle: event.title, slides, previewIndex: clamp(state.slides.length, slides.length) };
    }
    case 'APP_SHOW_SONG': {
      // The list becomes this song only. What the congregation sees must not change, so the live slide stays until replaced.
      if (event.slides.length === 0) return state;
      const live = state.slides[state.liveIndex];
      const same = live ? event.slides.findIndex((s) => s.id === live.id) : -1;
      const keep = live && same < 0 ? [{ ...live, held: true }] : [];
      const slides = [...keep, ...withUniqueIds(keep, event.slides)].slice(0, MAX_SLIDES);
      return { ...state, songTitle: event.title, slides, previewIndex: clamp(keep.length, slides.length), liveIndex: Math.max(0, same) };
    }
    case 'TAKE_LIVE': {
      const next = reduce(state, event);
      const shown = next.slides[next.liveIndex];
      const slides = next.slides.filter((s) => !s.held || s === shown);
      if (slides.length === next.slides.length) return next;
      const at = slides.indexOf(shown);
      return { ...next, slides, liveIndex: at, previewIndex: at };
    }
    case 'APP_REMOVE_SLIDE': {
      if (event.index < 0 || event.index >= state.slides.length) return state;
      if (event.index === state.liveIndex && state.slides.length > 1) return state; // never pull the live slide
      const slides = state.slides.filter((_s, i) => i !== event.index);
      const shift = (i: number) => clamp(i > event.index ? i - 1 : i, slides.length);
      return { ...state, slides, previewIndex: shift(state.previewIndex), liveIndex: shift(state.liveIndex) };
    }
    case 'APP_CLEAR_SLIDES':
      return { ...state, songTitle: '', slides: [], previewIndex: 0, liveIndex: 0 };
    case 'APP_REPLACE_ALL':
      return {
        ...state,
        songTitle: event.title,
        slides: event.slides,
        previewIndex: clamp(event.previewIndex, event.slides.length),
        liveIndex: clamp(event.liveIndex, event.slides.length),
      };
    case 'APP_BLACKOUT':
      return {
        ...state,
        ...updateTargets(state, event.target, (ch) => ({
          ...ch,
          blackout: event.value !== undefined ? event.value : !ch.blackout,
        })),
      };
    case 'APP_DIMMER':
      return {
        ...state,
        ...updateTargets(state, event.target, (ch) => ({ ...ch, dimmer: Math.max(0, Math.min(100, Math.round(event.value))) })),
      };
    case 'APP_TICKER':
      return { ...state, overlays: { ...state.overlays, tickerText: event.text, tickerPos: event.pos ?? state.overlays.tickerPos } };
    case 'APP_COUNTDOWN':
      return {
        ...state,
        overlays: { ...state.overlays, countdownEndMs: event.endMs, countdownPos: event.pos ?? state.overlays.countdownPos },
      };
    case 'APP_TEST_PATTERN':
      return { ...state, overlays: { ...state.overlays, testPattern: event.value ?? !state.overlays.testPattern } };
    case 'APP_LOGO':
      return {
        ...state,
        overlays: {
          ...state.overlays,
          logoFull: event.logoFull ?? state.overlays.logoFull,
          logoCorner: event.logoCorner ?? state.overlays.logoCorner,
        },
      };
    default:
      return reduce(state, event);
  }
}

// ------------------------------------------------------------ validation

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = MAX_TEXT): v is string => typeof v === 'string' && v.length <= max;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const TARGETS = ['stream', 'screen', 'both'];
const isTarget = (v: unknown): v is OutputTarget => typeof v === 'string' && TARGETS.includes(v);

export function isSlide(v: unknown): v is SlideItem {
  if (!isRec(v)) return false;
  return (
    isStr(v.id, 200) &&
    (v.kind === 'lyric' || v.kind === 'scripture' || v.kind === 'blank') &&
    isStr(v.section, 200) &&
    Array.isArray(v.lines) &&
    v.lines.length <= MAX_LINES &&
    v.lines.every((l) => isStr(l, 400)) &&
    (v.ref === undefined || isStr(v.ref, 200))
  );
}

function isSlides(v: unknown): v is SlideItem[] {
  return Array.isArray(v) && v.length <= MAX_SLIDES && v.every(isSlide);
}

function isPrompt(v: unknown): v is CameraPromptState {
  return (
    isRec(v) &&
    isStr(v.id, 200) &&
    isStr(v.deviceId, 500) &&
    isStr(v.deviceLabel, 500) &&
    (v.reason === 'active_feed' || v.reason === 'motion_detected') &&
    isNum(v.snoozedUntil)
  );
}

/**
 * Returns a safe, typed event or null. Time-based fields use the host clock so a
 * window with a wrong clock cannot corrupt snoozes.
 */
export function sanitizeEvent(raw: unknown, nowMs: number = Date.now()): AnyEvent | null {
  if (!isRec(raw) || typeof raw.type !== 'string') return null;
  const r = raw;
  switch (r.type) {
    case 'SELECT_PREVIEW':
      return isNum(r.index) ? { type: 'SELECT_PREVIEW', index: r.index } : null;
    case 'TAKE_LIVE':
      return r.index === undefined ? { type: 'TAKE_LIVE' } : isNum(r.index) ? { type: 'TAKE_LIVE', index: r.index } : null;
    case 'SET_CHANNEL_LAYOUT':
      return isTarget(r.target) && (r.layout === 'full' || r.layout === 'lower_third' || r.layout === 'split')
        ? { type: 'SET_CHANNEL_LAYOUT', target: r.target, layout: r.layout }
        : null;
    case 'SET_CHANNEL_BG':
      return isTarget(r.target) && isStr(r.bgId, 100) ? { type: 'SET_CHANNEL_BG', target: r.target, bgId: r.bgId } : null;
    case 'SET_CAMERA_SIDE':
      return isTarget(r.target) && (r.cameraSide === 'left' || r.cameraSide === 'right')
        ? { type: 'SET_CAMERA_SIDE', target: r.target, cameraSide: r.cameraSide }
        : null;
    case 'SET_CAMERA_PROMPT':
      return r.prompt === null ? { type: 'SET_CAMERA_PROMPT', prompt: null } : isPrompt(r.prompt) ? { type: 'SET_CAMERA_PROMPT', prompt: r.prompt } : null;
    case 'ANSWER_CAMERA_PROMPT': {
      const d = r.decision;
      if (!(isTarget(d) || d === 'hide' || d === 'snooze')) return null;
      const snooze = isNum(r.snoozeDurationMs) && r.snoozeDurationMs > 0 ? Math.min(r.snoozeDurationMs, 3_600_000) : undefined;
      return { type: 'ANSWER_CAMERA_PROMPT', decision: d, nowMs, ...(snooze !== undefined ? { snoozeDurationMs: snooze } : {}) };
    }
    case 'ACCEPT_SUGGESTION':
      return isStr(r.id, 200) && isTarget(r.target) ? { type: 'ACCEPT_SUGGESTION', id: r.id, target: r.target } : null;
    case 'DISMISS_SUGGESTION':
      return isStr(r.id, 200) ? { type: 'DISMISS_SUGGESTION', id: r.id } : null;
    case 'BLANK_TEXT':
      return isTarget(r.target) && (r.value === undefined || typeof r.value === 'boolean')
        ? { type: 'BLANK_TEXT', target: r.target, ...(r.value !== undefined ? { value: r.value } : {}) }
        : null;
    case 'CLEAR_ALL_OVERLAYS':
      return { type: 'CLEAR_ALL_OVERLAYS' };

    case 'APP_ADD_SLIDES':
      return isStr(r.title, 200) && isSlides(r.slides) ? { type: 'APP_ADD_SLIDES', title: r.title, slides: r.slides } : null;
    case 'APP_SHOW_SONG':
      return isStr(r.title, 200) && isSlides(r.slides) ? { type: 'APP_SHOW_SONG', title: r.title, slides: r.slides } : null;
    case 'APP_REMOVE_SLIDE':
      return isNum(r.index) ? { type: 'APP_REMOVE_SLIDE', index: Math.trunc(r.index) } : null;
    case 'APP_CLEAR_SLIDES':
      return { type: 'APP_CLEAR_SLIDES' };
    case 'APP_REPLACE_ALL':
      return isStr(r.title, 200) && isSlides(r.slides) && isNum(r.previewIndex) && isNum(r.liveIndex)
        ? { type: 'APP_REPLACE_ALL', title: r.title, slides: r.slides, previewIndex: r.previewIndex, liveIndex: r.liveIndex }
        : null;
    case 'APP_BLACKOUT':
      return isTarget(r.target) && (r.value === undefined || typeof r.value === 'boolean')
        ? { type: 'APP_BLACKOUT', target: r.target, ...(r.value !== undefined ? { value: r.value } : {}) }
        : null;
    case 'APP_DIMMER':
      return isTarget(r.target) && isNum(r.value) ? { type: 'APP_DIMMER', target: r.target, value: r.value } : null;
    case 'APP_TICKER': {
      if (!isStr(r.text, 300)) return null;
      const pos = r.pos === 'bottom' || r.pos === 'bottom-static' || r.pos === 'top' ? r.pos : undefined;
      return { type: 'APP_TICKER', text: r.text, ...(pos ? { pos } : {}) };
    }
    case 'APP_COUNTDOWN': {
      if (!isNum(r.endMs) || r.endMs < 0) return null;
      const pos = r.pos === 'corner' || r.pos === 'center' ? r.pos : undefined;
      return { type: 'APP_COUNTDOWN', endMs: r.endMs, ...(pos ? { pos } : {}) };
    }
    case 'APP_TEST_PATTERN':
      return r.value === undefined || typeof r.value === 'boolean'
        ? { type: 'APP_TEST_PATTERN', ...(r.value !== undefined ? { value: r.value } : {}) }
        : null;
    case 'APP_LOGO':
      return (r.logoFull === undefined || typeof r.logoFull === 'boolean') && (r.logoCorner === undefined || typeof r.logoCorner === 'boolean')
        ? {
            type: 'APP_LOGO',
            ...(r.logoFull !== undefined ? { logoFull: r.logoFull } : {}),
            ...(r.logoCorner !== undefined ? { logoCorner: r.logoCorner } : {}),
          }
        : null;
    default:
      return null;
  }
}

/**
 * Rebuilds a StudioState from saved JSON. Anything missing or malformed falls back to
 * the engine default, so a half-written or old file can never stop the app starting.
 */
export function restoreState(saved: unknown): StudioState {
  if (!isRec(saved)) return INITIAL_STATE;
  const mergeChannel = (base: StudioState['stream'], v: unknown): StudioState['stream'] => {
    if (!isRec(v)) return base;
    return {
      layout: v.layout === 'full' || v.layout === 'lower_third' || v.layout === 'split' ? v.layout : base.layout,
      bgId: isStr(v.bgId, 100) ? v.bgId : base.bgId,
      dimmer: isNum(v.dimmer) ? Math.max(0, Math.min(100, v.dimmer)) : base.dimmer,
      showCamera: false, // never come back with the camera already showing
      cameraSide: v.cameraSide === 'left' || v.cameraSide === 'right' ? v.cameraSide : base.cameraSide,
      blankText: typeof v.blankText === 'boolean' ? v.blankText : base.blankText,
      blackout: typeof v.blackout === 'boolean' ? v.blackout : base.blackout,
    };
  };
  const slides = Array.isArray(saved.slides) ? saved.slides.filter(isSlide).slice(0, MAX_SLIDES) : [];
  const ov = isRec(saved.overlays) ? saved.overlays : {};
  const base = INITIAL_STATE.overlays;
  return {
    ...INITIAL_STATE,
    songTitle: isStr(saved.songTitle, 200) ? saved.songTitle : '',
    slides,
    previewIndex: clamp(isNum(saved.previewIndex) ? saved.previewIndex : 0, slides.length),
    liveIndex: clamp(isNum(saved.liveIndex) ? saved.liveIndex : 0, slides.length),
    stream: mergeChannel(INITIAL_STATE.stream, saved.stream),
    screen: mergeChannel(INITIAL_STATE.screen, saved.screen),
    overlays: {
      logoFull: typeof ov.logoFull === 'boolean' ? ov.logoFull : base.logoFull,
      logoCorner: typeof ov.logoCorner === 'boolean' ? ov.logoCorner : base.logoCorner,
      tickerText: isStr(ov.tickerText, 300) ? ov.tickerText : '',
      tickerPos: ov.tickerPos === 'bottom' || ov.tickerPos === 'bottom-static' || ov.tickerPos === 'top' ? ov.tickerPos : base.tickerPos,
      countdownEndMs: isNum(ov.countdownEndMs) ? ov.countdownEndMs : 0,
      countdownPos: ov.countdownPos === 'corner' || ov.countdownPos === 'center' ? ov.countdownPos : base.countdownPos,
      testPattern: typeof ov.testPattern === 'boolean' ? ov.testPattern : false,
    },
    suggestions: [],
    cameraPrompt: null,
  };
}
