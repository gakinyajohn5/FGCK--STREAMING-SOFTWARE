/** Shared contract for the add-on docks. See CONTRACTS.md. */
export const DOCK_IDS = ['cameras', 'overlays', 'songbackup', 'tvGraphics', 'banner', 'layouts', 'markers', 'rules', 'health', 'quickLowerThirds', 'greenScreen'] as const;
export type DockId = (typeof DOCK_IDS)[number];
export const DOCK_CH = { load: 'dock:load', save: 'dock:save', send: 'dock:send', message: 'dock:message', videoEnded: 'dock:videoEnded' } as const;
export interface DockMessage { dock: DockId; target: 'screen' | 'stream' | 'both'; data: unknown }
export interface DockApi {
  load(id: DockId): Promise<unknown>;
  save(id: DockId, value: unknown): Promise<boolean>;
  send(message: DockMessage): void;
  onVideoEnded(listener: () => void): () => void;
}
/** null means "no data": show a dash, never zero. */
export interface StreamHealth { bitrateKbps: number | null; droppedFrames: number | null }
declare global { interface Window { dockApi?: DockApi } }
