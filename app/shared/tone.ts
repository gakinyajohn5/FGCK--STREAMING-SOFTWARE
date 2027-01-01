/** Left/right pan and the three-band EQ, shared by the feeder (Going out) and the headphone listener. */
export interface Tone {
  pan: number; // -100 (left only) to 100 (right only)
  low: number; // dB, -12 to 12
  mid: number;
  high: number;
  /** Voice clean-up, 1 = on. Absent = off. */
  denoise?: number; gate?: number; comp?: number;
  /** Sound delay in milliseconds for lip sync, 1 to MAX_DELAY_MS. Absent = none. */
  delay?: number;
}
export const MAX_DELAY_MS = 2000;
export const CLEAN = ['denoise', 'gate', 'comp'] as const;
const CLEAN_FILTERS = {
  // The two notches take out mains hum (50 Hz and its first harmonic).
  denoise: 'highpass=f=80,bandreject=f=50:t=q:w=8,bandreject=f=100:t=q:w=8,afftdn=nr=12:nf=-30',
  gate: 'agate=threshold=0.015:ratio=4:attack=10:release=300',
  comp: 'acompressor=threshold=0.1:ratio=3:attack=20:release=250:makeup=2',
};
/** Goes last, after the EQ, so that an EQ boost cannot push the sound into distortion. */
const LIMITER = 'alimiter=limit=0.95:level=disabled';

export const FLAT: Tone = { pan: 0, low: 0, mid: 0, high: 0 };
export const EQ_MAX = 12;
export const LOW_HZ = 120;
export const MID_HZ = 1000;
export const HIGH_HZ = 5000;
/** ffmpeg slope that gives the same shelf curve as the browser's filters (measured), so Listen matches the stream. */
const SHELF_SLOPE = 0.56;

const num = (v: unknown, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(-max, Math.min(max, Math.round(v))) : fallback;

/** Anything missing or damaged keeps the value in `base`. */
export function readTone(raw: unknown, base: Tone = FLAT): Tone {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const on = CLEAN.filter((k) => (r[k] === undefined ? base[k] : r[k]) === 1);
  const delay = Math.max(0, num(r.delay, MAX_DELAY_MS, base.delay ?? 0));
  return { ...(delay > 0 ? { delay } : {}), ...Object.fromEntries(on.map((k) => [k, 1])), pan: num(r.pan, 100, base.pan), low: num(r.low, EQ_MAX, base.low), mid: num(r.mid, EQ_MAX, base.mid), high: num(r.high, EQ_MAX, base.high) };
}

/** Balance: the centre leaves both sides alone; moving to one side turns the other down. */
export const panGains = (pan: number): { left: number; right: number } => ({
  left: pan > 0 ? 1 - pan / 100 : 1,
  right: pan < 0 ? 1 + pan / 100 : 1,
});

/** ffmpeg filters for Going out. Every filter has a name so it can be changed while running. */
export function toneFilter(t: Tone): string {
  const g = panGains(t.pan);
  return [
    'aformat=sample_fmts=fltp:channel_layouts=stereo',
    ...CLEAN.filter((k) => t[k] === 1).map((k) => CLEAN_FILTERS[k]),
    ...(t.delay ? [`adelay=${t.delay}:all=1`] : []),
    `bass@golow=g=${t.low}:f=${LOW_HZ}:t=s:w=${SHELF_SLOPE}`,
    `equalizer@gomid=f=${MID_HZ}:t=q:w=1:g=${t.mid}`,
    `treble@gohigh=g=${t.high}:f=${HIGH_HZ}:t=s:w=${SHELF_SLOPE}`,
    `channelsplit=channel_layout=stereo[gol][gor];[gol]volume@panl=volume=${g.left.toFixed(3)}[gol2];[gor]volume@panr=volume=${g.right.toFixed(3)}[gor2];[gol2][gor2]join=inputs=2:channel_layout=stereo`,
    ...(t.comp === 1 ? [LIMITER] : []),
  ].join(',');
}

export function toneCommands(t: Tone): string[] {
  const g = panGains(t.pan);
  return [`bass@golow g ${t.low}`, `equalizer@gomid g ${t.mid}`, `treble@gohigh g ${t.high}`, `volume@panl volume ${g.left.toFixed(3)}`, `volume@panr volume ${g.right.toFixed(3)}`];
}
