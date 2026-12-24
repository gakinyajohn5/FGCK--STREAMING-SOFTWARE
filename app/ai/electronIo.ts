/** Electron side of the AI service (main process only). Kept apart so the tests never import Electron. */
import { app, ipcMain, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs';
import { join } from 'path';
import { readJson, writeJsonAtomic } from '../main/settings';
import { log as mainLog } from '../main/log';
import { createAiService, type AiService } from './service';
import { AiKeyVault, type VaultIO } from './vault';
import { AI_CH, PROVIDER_IDS, type ProviderId } from './types';

function vaultIo(provider: ProviderId): VaultIO {
  const path = (): string => {
    const dir = app.getPath('userData');
    mkdirSync(dir, { recursive: true });
    return join(dir, `ai-key-${provider}.bin`);
  };
  return {
    canEncrypt: () => {
      try {
        return safeStorage.isEncryptionAvailable();
      } catch {
        return false;
      }
    },
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (data) => safeStorage.decryptString(Buffer.from(data)),
    read: () => (existsSync(path()) ? readFileSync(path()) : null),
    write: (data) => {
      try {
        const tmp = `${path()}.tmp`;
        writeFileSync(tmp, data);
        renameSync(tmp, path());
        return true;
      } catch {
        return false;
      }
    },
    remove: () => {
      if (existsSync(path())) unlinkSync(path());
    },
  };
}

let service: AiService | null = null;

/**
 * Call once from app/main/index.ts after app.whenReady(): `registerAiIpc()`.
 * Only the operator window should be able to reach these channels (the preload of the outputs must not expose them).
 * Files in userData: ai-settings.json (no secrets), ai-state.json (day counters, models "not available on this key"),
 * ai-key-<provider>.bin (one encrypted key per provider).
 */
export function registerAiIpc(): AiService {
  if (service) return service;
  const vaults = {} as Record<ProviderId, AiKeyVault>;
  for (const p of PROVIDER_IDS) vaults[p] = new AiKeyVault(vaultIo(p));
  service = createAiService({
    vaults,
    store: { read: () => readJson('ai-settings.json'), write: (v) => writeJsonAtomic('ai-settings.json', v) },
    stateStore: { read: () => readJson('ai-state.json'), write: (v) => writeJsonAtomic('ai-state.json', v) },
    fetch: (input, init) => fetch(input, init),
    log: (line) => mainLog(line),
  });
  const s = service;
  ipcMain.handle(AI_CH.getSettings, () => s.getSettings());
  ipcMain.handle(AI_CH.setSettings, (_e: unknown, update: unknown) => s.setSettings(update));
  ipcMain.handle(AI_CH.setKey, (_e: unknown, provider: unknown, key: unknown) => s.setKey(provider, key));
  ipcMain.handle(AI_CH.forgetKey, (_e: unknown, provider: unknown) => s.forgetKey(provider));
  ipcMain.handle(AI_CH.detectModels, (_e: unknown, provider: unknown) => s.detectModels(provider));
  ipcMain.handle(AI_CH.test, (_e: unknown, provider: unknown) => s.test(provider));
  ipcMain.handle(AI_CH.ask, (_e: unknown, task: unknown) => s.ask(task));
  ipcMain.handle(AI_CH.fetchUrl, (_e: unknown, url: unknown) => s.fetchUrl(url));
  return s;
}
