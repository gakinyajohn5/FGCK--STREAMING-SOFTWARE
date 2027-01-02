import { CHURCH_PROFILE } from '../../../config/churchProfile';
/**
 * Owns the phone remote for the app: starts and stops the LAN server, keeps the PIN, tells the
 * operator window (CH.remoteInfo) and opens the singers' stage window. No Electron imports here;
 * index.ts passes the few things it needs.
 */
import type { RemoteControl, RemoteInfo } from '../../shared/ipc';
import { lanAddresses, type LanAddress } from './lan';
import { RemoteServer, type RemoteStore } from './server';

export interface RemotePrefs {
  enabled: boolean;
}

export interface RemoteServiceDeps {
  store: RemoteStore;
  church: string;
  asset: (name: string) => Buffer | null;
  log: (message: string) => void;
  loadPrefs: () => unknown;
  savePrefs: (prefs: RemotePrefs) => void;
  pushInfo: (info: RemoteInfo) => void;
  /** Opens the stage window on this computer showing `url`. */
  openStageWindow: (url: string, displayId?: number) => void;
  closeStageWindow: () => void;
  openPreacherWindow?: (url: string) => void;
  team?: import('./server').RemoteServerOptions['team'];
  isStageWindowOpen: () => boolean;
  lan?: () => LanAddress[];
  preferredPort?: number;
  /** FGCK_REMOTE=0 keeps it off for this run without changing the saved choice. */
  forceOff?: boolean;
}

export const REMOTE_DEFAULT_PORT = 8787;

export function parseRemoteControl(raw: unknown): RemoteControl | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  switch (r.action) {
    case 'status':
    case 'start':
    case 'stop':
    case 'newPin':
    case 'closeStage':
    case 'preacherStop':
    case 'openPreacher':
      return { action: r.action };
    case 'preacherStart':
      return typeof r.minutes === 'number' && r.minutes > 0 && r.minutes <= 600 ? { action: 'preacherStart', minutes: r.minutes } : null;
    case 'preacherNote':
      return typeof r.note === 'string' ? { action: 'preacherNote', note: r.note.slice(0, 120) } : null;
    case 'openStage':
      return typeof r.displayId === 'number' && Number.isFinite(r.displayId)
        ? { action: 'openStage', displayId: r.displayId }
        : { action: 'openStage' };
    default:
      return null;
  }
}

export class RemoteService {
  private server: RemoteServer | null = null;
  private enabled = true;
  private error: string | null = null;
  private lastSent = '';
  private preacher = { endMs: 0, note: '' };
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: RemoteServiceDeps) {}

  async init(): Promise<void> {
    const saved = this.deps.loadPrefs();
    this.enabled = !(typeof saved === 'object' && saved !== null && (saved as { enabled?: unknown }).enabled === false);
    // Phones may join the Wi-Fi after the app started: refresh the address now and then.
    this.timer = setInterval(() => this.pushInfo(), 10_000);
    this.timer.unref?.();
    if (this.enabled && !this.deps.forceOff) await this.start();
    else this.pushInfo();
  }

  private address(): string | null {
    return (this.deps.lan ?? lanAddresses)()[0]?.address ?? null;
  }

  info(): RemoteInfo {
    const server = this.server;
    const running = !!server?.running;
    const lan = running ? this.address() : null;
    const host = lan ?? '127.0.0.1';
    const base = running && server ? `http://${host}:${server.port}` : null;
    return {
      running,
      url: base ? `${base}/remote` : null,
      pin: running && server ? server.getPin() : null,
      stageUrl: base ? `${base}/stage` : null,
      enabled: this.enabled,
      preacher: { ...this.preacher },
      preacherUrl: base && server ? `${base}/preacher#view=${server.getViewToken()}` : null,
      clients: running && server ? server.clientCount() : 0,
      stageOpen: this.deps.isStageWindowOpen(),
      error: this.error ?? (running && !lan ? 'No Wi-Fi or network address found yet: phones cannot reach this computer.' : null),
    };
  }

  pushInfo(force = true): void {
    const info = this.info();
    const text = JSON.stringify(info);
    if (!force && text === this.lastSent) return;
    this.lastSent = text;
    this.deps.pushInfo(info);
  }

  private async start(): Promise<void> {
    if (this.server?.running) return;
    this.error = null;
    const server = new RemoteServer({
      store: this.deps.store,
      preacher: () => this.preacher,
      team: this.deps.team,
      brand: () => ({ name: CHURCH_PROFILE.churchName, logo: CHURCH_PROFILE.logo ?? '' }),
      church: this.deps.church,
      asset: this.deps.asset,
      port: this.deps.preferredPort ?? REMOTE_DEFAULT_PORT,
      log: this.deps.log,
      onChange: () => this.pushInfo(false),
    });
    try {
      await server.start();
      this.server = server;
      this.deps.log(`Phone remote is on (port ${server.port})`);
    } catch (error) {
      this.server = null;
      this.error = 'The phone remote could not start. Another program may be blocking the network port.';
      this.deps.log(`Phone remote could not start: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
    this.pushInfo();
  }

  private async stop(): Promise<void> {
    this.deps.closeStageWindow();
    const server = this.server;
    this.server = null;
    if (server) await server.stop();
    this.deps.log('Phone remote is off');
    this.pushInfo();
  }

  async control(control: RemoteControl): Promise<RemoteInfo> {
    switch (control.action) {
      case 'start':
        this.enabled = true;
        this.deps.savePrefs({ enabled: true });
        await this.start();
        break;
      case 'stop':
        this.enabled = false;
        this.deps.savePrefs({ enabled: false });
        await this.stop();
        break;
      case 'newPin':
        if (this.server?.running) {
          this.server.newPin();
          this.deps.log('Phone remote PIN was changed');
        }
        break;
      case 'preacherStart':
        this.preacher = { ...this.preacher, endMs: Date.now() + control.minutes * 60_000 };
        break;
      case 'preacherStop':
        this.preacher = { endMs: 0, note: '' };
        break;
      case 'preacherNote':
        this.preacher = { ...this.preacher, note: control.note };
        break;
      case 'openPreacher': {
        if (!this.server?.running) await this.start();
        const s = this.server;
        if (s?.running) this.deps.openPreacherWindow?.(`http://127.0.0.1:${s.port}/preacher#view=${s.getViewToken()}`);
        break;
      }
      case 'openStage': {
        if (!this.server?.running) await this.start(); // the stage window reads from the same server
        const s = this.server;
        if (s?.running) this.deps.openStageWindow(`http://127.0.0.1:${s.port}/stage#view=${s.getViewToken()}`, control.displayId);
        break;
      }
      case 'closeStage':
        this.deps.closeStageWindow();
        break;
      default:
        break;
    }
    this.pushInfo();
    return this.info();
  }

  /** Called by index.ts when the stage window opens or closes. */
  stageWindowChanged(): void {
    this.pushInfo(false);
  }

  async dispose(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.deps.closeStageWindow();
    const server = this.server;
    this.server = null;
    if (server) await server.stop().catch(() => undefined);
  }
}
