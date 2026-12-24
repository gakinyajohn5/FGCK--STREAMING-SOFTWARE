/**
 * Keeps the AI key. Same rules as the stream key vault (app/main/secrets.ts): encrypted at rest with the
 * system store (Windows DPAPI via Electron safeStorage), never logged, never returned to a window.
 * If encryption is not available the key is kept in memory for this session only (never written in clear).
 * The file system and the encryption are passed in, so tests run without Electron.
 */
import type { KeyStorageKind } from './types';

export interface VaultIO {
  canEncrypt(): boolean;
  encrypt(plain: string): Uint8Array;
  decrypt(data: Uint8Array): string;
  read(): Uint8Array | null;
  write(data: Uint8Array): boolean;
  remove(): void;
}

export class AiKeyVault {
  private memory: string | null = null;

  constructor(private readonly io: VaultIO) {}

  private onDisk(): boolean {
    try {
      return this.io.read() !== null;
    } catch {
      return false;
    }
  }

  storage(): KeyStorageKind {
    if (this.memory === null && !this.onDisk()) return this.io.canEncrypt() ? 'secure' : 'none';
    return this.io.canEncrypt() ? 'secure' : 'session';
  }

  has(): boolean {
    if (this.memory !== null) return true;
    return this.io.canEncrypt() && this.onDisk();
  }

  /** Returns false when the key could not be kept on disk (it still works for this session). */
  set(key: string): boolean {
    const trimmed = key.trim();
    this.memory = trimmed;
    if (!this.io.canEncrypt()) return false;
    try {
      return this.io.write(this.io.encrypt(trimmed));
    } catch {
      return false;
    }
  }

  /** Main process only. */
  get(): string | null {
    if (this.memory !== null) return this.memory;
    if (!this.io.canEncrypt()) return null;
    try {
      const raw = this.io.read();
      if (!raw) return null;
      this.memory = this.io.decrypt(raw);
      return this.memory;
    } catch {
      return null;
    }
  }

  forget(): void {
    this.memory = null;
    try {
      this.io.remove();
    } catch {
      // Nothing more to do.
    }
  }
}
