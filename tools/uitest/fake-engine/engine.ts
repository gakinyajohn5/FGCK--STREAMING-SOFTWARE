/**
 * A tiny stand-in for the real engine (render/outputs.ts, render/backgrounds.ts, state/reducer.ts, types.ts,
 * host/ipcBridge.ts, config/churchProfile.ts). It writes the same kind of DOM the real engine writes
 * (class names from app/renderer/shared/stage.css), so the page test of the shared drawing code can run
 * where the real engine is not available. preview-page.mjs maps the engine's module paths to this file
 * only when the real ones are missing. It never decides what is correct for the real engine.
 */
export const CHURCH_PROFILE = { presets: [] as Array<{ id: string; name: string }> };

export interface FakeChannel {
  bgId: string;
  blankText: boolean;
  blackout: boolean;
  layout: 'full' | 'lower_third' | 'split';
  dimmer: number;
  showCamera: boolean;
}
export interface FakeOverlays {
  testPattern: boolean;
  countdownEndMs: number;
  tickerText?: string;
  logoCorner?: boolean;
}
export interface FakeSlide {
  id: string;
  kind: string;
  lines: string[];
  ref?: string;
}
export interface StudioState {
  songTitle: string;
  slides: FakeSlide[];
  previewIndex: number;
  liveIndex: number;
  stream: FakeChannel;
  screen: FakeChannel;
  overlays: FakeOverlays;
}
export interface CameraSourceInfo {
  deviceId: string;
  label: string;
  active: boolean;
  motionDetected: boolean;
}
export interface OutputFrame {
  output: 'screen' | 'stream';
  channel: FakeChannel;
  slide: FakeSlide | null;
  overlays: FakeOverlays;
  songTitle: string;
}
export type IpcEvent = { type: 'output:frame'; frame: OutputFrame } | { type: 'other'; data?: unknown };
export type OperatorCommand = { type: string; [k: string]: unknown };

export const INITIAL_STATE: StudioState = {
  songTitle: '',
  slides: [],
  previewIndex: 0,
  liveIndex: 0,
  stream: { bgId: 'verse-01', blankText: false, blackout: false, layout: 'full', dimmer: 20, showCamera: false },
  screen: { bgId: 'verse-01', blankText: false, blackout: false, layout: 'full', dimmer: 20, showCamera: false },
  overlays: { testPattern: false, countdownEndMs: 0 },
};

export const BACKGROUNDS = [
  { id: 'verse-01', name: 'Verse 1', cssBackground: 'linear-gradient(135deg,#7c2d12,#b45309)' },
  { id: 'sacred-01', name: 'Jesus Carrying Cross', cssBackground: 'linear-gradient(135deg,#7c2d12,#f59e0b)' },
  { id: 'tunnels-01', name: 'Neon Square Tunnel', cssBackground: 'linear-gradient(135deg,#ec4899,#22d3ee)' },
  { id: 'worship-01', name: 'Dark Blue Cross', cssBackground: 'linear-gradient(135deg,#061233,#2563eb)' },
];
export function resolveBackground(id: string): { id: string; name: string; cssBackground: string } {
  return BACKGROUNDS.find((b) => b.id === id) ?? BACKGROUNDS[0];
}

interface Model {
  state: StudioState;
  output: 'screen' | 'stream';
}
export function buildOutputModel(state: StudioState, output: 'screen' | 'stream', _profile: unknown, _opts: unknown, _n: number, _camera: CameraSourceInfo | null): Model {
  return { state, output };
}

function el(cls: string, text?: string): HTMLElement {
  const e = document.createElement('div');
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function renderChannelToElement(stage: HTMLElement, model: Model, opts: { cameraStream: MediaStream | null; nowMs: number }): void {
  const ch = model.output === 'screen' ? model.state.screen : model.state.stream;
  const st = model.state;
  stage.textContent = '';
  stage.className = `fgck-stage fgck-layout-${ch.layout}`;
  const bg = resolveBackground(ch.bgId);
  stage.style.backgroundColor = ch.blackout ? '#000' : '';
  stage.style.backgroundImage = ch.blackout ? 'none' : bg.cssBackground;
  const dim = el('fgck-dimmer');
  dim.style.position = 'absolute';
  dim.style.inset = '0';
  dim.style.background = `rgba(0,0,0,${Math.min(80, ch.dimmer) / 100})`;
  stage.appendChild(dim);
  if (ch.blackout) return;
  if (st.overlays.testPattern) {
    const t = el('fgck-testpattern', 'TEST');
    t.style.cssText = 'position:absolute;inset:0;background:repeating-linear-gradient(90deg,#fff 0 80px,#f00 80px 160px);color:#000;font:700 120px sans-serif';
    stage.appendChild(t);
    return;
  }
  if (opts.cameraStream) {
    const v = document.createElement('video');
    v.className = 'fgck-camera-video';
    v.muted = true;
    v.srcObject = opts.cameraStream;
    v.style.cssText = 'position:absolute;left:0;top:0;width:50%;height:100%;object-fit:cover';
    void v.play().catch(() => undefined);
    stage.appendChild(v);
  }
  const slide = st.slides[0];
  if (slide && slide.lines.length > 0 && !ch.blankText) {
    const layer = el('fgck-text-layer');
    const lines = el('fgck-lines');
    for (const l of slide.lines) {
      const pair = el('fgck-line-pair');
      pair.appendChild(el('fgck-line-primary', l));
      lines.appendChild(pair);
    }
    layer.appendChild(lines);
    stage.appendChild(layer);
  }
  if (st.overlays.logoCorner) stage.appendChild(el('fgck-corner-logo', 'LOGO'));
  if (st.overlays.tickerText) stage.appendChild(el('fgck-ticker fgck-ticker-bottom-static', st.overlays.tickerText));
  if (st.overlays.countdownEndMs > opts.nowMs) {
    const left = Math.max(0, Math.round((st.overlays.countdownEndMs - opts.nowMs) / 1000));
    stage.appendChild(el('fgck-countdown fgck-countdown-corner', `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`));
  }
}
