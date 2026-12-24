/**
 * The DOM side of the online video source: one embedded YouTube / Vimeo player in a box, driven through postMessage.
 * Used by the output pages (via sourceLayers.ts) and by the operator's Add Source / Properties live view (live: true).
 *
 * Rules:
 *  - only the official embed address is framed (see onlineVideo.ts); nothing is downloaded, nothing is saved;
 *  - messages are believed only from our own iframe AND the provider's origin;
 *  - the operator's small previews (preview: true, live: false) show a text placeholder, never a second player;
 *  - a window that must be silent (see isAudible) mutes the player through its API AND starts it muted (no first-second blip);
 *  - a video that cannot be embedded sets status.problem: the output stays empty, the live view shows the clear message.
 */
import { EMBED_ORIGINS, READY_TIMEOUT_MS, embedUrl, isAudible, parsePlayerMessage, parseVideoLink, playerCommands, readVideoProps } from './onlineVideo';
import type { EmbedProblem, PlayState, VideoCommand, VideoLink, VideoProvider } from './onlineVideo';
import type { Channel } from './sceneLayout';

export interface PlayerEnv {
  channel(): Channel;
  /** Operator preview: no sound. Without `live` it also shows a placeholder instead of the player. */
  preview: boolean;
  /** Operator live view (Add Source, Properties): a real player even though it is the operator's window. */
  live?: boolean;
}

export interface PlayerStatus {
  link: VideoLink;
  ready: boolean;
  playState: PlayState;
  sec: number;
  duration: number;
  /** null while all is well; 'timeout' = the player never said ready (very likely cannot be embedded). */
  problem: EmbedProblem | 'timeout' | null;
  /** hideWhenFinished is on and the video has ended: the picture is hidden. */
  hidden: boolean;
}

export interface OnlinePlayer {
  readonly el: HTMLElement;
  update(props: Record<string, unknown>): void;
  status(): PlayerStatus;
  /** Called after every change of status (ready, play state, time, problem). */
  onChange(cb: () => void): void;
  /** Live view only: do these now, as the operator's own buttons (the props are not changed). */
  command(c: VideoCommand): void;
  dispose(): void;
}

const fill = (el: HTMLElement): void => {
  const s = el.style;
  s.position = 'absolute';
  s.left = '0';
  s.top = '0';
  s.width = '100%';
  s.height = '100%';
  s.border = '0';
  s.margin = '0';
};

export function createOnlinePlayer(env: PlayerEnv): OnlinePlayer {
  const wrap = document.createElement('div');
  fill(wrap);
  wrap.style.overflow = 'hidden';
  wrap.style.background = 'transparent';

  let link: VideoLink = { ok: false, reason: 'empty' };
  let key = '';
  let frame: HTMLIFrameElement | null = null;
  let provider: VideoProvider = 'youtube';
  let ready = false;
  let playState: PlayState = 'unstarted';
  let sec = 0;
  let duration = 0;
  let problem: PlayerStatus['problem'] = null;
  let hidden = false;
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let listenTimer: ReturnType<typeof setInterval> | null = null;
  let listens = 0;
  const callbacks: Array<() => void> = [];

  // what the source wants now, and what we already told the player
  let want = readVideoProps({});
  let sent = { playing: false, volume: -1, muted: true, nonce: 0 };
  let wasPlaying = false;

  const changed = (): void => callbacks.forEach((cb) => cb());
  const audible = (): boolean => isAudible(env.channel(), want, env.preview && !env.live);

  function post(c: VideoCommand): void {
    const w = frame?.contentWindow;
    if (!w) return;
    for (const text of playerCommands(provider, c)) {
      try {
        w.postMessage(text, EMBED_ORIGINS[provider]);
      } catch {
        /* the window went away */
      }
    }
  }

  function stopTimers(): void {
    if (timeout) clearTimeout(timeout);
    if (listenTimer) clearInterval(listenTimer);
    timeout = null;
    listenTimer = null;
  }

  function teardown(): void {
    stopTimers();
    if (frame) {
      frame.src = 'about:blank';
      frame.remove();
    }
    frame = null;
    ready = false;
    playState = 'unstarted';
    sec = 0;
    duration = 0;
    problem = null;
    hidden = false;
    sent = { playing: false, volume: -1, muted: true, nonce: want.seekNonce };
    wasPlaying = false;
    wrap.textContent = '';
  }

  function placeholder(text: string): void {
    wrap.style.background = '#1f2937';
    wrap.style.color = '#e5e7eb';
    wrap.style.display = 'flex';
    wrap.style.alignItems = 'center';
    wrap.style.justifyContent = 'center';
    wrap.style.font = '600 28px "Segoe UI", system-ui, sans-serif';
    wrap.textContent = text;
  }

  function build(v: Extract<VideoLink, { ok: true }>): void {
    provider = v.provider;
    const f = document.createElement('iframe');
    fill(f);
    // The page is a file:// page, so no `origin` is sent. YouTube error 153 (no referrer) is handled in HANDBACK.md.
    f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
    f.tabIndex = -1;
    f.style.pointerEvents = 'none';
    f.src = embedUrl(v, { autoplay: want.playing, muted: !audible() });
    f.addEventListener('load', () => {
      post({ t: 'listen' });
      // YouTube starts sending events only after it has heard "listening"; say it a few times until it answers.
      listens = 0;
      if (listenTimer) clearInterval(listenTimer);
      listenTimer = setInterval(() => {
        if (ready || ++listens > 12) {
          if (listenTimer) clearInterval(listenTimer);
          listenTimer = null;
          return;
        }
        post({ t: 'listen' });
      }, 800);
    });
    frame = f;
    wrap.style.background = 'transparent';
    wrap.style.display = 'block';
    wrap.appendChild(f);
    timeout = setTimeout(() => {
      if (!ready && !problem) {
        problem = 'timeout';
        changed();
      }
    }, READY_TIMEOUT_MS);
  }

  /** Sends only what differs from what the player already has. */
  function sync(): void {
    if (!frame || !ready) return;
    const vol = want.volume;
    const mute = !audible();
    if (sent.volume !== vol) {
      post({ t: 'volume', v: vol });
      sent.volume = vol;
    }
    if (sent.muted !== mute) {
      post({ t: 'mute', on: mute });
      sent.muted = mute;
    }
    if (want.seekNonce !== sent.nonce) {
      post({ t: 'seek', sec: want.seekSec });
      sent.nonce = want.seekNonce;
      if (playState === 'ended') {
        playState = 'paused';
        hidden = false;
      }
    }
    if (want.playing && !wasPlaying && playState === 'ended') {
      // Play pressed again after the end: start from the beginning and show the picture again.
      post({ t: 'seek', sec: 0 });
      hidden = false;
      playState = 'paused';
    }
    if (want.playing !== sent.playing) {
      post({ t: want.playing ? 'play' : 'pause' });
      sent.playing = want.playing;
    }
    wasPlaying = want.playing;
  }

  function handle(ev: MessageEvent): void {
    if (!frame || ev.source !== frame.contentWindow || ev.origin !== EMBED_ORIGINS[provider]) return;
    for (const e of parsePlayerMessage(provider, ev.data)) {
      if (e.t === 'ready') {
        if (ready) continue;
        ready = true;
        problem = null;
        stopTimers();
        sync();
      } else if (e.t === 'state') {
        playState = e.state;
        // A state message also proves the player is alive (Vimeo may never send 'ready').
        if (!ready) {
          ready = true;
          problem = null;
          stopTimers();
          sync();
        }
        hidden = want.hideWhenFinished && e.state === 'ended';
      } else if (e.t === 'time') {
        sec = e.sec;
        if (e.duration > 0) duration = e.duration;
        if (!ready) {
          ready = true;
          problem = null;
          stopTimers();
          sync();
        }
      } else if (e.t === 'error') {
        problem = e.problem;
        stopTimers();
      }
    }
    if (frame) frame.style.visibility = hidden ? 'hidden' : 'visible';
    changed();
  }
  window.addEventListener('message', handle);

  return {
    el: wrap,
    update(props) {
      want = readVideoProps(props);
      const l = parseVideoLink(want.url);
      link = l;
      const k = l.ok ? `${l.provider}:${l.id}:${l.hash}:${l.startSec}` : '';
      if (k !== key) {
        teardown();
        key = k;
        wrap.style.background = 'transparent';
        if (l.ok) {
          if (env.preview && !env.live) placeholder(`${l.provider === 'youtube' ? 'YouTube' : 'Vimeo'} video`);
          else build(l);
        }
      }
      if (frame && ready) {
        // hide-when-finished may be switched on or off while the video sits at its end
        hidden = want.hideWhenFinished && playState === 'ended';
        frame.style.visibility = hidden ? 'hidden' : 'visible';
      }
      sync();
    },
    status() {
      return { link, ready, playState, sec, duration, problem, hidden };
    },
    onChange(cb) {
      callbacks.push(cb);
    },
    command(c) {
      if (!env.live || !ready) return;
      post(c);
    },
    dispose() {
      window.removeEventListener('message', handle);
      teardown();
      key = '';
      callbacks.length = 0;
    },
  };
}
