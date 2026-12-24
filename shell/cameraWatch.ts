/**
 * Camera presence and "ask before display".
 *
 * Feed it the list of cameras (CameraSourceInfo) whenever it changes. It decides, using
 * CHURCH_PROFILE.cameraDefaults, whether to raise a prompt for the operator
 * (SET_CAMERA_PROMPT) or, when the church has switched asking off, to apply the default
 * outputs directly. It never shows a camera on an output by itself when
 * askBeforeDisplay is true: only ANSWER_CAMERA_PROMPT from the operator does that.
 */
import type { CameraPromptState, CameraSourceInfo, StudioEvent, StudioState } from '../types';
import { CHURCH_PROFILE, type ChurchProfile } from '../config/churchProfile';

export interface CameraWatchOptions {
  dispatch: (event: StudioEvent) => void;
  getState: () => StudioState;
  profile?: ChurchProfile;
  now?: () => number;
  /** A camera that had no motion for this long can ask again when movement returns. */
  motionRearmMs?: number;
}

/** True when the operator should see the prompt now (it exists and is not snoozed). */
export function isPromptVisible(prompt: CameraPromptState | null, nowMs: number): prompt is CameraPromptState {
  return prompt !== null && nowMs >= prompt.snoozedUntil;
}

interface Tracked {
  /** The operator already answered for this appearance of the camera. */
  answered: boolean;
  lastMotionMs: number;
  hadMotion: boolean;
}

export class CameraWatch {
  private readonly profile: ChurchProfile;
  private readonly now: () => number;
  private readonly rearmMs: number;
  private readonly tracked = new Map<string, Tracked>();
  private issuedFor: string | null = null; // deviceId of the prompt we raised
  private counter = 0;

  constructor(private readonly options: CameraWatchOptions) {
    this.profile = options.profile ?? CHURCH_PROFILE;
    this.now = options.now ?? (() => Date.now());
    this.rearmMs = options.motionRearmMs ?? 60_000;
  }

  /** Call whenever the camera list or its motion flags change. Safe to call every second. */
  update(sources: readonly CameraSourceInfo[]): void {
    const now = this.now();
    const state = this.options.getState();
    const prompt = state.cameraPrompt;

    // Forget cameras that went away, so they ask again when they come back.
    const seen = new Set(sources.filter((s) => s.active || s.motionDetected).map((s) => s.deviceId));
    for (const id of [...this.tracked.keys()]) if (!seen.has(id)) this.tracked.delete(id);

    // A prompt for a camera that is gone is withdrawn.
    if (prompt && !seen.has(prompt.deviceId)) {
      this.issuedFor = null;
      this.options.dispatch({ type: 'SET_CAMERA_PROMPT', prompt: null });
      return;
    }

    // The operator answered (prompt cleared) while the camera is still there.
    if (!prompt && this.issuedFor !== null) {
      const t = this.tracked.get(this.issuedFor);
      if (t) t.answered = true;
      this.issuedFor = null;
    }

    const candidate = sources.find((s) => s.motionDetected) ?? sources.find((s) => s.active);
    if (!candidate) return;

    let t = this.tracked.get(candidate.deviceId);
    if (!t) {
      t = { answered: false, lastMotionMs: candidate.motionDetected ? now : 0, hadMotion: candidate.motionDetected };
      this.tracked.set(candidate.deviceId, t);
    }
    // Movement after a long quiet spell asks again, even if the operator hid it before.
    if (candidate.motionDetected) {
      if (t.answered && !t.hadMotion && now - t.lastMotionMs >= this.rearmMs) t.answered = false;
      t.lastMotionMs = now;
    }
    t.hadMotion = candidate.motionDetected;

    if (prompt || t.answered) return; // already asking, or already answered

    if (this.profile.cameraDefaults.askBeforeDisplay) {
      const next: CameraPromptState = {
        id: `camera-${candidate.deviceId}-${now}-${++this.counter}`,
        deviceId: candidate.deviceId,
        deviceLabel: candidate.label || 'Camera',
        reason: candidate.motionDetected ? 'motion_detected' : 'active_feed',
        snoozedUntil: 0,
      };
      this.issuedFor = candidate.deviceId;
      this.options.dispatch({ type: 'SET_CAMERA_PROMPT', prompt: next });
      return;
    }

    // Church has turned asking off: apply the profile defaults once per appearance.
    t.answered = true;
    const { defaultShowOnStream: onStream, defaultShowOnScreen: onScreen } = this.profile.cameraDefaults;
    if (!onStream && !onScreen) return;
    this.options.dispatch({
      type: 'SET_CAMERA_PROMPT',
      prompt: {
        id: `camera-${candidate.deviceId}-${now}-${++this.counter}`,
        deviceId: candidate.deviceId,
        deviceLabel: candidate.label || 'Camera',
        reason: candidate.motionDetected ? 'motion_detected' : 'active_feed',
        snoozedUntil: 0,
      },
    });
    this.options.dispatch({
      type: 'ANSWER_CAMERA_PROMPT',
      decision: onStream && onScreen ? 'both' : onStream ? 'stream' : 'screen',
      nowMs: now,
    });
  }
}
