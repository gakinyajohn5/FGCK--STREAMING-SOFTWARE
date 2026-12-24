/** Menu bar and right-click menus. Items are rebuilt each time a menu opens, so checkmarks are always current. */
import { esc } from './ctx';
import { icon, type IconName } from './icons';

export interface MenuItem {
  label?: string;
  shortcut?: string;
  checked?: boolean;
  radio?: boolean;
  disabled?: boolean;
  separator?: boolean;
  title?: string;
  run?: () => void;
  icon?: IconName;
  swatch?: string;
  submenu?: MenuItem[];
}
export const sep = (): MenuItem => ({ separator: true });

let openPops: HTMLElement[] = [];
let onClose: (() => void) | null = null;

export function closeMenus(): void {
  openPops.forEach((p) => p.remove());
  openPops = [];
  onClose?.();
  onClose = null;
}

function build(items: MenuItem[], depth: number): HTMLElement {
  const pop = document.createElement('div');
  pop.className = 'menu-pop';
  pop.setAttribute('role', 'menu');
  pop.dataset.depth = String(depth);
  pop.innerHTML = items
    .map((it, i) => {
      if (it.separator) return '<div class="menu-sep" role="separator"></div>';
      const mark = it.checked ? `<span class="menu-mark">${it.radio ? '●' : icon('check')}</span>` : `<span class="menu-mark">${it.icon ? icon(it.icon) : ''}</span>`;
      const dot = it.swatch ? `<i class="swatch" style="background:${esc(it.swatch)}"></i>` : '';
      const arrow = it.submenu ? `<span class="menu-arrow">${icon('chevron')}</span>` : `<span class="menu-key">${esc(it.shortcut ?? '')}</span>`;
      const role = it.radio ? 'menuitemradio' : it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem';
      return `<button class="menu-item" role="${role}" data-i="${i}" ${it.disabled ? 'disabled' : ''} ${it.checked !== undefined ? `aria-checked="${it.checked}"` : ''} ${it.title ? `title="${esc(it.title)}"` : ''}>${mark}<span class="menu-label">${dot}${esc(it.label ?? '')}</span>${arrow}</button>`;
    })
    .join('');
  document.body.appendChild(pop);
  openPops.push(pop);

  const trimTo = (d: number) => {
    while (openPops.length > d + 1) openPops.pop()?.remove();
  };
  pop.addEventListener('mouseover', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('.menu-item');
    if (!btn || (btn as HTMLButtonElement).disabled) return;
    const it = items[Number(btn.dataset.i)];
    trimTo(depth);
    if (it.submenu) openSub(btn, it.submenu, depth + 1);
  });
  pop.addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = (e.target as HTMLElement).closest<HTMLElement>('.menu-item');
    if (!btn || (btn as HTMLButtonElement).disabled) return;
    const it = items[Number(btn.dataset.i)];
    if (it.submenu) {
      trimTo(depth);
      openSub(btn, it.submenu, depth + 1);
      return;
    }
    closeMenus();
    it.run?.();
  });
  pop.addEventListener('keydown', (e) => menuKeys(e, pop, items, depth, trimTo));
  return pop;
}

function openSub(anchor: HTMLElement, items: MenuItem[], depth: number): void {
  const pop = build(items, depth);
  const r = anchor.getBoundingClientRect();
  place(pop, r.right - 2, r.top - 4, r.left);
}

function place(pop: HTMLElement, x: number, y: number, altRight?: number): void {
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  let left = x;
  if (left + w > window.innerWidth - 4) left = altRight !== undefined ? Math.max(4, altRight - w + 2) : Math.max(4, window.innerWidth - w - 4);
  let top = y;
  if (top + h > window.innerHeight - 4) top = Math.max(4, window.innerHeight - h - 4);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

function menuKeys(e: KeyboardEvent, pop: HTMLElement, items: MenuItem[], depth: number, trimTo: (d: number) => void): void {
  const btns = Array.from(pop.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)'));
  const i = btns.indexOf(document.activeElement as HTMLButtonElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); btns[(i + 1) % btns.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); btns[(i - 1 + btns.length) % btns.length]?.focus(); }
  else if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
    const cur = document.activeElement as HTMLElement;
    const it = cur?.dataset?.i !== undefined ? items[Number(cur.dataset.i)] : undefined;
    if (it?.submenu) {
      e.preventDefault();
      e.stopPropagation();
      trimTo(depth);
      openSub(cur, it.submenu, depth + 1);
      openPops[openPops.length - 1]?.querySelector<HTMLElement>('.menu-item:not(:disabled)')?.focus();
    }
  } else if (e.key === 'ArrowLeft' && depth > 0) {
    e.preventDefault();
    e.stopPropagation();
    trimTo(depth - 1);
    openPops[openPops.length - 1]?.querySelector<HTMLElement>('.menu-item:not(:disabled)')?.focus();
  }
}

/** Right-click menu at a screen position. */
export function showContextMenu(x: number, y: number, items: MenuItem[]): void {
  closeMenus();
  const pop = build(items, 0);
  place(pop, x, y);
  pop.querySelector<HTMLElement>('.menu-item:not(:disabled)')?.focus();
}

export interface MenuDef {
  label: string | (() => string);
  items: () => MenuItem[];
}

const labelOf = (m: MenuDef): string => (typeof m.label === 'function' ? m.label() : m.label);

/** Builds the menu bar buttons inside `host`. Returns a function that rewrites the button names (language change). */
export function buildMenuBar(host: HTMLElement, menus: MenuDef[]): () => void {
  host.innerHTML = menus.map((m, i) => `<button class="mb-btn" role="menuitem" aria-haspopup="true" aria-expanded="false" data-m="${i}">${esc(labelOf(m))}</button>`).join('');
  const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('.mb-btn'));
  let current = -1;
  const open = (i: number, focusFirst: boolean) => {
    closeMenus();
    current = i;
    const btn = buttons[i];
    buttons.forEach((b, j) => b.setAttribute('aria-expanded', String(j === i)));
    const pop = build(menus[i].items(), 0);
    const r = btn.getBoundingClientRect();
    place(pop, r.left, r.bottom);
    onClose = () => {
      current = -1;
      buttons.forEach((b) => b.setAttribute('aria-expanded', 'false'));
    };
    if (focusFirst) pop.querySelector<HTMLElement>('.menu-item:not(:disabled)')?.focus();
  };
  host.addEventListener('click', (e) => {
    e.stopPropagation();
    const btn = (e.target as HTMLElement).closest<HTMLElement>('.mb-btn');
    if (!btn) return;
    const i = Number(btn.dataset.m);
    if (current === i) closeMenus();
    else open(i, false);
  });
  host.addEventListener('mouseover', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('.mb-btn');
    if (btn && current >= 0 && Number(btn.dataset.m) !== current) open(Number(btn.dataset.m), false);
  });
  host.addEventListener('keydown', (e) => {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); buttons[(i + 1) % buttons.length].focus(); if (current >= 0) open((i + 1) % buttons.length, true); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); const n = (i - 1 + buttons.length) % buttons.length; buttons[n].focus(); if (current >= 0) open(n, true); }
    else if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(i, true); }
  });
  document.addEventListener('click', () => closeMenus());
  window.addEventListener('blur', () => closeMenus());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openPops.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      closeMenus();
    }
  }, true);
  document.addEventListener('contextmenu', (e) => {
    if (!(e.target as HTMLElement).closest('.menu-pop')) closeMenus();
  }, true);
  return () => buttons.forEach((b, i) => { b.textContent = labelOf(menus[i]); });
}
