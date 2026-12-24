/**
 * Online video source (`type: 'video-online'`): pure helpers, no DOM, unit-tested in layout.test.ts.
 *  - parseVideoLink(): a pasted YouTube or Vimeo link -> provider, id, start time
 *  - embedUrl():       the OFFICIAL embed address (youtube.com/embed/ID, player.vimeo.com/video/ID). Nothing is downloaded.
 *  - playerCommands(): the postMessage texts that play, pause, seek, set volume and mute the embedded player
 *  - parsePlayerMessage(): what the player says back (ready, playing, ended, time, error) in one shape
 *
 * Props of a video-online source (all optional, clamped by readVideoProps):
 *   url (the link as pasted) | playing (wanted state) | volume 0..1 | muted | hideWhenFinished
 *   seekSec + seekNonce (a seek is done once each time seekNonce changes) | audioTo 'screen' | 'stream' | 'both' | 'none'
 */
import type { Channel } from './sceneLayout';

export type VideoProvider = 'youtube' | 'vimeo';
export type VideoLink = { ok: true; provider: VideoProvider; id: string; hash: string; startSec: number } | { ok: false; reason: 'empty' | 'not-url' | 'unsupported' | 'no-id' | 'playlist' };

/** The only pages we ever frame, and the only senders whose messages we believe. */
export const EMBED_ORIGINS: Record<VideoProvider, string> = { youtube: 'https://www.youtube.com', vimeo: 'https://player.vimeo.com' };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d{1,12}$/;
const VIMEO_HASH = /^[a-f0-9]{6,32}$/i;

/** "90", "90s", "1m30s", "1h2m3s" -> seconds (0 when not understood). */
export function parseStartTime(raw: string | null): number {
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) return Math.min(Number(raw), 24 * 3600);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i.exec(raw);
  if (!m || (!m[1] && !m[2] && !m[3])) return 0;
  return Math.min((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0), 24 * 3600);
}

export function parseVideoLink(raw: string): VideoLink {
  let text = String(raw ?? '').trim();
  if (!text) return { ok: false, reason: 'empty' };
  if (/\s/.test(text)) return { ok: false, reason: 'not-url' };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`;
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { ok: false, reason: 'not-url' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, reason: 'not-url' };
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const parts = u.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' || host === 'youtube.com' || host === 'youtube-nocookie.com') {
    let id = '';
    if (host === 'youtu.be') id = parts[0] ?? '';
    else if (parts[0] === 'watch') id = u.searchParams.get('v') ?? '';
    else if (['embed', 'shorts', 'live', 'v'].includes(parts[0] ?? '')) id = parts[1] ?? '';
    if (!YT_ID.test(id)) return { ok: false, reason: id === '' && (parts[0] === 'playlist' || u.searchParams.has('list')) ? 'playlist' : 'no-id' };
    return { ok: true, provider: 'youtube', id, hash: '', startSec: parseStartTime(u.searchParams.get('t') ?? u.searchParams.get('start')) };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const nums = parts.map((p, i) => ({ p, i })).filter((x) => VIMEO_ID.test(x.p));
    // vimeo.com/ID, /ID/HASH, /channels/x/ID, /groups/x/videos/ID: the id is the first number in the path.
    const hit = host === 'player.vimeo.com' ? nums.find((x) => parts[x.i - 1] === 'video') : nums[0];
    if (!hit) return { ok: false, reason: 'no-id' };
    const after = parts[hit.i + 1] ?? '';
    const hash = VIMEO_HASH.test(after) ? after : VIMEO_HASH.test(u.searchParams.get('h') ?? '') ? (u.searchParams.get('h') as string) : '';
    const frag = /^#t=(.+)$/.exec(u.hash);
    return { ok: true, provider: 'vimeo', id: hit.p, hash, startSec: parseStartTime(frag ? frag[1] : null) };
  }
  return { ok: false, reason: 'unsupported' };
}

export interface EmbedOptions {
  autoplay?: boolean;
  muted?: boolean;
  /** Origin of an http(s) page that frames the player (never 'null' / file://). */
  origin?: string;
}

/** The official embed address. YouTube's own controls are hidden: the studio draws the controls. */
export function embedUrl(v: Extract<VideoLink, { ok: true }>, o: EmbedOptions = {}): string {
  if (v.provider === 'youtube') {
    const q = new URLSearchParams({ enablejsapi: '1', playsinline: '1', rel: '0', modestbranding: '1', controls: '0', iv_load_policy: '3', disablekb: '1', fs: '0', autoplay: o.autoplay ? '1' : '0', mute: o.muted ? '1' : '0' });
    if (v.startSec > 0) q.set('start', String(v.startSec));
    if (o.origin && /^https?:\/\//i.test(o.origin)) q.set('origin', o.origin);
    return `https://www.youtube.com/embed/${v.id}?${q.toString()}`;
  }
  const q = new URLSearchParams({ api: '1', playsinline: '1', dnt: '1', controls: '0', title: '0', byline: '0', portrait: '0', autoplay: o.autoplay ? '1' : '0', muted: o.muted ? '1' : '0' });
  if (v.hash) q.set('h', v.hash);
  return `https://player.vimeo.com/video/${v.id}?${q.toString()}${v.startSec > 0 ? `#t=${v.startSec}s` : ''}`;
}

/** Link of the video's own page (for "open in browser" and for the clear message). */
export function watchUrl(v: Extract<VideoLink, { ok: true }>): string {
  return v.provider === 'youtube' ? `https://www.youtube.com/watch?v=${v.id}` : `https://vimeo.com/${v.id}${v.hash ? `/${v.hash}` : ''}`;
}

// ------------------------------------------------------------------ props

export type AudioTo = 'screen' | 'stream' | 'both' | 'none';
export interface VideoProps {
  url: string;
  playing: boolean;
  volume: number;
  muted: boolean;
  hideWhenFinished: boolean;
  seekSec: number;
  seekNonce: number;
  audioTo: AudioTo;
}
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function readVideoProps(props: Record<string, unknown> | undefined): VideoProps {
  const p = props ?? {};
  const vol = fin(p.volume) ? (p.volume > 1 ? p.volume / 100 : p.volume) : 1;
  return {
    url: typeof p.url === 'string' ? p.url : '',
    playing: p.playing === true,
    volume: Math.min(1, Math.max(0, vol)),
    muted: p.muted === true,
    hideWhenFinished: p.hideWhenFinished === true,
    seekSec: fin(p.seekSec) ? Math.min(24 * 3600, Math.max(0, p.seekSec)) : 0,
    seekNonce: fin(p.seekNonce) ? Math.floor(p.seekNonce) : 0,
    audioTo: p.audioTo === 'stream' || p.audioTo === 'both' || p.audioTo === 'none' ? p.audioTo : 'screen',
  };
}

/** Sound comes out of an output window only when the source says so; operator previews are always silent. */
export function isAudible(channel: Channel, v: Pick<VideoProps, 'audioTo' | 'muted'>, preview: boolean): boolean {
  if (preview || v.muted || v.audioTo === 'none') return false;
  return v.audioTo === 'both' || v.audioTo === channel;
}

/** "mm:ss" or "h:mm:ss" (also plain seconds) -> seconds; null when it is not a time. */
export function parseClock(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const parts = t.split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d{1,5}(\.\d+)?$/.test(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(fin(sec) ? sec : 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

// ------------------------------------------------------------------ talking to the player

export type VideoCommand = { t: 'listen' } | { t: 'play' } | { t: 'pause' } | { t: 'seek'; sec: number } | { t: 'volume'; v: number } | { t: 'mute'; on: boolean };

/** Texts to post (one by one) to the player window with targetOrigin = EMBED_ORIGINS[provider]. */
export function playerCommands(provider: VideoProvider, c: VideoCommand): string[] {
  if (provider === 'youtube') {
    const cmd = (func: string, args: unknown[] = []): string => JSON.stringify({ event: 'command', func, args });
    switch (c.t) {
      case 'listen': return [JSON.stringify({ event: 'listening', id: 'fgck', channel: 'widget' })];
      case 'play': return [cmd('playVideo')];
      case 'pause': return [cmd('pauseVideo')];
      case 'seek': return [cmd('seekTo', [Math.max(0, c.sec), true])];
      case 'volume': return [cmd('setVolume', [Math.round(Math.min(1, Math.max(0, c.v)) * 100)])];
      case 'mute': return [cmd(c.on ? 'mute' : 'unMute')];
    }
  }
  const m = (method: string, value?: unknown): string => JSON.stringify(value === undefined ? { method } : { method, value });
  switch (c.t) {
    case 'listen': return ['play', 'pause', 'finish', 'timeupdate', 'error', 'loaded'].map((e) => m('addEventListener', e));
    case 'play': return [m('play')];
    case 'pause': return [m('pause')];
    case 'seek': return [m('setCurrentTime', Math.max(0, c.sec))];
    case 'volume': return [m('setVolume', Math.min(1, Math.max(0, c.v)))];
    case 'mute': return [m('setMuted', c.on)];
  }
}

export type PlayState = 'unstarted' | 'playing' | 'paused' | 'ended' | 'buffering' | 'cued';
export type EmbedProblem = 'not-embeddable' | 'not-found' | 'other';
export type VideoEvent =
  | { t: 'ready' }
  | { t: 'state'; state: PlayState }
  | { t: 'time'; sec: number; duration: number }
  | { t: 'error'; problem: EmbedProblem; code: string };

const YT_STATES: Record<number, PlayState> = { [-1]: 'unstarted', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering', 5: 'cued' };

function asObject(data: unknown): Record<string, unknown> | null {
  if (typeof data === 'string') {
    try {
      const v: unknown = JSON.parse(data);
      return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
}

/** Zero or more normalised events for one message from the player window. */
export function parsePlayerMessage(provider: VideoProvider, data: unknown): VideoEvent[] {
  const o = asObject(data);
  if (!o) return [];
  const out: VideoEvent[] = [];
  if (provider === 'youtube') {
    const info = o.info;
    switch (o.event) {
      case 'onReady': out.push({ t: 'ready' }); break;
      case 'onStateChange': if (fin(info) && YT_STATES[info]) out.push({ t: 'state', state: YT_STATES[info] }); break;
      case 'infoDelivery': {
        const i = asObject(info);
        if (i && fin(i.playerState) && YT_STATES[i.playerState]) out.push({ t: 'state', state: YT_STATES[i.playerState] });
        if (i && fin(i.currentTime)) out.push({ t: 'time', sec: i.currentTime, duration: fin(i.duration) ? i.duration : 0 });
        break;
      }
      case 'onError': {
        const code = fin(info) ? info : -1;
        out.push({ t: 'error', code: String(code), problem: code === 101 || code === 150 || code === 153 ? 'not-embeddable' : code === 100 ? 'not-found' : 'other' });
        break;
      }
    }
    return out;
  }
  const d = asObject(o.data);
  switch (o.event) {
    case 'ready': out.push({ t: 'ready' }); break;
    case 'loaded': out.push({ t: 'ready' }); break;
    case 'play': out.push({ t: 'state', state: 'playing' }); break;
    case 'pause': out.push({ t: 'state', state: 'paused' }); break;
    case 'finish': out.push({ t: 'state', state: 'ended' }); break;
    case 'timeupdate': if (d && fin(d.seconds)) out.push({ t: 'time', sec: d.seconds, duration: fin(d.duration) ? d.duration : 0 }); break;
    case 'error': {
      const name = d && typeof d.name === 'string' ? d.name : 'error';
      out.push({ t: 'error', code: name, problem: /privacy|embed|notallowed/i.test(name) ? 'not-embeddable' : /notfound/i.test(name) ? 'not-found' : 'other' });
      break;
    }
  }
  return out;
}

/** How long to wait for the player to say it is ready before telling the operator it probably cannot be embedded. */
export const READY_TIMEOUT_MS = 12000;
