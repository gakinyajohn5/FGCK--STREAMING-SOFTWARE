// Headless test of the REAL built output page (build/renderer/output/output.html) with a stub window.outputApi.
// Runs Electron under a virtual display (xvfb-run is used automatically when there is no DISPLAY).
// Covers: all 30 motion scenes draw non-blank frames, frame rate follows extras.motion.fps, motion stops on blackout,
// fade/cut, bilingual modes, image/video/audio media, Stream muted, blackout, missing + internet files,
// photo background + fallback, green / transparent / back to normal, each window follows its own mode, no page errors.
// usage: npm run build && node app/renderer/output/uitest/phase2-headless.mjs
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const page = join(repo, 'build/renderer/output/output.html');
if (!existsSync(page)) { console.error('Run npm run build first.'); process.exit(2); }
const dir = mkdtempSync(join(tmpdir(), 'fgck-p2-'));
const ff = process.env.FGCK_FFMPEG_PATH || 'ffmpeg';
const mk = (args) => execFileSync(ff, ['-y', '-loglevel', 'error', ...args]);
mk(['-f', 'lavfi', '-i', 'color=c=red:s=320x180', '-frames:v', '1', join(dir, 'img.png')]);
mk(['-f', 'lavfi', '-i', 'color=c=blue:s=640x360', '-frames:v', '1', join(dir, 'photo.png')]);
mk(['-f', 'lavfi', '-i', 'testsrc=s=320x180:r=25:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-c:v', 'libvpx', '-b:v', '300k', '-c:a', 'libvorbis', join(dir, 'clip.webm')]);
mk(['-f', 'lavfi', '-i', 'sine=d=6', join(dir, 'tone.wav')]);
const url = (f) => pathToFileURL(join(dir, f)).href;

writeFileSync(join(dir, 'preload.js'), `
const { ipcRenderer } = require('electron');
const L = { event: [], extras: [], cam: [] };
window.outputApi = {
  ready() {}, onEvent(cb) { L.event.push(cb); return () => {}; },
  getCameraDevice: async () => null, onCameraDevice(cb) { L.cam.push(cb); return () => {}; },
  getExtras: async () => window.__x, onExtras(cb) { L.extras.push(cb); return () => {}; },
};
window.__x = { transition: { kind: 'cut', durationMs: 0 }, motion: { enabled: true, fps: 25 }, mixer: { volume: 100, muted: false }, bilingual: 'both' };
window.__test = { frame(f) { L.event.forEach((cb) => cb({ type: 'output:frame', frame: f })); }, extras(x) { window.__x = x; L.extras.forEach((cb) => cb(x)); } };
window.addEventListener('error', (e) => ipcRenderer.send('pageerr', String(e.message)));
`);

writeFileSync(join(dir, 'main.js'), `
const { app, BrowserWindow, ipcMain } = require('electron');
const P = ${JSON.stringify({ page, preload: join(dir, 'preload.js'), img: url('img.png'), photo: url('photo.png'), clip: url('clip.webm'), tone: url('tone.wav'), missing: url('nope.png') })};
const IDS = ${JSON.stringify(['jesusCarryingCross','calvaryThreeCrosses','emptyTombResurrection','crownOfThornsLight','doveHolySpirit','stainedGlassCathedral','gethsemaneOliveNight','shepherdStarryHills','neonSquareTunnel','neonTriangleTunnel','neonHexTunnel','neonCrossTunnel','synthRingWarp','chromaticArchway','cyberGridCorridor','starfieldInward','darkBlueCross','neonPurpleLines','neonTealOrange','swirlingBlueInk','magentaRays','plexusConstellation','liquidMeshGradient','auroraBorealisWave','goldenParticles','velvetVioletWaves','cathedralLightBeams','prismBokeh','emberRising','midnightGrid'])};
const results = []; const errors = [];
const ok = (n, c, extra = '') => { results.push([n, !!c]); console.log((c ? 'PASS  ' : 'FAIL  ') + n + (extra ? '  (' + extra + ')' : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
ipcMain.on('pageerr', (_e, m) => errors.push(m));
const ch = (o = {}) => ({ layout: 'full', bgId: 'sacred-01', dimmer: 25, showCamera: false, cameraSide: 'left', blankText: false, blackout: false, ...o });
const ov = (o = {}) => ({ logoFull: false, logoCorner: false, tickerText: '', tickerPos: 'bottom', countdownEndMs: 0, countdownPos: 'corner', testPattern: false, ...o });
const X = (o = {}) => ({ transition: { kind: 'cut', durationMs: 0 }, motion: { enabled: true, fps: 25 }, mixer: { volume: 100, muted: false }, bilingual: 'both', ...o });
const lyric = (lines, id = 's1') => ({ id, kind: 'lyric', section: 'V1', lines });
const media = (kind, u) => ({ id: 'm-' + kind + u.length, kind: 'blank', section: '', lines: [], ref: 'media:' + kind + ':' + u });

async function win(output, transparent) {
  const w = new BrowserWindow({ width: 1280, height: 720, show: false, frame: false, transparent, backgroundColor: transparent ? '#00000000' : '#000000',
    webPreferences: { preload: P.preload, contextIsolation: false, sandbox: false, offscreen: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
  w.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(output + ': ' + msg); });
  await w.loadFile(P.page, { query: { channel: output } });
  return w;
}
const ev = (w, js) => w.webContents.executeJavaScript(js, true);
const send = (w, output, slide, c = {}, o = {}) => ev(w, '__test.frame(' + JSON.stringify({ output, songTitle: 'T', slide, channel: ch(c), overlays: ov(o) }) + ')');
const setX = (w, x) => ev(w, '__test.extras(' + JSON.stringify(x) + ')');
const st = (w) => ev(w, 'JSON.parse(JSON.stringify(window.__fgckOutput, (k, v) => v, 0)) && ({...window.__fgckOutput, motionFrames: window.__fgckOutput.motionFrames, motionError: window.__fgckOutput.motionError})');
const text = (w) => ev(w, "(document.querySelector('#stage .fgck-lines')||{}).innerText||''");
// Spread of the canvas pixels (blank = one flat colour).
const canvasStats = (w) => ev(w, \`(() => { const c = document.getElementById('motion'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0, s = 0, s2 = 0, colours = new Set(); for (let i = 0; i < d.length; i += 4 * 97) { const y = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]; s += y; s2 += y * y; n++; colours.add((d[i] >> 4) + ',' + (d[i+1] >> 4) + ',' + (d[i+2] >> 4)); }
  const m = s / n; return { mean: m, sd: Math.sqrt(Math.max(0, s2 / n - m * m)), colours: colours.size, shown: getComputedStyle(c).display !== 'none' }; })()\`);
async function pixel(w, x, y) { const img = await w.webContents.capturePage(); const b = img.toBitmap(); const s = img.getSize(); const sx = Math.round(x * s.width / 1280), sy = Math.round(y * s.height / 720); const i = (sy * s.width + sx) * 4; return { r: b[i + 2], g: b[i + 1], b: b[i], a: b[i + 3] }; }

app.whenReady().then(async () => {
  try {
    const s = await win('stream', false);
    const scr = await win('screen', true);
    await setX(s, X()); await setX(scr, X());

    // ---- all 30 motion scenes
    const blank = [];
    for (const id of IDS) {
      await send(s, 'stream', lyric(['Scene ' + id]), { bgId: 'motion:' + id });
      await sleep(140);
      const a = await canvasStats(s); const info = await st(s);
      if (!a.shown || a.sd < 4 || a.colours < 4 || info.scene !== id || info.motionError) blank.push(id + ' sd=' + a.sd.toFixed(1) + ' c=' + a.colours + ' err=' + info.motionError);
    }
    ok('all 30 motion scenes draw a non-blank frame', blank.length === 0, blank.join('; ') || '30/30');

    // ---- scene moves over time and frame rate follows extras
    await send(s, 'stream', lyric(['x']), { bgId: 'motion:neonSquareTunnel' });
    for (const fps of [15, 30]) {
      await setX(s, X({ motion: { enabled: true, fps } })); await sleep(200);
      const f0 = (await st(s)).motionFrames; await sleep(2000); const f1 = (await st(s)).motionFrames;
      const rate = (f1 - f0) / 2; ok('motion frame rate follows extras (' + fps + ' fps)', Math.abs(rate - fps) <= fps * 0.2, rate.toFixed(1) + ' fps');
    }
    await send(s, 'stream', lyric(['x']), { bgId: 'motion:neonSquareTunnel', blackout: true }); await sleep(150);
    const b0 = (await st(s)).motionFrames; await sleep(600); const b1 = (await st(s)).motionFrames;
    ok('motion stops during blackout', b1 === b0 && !(await st(s)).motionRunning);
    await setX(s, X({ motion: { enabled: false, fps: 25 } }));
    await send(s, 'stream', lyric(['x']), { bgId: 'motion:prismBokeh' }); await sleep(150);
    ok('motion off -> static fallback, no drawing', !(await st(s)).motionRunning && (await ev(s, "document.getElementById('stage').style.backgroundImage")).includes('gradient'));
    await setX(s, X());

    // ---- dimmer: motion = operator dimmer only, static = engine value (operator + background overlay)
    await send(s, 'stream', lyric(['d']), { bgId: 'motion:prismBokeh', dimmer: 25 }); await sleep(100);
    const dm = await ev(s, "document.querySelector('.fgck-dimmer').style.background");
    await send(s, 'stream', lyric(['d']), { bgId: 'worship-01', dimmer: 25 }); await sleep(100);
    const ds = await ev(s, "document.querySelector('.fgck-dimmer').style.background");
    const al = (x) => Number((/,\\s*([\\d.]+)\\)/.exec(x) || [])[1]);
    ok('motion scene gets only the operator dimmer (25%)', al(dm) === 0.25, dm);
    ok('static background keeps operator + built-in overlay (unchanged)', al(ds) > 0.25, ds);

    // ---- fade / cut
    await setX(s, X({ transition: { kind: 'fade', durationMs: 400 } }));
    await send(s, 'stream', lyric(['One'], 'a')); await sleep(700);
    await send(s, 'stream', lyric(['Two'], 'b'));
    const g1 = await ev(s, "document.querySelectorAll('.fgck-ghost').length"); await sleep(700);
    const g2 = await ev(s, "document.querySelectorAll('.fgck-ghost').length");
    ok('fade: old picture fades out over the new one, then is removed', g1 === 1 && g2 === 0, g1 + ' -> ' + g2);
    await setX(s, X({ transition: { kind: 'cut', durationMs: 400 } }));
    await send(s, 'stream', lyric(['Three'], 'c'));
    ok('cut: no fade', (await ev(s, "document.querySelectorAll('.fgck-ghost').length")) === 0);

    // ---- bilingual
    const bl = lyric(['Amazing grace // Neema ya ajabu', 'Only one'], 'bi');
    await send(s, 'stream', bl);
    ok('bilingual both shows both', (await text(s)).includes('Amazing grace') && (await text(s)).includes('Neema ya ajabu'));
    await setX(s, X({ bilingual: 'first' })); ok('bilingual first', (await text(s)).includes('Amazing grace') && !(await text(s)).includes('Neema') && (await text(s)).includes('Only one'));
    await setX(s, X({ bilingual: 'second' })); ok('bilingual second', (await text(s)).includes('Neema ya ajabu') && !(await text(s)).includes('Amazing') && (await text(s)).includes('Only one'));
    await setX(s, X());

    // ---- media
    await send(scr, 'screen', media('image', P.img)); await sleep(400);
    let p = await pixel(scr, 640, 360); ok('image slide shown full screen', p.r > 200 && p.g < 60 && p.b < 60, JSON.stringify(p));
    await send(scr, 'screen', media('image', P.img), { blackout: true }); await sleep(250);
    p = await pixel(scr, 640, 360); ok('blackout hides media', p.r < 30 && p.g < 30 && p.b < 30, JSON.stringify(p));
    await send(scr, 'screen', media('video', P.clip)); await sleep(1200);
    const vScr = await ev(scr, "(() => { const v = document.querySelector('#media video'); return v ? { t: v.currentTime, muted: v.muted } : null; })()");
    ok('video plays on the Screen with sound', vScr && vScr.t > 0.2 && vScr.muted === false, JSON.stringify(vScr));
    await send(s, 'stream', media('video', P.clip)); await sleep(1200);
    const vS = await ev(s, "(() => { const v = document.querySelector('#media video'); return v ? { t: v.currentTime, muted: v.muted } : null; })()");
    ok('video plays muted in the Stream window', vS && vS.t > 0.2 && vS.muted === true, JSON.stringify(vS));
    await send(scr, 'screen', media('audio', P.tone)); await sleep(800);
    const aScr = await ev(scr, "(() => { const a = document.querySelector('#media audio'); return a ? a.currentTime : -1; })()");
    await send(s, 'stream', media('audio', P.tone)); await sleep(300);
    const aS = await ev(s, "document.querySelectorAll('#media audio').length");
    ok('audio plays on the Screen only', aScr > 0.2 && aS === 0, 'screen t=' + aScr + ', stream players=' + aS);
    await send(scr, 'screen', media('image', P.missing), { bgId: 'worship-01' }); await sleep(400);
    ok('missing file is skipped, slide shows normally', (await st(scr)).media === null && (await ev(scr, "getComputedStyle(document.getElementById('media')).display")) === 'none');
    await send(scr, 'screen', { ...media('image', P.img), ref: 'media:image:https://example.org/a.png' }); await sleep(200);
    ok('internet media address ignored', (await st(scr)).media === null);

    // ---- photo background
    await send(scr, 'screen', lyric(['Photo']), { bgId: 'photo:' + P.photo, dimmer: 0 }); await sleep(500);
    p = await pixel(scr, 30, 30); ok('photo background drawn behind text', p.b > 120 && p.r < 40, JSON.stringify(p));
    await send(scr, 'screen', lyric(['Photo']), { bgId: 'photo:' + P.missing }); await sleep(400);
    ok('missing photo falls back to the static background', (await st(scr)).photo === null && (await ev(scr, "document.getElementById('stage').style.backgroundImage")).includes('gradient'));

    // ---- output modes (each window reads only its own field)
    const modes = (screen, stream) => X({ output: { screen, stream } });
    await setX(scr, modes('green', 'normal')); await setX(s, modes('green', 'normal'));
    await send(scr, 'screen', lyric(['Green']), { bgId: 'motion:prismBokeh' }); await send(s, 'stream', lyric(['Green']), { bgId: 'motion:prismBokeh' }); await sleep(400);
    p = await pixel(scr, 20, 20); ok('green screen is pure #00b140, no motion', p.r === 0 && p.g === 177 && p.b === 64 && !(await st(scr)).motionRunning, JSON.stringify(p));
    ok('Stream stays normal when only the Screen is green', (await st(s)).mode === 'normal' && (await st(s)).motionRunning);
    await send(scr, 'screen', lyric(['Green']), { blackout: true }); await sleep(250);
    p = await pixel(scr, 640, 360); ok('blackout in green leaves plain green', p.r === 0 && p.g === 177 && p.b === 64, JSON.stringify(p));
    await setX(scr, modes('transparent', 'normal'));
    await send(scr, 'screen', lyric(['See through']), { bgId: 'worship-02' }); await sleep(400);
    p = await pixel(scr, 20, 20); ok('transparent output is see-through', p.a === 0, JSON.stringify(p));
    await setX(scr, modes('normal', 'normal')); await sleep(300);
    p = await pixel(scr, 20, 20); ok('back to normal paints the background again', p.a === 255 && (await st(scr)).mode === 'normal', JSON.stringify(p));

    ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  } catch (e) { ok('test ran without exceptions', false, String(e && e.stack || e)); }
  const failed = results.filter((r) => !r[1]).length;
  console.log(failed ? '\\n' + failed + ' FAILED of ' + results.length : '\\nAll ' + results.length + ' checks passed.');
  app.exit(failed ? 1 : 0);
});
`);

const electron = join(repo, 'node_modules/electron/dist/electron');
const args = [join(dir, 'main.js'), '--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'];
const cmd = process.env.DISPLAY ? electron : 'xvfb-run';
const r = spawnSync(cmd, process.env.DISPLAY ? args : ['-a', '-s', '-screen 0 1920x1080x24', electron, ...args], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 240000 });
process.stdout.write((r.stdout || '').split('\n').filter((l) => /^(PASS|FAIL|All|\d+ FAILED)/.test(l)).join('\n') + '\n');
if (r.status !== 0 && !/FAIL/.test(r.stdout || '')) process.stdout.write((r.stderr || '').slice(-2000));
process.exit(r.status ?? 1);
