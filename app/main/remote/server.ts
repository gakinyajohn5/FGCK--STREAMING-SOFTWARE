/**
 * LAN server for the phone remote and the singers' stage display.
 *
 * Plain Node http (no extra packages), works offline on the church Wi-Fi.
 * - Pages are served without a PIN (they hold no data). Everything under /api needs the PIN.
 * - The PIN is checked on EVERY request, also from this computer. It is compared in constant time.
 * - Wrong PINs are counted per address: 5 in a minute locks that address for a minute (even for the
 *   right PIN). Too many wrong PINs from anywhere changes the PIN by itself.
 * - The only things a phone can do are the eight commands in app/shared/remote.ts.
 * - Never logs the PIN, the view token or request bodies.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http';
import type { AddressInfo } from 'net';
import type { StudioState } from '../../../types';
import type { AnyEvent } from '../../shared/appEvents';
import {
  REMOTE_HEADER_PIN,
  REMOTE_HEADER_VIEW,
  buildRemoteView,
  commandToEvents,
  parseRemoteCommand,
  type RemoteView,
  type RemoteViewCore,
} from '../../shared/remote';

export interface RemoteStore {
  getState(): StudioState;
  dispatch(event: AnyEvent): void;
  subscribe(listener: () => void): () => void;
}

export interface RemoteLimits {
  /** Wrong PINs per address before it is locked. */
  failuresBeforeLock: number;
  failureWindowMs: number;
  lockMs: number;
  /** Wrong PINs from everywhere (in globalWindowMs) before the PIN changes by itself. */
  globalFailuresBeforeNewPin: number;
  globalWindowMs: number;
  commandBurst: number;
  commandsPerSecond: number;
  pollBurst: number;
  pollsPerSecond: number;
  pageBurst: number;
  pagesPerSecond: number;
  maxWaitersPerAddress: number;
  maxWaiters: number;
  maxWaitSeconds: number;
}

export const DEFAULT_LIMITS: RemoteLimits = {
  failuresBeforeLock: 5,
  failureWindowMs: 60_000,
  lockMs: 60_000,
  globalFailuresBeforeNewPin: 30,
  globalWindowMs: 600_000,
  commandBurst: 6,
  commandsPerSecond: 3,
  pollBurst: 30,
  pollsPerSecond: 10,
  pageBurst: 30,
  pagesPerSecond: 10,
  maxWaitersPerAddress: 4,
  maxWaiters: 60,
  maxWaitSeconds: 25,
};

export interface RemoteServerOptions {
  store: RemoteStore;
  church: string;
  /** Team helper requests (their own PINs and sessions; see app/main/team). */
  team?: (method: string, path: string, token: string | null, body: Record<string, unknown>, ip: string) => Promise<{ status: number; body: unknown }>;
  /** Church name and logo for the phone page, read on each request so setup changes show. */
  brand?: () => { name: string; logo: string };
  /** Returns a built page file by name (for example "remote/remote.html"), or null. */
  asset: (name: string) => Buffer | null;
  /** Port to try first; if it is busy any free port is used. 0 = any free port. */
  port?: number;
  host?: string;
  limits?: Partial<RemoteLimits>;
  now?: () => number;
  newPin?: () => string;
  log?: (message: string) => void;
  /** Called when something the operator sees changed (PIN, port, helpers connected). */
  onChange?: () => void;
  /** The private preacher's timer; readable only with the view token. */
  preacher?: () => { endMs: number; note: string };
}

const MAX_BODY = 512;
const CLIENT_SEEN_MS = 20_000;
const ROUTES: Record<string, { asset: string; type: string; html?: boolean }> = {
  '/remote': { asset: 'remote/remote.html', type: 'text/html; charset=utf-8', html: true },
  '/remote.js': { asset: 'remote/remote.js', type: 'text/javascript; charset=utf-8' },
  '/remote.css': { asset: 'remote/remote.css', type: 'text/css; charset=utf-8' },
  '/stage': { asset: 'stage/stage.html', type: 'text/html; charset=utf-8', html: true },
  '/stage.js': { asset: 'stage/stage.js', type: 'text/javascript; charset=utf-8' },
  '/preacher': { asset: 'preacher/preacher.html', type: 'text/html; charset=utf-8', html: true },
  '/preacher.js': { asset: 'preacher/preacher.js', type: 'text/javascript; charset=utf-8' },
  '/preacher.css': { asset: 'preacher/preacher.css', type: 'text/css; charset=utf-8' },
  '/team': { asset: 'team/team.html', type: 'text/html; charset=utf-8', html: true },
  '/team.js': { asset: 'team/team.js', type: 'text/javascript; charset=utf-8' },
  '/team.css': { asset: 'team/team.css', type: 'text/css; charset=utf-8' },
  '/stage.css': { asset: 'stage/stage.css', type: 'text/css; charset=utf-8' },
};
const PAGE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const HOST_OK = /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|\[::1\])(?::\d{1,5})?$/i;

class Bucket {
  private tokens: number;
  private last: number;
  constructor(private readonly burst: number, private readonly perSecond: number, now: number) {
    this.tokens = burst;
    this.last = now;
  }
  take(now: number): boolean {
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.perSecond);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

interface Waiter {
  res: ServerResponse;
  ip: string;
  since: number;
  timer: ReturnType<typeof setTimeout>;
}

function sha(s: string): Buffer {
  return createHash('sha256').update(s).digest();
}
function same(a: string, b: string): boolean {
  return timingSafeEqual(sha(a), sha(b));
}
function cleanIp(raw: string | undefined): string {
  const ip = raw ?? 'unknown';
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}
function header(req: IncomingMessage, name: string): string | null {
  const v = req.headers[name];
  return typeof v === 'string' ? v : null;
}

export function randomPin(): string {
  return String(randomInt(0, 10_000)).padStart(4, '0');
}

export class RemoteServer {
  private readonly limits: RemoteLimits;
  private readonly now: () => number;
  private readonly makePin: () => string;
  private readonly log: (m: string) => void;
  private server: Server | null = null;
  private unsubscribe: (() => void) | null = null;
  private pin: string;
  private readonly viewToken = randomBytes(24).toString('hex');
  private portNumber = 0;
  private core: RemoteViewCore;
  private coreJson: string;
  private version = 1;
  private readonly tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  private readonly waiters = new Set<Waiter>();
  private readonly fails = new Map<string, number[]>();
  private readonly locked = new Map<string, number>();
  private readonly globalFails: number[] = [];
  private readonly seen = new Map<string, number>();
  private readonly cmdBuckets = new Map<string, Bucket>();
  private readonly pollBuckets = new Map<string, Bucket>();
  private readonly pageBuckets = new Map<string, Bucket>();
  private sweep: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly opts: RemoteServerOptions) {
    this.limits = { ...DEFAULT_LIMITS, ...opts.limits };
    this.now = opts.now ?? Date.now;
    this.makePin = opts.newPin ?? randomPin;
    this.log = opts.log ?? (() => undefined);
    this.pin = this.makePin();
    this.core = buildRemoteView(opts.store.getState(), opts.church);
    this.coreJson = JSON.stringify(this.core);
  }

  // ------------------------------------------------------------------ public

  get port(): number {
    return this.portNumber;
  }
  get running(): boolean {
    return this.server !== null;
  }
  getPin(): string {
    return this.pin;
  }
  /** Read-only token for the stage window on this computer (cannot send commands). */
  getViewToken(): string {
    return this.viewToken;
  }
  /** Phones and tablets that used the PIN lately. */
  clientCount(): number {
    const cutoff = this.now() - CLIENT_SEEN_MS;
    let n = 0;
    for (const t of this.seen.values()) if (t >= cutoff) n++;
    return n;
  }

  newPin(): string {
    let next = this.makePin();
    for (let i = 0; i < 5 && next === this.pin; i++) next = this.makePin();
    this.pin = next;
    this.seen.clear();
    this.opts.onChange?.();
    return next;
  }

  async start(): Promise<number> {
    if (this.server) return this.portNumber;
    const host = this.opts.host ?? '0.0.0.0';
    const attempt = (port: number): Promise<Server> =>
      new Promise((resolve, reject) => {
        const s = createServer((req, res) => this.handle(req, res));
        s.headersTimeout = 10_000;
        s.requestTimeout = 15_000;
        s.keepAliveTimeout = 5_000;
        s.maxHeadersCount = 40;
        s.maxConnections = 120;
        s.on('clientError', (_e, socket) => socket.destroy());
        s.once('error', reject);
        s.listen(port, host, () => {
          s.removeAllListeners('error');
          s.on('error', () => undefined);
          resolve(s);
        });
      });
    const wanted = this.opts.port ?? 0;
    let server: Server;
    try {
      server = await attempt(wanted);
    } catch (error) {
      if (wanted === 0 || (error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      server = await attempt(0); // preferred port is busy: take any free one
    }
    this.server = server;
    this.portNumber = (server.address() as AddressInfo).port;
    this.unsubscribe = this.opts.store.subscribe(() => this.refresh());
    this.sweep = setInterval(() => this.cleanup(), 30_000);
    this.sweep.unref?.();
    this.refresh();
    this.opts.onChange?.();
    return this.portNumber;
  }

  async stop(): Promise<void> {
    const server = this.server;
    if (!server) return;
    this.server = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.sweep) clearInterval(this.sweep);
    this.sweep = null;
    for (const w of [...this.waiters]) {
      clearTimeout(w.timer);
      w.res.destroy();
    }
    this.waiters.clear();
    this.seen.clear();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    this.portNumber = 0;
    this.opts.onChange?.();
  }

  // ------------------------------------------------------------------ state

  private refresh(): void {
    const core = buildRemoteView(this.opts.store.getState(), this.opts.church);
    const json = JSON.stringify(core);
    if (json === this.coreJson) return;
    this.core = core;
    this.coreJson = json;
    this.version += 1;
    for (const w of [...this.waiters]) {
      if (w.since !== this.version) this.release(w, false);
    }
  }

  private fullView(): RemoteView {
    return { ...this.core, v: this.version, serverNow: this.now(), tz: this.tz };
  }

  private release(w: Waiter, timedOut: boolean): void {
    clearTimeout(w.timer);
    this.waiters.delete(w);
    if (w.res.writableEnded || w.res.destroyed) return;
    if (timedOut) this.json(w.res, 200, { v: this.version, unchanged: true, serverNow: this.now(), tz: this.tz });
    else this.json(w.res, 200, this.fullView());
  }

  private cleanup(): void {
    const t = this.now();
    for (const [ip, until] of this.locked) if (until <= t) this.locked.delete(ip);
    for (const [ip, list] of this.fails) {
      const kept = list.filter((x) => x > t - this.limits.failureWindowMs);
      if (kept.length) this.fails.set(ip, kept);
      else this.fails.delete(ip);
    }
    for (const [ip, last] of this.seen) if (last < t - 10 * CLIENT_SEEN_MS) this.seen.delete(ip);
    if (this.cmdBuckets.size > 500) this.cmdBuckets.clear();
    if (this.pollBuckets.size > 500) this.pollBuckets.clear();
    if (this.pageBuckets.size > 500) this.pageBuckets.clear();
  }

  // ------------------------------------------------------------------ replies

  private base(res: ServerResponse, type: string): void {
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    // No CORS headers on purpose: pages from other sites cannot call this server.
  }

  private json(res: ServerResponse, code: number, body: unknown, extra: Record<string, string> = {}): void {
    if (res.headersSent) return;
    const data = Buffer.from(JSON.stringify(body));
    this.base(res, 'application/json; charset=utf-8');
    for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
    res.statusCode = code;
    res.setHeader('Content-Length', data.length);
    res.end(data);
  }

  private plain(res: ServerResponse, code: number, text: string): void {
    if (res.headersSent) return;
    this.base(res, 'text/plain; charset=utf-8');
    res.statusCode = code;
    res.end(text);
  }

  // ------------------------------------------------------------------ guards

  private bucket(map: Map<string, Bucket>, ip: string, burst: number, per: number): Bucket {
    let b = map.get(ip);
    if (!b) {
      b = new Bucket(burst, per, this.now());
      map.set(ip, b);
    }
    return b;
  }

  private isLocked(ip: string): number {
    const until = this.locked.get(ip);
    if (until === undefined) return 0;
    if (until <= this.now()) {
      this.locked.delete(ip);
      return 0;
    }
    return until - this.now();
  }

  private recordFailure(ip: string): void {
    const t = this.now();
    const list = (this.fails.get(ip) ?? []).filter((x) => x > t - this.limits.failureWindowMs);
    list.push(t);
    this.fails.set(ip, list);
    if (list.length >= this.limits.failuresBeforeLock) {
      this.locked.set(ip, t + this.limits.lockMs);
      this.fails.delete(ip);
      this.log('Remote: an address was locked for a minute after wrong PINs');
    }
    this.globalFails.push(t);
    while (this.globalFails.length && this.globalFails[0] <= t - this.limits.globalWindowMs) this.globalFails.shift();
    if (this.globalFails.length >= this.limits.globalFailuresBeforeNewPin) {
      this.globalFails.length = 0;
      this.log('Remote: too many wrong PINs, the PIN was changed. Open Settings > Stream to see the new one.');
      this.newPin();
    }
  }

  /** 'pin' = may read and send commands; 'view' = may only read; otherwise a reply was already sent. */
  private authenticate(req: IncomingMessage, res: ServerResponse, ip: string): 'pin' | 'view' | null {
    const wait = this.isLocked(ip);
    if (wait > 0) {
      this.json(res, 429, { error: 'locked', retryAfterSeconds: Math.ceil(wait / 1000) }, { 'Retry-After': String(Math.ceil(wait / 1000)) });
      return null;
    }
    const pin = header(req, REMOTE_HEADER_PIN);
    const view = header(req, REMOTE_HEADER_VIEW);
    if (pin === null && view === null) {
      this.json(res, 401, { error: 'pin' });
      return null;
    }
    if (pin !== null && same(pin, this.pin)) {
      this.seen.set(ip, this.now());
      return 'pin';
    }
    if (pin === null && view !== null && same(view, this.viewToken)) return 'view';
    this.recordFailure(ip);
    this.json(res, 403, { error: 'pin' });
    return null;
  }

  // ------------------------------------------------------------------ routing

  private handle(req: IncomingMessage, res: ServerResponse): void {
    try {
      this.route(req, res);
    } catch {
      this.plain(res, 500, 'Error');
    }
  }

  private route(req: IncomingMessage, res: ServerResponse): void {
    const ip = cleanIp(req.socket.remoteAddress);
    if (!HOST_OK.test(req.headers.host ?? '')) return this.plain(res, 400, 'Bad host');
    const method = req.method ?? 'GET';
    if (method !== 'GET' && method !== 'POST' && method !== 'HEAD') return this.plain(res, 405, 'Not allowed');
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://studio.local');
    } catch {
      return this.plain(res, 400, 'Bad request');
    }
    const path = url.pathname;

    if (path === '/api/state' && method === 'GET') return this.apiState(req, res, ip, url);
    if (path === '/api/cmd' && method === 'POST') return this.apiCommand(req, res, ip);
    if (path.startsWith('/api/team/')) return this.apiTeam(req, res, ip, method, path);
    // Open before the PIN on purpose: only the church's name and logo.
    if (path === '/api/brand' && method === 'GET') {
      if (!this.bucket(this.pollBuckets, ip, this.limits.pollBurst, this.limits.pollsPerSecond).take(this.now())) return this.json(res, 429, { error: 'slow' });
      return this.json(res, 200, this.opts.brand?.() ?? { name: this.opts.church, logo: '' });
    }
    if (path === '/api/preacher' && method === 'GET') {
      if (!this.bucket(this.pollBuckets, ip, this.limits.pollBurst, this.limits.pollsPerSecond).take(this.now())) return this.json(res, 429, { error: 'slow' });
      const who = this.authenticate(req, res, ip);
      if (!who) return;
      if (who !== 'view') return this.json(res, 403, { error: 'view-only' }); // the phone PIN is not enough
      return this.json(res, 200, { ...(this.opts.preacher?.() ?? { endMs: 0, note: '' }), serverNow: this.now() });
    }
    if (path.startsWith('/api/')) return this.json(res, 404, { error: 'not-found' });

    if (method === 'POST') return this.plain(res, 405, 'Not allowed');
    if (path === '/') {
      res.statusCode = 302;
      res.setHeader('Location', '/remote');
      res.end();
      return;
    }
    const page = ROUTES[path];
    if (!page) return this.plain(res, 404, 'Not found');
    if (!this.bucket(this.pageBuckets, ip, this.limits.pageBurst, this.limits.pagesPerSecond).take(this.now())) {
      return this.json(res, 429, { error: 'slow-down' }, { 'Retry-After': '2' });
    }
    const data = this.opts.asset(page.asset);
    if (!data) return this.plain(res, 404, 'Page missing: run the build');
    this.base(res, page.type);
    if (page.html) res.setHeader('Content-Security-Policy', PAGE_CSP);
    res.statusCode = 200;
    res.setHeader('Content-Length', data.length);
    res.end(method === 'HEAD' ? undefined : data);
  }

  private apiState(req: IncomingMessage, res: ServerResponse, ip: string, url: URL): void {
    const who = this.authenticate(req, res, ip);
    if (!who) return;
    if (!this.bucket(this.pollBuckets, ip, this.limits.pollBurst, this.limits.pollsPerSecond).take(this.now())) {
      return this.json(res, 429, { error: 'slow-down' }, { 'Retry-After': '1' });
    }
    const since = Number(url.searchParams.get('since'));
    const waitSeconds = Math.max(0, Math.min(this.limits.maxWaitSeconds, Number(url.searchParams.get('wait')) || 0));
    if (!(waitSeconds > 0) || !Number.isFinite(since) || since !== this.version) return this.json(res, 200, this.fullView());

    let mine = 0;
    for (const w of this.waiters) if (w.ip === ip) mine++;
    if (mine >= this.limits.maxWaitersPerAddress || this.waiters.size >= this.limits.maxWaiters) {
      return this.json(res, 429, { error: 'slow-down' }, { 'Retry-After': '2' });
    }
    const waiter: Waiter = { res, ip, since, timer: setTimeout(() => this.release(waiter, true), waitSeconds * 1000) };
    this.waiters.add(waiter);
    res.on('close', () => {
      clearTimeout(waiter.timer);
      this.waiters.delete(waiter);
    });
  }

  private apiTeam(req: IncomingMessage, res: ServerResponse, ip: string, method: string, path: string): void {
    if (!this.opts.team) return this.json(res, 404, { error: 'not-found' });
    if (!this.bucket(this.pollBuckets, ip, this.limits.pollBurst, this.limits.pollsPerSecond).take(this.now())) return this.json(res, 429, { error: 'Slow down.' });
    // JSON only: another web page cannot send this without the browser asking first.
    if (method === 'POST' && !(header(req, 'content-type') ?? '').toLowerCase().startsWith('application/json')) return this.json(res, 415, { error: 'json-only' });
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      // Song words from a helper need more room than a command.
      if (size > (path === '/api/team/act' ? 16_000 : MAX_BODY)) return void req.destroy();
      chunks.push(chunk);
    });
    req.on('end', () => {
      let body: unknown;
      try {
        body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      } catch {
        return this.json(res, 400, { error: 'bad-request' });
      }
      const safe = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
      this.opts.team!(method, path, header(req, 'x-team'), safe, ip).then(
        (r) => this.json(res, r.status, r.body),
        () => this.json(res, 500, { error: 'The main computer could not do that.' }),
      );
    });
  }

  private apiCommand(req: IncomingMessage, res: ServerResponse, ip: string): void {
    const who = this.authenticate(req, res, ip);
    if (!who) return;
    if (who !== 'pin') return this.json(res, 403, { error: 'pin' }); // the stage token cannot send commands
    if (!this.bucket(this.cmdBuckets, ip, this.limits.commandBurst, this.limits.commandsPerSecond).take(this.now())) {
      return this.json(res, 429, { error: 'slow-down' }, { 'Retry-After': '1' });
    }
    if (!(header(req, 'content-type') ?? '').toLowerCase().startsWith('application/json')) {
      return this.json(res, 415, { error: 'json-only' });
    }
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > MAX_BODY) return this.json(res, 413, { error: 'too-big' });
    const chunks: Buffer[] = [];
    let size = 0;
    let dead = false;
    req.on('data', (chunk: Buffer) => {
      if (dead) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        dead = true;
        this.json(res, 413, { error: 'too-big' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (dead) return;
      let raw: unknown = null;
      try {
        raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return this.json(res, 400, { error: 'bad-command' });
      }
      const command = parseRemoteCommand(raw);
      if (!command) return this.json(res, 400, { error: 'bad-command' });
      const events = commandToEvents(command, this.opts.store.getState());
      if (events === null) return this.json(res, 400, { error: 'range' });
      for (const event of events) this.opts.store.dispatch(event);
      this.refresh();
      this.json(res, 200, { ok: true, applied: events.length > 0, state: this.fullView() });
    });
  }
}
