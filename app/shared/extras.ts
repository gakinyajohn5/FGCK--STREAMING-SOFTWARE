/** Settings that are not part of the engine's StudioState. Owned by Claude 1; others import only. */

import { FLAT, readTone, type Tone } from './tone';

export interface AppExtras {
  transition: { kind: 'cut' | 'fade'; durationMs: number };
  motion: { enabled: boolean; fps: 15 | 25 | 30; speed: number };
  mixer: { volume: number; muted: boolean } & Partial<Tone>; // volume 0-100; pan and EQ are Going out only
  bilingual: 'both' | 'first' | 'second';
  /** Per output: 'green' = plain green screen, 'transparent' = see-through page (needs a transparent window). */
  output: { screen: OutputMode; stream: OutputMode };
}

export type OutputMode = 'normal' | 'green' | 'transparent';

export type PartialExtras = {
  [K in keyof AppExtras]?: Partial<AppExtras[K]> | AppExtras[K];
};

export const DEFAULT_EXTRAS: AppExtras = {
  transition: { kind: 'fade', durationMs: 300 },
  motion: { enabled: true, fps: 15, speed: 1 },
  mixer: { volume: 100, muted: false, ...FLAT },
  bilingual: 'both',
  output: { screen: 'normal', stream: 'normal' },
};

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Merges a partial update into `base`, ignoring anything invalid. Always returns a complete, valid object. */
export function sanitizeExtras(raw: unknown, base: AppExtras = DEFAULT_EXTRAS): AppExtras {
  if (!isRec(raw)) return base;
  const t = isRec(raw.transition) ? raw.transition : {};
  const m = isRec(raw.motion) ? raw.motion : {};
  const x = isRec(raw.mixer) ? raw.mixer : {};
  const o = isRec(raw.output) ? raw.output : {};
  const mode = (v: unknown, b: OutputMode): OutputMode => (v === 'normal' || v === 'green' || v === 'transparent' ? v : b);
  const fps = m.fps === 15 || m.fps === 25 || m.fps === 30 ? m.fps : base.motion.fps;
  const speed = typeof m.speed === 'number' && m.speed >= 0.25 && m.speed <= 3 ? m.speed : base.motion.speed;
  return {
    transition: {
      kind: t.kind === 'cut' || t.kind === 'fade' ? t.kind : base.transition.kind,
      durationMs: typeof t.durationMs === 'number' && Number.isFinite(t.durationMs) ? Math.max(0, Math.min(2000, Math.round(t.durationMs))) : base.transition.durationMs,
    },
    motion: { enabled: typeof m.enabled === 'boolean' ? m.enabled : base.motion.enabled, fps, speed },
    mixer: {
      volume: typeof x.volume === 'number' && Number.isFinite(x.volume) ? Math.max(0, Math.min(100, Math.round(x.volume))) : base.mixer.volume,
      muted: typeof x.muted === 'boolean' ? x.muted : base.mixer.muted,
      ...readTone(x, readTone(base.mixer)),
    },
    output: { screen: mode(o.screen, base.output.screen), stream: mode(o.stream, base.output.stream) },
    bilingual: raw.bilingual === 'both' || raw.bilingual === 'first' || raw.bilingual === 'second' ? raw.bilingual : base.bilingual,
  };
}
