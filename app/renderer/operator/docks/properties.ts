/**
 * Properties window for a source. Edits a copy; OK hands it back.
 * Same settings + LIVE VIEW as the Add Source window (core/sourceEditor.ts), then place, fit, opacity, Show on.
 * Image, slideshow and media sources show a big preview of the chosen file before OK.
 */
import type { SceneCollection, Source } from '../../../shared/scenes';
import { t } from '../core/i18n';
import { releasePreviewFiles } from '../core/pickers';
import { buildEditor } from '../core/sourceEditor';
import { h, line } from '../core/sourceKit';

export function openProperties(source: Source, col: SceneCollection, done: (s: Source) => void): void {
  const s = structuredClone(source);
  const d = h('dialog', 'as props');
  const ok = h('button', 'as-btn', t('op.pr.ok'));
  ok.type = 'button';
  const cancel = h('button', 'as-btn', t('op.pr.cancel'));
  cancel.type = 'button';
  const why = h('p', 'as-issue');
  const refresh = () => {
    const issue = editor.issue();
    ok.disabled = issue !== null;
    why.textContent = issue ?? '';
  };
  const editor = buildEditor(s, { col, mode: 'edit', onChange: refresh });

  const name = h('input');
  name.type = 'text';
  name.value = s.name;
  name.maxLength = 100;
  name.onchange = () => { s.name = name.value.trim() || source.name; };

  const place = h('div', 'pr-place');
  for (const k of ['x', 'y', 'w', 'h', 'opacity'] as const) {
    const e = h('input');
    e.type = 'number';
    e.step = '0.05';
    e.value = String(s[k]);
    e.onchange = () => { s[k] = Number(e.value); };
    const label = k === 'opacity' ? t('op.pr.opacity') : t(`op.pr.${k}`);
    place.append(line(label, e));
  }
  const fit = h('select');
  fit.append(new Option(t('op.pr.contain'), 'contain'), new Option(t('op.pr.cover'), 'cover'), new Option(t('op.pr.stretch'), 'stretch'));
  fit.value = s.fit;
  fit.onchange = () => { s.fit = fit.value as Source['fit']; };
  place.append(line(t('op.pr.fit'), fit));
  if (!editor.ownsVisibility) {
    const showOn = h('select');
    showOn.append(new Option(t('op.bg.both'), 'both'), new Option(t('op.bg.projector'), 'screen'), new Option(t('op.bg.stream'), 'stream'));
    showOn.value = s.outputs;
    showOn.onchange = () => { s.outputs = showOn.value as Source['outputs']; };
    place.append(line(t('op.showon'), showOn));
  }

  const left = h('div', 'as-left');
  left.append(line(t('op.as.name'), name), editor.settings, place);
  const cols = h('div', 'as-cols');
  cols.append(left, editor.live);
  const foot = h('footer');
  foot.append(why, ok, cancel);
  ok.onclick = () => {
    if (editor.issue() !== null) return;
    s.name = name.value.trim() || source.name;
    done(s);
    d.close();
  };
  cancel.onclick = () => d.close();
  d.onclose = () => {
    editor.dispose();
    releasePreviewFiles();
    d.remove();
  };
  d.append(h('header', '', t('op.pr.title', { name: s.name })), cols, foot);
  document.body.append(d);
  d.showModal();
  refresh();
}
