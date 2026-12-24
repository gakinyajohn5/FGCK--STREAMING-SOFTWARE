/**
 * Stats: AppStats once a second on CH.stats.
 *  - cpuPercent: Electron's own processes (operator, outputs, GPU) from app.getAppMetrics(), as a share of the whole computer (0-100).
 *    ffmpeg (feeder and encoders) are separate programs and are NOT in this number.
 *  - uptimes: measured from the moment the runner reports "live"; they restart at 0 after a reconnect.
 * Pure class: the caller gives the CPU reader, the runner and the sender.
 */
import type { AppStats } from '../../shared/ipc';

export type RunnerLike = {
  getStatus(channel: 'stream' | 'recording'): { state: string; metrics?: import('../../../host/streamMeter').StreamMetrics };
  subscribe(listener: (status: { channel: 'stream' | 'recording'; state: string }) => void): () => void;
};

export function cpuFromMetrics(metrics: { cpu: { percentCPUUsage: number } }[], cores: number): number {
  const sum = metrics.reduce((t, m) => t + (Number.isFinite(m.cpu.percentCPUUsage) ? m.cpu.percentCPUUsage : 0), 0);
  // Chromium reports 100 per fully used core; divide by the core count for a share of the whole machine.
  return Math.max(0, Math.min(100, Math.round((sum / Math.max(1, cores)) * 10) / 10));
}

export class StatsPump {
  private since: Record<'stream' | 'recording', number | null> = { stream: null, recording: null };
  private timer: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly o: {
      runner: RunnerLike;
      readCpu: () => number;
      feedRunning: () => boolean;
      send: (stats: AppStats) => void;
      now?: () => number;
      periodMs?: number;
      onTick?: () => void;
    },
  ) {}

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private track(channel: 'stream' | 'recording', state: string): void {
    if (state === 'live') {
      if (this.since[channel] === null) this.since[channel] = this.now();
    } else this.since[channel] = null;
  }

  snapshot(): AppStats {
    let cpu = 0;
    try {
      cpu = this.o.readCpu();
    } catch {
      // A failed reading shows 0, never an error.
    }
    const t = this.now();
    const m = this.o.runner.getStatus('stream').metrics;
    return {
      bitrateKbps: m?.bitrateKbps ?? undefined,
      droppedFrames: m?.droppedFrames ?? undefined,
      streamSpeed: m?.speed ?? undefined,
      newDroppedFrames: m?.newDroppedFrames ?? undefined,
      cpuPercent: cpu,
      streamUptimeMs: this.since.stream === null ? 0 : Math.max(0, t - this.since.stream),
      recordingUptimeMs: this.since.recording === null ? 0 : Math.max(0, t - this.since.recording),
      feedRunning: this.o.feedRunning(),
    };
  }

  start(): void {
    if (this.timer) return;
    for (const c of ['stream', 'recording'] as const) this.track(c, this.o.runner.getStatus(c).state);
    this.unsubscribe = this.o.runner.subscribe((s) => this.track(s.channel, s.state));
    this.timer = setInterval(() => {
      try {
        this.o.send(this.snapshot());
        this.o.onTick?.();
      } catch {
        // Stats must never disturb the service.
      }
    }, this.o.periodMs ?? 1000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}
