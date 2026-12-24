/**
 * Tests for exporter.ts (AI B). Run: node app/main/run-recorder-tests.mjs
 * Part 1 checks the ffmpeg commands as text (no ffmpeg needed).
 * Part 2 runs the real ffmpeg on small generated files (skipped, and said so, when ffmpeg is not found).
 */
import { spawnSync } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { ExportProgress } from '../shared/ipc';
import {
  buildClipArgs, buildJoinArgs, buildPresetArgs, buildStartingSoonArgs, buildTrimArgs, captionsForClip, cutCues, defaultFontFile, escapeFilterPath, ExportManager,
  formatSrt, outputSeconds, parseProbe, parseSilenceEdges, parseSrt, safeBaseName, textToCues, trimExtension, uniqueName, whatsappVideoKbps, wrapWords, type MediaProbe,
} from './exporter';

let fails = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
  if (!ok) fails++;
};
const has = (args: string[], ...words: string[]): boolean => words.every((w) => args.includes(w));
const after = (args: string[], flag: string): string | undefined => args[args.indexOf(flag) + 1];

const VIDEO: MediaProbe = { durationSec: 100, hasVideo: true, hasAudio: true, width: 1280, height: 720, isImage: false };
const SOUND: MediaProbe = { durationSec: 100, hasVideo: false, hasAudio: true, width: null, height: null, isImage: false };
const PIC: MediaProbe = { durationSec: null, hasVideo: true, hasAudio: false, width: 800, height: 600, isImage: true };

function pure(): void {
  // ---- probe text
  const text = `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'a.mp4':\n  Duration: 00:01:02.50, start: 0.000000, bitrate: 900 kb/s\n  Stream #0:0[0x1](und): Video: h264 (High), yuv420p(progressive), 1280x720 [SAR 1:1 DAR 16:9], 25 fps\n  Stream #0:1[0x2](und): Audio: aac (LC), 44100 Hz, stereo, fltp`;
  const p = parseProbe(text);
  check(p.durationSec === 62.5 && p.hasVideo && p.hasAudio && p.width === 1280 && p.height === 720 && !p.isImage, 'parseProbe reads length, size, video and audio');
  const cover = parseProbe(`Input #0, mp3, from 'a.mp3':\n  Duration: 00:10:00.00, start: 0.0\n  Stream #0:0: Audio: mp3, 44100 Hz, stereo\n  Stream #0:1: Video: mjpeg, yuvj420p, 500x500 (attached pic)`);
  check(!cover.hasVideo && cover.hasAudio && cover.durationSec === 600, 'cover art in an MP3 is not counted as video');
  const img = parseProbe(`Input #0, png_pipe, from 'a.png':\n  Duration: N/A\n  Stream #0:0: Video: png, rgba(pc), 1920x1080 [SAR 1:1 DAR 16:9]`);
  check(img.isImage && img.hasVideo && img.durationSec === null && img.width === 1920, 'a picture is recognised as a picture');
  check(!parseProbe('garbage').hasVideo && !parseProbe('garbage').hasAudio, 'unreadable text gives no streams');

  // ---- silence
  const sil = `[silencedetect @ 0x1] silence_start: 0\n[silencedetect @ 0x1] silence_end: 2.01 | silence_duration: 2.01\n[silencedetect @ 0x1] silence_start: 8.0\n[silencedetect @ 0x1] silence_end: 9.0 | silence_duration: 1\n[silencedetect @ 0x1] silence_start: 40.2`;
  const edges = parseSilenceEdges(sil, 50);
  check(Math.abs((edges.startAt ?? -1) - 1.71) < 0.01 && Math.abs((edges.endAt ?? -1) - 40.7) < 0.01, 'silence at the ends is found, with a little padding kept');
  check(parseSilenceEdges('[silencedetect] silence_start: 20\n[silencedetect] silence_end: 22 | d', 60).startAt === null, 'silence in the middle is left alone');
  check(parseSilenceEdges('', 60).endAt === null, 'no silence found: nothing to cut');
  const tiny = parseSilenceEdges('silence_start: 0\nsilence_end: 0.5 | silence_duration: 0.5', 60);
  check(tiny.startAt === null, 'a very short silence at the start is not worth a cut');

  // ---- helpers
  check(escapeFilterPath('C:\\Windows\\Fonts') === 'C\\:/Windows/Fonts', 'filter paths: backslash becomes slash and the colon is escaped');
  check(safeBaseName('Sunday Service: 10/12 (final).mp4') === 'Sunday-Service-1012-final', 'file names are made safe');
  check(safeBaseName('???') === 'export', 'an empty name becomes "export"');
  const taken = new Set([join('d', 'a.mp4'), join('d', 'a-2.mp4')]);
  check(uniqueName('d', 'a', '.mp4', (x) => taken.has(x)) === 'a-3.mp4', 'a new export never overwrites an old one');
  check(whatsappVideoKbps(60, true) === 1200 && whatsappVideoKbps(3600, true) === 150 && whatsappVideoKbps(null, true) === 700, 'WhatsApp bitrate is capped to about 14 MB');
  check(whatsappVideoKbps(300, true) > 150 && whatsappVideoKbps(300, true) < 400 && whatsappVideoKbps(600, true) === 150, 'a 5 minute video gets a small bitrate, a 10 minute one the floor');
  check(outputSeconds(VIDEO, 10, 40) === 30 && outputSeconds(VIDEO, null, null) === 100 && outputSeconds({ ...VIDEO, durationSec: null }, 1, 2) === null, 'output length counts the cut');
  check(trimExtension(VIDEO, 'a.mkv') === '.mp4' && trimExtension(SOUND, 'a.mp3') === '.mp3' && trimExtension(SOUND, 'a.mka') === '.m4a', 'trim keeps sound files as sound');

  // ---- presets
  const base = { kind: 'preset' as const, input: 'in.mp4' };
  const wa = buildPresetArgs({ ...base, preset: 'whatsapp' }, { probe: { ...VIDEO, durationSec: 600 }, start: null, end: null, output: 'o.mp4' });
  check(has(wa, '-c:v', 'libx264', '-movflags', '+faststart') && after(wa, '-ac') === '1' && /min\(480,ih\)/.test(after(wa, '-vf') ?? ''), 'WhatsApp: small 480p, mono 64k sound, fast start');
  check(Number.parseInt(after(wa, '-b:v') ?? '0', 10) < 400, 'WhatsApp: bitrate drops for a long video');
  const yt = buildPresetArgs({ ...base, preset: 'youtube' }, { probe: VIDEO, start: null, end: null, output: 'o.mp4' });
  check(after(yt, '-crf') === '18' && after(yt, '-b:a') === '192k' && after(yt, '-preset') === 'medium', 'YouTube: crf 18, 192k sound');
  const vf = buildPresetArgs({ ...base, preset: 'vertical' }, { probe: VIDEO, start: null, end: null, output: 'o.mp4' });
  check(/boxblur/.test(after(vf, '-filter_complex') ?? '') && /1080:1920/.test(after(vf, '-filter_complex') ?? '') && has(vf, '-map', '[v]'), 'Vertical (fit): blurred background, 1080x1920');
  const vc = buildPresetArgs({ ...base, preset: 'vertical', vertical: { mode: 'crop', cropX: 0.25 } }, { probe: VIDEO, start: null, end: null, output: 'o.mp4' });
  check(/crop=1080:1920:\(in_w-1080\)\*0\.25:0/.test(after(vc, '-filter_complex') ?? ''), 'Vertical (crop): crop position follows cropX');
  const mp3 = buildPresetArgs({ ...base, preset: 'mp3' }, { probe: VIDEO, start: null, end: null, output: 'o.mp3' });
  check(has(mp3, '-vn', 'libmp3lame') && after(mp3, '-b:a') === '128k', 'MP3: no picture, 128k');
  const clean = buildPresetArgs({ ...base, preset: 'youtube', cleanup: { normalize: true, denoise: true } }, { probe: VIDEO, start: null, end: null, output: 'o.mp4' });
  const af = after(clean, '-af') ?? '';
  check(/highpass/.test(af) && /afftdn/.test(af) && /loudnorm=I=-16/.test(af) && af.indexOf('afftdn') < af.indexOf('loudnorm'), 'clean-up: reduce noise first, then even out the volume');
  const cut = buildPresetArgs({ ...base, preset: 'youtube' }, { probe: VIDEO, start: 5, end: 25, output: 'o.mp4' });
  check(after(cut, '-ss') === '5' && after(cut, '-t') === '20' && cut.indexOf('-ss') < cut.indexOf('-i'), 'a cut uses -ss before the input and -t for the length');
  const noAudio = buildPresetArgs({ ...base, preset: 'youtube', cleanup: { normalize: true } }, { probe: { ...VIDEO, hasAudio: false }, start: null, end: null, output: 'o.mp4' });
  check(noAudio.includes('-an') && !noAudio.includes('-af'), 'a video without sound gets no sound options');
  check(!wa.includes('-y') === false && wa.includes('-progress'), 'progress is reported on stdout');
  const live = buildPresetArgs({ ...base, preset: 'youtube' }, { probe: VIDEO, start: null, end: null, output: 'o.mp4', threads: 2 });
  check(after(live, '-threads') === '2', 'while live, ffmpeg is limited to 2 threads');
  check(![...wa, ...yt, ...vf, ...mp3].some((a) => /rtmp|key/i.test(a)), 'no stream address or key in any command');

  // ---- trim
  const fast = buildTrimArgs({ kind: 'trim', input: 'in.mp4', start: 5, end: 9, accurate: false }, { probe: VIDEO, output: 'o.mp4' });
  check(has(fast, '-c', 'copy') && !fast.includes('libx264'), 'fast trim copies without re-encoding');
  const exact = buildTrimArgs({ kind: 'trim', input: 'in.mp4', start: 5, end: 9 }, { probe: VIDEO, output: 'o.mp4' });
  check(has(exact, 'libx264', '-crf', '20') && after(exact, '-t') === '4', 'accurate trim re-encodes and keeps the length');
  const snd = buildTrimArgs({ kind: 'trim', input: 'in.mp3', start: 5, end: 9 }, { probe: SOUND, output: 'o.mp3' });
  check(has(snd, '-vn', 'libmp3lame'), 'sound trim stays sound');

  // ---- join
  const parts = [
    { path: 'intro.png', probe: PIC, seconds: 4 },
    { path: 'a.mp4', probe: VIDEO, seconds: 10 },
    { path: 'b.mp4', probe: { ...VIDEO, hasAudio: false }, seconds: 5 },
  ];
  const j = buildJoinArgs(parts, 'o.mp4');
  const g = after(j, '-filter_complex') ?? '';
  check(/concat=n=3:v=1:a=1/.test(g) && /\[v0\]\[a0\]\[v1\]\[a1\]\[v2\]\[a2\]/.test(g), 'join: three parts in order');
  check(j.includes('-loop') && /anullsrc/.test(j.join(' ')) && /scale=1280:720/.test(g), 'join: a picture is looped, a silent part gets silent sound, all use the size of the first video');
  check(/pad=1280:720/.test(g), 'join: pictures and videos of other shapes get black bars');

  // ---- captions
  const srt = '1\n00:00:01,000 --> 00:00:03,000\nHello everyone\n\n2\n00:00:10,000 --> 00:00:14,000\nGod is good\n\n3\n00:00:20,000 --> 00:00:22,000\nLater';
  const cues = parseSrt(srt);
  check(cues.length === 3 && cues[1].start === 10 && cues[1].text === 'God is good', 'SRT is read');
  const cutC = cutCues(cues, 9, 12);
  check(cutC.length === 1 && cutC[0].start === 1 && cutC[0].end === 3, 'a clip keeps only its captions, moved to start at 0 and cut at the end');
  check(formatSrt(cutC).startsWith('1\n00:00:01,000 --> 00:00:03,000\nGod is good'), 'SRT is written back');
  const plain = textToCues('Praise the Lord. He is faithful and good to us all.', 10, 20);
  check(plain.length >= 2 && plain[0].start === 0 && Math.abs(plain[plain.length - 1].end - 10) < 0.001, 'plain text is spread over the clip');
  check(wrapWords('one two three four five', 9).every((l) => l.length <= 9), 'long lines are wrapped');
  check(captionsForClip(srt, 100, 110, 30) === '', 'a clip with no captions gives an empty file (the job then says so)');
  check(captionsForClip('Just words here', 0, 5, 30).includes('-->'), 'a .txt file becomes SRT');
  const clip = buildClipArgs({ kind: 'clip', input: 'in.mp4', start: 10, end: 30, format: 'vertical' }, { probe: VIDEO, output: 'o.mp4', captionFile: 'captions.srt', fontsDir: 'C:\\Windows\\Fonts' });
  const cg = after(clip, '-filter_complex') ?? '';
  check(/subtitles=captions\.srt:fontsdir=C\\:\/Windows\/Fonts:force_style='/.test(cg) && cg.endsWith('[v]'), 'clip: captions are burned in with a plain file name, the Windows font folder and a style');
  check(/Alignment=2/.test(cg) && /MarginV=44/.test(cg), 'vertical captions sit above the screen buttons');
  const hClip = buildClipArgs({ kind: 'clip', input: 'in.mp4', start: 0, end: 5, format: 'horizontal' }, { probe: VIDEO, output: 'o.mp4', captionFile: null });
  check(!/subtitles/.test(after(hClip, '-filter_complex') ?? '') && has(hClip, '-map', '0:a'), 'clip without captions has no subtitle filter and keeps its sound');

  // ---- starting soon
  const soon = buildStartingSoonArgs({ output: 'o.mp4', seconds: 600, background: { path: 'bg.mp4', kind: 'video', hasAudio: false }, music: 'm.mp3', titleFile: '/tmp/t.txt', fontFile: '/f.ttf', });
  const sg = after(soon, '-filter_complex') ?? '';
  check(has(soon, '-stream_loop', '-1') && after(soon, '-t') === '600', 'starting soon: background and music loop, the file is as long as the countdown');
  check(/textfile=\/tmp\/t\.txt/.test(sg) && /eif\\:trunc\(max\(0,600-t\)\/60\)/.test(sg), 'starting soon: title from a file, countdown from 600 seconds');
  const bare = buildStartingSoonArgs({ output: 'o.mp4', seconds: 60, background: null, music: null, titleFile: null, fontFile: null });
  check(/color=c=0x14202b/.test(bare.join(' ')) && /anullsrc/.test(bare.join(' ')) && !/textfile/.test(after(bare, '-filter_complex') ?? ''), 'starting soon: plain colour and silence when nothing is chosen');
  check(defaultFontFile('win32', (p) => p.endsWith('arial.ttf')) === 'C:\\Windows\\Fonts\\arial.ttf' && defaultFontFile('win32', () => false) === null, 'the Windows font is found, or none');
}

// ------------------------------------------------------------------------------------------------ real ffmpeg

function ffmpegPath(): string | null {
  const r = spawnSync(process.env.FGCK_FFMPEG_PATH || 'ffmpeg', ['-version'], { encoding: 'utf8' });
  return r.status === 0 ? process.env.FGCK_FFMPEG_PATH || 'ffmpeg' : null;
}
function ff(bin: string, args: string[]): { code: number | null; err: string } {
  const r = spawnSync(bin, ['-hide_banner', '-y', '-loglevel', 'error', ...args], { encoding: 'utf8' });
  return { code: r.status, err: r.stderr };
}
function probeFile(bin: string, path: string): MediaProbe {
  const r = spawnSync(bin, ['-hide_banner', '-i', path], { encoding: 'utf8' });
  return parseProbe(r.stderr);
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function real(bin: string): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), 'studio-export-test-'));
  const exportsDir = join(work, 'exports');
  const sample = join(work, 'sample.mp4');
  const png = join(work, 'intro.png');
  const mp3in = join(work, 'sermon.mp3');
  const srtPath = join(work, 'speech.srt');
  const musicPath = join(work, 'music.mp3');
  // 12 s test pattern; sound is silent for 2 s, a tone for 6 s, silent for 4 s
  let r = ff(bin, ['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=25:d=12', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,2,8),0.3*sin(2*PI*440*t),0)':d=12:s=44100:c=stereo", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', sample]);
  check(r.code === 0 && existsSync(sample), `test video made ${r.err.slice(0, 120)}`);
  r = ff(bin, ['-f', 'lavfi', '-i', 'color=c=blue:s=800x600:d=1', '-frames:v', '1', png]);
  check(r.code === 0, 'test picture made');
  r = ff(bin, ['-f', 'lavfi', '-i', 'sine=f=300:d=20', '-c:a', 'libmp3lame', mp3in]);
  check(r.code === 0, 'test sermon sound made');
  r = ff(bin, ['-f', 'lavfi', '-i', 'sine=f=220:d=5', '-c:a', 'libmp3lame', musicPath]);
  writeFileSync(srtPath, '1\n00:00:02,000 --> 00:00:05,000\nWelcome to church\n\n2\n00:00:05,500 --> 00:00:09,000\nGod is good all the time\n\n3\n00:00:11,000 --> 00:00:12,000\nOutside the clip\n');

  const events: ExportProgress[] = [];
  const mgr = new ExportManager({
    ffmpegPath: bin,
    exportsDir: () => exportsDir,
    busyLive: () => false,
    onProgress: (p) => events.push(p),
    log: () => undefined,
    fontFile: () => defaultFontFile(),
    fontsDir: () => null,
  });
  const finished = async (id: string, ms = 60_000): Promise<ExportProgress> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const last = [...events].reverse().find((e) => e.id === id);
      if (last && ['done', 'error', 'cancelled'].includes(last.state)) return last;
      await sleep(50);
    }
    return { id, state: 'error', percent: 0, step: 'timeout', label: '' };
  };
  const monotonic = (id: string): boolean => {
    const ps = events.filter((e) => e.id === id && e.state === 'running').map((e) => e.percent);
    return ps.every((v, i) => i === 0 || v >= ps[i - 1] - 0.5);
  };

  // presets
  for (const preset of ['whatsapp', 'youtube', 'vertical', 'mp3'] as const) {
    const { id } = mgr.submit({ kind: 'preset', input: sample, preset }, preset);
    const done = await finished(id);
    const out = done.outputPath ? probeFile(bin, done.outputPath) : null;
    const okShape =
      preset === 'mp3' ? !!out && !out.hasVideo && out.hasAudio : preset === 'vertical' ? !!out && out.width === 1080 && out.height === 1920 : preset === 'whatsapp' ? !!out && out.height === 360 && out.hasAudio : !!out && out.width === 640;
    check(done.state === 'done' && okShape && Math.abs((out?.durationSec ?? 0) - 12) < 0.6, `real export "${preset}" works (${done.error ?? done.outputName})`);
    check(done.percent === 100 && monotonic(id), `  "${preset}": progress goes up to 100`);
  }
  // vertical crop
  {
    const { id } = mgr.submit({ kind: 'preset', input: sample, preset: 'vertical', vertical: { mode: 'crop', cropX: 0.9 } }, 'crop');
    const done = await finished(id);
    const out = done.outputPath ? probeFile(bin, done.outputPath) : null;
    check(done.state === 'done' && out?.width === 1080 && out?.height === 1920, `real export "vertical crop" works (${done.error ?? ''})`);
  }
  // clean-up with silence trimming: 12 s file with 6 s of sound -> about 6-7 s
  {
    const { id } = mgr.submit({ kind: 'preset', input: sample, preset: 'youtube', cleanup: { normalize: true, denoise: true, trimSilence: true } }, 'clean');
    const done = await finished(id);
    const out = done.outputPath ? probeFile(bin, done.outputPath) : null;
    const len = out?.durationSec ?? 0;
    check(done.state === 'done' && len > 5.5 && len < 8.5, `silence at both ends is cut (12 s -> ${len.toFixed(1)} s) ${done.error ?? ''}`);
    check(monotonic(id), '  with clean-up the progress bar still never goes back');
  }
  // mp3 from an mp3 with cut
  {
    const { id } = mgr.submit({ kind: 'preset', input: mp3in, preset: 'mp3', start: 5, end: 10 }, 'mp3cut');
    const done = await finished(id);
    const out = done.outputPath ? probeFile(bin, done.outputPath) : null;
    check(done.state === 'done' && Math.abs((out?.durationSec ?? 0) - 5) < 0.4, 'MP3 with a cut is 5 seconds');
  }
  // trim (exact and fast)
  for (const accurate of [true, false]) {
    const { id } = mgr.submit({ kind: 'trim', input: sample, start: 2, end: 6, accurate }, 'trim');
    const done = await finished(id);
    const out = done.outputPath ? probeFile(bin, done.outputPath) : null;
    check(done.state === 'done' && Math.abs((out?.durationSec ?? 0) - 4) < (accurate ? 0.3 : 2.1), `trim ${accurate ? 'exact' : 'fast'} gives about 4 s (${out?.durationSec?.toFixed(2)})`);
  }
  // join: picture intro (3 s) + video (12 s) + same video as outro, one without sound
  {
    const { id } = mgr.submit({ kind: 'join', items: [{ path: png, imageSeconds: 3 }, { path: sample }, { path: sample }] }, 'join');
    const done = await finished(id);
    const out = done.outputPath ? probeFile(bin, done.outputPath) : null;
    check(done.state === 'done' && Math.abs((out?.durationSec ?? 0) - 27) < 0.8 && out?.hasAudio === true && out?.width === 640, `join: intro picture + two videos = about 27 s (${out?.durationSec?.toFixed(1)}) ${done.error ?? ''}`);
  }
  // join rejects one file / sound file
  {
    const { id } = mgr.submit({ kind: 'join', items: [{ path: sample }] }, 'join1');
    const done = await finished(id);
    check(done.state === 'error' && /at least two/.test(done.error ?? ''), 'join of one file says why not');
    const two = mgr.submit({ kind: 'join', items: [{ path: sample }, { path: mp3in }] }, 'join-snd');
    const d2 = await finished(two.id);
    check(d2.state === 'error' && /not a video or picture/.test(d2.error ?? ''), 'joining a sound file says why not');
  }
  // clip with captions: 4 s to 10 s, vertical
  {
    const { id } = mgr.submit({ kind: 'clip', input: sample, start: 1, end: 10, format: 'vertical', captionsPath: srtPath }, 'clip');
    const done = await finished(id);
    const out = done.outputPath ? probeFile(bin, done.outputPath) : null;
    check(done.state === 'done' && out?.width === 1080 && out?.height === 1920 && Math.abs((out?.durationSec ?? 0) - 9) < 0.5, `captioned vertical clip works (${done.error ?? ''})`);
    if (done.outputPath) {
      // Check the captions really are in the picture: compare a frame with and without captions at the same time.
      const withCap = join(work, 'with.png');
      const without = join(work, 'without.png');
      const plain = mgr.submit({ kind: 'clip', input: sample, start: 1, end: 10, format: 'vertical' }, 'clip-plain');
      const dp = await finished(plain.id);
      ff(bin, ['-ss', '2.5', '-i', done.outputPath, '-frames:v', '1', withCap]);
      if (dp.outputPath) ff(bin, ['-ss', '2.5', '-i', dp.outputPath, '-frames:v', '1', without]);
      const a = spawnSync('cmp', ['-s', withCap, without]);
      check(existsSync(withCap) && existsSync(without) && a.status === 1, 'the caption is visible in the picture (frames differ from the no-caption clip)');
    }
    const none = mgr.submit({ kind: 'clip', input: sample, start: 0, end: 1.5, format: 'horizontal', captionsPath: srtPath }, 'clip-empty');
    const dn = await finished(none.id);
    check(dn.state === 'error' && /no captions/.test(dn.error ?? ''), 'a clip with no captions in its time says so');
    const txt = join(work, 'words.txt');
    writeFileSync(txt, 'Praise the Lord.\nHe is good.');
    const t = mgr.submit({ kind: 'clip', input: sample, start: 0, end: 6, format: 'horizontal', captionsPath: txt }, 'clip-txt');
    const dt = await finished(t.id);
    check(dt.state === 'done', `a plain text file works as captions (${dt.error ?? ''})`);
  }
  // starting soon: 1 minute, with title, background picture and music
  {
    const { id } = mgr.submit({ kind: 'startingSoon', minutes: 1, title: "Service starts in: it's 'soon' & \"great\" 100%", background: png, music: musicPath }, 'soon');
    const done = await finished(id, 120_000);
    const out = done.outputPath ? probeFile(bin, done.outputPath) : null;
    check(done.state === 'done' && Math.abs((out?.durationSec ?? 0) - 60) < 0.8 && out?.width === 1280 && out?.hasAudio === true, `starting soon: 60 s, 1280x720, with sound (${done.error ?? ''})`);
    if (done.outputPath) {
      const frame = join(work, 'soon.png');
      ff(bin, ['-ss', '1', '-i', done.outputPath, '-frames:v', '1', frame]);
      const plainFrame = join(work, 'soon-plain.png');
      ff(bin, ['-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:d=1', '-frames:v', '1', plainFrame]);
      check(existsSync(frame), 'starting soon: a frame can be taken (kept at /tmp/kept-soon-frame.png when KEEP=1)');
      if (process.env.KEEP === '1') spawnSync('cp', [frame, '/tmp/kept-soon-frame.png']);
    }
    // another with a video background and no music, no title
    const v = mgr.submit({ kind: 'startingSoon', minutes: 1, background: sample }, 'soon-video');
    const dv = await finished(v.id, 120_000);
    check(dv.state === 'done', `starting soon with a video background works (${dv.error ?? ''})`);
  }
  // cancel: a 10 minute countdown, cancelled after a moment; no half file stays
  {
    const before = new Set(readdirSync(exportsDir));
    const { id } = mgr.submit({ kind: 'startingSoon', minutes: 10 }, 'long');
    await sleep(1500);
    const cancelled = mgr.cancel(id);
    const done = await finished(id, 15_000);
    const leftover = readdirSync(exportsDir).filter((n) => !before.has(n));
    check(cancelled && done.state === 'cancelled' && leftover.length === 0, `cancel stops the job and removes the half file (${leftover.join(',') || 'nothing left'})`);
    check(!mgr.cancel(id), 'cancelling a finished job does nothing');
  }
  // queue: two jobs, second waits, can be cancelled while waiting
  {
    const a = mgr.submit({ kind: 'trim', input: sample, start: 0, end: 3 }, 'q1');
    const b = mgr.submit({ kind: 'trim', input: sample, start: 0, end: 3 }, 'q2');
    const cancelledWhileQueued = mgr.cancel(b.id);
    const da = await finished(a.id);
    const db = [...events].reverse().find((e) => e.id === b.id);
    check(da.state === 'done' && cancelledWhileQueued && db?.state === 'cancelled', 'a queued job can be cancelled before it starts');
  }
  // bad input
  {
    const bad = join(work, 'notmedia.mp4');
    writeFileSync(bad, 'this is not a video');
    const { id } = mgr.submit({ kind: 'preset', input: bad, preset: 'youtube' }, 'bad');
    const done = await finished(id);
    check(done.state === 'error' && /could not be read/.test(done.error ?? ''), 'a file that is not a video gives a plain message');
    const missing = mgr.submit({ kind: 'preset', input: join(work, 'nothere.mp4'), preset: 'youtube' }, 'missing');
    check((await finished(missing.id)).state === 'error', 'a missing file gives an error, not a crash');
    const snd = mgr.submit({ kind: 'preset', input: mp3in, preset: 'youtube' }, 'snd-yt');
    const ds = await finished(snd.id);
    check(ds.state === 'error' && /Choose MP3/.test(ds.error ?? ''), 'a sound file cannot be exported as video: it says to choose MP3');
  }
  // never overwrite: the same export twice gives two files
  {
    const x = mgr.submit({ kind: 'trim', input: sample, start: 0, end: 2 }, 'same1');
    const dx = await finished(x.id);
    const y = mgr.submit({ kind: 'trim', input: sample, start: 0, end: 2 }, 'same2');
    const dy = await finished(y.id);
    check(!!dx.outputPath && !!dy.outputPath && dx.outputPath !== dy.outputPath, 'exporting the same file twice makes two files');
  }
  // every file in the exports folder is inside it, and temp folders are gone
  const names = readdirSync(exportsDir);
  check(names.every((n) => /\.(mp4|mp3|m4a)$/.test(n)), `only finished files are in the exports folder (${names.length} files)`);
  check(readdirSync(tmpdir()).filter((n) => n.startsWith('studio-clip-') || n.startsWith('studio-soon-')).length === 0, 'temporary folders are removed');
  // lowered priority hook is called for each ffmpeg
  let prio = 0;
  const m2 = new ExportManager({ ffmpegPath: bin, exportsDir: () => exportsDir, busyLive: () => true, onProgress: () => undefined, log: () => undefined, lowerPriority: () => void prio++ });
  const { id: pid } = m2.submit({ kind: 'trim', input: sample, start: 0, end: 1 }, 'prio');
  await sleep(3000);
  check(prio >= 1 && m2 !== null && pid.length > 0, 'ffmpeg is started at a lower priority');
  await m2.dispose();
  await mgr.dispose();
  rmSync(work, { recursive: true, force: true });
  mkdirSync(tmpdir(), { recursive: true });
}

async function main(): Promise<void> {
  pure();
  const bin = ffmpegPath();
  if (!bin) console.log('SKIP  real ffmpeg checks: ffmpeg was not found on this computer');
  else await real(bin);
  console.log(fails ? `${fails} FAILED` : 'All exporter checks passed.');
  process.exit(fails ? 1 : 0);
}
main().catch((e) => {
  console.log(`FAIL  test crashed: ${e instanceof Error ? e.stack : String(e)}`);
  process.exit(1);
});
