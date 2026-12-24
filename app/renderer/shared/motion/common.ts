/* Motion scenes ported from the church's previous presentation page (same ids, names and drawing code). Pure canvas, no network. */
/** A scene draws one frame for time t (seconds) into a w x h canvas. */
export type SceneFn = (t: number, c: CanvasRenderingContext2D, w: number, h: number) => void;

export const particles = Array.from({ length: 64 }, (_: unknown, i: number) => ({
  x: ((i * 37) % 100) / 100,
  y: ((i * 61) % 100) / 100,
  r: 1.2 + (i % 4) * 1.1,
  vx: (((i % 7) - 3) * 0.00007),
  vy: -0.00016 - (i % 5) * 0.00006,
  phase: i * 0.55
}));

export const plexusNodes = Array.from({ length: 38 }, (_: unknown, i: number) => ({
  x: ((i * 43 + 11) % 100) / 100,
  y: ((i * 29 + 19) % 100) / 100,
  vx: (((i % 5) - 2) * 0.00045) || 0.0005,
  vy: ((((i + 2) % 5) - 2) * 0.00045) || -0.0005
}));

export const warpRays = Array.from({ length: 84 }, (_: unknown, i: number) => ({
  angle: (i / 84) * Math.PI * 2 + (i % 5) * 0.03,
  offset: (i * 0.13) % 1,
  speed: 0.24 + (i % 7) * 0.045,
  color: i % 2 === 0 ? "#38bdf8" : "#e879f9"
}));

export function drawRadialBg(c: CanvasRenderingContext2D, w: number, h: number, innerCol: string, outerCol: string): void {
  const g = c.createRadialGradient(w * 0.5, h * 0.5, 8, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
  g.addColorStop(0, innerCol);
  g.addColorStop(1, outerCol);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}

