import { CHURCH_PROFILE } from '../../../../../config/churchProfile';
/** Name over video banner: choose a WebM, type a name, place the words, Show or Hide. */
import { paintWords, readSpec, type BannerData, type BannerSpec } from '../../../shared/bannerLayer';
import { STAGE_H, STAGE_W } from '../../../shared/sceneLayout';
import type { AddonDock } from './shell';

export interface Person { name: string; role: string }
export interface BannerSettings {
  videoUrl: string;
  videoName: string;
  loop: boolean;
  target: 'screen' | 'stream' | 'both';
  x: number;
  y: number;
  size: number;
  colour: string;
  name: string;
  role: string;
  people: Person[];
}

/** Missing or damaged settings give safe defaults. */
export function readSettings(raw: unknown): BannerSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const s = readSpec(r);
  const people = (Array.isArray(r.people) ? r.people : [])
    .map((p) => readSpec(p))
    .filter((p) => p.name.trim())
    .slice(0, 200)
    .map((p) => ({ name: p.name, role: p.role }));
  return {
    videoUrl: s.videoUrl,
    videoName: typeof r.videoName === 'string' ? r.videoName.slice(0, 200) : '',
    loop: s.loop,
    target: r.target === 'screen' || r.target === 'stream' ? r.target : 'both',
    x: s.x, y: s.y, size: s.size, colour: s.colour, name: s.name, role: s.role,
    people,
  };
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), props);
const row = (...kids: (Node | string)[]): HTMLElement => {
  const d = make('div');
  Object.assign(d.style, { display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '6px' });
  d.append(...kids);
  return d;
};
const button = (label: string, act: () => void): HTMLButtonElement => make('button', { type: 'button', textContent: label, onclick: () => safe(act) });
function safe(act: () => unknown): void {
  try {
    const r = act();
    if (r instanceof Promise) r.catch((e) => console.error('banner', e));
  } catch (e) {
    console.error('banner', e);
  }
}

export const bannerDock: AddonDock = {
  id: 'banner',
  title: 'Banner',
  mount(body) {
    let s = readSettings(null);
    let live: { seq: number; target: BannerSettings['target'] } | null = null;
    let closed = false;

    const status = make('p', { textContent: 'Loading…' });
    const message = make('p');
    const videoLabel = make('span', { textContent: 'No video chosen' });
    const name = make('input', { type: 'text', placeholder: 'Name', maxLength: 80 });
    const role = make('input', { type: 'text', placeholder: 'Role, for example Guest speaker', maxLength: 120 });
    const people = make('select');
    const target = make('select');
    for (const [value, label] of [['both', 'Projector and stream'], ['screen', 'Projector only'], ['stream', 'Stream only']]) target.add(new Option(label, value));
    const loop = make('input', { type: 'checkbox' });
    const size = make('input', { type: 'range', min: '20', max: '120', step: '2' });
    const colour = make('input', { type: 'color' });

    // ---- preview: the same 1280x720 layout, scaled down
    const frame = make('div', { tabIndex: 0, title: 'Drag the words, or use the arrow keys' });
    Object.assign(frame.style, { position: 'relative', width: '100%', aspectRatio: '16 / 9', overflow: 'hidden', background: '#333', marginBottom: '6px', touchAction: 'none', cursor: 'move' });
    const stage = make('div');
    Object.assign(stage.style, { position: 'absolute', left: '0', top: '0', width: `${STAGE_W}px`, height: `${STAGE_H}px`, transformOrigin: '0 0' });
    const video = make('video', { muted: true, preload: 'auto' });
    Object.assign(video.style, { position: 'absolute', width: '100%', height: '100%', objectFit: 'contain' });
    const words = make('div');
    stage.append(video, words);
    frame.append(stage);
    let broken = true;
    const scale = () => frame.clientWidth / STAGE_W || 0.2;

    const spec = (seq: number): BannerSpec => ({
      seq, videoUrl: s.videoUrl, loop: s.loop, name: s.name.trim(), role: s.role.trim(), x: s.x, y: s.y, size: s.size, colour: s.colour,
    });
    const paint = () => {
      stage.style.transform = `scale(${scale()})`;
      paintWords(words, spec(0), broken);
      videoLabel.textContent = s.videoName || 'No video chosen';
    };
    const save = () => void window.dockApi?.save('banner', s).then((ok) => { if (!ok) message.textContent = 'These settings could not be saved.'; });
    const toPreviews = (message: unknown) => window.dispatchEvent(new window.CustomEvent('fgck-banner', { detail: message }));
    const send = () => {
      if (!live) return;
      const data: BannerData = { type: 'show', spec: spec(live.seq) };
      window.dockApi?.send({ dock: 'banner', target: live.target, data });
      toPreviews({ dock: 'banner', target: live.target, data });
    };
    const takeDown = () => {
      const message = { dock: 'banner' as const, target: 'both' as const, data: { type: 'hide' } satisfies BannerData };
      window.dockApi?.send(message);
      toPreviews(message);
    };
    const changed = () => { paint(); send(); };
    const move = (dx: number, dy: number) => {
      s.x = Math.min(0.95, Math.max(0, s.x + dx));
      s.y = Math.min(0.95, Math.max(0, s.y + dy));
      changed();
    };

    const loadVideo = () => {
      broken = true;
      message.textContent = '';
      video.removeAttribute('src');
      if (s.videoUrl) video.src = s.videoUrl;
      video.load();
      paint();
    };
    video.onloadeddata = () => {
      broken = false;
      message.textContent = video.videoWidth > 1920 || video.videoHeight > 1080
        ? `Warning: this video is ${video.videoWidth} x ${video.videoHeight}, larger than 1920 x 1080. It may stutter.`
        : '';
      if (Number.isFinite(video.duration)) video.currentTime = video.duration / 2; // show the settled picture
      paint();
    };
    video.onerror = () => {
      broken = true;
      message.textContent = 'This video is missing or cannot be read. The name will show on a plain bar.';
      paint();
    };

    let drag: { px: number; py: number } | null = null;
    frame.onpointerdown = (e) => { drag = { px: e.clientX, py: e.clientY }; frame.setPointerCapture?.(e.pointerId); frame.focus(); };
    frame.onpointermove = (e) => {
      if (!drag) return;
      const dx = (e.clientX - drag.px) / (scale() * STAGE_W);
      const dy = (e.clientY - drag.py) / (scale() * STAGE_H);
      drag = { px: e.clientX, py: e.clientY };
      safe(() => move(dx, dy));
    };
    frame.onpointerup = frame.onpointercancel = () => { if (drag) { drag = null; save(); } };
    frame.onkeydown = (e) => {
      const step = e.shiftKey ? 0.02 : 0.005;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (!d) return;
      e.preventDefault(); // so the app does not also change slide
      safe(() => { move(d[0], d[1]); save(); });
    };

    const listPeople = () => {
      people.replaceChildren(new Option(s.people.length ? 'Saved people…' : 'No saved people yet', ''));
      s.people.forEach((p, i) => people.add(new Option(p.role ? `${p.name} (${p.role})` : p.name, String(i))));
    };
    people.onchange = () => safe(() => {
      const p = people.value ? s.people[Number(people.value)] : undefined;
      if (!p) return;
      s.name = name.value = p.name;
      s.role = role.value = p.role;
      changed(); save();
    });
    name.oninput = () => safe(() => { s.name = name.value; changed(); });
    role.oninput = () => safe(() => { s.role = role.value; changed(); });
    name.onchange = role.onchange = () => safe(save);
    size.oninput = () => safe(() => { s.size = Number(size.value); changed(); });
    size.onchange = colour.onchange = () => safe(save);
    colour.oninput = () => safe(() => { s.colour = colour.value; changed(); });
    loop.onchange = () => safe(() => { s.loop = loop.checked; changed(); save(); });
    target.onchange = () => safe(() => {
      s.target = target.value as BannerSettings['target'];
      if (live) live.target = s.target;
      send(); save();
    });

    const choose = async () => {
      const api = window.studioApi;
      if (!api) return;
      const r = await api.pickMedia('video', false);
      if (closed || !r.ok) return;
      const file = r.value[0];
      if (!/\.webm$/i.test(file.name)) { message.textContent = 'Please choose a .webm video.'; return; }
      s.videoUrl = file.url;
      s.videoName = file.name;
      loadVideo(); send(); save();
    };
    // Ready-made wording: one click fills both boxes, then press the switch.
    const presets = row(...([['Welcome', CHURCH_PROFILE.shortName], ['Praise and Worship', 'Let us stand'], ['The Word', 'Sermon'], ['Tithes and Offering', 'Give cheerfully'],
      ['Prayer Time', 'Let us pray'], ['Announcements', 'Please listen'], ['Visitors', 'You are welcome'], ['God bless you', 'See you next Sunday']] as const).map(([name, role]) =>
      button(name, () => {
        for (const [i, value] of [name, role].entries()) {
          const box = Array.from(body.querySelectorAll<HTMLInputElement>('input[type=text], input:not([type])'))[i];
          if (!box) continue;
          box.value = value;
          box.dispatchEvent(new window.Event('input', { bubbles: true }));
          box.dispatchEvent(new window.Event('change', { bubbles: true }));
        }
      })));
    let shownAt = 0;
    // And the other way round: showing the TV lower third takes this banner down.
    const watch = setInterval(() => {
      if (!body.isConnected) { clearInterval(watch); return; }
      if (!live || Date.now() - shownAt < 2000) return;
      void (window.dockApi as unknown as { tvState?: () => Promise<{ showLt?: boolean }> }).tvState?.().then((d) => { if (live && d.showLt) hide(); });
    }, 700);
    const toggle = button('', () => (live ? hide() : show()));
    const paintToggle = () => {
      toggle.textContent = live ? 'Banner: ON' : 'Banner: OFF';
      toggle.className = `onoff ${live ? 'on' : 'off'}`;
    };
    paintToggle();
    const show = () => {
      if (!s.name.trim()) { status.textContent = 'Type a name first.'; return; }
      // Only one lower banner at a time: take the TV lower third down first.
      window.dockApi?.send({ dock: 'tvGraphics', target: 'both', data: { cmd: 'set', patch: { show: { showLt: false } } } });
      shownAt = Date.now();
      live = { seq: shownAt, target: s.target };
      send(); save();
      status.textContent = 'Banner is showing.';
      paintToggle();
    };
    const hide = () => {
      live = null;
      takeDown();
      status.textContent = 'Banner is hidden.';
      paintToggle();
    };

    const controls = make('fieldset', { disabled: true });
    Object.assign(controls.style, { border: '0', padding: '0', margin: '0', minWidth: '0' });
    controls.append(
      row(button('Choose video…', () => void safe(choose)), button('No video', () => { s.videoUrl = s.videoName = ''; loadVideo(); send(); save(); })),
      row(videoLabel),
      row(people),
      row(name, role),
      row(
        button('Save person', () => {
          const p = { name: s.name.trim(), role: s.role.trim() };
          if (!p.name) { status.textContent = 'Type a name first.'; return; }
          s.people = [...s.people.filter((x) => x.name !== p.name), p].sort((a, b) => a.name.localeCompare(b.name));
          listPeople(); save();
        }),
        button('Remove person', () => { s.people = s.people.filter((x) => x.name !== s.name.trim()); listPeople(); save(); }),
      ),
      frame,
      row(...([['←', -1, 0], ['→', 1, 0], ['↑', 0, -1], ['↓', 0, 1]] as const).map(([label, x, y]) => button(label, () => { move(x * 0.005, y * 0.005); save(); }))),
      row('Text size', size, 'Colour', colour),
      row(loop, 'Repeat the video'),
      row('Show on', target),
      presets,
      toggle,
    );
    body.append(controls, status, message);
    listPeople();
    paint();
    takeDown(); // nothing is showing when the dock opens (also clears a banner left by a reload)

    void (window.dockApi?.load('banner') ?? Promise.resolve(null)).catch(() => null).then((raw) => {
      if (closed) return;
      s = readSettings(raw);
      name.value = s.name; role.value = s.role; size.value = String(s.size); colour.value = s.colour;
      loop.checked = s.loop; target.value = s.target;
      controls.disabled = false;
      status.textContent = 'Banner is hidden.';
      paintToggle();
      listPeople();
      loadVideo();
    });
    // An output window opened after "Show" gets the banner within two seconds.
    const timer = setInterval(() => safe(send), 2000);
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(() => safe(paint)) : null;
    resize?.observe(frame);

    return () => {
      closed = true;
      clearInterval(timer);
      resize?.disconnect();
      live = null;
      takeDown();
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
    };
  },
};
