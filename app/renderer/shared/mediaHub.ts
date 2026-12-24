/**
 * One live stream per device, shared by everything in this window that shows it.
 * (The Screen and Stream outputs are separate windows; inside one window, for example the operator's two
 * preview boxes, all layers that show the same camera share one stream.)
 *
 * acquire() counts users; when the last one calls release() the tracks are stopped, so a hidden or
 * removed source never keeps a camera light on. A stream that dies on its own (device unplugged,
 * window closed) tells every user with null and is forgotten, so the next acquire() opens it again.
 */

export type StreamKind = 'camera' | 'desktop';
export type StreamOpener = (kind: StreamKind, id: string) => Promise<MediaStream>;

export interface StreamHandle {
  readonly key: string;
  release(): void;
}

interface Entry {
  key: string;
  stream: MediaStream | null;
  listeners: Set<(s: MediaStream | null) => void>;
  refs: number;
}

const entries = new Map<string, Entry>();

const defaultOpener: StreamOpener = (kind, id) => {
  if (!navigator.mediaDevices) return Promise.reject(new Error('no media devices'));
  if (kind === 'camera') {
    return navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: id }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  }
  // Electron's screen and window capture: the id comes from studioApi.listCaptureSources().
  const constraints = {
    audio: false,
    video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 1920, maxHeight: 1080, maxFrameRate: 30 } },
  } as unknown as MediaStreamConstraints;
  return navigator.mediaDevices.getUserMedia(constraints);
};

let opener: StreamOpener = defaultOpener;

/** Tests give a fake opener (a canvas stream); null puts the real one back. */
export function setStreamOpener(fn: StreamOpener | null): void {
  opener = fn ?? defaultOpener;
}

function stopStream(s: MediaStream | null): void {
  s?.getTracks().forEach((t) => {
    try {
      t.stop();
    } catch {
      /* already stopped */
    }
  });
}

/**
 * Starts using a device. `onStream` is called with the stream when it is ready (maybe at once)
 * and with null when it stops or cannot be opened. Call release() when the layer no longer shows it.
 */
export function acquire(kind: StreamKind, id: string, onStream: (s: MediaStream | null) => void): StreamHandle {
  const key = `${kind}:${id}`;
  let entry = entries.get(key);
  let fresh = false;
  if (!entry) {
    entry = { key, stream: null, listeners: new Set(), refs: 0 };
    entries.set(key, entry);
    fresh = true;
  }
  const e = entry;
  e.refs++;
  e.listeners.add(onStream);
  let released = false;

  if (fresh) {
    opener(kind, id).then(
      (stream) => {
        if (e.refs <= 0 || entries.get(key) !== e) {
          stopStream(stream); // everybody left while the device was opening
          return;
        }
        e.stream = stream;
        stream.getVideoTracks()[0]?.addEventListener('ended', () => {
          if (entries.get(key) === e) entries.delete(key);
          stopStream(stream);
          e.stream = null;
          e.listeners.forEach((l) => l(null));
        });
        e.listeners.forEach((l) => l(stream));
      },
      () => {
        // A missing or busy device must never break the picture.
        if (entries.get(key) === e) entries.delete(key);
        e.listeners.forEach((l) => l(null));
      },
    );
  } else if (e.stream) {
    const s = e.stream;
    queueMicrotask(() => {
      if (!released && e.stream === s) onStream(s);
    });
  }

  return {
    key,
    release(): void {
      if (released) return;
      released = true;
      e.listeners.delete(onStream);
      e.refs--;
      if (e.refs <= 0) {
        if (entries.get(key) === e) entries.delete(key);
        stopStream(e.stream);
        e.stream = null;
      }
    },
  };
}

/** For tests and the status of the output page: how many device streams are open or opening. */
export function hubStats(): { open: number; keys: string[] } {
  const keys = Array.from(entries.keys());
  return { open: keys.length, keys };
}
