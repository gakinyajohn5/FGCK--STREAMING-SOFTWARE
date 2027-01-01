/** Computer sound mixed into the stream and recording. 48 kHz stereo 16-bit, from the operator window to the sound program. */
export const PC_RATE = 48_000;
export interface PcSettings { on: boolean; volume: number; delay: number } // volume 0-100, delay 0-2000 ms

export function readPc(raw: unknown): PcSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const n = (v: unknown, max: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.round(v))) : d);
  return { on: r.on === true, volume: n(r.volume, 100, 100), delay: n(r.delay, 2000, 0) };
}

const PRIME = PC_RATE / 10; // frames collected before playing, to ride over uneven delivery
const LIMIT = PC_RATE / 2; // frames; older sound is dropped so it cannot drift far behind

/** Takes sound as it arrives and hands out exactly as many frames as asked for, using silence when there is none. */
export class PcBuffer {
  private queue: Int16Array[] = [];
  private frames = 0;
  private playing = false;
  private line = new Int16Array(0); // delay line
  private at = 0;

  push(chunk: Int16Array): void {
    this.queue.push(chunk);
    this.frames += chunk.length / 2;
    while (this.frames > LIMIT && this.queue.length > 1) this.frames -= this.queue.shift()!.length / 2;
  }

  pull(frames: number, gain: number, delayMs: number): Int16Array {
    const out = new Int16Array(frames * 2);
    if (this.frames >= PRIME) this.playing = true;
    let i = 0;
    while (this.playing && i < out.length) {
      const head = this.queue[0];
      if (!head) { this.playing = false; break; }
      const take = Math.min(head.length, out.length - i);
      out.set(head.subarray(0, take), i);
      i += take;
      this.frames -= take / 2;
      if (take === head.length) this.queue.shift();
      else this.queue[0] = head.subarray(take);
    }
    const size = Math.round((delayMs * PC_RATE) / 1000) * 2;
    if (size !== this.line.length) { this.line = new Int16Array(size); this.at = 0; }
    for (let s = 0; s < out.length; s++) {
      let v = out[s]!;
      if (size) {
        const old = this.line[this.at]!;
        this.line[this.at] = v;
        this.at = (this.at + 1) % size;
        v = old;
      }
      out[s] = Math.round(v * gain);
    }
    return out;
  }

  clear(): void { this.queue = []; this.frames = 0; this.playing = false; this.line = new Int16Array(0); this.at = 0; }
}
