/* Motion scenes ported from the church's previous presentation page (same ids, names and drawing code). Pure canvas, no network. */
import { drawRadialBg, particles, plexusNodes } from './common';

export function bgDarkBlueCross(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const pulse = 0.5 + 0.5 * Math.sin(t * 0.55);
  drawRadialBg(c, w, h, `rgba(29, 78, 216, ${0.26 + pulse * 0.1})`, "#030714");

  const cx = w * 0.5;
  const cy = h * 0.46;
  const ch = Math.min(w, h) * 0.66;
  const cw = ch * 0.62;
  const thick = Math.max(10, ch * 0.085);
  const barY = cy - ch * 0.14;

  c.save();
  c.shadowColor = `rgba(96, 165, 250, ${0.45 + pulse * 0.3})`;
  c.shadowBlur = 28 + pulse * 16;
  const cg = c.createLinearGradient(cx, cy - ch * 0.5, cx, cy + ch * 0.5);
  cg.addColorStop(0, `rgba(147, 197, 253, ${0.24 + pulse * 0.1})`);
  cg.addColorStop(0.5, `rgba(59, 130, 246, ${0.18 + pulse * 0.08})`);
  cg.addColorStop(1, "rgba(30, 58, 138, 0.04)");
  c.fillStyle = cg;
  c.fillRect(cx - thick / 2, cy - ch * 0.5, thick, ch);
  c.fillRect(cx - cw * 0.5, barY - thick / 2, cw, thick);
  c.restore();
}

export function bgNeonPurpleLines(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#140726");
  g.addColorStop(0.5, "#240b42");
  g.addColorStop(1, "#0d041a");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  const pad = Math.min(w, h) * 0.08;
  c.save();
  c.strokeStyle = "rgba(217, 70, 239, 0.55)";
  c.shadowColor = "#d946ef";
  c.shadowBlur = 18;
  c.lineWidth = 2.5;
  c.strokeRect(pad, pad, Math.max(10, w - pad * 2), Math.max(10, h - pad * 2));

  for (let i = 0; i < 6; i++) {
    const y = h * (0.14 + ((i * 0.14 + t * 0.04) % 0.72));
    c.strokeStyle = "rgba(232, 121, 249, 0.42)";
    c.lineWidth = i % 2 === 0 ? 2 : 1.2;
    c.beginPath();
    c.moveTo(pad, y);
    c.lineTo(w - pad, y);
    c.stroke();
  }
  c.restore();
}

export function bgNeonTealOrange(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#041c24");
  g.addColorStop(1, "#1c0d06");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.5;
  const sway = Math.sin(t * 0.7) * 16;
  c.save();
  c.strokeStyle = "#14b8a6";
  c.shadowColor = "#14b8a6";
  c.shadowBlur = 18;
  c.lineWidth = 2.8;
  c.strokeRect(cx - w * 0.35 + sway, cy - h * 0.3, w * 0.7, h * 0.6);

  c.strokeStyle = "#f97316";
  c.shadowColor = "#f97316";
  c.shadowBlur = 18;
  c.strokeRect(cx - w * 0.35 - sway, cy - h * 0.27, w * 0.7, h * 0.54);
  c.restore();
}

export function bgSwirlingBlueInk(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#0369a1");
  g.addColorStop(0.5, "#0284c7");
  g.addColorStop(1, "#082f49");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  for (let r = 0; r < 8; r++) {
    const ratio = r / 8;
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= w + 32; x += 32) {
      const w1 = Math.sin(x * 0.0035 + t * 0.65 + r * 0.9) * (h * 0.13);
      const w2 = Math.cos(x * 0.006 - t * 0.45 + r * 1.4) * (h * 0.07);
      c.lineTo(x, h * (0.12 + ratio * 0.85) + w1 + w2);
    }
    c.lineTo(w, h);
    c.closePath();
    c.fillStyle = r % 2 === 0 ? "rgba(56, 189, 248, 0.16)" : "rgba(7, 45, 78, 0.24)";
    c.fill();
  }
}

export function bgMagentaRays(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#12041c");
  g.addColorStop(0.55, "#3b0734");
  g.addColorStop(1, "#701a5c");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  c.save();
  c.globalCompositeOperation = "lighter";
  for (let i = 0; i < 7; i++) {
    const sway = Math.sin(t * 0.35 + i * 1.1) * 0.07;
    const topX = w * (0.25 + i * 0.09);
    const bLeft = w * (-0.1 + i * 0.18 + sway);
    const bRight = bLeft + w * 0.22;
    const rg = c.createLinearGradient(topX, 0, (bLeft + bRight) * 0.5, h);
    rg.addColorStop(0, "rgba(232, 121, 249, 0.22)");
    rg.addColorStop(1, "rgba(219, 39, 119, 0)");
    c.fillStyle = rg;
    c.beginPath();
    c.moveTo(topX - 25, 0);
    c.lineTo(topX + 25, 0);
    c.lineTo(bRight, h);
    c.lineTo(bLeft, h);
    c.closePath();
    c.fill();
  }
  c.restore();
}

export function bgPlexusConstellation(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#050b1a");
  g.addColorStop(1, "#110a29");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  const maxDist = Math.min(w, h) * 0.24;
  c.save();
  for (let i = 0; i < plexusNodes.length; i++) {
    const n = plexusNodes[i];
    const px = ((n.x + t * n.vx * 24) % 1 + 1) % 1 * w;
    const py = ((n.y + t * n.vy * 24) % 1 + 1) % 1 * h;

    for (let j = i + 1; j < plexusNodes.length; j++) {
      const m = plexusNodes[j];
      const qx = ((m.x + t * m.vx * 24) % 1 + 1) % 1 * w;
      const qy = ((m.y + t * m.vy * 24) % 1 + 1) % 1 * h;
      const dist = Math.hypot(px - qx, py - qy);
      if (dist < maxDist) {
        c.strokeStyle = `rgba(56, 189, 248, ${(1 - dist / maxDist) * 0.45})`;
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(px, py);
        c.lineTo(qx, qy);
        c.stroke();
      }
    }

    c.fillStyle = "#c084fc";
    c.beginPath();
    c.arc(px, py, 2.5, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

export function bgLiquidMeshGradient(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  c.fillStyle = "#120726";
  c.fillRect(0, 0, w, h);

  const blobs = [
    { x: 0.3 + 0.2 * Math.sin(t * 0.4), y: 0.35 + 0.18 * Math.cos(t * 0.35), r: 0.55, col: "rgba(124, 58, 237, 0.52)" },
    { x: 0.7 + 0.2 * Math.cos(t * 0.32), y: 0.6 + 0.2 * Math.sin(t * 0.45), r: 0.55, col: "rgba(219, 39, 119, 0.48)" },
    { x: 0.5 + 0.25 * Math.sin(t * 0.28), y: 0.7 + 0.15 * Math.cos(t * 0.5), r: 0.5, col: "rgba(37, 99, 235, 0.42)" }
  ];

  c.save();
  c.globalCompositeOperation = "lighter";
  for (const b of blobs) {
    const bx = b.x * w;
    const by = b.y * h;
    const br = Math.max(w, h) * b.r;
    const rg = c.createRadialGradient(bx, by, 8, bx, by, br);
    rg.addColorStop(0, b.col);
    rg.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = rg;
    c.fillRect(0, 0, w, h);
  }
  c.restore();
}

export function bgAuroraBorealisWave(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#030b14");
  g.addColorStop(1, "#071f24");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  const bands = ["rgba(16, 185, 129, 0.24)", "rgba(45, 212, 191, 0.2)", "rgba(139, 92, 246, 0.18)"];
  c.save();
  c.globalCompositeOperation = "lighter";
  bands.forEach((col: string, idx: number) => {
    c.beginPath();
    c.moveTo(0, h);
    for (let x = 0; x <= w + 32; x += 32) {
      const y = h * (0.34 + idx * 0.12) + Math.sin(x * 0.004 + t * 0.55 + idx * 1.5) * (h * 0.12);
      c.lineTo(x, y);
    }
    c.lineTo(w, 0);
    c.lineTo(0, 0);
    c.closePath();
    c.fillStyle = col;
    c.fill();
  });
  c.restore();
}

export function bgGoldenParticles(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  drawRadialBg(c, w, h, "#2b1404", "#060301");
  c.save();
  for (const p of particles) {
    const px = ((p.x + t * p.vx * 18) % 1 + 1) % 1 * w;
    const py = ((p.y + t * p.vy * 18) % 1 + 1) % 1 * h;
    const glow = 0.28 + 0.42 * Math.sin(t * 1.5 + p.phase);
    c.fillStyle = `rgba(251, 191, 36, ${glow})`;
    c.beginPath();
    c.arc(px, py, p.r * 1.6, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

export function bgVelvetVioletWaves(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#190733");
  g.addColorStop(1, "#080314");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  for (let wv = 0; wv < 6; wv++) {
    c.beginPath();
    for (let x = 0; x <= w + 28; x += 28) {
      const y = h * (0.22 + wv * 0.12) + Math.sin(x * 0.005 + t * 0.5 + wv) * (h * 0.08);
      if (x === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.strokeStyle = `rgba(167, 139, 250, ${0.14 + wv * 0.04})`;
    c.lineWidth = 2.2;
    c.stroke();
  }
}

export function bgCathedralLightBeams(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#140b2e");
  g.addColorStop(1, "#05030d");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  c.save();
  c.globalCompositeOperation = "lighter";
  for (let i = 0; i < 6; i++) {
    const shift = Math.sin(t * 0.3 + i) * 35;
    const xTop = w * (0.18 + i * 0.12) + shift;
    const xBot = xTop + Math.cos(t * 0.25 + i) * 90;
    c.strokeStyle = "rgba(232, 121, 249, 0.15)";
    c.lineWidth = 28;
    c.beginPath();
    c.moveTo(xTop, 0);
    c.lineTo(xBot, h);
    c.stroke();
  }
  c.restore();
}

export function bgPrismBokeh(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  drawRadialBg(c, w, h, "#190b2e", "#04020a");
  c.save();
  c.globalCompositeOperation = "lighter";
  for (let i = 0; i < 24; i++) {
    const bx = (((i * 0.17 + t * 0.02 * (i % 3 === 0 ? 1 : -1)) % 1) + 1) % 1 * w;
    const by = (((i * 0.29 + Math.sin(t * 0.4 + i) * 0.06) % 1) + 1) % 1 * h;
    const rad = 18 + (i % 5) * 14;
    c.fillStyle = i % 2 === 0 ? "rgba(236, 72, 153, 0.11)" : "rgba(56, 189, 248, 0.11)";
    c.beginPath();
    c.arc(bx, by, rad, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

export function bgEmberRising(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, h, 0, 0);
  g.addColorStop(0, "#2c0d04");
  g.addColorStop(0.6, "#120608");
  g.addColorStop(1, "#050208");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  c.save();
  for (const p of particles) {
    const px = (((p.x + Math.sin(t * 0.8 + p.phase) * 0.03) % 1) + 1) % 1 * w;
    const py = (((p.y - t * 0.05 * (1 + (p.r % 3) * 0.35)) % 1) + 1) % 1 * h;
    const alpha = 0.35 + 0.45 * Math.sin(t * 2.2 + p.phase);
    c.fillStyle = `rgba(251, 146, 60, ${alpha})`;
    c.beginPath();
    c.arc(px, py, p.r * 1.2, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

export function bgMidnightGrid(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#050917");
  g.addColorStop(1, "#0f1d3d");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  const spacing = 46;
  const offsetX = (t * 14) % spacing;
  const offsetY = (t * 10) % spacing;

  c.save();
  c.strokeStyle = "rgba(96, 165, 250, 0.15)";
  c.lineWidth = 1;
  for (let x = -spacing + offsetX; x <= w + spacing; x += spacing) {
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x, h);
    c.stroke();
  }
  for (let y = -spacing + offsetY; y <= h + spacing; y += spacing) {
    c.beginPath();
    c.moveTo(0, y);
    c.lineTo(w, y);
    c.stroke();
  }
  c.restore();
}
