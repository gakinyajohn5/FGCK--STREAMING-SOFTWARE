/* Motion scenes ported from the church's previous presentation page (same ids, names and drawing code). Pure canvas, no network. */
import { drawRadialBg, warpRays } from './common';

export function renderInwardTunnel(t: number, c: CanvasRenderingContext2D, w: number, h: number, sides: number, baseRot: number, col1: string, col2: string, bgInner: string, bgOuter: string): void {
  drawRadialBg(c, w, h, bgInner, bgOuter);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxRadius = Math.hypot(cx, cy) * 1.12;
  const rings = 14;

  c.save();
  for (let i = 0; i < rings; i++) {
    const p = ((t * 0.25) + i / rings) % 1;
    const scale = Math.pow(1 - p, 2.3);
    const radius = maxRadius * scale;
    if (radius < 3) continue;

    const alpha = Math.sin(p * Math.PI);
    const stroke = i % 2 === 0 ? col1 : col2;
    const rot = baseRot + Math.sin(t * 0.4) * 0.22 * p;

    c.strokeStyle = stroke;
    c.shadowColor = stroke;
    c.shadowBlur = 14 * scale + 3;
    c.lineWidth = Math.max(1.2, 4.2 * scale);
    c.globalAlpha = Math.max(0, Math.min(1, alpha * 0.92));

    c.beginPath();
    for (let s = 0; s <= sides; s++) {
      const ang = rot + (s / sides) * Math.PI * 2;
      const px = cx + Math.cos(ang) * radius * (sides === 4 ? 1.24 : 1);
      const py = cy + Math.sin(ang) * radius * (sides === 4 ? 0.86 : 1);
      if (s === 0) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
    c.stroke();
  }
  c.restore();
}

export function bgNeonSquareTunnel(t: number, c: CanvasRenderingContext2D, w: number, h: number): void { renderInwardTunnel(t, c, w, h, 4, Math.PI / 4, "#ec4899", "#22d3ee", "#180629", "#04010a"); }
export function bgNeonTriangleTunnel(t: number, c: CanvasRenderingContext2D, w: number, h: number): void { renderInwardTunnel(t, c, w, h, 3, -Math.PI / 2, "#a855f7", "#f43f5e", "#1d062e", "#05010c"); }
export function bgNeonHexTunnel(t: number, c: CanvasRenderingContext2D, w: number, h: number): void { renderInwardTunnel(t, c, w, h, 6, 0, "#3b82f6", "#c084fc", "#091638", "#020510"); }

export function bgNeonCrossTunnel(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  drawRadialBg(c, w, h, "#160a33", "#030209");
  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxH = Math.max(w, h) * 1.05;
  const count = 11;

  c.save();
  for (let i = 0; i < count; i++) {
    const p = ((t * 0.22) + i / count) % 1;
    const scale = Math.pow(1 - p, 2.2);
    const ch = maxH * scale;
    if (ch < 6) continue;

    const cw = ch * 0.64;
    const arm = ch * 0.14;
    const barY = cy - ch * 0.14;
    const col = i % 2 === 0 ? "#60a5fa" : "#e879f9";

    c.strokeStyle = col;
    c.shadowColor = col;
    c.shadowBlur = 16 * scale + 3;
    c.lineWidth = Math.max(1.2, 3.6 * scale);
    c.globalAlpha = Math.sin(p * Math.PI) * 0.9;

    c.beginPath();
    c.moveTo(cx - arm / 2, cy - ch / 2);
    c.lineTo(cx + arm / 2, cy - ch / 2);
    c.lineTo(cx + arm / 2, barY - arm / 2);
    c.lineTo(cx + cw / 2, barY - arm / 2);
    c.lineTo(cx + cw / 2, barY + arm / 2);
    c.lineTo(cx + arm / 2, barY + arm / 2);
    c.lineTo(cx + arm / 2, cy + ch / 2);
    c.lineTo(cx - arm / 2, cy + ch / 2);
    c.lineTo(cx - arm / 2, barY + arm / 2);
    c.lineTo(cx - cw / 2, barY + arm / 2);
    c.lineTo(cx - cw / 2, barY - arm / 2);
    c.lineTo(cx - arm / 2, barY - arm / 2);
    c.closePath();
    c.stroke();
  }
  c.restore();
}

export function bgSynthRingWarp(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  drawRadialBg(c, w, h, "#26073b", "#05010a");
  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxR = Math.hypot(cx, cy) * 1.08;
  const rings = 14;

  c.save();
  for (let i = 0; i < rings; i++) {
    const p = ((t * 0.28) + i / rings) % 1;
    const scale = Math.pow(1 - p, 2.1);
    const r = maxR * scale;
    if (r < 3) continue;

    const col = i % 2 === 0 ? "#d946ef" : "#38bdf8";
    c.strokeStyle = col;
    c.shadowColor = col;
    c.shadowBlur = 14;
    c.lineWidth = Math.max(1.2, 3.8 * scale);
    c.globalAlpha = Math.sin(p * Math.PI) * 0.9;
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.stroke();
  }
  c.restore();
}

export function bgChromaticArchway(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#0b051d");
  g.addColorStop(1, "#1e1b4b");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const layers = 12;
  c.save();
  for (let i = 0; i < layers; i++) {
    const p = ((t * 0.22) + i / layers) % 1;
    const scale = Math.pow(1 - p, 2.0);
    const archW = w * 0.85 * scale;
    const archH = h * 0.82 * scale;
    if (archW < 10) continue;

    const bottomY = h * 0.52 + h * 0.4 * scale;
    const springY = bottomY - archH * 0.55;
    const rad = archW * 0.5;
    const col = i % 2 === 0 ? "#ec4899" : "#818cf8";

    c.strokeStyle = col;
    c.shadowColor = col;
    c.shadowBlur = 14 * scale + 2;
    c.lineWidth = Math.max(1.2, 3.5 * scale);
    c.globalAlpha = Math.sin(p * Math.PI) * 0.9;

    c.beginPath();
    c.moveTo(cx - rad, bottomY);
    c.lineTo(cx - rad, springY);
    c.arc(cx, springY, rad, Math.PI, 0, false);
    c.lineTo(cx + rad, bottomY);
    c.stroke();
  }
  c.restore();
}

export function bgCyberGridCorridor(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  c.fillStyle = "#040814";
  c.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.5;
  c.save();
  c.strokeStyle = "rgba(34, 211, 238, 0.32)";
  c.lineWidth = 1.3;
  for (let a = 0; a < 16; a++) {
    const theta = (a / 16) * Math.PI * 2;
    c.beginPath();
    c.moveTo(cx, cy);
    c.lineTo(cx + Math.cos(theta) * w, cy + Math.sin(theta) * h);
    c.stroke();
  }

  const frames = 12;
  for (let i = 0; i < frames; i++) {
    const p = ((t * 0.25) + i / frames) % 1;
    const scale = Math.pow(1 - p, 2.3);
    const rw = w * 1.25 * scale;
    const rh = h * 1.25 * scale;
    if (rw < 6) continue;

    c.strokeStyle = "#22d3ee";
    c.shadowColor = "#06b6d4";
    c.shadowBlur = 10;
    c.lineWidth = Math.max(1, 2.8 * scale);
    c.globalAlpha = Math.sin(p * Math.PI) * 0.85;
    c.strokeRect(cx - rw / 2, cy - rh / 2, rw, rh);
  }
  c.restore();
}

export function bgStarfieldInward(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  c.fillStyle = "#03040c";
  c.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.5;
  const maxDist = Math.hypot(cx, cy);

  c.save();
  for (const r of warpRays) {
    const p = (t * r.speed + r.offset) % 1;
    const rHead = maxDist * Math.pow(1 - p, 1.6);
    const rTail = maxDist * Math.pow(1 - Math.max(0, p - 0.08), 1.6);

    c.strokeStyle = r.color;
    c.shadowColor = r.color;
    c.shadowBlur = 8;
    c.lineWidth = Math.max(1, 2.6 * (1 - p));
    c.globalAlpha = Math.sin(p * Math.PI);

    c.beginPath();
    c.moveTo(cx + Math.cos(r.angle) * rHead, cy + Math.sin(r.angle) * rHead);
    c.lineTo(cx + Math.cos(r.angle) * rTail, cy + Math.sin(r.angle) * rTail);
    c.stroke();
  }
  c.restore();
}
