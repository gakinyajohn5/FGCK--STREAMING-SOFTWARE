import { overlaysSection } from '../overlays';
import { CHURCH_PROFILE } from '../../../../../config/churchProfile';
import type { AddonDock } from './shell';
import { prefs } from '../../core/prefs';

export interface QuickLowerThird {
  id: string;
  name: string;
  role: string;
  style: number;
}
export interface QuickLowerThirdSettings {
  target: 'screen' | 'stream' | 'both';
  entries: QuickLowerThird[];
  autoHideSeconds: number;
  shortcut: string;
}

const DEFAULTS: QuickLowerThirdSettings = { target: 'both', entries: [], autoHideSeconds: 0, shortcut: '' };
const cleanText = (v: unknown, max: number): string => typeof v === 'string' ? v.trim().slice(0, max) : '';
export function readQuickLowerThirdSettings(raw: unknown): QuickLowerThirdSettings {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const entries = Array.isArray(r.entries) ? r.entries.slice(0, 200).flatMap((v, i) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return [];
    const p = v as Record<string, unknown>;
    const name = cleanText(p.name, 80);
    if (!name) return [];
    const style = Number(p.style);
    return [{ id: cleanText(p.id, 80) || `quick-${i + 1}`, name, role: cleanText(p.role, 120), style: Number.isInteger(style) && style >= 1 && style <= 8 ? style : 1 }];
  }) : [];
  const seconds = Number(r.autoHideSeconds);
  const shortcut = cleanText(r.shortcut, 1).toLowerCase();
  return {
    target: r.target === 'screen' || r.target === 'stream' ? r.target : 'both',
    entries,
    autoHideSeconds: Number.isInteger(seconds) && seconds >= 0 && seconds <= 600 ? seconds : 0,
    shortcut: /^[a-z0-9]$/.test(shortcut) ? shortcut : '',
  };
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}): HTMLElementTagNameMap[K] => Object.assign(document.createElement(tag), props);
const actionButton = (label: string, action: () => void): HTMLButtonElement => make('button', { type: 'button', textContent: label, onclick: action });

export const tvGraphicsDock: AddonDock = {
  id: 'tvGraphics',
  title: 'TV graphics',
  mount(body) {
    let settings = { ...DEFAULTS, entries: [] as QuickLowerThird[] };
    let activeId: string | null = null;
    let closed = false;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    let shownAt = 0;
    const api = window.dockApi as (typeof window.dockApi & { tvState?: () => Promise<Record<string, unknown>> }) | undefined;
    const send = (patch: Record<string, unknown>) => api?.send({ dock: 'tvGraphics', target: 'both', data: { cmd: 'set', patch: { ...patch, target: settings.target } } });
    const message = make('p', { textContent: 'Loading saved lower thirds…' });
    const live = make('p', { textContent: 'LOWER THIRD: OFF' });
    live.setAttribute('aria-live', 'polite');
    const list = make('div');
    const name = make('input', { type: 'text', placeholder: 'Name', maxLength: 80, ariaLabel: 'Name' });
    const role = make('input', { type: 'text', placeholder: 'Role or title', maxLength: 120, ariaLabel: 'Role or title' });
    const style = make('select', { title: 'Lower third style', ariaLabel: 'Lower third style' });
    ['Metallic Emerald', 'Royal Blue Orb', 'Crimson News', 'Gold Executive', 'Glass Morphic', 'Minimalist Accent', 'Split Dual-Tone', 'Diagonal Ribbon'].forEach((label, i) => style.add(new Option(label, String(i + 1))));
    const target = make('select', { title: 'Where to show the lower third', ariaLabel: 'Output target' });
    target.append(new Option('Projector and stream', 'both'), new Option('Projector only', 'screen'), new Option('Stream only', 'stream'));
    const seconds = make('input', { type: 'number', min: '0', max: '600', step: '1', value: '0', title: 'Auto-hide seconds (0 means manual)' });
    const shortcut = make('input', { type: 'text', maxLength: 1, placeholder: 'None', title: 'Optional Ctrl + Alt + key shortcut', ariaLabel: 'Quick lower third shortcut' });
    const editor = make('div');
    const formRow = (...nodes: HTMLElement[]) => { const r = make('div'); Object.assign(r.style, { display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '6px 0' }); r.append(...nodes); return r; };
    const persist = () => {
      const payload = { ...settings, entries: settings.entries.map((e) => ({ ...e })) };
      void api?.save('quickLowerThirds', payload).then((ok) => { if (!ok) message.textContent = 'Could not save quick lower thirds.'; }).catch(() => { message.textContent = 'Could not save quick lower thirds.'; });
    };
    const updateLive = (on: boolean) => { live.textContent = on ? '● LOWER THIRD: ON' : 'LOWER THIRD: OFF'; live.style.color = on ? '#42d392' : ''; };
    const stopTimer = () => { if (hideTimer) clearTimeout(hideTimer); hideTimer = null; };
    const hide = () => { stopTimer(); activeId = null; send({ show: { showLt: false } }); updateLive(false); renderList(); };
    const show = async (entry: QuickLowerThird) => {
      stopTimer();
      try {
        // Only the words and style are sent; the rest of the designer's settings stay as they are.
        send({ quick: { ltId: entry.style, ltCat: CHURCH_PROFILE.shortName.toUpperCase(), ltTitle: entry.name, ltSub: entry.role }, show: { showLt: true } });
        activeId = entry.id;
        shownAt = Date.now();
        updateLive(true);
        renderList();
        if (settings.autoHideSeconds > 0) hideTimer = setTimeout(hide, settings.autoHideSeconds * 1000);
      } catch { message.textContent = 'Could not show this lower third. Check that TV graphics is available.'; }
    };
    const renderList = () => {
      list.replaceChildren();
      if (!settings.entries.length) { list.append(make('p', { textContent: 'No saved people yet. Add the first person below.' })); return; }
      settings.entries.forEach((entry, index) => {
        const item = make('div');
        Object.assign(item.style, { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto auto auto auto', gap: '4px', alignItems: 'center', margin: '5px 0' });
        const showButton = actionButton(`${entry.name}${entry.role ? ` — ${entry.role}` : ''}`, () => activeId === entry.id ? hide() : void show(entry));
        showButton.style.minHeight = '42px'; showButton.style.textAlign = 'left'; showButton.style.fontWeight = '600';
        if (activeId === entry.id) { showButton.classList.add('on'); showButton.setAttribute('aria-pressed', 'true'); }
        const edit = actionButton('Edit', () => { name.value = entry.name; role.value = entry.role; style.value = String(entry.style); editing = entry.id; saveEntry.textContent = 'Save changes'; name.focus(); });
        const up = actionButton('↑', () => move(index, -1)); up.title = 'Move up'; up.disabled = index === 0;
        const down = actionButton('↓', () => move(index, 1)); down.title = 'Move down'; down.disabled = index === settings.entries.length - 1;
        const del = actionButton('Delete', () => { if (activeId === entry.id) hide(); settings.entries = settings.entries.filter((x) => x.id !== entry.id); if (editing === entry.id) editing = null; persist(); renderList(); });
        item.append(showButton, edit, up, down, del); list.append(item);
      });
    };
    const move = (index: number, delta: number) => { const next = index + delta; if (next < 0 || next >= settings.entries.length) return; [settings.entries[index], settings.entries[next]] = [settings.entries[next], settings.entries[index]]; persist(); renderList(); };
    let editing: string | null = null;
    const saveEntry = actionButton('Add person', () => {
      const n = cleanText(name.value, 80); if (!n) { message.textContent = 'Enter a name first.'; name.focus(); return; }
      const r = cleanText(role.value, 120); const s = Number(style.value);
      if (editing) { const old = settings.entries.find((x) => x.id === editing); if (old) Object.assign(old, { name: n, role: r, style: s }); }
      else settings.entries.push({ id: `quick-${Date.now()}-${settings.entries.length}`, name: n, role: r, style: s });
      editing = null; name.value = ''; role.value = ''; style.value = '1'; saveEntry.textContent = 'Add person'; message.textContent = 'Saved.'; persist(); renderList();
    });
    const cancel = actionButton('Clear', () => { editing = null; name.value = ''; role.value = ''; style.value = '1'; saveEntry.textContent = 'Add person'; });
    target.onchange = () => { settings.target = target.value as QuickLowerThirdSettings['target']; send({}); persist(); };
    seconds.onchange = () => { settings.autoHideSeconds = Math.max(0, Math.min(600, Math.floor(Number(seconds.value) || 0))); seconds.value = String(settings.autoHideSeconds); persist(); };
    shortcut.onchange = () => { const key = shortcut.value.trim().toLowerCase(); const combo = `Ctrl+Alt+${key.toUpperCase()}`; const conflict = Object.values(prefs.hotkeys).some((keys) => keys.includes(combo)); if (conflict) { settings.shortcut = ''; shortcut.value = ''; message.textContent = `${combo} is already used by a Studio shortcut. Choose another key.`; return; } settings.shortcut = /^[a-z0-9]$/.test(key) ? key : ''; shortcut.value = settings.shortcut; persist(); };
    const onKey = (event: KeyboardEvent) => {
      if (!settings.shortcut || !event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey || event.repeat) return;
      const el = event.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (event.key.toLowerCase() !== settings.shortcut) return;
      const combo = `Ctrl+Alt+${settings.shortcut.toUpperCase()}`;
      if (combo === 'Ctrl+Alt+S' || Object.values(prefs.hotkeys).some((keys) => keys.includes(combo))) return;
      event.preventDefault();
      const current = settings.entries.find((e) => e.id === activeId);
      if (current) hide(); else if (settings.entries[0]) void show(settings.entries[0]);
    };
    window.addEventListener('keydown', onKey);
    const openDesigner = actionButton('Open designer', () => undefined);
    openDesigner.onclick = () => window.dockApi?.send({ dock: 'tvGraphics', target: 'both', data: { cmd: 'open', patch: {} } });
    const next = actionButton('Next', () => {
      if (!settings.entries.length) return;
      const i = settings.entries.findIndex((e) => e.id === activeId);
      void show(settings.entries[(i + 1 + settings.entries.length) % settings.entries.length]);
    });
    const hideButton = actionButton('Hide lower third', hide);
    editor.append(formRow(name, role), formRow(style, saveEntry, cancel));
    // One switch each, painted from what the graphics engine really holds.
    const switches = ([['Lower third', 'showLt'], ['LIVE badge', 'showBug'], ['Social', 'showSoc'], ['QR code', 'qrEnabled']] as const).map(([label, key]) => {
      let on = false;
      const b = actionButton('', () => send({ show: { [key]: !on } }));
      const paint = (value: boolean) => { on = value; b.textContent = `${label}: ${on ? 'ON' : 'OFF'}`; b.className = `onoff ${on ? 'on' : 'off'}`; b.setAttribute('aria-pressed', String(on)); };
      paint(false);
      return { key, paint, b };
    });
    const link = make('input', { type: 'text', placeholder: 'Link or text for the QR code', ariaLabel: 'Link or text for the QR code' });
    link.style.width = '100%';
    const qr = actionButton('Make QR code and show it', () => { if (link.value.trim()) send({ show: { qrData: link.value.trim(), qrEnabled: true } }); });
    let seen = '';
    const designs = make('div', { className: 'design-grid' });
    let designSig = '';
    let selected = '';
    let shown = '';
    let latest: { id: string; name: string }[] = [];
    const preview = make('iframe', { title: 'Preview of the selected preset' });
    Object.assign(preview.style, { width: '100%', aspectRatio: '16 / 9', border: '1px solid #3f4148', background: '#131416', pointerEvents: 'none' });
    preview.hidden = true;
    const onAir = actionButton('Show on screen', () => { if (selected) send({ applyPreset: selected }); });
    const offAir = actionButton('Hide preset', () => send({ hidePreset: true }));
    onAir.disabled = true;
    const select = (id: string) => {
      selected = id;
      onAir.disabled = !id;
      preview.hidden = !id;
      if (id) preview.src = `http://127.0.0.1:47831/?view=screen&preview=${encodeURIComponent(id)}`;
      designSig = '';
      paintDesigns(latest, shown);
    };
    const paintDesigns = (items: { id: string; name: string; picture?: string }[], active: string) => {
      latest = items; shown = active;
      if (selected && !items.some((x) => x.id === selected)) { selected = ''; onAir.disabled = true; preview.hidden = true; }
      const sig = JSON.stringify([items, active, selected]);
      if (sig === designSig) return;
      designSig = sig;
      designs.replaceChildren(...items.map((d) => {
        const tile = make('div', { className: 'design-tile' });
        const pick = actionButton(`${d.id === active ? '● ' : ''}${d.name}`, () => select(d.id));
        pick.setAttribute('aria-pressed', String(d.id === selected));
        const del = actionButton('×', () => send({ deletePreset: d.id }));
        del.title = `Delete ${d.name}`;
        del.setAttribute('aria-label', del.title);
        tile.append(pick, del);
        if (d.picture) {
          const picture = make('img', { src: d.picture, alt: `Picture of ${d.name}` });
          tile.style.flexWrap = 'wrap';
          picture.style.cssText = 'flex-basis:100%;width:100%;cursor:pointer';
          picture.onclick = () => select(d.id);
          tile.append(picture);
        }
        return tile;
      }));
      if (!items.length) designs.append(make('p', { className: 'hint', textContent: 'No saved designs yet. Open the designer and press “Save Preset”.' }));
    };
    // The graphics service can fail to start (for example, its port is taken). Say so where it can be seen.
    const problem = make('p', { textContent: 'TV graphics is not working. Close Studio completely, then open it again. If this stays, restart the computer.' });
    problem.setAttribute('role', 'alert');
    problem.style.color = '#ff6b6b';
    problem.hidden = true;
    const refresh = () => void api?.tvState?.().then((d) => {
      if (closed) return;
      problem.hidden = true;
      paintDesigns(Array.isArray(d.savedDesigns) ? d.savedDesigns as { id: string; name: string; picture?: string }[] : [], String(d.activeDesign ?? ''));
      switches.forEach((x) => x.paint(d[x.key] === true));
      if (typeof d.qrData === 'string' && d.qrData !== seen && document.activeElement !== link) link.value = seen = d.qrData;
      // Hidden somewhere else (switch or designer): drop the ON mark here too.
      if (activeId && d.showLt !== true && Date.now() - shownAt > 1500) { stopTimer(); activeId = null; updateLive(false); renderList(); }
    }).catch(() => { if (!closed) problem.hidden = false; });
    refresh();
    const poll = setInterval(refresh, 700);
    const overlays = overlaysSection();
    body.append(overlays.el, problem, openDesigner, make('h4', { textContent: 'My presets (click to preview)' }), designs, preview, formRow(onAir, offAir), ...switches.map((x) => x.b), link, qr, formRow(target), make('h4', { textContent: 'Quick lower thirds' }), live, list, editor, formRow(next, hideButton), make('label', { textContent: 'Auto-hide after seconds (0 = stay on screen)' }), seconds, make('label', { textContent: 'Shortcut (Ctrl + Alt + key; leave blank for none)' }), shortcut, message);
    void api?.load('quickLowerThirds').then(async (saved) => {
      // First run: keep the Projector/Stream choice already in use.
      const raw = saved ?? { target: ((await api.load('tvGraphics')) as { target?: unknown } | null)?.target };
      if (closed) return;
      const loaded = readQuickLowerThirdSettings(raw);
      settings = loaded; target.value = settings.target; seconds.value = String(settings.autoHideSeconds); shortcut.value = settings.shortcut;
      renderList(); message.textContent = 'Ready. Select a person to show their lower third.';
    }).catch(() => { message.textContent = 'Saved settings could not be loaded. Safe defaults are active.'; renderList(); });
    return () => { closed = true; overlays.dispose(); clearInterval(poll); stopTimer(); window.removeEventListener('keydown', onKey); };
  },
};
