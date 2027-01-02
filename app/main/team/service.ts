/** Connects the team rules to the studio: runs approved actions, answers helpers and the Director's panel. */
import type { StudioState } from '../../../types';
import type { AnyEvent } from '../../shared/appEvents';
import type { TeamControl, TeamLookup, TeamView, CameraBefore, TeamCamera } from '../../shared/team';
import { BIBLE_BOOKS } from '../../../state/verseParser';
import { parseAction, ROLES, TeamHub, type Action, type Helper, type Prepared } from './hub';

export interface TeamDeps {
  store: { getState(): StudioState; dispatch(e: AnyEvent): unknown; subscribe(listener: () => void): unknown };
  /** Songs and verses live in the studio window. */
  lookup(q: TeamLookup): Promise<unknown>;
  tv: { presets(): Promise<{ id: string; name: string; picture?: string }[]>; create(from: string, name: string, title: string, sub: string): Promise<boolean>; show(id: string, title: string, sub: string): Promise<void>; hide(): Promise<void> };
  church(): string;
  address(): string | null;
}

export type Reply = { status: number; body: unknown };

const signature = (s: StudioState): string => s.slides.map((x) => x.id).join('|');
/** What the audience can see. A change here that a helper did not make is the Director's. */
const onScreen = (s: StudioState): string => JSON.stringify([signature(s), s.liveIndex, s.overlays, s.screen.bgId, s.stream.bgId, s.screen.blackout, s.stream.blackout, s.screen.blankText, s.stream.blankText]);

export class TeamService {
  readonly hub = new TeamHub();
  /** The song or passage a helper's action put up (approved or direct). Next/Previous work only inside it. */
  private approved = '';
  private running = false;
  private last: string;

  constructor(private readonly deps: TeamDeps) {
    this.last = onScreen(deps.store.getState());
    deps.store.subscribe(() => {
      const now = onScreen(deps.store.getState());
      if (now !== this.last && !this.running) this.hub.directorActed();
      this.last = now;
    });
  }

  private dispatch(event: AnyEvent): void {
    this.running = true;
    try {
      this.deps.store.dispatch(event);
      this.last = onScreen(this.deps.store.getState());
    } finally {
      this.running = false;
    }
  }

  private async prepare(a: Action): Promise<Prepared | string> {
    const state = () => this.deps.store.getState();
    switch (a.type) {
      case 'song':
      case 'verse': {
        const found = (await this.deps.lookup({ kind: 'slides', action: a })) as { title: string; slides: StudioState['slides'] } | null;
        if (!found?.slides.length) return a.type === 'song' ? 'That song could not be loaded.' : 'That passage could not be loaded.';
        const { title, slides } = found;
        return {
          summary: `${a.type === 'song' ? 'Song' : 'Verses'}: ${title}`,
          lines: slides.flatMap((s) => s.lines),
          run: async () => {
            const before = state(), approvedBefore = this.approved;
            this.dispatch({ type: 'APP_REPLACE_ALL', title, slides, previewIndex: 0, liveIndex: 0 });
            const mine = (this.approved = signature(state()));
            return async () => {
              if (signature(state()) !== mine) return false;
              this.dispatch({ type: 'APP_REPLACE_ALL', title: before.songTitle, slides: before.slides, previewIndex: before.previewIndex, liveIndex: before.liveIndex });
              this.approved = approvedBefore;
              return true;
            };
          },
        };
      }
      case 'goto':
      case 'nav': {
        const s = state(), list = signature(s), from = s.liveIndex, to = a.type === 'goto' ? a.index : from + a.step;
        if (!list || list !== this.approved) return 'Next and Previous work only inside a song or passage you sent and the Director allowed.';
        if (to < 0 || to >= s.slides.length) return a.type === 'nav' && a.step > 0 ? 'This is the last slide.' : 'There is no such slide.';
        return {
          summary: `${a.type === 'goto' ? 'Go to' : a.step > 0 ? 'Next' : 'Previous'}: slide ${to + 1} of ${s.slides.length}`,
          lines: s.slides[to].lines,
          run: async () => {
            if (signature(state()) !== list || state().liveIndex !== from) return null;
            this.dispatch({ type: 'TAKE_LIVE', index: to });
            return async () => {
              if (signature(state()) !== list || state().liveIndex !== to) return false;
              this.dispatch({ type: 'TAKE_LIVE', index: from });
              return true;
            };
          },
        };
      }
      case 'addSong':
        return {
          summary: `Add song: ${a.title}${a.artist ? ` — ${a.artist}` : ''}`,
          lines: a.text.split('\n'),
          run: async () => ((await this.deps.lookup({ kind: 'addSong', title: a.title, artist: a.artist, text: a.text })) ? async () => false : null),
        };
      case 'split':
        return {
          summary: a.on ? 'Split screen for the camera (goes to Preview in Studio Mode)' : 'Camera full screen (goes to Preview in Studio Mode)',
          lines: [],
          run: async () => ((await this.deps.lookup({ kind: 'split', on: a.on })) ? async () => false : null),
        };
      case 'newLower':
        return {
          summary: `New lower third to save (not shown): ${a.name}`,
          lines: [a.title, a.sub].filter(Boolean),
          run: async () => ((await this.deps.tv.create(a.from, a.name, a.title, a.sub)) ? async () => false : null),
        };
      case 'ticker':
        return {
          summary: a.text ? 'Scrolling message' : 'Hide scrolling message',
          lines: a.text ? [a.text] : [],
          run: async () => {
            const { tickerText, tickerPos } = state().overlays;
            this.dispatch({ type: 'APP_TICKER', text: a.text, pos: 'bottom' });
            return async () => {
              if (state().overlays.tickerText !== a.text) return false;
              this.dispatch({ type: 'APP_TICKER', text: tickerText, pos: tickerPos });
              return true;
            };
          },
        };
      case 'countdown':
        return {
          summary: a.minutes ? `Countdown: ${a.minutes} minutes` : 'Stop countdown',
          lines: [],
          run: async () => {
            const before = state().overlays.countdownEndMs;
            const end = a.minutes ? Date.now() + a.minutes * 60_000 : 0;
            this.dispatch({ type: 'APP_COUNTDOWN', endMs: end });
            return async () => {
              if (state().overlays.countdownEndMs !== end) return false;
              this.dispatch({ type: 'APP_COUNTDOWN', endMs: before });
              return true;
            };
          },
        };
      case 'logo':
        return {
          summary: a.on ? 'Show corner logo' : 'Hide corner logo',
          lines: [],
          run: async () => {
            const before = state().overlays.logoCorner;
            this.dispatch({ type: 'APP_LOGO', logoCorner: a.on });
            return async () => {
              if (state().overlays.logoCorner !== a.on) return false;
              this.dispatch({ type: 'APP_LOGO', logoCorner: before });
              return true;
            };
          },
        };
      case 'lower': {
        const preset = (await this.deps.tv.presets()).find((p) => p.id === a.preset);
        if (!preset) return 'That lower third no longer exists.';
        return {
          summary: `Lower third: ${preset.name}`,
          lines: [a.title, a.sub].filter(Boolean),
          run: async () => {
            await this.deps.tv.show(a.preset, a.title, a.sub);
            this.last = onScreen(state());
            return async () => (await this.deps.tv.hide(), true);
          },
        };
      }
      case 'background': {
        const list = (await this.deps.lookup({ kind: 'backgrounds' })) as { id: string; name: string }[] | null;
        const found = list?.find((b) => b.id === a.id);
        if (!found) return 'That background is not available.';
        return {
          summary: `Background: ${found.name}`,
          lines: [],
          run: async () => {
            const before = { screen: state().screen.bgId, stream: state().stream.bgId };
            this.dispatch({ type: 'SET_CHANNEL_BG', target: 'both', bgId: a.id });
            return async () => {
              if (state().screen.bgId !== a.id || state().stream.bgId !== a.id) return false;
              this.dispatch({ type: 'SET_CHANNEL_BG', target: 'screen', bgId: before.screen });
              this.dispatch({ type: 'SET_CHANNEL_BG', target: 'stream', bgId: before.stream });
              return true;
            };
          },
        };
      }
      case 'camera': {
        const cams = (await this.deps.lookup({ kind: 'cameras' })) as TeamCamera[] | null;
        const cam = cams?.find((c) => c.slot === a.slot);
        if (!cam?.ready) return 'That camera is not connected.';
        const frame = { zoom: a.zoom, x: a.x, y: a.y };
        return {
          summary: `Camera: ${cam.name}, zoom ${a.zoom.toFixed(1)}, ${a.x < 0 ? 'left' : a.x > 0 ? 'right' : 'centre'}${a.y < 0 ? ' up' : a.y > 0 ? ' down' : ''}`,
          lines: [],
          run: async () => {
            const before = (await this.deps.lookup({ kind: 'camera', slot: a.slot, frame })) as CameraBefore | null;
            if (!before) return null;
            return async () => (await this.deps.lookup({ kind: 'cameraUndo', slot: a.slot, frame, before })) === true;
          },
        };
      }
      case 'lowerHide':
        return { summary: 'Hide lower third', lines: [], run: async () => (await this.deps.tv.hide(), async () => false) };
    }
  }

  /** Helper requests. The token names the person; the role decides what is allowed. */
  async api(method: string, path: string, token: string | null, body: Record<string, unknown>, ip: string): Promise<Reply> {
    const no = (status: number, error: string): Reply => ({ status, body: { error } });
    if (method === 'POST' && path === '/api/team/join') {
      const h = this.hub.join(ip, body.name, body.pin);
      if (h === 'wait') return no(429, 'Too many wrong PINs. Wait a minute.');
      if (h === 'pin') return no(403, 'Wrong PIN.');
      if (h === 'full') return no(403, 'Too many helpers are connected.');
      return { status: 200, body: { token: h.token } };
    }
    const h = this.hub.byToken(token);
    if (!h) return no(401, 'Please join again.');
    if (method === 'GET' && path === '/api/team/state') return { status: 200, body: await this.helperView(h) };
    if (method === 'POST' && path === '/api/team/search') {
      if (h.role !== 'words' || h.locked || this.hub.paused) return no(403, 'Not allowed now.');
      return { status: 200, body: { songs: await this.deps.lookup({ kind: 'search', text: String(body.text ?? '').slice(0, 80) }) } };
    }
    if (method === 'POST' && path === '/api/team/act') {
      const action = parseAction(body);
      if (!action) return no(400, 'Not allowed.');
      const item = await this.hub.submit(h, action, () => this.prepare(action));
      return typeof item === 'string' ? no(403, item) : { status: 200, body: { status: item.status } };
    }
    return no(404, 'not-found');
  }

  private async helperView(h: Helper): Promise<unknown> {
    this.hub.expire();
    const s = this.deps.store.getState();
    return {
      church: this.deps.church(),
      name: h.name,
      role: h.role,
      paused: this.hub.paused,
      locked: h.locked,
      direct: h.direct,
      navDirect: h.navDirect,
      live: s.slides[s.liveIndex]?.lines ?? [],
      next: s.slides[s.liveIndex + 1]?.lines ?? [],
      canNav: !!s.slides.length && signature(s) === this.approved,
      // Only a song or passage the helper was allowed to put up can be jumped around in.
      slides: h.role === 'words' && signature(s) === this.approved ? s.slides.map((x) => x.lines.join(' / ')) : [],
      liveIndex: s.liveIndex,
      ticker: s.overlays.tickerText,
      countdownOn: s.overlays.countdownEndMs > Date.now(),
      logo: s.overlays.logoCorner,
      items: this.hub.items.filter((i) => i.helper === h.id).slice(-5).reverse().map((i) => ({ summary: i.summary, status: i.status })),
      ...(await this.choices(h.role)),
    };
  }

  /** Only what this role needs. */
  private async choices(role: Helper['role']): Promise<Record<string, unknown>> {
    if (role === 'words') return { books: BIBLE_BOOKS.map((b) => ({ id: b.id, name: b.name })) };
    if (role === 'graphics') return { presets: (await this.deps.tv.presets()).map((p) => ({ id: p.id, name: p.name, picture: p.picture ?? '' })) };
    if (role === 'backgrounds') return { backgrounds: (await this.deps.lookup({ kind: 'backgrounds' })) ?? [] };
    return { cameras: (await this.deps.lookup({ kind: 'cameras' })) ?? [] };
  }

  view(): TeamView {
    this.hub.expire();
    const now = Date.now();
    return {
      address: this.deps.address(),
      pins: { ...this.hub.pins },
      paused: this.hub.paused,
      helpers: [...this.hub.helpers.values()].map((h) => ({ id: h.id, name: h.name, role: h.role, locked: h.locked, direct: h.direct, navDirect: h.navDirect, online: now - h.seen < 5000 })),
      items: this.hub.items.slice(-20).map((i) => ({ id: i.id, name: i.name, summary: i.summary, lines: i.lines, status: i.status, canUndo: !!i.undo && !['lowerHide', 'addSong', 'split', 'newLower'].includes(i.kind) })),
    };
  }

  /** The Director's panel (this computer only). */
  async control(c: TeamControl): Promise<TeamView> {
    const h = 'helper' in c ? this.hub.helpers.get(c.helper) : undefined;
    if (c.action === 'approve') await this.hub.approve(c.item);
    else if (c.action === 'reject') this.hub.reject(c.item);
    else if (c.action === 'undo') await this.hub.undo(c.item);
    else if (c.action === 'pause') this.hub.paused = c.on;
    else if (c.action === 'askAll') this.hub.requireApprovalForAll();
    else if (c.action === 'newPin' && ROLES.includes(c.role)) this.hub.changePin(c.role);
    else if (c.action === 'disconnect') this.hub.disconnect(c.helper);
    else if (c.action === 'lock' && h) h.locked = c.on;
    else if (c.action === 'direct' && h) h.direct = c.on;
    else if (c.action === 'navDirect' && h) h.navDirect = c.on;
    return this.view();
  }
}
