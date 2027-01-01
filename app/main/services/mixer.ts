/**
 * Mixer backend: keeps the feeder's volume in step with extras.mixer ({ volume 0-100, muted }).
 * Fader drags send many updates; they are merged so only the latest value is applied, at most about 20 times a second.
 * Mute = gain 0 (the stream and the recording go silent; the projector is not affected).
 */
import { DEFAULT_EXTRAS, type AppExtras } from '../../shared/extras';
import type { Tone } from '../../shared/tone';
import type { MixerStatus } from './contract';

export interface GainTarget {
  setGain(gain: number): Promise<'live' | 'restart' | 'idle' | 'unchanged'>;
  hasLiveControl(): boolean;
  getLastApply(): 'live' | 'restart' | 'idle' | 'none';
  setTone?(tone: Partial<Tone>): Promise<unknown>;
}

export function gainFor(mixer: AppExtras['mixer']): number {
  if (mixer.muted) return 0;
  return Math.max(0, Math.min(100, mixer.volume)) / 100; // straight line: 50 on the fader = half the signal
}

const keyOf = (m: AppExtras['mixer']): string => `${m.volume}|${m.muted}|${m.pan}|${m.low}|${m.mid}|${m.high}|${m.denoise ?? 0}|${m.gate ?? 0}|${m.comp ?? 0}|${m.delay ?? 0}`;

export class MixerController {
  private want: AppExtras['mixer'] = { ...DEFAULT_EXTRAS.mixer };
  private applied: string | null = null;
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly feed: GainTarget,
    private readonly log: (message: string) => void,
    private readonly delayMs = 50,
  ) {}

  /** Call with the full extras whenever they may have changed. Cheap when nothing changed. */
  sync(extras: AppExtras): void {
    const key = keyOf(extras.mixer);
    this.want = { ...extras.mixer };
    if (key === this.applied && !this.busy) return;
    if (this.timer) return; // a flush is already scheduled and will read the latest value
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.delayMs);
  }

  private async flush(): Promise<void> {
    if (this.busy) {
      // Try again after the running command: it may have used an older value.
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, this.delayMs);
      return;
    }
    this.busy = true;
    const target = { ...this.want };
    try {
      await this.feed.setGain(gainFor(target));
      await this.feed.setTone?.(target);
      this.applied = keyOf(target);
    } catch (error) {
      this.log(`mixer: could not apply volume (${error instanceof Error ? error.message.slice(0, 120) : 'error'})`);
    } finally {
      this.busy = false;
    }
    if (keyOf(this.want) !== this.applied && !this.timer) this.sync({ mixer: this.want } as AppExtras);
  }

  status(): MixerStatus {
    return { volume: this.want.volume, muted: this.want.muted, lastApply: this.feed.getLastApply(), liveControl: this.feed.hasLiveControl() };
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
