/** The Docks button and its panels. A broken dock shows a message and never affects the rest of the app. */
export interface AddonDock {
  id: string;
  title: string;
  /** Build the panel. Return a function that stops timers and listeners; it runs when the dock closes. */
  mount(body: HTMLElement): void | (() => void);
}

const KEY = 'addonDocks.v1';

function load(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
};

export function initAddonShell(docks: readonly AddonDock[], host: HTMLElement): void {
  const open = new Map<string, () => void>();
  const stack = el('div', 'addon-stack');
  const menu = el('div', 'addon-menu');
  const tabs = el('nav', 'addon-tabs');
  stack.append(tabs);
  const panels = new Map<string, { panel: HTMLElement; tab: HTMLButtonElement }>();
  let shown = '';
  // One panel at a time. The others stay mounted, only hidden, so their timers and banners keep running.
  const select = (id: string) => {
    shown = panels.has(id) ? id : [...panels.keys()].pop() ?? '';
    for (const [key, x] of panels) {
      x.panel.hidden = key !== shown;
      x.tab.setAttribute('aria-selected', String(key === shown));
    }
  };
  const button = el('button', 'addon-btn', 'Extras');
  button.type = 'button';
  menu.hidden = true;
  button.onclick = () => { menu.hidden = !menu.hidden; };
  // Open panels get their own column, so they never cover the slides or the Start buttons.
  const fit = () => {
    document.body.classList.toggle('has-addons', open.size > 0);
    const view = document.defaultView;
    if (view) view.dispatchEvent(new view.Event('resize'));
  };
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify([...open.keys()])); } catch { /* not remembered */ }
  };

  const toggle = (d: AddonDock) => {
    const close = open.get(d.id);
    if (close) {
      open.delete(d.id);
      close();
      panels.get(d.id)?.tab.remove();
      panels.delete(d.id);
      select(shown);
      fit();
      return save();
    }
    const panel = el('section', 'dock addon-dock');
    const head = el('header', 'dock-h');
    const x = el('button', 'dock-x', '×');
    x.type = 'button';
    x.title = 'Hide this dock';
    x.onclick = () => toggle(d);
    head.append(el('span', 'dock-t', d.title), x);
    const body = el('div', 'dock-b');
    panel.append(head, body);
    stack.append(panel);
    const tab = el('button', 'addon-tab', d.title);
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.onclick = () => select(d.id);
    tabs.append(tab);
    panels.set(d.id, { panel, tab });
    let stop: void | (() => void);
    try {
      stop = d.mount(body);
    } catch (err) {
      console.error(d.id, err);
      body.textContent = 'This dock had a problem. The rest of the app is not affected.';
    }
    open.set(d.id, () => {
      try { stop?.(); } catch (err) { console.error(d.id, err); }
      panel.remove();
    });
    select(d.id);
    fit();
    save();
  };

  for (const d of docks) {
    const item = el('button', 'addon-item', d.title);
    item.type = 'button';
    item.onclick = () => { menu.hidden = true; if (open.has(d.id) && shown !== d.id) select(d.id); else toggle(d); };
    menu.append(item);
  }
  host.append(button, menu);
  (document.getElementById('topRow') ?? document.body).append(stack);
  const remembered = load();
  docks.filter((d) => remembered.includes(d.id)).forEach(toggle);
}
