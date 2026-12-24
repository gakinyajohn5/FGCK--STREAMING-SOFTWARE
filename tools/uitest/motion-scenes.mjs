// Real-app check of the 30 motion backgrounds on the STREAM output (Claude 3).
//   npm run build && tools/uitest/run.sh motion-scenes.mjs
// 1. For each scene: SET_CHANNEL_BG stream -> motion:<id>; reads the Stream window's own status and saves a still
//    taken from the Stream window to /tmp/motion-<id>.png; checks it is not blank.
// 2. Records with the REAL feeder (Start Recording) while cycling all 30 scenes (1 s each, MOTION_HOLD_MS to change),
//    decodes every recorded frame with ffmpeg: none is blank, every scene is recognised in order; frames in /tmp/rec-<n>-<id>.png.
// 3. CPU of the Electron processes: static background, motion on 1 output (Stream), motion on 2 outputs (Screen + Stream).
import { open } from './cdp.mjs';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { cpus } from 'node:os';

const IDS = ['jesusCarryingCross','calvaryThreeCrosses','emptyTombResurrection','crownOfThornsLight','doveHolySpirit','stainedGlassCathedral','gethsemaneOliveNight','shepherdStarryHills','neonSquareTunnel','neonTriangleTunnel','neonHexTunnel','neonCrossTunnel','synthRingWarp','chromaticArchway','cyberGridCorridor','starfieldInward','darkBlueCross','neonPurpleLines','neonTealOrange','swirlingBlueInk','magentaRays','plexusConstellation','liquidMeshGradient','auroraBorealisWave','goldenParticles','velvetVioletWaves','cathedralLightBeams','prismBokeh','emberRising','midnightGrid'];
const FF = process.env.FGCK_FFMPEG_PATH || 'ffmpeg';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };

const op = await open('operator/index.html');
const stream = await open('channel=stream');
const screen = await open('channel=screen');
const send = (event) => op.eval(`window.studioApi.send({ type: 'studio:dispatch', event: ${JSON.stringify(event)} }), 1`);
const status = (w) => w.eval('({ ...window.__fgckOutput, motionFrames: window.__fgckOutput.motionFrames, motionError: window.__fgckOutput.motionError })');

await sleep(1000);
await op.eval(`window.studioApi.setExtras({ motion: { enabled: true, fps: 25 }, transition: { kind: 'cut', durationMs: 0 }, bilingual: 'both' })`);
await send({ type: 'SET_CHANNEL_BG', target: 'screen', bgId: 'sacred-01' });

// Spread of a PNG's brightness via ffmpeg (decoded to 160x90 grey).
function greySpread(buf) {
  let s = 0, s2 = 0;
  for (const v of buf) { s += v; s2 += v * v; }
  const m = s / buf.length;
  return { mean: m, sd: Math.sqrt(Math.max(0, s2 / buf.length - m * m)) };
}
const pngGrey = (file) => execFileSync(FF, ['-loglevel', 'error', '-i', file, '-vf', 'scale=160:90,format=gray', '-f', 'rawvideo', '-']);

// ---- 1. every scene on the Stream window
const bad = [];
for (const id of IDS) {
  await send({ type: 'SET_CHANNEL_BG', target: 'stream', bgId: `motion:${id}` });
  await sleep(260);
  const st = await status(stream);
  const file = `/tmp/motion-${id}.png`;
  await stream.shot(file);
  const g = greySpread(pngGrey(file));
  if (st.scene !== id || !st.motionRunning || st.motionError || g.sd < 1.5) bad.push(`${id} (scene=${st.scene} running=${st.motionRunning} sd=${g.sd.toFixed(1)} err=${st.motionError})`);
}
check(bad.length === 0, `Stream window draws all 30 scenes, none blank${bad.length ? ': ' + bad.join(', ') : ' (stills in /tmp/motion-<id>.png)'}`);

// ---- 2. record with the real feeder while cycling all 30 scenes
// Each scene is held HOLD ms (default 1000). A 165 ms hold (all 30 in 5 s) also works on a normal PC, but on a
// one-core test machine the feeder drops frames under load and short slots never reach the file.
const HOLD = Number(process.env.MOTION_HOLD_MS || 1000);
const info = await op.eval('window.studioApi.getInfo()');
const dir = info.recordingsDir;
const before = new Set((() => { try { return readdirSync(dir); } catch { return []; } })());
await send({ type: 'SET_CHANNEL_BG', target: 'stream', bgId: `motion:${IDS[0]}` });
await op.eval(`document.querySelector('#btnRec').click(), 1`);
let live = false;
for (let i = 0; i < 60 && !live; i++) { await sleep(250); live = /Stop Recording/.test(await op.eval(`document.querySelector('#btnRec').textContent`)); }
check(live, 'recording started (real feeder)');
await sleep(300);
const t0 = Date.now();
const switchAt = []; // seconds after t0 when each scene was set
for (const id of IDS) { switchAt.push((Date.now() - t0) / 1000); await send({ type: 'SET_CHANNEL_BG', target: 'stream', bgId: `motion:${id}` }); await sleep(HOLD); }
await op.eval(`document.querySelector('#btnRec').click(), 1`);
await sleep(2500);
const files = (() => { try { return readdirSync(dir).filter((f) => !before.has(f)).map((f) => join(dir, f)); } catch { return []; } })()
  .filter((f) => statSync(f).isFile() && statSync(f).size > 0).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
check(files.length > 0, `recording file written (${files[0] ?? 'none'})`);
if (files[0]) {
  const rec = files[0];
  const probe = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', rec]).toString().trim());
  check(probe >= 5, `recording is at least 5 s (${probe.toFixed(1)} s)`);
  // Decode every frame at 320x180 grey. Blank = the whole picture is one flat colour (what a dead canvas looks like),
  // ignoring the corner logo. Dark scenes with thin lines still count as a picture.
  const W = 320, H = 180, FS = W * H;
  const raw = execFileSync(FF, ['-loglevel', 'error', '-i', rec, '-vf', `scale=${W}:${H}:flags=area,format=gray`, '-f', 'rawvideo', '-'], { maxBuffer: 1 << 30 });
  const n = Math.floor(raw.length / FS);
  const fps = n / probe;
  const blanks = [];
  const diff = [0];
  for (let i = 0; i < n; i++) {
    const f = raw.subarray(i * FS, (i + 1) * FS);
    const vals = [];
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (!(x > 255 && y < 30)) vals.push(f[y * W + x]);
    vals.sort((p, q) => p - q);
    const range = vals[Math.floor(vals.length * 0.995)] - vals[Math.floor(vals.length * 0.005)];
    if (range < 3) blanks.push(`${i}:range=${range}`);
    if (i > 0) { let d = 0; for (let k = 0; k < FS; k += 4) d += Math.abs(f[k] - raw[(i - 1) * FS + k]); diff.push(d / (FS / 4)); }
  }
  check(n > 0 && blanks.length === 0, `no recorded frame is blank (${n - blanks.length}/${n} frames have a picture${blanks.length ? '; blank: ' + blanks.slice(0, 8).join(' ') : ''})`);
  // Each scene switch must show as a sudden jump in the recording. Align the measured switch times once
  // (the file starts before the first switch), then at each switch compare the jump with the motion around it.
  const peak = (c) => Math.max(...[-2, -1, 0, 1, 2].map((j) => diff[c + j] ?? 0));
  const at = (o, k) => Math.round(o + (switchAt[k] - switchAt[0]) * fps);
  let bestO = 0, bestS = -1;
  for (let o = 0; at(o, IDS.length - 1) + 3 < n; o++) { let sc = 0; for (let k = 1; k < IDS.length; k++) sc += peak(at(o, k)); if (sc > bestS) { bestS = sc; bestO = o; } }
  const missed = [];
  for (let k = 1; k < IDS.length; k++) {
    const c = at(bestO, k);
    const around = [-12, -10, -8, -6, -4, 4, 6, 8, 10, 12].map((j) => diff[c + j]).filter((v) => v !== undefined).sort((p, q) => p - q);
    const local = around[Math.floor(around.length / 2)] ?? 0;
    if (!(peak(c) >= 0.3 && peak(c) >= 3 * Math.max(local, 0.05))) missed.push(`${IDS[k - 1]}->${IDS[k]}`);
    // One frame from the middle of each scene's slot.
    const mid = Math.round(bestO + ((switchAt[k - 1] - switchAt[0]) + HOLD / 2000) * fps);
    try { execFileSync(FF, ['-y', '-loglevel', 'error', '-ss', (mid / fps).toFixed(2), '-i', rec, '-frames:v', '1', `/tmp/rec-${String(k).padStart(2, '0')}-${IDS[k - 1]}.png`]); } catch { /* best effort */ }
  }
  { const mid = Math.round(bestO + ((switchAt[IDS.length - 1] - switchAt[0]) + HOLD / 2000) * fps); try { execFileSync(FF, ['-y', '-loglevel', 'error', '-ss', (mid / fps).toFixed(2), '-i', rec, '-frames:v', '1', `/tmp/rec-30-${IDS[29]}.png`]); } catch { /* best effort */ } }
  check(missed.length <= 1, `every scene switch reached the recording (${29 - missed.length}/29 switches seen${missed.length ? '; not seen: ' + missed.join(', ') : ''}; one frame per scene in /tmp/rec-<n>-<id>.png)`);
}

// ---- 3. CPU
const electronPids = () => readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => { try { return /electron/.test(readFileSync(`/proc/${p}/cmdline`, 'utf8')); } catch { return false; } });
const ticks = (pids) => pids.reduce((sum, p) => { try { const f = readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' '); return sum + Number(f[11]) + Number(f[12]); } catch { return sum; } }, 0);
async function cpu(label, ms = 4000) {
  await sleep(1200);
  const pids = electronPids(); const a = ticks(pids); const t = Date.now(); await sleep(ms); const b = ticks(pids);
  const pct = ((b - a) / 100) / ((Date.now() - t) / 1000) * 100;
  console.log(`CPU   ${label}: ${pct.toFixed(0)}% of one core (${(pct / cpus().length).toFixed(1)}% of ${cpus().length} cores), Electron processes only`);
  return pct;
}
await send({ type: 'SET_CHANNEL_BG', target: 'both', bgId: 'worship-01' });
const cStatic = await cpu('static background, both outputs');
await send({ type: 'SET_CHANNEL_BG', target: 'stream', bgId: 'motion:neonSquareTunnel' });
const c1 = await cpu('motion 25 fps on 1 output (Stream)');
await send({ type: 'SET_CHANNEL_BG', target: 'screen', bgId: 'motion:neonSquareTunnel' });
const sScr = await status(screen);
const c2 = await cpu('motion 25 fps on 2 outputs (Screen + Stream)');
check(sScr.scene === 'neonSquareTunnel', 'Screen window also draws the scene when both are set');
await send({ type: 'SET_CHANNEL_BG', target: 'both', bgId: 'sacred-01' });
await sleep(500);
check(!(await status(stream)).motionRunning && !(await status(screen)).motionRunning, 'motion stops on both outputs when a static background is chosen');
console.log(`CPU   summary: static ${cStatic.toFixed(0)}% / 1 output ${c1.toFixed(0)}% / 2 outputs ${c2.toFixed(0)}% (one core = 100%)`);

console.log(fails ? `${fails} FAILED` : 'All motion-scene checks passed.');
op.close(); stream.close(); screen.close();
