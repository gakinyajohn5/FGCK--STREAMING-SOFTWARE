/**
 * The stream key lives only here. At rest it is encrypted with Electron safeStorage
 * (Windows DPAPI, tied to the signed-in Windows user). It is never logged and never
 * sent to a window. If encryption is unavailable the key is kept in memory only.
 */
import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { KeyStorage } from '../shared/ipc';

const FILE = 'stream-key.bin';

export class KeyVault {
  private memoryKey: string | null = null;

  constructor(private readonly file = FILE) {}

  private path(): string {
    const dir = app.getPath('userData');
    mkdirSync(dir, { recursive: true });
    return join(dir, this.file);
  }

  private canEncrypt(): boolean {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  storage(): KeyStorage {
    if (this.memoryKey === null && !existsSync(this.path())) return this.canEncrypt() ? 'secure' : 'none';
    return this.canEncrypt() ? 'secure' : 'session';
  }

  has(): boolean {
    if (this.memoryKey !== null) return true;
    return this.canEncrypt() && existsSync(this.path());
  }

  /** Returns false if the key could not be kept on disk (it is still held in memory for this session). */
  set(key: string): boolean {
    const trimmed = key.trim();
    this.memoryKey = trimmed;
    if (!this.canEncrypt()) return false;
    try {
      const tmp = `${this.path()}.tmp`;
      writeFileSync(tmp, safeStorage.encryptString(trimmed));
      renameSync(tmp, this.path());
      return true;
    } catch {
      return false;
    }
  }

  /** Main process only. */
  get(): string | null {
    if (this.memoryKey !== null) return this.memoryKey;
    if (!this.canEncrypt() || !existsSync(this.path())) return null;
    try {
      this.memoryKey = safeStorage.decryptString(readFileSync(this.path()));
      return this.memoryKey;
    } catch {
      return null;
    }
  }

  forget(): void {
    this.memoryKey = null;
    try {
      if (existsSync(this.path())) unlinkSync(this.path());
    } catch {
      // Nothing more to do.
    }
  }
}
