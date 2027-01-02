/** Five named cameras: live tiles, keys 1-5 choose the next one, Take puts it live. */
import { acquire, type StreamHandle } from '../../../shared/mediaHub';
import { dialogOpen, typing } from '../../core/ctx';
import { choose, devices, off, present, ready, s, save, start, take, watch } from '../cameraSwitcher';
import { openCameraView, viewScreens } from '../cameraView';
import type { AddonDock } from './shell';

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
    let closed = false;
    const handles: StreamHandle[] = [];
    const message = make('p');
    message.setAttribute('role', 'status');
    const tiles = make('div');
    const controls = make('div');
    let boxes: HTMLElement[] = [];
    const paint = () => boxes.forEach((b, i) => {
      const live = i === s.live, next = i === s.next;
      b.style.border = `3px solid ${live ? '#e5484d' : next ? '#30a46c' : '#3f4148'}`;
      const slot = s.slots[i];
      b.querySelector('b')!.textContent = `${i + 1}. ${slot.name}${live ? ' — LIVE' : next ? ' — NEXT' : ''}${slot.deviceId && !ready(i) ? ' — UNPLUGGED' : ''}`;
    });
    const pick = (i: number) => { message.textContent = choose(i); };

    const select = (options: [string, string][], value: string, change: (v: string) => void) => {
      const el = make('select');
      for (const [v, t] of options) el.add(new Option(t, v));
      el.value = value;
      el.onchange = () => change(el.value);
      return el;
    };
    const viewRow = make('div');
    void viewScreens().then((screens) => {
      const where = select(screens, screens[0]?.[0] ?? '0', () => undefined);
      viewRow.replaceChildren(make('button', { type: 'button', textContent: 'Open camera view', onclick: () => { message.textContent = openCameraView(where.value); } }), where);
    });
    const build = () => {
      handles.splice(0).forEach((h) => h.release());
      boxes = s.slots.map((slot, i) => {
        const box = make('div');
        const title = make('b');
        const video = make('video', { muted: true, autoplay: true, playsInline: true });
        video.style.cssText = 'width:100%;aspect-ratio:16/9;background:#131416;display:block;cursor:pointer';
        video.onclick = () => pick(i);
        if (present.includes(slot.deviceId)) handles.push(acquire('camera', slot.deviceId, (stream) => { video.srcObject = stream; }));
        const name = make('input', { type: 'text', value: slot.name, maxLength: 30, ariaLabel: `Name of camera ${i + 1}` });
        name.onchange = () => { slot.name = name.value.trim() || `Camera ${i + 1}`; save(); build(); };
        const options: [string, string][] = [['', 'No device'], ...devices.map((d): [string, string] => [d.id, d.label])];
        if (slot.deviceId && !present.includes(slot.deviceId)) options.push([slot.deviceId, 'Saved device (unplugged)']);
        box.append(title, video, name, select(options, slot.deviceId, (v) => { slot.deviceId = v; delete slot.frame; save(); build(); }));
        if (slot.frame) box.append(make('button', { type: 'button', textContent: 'Reset framing', onclick: () => { delete slot.frame; save(); build(); message.textContent = 'Framing resets when you next Take this camera.'; } }));
        return box;
      });
      tiles.replaceChildren(...boxes);
      const names: [string, string][] = [['-1', 'Off'], ...s.slots.map((x, i): [string, string] => [String(i), x.name])];
      controls.replaceChildren(
        make('button', { type: 'button', textContent: 'Take camera', onclick: () => { message.textContent = take(); } }),
        make('button', { type: 'button', textContent: 'Camera off', onclick: off }),
        select([['cut', 'Cut'], ['fade', 'Fade']], s.fade ? 'fade' : 'cut', (v) => { s.fade = v === 'fade'; save(); }),
        make('label', { textContent: ' Small picture: ' }),
        select(names, String(s.pip), (v) => { s.pip = Number(v); save(); }),
        select([['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']], s.corner, (v) => { s.corner = v; save(); }),
        viewRow,
        make('p', { textContent: 'Keys 1–5 choose the next camera. Small picture changes apply on Take.' }),
      );
      paint();
    };
    const unwatch = watch((rebuild) => { if (!closed) (rebuild ? build() : paint()); });
    const onKey = (e: KeyboardEvent) => {
      const m = /^(?:Digit|Numpad)([1-5])$/.exec(e.code);
      if (!m || e.defaultPrevented || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || typing() || dialogOpen()) return;
      e.preventDefault();
      pick(Number(m[1]) - 1);
    };
    window.addEventListener('keydown', onKey);
    body.append(controls, message, tiles);
    void start().then(() => { if (!closed) build(); }).catch(() => { message.textContent = 'Cameras could not be loaded.'; });
    return () => {
      closed = true;
      handles.splice(0).forEach((h) => h.release());
      window.removeEventListener('keydown', onKey);
      unwatch();
    };
  },
};
