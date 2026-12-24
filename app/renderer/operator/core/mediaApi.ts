/**
 * Media folder listing. The main process does not offer it yet: the request is in REQUESTS.md
 * ("[claude2] app/shared/ipc.ts + app/main/index.ts + app/preload/operator.ts - listMedia()").
 * Until it exists the Media panel says so. The shape asked for is below.
 */
import type { Result } from '../../../main/services/contract';

export interface MediaFile {
  name: string; // file name, no folder
  kind: 'image' | 'video';
  /** file:// URL the outputs can load */
  url: string;
  sizeBytes: number;
}
interface MediaCapable {
  listMedia?: () => Promise<Result<MediaFile[]>>;
}

/** Null when this build of the main program has no listing. */
export function mediaLister(): (() => Promise<Result<MediaFile[]>>) | null {
  const api = window.studioApi as unknown as MediaCapable | undefined;
  return typeof api?.listMedia === 'function' ? () => (api.listMedia as () => Promise<Result<MediaFile[]>>)() : null;
}
