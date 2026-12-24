/** OBS-style Filters window for one source. Every change shows at once. */
import type { Source, SourceFilters } from '../../../shared/scenes';

const PLAIN = { brightness: 1, contrast: 1, saturate: 1, blur: 0, hue: 0, sharpen: 0, keyStrength: 0.5 };

export function openFilters(s: Source, changed: () => void): void {
  const d = document.createElement('dialog');
  d.className = 'src-controls';
  const title = document.createElement('h2');
  title.textContent = `Filters: ${s.name}`;
  d.append(title);
  const sliders: (() => void)[] = [];
  const slider = (label: string, max: number, get: () => number, set: (v: number) => void) => {
    const line = document.createElement('label');
    line.className = 'se-line';
    const text = document.createElement('span');
    text.textContent = label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = '0';
    input.max = String(max);
    input.step = max > 2 ? '1' : '0.05';
    sliders.push(() => { input.value = String(get()); });
    input.onchange = () => { set(Number(input.value)); changed(); };
    line.append(text, input);
    d.append(line);
  };
  const filter = (k: keyof typeof PLAIN, label: string, max: number) =>
    slider(label, max, () => s.filters?.[k] ?? PLAIN[k], (v) => { s.filters = { ...PLAIN, ...s.filters, [k]: v }; });
  filter('brightness', 'Brightness', 2);
  filter('contrast', 'Contrast', 2);
  filter('saturate', 'Colour strength', 2);
  filter('blur', 'Blur', 40);
  filter('hue', 'Hue shift', 360);
  filter('sharpen', 'Sharpen', 1);
  const keyLine = document.createElement('label');
  keyLine.className = 'se-line';
  const keyText = document.createElement('span');
  keyText.textContent = 'Cut out';
  const keyPick = document.createElement('select');
  keyPick.append(new Option('Nothing', ''), new Option('Green screen', 'green'), new Option('Blue screen', 'blue'), new Option('Black background', 'black'));
  sliders.push(() => { keyPick.value = s.filters?.key ?? ''; });
  keyPick.onchange = () => {
    s.filters = { ...PLAIN, ...s.filters, key: (keyPick.value || undefined) as SourceFilters['key'] };
    changed();
  };
  keyLine.append(keyText, keyPick);
  d.append(keyLine);
  filter('keyStrength', 'Cut-out strength', 1);
  slider('Opacity', 1, () => s.opacity, (v) => { s.opacity = v; });
  const show = () => sliders.forEach((f) => f());
  show();
  const button = (text: string, run: () => void) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.onclick = run;
    return b;
  };
  const foot = document.createElement('div');
  foot.className = 'row end';
  foot.append(button('Reset', () => { delete s.filters; s.opacity = 1; show(); changed(); }), button('Close', () => d.close()));
  d.append(foot);
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
}
