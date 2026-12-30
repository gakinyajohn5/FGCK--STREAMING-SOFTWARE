/** Five named cameras: live tiles, keys 1-5 choose the next one, Take puts it live. */
import { acquire, type StreamHandle } from '../../../shared/mediaHub';
import { listCameras } from '../../cameraSensor';
import { dialogOpen, typing } from '../../core/ctx';
import { takeCamera } from '../scenes';
import type { AddonDock } from './shell';

interface Slot { name: string; deviceId: string }
const fresh = () => ({ slots: Array.from({ length: 5 }, (_, i): Slot => ({ name: `Camera ${i + 1}`, deviceId: '' })), next: -1, live: -1, pip: -1, corner: 'br', fade: false, ms: 500 });
type Saved = ReturnType<typeof fresh>;

function read(raw: unknown): Saved {
  const d = fresh();
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Saved>;
  const index = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 5 ? (v as number) : -1);
  d.slots = d.slots.map((s, i) => {
    const x = Array.isArray(r.slots) ? r.slots[i] : null;
    return { name: typeof x?.name === 'string' && x.name.trim() ? x.name.slice(0, 30) : s.name, deviceId: typeof x?.deviceId === 'string' ? x.deviceId : '' };
  });
  return { ...d, next: index(r.next), live: index(r.live), pip: index(r.pip), corner: ['tl', 'tr', 'bl', 'br'].includes(r.corner as string) ? r.corner as string : 'br', fade: r.fade === true, ms: Math.min(2000, Math.max(100, Number(r.ms) || 500)) };
}

const connected = async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').map((d) => d.deviceId);

/** Warns when any camera is unplugged, whether or not the Cameras panel is open. */
export function watchCameras(): void {
  let known: string[] = [];
  const note = document.createElement('div');
  note.setAttribute('role', 'alert');
  note.style.cssText = 'position:fixed;left:50%;bottom:40px;transform:translateX(-50%);z-index:9999;background:#b3261e;color:#fff;padding:10px 16px;border-radius:4px;cursor:pointer';
  note.onclick = () => note.remove();
  const check = async () => {
    const now = await connected();
    if (known.some((id) => !now.includes(id))) {
      note.textContent = 'A camera was unplugged. Check its cable. (Click to close)';
      document.body.append(note);
    } else if (now.length > known.length) note.remove();
    known = now;
  };
  void check();
  navigator.mediaDevices?.addEventListener('devicechange', () => void check());
}

const make = <K extends 'div' | 'p' | 'b' | 'video' | 'input' | 'select' | 'button' | 'label'>(tag: K, props: object = {}): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), props) as HTMLElementTagNameMap[K];

export const camerasDock: AddonDock = {
  id: 'cameras',
  title: 'Cameras',
  mount(body) {
    let s = fresh();
    let closed = false;
    let present: string[] = [];
    let devices: { id: string; label: string }[] = [];
    const handles: StreamHandle[] = [];
    const message = make('p');
    message.setAttribute('role', 'status');
    const tiles = make('div');
    const controls = make('div');
    const save = () => void window.dockApi?.save('cameras', s).then((ok) => { if (!ok) message.textContent = 'Camera settings were not saved.'; });
    const ready = (i: number) => i >= 0 && present.includes(s.slots[i].deviceId);
    let boxes: HTMLElement[] = [];
    const paint = () => boxes.forEach((b, i) => {
      const live = i === s.live, next = i === s.next;
      b.style.border = `3px solid ${live ? '#e5484d' : next ? '#30a46c' : '#3f4148'}`;
      const slot = s.slots[i];
      b.querySelector('b')!.textContent = `${i + 1}. ${slot.name}${live ? ' — LIVE' : next ? ' — NEXT' : ''}${slot.deviceId && !ready(i) ? ' — UNPLUGGED' : ''}`;
    });
    const choose = (i: number) => {
      if (!ready(i)) { message.textContent = `${s.slots[i].name} is not connected. Choose its device below the picture.`; return; }
      s.next = i; message.textContent = ''; save(); paint();
    };
    const take = () => {
      if (!ready(s.next)) { message.textContent = 'Press 1 to 5 to choose a connected camera first.'; return; }
      const props = (i: number, layout: string) => ({ deviceId: s.slots[i].deviceId, label: s.slots[i].name, layout, pipCorner: s.corner, fadeMs: s.fade ? s.ms : 0 });
      const before = s.live;
      s.live = s.next;
      s.next = before;
      takeCamera(props(s.live, 'full'), ready(s.pip) && s.pip !== s.live ? props(s.pip, 'pip') : null);
      save(); paint();
    };
    const off = () => { s.live = -1; takeCamera(null, null); save(); paint(); };

    const select = (options: [string, string][], value: string, change: (v: string) => void) => {
      const el = make('select');
      for (const [v, t] of options) el.add(new Option(t, v));
      el.value = value;
      el.onchange = () => change(el.value);
      return el;
    };
    const build = () => {
      handles.splice(0).forEach((h) => h.release());
      boxes = s.slots.map((slot, i) => {
        const box = make('div');
        const title = make('b');
        const video = make('video', { muted: true, autoplay: true, playsInline: true });
        video.style.cssText = 'width:100%;aspect-ratio:16/9;background:#131416;display:block;cursor:pointer';
        video.onclick = () => choose(i);
        if (present.includes(slot.deviceId)) handles.push(acquire('camera', slot.deviceId, (stream) => { video.srcObject = stream; }));
        const name = make('input', { type: 'text', value: slot.name, maxLength: 30, ariaLabel: `Name of camera ${i + 1}` });
        name.onchange = () => { slot.name = name.value.trim() || `Camera ${i + 1}`; save(); build(); };
        const options: [string, string][] = [['', 'No device'], ...devices.map((d): [string, string] => [d.id, d.label])];
        if (slot.deviceId && !present.includes(slot.deviceId)) options.push([slot.deviceId, 'Saved device (unplugged)']);
        box.append(title, video, name, select(options, slot.deviceId, (v) => { slot.deviceId = v; save(); build(); }));
        return box;
      });
      tiles.replaceChildren(...boxes);
      const names: [string, string][] = [['-1', 'Off'], ...s.slots.map((x, i): [string, string] => [String(i), x.name])];
      controls.replaceChildren(
        make('button', { type: 'button', textContent: 'Take camera', onclick: take }),
        make('button', { type: 'button', textContent: 'Camera off', onclick: off }),
        select([['cut', 'Cut'], ['fade', 'Fade']], s.fade ? 'fade' : 'cut', (v) => { s.fade = v === 'fade'; save(); }),
        make('label', { textContent: ' Small picture: ' }),
        select(names, String(s.pip), (v) => { s.pip = Number(v); save(); }),
        select([['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']], s.corner, (v) => { s.corner = v; save(); }),
        make('p', { textContent: 'Keys 1–5 choose the next camera. Small picture changes apply on Take.' }),
      );
      paint();
    };
    const refresh = async () => {
      devices = await listCameras();
      present = devices.map((d) => d.id);
      if (!closed) build();
    };
    const onChange = () => void refresh();
    const onKey = (e: KeyboardEvent) => {
      const m = /^(?:Digit|Numpad)([1-5])$/.exec(e.code);
      if (!m || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || typing() || dialogOpen()) return;
      e.preventDefault();
      choose(Number(m[1]) - 1);
    };
    window.addEventListener('keydown', onKey);
    navigator.mediaDevices?.addEventListener('devicechange', onChange);
    body.append(controls, message, tiles);
    void window.dockApi?.load('cameras').then((raw) => { s = read(raw); return refresh(); }).catch(() => { message.textContent = 'Cameras could not be loaded.'; });
    return () => {
      closed = true;
      handles.splice(0).forEach((h) => h.release());
      window.removeEventListener('keydown', onKey);
      navigator.mediaDevices?.removeEventListener('devicechange', onChange);
    };
  },
};
