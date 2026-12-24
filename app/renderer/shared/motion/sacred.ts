/* Motion scenes ported from the church's previous presentation page (same ids, names and drawing code). Pure canvas, no network. */
import { drawRadialBg } from './common';

/* ===================================================================
   8 SACRED & BIBLICAL ILLUSTRATED SCENES
   =================================================================== */

// S1. Jesus Carrying the Cross up Calvary Hill (Golden Sunrise & Silhouette)
export function bgJesusCarryingCross(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#14081c");
  sky.addColorStop(0.38, "#6b1d2f");
  sky.addColorStop(0.68, "#d97706");
  sky.addColorStop(0.86, "#fde68a");
  sky.addColorStop(1, "#1c0a04");
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);

  // Glowing sun & heavenly light rays
  const sunX = w * 0.72;
  const sunY = h * 0.48;
  const pulse = 1 + 0.05 * Math.sin(t * 0.8);
  const sunGlow = c.createRadialGradient(sunX, sunY, 4, sunX, sunY, Math.max(w, h) * 0.55 * pulse);
  sunGlow.addColorStop(0, "rgba(255, 251, 235, 0.92)");
  sunGlow.addColorStop(0.22, "rgba(251, 191, 36, 0.45)");
  sunGlow.addColorStop(1, "rgba(217, 119, 6, 0)");
  c.fillStyle = sunGlow;
  c.fillRect(0, 0, w, h);

  // Diagonal sunbeams
  c.save();
  c.globalCompositeOperation = "lighter";
  for (let i = 0; i < 6; i++) {
    const sway = Math.sin(t * 0.35 + i) * 0.04;
    c.fillStyle = "rgba(254, 240, 138, 0.08)";
    c.beginPath();
    c.moveTo(sunX, sunY);
    c.lineTo(w * (0.05 + i * 0.16 + sway), h);
    c.lineTo(w * (0.18 + i * 0.16 + sway), h);
    c.closePath();
    c.fill();
  }
  c.restore();

  // Distant mountain ridge
  c.fillStyle = "#291014";
  c.beginPath();
  c.moveTo(0, h * 0.74);
  c.lineTo(w * 0.25, h * 0.62);
  c.lineTo(w * 0.52, h * 0.71);
  c.lineTo(w * 0.82, h * 0.58);
  c.lineTo(w, h * 0.67);
  c.lineTo(w, h);
  c.lineTo(0, h);
  c.closePath();
  c.fill();

  // Ascending Calvary hill slope
  c.fillStyle = "#0d0403";
  c.beginPath();
  c.moveTo(0, h * 0.86);
  c.quadraticCurveTo(w * 0.45, h * 0.74, w, h * 0.64);
  c.lineTo(w, h);
  c.lineTo(0, h);
  c.closePath();
  c.fill();

  // Silhouette of Jesus climbing uphill carrying the heavy wooden cross
  const walkBob = Math.sin(t * 1.4) * (h * 0.005);
  const jx = w * 0.47;
  const jy = h * 0.74 + walkBob;
  const scale = Math.min(w, h) * 0.0024;

  c.save();
  c.translate(jx, jy);
  c.scale(scale, scale);
  c.fillStyle = "#080202";
  c.strokeStyle = "#080202";
  c.lineCap = "round";

  // Heavy timber cross beam dragging behind & resting on shoulder
  c.save();
  c.rotate(-0.42);
  c.fillRect(-155, -26, 235, 13); // Main beam
  c.fillRect(18, -68, 12, 96);   // Crossbar
  c.restore();

  // Robed figure leaning forward under weight
  c.beginPath();
  c.moveTo(-26, 38);   // Back hem of robe
  c.lineTo(-10, -28);  // Back
  c.lineTo(14, -36);   // Shoulder
  c.lineTo(26, -6);    // Chest
  c.lineTo(22, 38);    // Front hem
  c.closePath();
  c.fill();

  // Bowed head & crown silhouette
  c.beginPath();
  c.arc(21, -46, 11, 0, Math.PI * 2);
  c.fill();

  // Arms gripping the crossbeam
  c.lineWidth = 7;
  c.beginPath();
  c.moveTo(10, -30);
  c.lineTo(24, -22);
  c.lineTo(14, -14);
  c.stroke();

  // Golden rim-light halo outline around figure
  c.strokeStyle = "rgba(253, 224, 71, 0.55)";
  c.lineWidth = 2;
  c.beginPath();
  c.arc(21, -46, 13, -0.8, 1.2);
  c.stroke();
  c.restore();

  // Floating golden dust motes
  for (let i = 0; i < 26; i++) {
    const px = ((i * 0.19 + t * 0.015) % 1) * w;
    const py = ((i * 0.31 - t * 0.02 + 10) % 1) * h;
    c.fillStyle = "rgba(254, 240, 138, 0.35)";
    c.beginPath();
    c.arc(px, py, 1.6, 0, Math.PI * 2);
    c.fill();
  }
}

// S2. Calvary Three Crosses at Sunset
export function bgCalvaryThreeCrosses(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#120624");
  sky.addColorStop(0.45, "#701a45");
  sky.addColorStop(0.75, "#ea580c");
  sky.addColorStop(1, "#09030a");
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);

  // Radiant glow behind center cross
  const cx = w * 0.5;
  const cy = h * 0.44;
  const pulse = 0.9 + 0.1 * Math.sin(t * 0.9);
  const halo = c.createRadialGradient(cx, cy, 6, cx, cy, Math.max(w, h) * 0.48 * pulse);
  halo.addColorStop(0, "rgba(254, 249, 195, 0.78)");
  halo.addColorStop(0.35, "rgba(251, 146, 60, 0.32)");
  halo.addColorStop(1, "rgba(0, 0, 0, 0)");
  c.fillStyle = halo;
  c.fillRect(0, 0, w, h);

  // Hill silhouette
  c.fillStyle = "#08030a";
  c.beginPath();
  c.moveTo(0, h * 0.85);
  c.quadraticCurveTo(w * 0.5, h * 0.62, w, h * 0.85);
  c.lineTo(w, h);
  c.lineTo(0, h);
  c.closePath();
  c.fill();

  function drawCross(x: number, baseY: number, height: number, thick: number): void {
    const armW = height * 0.58;
    const barY = baseY - height * 0.72;
    c.fillStyle = "#08030a";
    c.fillRect(x - thick / 2, baseY - height, thick, height);
    c.fillRect(x - armW / 2, barY - thick / 2, armW, thick);
  }

  const mainH = Math.min(w, h) * 0.44;
  drawCross(cx, h * 0.74, mainH, Math.max(8, mainH * 0.065));
  drawCross(cx - w * 0.16, h * 0.77, mainH * 0.72, Math.max(6, mainH * 0.05));
  drawCross(cx + w * 0.16, h * 0.77, mainH * 0.72, Math.max(6, mainH * 0.05));
}

// S3. Empty Tomb Resurrection Glory
export function bgEmptyTombResurrection(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const bg = c.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#050b24");
  bg.addColorStop(0.6, "#1e3a8a");
  bg.addColorStop(1, "#090d16");
  c.fillStyle = bg;
  c.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.54;
  const tombR = Math.min(w, h) * 0.23;

  // Brilliant resurrection light pouring out of the open tomb
  const burst = 1 + 0.07 * Math.sin(t * 1.1);
  const light = c.createRadialGradient(cx, cy, 4, cx, cy, tombR * 2.6 * burst);
  light.addColorStop(0, "rgba(255, 255, 255, 0.98)");
  light.addColorStop(0.25, "rgba(254, 240, 138, 0.72)");
  light.addColorStop(0.6, "rgba(56, 189, 248, 0.24)");
  light.addColorStop(1, "rgba(0, 0, 0, 0)");
  c.fillStyle = light;
  c.fillRect(0, 0, w, h);

  // Stone hillside framing the tomb opening
  c.fillStyle = "#0a0e1a";
  c.beginPath();
  c.moveTo(0, h);
  c.lineTo(0, h * 0.42);
  c.quadraticCurveTo(cx, h * 0.18, w, h * 0.42);
  c.lineTo(w, h);
  c.closePath();
  c.fill();

  // Bright interior arch of the empty tomb
  const innerGlow = c.createRadialGradient(cx, cy, 5, cx, cy, tombR);
  innerGlow.addColorStop(0, "#ffffff");
  innerGlow.addColorStop(0.7, "#fef08a");
  innerGlow.addColorStop(1, "#f59e0b");
  c.fillStyle = innerGlow;
  c.beginPath();
  c.arc(cx, cy + tombR * 0.15, tombR * 0.78, Math.PI, 0);
  c.lineTo(cx + tombR * 0.78, h * 0.78);
  c.lineTo(cx - tombR * 0.78, h * 0.78);
  c.closePath();
  c.fill();

  // Rolled-away circular stone on the right
  c.fillStyle = "#111827";
  c.beginPath();
  c.arc(cx + tombR * 1.12, h * 0.66, tombR * 0.76, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = "rgba(254, 240, 138, 0.45)";
  c.lineWidth = 3;
  c.stroke();

  // Ground
  c.fillStyle = "#05070d";
  c.fillRect(0, h * 0.77, w, h * 0.23);
}

// S4. Crown of Thorns & Golden Glory
export function bgCrownOfThornsLight(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  drawRadialBg(c, w, h, "#3b0764", "#06020d");
  const cx = w * 0.5;
  const cy = h * 0.48;
  const rx = Math.min(w, h) * 0.26;
  const ry = rx * 0.42;

  // Heavenly golden aura
  const glow = c.createRadialGradient(cx, cy, 10, cx, cy, rx * 2.2);
  glow.addColorStop(0, "rgba(250, 204, 21, 0.35)");
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  c.fillStyle = glow;
  c.fillRect(0, 0, w, h);

  // Woven crown ring & thorns
  c.save();
  c.strokeStyle = "#d97706";
  c.shadowColor = "#fbbf24";
  c.shadowBlur = 16;
  for (let strand = 0; strand < 3; strand++) {
    c.lineWidth = 5 - strand;
    c.beginPath();
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const wave = Math.sin(a * 6 + t * 0.6 + strand * 2) * 5;
      const px = cx + Math.cos(a) * (rx + wave);
      const py = cy + Math.sin(a) * (ry + wave * 0.5);
      if (i === 0) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
    c.closePath();
    c.stroke();
  }

  // Sharp thorns around circumference
  c.fillStyle = "#fbbf24";
  for (let k = 0; k < 22; k++) {
    const a = (k / 22) * Math.PI * 2 + t * 0.08;
    const bx = cx + Math.cos(a) * rx;
    const by = cy + Math.sin(a) * ry;
    const tipAngle = a + (k % 2 === 0 ? 0.35 : -0.35);
    const tx = bx + Math.cos(tipAngle) * 20;
    const ty = by + Math.sin(tipAngle) * 16;
    c.beginPath();
    c.moveTo(bx - 3, by - 2);
    c.lineTo(tx, ty);
    c.lineTo(bx + 3, by + 2);
    c.closePath();
    c.fill();
  }
  c.restore();
}

// S5. Descending Dove & Holy Spirit Glory
export function bgDoveHolySpirit(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#082f49");
  g.addColorStop(0.55, "#0369a1");
  g.addColorStop(1, "#041224");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.42 + Math.sin(t * 1.2) * 8;

  // Radiant halo behind dove
  const halo = c.createRadialGradient(cx, cy, 6, cx, cy, Math.min(w, h) * 0.45);
  halo.addColorStop(0, "rgba(255, 255, 255, 0.85)");
  halo.addColorStop(0.35, "rgba(186, 230, 253, 0.35)");
  halo.addColorStop(1, "rgba(0, 0, 0, 0)");
  c.fillStyle = halo;
  c.fillRect(0, 0, w, h);

  // Stylized white dove silhouette with flapping wings
  const flap = Math.sin(t * 2.4) * 14;
  const sc = Math.min(w, h) * 0.0028;
  c.save();
  c.translate(cx, cy);
  c.scale(sc, sc);
  c.fillStyle = "#ffffff";
  c.shadowColor = "#e0f2fe";
  c.shadowBlur = 24;

  // Left wing
  c.beginPath();
  c.moveTo(-6, 0);
  c.quadraticCurveTo(-75, -75 + flap, -125, -35 + flap * 1.3);
  c.quadraticCurveTo(-65, -10, -10, 12);
  c.closePath();
  c.fill();

  // Right wing
  c.beginPath();
  c.moveTo(6, 0);
  c.quadraticCurveTo(75, -75 + flap, 125, -35 + flap * 1.3);
  c.quadraticCurveTo(65, -10, 10, 12);
  c.closePath();
  c.fill();

  // Body & tail
  c.beginPath();
  c.ellipse(0, 8, 13, 30, 0, 0, Math.PI * 2);
  c.fill();
  c.beginPath();
  c.moveTo(0, 32);
  c.lineTo(-18, 62);
  c.lineTo(18, 62);
  c.closePath();
  c.fill();
  c.restore();
}

// S6. Stained Glass Sanctuary
export function bgStainedGlassCathedral(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  c.fillStyle = "#090514";
  c.fillRect(0, 0, w, h);

  const cols = 10;
  const rows = 6;
  const cw = w / cols;
  const ch = h / rows;
  const palette = ["#be185d", "#7e22ce", "#1d4ed8", "#047857", "#b45309", "#4338ca"];

  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const idx = (r * 3 + col * 5) % palette.length;
      const shimmer = 0.55 + 0.35 * Math.sin(t * 0.8 + r + col);
      c.fillStyle = palette[idx];
      c.globalAlpha = shimmer;
      c.fillRect(col * cw + 2, r * ch + 2, cw - 4, ch - 4);
    }
  }
  c.globalAlpha = 1;

  // Rose window center glow
  const cx = w * 0.5;
  const cy = h * 0.45;
  const rad = Math.min(w, h) * 0.34;
  const rg = c.createRadialGradient(cx, cy, 4, cx, cy, rad);
  rg.addColorStop(0, "rgba(254, 240, 138, 0.72)");
  rg.addColorStop(0.6, "rgba(236, 72, 153, 0.25)");
  rg.addColorStop(1, "rgba(0, 0, 0, 0)");
  c.fillStyle = rg;
  c.beginPath();
  c.arc(cx, cy, rad, 0, Math.PI * 2);
  c.fill();
}

// S7. Gethsemane Olive Garden Moonlight
export function bgGethsemaneOliveNight(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#020817");
  sky.addColorStop(0.55, "#064e3b");
  sky.addColorStop(1, "#022c22");
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);

  // Moonlight beam
  const bx = w * 0.5;
  const sway = Math.sin(t * 0.3) * 30;
  const beam = c.createLinearGradient(bx + sway, 0, bx, h);
  beam.addColorStop(0, "rgba(186, 230, 253, 0.32)");
  beam.addColorStop(1, "rgba(16, 185, 129, 0.02)");
  c.fillStyle = beam;
  c.beginPath();
  c.moveTo(bx - 40 + sway, 0);
  c.lineTo(bx + 40 + sway, 0);
  c.lineTo(bx + w * 0.28, h);
  c.lineTo(bx - w * 0.28, h);
  c.closePath();
  c.fill();

  // Ground silhouette
  c.fillStyle = "#02130e";
  c.beginPath();
  c.moveTo(0, h * 0.82);
  c.quadraticCurveTo(w * 0.5, h * 0.72, w, h * 0.84);
  c.lineTo(w, h);
  c.lineTo(0, h);
  c.closePath();
  c.fill();
}

// S8. Bethlehem Starry Hills
export function bgShepherdStarryHills(t: number, c: CanvasRenderingContext2D, w: number, h: number): void {
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#030617");
  sky.addColorStop(0.65, "#0f172a");
  sky.addColorStop(1, "#1e1b4b");
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);

  // Twinkling stars
  for (let i = 0; i < 45; i++) {
    const sx = ((i * 73) % 100) / 100 * w;
    const sy = ((i * 41) % 65) / 100 * h;
    const a = 0.35 + 0.65 * Math.sin(t * 1.8 + i);
    c.fillStyle = `rgba(255, 255, 255, ${a})`;
    c.fillRect(sx, sy, 2, 2);
  }

  // Bright Star of Bethlehem
  const starX = w * 0.5;
  const starY = h * 0.26;
  const glow = c.createRadialGradient(starX, starY, 2, starX, starY, Math.min(w, h) * 0.24);
  glow.addColorStop(0, "rgba(255, 255, 255, 0.95)");
  glow.addColorStop(0.3, "rgba(253, 224, 71, 0.45)");
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  c.fillStyle = glow;
  c.fillRect(0, 0, w, h);

  // 4-point star flare
  c.strokeStyle = "rgba(254, 249, 195, 0.85)";
  c.lineWidth = 2.2;
  c.beginPath();
  c.moveTo(starX - 38, starY);
  c.lineTo(starX + 38, starY);
  c.moveTo(starX, starY - 52);
  c.lineTo(starX, starY + 75);
  c.stroke();

  // Rolling hills silhouette
  c.fillStyle = "#040711";
  c.beginPath();
  c.moveTo(0, h * 0.78);
  c.quadraticCurveTo(w * 0.35, h * 0.66, w * 0.7, h * 0.78);
  c.quadraticCurveTo(w * 0.88, h * 0.84, w, h * 0.75);
  c.lineTo(w, h);
  c.lineTo(0, h);
  c.closePath();
  c.fill();
}
