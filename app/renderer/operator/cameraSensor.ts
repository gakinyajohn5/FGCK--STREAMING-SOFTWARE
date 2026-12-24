/**
 * Watches the chosen camera with a tiny 160x90 picture (never shown) and reports
 * presence and movement as CameraSourceInfo, for shell/cameraWatch.ts to act on.
 */
import type { CameraSourceInfo } from '../../../types';

const MOTION_THRESHOLD = 7; // average brightness change (0-255) that counts as movement
const MOTION_HOLD_MS = 4_000;

export function startCameraSensor(
  deviceId: string | null,
  onUpdate: (sources: CameraSourceInfo[]) => void,
): () => void {
  let stopped = false;
  let stream: MediaStream | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    stopped = true;
    if (timer) clearInterval(timer);
    if (retry) clearTimeout(retry);
    stream?.getTracks().forEach((t) => t.stop());
    onUpdate([]);
  };
  if (!deviceId) {
    onUpdate([]);
    return stop;
  }

  const open = async (): Promise<void> => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId }, width: { ideal: 160 }, height: { ideal: 90 } },
        audio: false,
      });
    } catch {
      onUpdate([]);
      if (!stopped) retry = setTimeout(() => void open(), 10_000); // camera unplugged or busy
      return;
    }
    if (stopped) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const track = stream.getVideoTracks()[0];
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    await video.play().catch(() => undefined);
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 18;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let previous: Uint8ClampedArray | null = null;
    let lastMotion = 0;

    track.addEventListener('ended', () => {
      if (timer) clearInterval(timer);
      onUpdate([]);
      if (!stopped) retry = setTimeout(() => void open(), 5_000);
    });

    timer = setInterval(() => {
      if (!ctx || track.readyState !== 'live') return;
      ctx.drawImage(video, 0, 0, 32, 18);
      const data = ctx.getImageData(0, 0, 32, 18).data;
      if (previous) {
        let sum = 0;
        for (let i = 0; i < data.length; i += 4) sum += Math.abs(data[i] - previous[i]) + Math.abs(data[i + 1] - previous[i + 1]) + Math.abs(data[i + 2] - previous[i + 2]);
        if (sum / ((data.length / 4) * 3) > MOTION_THRESHOLD) lastMotion = Date.now();
      }
      previous = data;
      onUpdate([
        {
          deviceId,
          label: track.label || 'Camera',
          active: true,
          motionDetected: Date.now() - lastMotion < MOTION_HOLD_MS,
        },
      ]);
    }, 500);
  };
  void open();
  return stop;
}

/** Lists cameras. Names are blank until the browser has been allowed to use one, so ask once if needed. */
export async function listCameras(): Promise<{ id: string; label: string }[]> {
  try {
    let devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    if (devices.length > 0 && devices.some((d) => !d.label)) {
      const probe = await navigator.mediaDevices.getUserMedia({ video: true }).catch(() => null);
      probe?.getTracks().forEach((t) => t.stop());
      devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    }
    return devices.map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }));
  } catch {
    return [];
  }
}
