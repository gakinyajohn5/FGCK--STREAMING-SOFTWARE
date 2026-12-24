/**
 * The settings of ONE source plus its LIVE VIEW, shown together. The Add Source window (mode 'add') and the
 * Properties window (mode 'edit') both use this, so a source looks and behaves the same in both.
 *   settings = the fields (left)      live = what the source looks like right now (right)
 * The editor changes the `draft` source it is given; the window around it decides when to keep it.
 */
import type { SceneCollection, Source } from '../../../shared/scenes';
import { createOnlinePlayer } from '../../shared/onlineVideoPlayer';
import { formatClock, parseVideoLink } from '../../shared/onlineVideo';
import type { AudioTo } from '../../shared/onlineVideo';
import { WORDS_LAYOUTS, readWordsProps, wordsRect } from '../../shared/sceneLayout';
import type { WordsLayout } from '../../shared/sceneLayout';
import { applyCameraLook, cameraControls } from './cameraControls';
import { captureChooser } from './captureView';
import { t } from './i18n';
import { mediaPreview, pickFiles, type PickKind, type Picked, type PreviewHandle } from './pickers';
import { baseName, boolProp, h, isHttpUrl, line, numberProp, strProp } from './sourceKit';

export interface SourceEditor {
  settings: HTMLElement;
  live: HTMLElement;
  /** Null when the source can be saved; otherwise a plain-words reason. */
  issue(): string | null;
  /** The editor already has "Visible" and "Show on" (camera): the window must not show them twice. */
  ownsVisibility: boolean;
  dispose(): void;
}

export interface EditorOptions {
  col: SceneCollection;
  mode: 'add' | 'edit';
  /** Something changed: refresh the Add button. */
  onChange(): void;
  /** A file was chosen: the window may offer its name as the source name. */
  suggestName?(name: string): void;
  /** Offered when a video cannot be embedded: switch the Add Source window to another type (e.g. 'window'). */
  switchType?(type: string): void;
}

interface NdiCapable {
  listNdiSources?: () => Promise<{ ok: true; value: { name: string }[] } | { ok: false; reason?: string }>;
}

export function buildEditor(draft: Source, opts: EditorOptions): SourceEditor {
  const s = draft;
  const settings = h('div', 'se-settings');
  const live = h('div', 'se-live');
  const cleanups: (() => void)[] = [];
  let issue: () => string | null = () => null;
  let ownsVisibility = false;
  const changed = () => opts.onChange();
  const type = s.type as string;

  const setLive = (...nodes: (Node | string)[]) => live.replaceChildren(...nodes);
  const input = (kind: string, value: string, cls = ''): HTMLInputElement => {
    const e = h('input', cls);
    e.type = kind;
    e.value = value;
    return e;
  };
  const hint = (text: string) => h('p', 'se-hint', text);

  /** Choose-file button + big preview, shared by image, media. */
  const filePicker = (kind: PickKind, key: 'url', accept: (p: Picked) => boolean): void => {
    let handle: PreviewHandle | null = null;
    let previewOnly = false;
    const showFile = (url: string, k: Picked['kind'], name: string) => {
      handle?.stop();
      handle = mediaPreview(url, k, name);
      setLive(handle.el);
    };
    const browse = h('button', 'as-btn', t('op.file.browse'));
    browse.type = 'button';
    const chosen = h('span', 'se-file', strProp(s, key) ? decodeURIComponent(strProp(s, key).split('/').pop() ?? '') : t('op.file.none'));
    browse.onclick = async () => {
      const r = await pickFiles(kind, false);
      const f = r.files.find(accept);
      if (!f) {
        if (r.files.length) chosen.textContent = t('op.file.wrongKind');
        return;
      }
      s.props[key] = f.url;
      previewOnly = r.previewOnly;
      chosen.textContent = f.name;
      showFile(f.url, f.kind, f.name);
      opts.suggestName?.(baseName(f.name));
      changed();
    };
    settings.append(line(t('op.file'), (() => { const w = h('span', 'se-filebox'); w.append(browse, chosen); return w; })()));
    const current = strProp(s, key);
    if (current) showFile(current, kind === 'audio' ? 'audio' : type === 'media' ? 'video' : 'image', '');
    else setLive(hint(t('op.file.noneYet')));
    issue = () => (previewOnly ? t('op.file.previewOnly') : strProp(s, key) ? null : t('op.file.needFile'));
    cleanups.push(() => handle?.stop());
  };

  switch (type) {
    case 'colour': {
      const color = strProp(s, 'color', '#000000');
      s.props.color = color;
      const picker = input('color', /^#[0-9a-f]{6}$/i.test(color) ? color : '#000000');
      const hex = input('text', color);
      const swatch = h('div', 'se-swatch');
      swatch.style.background = color;
      const set = (v: string) => {
        s.props.color = v;
        swatch.style.background = v;
        changed();
      };
      picker.oninput = () => { hex.value = picker.value; set(picker.value); };
      hex.onchange = () => {
        if (/^#[0-9a-f]{6}$/i.test(hex.value.trim())) { picker.value = hex.value.trim(); set(hex.value.trim()); }
        else hex.value = String(s.props.color);
      };
      settings.append(line(t('op.colour'), picker), line(t('op.colour.hex'), hex));
      setLive(swatch);
      break;
    }
    case 'text': {
      s.props.text = strProp(s, 'text');
      s.props.size = numberProp(s, 'size', 48);
      s.props.color = strProp(s, 'color', '#ffffff');
      s.props.bold = boolProp(s, 'bold', false);
      s.props.align = strProp(s, 'align', 'center');
      const stage = h('div', 'se-textstage');
      const words = h('div', 'se-textwords');
      stage.append(words);
      const paint = () => {
        const k = stage.clientWidth > 0 ? stage.clientWidth / 1280 : 0.3;
        words.textContent = String(s.props.text) || t('op.text.sample');
        Object.assign(words.style, { fontSize: `${Number(s.props.size) * k}px`, color: String(s.props.color), fontWeight: s.props.bold ? '700' : '400', textAlign: String(s.props.align) });
      };
      const ro = new ResizeObserver(paint);
      ro.observe(stage);
      cleanups.push(() => ro.disconnect());
      const area = h('textarea');
      area.rows = 3;
      area.value = String(s.props.text);
      area.oninput = () => { s.props.text = area.value; paint(); changed(); };
      const size = input('number', String(s.props.size));
      size.min = '8'; size.max = '300';
      size.onchange = () => { s.props.size = Math.min(300, Math.max(8, Number(size.value) || 48)); paint(); changed(); };
      const color = input('color', String(s.props.color));
      color.oninput = () => { s.props.color = color.value; paint(); changed(); };
      const bold = input('checkbox', '');
      bold.checked = Boolean(s.props.bold);
      bold.onchange = () => { s.props.bold = bold.checked; paint(); changed(); };
      const align = h('select');
      for (const a of ['left', 'center', 'right']) align.append(new Option(t(`op.text.${a}`), a));
      align.value = String(s.props.align);
      align.onchange = () => { s.props.align = align.value; paint(); changed(); };
      settings.append(line(t('op.text'), area), line(t('op.text.size'), size), line(t('op.colour'), color), line(t('op.text.bold'), bold), line(t('op.text.align'), align));
      // ---- lower third style (verses, song lines, names): bar + strip, auto-fit, animated in and out
      const lt = input('checkbox', '');
      lt.checked = boolProp(s, 'lt', false);
      const ltBox = h('div', 'se-lt');
      const ltBar = input('color', /^#[0-9a-f]{6}$/i.test(strProp(s, 'ltBar')) ? strProp(s, 'ltBar') : '#d4a017');
      const ltChurch = input('checkbox', '');
      ltChurch.checked = strProp(s, 'ltBar') === '';
      const ltStrip = input('range', String(numberProp(s, 'ltStrip', 0.55)));
      ltStrip.min = '0'; ltStrip.max = '1'; ltStrip.step = '0.05';
      const ltAnim = h('select');
      for (const a of ['fade', 'slide', 'none']) ltAnim.append(new Option(t(`op.lt.anim.${a}`), a));
      ltAnim.value = ['slide', 'none'].includes(strProp(s, 'ltAnim')) ? strProp(s, 'ltAnim') : 'fade';
      const ltSecs = input('number', String(numberProp(s, 'ltSeconds', 8)));
      ltSecs.min = '1'; ltSecs.max = '600';
      const ltSync = () => {
        ltBox.hidden = !lt.checked;
        ltBar.disabled = ltChurch.checked;
        s.props.lt = lt.checked;
        s.props.ltBar = ltChurch.checked ? '' : ltBar.value;
        s.props.ltStrip = Number(ltStrip.value);
        s.props.ltAnim = ltAnim.value;
        s.props.ltSeconds = Math.min(600, Math.max(1, Number(ltSecs.value) || 8));
        stage.classList.toggle('lt', lt.checked);
        changed();
      };
      lt.onchange = () => {
        // A new lower third starts as a strip near the bottom (only while adding: Properties keeps the place you set).
        if (lt.checked && opts.mode === 'add' && s.x === 0 && s.y === 0 && s.w === 0.5 && s.h === 0.5) { s.x = 0.04; s.y = 0.74; s.w = 0.92; s.h = 0.2; s.props.align = 'left'; align.value = 'left'; }
        if (lt.checked && opts.mode === 'add') s.props.live = false; // a new lower third waits off air until "Show" is pressed
        ltSync();
        paint();
      };
      for (const e of [ltBar, ltChurch, ltStrip, ltAnim, ltSecs]) e.onchange = ltSync;
      ltBox.append(line(t('op.lt.bar'), ltBar), line(t('op.lt.useChurch'), ltChurch), line(t('op.lt.strip'), ltStrip), line(t('op.lt.anim'), ltAnim), line(t('op.lt.seconds'), ltSecs));
      settings.append(line(t('op.lt.style'), lt), ltBox);
      ltBox.hidden = !lt.checked;
      setLive(stage);
      paint();
      break;
    }
    case 'browser': {
      s.props.url = strProp(s, 'url', 'https://');
      const url = input('url', String(s.props.url));
      const note = h('div', 'se-browser');
      const paint = () => {
        note.replaceChildren(h('p', 'se-hint', t('op.browser.note')), h('p', 'se-url', String(s.props.url)));
      };
      url.onchange = () => { s.props.url = url.value.trim(); paint(); changed(); };
      url.oninput = () => { s.props.url = url.value.trim(); changed(); };
      settings.append(line(t('op.browser.url'), url));
      setLive(note);
      paint();
      issue = () => (isHttpUrl(String(s.props.url)) ? null : t('op.browser.need'));
      break;
    }
    case 'image':
      filePicker('image', 'url', (p) => p.kind === 'image');
      break;
    case 'media': {
      s.props.loop = boolProp(s, 'loop', true);
      s.props.muted = boolProp(s, 'muted', false);
      s.props.volume = numberProp(s, 'volume', 1);
      filePicker('any', 'url', (p) => p.kind === 'video' || p.kind === 'audio');
      const loop = input('checkbox', '');
      loop.checked = Boolean(s.props.loop);
      loop.onchange = () => { s.props.loop = loop.checked; changed(); };
      const muted = input('checkbox', '');
      muted.checked = Boolean(s.props.muted);
      muted.onchange = () => { s.props.muted = muted.checked; changed(); };
      const volume = input('range', String(s.props.volume));
      volume.min = '0'; volume.max = '1'; volume.step = '0.05';
      volume.onchange = () => { s.props.volume = Number(volume.value); changed(); };
      settings.append(line(t('op.media.loop'), loop), line(t('op.media.muted'), muted), line(t('op.media.volume'), volume));
      break;
    }
    case 'slideshow': {
      let urls: string[] = [];
      try {
        const parsed: unknown = JSON.parse(strProp(s, 'urls', '[]'));
        urls = Array.isArray(parsed) ? parsed.filter((u): u is string => typeof u === 'string') : [];
      } catch {
        urls = [];
      }
      s.props.seconds = numberProp(s, 'seconds', 8);
      let previewOnly = false;
      let selected = 0;
      let handle: PreviewHandle | null = null;
      const strip = h('div', 'se-strip');
      const save = () => { s.props.urls = JSON.stringify(urls); changed(); };
      const paint = () => {
        handle?.stop();
        selected = Math.min(selected, Math.max(0, urls.length - 1));
        if (urls.length === 0) setLive(hint(t('op.file.noneYet')));
        else { handle = mediaPreview(urls[selected], 'image'); setLive(handle.el); }
        strip.replaceChildren(...urls.map((u, i) => {
          const b = h('button', `se-thumb${i === selected ? ' sel' : ''}`);
          b.type = 'button';
          const img = h('img');
          img.src = u; img.alt = '';
          const x = h('span', 'se-x', '×');
          x.title = t('op.file.remove');
          x.onclick = (e) => { e.stopPropagation(); urls.splice(i, 1); save(); paint(); };
          b.append(img, x);
          b.onclick = () => { selected = i; paint(); };
          return b;
        }));
      };
      const browse = h('button', 'as-btn', t('op.file.browseMany'));
      browse.type = 'button';
      browse.onclick = async () => {
        const r = await pickFiles('image', true);
        const add = r.files.filter((f) => f.kind === 'image');
        if (!add.length) return;
        if (r.previewOnly) previewOnly = true;
        urls = [...urls, ...add.map((f) => f.url)].slice(0, 60);
        selected = urls.length - 1;
        if (urls.length === add.length) opts.suggestName?.(baseName(add[0].name));
        save();
        paint();
      };
      const seconds = input('number', String(s.props.seconds));
      seconds.min = '1'; seconds.max = '600';
      seconds.onchange = () => { s.props.seconds = Math.min(600, Math.max(1, Number(seconds.value) || 8)); changed(); };
      settings.append(line(t('op.files'), browse), strip, line(t('op.slideshow.seconds'), seconds));
      paint();
      issue = () => (previewOnly ? t('op.file.previewOnly') : urls.length ? null : t('op.file.needFiles'));
      cleanups.push(() => handle?.stop());
      break;
    }
    case 'camera': {
      ownsVisibility = true;
      const video = h('video');
      video.autoplay = true; video.muted = true; video.playsInline = true;
      const wrap = h('div', 'se-camera');
      wrap.append(video);
      let stream: MediaStream | undefined;
      let closed = false;
      let token = 0;
      const stop = () => { stream?.getTracks().forEach((tr) => tr.stop()); stream = undefined; };
      const look = () => applyCameraLook(video, s);
      const device = h('select');
      const fill = async () => {
        try {
          const found = (await navigator.mediaDevices.enumerateDevices()).filter((x) => x.kind === 'videoinput' && x.deviceId);
          if (closed) return;
          device.replaceChildren(new Option(t('op.device.default'), ''), ...found.map((x, i) => new Option(x.label || `${t('op.cam.cam')} ${i + 1}`, x.deviceId)));
          device.value = strProp(s, 'deviceId');
        } catch {
          device.replaceChildren(new Option(t('op.device.default'), ''));
        }
      };
      const open = async () => {
        const mine = ++token;
        stop();
        try {
          const id = strProp(s, 'deviceId');
          const next = await navigator.mediaDevices.getUserMedia({ video: id ? { deviceId: { exact: id } } : true });
          if (closed || mine !== token) { next.getTracks().forEach((tr) => tr.stop()); return; }
          stream = next;
          video.srcObject = next;
          look();
          setLive(wrap);
        } catch {
          if (!closed && mine === token) setLive(hint(t('op.cam.failed')));
        }
      };
      device.onchange = () => {
        s.props.deviceId = device.value;
        s.props.label = device.selectedOptions[0]?.text ?? '';
        void open();
        changed();
      };
      settings.append(line(t('op.device'), device), cameraControls(s, { change: changed, input: look }));
      void fill();
      void open().then(fill); // device names appear once the camera is allowed
      cleanups.push(() => { closed = true; token++; stop(); });
      break;
    }
    case 'display':
    case 'window': {
      const chooser = captureChooser(type, { sourceId: strProp(s, 'sourceId'), label: strProp(s, 'label') }, (id, label) => {
        s.props.sourceId = id;
        s.props.label = label.slice(0, 120);
        opts.suggestName?.(label.slice(0, 100));
        changed();
      });
      settings.append(chooser.settings);
      // The chooser builds its own live element, so the editor hands that one out (see captureEditor).
      cleanups.push(chooser.dispose);
      return captureEditor(s, settings, chooser, opts, cleanups);
    }
    case 'ndi': {
      const list = h('div', 'ndi-list');
      const status = h('p', 'se-hint');
      const refresh = h('button', 'as-btn small', t('op.cap.refresh'));
      refresh.type = 'button';
      let usable = false;
      let reason = t('op.ndi.checking');
      const paintLive = () => setLive(hint(strProp(s, 'ndiName') ? t('op.ndi.liveNote', { name: strProp(s, 'ndiName') }) : t('op.ndi.pick')));
      const load = async () => {
        status.textContent = t('op.cap.loading');
        const api = window.studioApi as unknown as NdiCapable | undefined;
        let r: Awaited<ReturnType<NonNullable<NdiCapable['listNdiSources']>>> = { ok: false, reason: t('op.ndi.notBuilt') };
        try {
          if (typeof api?.listNdiSources === 'function') r = await api.listNdiSources();
        } catch {
          r = { ok: false, reason: t('op.ndi.notBuilt') };
        }
        if (!r.ok) {
          usable = false;
          reason = (r.reason && r.reason.trim()) || t('op.ndi.notBuilt');
          status.textContent = reason;
          list.replaceChildren();
          changed();
          return;
        }
        usable = true;
        status.textContent = r.value.length ? '' : t('op.ndi.none');
        list.replaceChildren(...r.value.map((n) => {
          const b = h('button', `as-tile${n.name === strProp(s, 'ndiName') ? ' sel' : ''}`, n.name);
          b.type = 'button';
          b.onclick = () => {
            s.props.ndiName = n.name.slice(0, 200);
            opts.suggestName?.(n.name.slice(0, 100));
            list.querySelectorAll('.as-tile').forEach((x) => x.classList.toggle('sel', x === b));
            paintLive();
            changed();
          };
          return b;
        }));
        changed();
      };
      refresh.onclick = () => void load();
      settings.append(refresh, status, list);
      paintLive();
      void load();
      issue = () => (!usable ? reason : strProp(s, 'ndiName') ? null : t('op.ndi.pick'));
      break;
    }
    case 'scene': {
      const others = opts.col.scenes.filter((x) => x.id !== opts.col.activeSceneId);
      const pick = h('select');
      pick.append(...others.map((x) => new Option(x.name, x.id)));
      if (!strProp(s, 'sceneId') && others[0]) s.props.sceneId = others[0].id;
      pick.value = strProp(s, 'sceneId');
      const paint = () => {
        const target = opts.col.scenes.find((x) => x.id === s.props.sceneId);
        setLive(target ? h('p', 'se-hint', t('op.scene.contains', { list: target.sources.map((x) => x.name).join(', ') || '—' })) : hint(t('op.scene.none')));
      };
      pick.onchange = () => { s.props.sceneId = pick.value; paint(); changed(); };
      settings.append(line(t('op.scene'), pick));
      paint();
      issue = () => (others.length ? null : t('op.scene.none'));
      break;
    }
    case 'audioInput': {
      const meter = h('div', 'se-meter');
      const fillBar = h('i');
      meter.append(fillBar);
      let stream: MediaStream | undefined;
      let ctxAudio: AudioContext | undefined;
      let raf = 0;
      let closed = false;
      let token = 0;
      const stop = () => {
        cancelAnimationFrame(raf);
        stream?.getTracks().forEach((tr) => tr.stop());
        void ctxAudio?.close().catch(() => undefined);
        stream = undefined; ctxAudio = undefined;
        fillBar.style.width = '0%';
      };
      const open = async () => {
        const mine = ++token;
        stop();
        try {
          const id = strProp(s, 'deviceId');
          const next = await navigator.mediaDevices.getUserMedia({ audio: id ? { deviceId: { exact: id } } : true });
          if (closed || mine !== token) { next.getTracks().forEach((tr) => tr.stop()); return; }
          stream = next;
          ctxAudio = new AudioContext();
          const an = ctxAudio.createAnalyser();
          an.fftSize = 512;
          ctxAudio.createMediaStreamSource(next).connect(an);
          const buf = new Uint8Array(an.fftSize);
          const tick = () => {
            an.getByteTimeDomainData(buf);
            let peak = 0;
            for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
            fillBar.style.width = `${Math.min(100, (peak / 128) * 140)}%`;
            raf = requestAnimationFrame(tick);
          };
          tick();
        } catch {
          if (!closed && mine === token) setLive(hint(t('op.audio.failed')));
        }
      };
      const device = h('select');
      const fill = async () => {
        try {
          const found = (await navigator.mediaDevices.enumerateDevices()).filter((x) => x.kind === 'audioinput' && x.deviceId);
          if (closed) return;
          device.replaceChildren(new Option(t('op.device.default'), ''), ...found.map((x, i) => new Option(x.label || `${t('op.audio.mic')} ${i + 1}`, x.deviceId)));
          device.value = strProp(s, 'deviceId');
        } catch {
          device.replaceChildren(new Option(t('op.device.default'), ''));
        }
      };
      device.onchange = () => { s.props.deviceId = device.value; s.props.label = device.selectedOptions[0]?.text ?? ''; void open(); changed(); };
      settings.append(line(t('op.device'), device));
      setLive(meter, hint(t('op.audio.note')));
      void fill();
      void open().then(fill);
      cleanups.push(() => { closed = true; token++; stop(); });
      break;
    }
    case 'words': {
      // The built-in words source or a duplicate of it: layout per output (use "Show on" and Duplicate for two different ones).
      const w = readWordsProps(s.props);
      s.props.layout = w.layout;
      const layout = h('select');
      for (const l of WORDS_LAYOUTS) layout.append(new Option(t(`op.w.layout.${l}`), l));
      layout.value = w.layout;
      const bar = input('color', /^#[0-9a-f]{6}$/i.test(w.barColour) ? w.barColour : '#d4a017');
      const church = input('checkbox', '');
      church.checked = w.barColour === '';
      const strip = input('range', String(w.stripOpacity));
      strip.min = '0'; strip.max = '1'; strip.step = '0.05';
      const anim = h('select');
      for (const a of ['fade', 'slide', 'none']) anim.append(new Option(t(`op.lt.anim.${a}`), a));
      anim.value = w.anim;
      const stripBox = h('div', 'se-lt');
      stripBox.append(line(t('op.lt.bar'), bar), line(t('op.lt.useChurch'), church), line(t('op.lt.strip'), strip), line(t('op.lt.anim'), anim));
      const diagram = h('div', 'se-wdiagram');
      const paint = () => {
        const l = layout.value as WordsLayout;
        const r = wordsRect({ x: 0, y: 0, w: 1, h: 1 }, l);
        const mark = h('i');
        Object.assign(mark.style, { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
        diagram.replaceChildren(mark, h('span', '', t(`op.w.layout.${l}`)));
        stripBox.hidden = l !== 'lowerThird' && l !== 'topBar';
      };
      const save = () => {
        s.props.layout = layout.value;
        s.props.barColour = church.checked ? '' : bar.value;
        s.props.stripOpacity = Number(strip.value);
        s.props.anim = anim.value;
        bar.disabled = church.checked;
        paint();
        changed();
      };
      for (const e of [layout, bar, church, strip, anim]) e.onchange = save;
      bar.disabled = church.checked;
      settings.append(line(t('op.w.layout'), layout), stripBox, hint(t('op.w.hint')));
      setLive(diagram);
      paint();
      break;
    }
    case 'video-online': {
      s.props.url = strProp(s, 'url');
      s.props.playing = boolProp(s, 'playing', false);
      s.props.volume = numberProp(s, 'volume', 1);
      s.props.muted = boolProp(s, 'muted', false);
      s.props.hideWhenFinished = boolProp(s, 'hideWhenFinished', false);
      s.props.audioTo = ['stream', 'both', 'none'].includes(strProp(s, 'audioTo')) ? strProp(s, 'audioTo') : 'screen';
      const url = input('url', strProp(s, 'url'));
      url.placeholder = t('op.ov.placeholder');
      const status = h('p', 'se-hint');
      const problem = h('div', 'se-videomsg');
      problem.hidden = true;
      // The live view is a REAL player (the official embed). Its buttons only drive this preview, never the outputs.
      const pv = { playing: false, muted: true, seekSec: 0, seekNonce: 0 };
      const player = createOnlinePlayer({ channel: () => 'screen', preview: false, live: true });
      const frame = h('div', 'se-video');
      frame.append(player.el);
      const playBtn = h('button', 'as-btn small', t('op.ov.play'));
      playBtn.type = 'button';
      const soundBtn = h('button', 'as-btn small', t('op.ov.previewSoundOff'));
      soundBtn.type = 'button';
      const seek = input('range', '0');
      seek.min = '0'; seek.max = '0'; seek.step = '1'; seek.disabled = true;
      const clock = h('span', 'se-clock', '0:00 / 0:00');
      const bar = h('div', 'se-videobar');
      bar.append(playBtn, seek, clock, soundBtn);
      const push = () => player.update({ ...s.props, playing: pv.playing, muted: pv.muted, seekSec: pv.seekSec, seekNonce: pv.seekNonce, audioTo: 'screen', hideWhenFinished: false });
      const paint = () => {
        const link = parseVideoLink(strProp(s, 'url'));
        const st = player.status();
        status.textContent = link.ok ? t(`op.ov.ok.${link.provider}`, { id: link.id }) : link.reason === 'empty' ? t('op.ov.need') : t(`op.ov.reason.${link.reason}`);
        const bad = link.ok && st.problem !== null;
        problem.hidden = !bad;
        if (bad && st.problem) {
          const text = h('p', '', t(`op.ov.cannot.${st.problem}`));
          problem.replaceChildren(text);
          if (opts.switchType) {
            const alt = h('button', 'as-btn small', t('op.ov.captureInstead'));
            alt.type = 'button';
            alt.onclick = () => opts.switchType?.('window');
            problem.append(alt);
          }
        }
        playBtn.textContent = pv.playing && st.playState !== 'ended' ? t('op.ov.pause') : t('op.ov.play');
        soundBtn.textContent = pv.muted ? t('op.ov.previewSoundOff') : t('op.ov.previewSoundOn');
        seek.disabled = !st.ready || st.duration <= 0;
        seek.max = String(Math.max(0, Math.floor(st.duration)));
        if (document.activeElement !== seek) seek.value = String(Math.floor(st.sec));
        clock.textContent = `${formatClock(st.sec)} / ${formatClock(st.duration)}`;
      };
      player.onChange(() => { paint(); changed(); });
      playBtn.onclick = () => { pv.playing = !pv.playing; push(); paint(); };
      soundBtn.onclick = () => { pv.muted = !pv.muted; push(); paint(); };
      seek.onchange = () => { pv.seekSec = Number(seek.value); pv.seekNonce++; push(); };
      let timer: ReturnType<typeof setTimeout> | null = null;
      const urlChanged = () => {
        s.props.url = url.value.trim();
        pv.playing = false;
        paint();
        changed();
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          push();
          paint();
          const l = parseVideoLink(strProp(s, 'url'));
          if (l.ok) opts.suggestName?.(`${l.provider === 'youtube' ? 'YouTube' : 'Vimeo'} ${l.id}`);
        }, 450);
      };
      url.oninput = urlChanged;
      const start = input('checkbox', '');
      start.checked = Boolean(s.props.playing);
      start.onchange = () => { s.props.playing = start.checked; changed(); };
      const hide = input('checkbox', '');
      hide.checked = Boolean(s.props.hideWhenFinished);
      hide.onchange = () => { s.props.hideWhenFinished = hide.checked; changed(); };
      const mute = input('checkbox', '');
      mute.checked = Boolean(s.props.muted);
      mute.onchange = () => { s.props.muted = mute.checked; changed(); };
      const volume = input('range', String(s.props.volume));
      volume.min = '0'; volume.max = '1'; volume.step = '0.05';
      volume.onchange = () => { s.props.volume = Number(volume.value); push(); changed(); };
      const route = h('select');
      for (const a of ['screen', 'stream', 'both', 'none'] as AudioTo[]) route.append(new Option(t(`op.ov.audio.${a}`), a));
      route.value = String(s.props.audioTo);
      route.onchange = () => { s.props.audioTo = route.value; changed(); };
      settings.append(line(t('op.ov.url'), url), status, line(t('op.ov.startPlaying'), start), line(t('op.ov.hideEnd'), hide), line(t('op.ov.volume'), volume), line(t('op.ov.mute'), mute), line(t('op.ov.audio'), route), hint(t('op.ov.note')));
      setLive(frame, problem, bar);
      push();
      paint();
      issue = () => {
        const link = parseVideoLink(strProp(s, 'url'));
        if (!link.ok) return link.reason === 'empty' ? t('op.ov.need') : t(`op.ov.reason.${link.reason}`);
        const p = player.status().problem;
        return p === 'not-embeddable' || p === 'not-found' ? t(`op.ov.cannot.${p}`) : null;
      };
      cleanups.push(() => { if (timer) clearTimeout(timer); player.dispose(); });
      break;
    }
    default:
      setLive(hint(t('op.se.noSettings')));
  }

  return {
    settings, live, ownsVisibility,
    issue: () => issue(),
    dispose: () => { cleanups.forEach((fn) => { try { fn(); } catch { /* ignore */ } }); },
  };
}

/** Display/window: the chooser builds its own live element, so the editor hands that one out. */
function captureEditor(s: Source, settings: HTMLElement, chooser: { live: HTMLElement }, _opts: EditorOptions, cleanups: (() => void)[]): SourceEditor {
  return {
    settings, live: chooser.live, ownsVisibility: false,
    issue: () => (strProp(s, 'sourceId') ? null : t(s.type === 'display' ? 'op.cap.pickScreen' : 'op.cap.pickWindow')),
    dispose: () => cleanups.forEach((fn) => fn()),
  };
}
