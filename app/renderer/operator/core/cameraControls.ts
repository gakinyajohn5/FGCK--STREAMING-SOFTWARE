/**
 * Camera control panel, used in the camera Properties/Add window and in the strip under the Sources dock.
 * Everything is saved in the camera source props named in the contract:
 *   { deviceId, label, layout: 'full'|'split'|'pip', pipCorner: 'tl'|'tr'|'bl'|'br', mirror, zoom, brightness, contrast }
 * plus the Source fields `visible` and `outputs` ("Show on").
 * Units (AI 3 draws with the same ones): zoom 1 to 3 (1 = none), brightness and contrast are CSS filter
 * multipliers, 0.5 to 1.5 (1 = unchanged).
 */
import { t } from './i18n';
import { boolProp, h, numberProp, strProp } from './sourceKit';
import type { Source } from '../../../shared/scenes';

export type CameraLayout = 'full' | 'split' | 'pip';
export type PipCorner = 'tl' | 'tr' | 'bl' | 'br';

export const CAMERA_DEFAULTS = { layout: 'full' as CameraLayout, pipCorner: 'br' as PipCorner, mirror: false, zoom: 1, brightness: 1, contrast: 1 };

export function cameraLook(s: Source): { layout: CameraLayout; pipCorner: PipCorner; mirror: boolean; zoom: number; brightness: number; contrast: number } {
  const layout = strProp(s, 'layout');
  const corner = strProp(s, 'pipCorner');
  return {
    layout: layout === 'split' || layout === 'pip' ? layout : 'full',
    pipCorner: corner === 'tl' || corner === 'tr' || corner === 'bl' ? corner : 'br',
    mirror: boolProp(s, 'mirror', false),
    zoom: Math.min(3, Math.max(1, numberProp(s, 'zoom', 1))),
    brightness: Math.min(1.5, Math.max(0.5, numberProp(s, 'brightness', 1))),
    contrast: Math.min(1.5, Math.max(0.5, numberProp(s, 'contrast', 1))),
  };
}

/** Mirror, zoom, brightness and contrast on a live <video> (what the output will do to the picture). */
export function applyCameraLook(el: HTMLElement, s: Source): void {
  const l = cameraLook(s);
  const move = (k: string) => -Math.max(-1, Math.min(1, numberProp(s, k, 0))) * (l.zoom - 1) * 50;
  el.style.transform = `translate(${move('panX')}%, ${move('panY')}%) scale(${l.mirror ? -l.zoom : l.zoom}, ${l.zoom})`;
  el.style.filter = `brightness(${l.brightness}) contrast(${l.contrast})`;
}

/** Tiny picture of where the camera goes on the slide. */
function layoutDiagram(s: Source): HTMLElement {
  const l = cameraLook(s);
  const box = h('div', `cam-diagram cam-${l.layout}`);
  const cam = h('i', `cam-cam corner-${l.pipCorner}`, t('op.cam.cam'));
  const rest = h('i', 'cam-rest', t('op.cam.slide'));
  box.append(rest, cam);
  box.title = t(`op.cam.layout.${l.layout}`);
  return box;
}

export interface CameraControlsOptions {
  /** Called after every finished change (release of a slider, a choice): save here. */
  change(): void;
  /** Called while a slider moves: redraw a live view here. */
  input?(): void;
}

export function cameraControls(s: Source, opts: CameraControlsOptions): HTMLElement {
  const root = h('div', 'cam-controls');
  const diagram = h('div', 'cam-diagram-slot');
  const redrawDiagram = () => diagram.replaceChildren(layoutDiagram(s));
  const done = () => {
    redrawDiagram();
    opts.change();
  };
  const row = (label: string, control: HTMLElement): void => {
    const l = h('label', 'se-line');
    l.append(h('span', '', label), control);
    root.append(l);
  };
  const look = cameraLook(s);

  const layout = h('select');
  for (const v of ['full', 'split', 'pip'] as const) layout.append(new Option(t(`op.cam.layout.${v}`), v));
  layout.value = look.layout;
  const corner = h('select');
  for (const v of ['tl', 'tr', 'bl', 'br'] as const) corner.append(new Option(t(`op.cam.corner.${v}`), v));
  corner.value = look.pipCorner;
  corner.disabled = look.layout !== 'pip';
  layout.onchange = () => {
    s.props.layout = layout.value;
    corner.disabled = layout.value !== 'pip';
    opts.input?.();
    done();
  };
  corner.onchange = () => {
    s.props.pipCorner = corner.value;
    opts.input?.();
    done();
  };
  row(t('op.cam.layout'), layout);
  row(t('op.cam.corner'), corner);

  const mirror = h('input');
  mirror.type = 'checkbox';
  mirror.checked = look.mirror;
  mirror.onchange = () => {
    s.props.mirror = mirror.checked;
    opts.input?.();
    done();
  };
  row(t('op.cam.mirror'), mirror);

  const slider = (key: 'zoom' | 'brightness' | 'contrast', label: string, min: number, max: number, value: number): void => {
    const wrap = h('span', 'cam-slider');
    const input = h('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = '0.05';
    input.value = String(value);
    input.setAttribute('aria-label', label);
    const out = h('output', '', value.toFixed(2));
    input.oninput = () => {
      s.props[key] = Number(input.value);
      out.textContent = Number(input.value).toFixed(2);
      opts.input?.();
    };
    input.onchange = () => {
      s.props[key] = Number(input.value);
      opts.change();
    };
    wrap.append(input, out);
    row(label, wrap);
    sliders.push(() => {
      input.value = String(CAMERA_DEFAULTS[key]);
      out.textContent = CAMERA_DEFAULTS[key].toFixed(2);
    });
  };
  const sliders: (() => void)[] = [];
  slider('zoom', t('op.cam.zoom'), 1, 3, look.zoom);
  slider('brightness', t('op.cam.brightness'), 0.5, 1.5, look.brightness);
  slider('contrast', t('op.cam.contrast'), 0.5, 1.5, look.contrast);

  const visible = h('input');
  visible.type = 'checkbox';
  visible.checked = s.visible;
  visible.onchange = () => {
    s.visible = visible.checked;
    opts.change();
  };
  row(t('op.cam.visible'), visible);

  const showOn = h('select');
  showOn.append(new Option(t('op.bg.both'), 'both'), new Option(t('op.bg.projector'), 'screen'), new Option(t('op.bg.stream'), 'stream'));
  showOn.value = s.outputs;
  showOn.onchange = () => {
    s.outputs = showOn.value as Source['outputs'];
    opts.change();
  };
  row(t('op.showon'), showOn);

  const reset = h('button', 'plain small', t('op.cam.reset'));
  reset.type = 'button';
  reset.onclick = () => {
    for (const k of ['layout', 'pipCorner', 'mirror', 'zoom', 'brightness', 'contrast'] as const) s.props[k] = CAMERA_DEFAULTS[k];
    layout.value = 'full';
    corner.value = 'br';
    corner.disabled = true;
    mirror.checked = false;
    sliders.forEach((fn) => fn());
    opts.input?.();
    done();
  };
  redrawDiagram();
  root.prepend(diagram);
  root.append(reset);
  return root;
}
