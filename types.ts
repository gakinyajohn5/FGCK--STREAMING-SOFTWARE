export type OutputTarget = 'stream' | 'screen' | 'both';
export type ViewLayout = 'full' | 'lower_third' | 'split';
export type CameraSide = 'left' | 'right';
export type BgCategory = 'sacred' | 'tunnels' | 'worship' | 'custom' | 'verse';

export interface SlideItem {
  id: string;
  kind: 'lyric' | 'scripture' | 'blank';
  section: string;
  lines: string[];
  ref?: string;
  /** Kept only because it is still on the screen; removed as soon as another slide is taken live. */
  held?: boolean;
}

export interface CameraSourceInfo {
  deviceId: string;
  label: string;
  active: boolean;
  motionDetected: boolean;
}

export interface OutputChannelState {
  layout: ViewLayout;
  bgId: string;
  dimmer: number;
  showCamera: boolean;
  cameraSide: CameraSide;
  blankText: boolean;
  blackout: boolean;
}

export interface SuggestionItem {
  id: string;
  source: 'speech_verse' | 'ai_song' | 'bible_topic';
  label: string;
  confidence: number;
  slide: SlideItem;
}

export interface CameraPromptState {
  id: string;
  deviceId: string;
  deviceLabel: string;
  reason: 'active_feed' | 'motion_detected';
  snoozedUntil: number; // epoch milliseconds (0 when not snoozed)
}

export interface StudioState {
  songTitle: string;
  slides: SlideItem[];
  previewIndex: number;
  liveIndex: number;
  stream: OutputChannelState;
  screen: OutputChannelState;
  overlays: {
    logoFull: boolean;
    logoCorner: boolean;
    tickerText: string;
    tickerPos: 'bottom' | 'bottom-static' | 'top';
    countdownEndMs: number;
    countdownPos: 'corner' | 'center';
    testPattern: boolean;
  };
  suggestions: SuggestionItem[];
  cameraPrompt: CameraPromptState | null;
}

export type StudioEvent =
  | { type: 'SELECT_PREVIEW'; index: number }
  | { type: 'TAKE_LIVE'; index?: number }
  | { type: 'SET_CHANNEL_LAYOUT'; target: OutputTarget; layout: ViewLayout }
  | { type: 'SET_CHANNEL_BG'; target: OutputTarget; bgId: string }
  | { type: 'SET_CAMERA_SIDE'; target: OutputTarget; cameraSide: CameraSide }
  | { type: 'SET_CAMERA_PROMPT'; prompt: CameraPromptState | null }
  | {
      type: 'ANSWER_CAMERA_PROMPT';
      decision: OutputTarget | 'hide' | 'snooze';
      nowMs: number;
      snoozeDurationMs?: number;
    }
  | { type: 'ACCEPT_SUGGESTION'; id: string; target: OutputTarget }
  | { type: 'DISMISS_SUGGESTION'; id: string }
  | { type: 'BLANK_TEXT'; target: OutputTarget; value?: boolean }
  | { type: 'CLEAR_ALL_OVERLAYS' };
