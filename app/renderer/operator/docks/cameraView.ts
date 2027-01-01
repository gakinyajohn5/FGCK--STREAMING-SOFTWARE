/**
 * Full-screen camera view. It is a child window of the operator, so it shares the camera streams
 * (no camera is opened a second time) and draws Preview and Live with the same code as the operator's boxes.
 */
import { acquire, type StreamHandle } from '../../shared/mediaHub';
import { mountOutputPreview, type OutputPreviewHandle, type PreviewFrame } from '../../shared/outputPreview';
import { windowBridge } from '../../shared/stageBridge';
import { ctx } from '../core/ctx';
import { prefs } from '../core/prefs';
import { choose, look, present, ready, s, save, start, take, watch } from './cameraSwitcher';
import { draftScenes, previewScenes } from './scenes';

let view: Window | null = null;

/** Monitors the view may use. The projector's monitor is never offered (main refuses it too). */
export async function viewScreens(): Promise<[string, string][]> {
  const info = await window.studioApi?.getInfo();
  const displays = info?.displays ?? [];
  const second = displays.find((d) => !d.primary);
  const projector = info?.projectorDisplayId === null || info?.projectorDisplayId === undefined ? second?.id : info.projectorDisplayId;
  const free = displays.filter((d) => displays.length > 1 && d.id !== projector);
  return free.length ? free.map((d) => [String(d.id), d.label]) : [['0', 'In a window']];
}

export function openCameraView(display: string): string {
  view?.close();
  const win = window.open('about:blank', `cameraview-${display}`);
  if (!win) return 'The camera view cannot use that monitor. The projector may be on it.';
  view = win;
  void start().then(() => build(win));
  return '';
}

function build(win: Window): void {
  const doc = win.document;
  doc.title = 'Camera view';
  // The previews need the operator's styles, or logos and words are drawn at the wrong size.
  document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel="stylesheet"], style').forEach((sheet) => {
    const copy = sheet.cloneNode(true) as HTMLLinkElement | HTMLStyleElement;
    if ('href' in copy) copy.href = (sheet as HTMLLinkElement).href;
    doc.head.append(copy);
  });
  const make = <K extends 'div' | 'b' | 'video' | 'button' | 'label' | 'input' | 'select' | 'iframe'>(tag: K, css = ''): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    e.style.cssText = css;
    return e;
  };
  doc.body.style.cssText = 'margin:0;height:100vh;display:grid;grid-template-rows:auto 1fr auto auto;gap:8px;padding:8px;box-sizing:border-box;background:#000;color:#fff;font:16px system-ui,sans-serif;overflow:hidden';
  const message = make('div', 'min-height:20px;color:#ffd166');
  const pane = (title: string, color: string) => {
    const wrap = make('div', 'display:flex;flex-direction:column;min-width:0;align-items:center;justify-content:center');
    const head = make('b');
    head.textContent = title;
    const box = make('div', `width:100%;max-height:100%;aspect-ratio:16/9;border:4px solid ${color};position:relative;overflow:hidden`);
    wrap.append(head, box);
    return { wrap, box };
  };
  const pre = pane('PREVIEW (next)', '#30a46c');
  const live = pane('LIVE', '#e5484d');
  const top = make('div', 'display:grid;grid-template-columns:1fr 1fr;gap:8px;min-height:0');
  top.append(pre.wrap, live.wrap);

  let out: 'screen' | 'stream' = 'screen';
  const frame = (index: number): PreviewFrame => {
    const st = ctx.studio;
    return { output: out, songTitle: st.songTitle, slide: st.slides[index] ?? null, channel: st[out], overlays: st.overlays };
  };
  const nextScenes = () => { const [main, pip] = ready(s.next) ? look(s.next) : [null, null]; return previewScenes(main, pip); };
  const preBridge = {
    ...windowBridge(),
    getScenes: async () => nextScenes(),
    onScenes: (fn: (c: ReturnType<typeof previewScenes>) => void) => {
      const again = () => fn(nextScenes());
      const a = draftScenes.on(again), b = watch(again);
      return () => { a?.(); b(); };
    },
  };
  let panes: OutputPreviewHandle[] = [];
  const mount = () => {
    panes.forEach((p) => p.stop());
    panes = [
      mountOutputPreview(pre.box, out, () => frame(prefs.studioMode ? ctx.studio.previewIndex : ctx.studio.liveIndex), { fps: 15, bridge: preBridge }),
      mountOutputPreview(live.box, out, () => frame(ctx.studio.liveIndex), { fps: 15 }),
    ];
  };

  // TV graphics over both panes, as on the operator's own boxes.
  const graphics = async () => {
    const url = await (window.dockApi as unknown as { tvUrl?: () => Promise<string | null> } | undefined)?.tvUrl?.().catch(() => null);
    for (const box of [pre.box, live.box]) {
      let f = box.querySelector('iframe');
      if (!url) { f?.remove(); continue; }
      if (!f) { f = make('iframe', 'position:absolute;inset:0;width:100%;height:100%;border:0;pointer-events:none;z-index:5'); box.append(f); }
      const src = `${url}?view=screen&out=${out}`;
      if (f.getAttribute('src') !== src) f.src = src;
    }
  };

  const tiles = make('div', 'display:grid;grid-template-columns:repeat(5,1fr);gap:8px');
  let handles: StreamHandle[] = [];
  let paint = () => undefined as void;
  const buildTiles = () => {
    const old = handles;
    handles = [];
    const parts = s.slots.map((slot, i) => {
      const box = make('div', 'position:relative;aspect-ratio:16/9;cursor:pointer;background:#16181d;min-width:0');
      const video = make('video', 'width:100%;height:100%;object-fit:cover;display:block');
      video.muted = true;
      video.autoplay = true;
      const none = make('div', 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center');
      none.textContent = slot.deviceId ? `No signal — ${slot.name}` : 'No camera';
      const name = make('b', 'position:absolute;left:0;bottom:0;right:0;background:#000a;padding:2px 6px');
      box.append(video, none, name);
      video.onplaying = () => { none.style.display = 'none'; };
      if (present.includes(slot.deviceId)) {
        handles.push(acquire('camera', slot.deviceId, (stream) => {
          video.srcObject = stream;
          if (stream) void video.play().catch(() => undefined);
          else none.style.display = 'flex';
        }));
      }
      box.onclick = () => { message.textContent = choose(i); };
      box.ondblclick = () => { if (s.doubleClick && !(message.textContent = choose(i))) message.textContent = take(); };
      return { box, name };
    });
    old.forEach((h) => h.release()); // after acquiring, so a camera that stays is not reopened
    tiles.replaceChildren(...parts.map((p) => p.box));
    paint = () => parts.forEach(({ box, name }, i) => {
      box.style.outline = `5px solid ${i === s.live ? '#e5484d' : i === s.next ? '#30a46c' : '#333'}`;
      box.style.outlineOffset = '-5px';
      name.textContent = `${i + 1}. ${s.slots[i].name}${i === s.live ? ' — LIVE' : i === s.next ? ' — NEXT' : ''}`;
    });
    paint();
  };

  const takeButton = make('button', 'font:inherit;padding:10px 40px');
  takeButton.textContent = 'Take (Enter)';
  takeButton.onclick = () => { message.textContent = take(); };
  const double = make('input');
  double.type = 'checkbox';
  double.checked = s.doubleClick;
  double.onchange = () => { s.doubleClick = double.checked; save(); };
  const label = make('label');
  label.append(double, ' Double-click sends live');
  const channel = make('select', 'font:inherit');
  for (const [v, t] of [['screen', 'Show projector'], ['stream', 'Show stream']]) { const o = doc.createElement('option'); o.value = v; o.text = t; channel.add(o); }
  channel.onchange = () => { out = channel.value as typeof out; mount(); };
  const bar = make('div', 'display:flex;gap:24px;align-items:center;justify-content:center');
  bar.append(takeButton, label, channel);
  doc.body.replaceChildren(message, top, tiles, bar);

  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { win.close(); return; }
    if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    const m = /^(?:Digit|Numpad)([1-5])$/.exec(e.code);
    if (m) message.textContent = choose(Number(m[1]) - 1);
    else if (e.key === 'Enter') message.textContent = take();
    else return;
    e.preventDefault();
  });
  mount();
  buildTiles();
  const unwatch = watch((rebuild) => (rebuild ? buildTiles() : paint()));
  const timer = setInterval(() => {
    if (win.closed) { // the window has gone: free everything
      clearInterval(timer);
      unwatch();
      panes.forEach((p) => p.stop());
      handles.forEach((h) => h.release());
      return;
    }
    panes.forEach((p) => p.update());
    void graphics();
  }, 500);
}
