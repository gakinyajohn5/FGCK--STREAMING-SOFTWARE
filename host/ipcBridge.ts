import type { OutputChannelState, SlideItem, StudioEvent, StudioState } from '../types';
import type { Destination } from './destinations';
import type { RecordingConfig, RunnerStatus, StreamConfig, StreamRunner } from './streamRunner';

export type OutputName = 'stream' | 'screen';
export type PeerRole = 'operator' | OutputName;

export type OperatorCommand =
  | { type: 'operator:ready' }
  | { type: 'studio:dispatch'; event: StudioEvent }
  | { type: 'stream:start'; destinations: Destination[] }
  | { type: 'stream:stop' }
  | { type: 'recording:start' }
  | { type: 'recording:stop' };

export type OutputCommand = { type: 'output:ready' };
export type IpcCommand = OperatorCommand | OutputCommand;

export interface OutputFrame {
  output: OutputName;
  songTitle: string;
  slide: SlideItem | null;
  channel: OutputChannelState;
  overlays: StudioState['overlays'];
}

export type IpcEvent =
  | { type: 'studio:state'; state: StudioState }
  | { type: 'output:frame'; frame: OutputFrame }
  | { type: 'runner:status'; status: RunnerStatus }
  | { type: 'command:error'; command: IpcCommand['type']; message: string };

/** Transport-neutral: wrap an Electron WebContents, MessagePort or test double. */
export interface IpcPeer {
  role: PeerRole;
  send(event: IpcEvent): void;
  onMessage(listener: (message: unknown) => void): () => void;
}

export interface StudioStore {
  getState(): StudioState;
  dispatch(event: StudioEvent): void;
  subscribe(listener: () => void): () => void;
}

/** Host-owned settings, so the UI cannot inject encoder arguments or paths. */
export interface HostMediaConfig {
  streamInputArgs: StreamConfig['inputArgs'];
  relayPorts: StreamConfig['relayPorts'];
  recording: RecordingConfig;
}

export function toOutputFrame(state: StudioState, output: OutputName): OutputFrame {
  return {
    output,
    songTitle: state.songTitle,
    slide: state.slides[state.liveIndex] ?? null,
    channel: state[output],
    overlays: state.overlays,
  };
}

function isCommand(message: unknown, role: PeerRole): message is IpcCommand {
  if (typeof message !== 'object' || message === null) return false;
  const m = message as Record<string, unknown>;
  if (role !== 'operator') return m.type === 'output:ready';
  switch (m.type) {
    case 'operator:ready':
    case 'stream:stop':
    case 'recording:start':
    case 'recording:stop':
      return true;
    case 'stream:start':
      return Array.isArray(m.destinations);
    case 'studio:dispatch':
      return typeof (m.event as { type?: unknown } | null | undefined)?.type === 'string';
    default:
      return false;
  }
}

export class IpcBridge {
  private readonly peers = new Map<IpcPeer, () => void>();
  private readonly cleanups: (() => void)[];

  constructor(
    private readonly store: StudioStore,
    private readonly runner: StreamRunner,
    private readonly media: HostMediaConfig,
  ) {
    this.cleanups = [
      store.subscribe(() => this.peers.forEach((_off, peer) => this.sync(peer))),
      runner.subscribe((status) => this.toOperators({ type: 'runner:status', status })),
    ];
  }

  /** Returns a detach function; call it when a window closes or reloads. */
  attach(peer: IpcPeer): () => void {
    const off = peer.onMessage((message) => {
      // Never log raw messages: stream:start carries the key.
      if (isCommand(message, peer.role)) void this.handle(peer, message);
    });
    this.peers.set(peer, off);
    this.sync(peer);
    return () => {
      this.peers.get(peer)?.();
      this.peers.delete(peer);
    };
  }

  /** Stops encoding and recording cleanly, then detaches. */
  async dispose(): Promise<void> {
    await this.runner.shutdown();
    this.cleanups.forEach((cleanup) => cleanup());
    this.peers.forEach((off) => off());
    this.peers.clear();
  }

  private async handle(peer: IpcPeer, command: IpcCommand): Promise<void> {
    try {
      switch (command.type) {
        case 'operator:ready':
          this.sync(peer);
          this.send(peer, { type: 'runner:status', status: this.runner.getStatus('stream') });
          this.send(peer, { type: 'runner:status', status: this.runner.getStatus('recording') });
          break;
        case 'output:ready':
          this.sync(peer);
          break;
        case 'studio:dispatch':
          this.store.dispatch(command.event);
          break;
        case 'stream:start':
          await this.runner.startStream({
            destinations: command.destinations,
            relayPorts: this.media.relayPorts,
            inputArgs: this.media.streamInputArgs,
          });
          break;
        case 'stream:stop':
          await this.runner.stopStream();
          break;
        case 'recording:start':
          await this.runner.startRecording(this.media.recording);
          break;
        case 'recording:stop':
          await this.runner.stopRecording();
          break;
      }
    } catch (error) {
      // Runner errors are written not to contain the URL or key.
      const message = error instanceof Error ? error.message : 'Command failed';
      this.send(peer, { type: 'command:error', command: command.type, message });
    }
  }

  private sync(peer: IpcPeer): void {
    const state = this.store.getState();
    this.send(
      peer,
      peer.role === 'operator'
        ? { type: 'studio:state', state }
        : { type: 'output:frame', frame: toOutputFrame(state, peer.role) },
    );
  }

  private toOperators(event: IpcEvent): void {
    this.peers.forEach((_off, peer) => {
      if (peer.role === 'operator') this.send(peer, event);
    });
  }

  private send(peer: IpcPeer, event: IpcEvent): void {
    try {
      peer.send(event);
    } catch {
      // A closed or crashed window must not block the other outputs.
    }
  }
}
