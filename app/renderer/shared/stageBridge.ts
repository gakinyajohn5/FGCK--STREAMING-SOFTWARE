/**
 * Connects a StageComposer to the data it needs that is not in the frame:
 * the scenes, the extras (fade, motion, bilingual, green / transparent), the camera chosen in Settings,
 * and NDI frames. The real output pages use window.outputApi; the operator uses window.studioApi.
 * Tests pass their own StageBridge, so a preview can be mounted with fake data and no Electron.
 */
import type { AppExtras } from '../../shared/extras';
import type { SceneCollection } from '../../shared/scenes';
import type { NdiFrame } from './sourceLayers';
import type { StageComposer } from './stageComposer';

export interface StageBridge {
  getScenes?(): Promise<SceneCollection>;
  onScenes?(cb: (c: SceneCollection) => void): () => void;
  getExtras?(): Promise<AppExtras>;
  onExtras?(cb: (x: AppExtras) => void): () => void;
  getCameraDevice?(): Promise<string | null>;
  onCameraDevice?(cb: (id: string | null) => void): () => void;
  /** Optional, asked of AI 2 (REQUESTS.md): RGBA frames of the NDI source called `name`. Returns the unsubscribe function. */
  ndiFrames?(name: string, cb: (frame: NdiFrame) => void): () => void;
}

type NdiCapable = { ndiFrames?: StageBridge['ndiFrames'] };

/** The bridge of the window we are in. Anything the window does not offer is simply left out. */
export function windowBridge(): StageBridge {
  const out = window.outputApi;
  const op = window.studioApi;
  const api = out ?? op;
  const bridge: StageBridge = {};
  if (api) {
    bridge.getScenes = () => api.getScenes();
    bridge.onScenes = (cb) => api.onScenes(cb);
    bridge.getExtras = () => api.getExtras();
    bridge.onExtras = (cb) => api.onExtras(cb);
  }
  if (out) {
    bridge.getCameraDevice = () => out.getCameraDevice();
    bridge.onCameraDevice = (cb) => out.onCameraDevice(cb);
  } else if (op) {
    bridge.getCameraDevice = () => op.getInfo().then((i) => i.cameraDeviceId);
    bridge.onCameraDevice = (cb) => op.onInfo((i) => cb(i.cameraDeviceId));
  }
  const ndi = (out as NdiCapable | undefined)?.ndiFrames ?? (op as NdiCapable | undefined)?.ndiFrames;
  if (typeof ndi === 'function') bridge.ndiFrames = (name, cb) => ndi.call(out ?? op, name, cb);
  return bridge;
}

/** Feeds the composer from the bridge (first value and every change). Returns the function that stops it. */
export function bindBridge(composer: StageComposer, bridge: StageBridge): () => void {
  let stopped = false;
  const offs: Array<() => void> = [];
  const once = <T>(get: (() => Promise<T>) | undefined, apply: (v: T) => void): void => {
    if (!get) return;
    get()
      .then((v) => {
        if (!stopped) apply(v);
      })
      .catch(() => undefined);
  };
  once(bridge.getScenes?.bind(bridge), (c) => composer.setScenes(c));
  once(bridge.getExtras?.bind(bridge), (x) => composer.setExtras(x));
  once(bridge.getCameraDevice?.bind(bridge), (id) => composer.setCameraDevice(id));
  if (bridge.onScenes) offs.push(bridge.onScenes((c) => composer.setScenes(c)));
  if (bridge.onExtras) offs.push(bridge.onExtras((x) => composer.setExtras(x)));
  if (bridge.onCameraDevice) offs.push(bridge.onCameraDevice((id) => composer.setCameraDevice(id)));
  return () => {
    stopped = true;
    offs.forEach((off) => off());
  };
}
