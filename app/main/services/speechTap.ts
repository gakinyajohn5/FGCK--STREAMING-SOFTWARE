import { spawn, type ChildProcess } from 'child_process';
import { createSocket, type Socket } from 'dgram';
import { guardChild } from './childGuard';

export const TAP_RATE = 16000;
export const TAP_BYTES_PER_SECOND = TAP_RATE * 2;

/** Fixed-size memory for audio. When full, the oldest audio is dropped (and counted as lost). */
export class RingBuffer {
  private readonly buf: Buffer;
  private start = 0; // index of the oldest unread byte
  private size = 0; // unread bytes
  private lostBytes = 0;

  constructor(private readonly capacity: number) {
    this.buf = Buffer.alloc(capacity);
  }
  get length(): number {
    return this.size;
  }
  get lost(): number {
    return this.lostBytes;
  }
  write(data: Buffer): void {
    let chunk = data;
    if (chunk.length >= this.capacity) {
      this.lostBytes += this.size + (chunk.length - this.capacity);
      chunk = chunk.subarray(chunk.length - this.capacity);
      this.start = 0;
      this.size = 0;
    }
    const overflow = this.size + chunk.length - this.capacity;
    if (overflow > 0) {
      this.start = (this.start + overflow) % this.capacity;
      this.size -= overflow;
      this.lostBytes += overflow;
    }
    const end = (this.start + this.size) % this.capacity;
    const first = Math.min(chunk.length, this.capacity - end);
    chunk.copy(this.buf, end, 0, first);
    if (first < chunk.length) chunk.copy(this.buf, 0, first);
    this.size += chunk.length;
  }
  /** Takes everything unread (oldest first). */
  read(): Buffer {
    if (this.size === 0) return Buffer.alloc(0);
    const out = Buffer.alloc(this.size);
    const first = Math.min(this.size, this.capacity - this.start);
    this.buf.copy(out, 0, this.start, this.start + first);
    if (first < this.size) this.buf.copy(out, first, 0, this.size - first);
    this.start = (this.start + this.size) % this.capacity;
    this.size = 0;
    return out;
  }
  /** Forget everything and overwrite the memory (listening switched off). */
  clear(): void {
    this.buf.fill(0);
    this.start = 0;
    this.size = 0;
  }
}

/** Receives 16 kHz mono PCM on a local UDP port. Only keeps audio while listening is on. */
export class SpeechTap {
  private socket: Socket | null = null;
  private listening = false;
  private lastAt = 0;
  private packets = 0;
  private readonly ring = new RingBuffer(20 * TAP_BYTES_PER_SECOND);
  private boundPort = 0;

  /** The local UDP port (0 until bind() has run). */
  get port(): number {
    return this.boundPort;
  }

  /** Binds 127.0.0.1 on a free port. Safe to call twice. Rejects only if the socket cannot be opened. */
  async bind(): Promise<number> {
    if (this.socket) return this.boundPort;
    const socket = createSocket('udp4');
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(0, '127.0.0.1', () => {
        socket.removeListener('error', reject);
        resolve();
      });
    });
    socket.on('error', () => undefined);
    socket.on('message', (msg: Buffer) => {
      this.lastAt = Date.now();
      this.packets++;
      if (this.listening) this.ring.write(msg);
    });
    this.socket = socket;
    this.boundPort = socket.address().port;
    return this.boundPort;
  }
  /** Off = incoming audio is dropped and the memory is wiped. */
  setListening(on: boolean): void {
    this.listening = on;
    if (!on) this.ring.clear();
  }
  isListening(): boolean {
    return this.listening;
  }
  /** Unread audio since the last call. */
  read(): Buffer {
    return this.ring.read();
  }
  /** Epoch ms of the last packet that arrived (0 = none yet). Packets arrive even when listening is off. */
  lastDataAt(): number {
    return this.lastAt;
  }
  packetCount(): number {
    return this.packets;
  }
  close(): void {
    try {
      this.socket?.close();
    } catch {
      // already closed
    }
    this.socket = null;
    this.ring.clear();
  }
}

export function standaloneArgs(device: string, port: number, inputOverride?: string[]): string[] {
  const input = inputOverride ?? ['-f', 'dshow', '-audio_buffer_size', '50', '-i', `audio=${device}`];
  return ['-hide_banner', '-loglevel', 'error', '-nostats', ...input, '-vn', '-ac', '1', '-ar', String(TAP_RATE), '-c:a', 'pcm_s16le', '-f', 's16le', `udp://127.0.0.1:${port}?pkt_size=1280`];
}

/** Its own ffmpeg that listens to the microphone when no stream or recording is running. */
export class StandaloneCapture {
  private proc: ChildProcess | null = null;
  private onEnd: (() => void) | null = null;
  private stopping = false;

  constructor(
    private readonly ffmpegPath: string,
    private readonly log: (line: string) => void,
    private readonly inputOverride?: string[],
    private readonly onExit?: (code: number | null) => void,
  ) {}

  start(device: string, port: number): void {
    if (this.proc) return;
    let child: ChildProcess;
    try {
      child = spawn(this.ffmpegPath, standaloneArgs(device, port, this.inputOverride), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch {
      this.log('speech: could not start the microphone capture');
      this.onExit?.(null);
      return;
    }
    this.proc = child;
    guardChild(child);
    this.stopping = false;
    child.stderr?.on('data', (chunk: Buffer) => {
      const line = chunk.toString().trim().split(/\r?\n/)[0];
      if (line) this.log(`speech capture: ${line.slice(0, 160)}`);
    });
    child.on('error', () => this.ended(child, null));
    child.on('close', (code) => this.ended(child, code));
    this.log('speech: microphone capture started (own ffmpeg)');
  }
  private ended(child: ChildProcess, code: number | null): void {
    if (this.proc !== child) return;
    this.proc = null;
    const done = this.onEnd;
    this.onEnd = null;
    done?.();
    if (!this.stopping) this.onExit?.(code);
  }
  stop(): Promise<void> {
    const child = this.proc;
    if (!child) return Promise.resolve();
    this.stopping = true;
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 1500);
      this.onEnd = () => {
        clearTimeout(timer);
        resolve();
      };
      try {
        child.kill();
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
  isRunning(): boolean {
    return this.proc !== null;
  }
}
