/**
 * Export, trim, join, captioned clips and the "Starting soon" loop (AI B).
 *
 * Two layers:
 *  1. Pure functions that BUILD ffmpeg argument lists and read ffmpeg's text output. No Electron, no disk,
 *     so exporter.test.ts checks every command without running ffmpeg (and again with the real ffmpeg when it exists).
 *  2. ExportManager: runs jobs one after another, reports progress, can cancel, removes half-written files.
 *
 * Rules: ffmpeg is started with an argument LIST (never a shell string), outputs are only ever written to the
 * exports folder under a new unique name (nothing is overwritten), and nothing here touches the stream key.
 */
import { spawn, type ChildProcess } from 'child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { basename, extname, join } from 'path';
import type { AudioCleanup, ClipExport, ExportProgress, ExportRequest, ExportPresetId, JoinExport, PresetExport, StartingSoonExport, TrimExport, VerticalMode } from '../shared/ipc';

// ------------------------------------------------------------------------------------------------ probing

export interface MediaProbe {
  durationSec: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number | null;
  height: number | null;
  /** A still picture (png, jpg, webp), not a video. */
  isImage: boolean;
}

/** Reads the text `ffmpeg -i file` prints (it always ends with an error about "no output file": that is normal). */
export function parseProbe(text: string): MediaProbe {
  const dur = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  const durationSec = dur ? Number(dur[1]) * 3600 + Number(dur[2]) * 60 + Number(dur[3]) : null;
  const isImage = /Input #0,\s*(image2|png_pipe|jpeg_pipe|webp_pipe|bmp_pipe|jpegls_pipe)/i.test(text);
  let hasVideo = false;
  let width: number | null = null;
  let height: number | null = null;
  let hasAudio = false;
  for (const line of text.split(/\r?\n/)) {
    if (!/Stream #\d+:\d+/.test(line)) continue;
    if (/Video:/.test(line) && !/attached pic/i.test(line)) {
      if (!hasVideo) {
        const size = /,\s*(\d{2,5})x(\d{2,5})[\s,\[]/.exec(line);
        if (size) {
          width = Number(size[1]);
          height = Number(size[2]);
        }
      }
      hasVideo = true;
    } else if (/Audio:/.test(line)) {
      hasAudio = true;
    }
  }
  return { durationSec: isImage ? null : durationSec, hasVideo, hasAudio, width, height, isImage };
}

/** Where the sound really starts and stops, read from silencedetect output. Times are seconds; null = nothing to cut. */
export function parseSilenceEdges(text: string, durationSec: number | null): { startAt: number | null; endAt: number | null } {
  const starts: number[] = [];
  const ends: number[] = [];
  for (const m of text.matchAll(/silence_start:\s*(-?\d+(?:\.\d+)?)/g)) starts.push(Math.max(0, Number(m[1])));
  for (const m of text.matchAll(/silence_end:\s*(-?\d+(?:\.\d+)?)/g)) ends.push(Number(m[1]));
  let startAt: number | null = null;
  let endAt: number | null = null;
  // Leading silence: the first silence begins at (about) 0 and has an end.
  if (starts.length > 0 && starts[0] <= 0.15 && ends.length > 0) startAt = Math.max(0, ends[0] - 0.3);
  // Trailing silence: the last silence has no end (the file ended inside it), or ends at the very end.
  if (starts.length > 0) {
    const last = starts[starts.length - 1];
    const unfinished = starts.length > ends.length;
    const touchesEnd = durationSec !== null && ends.length > 0 && ends[ends.length - 1] >= durationSec - 0.25;
    if ((unfinished || touchesEnd) && (startAt === null || last > startAt + 1)) endAt = last + 0.5;
  }
  if (startAt !== null && startAt < 0.4) startAt = null; // not worth a cut
  if (endAt !== null && durationSec !== null && endAt >= durationSec - 0.4) endAt = null;
  return { startAt, endAt };
}

// ------------------------------------------------------------------------------------------------ small helpers

const num = (n: number, digits = 3): string => String(Math.round(n * 10 ** digits) / 10 ** digits);

/** For a path inside an ffmpeg filter option: C:\Fonts -> C\:/Fonts (one level of escaping, no quotes). */
export function escapeFilterPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/([:'\[\],;])/g, '\\$1');
}

export function even(n: number): number {
  const r = Math.round(n);
  return Math.max(2, r - (r % 2));
}

export function audioCleanupFilter(c: AudioCleanup | undefined): string | null {
  const parts: string[] = [];
  if (c?.denoise) parts.push('highpass=f=70', 'afftdn=nr=12:nf=-40');
  if (c?.normalize) parts.push('loudnorm=I=-16:TP=-1.5:LRA=11');
  return parts.length > 0 ? parts.join(',') : null;
}

/** ffmpeg input/trim words for a cut: -ss before -i gives a frame-exact cut when the video is re-encoded. */
function cutIn(start: number | null, end: number | null): { before: string[]; seconds: number | null } {
  const s = start !== null && start > 0 ? start : 0;
  const before: string[] = [];
  if (s > 0) before.push('-ss', num(s));
  let seconds: number | null = null;
  if (end !== null && end > s) {
    seconds = end - s;
    before.push('-t', num(seconds));
  }
  return { before, seconds };
}

const HEAD = ['-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:1', '-y'];

// ------------------------------------------------------------------------------------------------ presets

export const PRESET_INFO: Record<ExportPresetId, { label: string; ext: string; suffix: string }> = {
  whatsapp: { label: 'WhatsApp (small)', ext: '.mp4', suffix: 'whatsapp' },
  youtube: { label: 'YouTube / Facebook (high quality)', ext: '.mp4', suffix: 'youtube' },
  vertical: { label: 'Reels / Shorts (vertical 9:16)', ext: '.mp4', suffix: 'vertical' },
  mp3: { label: 'MP3 sound only', ext: '.mp3', suffix: 'audio' },
};

/** About 14 MB: WhatsApp refuses much more than 16 MB for a shared video. Returns the video bitrate in kbit/s. */
export function whatsappVideoKbps(durationSec: number | null, hasAudio: boolean): number {
  if (!durationSec || durationSec <= 0) return 700;
  const totalBits = 14 * 1024 * 1024 * 8 * 0.93; // headroom for the container
  const audioBits = hasAudio ? 64_000 * durationSec : 0;
  const kbps = Math.floor((totalBits - audioBits) / durationSec / 1000);
  return Math.max(150, Math.min(1200, kbps));
}

/** Filter chain (starts at [0:v], has no output label) that makes a 1080x1920 picture. */
function verticalChain(mode: VerticalMode, cropX: number | undefined): string {
  if (mode === 'crop') {
    const x = Math.max(0, Math.min(1, cropX ?? 0.5));
    return `[0:v]scale=-2:1920,crop=1080:1920:(in_w-1080)*${num(x)}:0,setsar=1,format=yuv420p`;
  }
  // fit: the whole picture in the middle, a blurred copy fills the rest
  return (
    '[0:v]split=2[bg][fg];' +
    '[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=luma_radius=40:luma_power=2[b];' +
    '[fg]scale=1080:-2[f];' +
    '[b][f]overlay=(W-w)/2:(H-h)/2,setsar=1,format=yuv420p'
  );
}

export interface PresetContext {
  probe: MediaProbe;
  /** Seconds cut from the start / end after silence detection or the operator's own cut. null = keep. */
  start: number | null;
  end: number | null;
  output: string;
  /** Fewer encoder threads while the stream is live, so the stream keeps its share of the CPU. */
  threads?: number;
}

/** Seconds of output the encoder will produce (for the progress bar). */
export function outputSeconds(probe: MediaProbe, start: number | null, end: number | null): number | null {
  if (probe.durationSec === null) return null;
  const s = Math.max(0, start ?? 0);
  const e = Math.min(probe.durationSec, end ?? probe.durationSec);
  return Math.max(0, e - s);
}

export function buildPresetArgs(opts: PresetExport, ctx: PresetContext): string[] {
  const { probe, output } = ctx;
  const cut = cutIn(ctx.start, ctx.end);
  const seconds = outputSeconds(probe, ctx.start, ctx.end);
  const threads = ctx.threads ? ['-threads', String(ctx.threads)] : [];
  const af = audioCleanupFilter(opts.cleanup);
  const args = [...HEAD, ...cut.before, '-i', opts.input, ...threads];

  if (opts.preset === 'mp3') {
    args.push('-vn', ...(af ? ['-af', af] : []), '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-id3v2_version', '3', output);
    return args;
  }

  const audio = (kbps: number, mono = false): string[] =>
    probe.hasAudio ? [...(af ? ['-af', af] : []), '-c:a', 'aac', '-b:a', `${kbps}k`, '-ar', '44100', ...(mono ? ['-ac', '1'] : [])] : ['-an'];

  if (opts.preset === 'whatsapp') {
    const kbps = whatsappVideoKbps(seconds, probe.hasAudio);
    args.push(
      '-vf', "scale=-2:'min(480,ih)',format=yuv420p",
      '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main',
      '-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * 1.25)}k`, '-bufsize', `${kbps * 2}k`,
      ...audio(64, true), '-movflags', '+faststart', output,
    );
    return args;
  }

  if (opts.preset === 'youtube') {
    args.push(
      '-vf', 'format=yuv420p',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-profile:v', 'high',
      ...audio(192), '-movflags', '+faststart', output,
    );
    return args;
  }

  // vertical
  const mode: VerticalMode = opts.vertical?.mode === 'crop' ? 'crop' : 'fit';
  args.push('-filter_complex', `${verticalChain(mode, opts.vertical?.cropX)}[v]`, '-map', '[v]', ...(probe.hasAudio ? ['-map', '0:a'] : []));
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-profile:v', 'high', ...audio(128), '-movflags', '+faststart', output);
  return args;
}

// ------------------------------------------------------------------------------------------------ trim

export interface TrimContext {
  probe: MediaProbe;
  output: string;
  threads?: number;
}

/** Output file extension for a trim: pictures-with-sound stay video; sound-only files stay sound. */
export function trimExtension(probe: MediaProbe, input: string): string {
  if (probe.hasVideo) return '.mp4';
  return extname(input).toLowerCase() === '.mp3' ? '.mp3' : '.m4a';
}

export function buildTrimArgs(opts: TrimExport, ctx: TrimContext): string[] {
  const cut = cutIn(opts.start, opts.end);
  const threads = ctx.threads ? ['-threads', String(ctx.threads)] : [];
  const args = [...HEAD, ...cut.before, '-i', opts.input, ...threads];
  const accurate = opts.accurate !== false;
  if (!ctx.probe.hasVideo) {
    // sound only
    if (!accurate) args.push('-vn', '-c:a', 'copy');
    else if (ctx.output.toLowerCase().endsWith('.mp3')) args.push('-vn', '-c:a', 'libmp3lame', '-b:a', '128k');
    else args.push('-vn', '-c:a', 'aac', '-b:a', '160k');
    args.push(ctx.output);
    return args;
  }
  if (!accurate) args.push('-c', 'copy', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', ctx.output);
  else
    args.push(
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      ...(ctx.probe.hasAudio ? ['-c:a', 'aac', '-b:a', '160k'] : ['-an']),
      '-movflags', '+faststart', ctx.output,
    );
  return args;
}

// ------------------------------------------------------------------------------------------------ join

export interface JoinPart {
  path: string;
  probe: MediaProbe;
  /** Seconds this part lasts in the result (pictures: imageSeconds). */
  seconds: number;
}

export function joinSize(parts: JoinPart[]): { w: number; h: number } {
  const first = parts.find((p) => !p.probe.isImage && p.probe.width && p.probe.height) ?? parts.find((p) => p.probe.width && p.probe.height);
  if (!first || !first.probe.width || !first.probe.height) return { w: 1280, h: 720 };
  // Never bigger than 1080p: joining is for sharing, not for archives.
  const scale = Math.min(1, 1920 / first.probe.width, 1080 / first.probe.height);
  return { w: even(first.probe.width * scale), h: even(first.probe.height * scale) };
}

/** Joins clips, pictures included, into one 30 fps / 48 kHz stereo file. Each part is scaled to the size of the first video. */
export function buildJoinArgs(parts: JoinPart[], output: string, threads?: number): string[] {
  const { w, h } = joinSize(parts);
  const args = [...HEAD];
  const inputs: string[] = [];
  const filters: string[] = [];
  const labels: string[] = [];
  let inputIndex = 0;
  const silent: { at: number; seconds: number; label: string }[] = [];

  parts.forEach((p, i) => {
    if (p.probe.isImage) inputs.push('-loop', '1', '-framerate', '30', '-t', num(p.seconds), '-i', p.path);
    else inputs.push('-i', p.path);
    const vIndex = inputIndex++;
    filters.push(
      `[${vIndex}:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30,format=yuv420p[v${i}]`,
    );
    if (p.probe.hasAudio && !p.probe.isImage) {
      filters.push(`[${vIndex}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
    } else {
      silent.push({ at: i, seconds: p.seconds, label: `a${i}` });
    }
    labels.push(`[v${i}][a${i}]`);
  });
  // Parts without sound get a silent track of the same length.
  for (const s of silent) {
    inputs.push('-f', 'lavfi', '-t', num(s.seconds), '-i', 'anullsrc=r=48000:cl=stereo');
    const idx = inputIndex++;
    filters.push(`[${idx}:a]aformat=sample_fmts=fltp:channel_layouts=stereo[${s.label}]`);
  }
  filters.push(`${labels.join('')}concat=n=${parts.length}:v=1:a=1[v][a]`);
  args.push(...inputs, ...(threads ? ['-threads', String(threads)] : []));
  args.push(
    '-filter_complex', filters.join(';'), '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', output,
  );
  return args;
}

// ------------------------------------------------------------------------------------------------ captions

function srtTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(h)}:${two(m)}:${two(s)},${String(ms % 1000).padStart(3, '0')}`;
}
function parseSrtTime(text: string): number | null {
  const m = /^(\d+):(\d{2}):(\d{2})[,.](\d{1,3})$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
}

export interface Cue {
  start: number;
  end: number;
  text: string;
}

export function parseSrt(text: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = text.replace(/^\uFEFF/, '').replace(/\r/g, '').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at].split('-->');
    const start = parseSrtTime(a ?? '');
    const end = parseSrtTime((b ?? '').trim().split(/\s+/)[0] ?? '');
    const body = lines.slice(at + 1).join('\n').trim();
    if (start === null || end === null || end <= start || body === '') continue;
    cues.push({ start, end, text: body });
  }
  return cues;
}

export function formatSrt(cues: Cue[]): string {
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
}

/** Keeps the cues that fall inside [start, end] of the recording and moves them so the clip starts at 0. */
export function cutCues(cues: Cue[], start: number, end: number): Cue[] {
  const out: Cue[] = [];
  for (const c of cues) {
    if (c.end <= start || c.start >= end) continue;
    out.push({ start: Math.max(0, c.start - start), end: Math.min(end, c.end) - start, text: c.text });
  }
  return out.filter((c) => c.end - c.start >= 0.05);
}

/** Breaks words into lines of at most `max` characters. */
export function wrapWords(text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && (line + ' ' + word).length > max) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

/** Plain text (one idea per line or sentence) spread over the clip by length, two lines per caption at most. */
export function textToCues(text: string, durationSec: number, maxChars: number): Cue[] {
  const pieces = text
    .replace(/\r/g, '')
    .split(/\n+|(?<=[.!?])\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  for (const p of pieces) {
    const lines = wrapWords(p, maxChars);
    for (let i = 0; i < lines.length; i += 2) chunks.push(lines.slice(i, i + 2).join('\n'));
  }
  if (chunks.length === 0 || durationSec <= 0) return [];
  const weight = chunks.map((c) => Math.max(8, c.replace(/\s+/g, '').length));
  const total = weight.reduce((a, b) => a + b, 0);
  const cues: Cue[] = [];
  let t = 0;
  chunks.forEach((c, i) => {
    const len = (weight[i] / total) * durationSec;
    cues.push({ start: t, end: i === chunks.length - 1 ? durationSec : t + len, text: c });
    t += len;
  });
  return cues;
}

/** SRT text for a clip: a real .srt is cut and shifted, anything else is spread over the clip. */
export function captionsForClip(raw: string, start: number, end: number, maxChars: number): string {
  const text = raw.replace(/^\uFEFF/, '');
  const cues = text.includes('-->') ? cutCues(parseSrt(text), start, end) : textToCues(text, end - start, maxChars);
  return formatSrt(cues);
}

export interface ClipContext {
  probe: MediaProbe;
  output: string;
  /** Name of the caption file inside the job's own folder (the job runs with that folder as its working directory). */
  captionFile: string | null;
  /** Folder with fonts for libass (Windows: C:\Windows\Fonts). */
  fontsDir?: string | null;
  threads?: number;
}

export function clipSize(format: 'horizontal' | 'vertical', probe: MediaProbe): { w: number; h: number } {
  if (format === 'vertical') return { w: 1080, h: 1920 };
  if (probe.width && probe.height) {
    const scale = Math.min(1, 1920 / probe.width, 1080 / probe.height);
    return { w: even(probe.width * scale), h: even(probe.height * scale) };
  }
  return { w: 1280, h: 720 };
}

/**
 * Sizes are in libass script units, not pixels: an SRT file is treated as a 384x288 page that is stretched over the
 * picture (so 12 units is about 80 px on a 1920 px tall vertical clip, and 15 units about 37 px on a 720p clip).
 */
export function captionStyle(format: 'horizontal' | 'vertical'): { fontSize: number; marginV: number; maxChars: number } {
  return format === 'vertical' ? { fontSize: 12, marginV: 44, maxChars: 24 } : { fontSize: 15, marginV: 16, maxChars: 42 };
}

export function buildClipArgs(opts: ClipExport, ctx: ClipContext): string[] {
  const cut = cutIn(opts.start, opts.end);
  const size = clipSize(opts.format, ctx.probe);
  const style = captionStyle(opts.format);
  const af = audioCleanupFilter(opts.cleanup);
  const args = [...HEAD, ...cut.before, '-i', opts.input, ...(ctx.threads ? ['-threads', String(ctx.threads)] : [])];

  let chain: string;
  if (opts.format === 'vertical') {
    chain = verticalChain(opts.vertical?.mode === 'crop' ? 'crop' : 'fit', opts.vertical?.cropX);
  } else {
    chain = `[0:v]scale=${size.w}:${size.h}:force_original_aspect_ratio=decrease,pad=${size.w}:${size.h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuv420p`;
  }
  if (ctx.captionFile) {
    const fonts = ctx.fontsDir ? `:fontsdir=${escapeFilterPath(ctx.fontsDir)}` : '';
    const forceStyle = `FontName=Arial,FontSize=${style.fontSize},PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1,Alignment=2,MarginV=${style.marginV},Bold=1`;
    chain += `,subtitles=${escapeFilterPath(ctx.captionFile)}${fonts}:force_style='${forceStyle}'`;
  }
  args.push('-filter_complex', `${chain}[v]`, '-map', '[v]');
  if (ctx.probe.hasAudio) args.push('-map', '0:a', ...(af ? ['-af', af] : []), '-c:a', 'aac', '-b:a', '128k', '-ar', '44100');
  else args.push('-an');
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-profile:v', 'high', '-movflags', '+faststart', ctx.output);
  return args;
}

// ------------------------------------------------------------------------------------------------ starting soon

export interface StartingSoonContext {
  output: string;
  seconds: number;
  /** null: a plain dark colour. */
  background: { path: string; kind: 'image' | 'video'; hasAudio: boolean } | null;
  music: string | null;
  /** Title text lives in a file so no character in it can break the filter. null: no title. */
  titleFile: string | null;
  fontFile: string | null;
  threads?: number;
}

const COUNTDOWN_W = 1280;
const COUNTDOWN_H = 720;

export function buildStartingSoonArgs(ctx: StartingSoonContext): string[] {
  const T = Math.round(ctx.seconds);
  const args = [...HEAD];
  if (ctx.background?.kind === 'video') args.push('-stream_loop', '-1', '-i', ctx.background.path);
  else if (ctx.background?.kind === 'image') args.push('-loop', '1', '-framerate', '25', '-i', ctx.background.path);
  else args.push('-f', 'lavfi', '-i', `color=c=0x14202b:s=${COUNTDOWN_W}x${COUNTDOWN_H}:r=25`);

  let audioInput: string;
  if (ctx.music) {
    args.push('-stream_loop', '-1', '-i', ctx.music);
    audioInput = '1:a';
  } else if (ctx.background?.kind === 'video' && ctx.background.hasAudio) {
    audioInput = '0:a';
  } else {
    args.push('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo');
    audioInput = '1:a';
  }
  const font = ctx.fontFile ? `fontfile=${escapeFilterPath(ctx.fontFile)}:` : '';
  // Minutes and seconds left, two digits each. Quoted for the filter graph (so commas are safe); every colon is
  // escaped once more for the option parser, which splits on colons a second time.
  const left = `max(0,${T}-t)`;
  const clock = `'%{eif\\:trunc(${left}/60)\\:d\\:2}\\:%{eif\\:mod(trunc(${left}),60)\\:d\\:2}'`;
  const video = [
    `[0:v]scale=${COUNTDOWN_W}:${COUNTDOWN_H}:force_original_aspect_ratio=increase,crop=${COUNTDOWN_W}:${COUNTDOWN_H},setsar=1,fps=25,format=yuv420p`,
    // a soft dark layer so white text reads on any picture
    `drawbox=x=0:y=ih*0.26:w=iw:h=ih*0.48:color=black@0.45:t=fill`,
    ...(ctx.titleFile ? [`drawtext=${font}textfile=${escapeFilterPath(ctx.titleFile)}:fontsize=58:fontcolor=white:x=(w-text_w)/2:y=h*0.31:shadowx=2:shadowy=2`] : []),
    `drawtext=${font}text=${clock}:fontsize=190:fontcolor=white:x=(w-text_w)/2:y=h*0.43:shadowx=3:shadowy=3`,
  ].join(',') + '[v]';
  const fade = Math.max(0, T - 2);
  const audio = `[${audioInput}]aresample=44100,aformat=channel_layouts=stereo,afade=t=out:st=${fade}:d=2[a]`;
  args.push(
    ...(ctx.threads ? ['-threads', String(ctx.threads)] : []),
    '-filter_complex', `${video};${audio}`, '-map', '[v]', '-map', '[a]', '-t', String(T),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-g', '50',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', ctx.output,
  );
  return args;
}

// ------------------------------------------------------------------------------------------------ names

export function safeBaseName(name: string): string {
  const base = name
    .replace(/\.[^.]*$/, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._ -]+/g, '')
    .replace(/\s+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60);
  return base || 'export';
}

/** A file name in `dir` that does not exist yet: name.mp4, name-2.mp4, name-3.mp4 ... */
export function uniqueName(dir: string, base: string, ext: string, exists: (path: string) => boolean = existsSync): string {
  let candidate = `${base}${ext}`;
  for (let i = 2; exists(join(dir, candidate)) && i < 1000; i++) candidate = `${base}-${i}${ext}`;
  return candidate;
}

// ------------------------------------------------------------------------------------------------ running ffmpeg

export interface ProcLike {
  stdout: { on(event: 'data', fn: (chunk: Buffer) => void): unknown } | null;
  stderr: { on(event: 'data', fn: (chunk: Buffer) => void): unknown } | null;
  on(event: 'close', fn: (code: number | null) => void): unknown;
  on(event: 'error', fn: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
  pid?: number;
}
export type SpawnLike = (command: string, args: string[], options: { cwd?: string; windowsHide: boolean }) => ProcLike;

const realSpawn: SpawnLike = (command, args, options) => spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] }) as ChildProcess;

export interface RunResult {
  code: number | null;
  stderr: string;
  cancelled: boolean;
}

export interface ExportDeps {
  ffmpegPath: string | null;
  /** Folder for exports and clips (created when needed). */
  exportsDir(): string;
  /** The stream or recording is live: use fewer threads. */
  busyLive(): boolean;
  onProgress(p: ExportProgress): void;
  log(message: string): void;
  spawn?: SpawnLike;
  /** Lower the priority of a process so the stream keeps its CPU (Electron: os.setPriority). */
  lowerPriority?(pid: number): void;
  tempRoot?: string;
  fontFile?(): string | null;
  fontsDir?(): string | null;
  now?(): number;
}

interface Job {
  id: string;
  req: ExportRequest;
  label: string;
  cancelled: boolean;
  proc: ProcLike | null;
  state: ExportProgress['state'];
}

export class ExportManager {
  private readonly jobs = new Map<string, Job>();
  private readonly queue: Job[] = [];
  private running = false;
  private counter = 0;

  constructor(private readonly d: ExportDeps) {}

  /** Checks only what must be right before the job starts; the job itself runs later. */
  submit(req: ExportRequest, label: string): { id: string } {
    const id = `job${++this.counter}-${(this.d.now ?? Date.now)().toString(36)}`;
    const job: Job = { id, req, label, cancelled: false, proc: null, state: 'queued' };
    this.jobs.set(id, job);
    this.queue.push(job);
    this.emit(job, 0, this.queue.length > 1 || this.running ? 'Waiting for the other job' : 'Starting');
    void this.pump();
    return { id };
  }

  cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.state === 'done' || job.state === 'error' || job.state === 'cancelled') return false;
    job.cancelled = true;
    if (job.state === 'queued') {
      this.queue.splice(this.queue.indexOf(job), 1);
      job.state = 'cancelled';
      this.emit(job, 0, 'Cancelled');
      return true;
    }
    try {
      job.proc?.kill('SIGKILL');
    } catch {
      // already gone
    }
    return true;
  }

  isBusy(): boolean {
    return this.running || this.queue.length > 0;
  }

  async dispose(): Promise<void> {
    for (const j of [...this.queue]) this.cancel(j.id);
    for (const j of this.jobs.values()) if (j.state === 'running') this.cancel(j.id);
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let job = this.queue.shift(); job; job = this.queue.shift()) {
        if (job.cancelled) continue;
        await this.execute(job);
      }
    } finally {
      this.running = false;
    }
  }

  private emit(job: Job, percent: number, step: string, extra: Partial<ExportProgress> = {}): void {
    try {
      this.d.onProgress({ id: job.id, state: job.state, percent: Math.max(0, Math.min(100, Math.round(percent))), step, label: job.label, ...extra });
    } catch {
      // A broken listener must not stop an export.
    }
  }

  private run(job: Job, args: string[], options: { cwd?: string; seconds: number | null; onPercent?(p: number): void }): Promise<RunResult> {
    return new Promise((resolve) => {
      const spawnFn = this.d.spawn ?? realSpawn;
      let stderr = '';
      let proc: ProcLike;
      try {
        proc = spawnFn(this.d.ffmpegPath ?? 'ffmpeg', args, { cwd: options.cwd, windowsHide: true });
      } catch (error) {
        resolve({ code: null, stderr: error instanceof Error ? error.message : 'could not start ffmpeg', cancelled: false });
        return;
      }
      job.proc = proc;
      if (proc.pid !== undefined) {
        try {
          this.d.lowerPriority?.(proc.pid);
        } catch {
          // Not fatal.
        }
      }
      let buffer = '';
      proc.stdout?.on('data', (chunk) => {
        buffer = (buffer + chunk.toString()).slice(-4000);
        const times = [...buffer.matchAll(/out_time_us=(\d+)/g)];
        const last = times[times.length - 1];
        if (last && options.seconds && options.seconds > 0) options.onPercent?.(Math.min(1, Number(last[1]) / 1e6 / options.seconds));
      });
      proc.stderr?.on('data', (chunk) => {
        stderr = (stderr + chunk.toString()).slice(-6000);
      });
      let done = false;
      const finish = (code: number | null) => {
        if (done) return;
        done = true;
        job.proc = null;
        resolve({ code, stderr, cancelled: job.cancelled });
      };
      proc.on('error', (error) => {
        stderr += error.message;
        finish(null);
      });
      proc.on('close', finish);
    });
  }

  private async probe(job: Job, path: string): Promise<MediaProbe | null> {
    const r = await this.run(job, ['-hide_banner', '-i', path], { seconds: null });
    if (job.cancelled) return null;
    const probe = parseProbe(r.stderr);
    if (!probe.hasVideo && !probe.hasAudio && !probe.isImage) return null;
    return probe;
  }

  private async execute(job: Job): Promise<void> {
    job.state = 'running';
    const dir = this.d.exportsDir();
    let tempDir: string | null = null;
    let output: string | null = null;
    const fail = (message: string): void => {
      job.state = 'error';
      this.d.log(`export ${job.id}: ${message}`);
      this.emit(job, 0, 'Could not finish', { error: message });
    };
    try {
      if (!this.d.ffmpegPath) return fail('The video program (ffmpeg) was not found.');
      mkdirSync(dir, { recursive: true });
      const threads = this.d.busyLive() ? 2 : undefined;
      this.emit(job, 1, 'Reading the file');
      const req = job.req;

      if (req.kind === 'startingSoon') {
        const r = await this.doStartingSoon(job, req, dir, threads);
        if (r.ok) output = r.output;
        else if (!job.cancelled) return fail(r.error);
      } else if (req.kind === 'join') {
        const r = await this.doJoin(job, req, dir, threads);
        if (r.ok) output = r.output;
        else if (!job.cancelled) return fail(r.error);
      } else {
        const probe = await this.probe(job, req.input);
        if (job.cancelled) throw new Cancelled();
        if (!probe) return fail('This file could not be read. Is it a video or sound file?');
        if (req.kind === 'preset') {
          const r = await this.doPreset(job, req, probe, dir, threads);
          if (r.ok) output = r.output;
          else if (!job.cancelled) return fail(r.error);
        } else if (req.kind === 'trim') {
          const r = await this.doTrim(job, req, probe, dir, threads);
          if (r.ok) output = r.output;
          else if (!job.cancelled) return fail(r.error);
        } else {
          const temp = (this.d.tempRoot ?? tmpdir());
          tempDir = mkdtempSync(join(temp, 'studio-clip-'));
          const r = await this.doClip(job, req, probe, dir, tempDir, threads);
          if (r.ok) output = r.output;
          else if (!job.cancelled) return fail(r.error);
        }
      }
      if (job.cancelled) throw new Cancelled();
      if (!output) return fail('Nothing was made.');
      job.state = 'done';
      this.emit(job, 100, 'Done', { outputName: basename(output), outputPath: output });
    } catch (error) {
      if (error instanceof Cancelled || job.cancelled) {
        job.state = 'cancelled';
        if (output) this.removeQuietly(output);
        this.emit(job, 0, 'Cancelled');
      } else {
        fail(error instanceof Error ? error.message.slice(0, 200) : 'unknown error');
      }
    } finally {
      if (tempDir) this.removeQuietly(tempDir, true);
    }
  }

  private removeQuietly(path: string, dir = false): void {
    try {
      rmSync(path, { force: true, recursive: dir });
    } catch {
      // Nothing more to do.
    }
  }

  /** Reads ffmpeg's last message in plain words. */
  private reason(r: RunResult): string {
    const line = r.stderr.trim().split(/\r?\n/).filter((l) => l.trim()).pop() ?? '';
    return line ? `ffmpeg says: ${line.slice(0, 160)}` : `ffmpeg stopped (code ${r.code})`;
  }

  /** Runs the one-pass silence check and returns the seconds to cut, or null. Also a progress share of `weight`. */
  private async silenceEdges(job: Job, input: string, probe: MediaProbe, from: number, weight: number): Promise<{ startAt: number | null; endAt: number | null }> {
    this.emit(job, from, 'Checking for silence at the ends');
    const r = await this.run(job, ['-hide_banner', '-nostats', '-progress', 'pipe:1', '-i', input, '-vn', '-af', 'silencedetect=n=-45dB:d=0.8', '-f', 'null', '-'], {
      seconds: probe.durationSec,
      onPercent: (p) => this.emit(job, from + p * weight, 'Checking for silence at the ends'),
    });
    if (job.cancelled) throw new Cancelled();
    if (r.code !== 0) return { startAt: null, endAt: null };
    return parseSilenceEdges(r.stderr, probe.durationSec);
  }

  private async doPreset(job: Job, req: PresetExport, probe: MediaProbe, dir: string, threads?: number): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    if (req.preset === 'mp3' && !probe.hasAudio) return { ok: false, error: 'This file has no sound to turn into MP3.' };
    if (probe.isImage) return { ok: false, error: 'A picture cannot be exported with this choice.' };
    if (req.preset !== 'mp3' && !probe.hasVideo) return { ok: false, error: 'This is a sound file. Choose MP3 instead.' };
    let start = req.start && req.start > 0 ? req.start : null;
    let end = req.end && req.end > 0 ? req.end : null;
    let base = 4;
    if (req.cleanup?.trimSilence && probe.hasAudio) {
      const edges = await this.silenceEdges(job, req.input, probe, 3, 22);
      base = 26;
      // Silence found by the check only narrows the operator's own cut, never widens it.
      if (edges.startAt !== null) start = Math.max(start ?? 0, edges.startAt);
      if (edges.endAt !== null) end = Math.min(end ?? edges.endAt, edges.endAt);
    }
    const info = PRESET_INFO[req.preset];
    const name = uniqueName(dir, `${safeBaseName(basename(req.input))}-${info.suffix}`, info.ext);
    const output = join(dir, name);
    const seconds = outputSeconds(probe, start, end);
    const args = buildPresetArgs(req, { probe, start, end, output, threads });
    const r = await this.run(job, args, {
      seconds,
      onPercent: (p) => this.emit(job, base + p * (99 - base), req.preset === 'mp3' ? 'Making the MP3' : 'Making the video'),
    });
    if (job.cancelled) {
      this.removeQuietly(output);
      throw new Cancelled();
    }
    if (r.code !== 0) {
      this.removeQuietly(output);
      return { ok: false, error: this.reason(r) };
    }
    return { ok: true, output };
  }

  private async doTrim(job: Job, req: TrimExport, probe: MediaProbe, dir: string, threads?: number): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    if (!(req.end > req.start)) return { ok: false, error: 'The end must be after the start.' };
    const ext = trimExtension(probe, req.input);
    const name = uniqueName(dir, `${safeBaseName(basename(req.input))}-cut`, ext);
    const output = join(dir, name);
    const args = buildTrimArgs(req, { probe, output, threads });
    const r = await this.run(job, args, { seconds: req.end - req.start, onPercent: (p) => this.emit(job, 3 + p * 96, 'Cutting') });
    if (job.cancelled) {
      this.removeQuietly(output);
      throw new Cancelled();
    }
    if (r.code !== 0) {
      this.removeQuietly(output);
      return { ok: false, error: this.reason(r) };
    }
    return { ok: true, output };
  }

  private async doJoin(job: Job, req: JoinExport, dir: string, threads?: number): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    if (req.items.length < 2) return { ok: false, error: 'Choose at least two files to join.' };
    const parts: JoinPart[] = [];
    for (let i = 0; i < req.items.length; i++) {
      const item = req.items[i];
      this.emit(job, 1 + (i / req.items.length) * 4, `Reading file ${i + 1} of ${req.items.length}`);
      const probe = await this.probe(job, item.path);
      if (job.cancelled) throw new Cancelled();
      if (!probe || !probe.hasVideo) return { ok: false, error: `File ${i + 1} (${basename(item.path).slice(0, 60)}) is not a video or picture.` };
      let seconds: number | null;
      if (probe.isImage) seconds = Math.max(1, Math.min(60, item.imageSeconds ?? 5));
      else seconds = probe.durationSec;
      if (seconds === null) return { ok: false, error: `The length of ${basename(item.path).slice(0, 60)} could not be read.` };
      parts.push({ path: item.path, probe, seconds });
    }
    const total = parts.reduce((a, p) => a + p.seconds, 0);
    const name = uniqueName(dir, `${safeBaseName(basename(req.items[0].path))}-joined`, '.mp4');
    const output = join(dir, name);
    const r = await this.run(job, buildJoinArgs(parts, output, threads), { seconds: total, onPercent: (p) => this.emit(job, 6 + p * 93, 'Joining') });
    if (job.cancelled) {
      this.removeQuietly(output);
      throw new Cancelled();
    }
    if (r.code !== 0) {
      this.removeQuietly(output);
      return { ok: false, error: this.reason(r) };
    }
    return { ok: true, output };
  }

  private async doClip(job: Job, req: ClipExport, probe: MediaProbe, dir: string, tempDir: string, threads?: number): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    if (!probe.hasVideo || probe.isImage) return { ok: false, error: 'A clip needs a video. For sound only, use Cut.' };
    if (!(req.end > req.start)) return { ok: false, error: 'The end must be after the start.' };
    let captionFile: string | null = null;
    if (req.captionsPath) {
      let raw: string;
      try {
        raw = readFileSync(req.captionsPath, 'utf8');
      } catch {
        return { ok: false, error: 'The captions file could not be read.' };
      }
      const srt = captionsForClip(raw, req.start, req.end, captionStyle(req.format).maxChars);
      if (srt.trim() === '') return { ok: false, error: 'There are no captions between the start and end of this clip.' };
      captionFile = 'captions.srt'; // inside tempDir: a plain name, so no drive letter or space can break the filter
      writeFileSync(join(tempDir, captionFile), srt, 'utf8');
    }
    const name = uniqueName(dir, `${safeBaseName(basename(req.input))}-clip${req.format === 'vertical' ? '-vertical' : ''}`, '.mp4');
    const output = join(dir, name);
    const args = buildClipArgs(req, { probe, output, captionFile, fontsDir: this.d.fontsDir?.() ?? null, threads });
    this.emit(job, 3, 'Making the clip');
    const r = await this.run(job, args, { cwd: tempDir, seconds: req.end - req.start, onPercent: (p) => this.emit(job, 3 + p * 96, 'Making the clip') });
    if (job.cancelled) {
      this.removeQuietly(output);
      throw new Cancelled();
    }
    if (r.code !== 0) {
      this.removeQuietly(output);
      return { ok: false, error: this.reason(r) };
    }
    return { ok: true, output };
  }

  private async doStartingSoon(job: Job, req: StartingSoonExport, dir: string, threads?: number): Promise<{ ok: true; output: string } | { ok: false; error: string }> {
    const minutes = Math.max(1, Math.min(120, Math.round(req.minutes)));
    const seconds = minutes * 60;
    let background: StartingSoonContext['background'] = null;
    if (req.background) {
      const p = await this.probe(job, req.background);
      if (job.cancelled) throw new Cancelled();
      if (!p || !p.hasVideo) return { ok: false, error: 'The background must be a picture or a video.' };
      background = { path: req.background, kind: p.isImage ? 'image' : 'video', hasAudio: p.hasAudio };
    }
    if (req.music) {
      const p = await this.probe(job, req.music);
      if (job.cancelled) throw new Cancelled();
      if (!p || !p.hasAudio) return { ok: false, error: 'The music file has no sound.' };
    }
    const tempRoot = this.d.tempRoot ?? tmpdir();
    const tempDir = mkdtempSync(join(tempRoot, 'studio-soon-'));
    try {
      let titleFile: string | null = null;
      if (req.title && req.title.trim()) {
        titleFile = join(tempDir, 'title.txt');
        writeFileSync(titleFile, req.title.trim().slice(0, 80), 'utf8');
      }
      const name = uniqueName(dir, `starting-soon-${minutes}min`, '.mp4');
      const output = join(dir, name);
      const args = buildStartingSoonArgs({ output, seconds, background, music: req.music ?? null, titleFile, fontFile: this.d.fontFile?.() ?? null, threads });
      this.emit(job, 5, 'Making the countdown video');
      const r = await this.run(job, args, { seconds, onPercent: (p) => this.emit(job, 5 + p * 94, 'Making the countdown video') });
      if (job.cancelled) {
        this.removeQuietly(output);
        throw new Cancelled();
      }
      if (r.code !== 0) {
        this.removeQuietly(output);
        return { ok: false, error: this.reason(r) };
      }
      return { ok: true, output };
    } finally {
      this.removeQuietly(tempDir, true);
    }
  }
}

class Cancelled extends Error {}

/** Font for the countdown text: a file that exists, or null (then ffmpeg uses its own default font). */
export function defaultFontFile(platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = existsSync): string | null {
  const candidates =
    platform === 'win32'
      ? ['C:\\Windows\\Fonts\\arialbd.ttf', 'C:\\Windows\\Fonts\\arial.ttf', 'C:\\Windows\\Fonts\\segoeui.ttf']
      : platform === 'darwin'
        ? ['/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/Library/Fonts/Arial.ttf']
        : ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf'];
  return candidates.find(exists) ?? null;
}

export function defaultFontsDir(platform: NodeJS.Platform = process.platform, exists: (p: string) => boolean = existsSync): string | null {
  const dir = platform === 'win32' ? 'C:\\Windows\\Fonts' : platform === 'darwin' ? '/Library/Fonts' : '/usr/share/fonts';
  return exists(dir) ? dir : null;
}
