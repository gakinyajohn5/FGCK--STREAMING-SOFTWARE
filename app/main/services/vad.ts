/** Simple voice detector: cuts a stream of 16 kHz mono PCM into utterances (speech between pauses). */
export const SAMPLE_RATE = 16000;
const FRAME_MS = 20;
const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1000;

export interface VadOptions {
  ratio?: number;
  minRms?: number;
  hangMs?: number;
  minSpeechMs?: number;
  maxUtteranceMs?: number;
  padMs?: number;
}
export type UtteranceEnd = 'pause' | 'max' | 'flush';
export interface Utterance {
  pcm: Buffer;
  ms: number;
  reason: UtteranceEnd;
}

export class Vad {
  private noise = 120; // RMS estimate of the room
  private leftover: Buffer = Buffer.alloc(0);
  private recent: Buffer[] = []; // the last few quiet frames (pre-roll)
  private frames: Buffer[] = [];
  private speechFrames = 0;
  private silentRun = 0;
  private inSpeech = false;
  private lastLevel = 0;
  private readonly ratio: number;
  private readonly minRms: number;
  private readonly hangFrames: number;
  private readonly minSpeechFrames: number;
  private readonly maxFrames: number;
  private readonly padFrames: number;

  constructor(o: VadOptions = {}) {
    this.ratio = o.ratio ?? 3;
    this.minRms = o.minRms ?? 350;
    this.hangFrames = Math.round((o.hangMs ?? 500) / FRAME_MS);
    this.minSpeechFrames = Math.round((o.minSpeechMs ?? 500) / FRAME_MS);
    this.maxFrames = Math.round((o.maxUtteranceMs ?? 10000) / FRAME_MS);
    this.padFrames = Math.round((o.padMs ?? 300) / FRAME_MS);
  }

  /** Loudness of the latest audio, 0-1 (for the level meter). */
  level(): number {
    return this.lastLevel;
  }
  isSpeaking(): boolean {
    return this.inSpeech;
  }

  /** Feed any amount of PCM. Returns the utterances that finished. */
  push(pcm: Buffer): Utterance[] {
    const out: Utterance[] = [];
    const data = this.leftover.length ? Buffer.concat([this.leftover, pcm]) : pcm;
    const frameBytes = FRAME_SAMPLES * 2;
    let offset = 0;
    while (data.length - offset >= frameBytes) {
      const frame = data.subarray(offset, offset + frameBytes);
      offset += frameBytes;
      const u = this.frame(Buffer.from(frame));
      if (u) out.push(u);
    }
    this.leftover = Buffer.from(data.subarray(offset));
    return out;
  }

  /** Ends any utterance in progress (listening was switched off or the engine is about to stop). */
  flush(): Utterance | null {
    const u = this.inSpeech ? this.finish('flush') : null;
    this.reset();
    return u;
  }

  reset(): void {
    this.frames = [];
    this.recent = [];
    this.leftover = Buffer.alloc(0);
    this.speechFrames = 0;
    this.silentRun = 0;
    this.inSpeech = false;
  }

  private frame(buf: Buffer): Utterance | null {
    const rms = rmsOf(buf);
    this.lastLevel = Math.min(1, rms / 8000);
    const threshold = Math.max(this.minRms, this.noise * this.ratio);
    const loud = rms >= threshold;
    if (!loud) this.noise = this.noise * 0.97 + Math.max(20, rms) * 0.03;
    if (!this.inSpeech) {
      this.recent.push(buf);
      if (this.recent.length > this.padFrames) this.recent.shift();
      if (!loud) return null;
      this.inSpeech = true;
      this.frames = [...this.recent];
      this.recent = [];
      this.speechFrames = 1;
      this.silentRun = 0;
      return null;
    }
    this.frames.push(buf);
    if (loud) {
      this.speechFrames++;
      this.silentRun = 0;
    } else {
      this.silentRun++;
    }
    if (this.silentRun >= this.hangFrames) return this.finish('pause');
    if (this.frames.length >= this.maxFrames) return this.finish('max');
    return null;
  }

  private finish(reason: UtteranceEnd): Utterance | null {
    const frames = this.frames;
    const speech = this.speechFrames;
    this.frames = [];
    this.speechFrames = 0;
    this.silentRun = 0;
    if (reason === 'max') {
      const keep = frames.slice(-Math.round(1000 / FRAME_MS));
      this.frames = keep;
      this.speechFrames = keep.length;
      this.inSpeech = true;
    } else {
      this.inSpeech = false;
    }
    if (speech < this.minSpeechFrames) return null;
    let end = frames.length;
    if (reason === 'pause') end = Math.max(1, frames.length - Math.max(0, this.hangFrames - Math.round(200 / FRAME_MS)));
    const pcm = Buffer.concat(frames.slice(0, end));
    return { pcm, ms: Math.round((pcm.length / 2 / SAMPLE_RATE) * 1000), reason };
  }
}

export function rmsOf(pcm: Buffer): number {
  const n = Math.floor(pcm.length / 2);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const s = pcm.readInt16LE(i * 2);
    sum += s * s;
  }
  return Math.sqrt(sum / n);
}

/** Wraps raw 16-bit mono PCM in a WAV header (what the speech engine accepts). */
export function pcmToWav(pcm: Buffer, sampleRate = SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
