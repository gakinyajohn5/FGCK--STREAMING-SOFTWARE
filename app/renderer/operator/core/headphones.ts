/**
 * Listen: plays a copy of the microphone in the headphones, processed like the sound going out
 * (volume, mute, EQ, pan) and then by the headphone controls. Nothing here reaches the stream or recording.
 * The devices are only open while Listen is on.
 */
import { HIGH_HZ, LOW_HZ, MID_HZ, panGains, type Tone } from '../../../shared/tone';
import { pickInput } from './micMeter';

export interface Level extends Tone {
  gain: number; // 0 to 1
}

/** One volume, EQ and pan stage. Exported so the test can measure it. */
export function stage(ac: BaseAudioContext): { input: AudioNode; output: AudioNode; set(v: Level): void } {
  const gain = ac.createGain();
  // a one-channel microphone is heard on both sides
  gain.channelCount = 2;
  gain.channelCountMode = 'explicit';
  const band = (type: BiquadFilterType): BiquadFilterNode => Object.assign(ac.createBiquadFilter(), { type });
  const low = band('lowshelf');
  const mid = band('peaking');
  const high = band('highshelf');
  low.frequency.value = LOW_HZ;
  mid.frequency.value = MID_HZ;
  mid.Q.value = 1;
  high.frequency.value = HIGH_HZ;
  const split = ac.createChannelSplitter(2);
  const left = ac.createGain();
  const right = ac.createGain();
  const join = ac.createChannelMerger(2);
  gain.connect(low).connect(mid).connect(high).connect(split);
  split.connect(left, 0);
  split.connect(right, 1);
  left.connect(join, 0, 0);
  right.connect(join, 0, 1);
  return {
    input: gain,
    output: join,
    set(v) {
      const p = panGains(v.pan);
      gain.gain.value = v.gain;
      low.gain.value = v.low;
      mid.gain.value = v.mid;
      high.gain.value = v.high;
      left.gain.value = p.left;
      right.gain.value = p.right;
    },
  };
}

export class Headphones {
  private ac: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private stages: [ReturnType<typeof stage>, ReturnType<typeof stage>] | null = null;
  private generation = 0;
  private out: Level = { gain: 1, pan: 0, low: 0, mid: 0, high: 0 };
  private own: Level = { gain: 0.5, pan: 0, low: 0, mid: 0, high: 0 };

  get on(): boolean {
    return this.ac !== null;
  }

  set(out: Level, own: Level): void {
    this.out = out;
    this.own = own;
    this.stages?.[0].set(out);
    this.stages?.[1].set(own);
  }

  /** `output` is a headphone device id, '' for the computer's default. Returns a message when it cannot start. */
  async start(microphone: string | null, output: string): Promise<string | null> {
    this.stop();
    const gen = ++this.generation;
    if (!microphone) return 'Choose a sound device in Settings > Audio first.';
    try {
      const md = navigator.mediaDevices;
      let devices = await md.enumerateDevices();
      if (devices.some((d) => d.kind === 'audioinput') && devices.every((d) => !d.label)) {
        (await md.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
        devices = await md.enumerateDevices();
      }
      const match = pickInput(microphone, devices.filter((d) => d.kind === 'audioinput'));
      if (!match) return 'The microphone chosen in Settings could not be found.';
      const stream = await md.getUserMedia({
        audio: { deviceId: { exact: match.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (gen !== this.generation) {
        stream.getTracks().forEach((t) => t.stop());
        return null;
      }
      this.stream = stream;
      const ac = new AudioContext({ latencyHint: 'interactive' });
      this.ac = ac;
      // Never fall back to another device: that could be the loudspeakers.
      if (output) await (ac as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId(output);
      if (gen !== this.generation) return null;
      this.stages = [stage(ac), stage(ac)];
      this.set(this.out, this.own);
      ac.createMediaStreamSource(stream).connect(this.stages[0].input);
      this.stages[0].output.connect(this.stages[1].input);
      this.stages[1].output.connect(ac.destination);
      await ac.resume();
      return null;
    } catch (error) {
      console.error('listen failed', error);
      if (gen === this.generation) this.stop();
      return 'Could not listen. Check the microphone and the headphone device.';
    }
  }

  stop(): void {
    this.generation++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ac?.close().catch(() => undefined);
    this.ac = null;
    this.stages = null;
  }
}
