/** What the AI panels share: which providers are usable. No secrets here. */
import type { AiBridge, AiSettingsPublic } from './types';

let current: AiSettingsPublic | null = null;
const subs = new Set<() => void>();

export const getAiStatus = (): AiSettingsPublic | null => current;
export function setAiStatus(s: AiSettingsPublic | null): void {
  current = s;
  subs.forEach((fn) => {
    try {
      fn();
    } catch {
      // One broken panel must not stop the others.
    }
  });
}
export function onAiStatus(fn: () => void): void {
  subs.add(fn);
}
/** True when AI buttons make sense: a provider is on and has a key (or is the custom address). */
export const aiReady = (): boolean => !!current && current.ready;
/** True when sermon text may go to at least one provider under the privacy setting. */
export const sermonReady = (): boolean => !!current && current.sermonReady;

export async function refreshAiStatus(bridge: Partial<AiBridge>): Promise<void> {
  if (!bridge.aiGetSettings) return setAiStatus(null);
  try {
    setAiStatus(await bridge.aiGetSettings());
  } catch {
    setAiStatus(null);
  }
}
