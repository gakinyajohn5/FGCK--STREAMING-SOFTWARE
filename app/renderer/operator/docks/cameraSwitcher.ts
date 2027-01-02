/** Camera switcher state, shared by the Cameras panel and the full-screen camera view. */
import { listCameras } from '../cameraSensor';
import type { CameraBefore, Frame, TeamCamera } from '../../../shared/team';
import { takeCamera } from './scenes';

interface Slot { name: string; deviceId: string; frame?: Frame }
const fresh = () => ({ slots: Array.from({ length: 5 }, (_, i): Slot => ({ name: `Camera ${i + 1}`, deviceId: '' })), next: -1, live: -1, pip: -1, corner: 'br', fade: false, ms: 500, doubleClick: true });
type Saved = ReturnType<typeof fresh>;

function read(raw: unknown): Saved {
  const d = fresh();
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Saved>;
  const index = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 5 ? (v as number) : -1);
  d.slots = d.slots.map((s, i) => {
    const x = Array.isArray(r.slots) ? r.slots[i] : null;
    const f = x?.frame, num = (v: unknown, min: number, max: number) => typeof v === 'number' && v >= min && v <= max;
    const frame = f && num(f.zoom, 1, 3) && num(f.x, -1, 1) && num(f.y, -1, 1) ? { frame: { zoom: f.zoom, x: f.x, y: f.y } } : {};
    return { name: typeof x?.name === 'string' && x.name.trim() ? x.name.slice(0, 30) : s.name, deviceId: typeof x?.deviceId === 'string' ? x.deviceId : '', ...frame };
  });
  return { ...d, next: index(r.next), live: index(r.live), pip: index(r.pip), corner: ['tl', 'tr', 'bl', 'br'].includes(r.corner as string) ? r.corner as string : 'br', fade: r.fade === true, doubleClick: r.doubleClick !== false, ms: Math.min(2000, Math.max(100, Number(r.ms) || 500)) };
}

const connected = async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').map((d) => d.deviceId);

export let s: Saved = fresh();
export let present: string[] = [];
export let devices: { id: string; label: string }[] = [];
const listeners = new Set<(rebuild: boolean) => void>();
const tell = (rebuild: boolean) => listeners.forEach((fn) => fn(rebuild));
export function watch(fn: (rebuild: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const save = () => { void window.dockApi?.save('cameras', s); tell(false); };
export const ready = (i: number) => i >= 0 && present.includes(s.slots[i].deviceId);
async function refresh(): Promise<void> {
  devices = await listCameras();
  present = devices.map((d) => d.id);
  tell(true);
}
let started: Promise<void> | null = null;
export function start(): Promise<void> {
  if (!started) {
    navigator.mediaDevices?.addEventListener('devicechange', () => void refresh());
    started = Promise.resolve(window.dockApi?.load('cameras')).then((raw) => { s = read(raw); return refresh(); });
  }
  return started;
}
/** Selects the next camera. Returns a message when it cannot. */
export function choose(i: number): string {
  if (!ready(i)) return `${s.slots[i].name} is not connected. Choose its device in the Cameras panel.`;
  s.next = i;
  save();
  return '';
}
const props = (i: number, layout: string) => ({ deviceId: s.slots[i].deviceId, label: s.slots[i].name, layout, pipCorner: s.corner, fadeMs: s.fade ? s.ms : 0,
  ...(s.slots[i].frame ? { zoom: s.slots[i].frame!.zoom, panX: s.slots[i].frame!.x, panY: s.slots[i].frame!.y } : {}) });
/** The switcher's two sources as they would be if camera `i` were live. */
export const look = (i: number) => [props(i, 'full'), ready(s.pip) && s.pip !== i ? props(s.pip, 'pip') : null] as const;
export function take(): string {
  if (!ready(s.next)) return 'Press 1 to 5 to choose a connected camera first.';
  const before = s.live;
  s.live = s.next;
  s.next = before;
  takeCamera(...look(s.live));
  save();
  return '';
}
export function off(): void {
  s.live = -1;
  takeCamera(null, null);
  save();
}

// ---- Camera helper: may only choose a named camera, zoom and frame it.
const plain: Frame = { zoom: 1, x: 0, y: 0 };
const show = (i: number) => { s.live = i; if (i >= 0) takeCamera(...look(i)); else takeCamera(null, null); save(); };
export async function helperCameras(): Promise<TeamCamera[]> {
  await start();
  return s.slots.map((x, i) => ({ slot: i, name: x.name, ready: ready(i), live: i === s.live, frame: x.frame ?? plain }));
}
export async function helperCamera(slot: number, frame: Frame): Promise<CameraBefore | null> {
  await start();
  if (!ready(slot)) return null;
  const before = { live: s.live, frame: s.slots[slot].frame ?? null };
  s.slots[slot].frame = { ...frame };
  if (s.next === slot) s.next = before.live;
  show(slot);
  return before;
}
/** Undo only while the helper's picture is still the one on screen. */
export async function helperCameraUndo(slot: number, frame: Frame, before: CameraBefore): Promise<boolean> {
  await start();
  const now = s.slots[slot].frame;
  if (s.live !== slot || !now || now.zoom !== frame.zoom || now.x !== frame.x || now.y !== frame.y) return false;
  if (before.frame) s.slots[slot].frame = before.frame;
  else delete s.slots[slot].frame;
  show(before.live);
  return true;
}
