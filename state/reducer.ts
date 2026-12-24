import { CHURCH_PROFILE } from '../config/churchProfile';
import type {
  OutputChannelState,
  OutputTarget,
  SlideItem,
  StudioEvent,
  StudioState,
} from '../types';

/** The camera never starts visible while the profile says to ask first. */
function initialShowCamera(wanted: boolean): boolean {
  return CHURCH_PROFILE.cameraDefaults.askBeforeDisplay ? false : wanted;
}

export const INITIAL_CHANNEL: OutputChannelState = {
  layout: 'full',
  bgId: 'sacred-01',
  dimmer: 25,
  showCamera: initialShowCamera(CHURCH_PROFILE.cameraDefaults.defaultShowOnScreen),
  cameraSide: CHURCH_PROFILE.cameraDefaults.defaultCameraSide,
  blankText: false,
  blackout: false,
};

export const INITIAL_STATE: StudioState = {
  songTitle: '',
  slides: [],
  previewIndex: 0,
  liveIndex: 0,
  stream: {
    ...INITIAL_CHANNEL,
    layout: 'lower_third',
    showCamera: initialShowCamera(CHURCH_PROFILE.cameraDefaults.defaultShowOnStream),
  },
  screen: {
    ...INITIAL_CHANNEL,
    layout: 'full',
    showCamera: initialShowCamera(CHURCH_PROFILE.cameraDefaults.defaultShowOnScreen),
  },
  overlays: {
    logoFull: false,
    logoCorner: true,
    tickerText: '',
    tickerPos: 'bottom',
    countdownEndMs: 0,
    countdownPos: 'corner',
    testPattern: false,
  },
  suggestions: [],
  cameraPrompt: null,
};

function updateTargets(
  state: StudioState,
  target: OutputTarget,
  fn: (ch: OutputChannelState) => OutputChannelState,
): Pick<StudioState, 'stream' | 'screen'> {
  return {
    stream: target === 'stream' || target === 'both' ? fn(state.stream) : state.stream,
    screen: target === 'screen' || target === 'both' ? fn(state.screen) : state.screen,
  };
}

function clampIndex(index: number, slides: SlideItem[]): number {
  if (slides.length === 0 || !Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(Math.trunc(index), slides.length - 1));
}

export function reduce(state: StudioState, event: StudioEvent): StudioState {
  switch (event.type) {
    case 'SELECT_PREVIEW':
      return {
        ...state,
        previewIndex: clampIndex(event.index, state.slides),
      };

    case 'TAKE_LIVE': {
      const nextLive = clampIndex(
        event.index !== undefined ? event.index : state.previewIndex,
        state.slides,
      );
      // A new slide un-blanks the text, but never cancels a blackout the operator set.
      return {
        ...state,
        liveIndex: nextLive,
        previewIndex: nextLive,
        stream: { ...state.stream, blankText: false },
        screen: { ...state.screen, blankText: false },
      };
    }

    case 'SET_CHANNEL_LAYOUT':
      return {
        ...state,
        ...updateTargets(state, event.target, (ch) => ({
          ...ch,
          layout: event.layout,
        })),
      };

    case 'SET_CHANNEL_BG':
      return {
        ...state,
        ...updateTargets(state, event.target, (ch) => ({
          ...ch,
          bgId: event.bgId,
        })),
      };

    case 'SET_CAMERA_SIDE':
      return {
        ...state,
        ...updateTargets(state, event.target, (ch) => ({
          ...ch,
          cameraSide: event.cameraSide,
        })),
      };

    case 'SET_CAMERA_PROMPT':
      return {
        ...state,
        cameraPrompt: event.prompt,
      };

    case 'ANSWER_CAMERA_PROMPT': {
      if (!state.cameraPrompt) return state;

      if (event.decision === 'snooze') {
        const requested = event.snoozeDurationMs;
        const snoozeMs =
          typeof requested === 'number' && Number.isFinite(requested) && requested > 0
            ? requested
            : CHURCH_PROFILE.defaultSnoozeMs;
        // Prompt stays in state with snoozedUntil set; the UI must not show it until it expires.
        return {
          ...state,
          cameraPrompt: {
            ...state.cameraPrompt,
            snoozedUntil: event.nowMs + snoozeMs,
          },
        };
      }

      if (event.decision === 'hide') {
        return {
          ...state,
          cameraPrompt: null,
          stream: { ...state.stream, showCamera: false },
          screen: { ...state.screen, showCamera: false },
        };
      }

      // 'stream' | 'screen' | 'both': explicit operator approval for the chosen output(s) ONLY.
      // The other output is left exactly as it was.
      return {
        ...state,
        cameraPrompt: null,
        ...updateTargets(state, event.decision, (ch) => ({
          ...ch,
          showCamera: true,
          layout: ch.layout === 'full' ? 'split' : ch.layout,
        })),
      };
    }

    case 'ACCEPT_SUGGESTION': {
      const found = state.suggestions.find((s) => s.id === event.id);
      if (!found) return state;

      const existingIdx = state.slides.findIndex((sl) => sl.id === found.slide.id);
      const nextSlides = existingIdx >= 0 ? state.slides : [...state.slides, found.slide];
      const targetIdx = existingIdx >= 0 ? existingIdx : nextSlides.length - 1;

      const accepted: StudioState = {
        ...state,
        slides: nextSlides,
        previewIndex: targetIdx,
        suggestions: state.suggestions.filter((s) => s.id !== event.id),
      };

      // There is one shared liveIndex, so a slide can only go live for BOTH outputs.
      // For a single target we stage it in preview and let the operator TAKE_LIVE;
      // otherwise the other output's slide would change unexpectedly.
      if (event.target !== 'both') return accepted;

      return {
        ...accepted,
        liveIndex: targetIdx,
        ...updateTargets(accepted, 'both', (ch) => ({ ...ch, blankText: false })),
      };
    }

    case 'DISMISS_SUGGESTION':
      return {
        ...state,
        suggestions: state.suggestions.filter((s) => s.id !== event.id),
      };

    case 'BLANK_TEXT':
      return {
        ...state,
        ...updateTargets(state, event.target, (ch) => ({
          ...ch,
          blankText: event.value !== undefined ? event.value : !ch.blankText,
        })),
      };

    case 'CLEAR_ALL_OVERLAYS':
      return {
        ...state,
        stream: { ...state.stream, blankText: false, blackout: false },
        screen: { ...state.screen, blankText: false, blackout: false },
        overlays: {
          ...state.overlays,
          logoFull: false,
          logoCorner: false,
          tickerText: '',
          countdownEndMs: 0,
          testPattern: false,
        },
      };

    default: {
      const unreachable: never = event;
      void unreachable;
      return state;
    }
  }
}
