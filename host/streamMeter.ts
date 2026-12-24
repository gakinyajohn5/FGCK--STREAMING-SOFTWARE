/** Turns the encoder's "-progress" lines into recent bitrate, speed and newly dropped frames. */
export interface ProgressSample { totalBytes: number | null; outTimeUs: number; dropFrames: number | null }
export interface StreamMetrics {
  bitrateKbps: number | null; // what was actually sent over the last few seconds
  droppedFrames: number | null; // since this stream (re)started
  newDroppedFrames: number | null; // within the last few seconds
  speed: number | null; // 1 = keeping up with real time
}
export const NO_METRICS: StreamMetrics = { bitrateKbps: null, droppedFrames: null, newDroppedFrames: null, speed: null };
const WINDOW_MS = 6_000;
const STALE_MS = 5_000;

export function progressParser(onSample: (s: ProgressSample) => void): (line: string) => void {
  let block: Record<string, string> = {};
  const num = (v: string | undefined) => (v !== undefined && /^\d+$/.test(v.trim()) ? Number(v) : null);
  return (line) => {
    const at = line.indexOf('=');
    if (at < 0) return;
    const key = line.slice(0, at);
    block[key] = line.slice(at + 1);
    if (key !== 'progress') return;
    const out = num(block.out_time_us);
    if (out !== null) onSample({ totalBytes: num(block.total_size), outTimeUs: out, dropFrames: num(block.drop_frames) });
    block = {};
  };
}

export class StreamMeter {
  private samples: (ProgressSample & { at: number })[] = [];
  constructor(private readonly now: () => number = Date.now) {}

  reset(): void { this.samples = []; }

  add(sample: ProgressSample): void {
    const at = this.now();
    this.samples.push({ ...sample, at });
    while (this.samples.length > 2 && at - this.samples[1].at >= WINDOW_MS) this.samples.shift();
  }

  read(): StreamMetrics {
    const last = this.samples[this.samples.length - 1];
    if (!last || this.now() - last.at > STALE_MS) return NO_METRICS;
    const first = this.samples[0];
    const ms = last.at - first.at;
    const enough = ms >= 1_500;
    return {
      bitrateKbps: enough && first.totalBytes !== null && last.totalBytes !== null ? ((last.totalBytes - first.totalBytes) * 8) / ms : null,
      droppedFrames: last.dropFrames,
      newDroppedFrames: enough && first.dropFrames !== null && last.dropFrames !== null ? last.dropFrames - first.dropFrames : null,
      speed: enough ? (last.outTimeUs - first.outTimeUs) / 1000 / ms : null,
    };
  }
}
