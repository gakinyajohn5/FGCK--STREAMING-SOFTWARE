/**
 * For the operator preload (Claude 1 wires it, see REQUESTS.md):
 *   import { aiPreloadApi } from '../ai/preloadApi';
 *   contextBridge.exposeInMainWorld('studioApi', { ...existing, ...aiPreloadApi(ipcRenderer) });
 * Only invoke() calls: nothing here can receive a key back.
 */
import { AI_CH, type AiBridge } from './types';

interface InvokeOnly {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
}

export function aiPreloadApi(ipc: InvokeOnly): AiBridge {
  return {
    aiGetSettings: () => ipc.invoke(AI_CH.getSettings) as ReturnType<AiBridge['aiGetSettings']>,
    aiSetSettings: (u) => ipc.invoke(AI_CH.setSettings, u) as ReturnType<AiBridge['aiSetSettings']>,
    aiSetKey: (p, k) => ipc.invoke(AI_CH.setKey, p, k) as ReturnType<AiBridge['aiSetKey']>,
    aiForgetKey: (p) => ipc.invoke(AI_CH.forgetKey, p) as ReturnType<AiBridge['aiForgetKey']>,
    aiDetectModels: (p) => ipc.invoke(AI_CH.detectModels, p) as ReturnType<AiBridge['aiDetectModels']>,
    aiTest: (p) => ipc.invoke(AI_CH.test, p) as ReturnType<AiBridge['aiTest']>,
    aiAsk: (t) => ipc.invoke(AI_CH.ask, t) as ReturnType<AiBridge['aiAsk']>,
    aiFetchUrl: (u) => ipc.invoke(AI_CH.fetchUrl, u) as ReturnType<AiBridge['aiFetchUrl']>,
  };
}
