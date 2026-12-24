/**
 * "Add Source" window, laid out like OBS but in ONE window: choose a type on the left, and on the right the
 * settings and a LIVE VIEW appear together (picture or video preview, camera view, the screen/window grid
 * with thumbnails, the NDI list, text and colour fields). One "Add" button creates the source with a default
 * name that can be edited in the same window. "Make source visible" and "Show on" are in the window too.
 */
import { SOURCE_CATALOG, newId, type SceneCollection, type Source, type SourceType } from '../../../shared/scenes';
import { t } from '../core/i18n';
import { releasePreviewFiles } from '../core/pickers';
import { buildEditor, type SourceEditor } from '../core/sourceEditor';
import { h, makeAny, type AnyType } from '../core/sourceKit';

const screen = 'M3 5h18v12H3zM8 21h8', cam = 'M3 7h4l2-3h6l2 3h4v13H3zM12 10a3.500 3.500 0 1 0 .1 0', win = 'M3 4h18v16H3zM3 9h18';
const spk = 'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8';
const ICONS: Record<string, string> = {
  appAudio: win + 'M9 12v5l5-2.500z', audioInput: 'M9 4q3-3 6 0v8q-3 3-6 0zM5 11q1 7 7 7t7-7M12 18v4', audioOutput: spk,
  browser: 'M12 3a9 9 0 1 0 .1 0M3 12h18M12 3q-8 9 0 18q8-9 0-18', colour: 'M20 3L10 13l2 2L21 5zM9 15q-5 0-5 6q7 1 7-4',
  display: screen, image: 'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4', slideshow: 'M3 4h18v12H3zM12 16v5M8 21h8M10 7v6l5-3z',
  media: 'M7 4l13 8-13 8z', 'video-online': 'M3 6h18v12H3zM10 9v6l5-3zM7 21h10', ndi: cam, scene: 'M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1', text: 'M4 18l4-12 4 12M5 14h6M15 6v12q8 0 5-6q-3-2-5 1', camera: cam, window: win,
};
const icon = (type: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="${ICONS[type] ?? win}"/></svg>`;

function tile(type: string, name: string, run: () => void): HTMLButtonElement {
  const b = h('button', 'as-tile');
  b.type = 'button';
  b.innerHTML = icon(type);
  b.append(h('span', '', name));
  b.onclick = run;
  return b;
}

export function openAddSource(col: SceneCollection, add: (list: Source[]) => void, startType = 'recent'): void {
  const all = col.scenes.flatMap((s) => s.sources).filter((s) => s.type !== 'background' && s.type !== 'words');
  const existing = [...new Map(all.map((s) => [s.type + s.name, s])).values()];
  // The online video entry is added here until app/shared/scenes.ts lists it (HANDBACK.md > REQUESTS).
  const online: typeof SOURCE_CATALOG = SOURCE_CATALOG.some((c) => (c.type as string) === 'video-online') ? [] : [{ type: 'video-online' as unknown as SourceType, label: 'Online Video (YouTube / Vimeo)', state: 'now' }];
  const catalog = [...SOURCE_CATALOG, ...online]
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((c) => (c.type === 'ndi' ? { ...c, state: 'now' as const, note: '' } : c));
  const taken = (name: string) => col.scenes.some((sc) => sc.sources.some((s) => s.name === name));
  const uniqueName = (label: string): string => {
    let n = 1, def = label;
    while (taken(def)) def = `${label} ${++n}`;
    return def;
  };

  const d = h('dialog', 'as');
  d.setAttribute('aria-label', t('op.as.title'));
  const list = h('nav'), main = h('section');
  const head = h('h3');
  const body = h('div', 'as-panel');
  const visible = h('input');
  visible.type = 'checkbox';
  visible.checked = true;
  const visibleLabel = h('label');
  visibleLabel.append(visible, t('op.as.visible'));
  const showOn = h('select');
  showOn.append(new Option(t('op.bg.both'), 'both'), new Option(t('op.bg.projector'), 'screen'), new Option(t('op.bg.stream'), 'stream'));
  const showOnLabel = h('label');
  showOnLabel.append(t('op.showon'), showOn);
  const addBtn = h('button', 'as-btn as-add', t('op.as.add'));
  addBtn.type = 'button';
  const closeBtn = h('button', 'as-btn', t('op.as.close'));
  closeBtn.type = 'button';
  closeBtn.onclick = () => d.close();
  const foot = h('footer');
  const footOpts = h('div', 'as-footopts');
  footOpts.append(visibleLabel, showOnLabel);
  const footBtns = h('div', 'as-footbtns');
  footBtns.append(addBtn, closeBtn);
  foot.append(footOpts, footBtns);
  main.append(head, body, foot);
  const wrap = h('div', 'as-body');
  wrap.append(list, main);
  d.append(h('header', '', t('op.as.title')), wrap);

  let editor: SourceEditor | null = null;
  let draft: Source | null = null;
  let current = '';
  const picked = new Set<Source>();
  const disposeEditor = () => {
    editor?.dispose();
    editor = null;
    draft = null;
  };

  const finish = (sources: Source[]) => {
    d.close();
    add(sources);
  };

  /** Re-checks the Add button and the line that says what is missing. */
  let issueLine = h('p', 'as-issue');
  const refresh = () => {
    if (!editor || !draft) return;
    const why = editor.issue();
    addBtn.disabled = why !== null;
    issueLine.textContent = why ?? '';
  };

  const showExisting = (): void => {
    disposeEditor();
    picked.clear();
    body.replaceChildren();
    foot.classList.add('recent');
    visibleLabel.hidden = false;
    showOnLabel.hidden = true;
    addBtn.textContent = t('op.as.addExisting');
    addBtn.disabled = true;
    const grid = h('div', 'as-grid');
    grid.append(...existing.map((s) => {
      const b = tile(s.type, s.name, () => {
        if (!picked.delete(s)) picked.add(s);
        b.classList.toggle('sel', picked.has(s));
        addBtn.disabled = picked.size === 0;
      });
      return b;
    }));
    if (existing.length === 0) grid.append(h('p', 'se-hint', t('op.as.noRecent')));
    body.append(h('small', '', t('op.as.selectHint')), grid);
    addBtn.onclick = () => finish([...picked].map((s) => ({ ...structuredClone(s), id: newId('src'), visible: visible.checked })));
  };

  const showType = (type: AnyType, label: string): void => {
    disposeEditor();
    foot.classList.remove('recent');
    addBtn.textContent = t('op.as.add');
    const src = makeAny(type, uniqueName(label));
    draft = src;
    let nameTouched = false;
    const name = h('input', 'as-name');
    name.type = 'text';
    name.value = src.name;
    name.maxLength = 100;
    name.setAttribute('aria-label', t('op.as.name'));
    name.oninput = () => { nameTouched = true; src.name = name.value.trim() || label; };
    const nameLine = h('label', 'se-line as-nameline');
    nameLine.append(h('span', '', t('op.as.name')), name);
    const ed = buildEditor(src, {
      col, mode: 'add',
      onChange: refresh,
      switchType: (ty) => {
        const c = catalog.find((x) => x.type === ty && x.state === 'now');
        if (c) show(c.type, labelFor(c.type, c.label));
      },
      suggestName: (n) => {
        if (nameTouched || !n) return;
        src.name = uniqueName(n);
        name.value = src.name;
      },
    });
    editor = ed;
    visibleLabel.hidden = ed.ownsVisibility;
    showOnLabel.hidden = ed.ownsVisibility;
    const sameType = existing.filter((s) => s.type === type);
    const cols = h('div', 'as-cols');
    const left = h('div', 'as-left');
    left.append(nameLine, ed.settings);
    cols.append(left, ed.live);
    issueLine = h('p', 'as-issue');
    const parts: HTMLElement[] = [];
    if (sameType.length) {
      const row = h('div', 'as-existing');
      const sel = h('select');
      sel.append(...sameType.map((s, i) => new Option(s.name, String(i))));
      const useBtn = h('button', 'as-btn small', t('op.as.addExisting'));
      useBtn.type = 'button';
      useBtn.onclick = () => {
        const s = sameType[Number(sel.value)];
        if (s) finish([{ ...structuredClone(s), id: newId('src'), visible: visible.checked }]);
      };
      row.append(h('span', '', t('op.as.orExisting')), sel, useBtn);
      parts.push(row);
    }
    parts.push(cols, issueLine);
    body.replaceChildren(...parts);
    addBtn.onclick = () => {
      if (!draft || editor?.issue() !== null) return;
      const out: Source = { ...draft, name: draft.name.trim() || label };
      if (!ed.ownsVisibility) {
        out.visible = visible.checked;
        out.outputs = showOn.value as Source['outputs'];
      }
      finish([out]);
    };
    refresh();
  };

  const show = (type: string, label: string): void => {
    current = type;
    head.textContent = label;
    for (const b of Array.from(list.children)) b.classList.toggle('sel', (b as HTMLElement).dataset.type === type);
    if (type === 'recent') showExisting();
    else showType(type as AnyType, label);
  };

  list.append(...[{ type: 'recent', label: t('op.as.recent'), state: 'now', note: '' }, ...catalog].map((c) => {
    const b = h('button');
    b.type = 'button';
    b.dataset.type = c.type;
    if (c.type !== 'recent') b.innerHTML = icon(c.type);
    b.append(c.type === 'recent' ? c.label : labelFor(c.type, c.label));
    if (c.state === 'later') { b.classList.add('later'); b.title = c.note ?? ''; }
    else b.onclick = () => show(c.type, c.type === 'recent' ? c.label : labelFor(c.type, c.label));
    return b;
  }));

  d.onclose = () => {
    disposeEditor();
    releasePreviewFiles();
    d.remove();
  };
  document.body.append(d);
  d.showModal();
  const start = catalog.find((c) => c.type === startType && c.state === 'now');
  if (start) show(start.type, labelFor(start.type, start.label));
  else show('recent', t('op.as.recent'));
  void current;
}

/** OBS names, translated when the table has them. */
function labelFor(type: string, english: string): string {
  const key = `op.as.type.${type}`;
  const text = t(key);
  return text === key ? english : text;
}
export type { SourceType };
