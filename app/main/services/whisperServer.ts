import { spawn, type ChildProcess } from 'child_process';
import { createHash } from 'crypto';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { request } from 'http';
import { constants as osConstants, cpus, setPriority } from 'os';
import { join } from 'path';
import { guardChild } from './childGuard';
import { freeTcpPort } from './tcpPort';

/** The local speech engine (whisper.cpp server) and the list of speech models on this computer. */
export const ENGINE_EXE = 'whisper-server.exe';
const ILLEGAL_INSTRUCTION = 3221225501;

export type EngineErrorCode = 'start-failed' | 'illegal-instruction' | 'crashed' | 'timeout' | 'bad-reply' | 'request-failed';
export class EngineError extends Error {
  constructor(readonly code: EngineErrorCode, message: string) {
    super(message);
  }
}

export interface SpeechDirs {
  /** Inside the installed app (resources/speech). */
  bundled: string;
  /** In the user's data folder (speech). Models and the engine copied by the operator live here. */
  user: string;
}
export interface ModelInfo {
  id: string;
  label: string;
  sizeBytes: number;
  where: 'user' | 'bundled';
  /** false when the checksum in manifest.json does not match. */
  ok: boolean;
  path: string;
}

const modelDirs = (d: SpeechDirs): { dir: string; where: 'user' | 'bundled' }[] => [
  { dir: join(d.user, 'models'), where: 'user' },
  { dir: join(d.bundled, 'models'), where: 'bundled' },
];

export function findEngineExe(d: SpeechDirs): string | null {
  for (const dir of [d.user, d.bundled]) {
    const p = join(dir, ENGINE_EXE);
    try {
      if (existsSync(p) && statSync(p).isFile()) return p;
    } catch {
      // keep looking
    }
  }
  return null;
}

const MODEL_NAME = /^ggml-[\w.\-]{1,80}\.bin$/i;
export function isModelFileName(name: string): boolean {
  return MODEL_NAME.test(name);
}

const KNOWN: Record<string, string> = {
  'ggml-tiny-q5_1.bin': 'Smallest (tiny): weak Kiswahili',
  'ggml-tiny.bin': 'Smallest (tiny): weak Kiswahili',
  'ggml-base-q5_1.bin': 'Fast (base)',
  'ggml-base.bin': 'Fast (base)',
  'ggml-small-q5_1.bin': 'Better Kiswahili (small, needs 8 GB RAM)',
  'ggml-small.bin': 'Better Kiswahili (small, needs 8 GB RAM)',
};
function modelLabel(name: string, sizeBytes: number): string {
  const mb = Math.max(1, Math.round(sizeBytes / 1e6));
  const base = KNOWN[name.toLowerCase()];
  return base ? `${base}, ${mb} MB` : `${name.replace(/^ggml-|\.bin$/gi, '')}, ${mb} MB`;
}
const PREFERENCE = ['ggml-medium-q5_0.bin', 'ggml-medium.bin', 'ggml-base-q5_1.bin', 'ggml-base.bin', 'ggml-tiny-q5_1.bin', 'ggml-tiny.bin', 'ggml-small-q5_1.bin', 'ggml-small.bin'];

interface Manifest {
  files: Record<string, { sha256: string }>;
}
function readManifest(dir: string): Manifest {
  try {
    const raw = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as { files?: Record<string, { sha256?: unknown }> };
    const files = raw?.files;
    if (typeof files !== 'object' || files === null) return { files: {} };
    const out: Manifest['files'] = {};
    for (const [name, v] of Object.entries(files)) {
      const sha = v?.sha256;
      if (typeof sha === 'string' && /^[0-9a-f]{64}$/i.test(sha)) out[name] = { sha256: sha.toLowerCase() };
    }
    return { files: out };
  } catch {
    return { files: {} };
  }
}
function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    const s = createReadStream(path);
    s.on('data', (d) => h.update(d));
    s.on('error', reject);
    s.on('end', () => resolve(h.digest('hex')));
  });
}
function safeList(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export class ModelCatalog {
  private cache = new Map<string, { key: string; ok: boolean }>();
  private manifest: Manifest;
  constructor(private readonly dirs: SpeechDirs) {
    this.manifest = readManifest(dirs.bundled);
  }
  /** Re-read the folders and verify new files. Never throws. */
  async refresh(): Promise<void> {
    this.manifest = readManifest(this.dirs.bundled);
    for (const { dir } of modelDirs(this.dirs)) {
      for (const name of safeList(dir)) {
        if (!isModelFileName(name)) continue;
        const p = join(dir, name);
        try {
          const st = statSync(p);
          const key = `${st.size}:${st.mtimeMs}`;
          if (this.cache.get(p)?.key === key) continue;
          const want = this.manifest.files[name]?.sha256;
          const ok = want ? (await sha256File(p)) === want : true;
          this.cache.set(p, { key, ok });
        } catch {
          this.cache.delete(p);
        }
      }
    }
  }
  list(): ModelInfo[] {
    const seen = new Set<string>();
    const out: ModelInfo[] = [];
    for (const { dir, where } of modelDirs(this.dirs)) {
      for (const name of safeList(dir)) {
        if (!isModelFileName(name) || seen.has(name)) continue;
        const p = join(dir, name);
        try {
          const st = statSync(p);
          if (!st.isFile() || st.size < 1e6) continue;
          seen.add(name);
          out.push({ id: name, label: modelLabel(name, st.size), sizeBytes: st.size, where, ok: this.cache.get(p)?.ok ?? true, path: p });
        } catch {
          // skip unreadable file
        }
      }
    }
    return out;
  }
  /** The model to use: the wanted one if usable, else the best available. null = none installed. */
  /** The biggest usable model that is smaller than this one (for falling back when a model does not start or is too slow). */
  smallerThan(model: ModelInfo | null): ModelInfo | null {
    if (!model) return null;
    const smaller = this.list().filter((m) => m.ok && m.sizeBytes < model.sizeBytes).sort((a, b) => b.sizeBytes - a.sizeBytes);
    return smaller[0] ?? null;
  }

  choose(wanted: string | null): ModelInfo | null {
    const usable = this.list().filter((m) => m.ok);
    if (wanted) {
      const m = usable.find((x) => x.id === wanted);
      if (m) return m;
    }
    for (const name of PREFERENCE) {
      const m = usable.find((x) => x.id.toLowerCase() === name);
      if (m) return m;
    }
    return usable[0] ?? null;
  }
  /** true / false when the engine file has a pinned checksum (checked), null when none is pinned. */
  async verifyEngine(exe: string): Promise<boolean | null> {
    const want = this.manifest.files[ENGINE_EXE]?.sha256;
    if (!want) return null;
    try {
      return (await sha256File(exe)) === want;
    } catch {
      return false;
    }
  }
}

/** About 60% of the processors (2 to 6): a CPU-only computer needs more than 2, and the stream encoder needs the rest. */
export function defaultThreads(cores = cpus().length): number {
  return Math.max(2, Math.min(6, Math.ceil(cores * 0.6)));
}

export interface EngineOptions {
  exe: string;
  model: string;
  log: (line: string) => void;
  threads?: number;
  startTimeoutMs?: number;
  jobTimeoutMs?: number;
}
export type EngineExitKind = 'illegal-instruction' | 'crashed';

/** What SpeechService needs from an engine (so tests can use a fake one). */
export interface SpeechEngine {
  start(): Promise<void>;
  stop(): Promise<void>;
  isRunning(): boolean;
  onExit(listener: (kind: EngineExitKind) => void): void;
  transcribe(wav: Buffer, o: { language: string; prompt?: string; timeoutMs?: number }): Promise<string>;
}

export class WhisperServerEngine implements SpeechEngine {
  private proc: ChildProcess | null = null;
  private port = 0;
  private stopping = false;
  private exitListener: ((kind: EngineExitKind) => void) | null = null;
  constructor(private readonly o: EngineOptions) {}

  isRunning(): boolean {
    return this.proc !== null;
  }
  onExit(listener: (kind: EngineExitKind) => void): void {
    this.exitListener = listener;
  }

  async start(): Promise<void> {
    if (this.proc) return;
    this.stopping = false;
    this.port = await freeTcpPort();
    const threads = this.o.threads ?? defaultThreads();
    let child: ChildProcess;
    try {
      child = spawn(this.o.exe, ['-m', this.o.model, '-t', String(threads), '--host', '127.0.0.1', '--port', String(this.port)], {
        windowsHide: true,
        stdio: 'ignore', // the console of the server can hold what was said: it goes nowhere
        cwd: join(this.o.exe, '..'),
      });
    } catch {
      throw new EngineError('start-failed', 'The speech engine could not be started');
    }
    this.proc = child;
    guardChild(child);
    let early: EngineError | null = null;
    child.on('error', () => {
      early = new EngineError('start-failed', 'The speech engine could not be started');
    });
    child.on('exit', (code) => {
      if (this.proc !== child) return;
      this.proc = null;
      if (this.stopping) return;
      const kind: EngineExitKind = code !== null && code >>> 0 === ILLEGAL_INSTRUCTION ? 'illegal-instruction' : 'crashed';
      early = new EngineError(kind, kind === 'illegal-instruction' ? 'This computer is too old for the speech engine' : 'The speech engine stopped');
      this.o.log(`speech: the engine stopped (${kind})`);
      this.exitListener?.(kind);
    });
    try {
      if (child.pid !== undefined) setPriority(child.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // not allowed: run at normal priority
    }
    const deadline = Date.now() + (this.o.startTimeoutMs ?? 45000);
    while (Date.now() < deadline) {
      if (early) {
        await this.stop();
        throw early;
      }
      if (await this.ping()) {
        this.o.log(`speech: engine ready (${threads} threads)`);
        return;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    await this.stop();
    throw new EngineError('timeout', 'The speech engine took too long to start');
  }

  private ping(): Promise<boolean> {
    return new Promise((resolve) => {
      const req = request({ host: '127.0.0.1', port: this.port, path: '/', method: 'GET', timeout: 800 }, (res) => {
        res.resume();
        resolve(true);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.end();
    });
  }

  transcribe(wav: Buffer, o: { language: string; prompt?: string; timeoutMs?: number }): Promise<string> {
    if (!this.proc) return Promise.reject(new EngineError('request-failed', 'The speech engine is not running'));
    const boundary = `----fgck${Math.random().toString(16).slice(2)}`;
    const field = (name: string, value: string): Buffer => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
    const parts: Buffer[] = [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
      wav,
      Buffer.from('\r\n'),
      field('temperature', '0.0'),
      field('temperature_inc', '0.0'), // no slow re-tries on noise or unclear speech
      field('response_format', 'json'),
      field('language', o.language),
    ];
    if (o.prompt) parts.push(field('prompt', o.prompt));
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    const body = Buffer.concat(parts);
    return new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: this.port,
          path: '/inference',
          method: 'POST',
          headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length },
          timeout: o.timeoutMs ?? this.o.jobTimeoutMs ?? 25000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            try {
              const json = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { text?: unknown };
              if (typeof json.text === 'string') resolve(json.text.trim());
              else reject(new EngineError('bad-reply', 'The speech engine gave an unexpected answer'));
            } catch {
              reject(new EngineError('bad-reply', 'The speech engine gave an unexpected answer'));
            }
          });
        },
      );
      req.on('timeout', () => {
        req.destroy();
        reject(new EngineError('timeout', 'The speech engine took too long'));
      });
      req.on('error', () => reject(new EngineError('request-failed', 'The speech engine did not answer')));
      req.end(body);
    });
  }

  stop(): Promise<void> {
    const child = this.proc;
    this.stopping = true;
    this.proc = null;
    if (!child) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 1500);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        child.kill();
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
}

/**
 * A short "hint" text so the engine expects Bible words. It deliberately holds NO complete reference: in silence or noise
 * the engine can repeat its hint, and a reference in the hint would then show up as a verse nobody said.
 */
export function buildPrompt(language: 'auto' | 'en' | 'sw'): string {
  const en = 'A sermon. Bible books such as John, Romans, Psalms and Corinthians, with chapter and verse.';
  const sw = 'Mahubiri. Vitabu vya Biblia kama Yohana, Warumi, Zaburi na Wakorintho, na sura na mstari.';
  if (language === 'en') return en;
  if (language === 'sw') return sw;
  return `${en} ${sw}`;
}
