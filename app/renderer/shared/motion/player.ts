/**
 * Draws one motion scene into a canvas at a fixed frame rate.
 * Uses a timer, not requestAnimationFrame: the offscreen Stream window is never "shown",
 * so rAF may not fire there. Time comes from the wall clock, so the Screen and the Stream
 * show the same moment of the scene.
 */
import type { MotionBackground } from './registry';

export type MotionFps = 15 | 25 | 30;

/** Scene time in seconds for a wall-clock time (wraps every hour to keep numbers small). */
export function sceneTime(nowMs: number): number {
  return (nowMs % 3_600_000) / 1000;
}

export class MotionPlayer {
  private readonly ctx: CanvasRenderingContext2D | null;
  private scene: MotionBackground | null = null;
  private fps: MotionFps = 25;
  private running = false;
  /** 1 = normal. Applied to the wall clock, so every output stays on the same moment. */
  private speed = 1;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Frames drawn since creation (tests and the CPU check read it). */
  frames = 0;
  lastError: string | null = null;

  constructor(private readonly canvas: HTMLCanvasElement, width = 1280, height = 720) {
    canvas.width = width;
    canvas.height = height;
    this.ctx = canvas.getContext('2d', { alpha: false });
  }

  get sceneId(): string | null {
    return this.scene?.id ?? null;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** scene null or running false stops the loop (no CPU used). */
  set(scene: MotionBackground | null, fps: MotionFps, running: boolean, speed = 1): void {
    this.speed = speed;
    const changed = scene !== this.scene;
    this.scene = scene;
    this.fps = fps === 15 || fps === 30 ? fps : 25;
    const shouldRun = running && !!scene && !!this.ctx;
    if (shouldRun && (!this.running || changed)) {
      this.running = true;
      this.stopTimer();
      this.tick();
    } else if (!shouldRun && this.running) {
      this.running = false;
      this.stopTimer();
    }
  }

  /** Draws one frame now (also used for still thumbnails). */
  drawOnce(nowMs = Date.now()): void {
    if (!this.scene || !this.ctx) return;
    const c = this.ctx;
    try {
      c.save();
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      this.scene.draw(sceneTime(nowMs * this.speed), c, this.canvas.width, this.canvas.height);
      c.restore();
      this.frames++;
      this.lastError = null;
    } catch (error) {
      c.restore();
      this.lastError = error instanceof Error ? error.message : String(error);
    }
  }

  stop(): void {
    this.running = false;
    this.stopTimer();
  }

  private stopTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private tick = (): void => {
    if (!this.running) return;
    const start = performance.now();
    this.drawOnce();
    const spent = performance.now() - start;
    this.timer = setTimeout(this.tick, Math.max(1, 1000 / this.fps - spent));
  };
}
