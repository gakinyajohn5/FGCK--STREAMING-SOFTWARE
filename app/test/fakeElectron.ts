/** Stand-in for the `electron` module so installServices can run in plain Node (used only by servicesWiring.test.ts). */
type Handler = (e: unknown, ...args: unknown[]) => unknown;
export const handlers = new Map<string, Handler>();
export const quitListeners: (() => void)[] = [];
export const app = {
  isPackaged: false,
  getPath: (): string => process.env.FAKE_USERDATA ?? '.',
  getAppMetrics: () => [{ cpu: { percentCPUUsage: 40 } }, { cpu: { percentCPUUsage: 20 } }],
  on: (name: string, fn: () => void) => {
    if (name === 'before-quit') quitListeners.push(fn);
  },
  removeListener: () => undefined,
};
export const ipcMain = {
  handle: (channel: string, fn: Handler) => void handlers.set(channel, fn),
  removeHandler: (channel: string) => void handlers.delete(channel),
};
export const shell = { openPath: async () => '' };
export const dialog = { showOpenDialog: async () => ({ canceled: true, filePaths: [] as string[] }) };
export class BrowserWindow {
  isDestroyed(): boolean { return true; }
  destroy(): void { /* nothing to close in the test */ }
}

export const safeStorage = {
  isEncryptionAvailable: (): boolean => true,
  encryptString: (s: string): Buffer => Buffer.from(s),
  decryptString: (b: Buffer): string => b.toString(),
};
