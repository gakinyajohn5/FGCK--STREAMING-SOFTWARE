/** Small helpers shared by the three AI docks (renderer only). */
import { esc, note } from '../renderer/operator/core/ctx';
import { t } from '../renderer/operator/core/i18n';
import { STRINGS } from './strings';
import type { AiBridge } from './types';

export { esc, note };

export function L(key: string, vars?: Record<string, string | number>): string {
  const v = t(key);
  const raw = v === key ? STRINGS[key] ?? key : v;
  return vars ? raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : raw;
}

/** `window.studioApi` plus the AI calls, when the preload exposes them. */
export function bridge(): Partial<AiBridge> {
  return ((window as unknown as { studioApi?: unknown }).studioApi ?? {}) as Partial<AiBridge>;
}

const CSS = `
.ai-box{display:flex;flex-direction:column;gap:8px;padding:8px;font-size:13px}
.ai-box h3{margin:0;font-size:14px}
.ai-box label{display:flex;flex-direction:column;gap:2px}
.ai-box input,.ai-box select,.ai-box textarea{font:inherit;padding:4px 6px;box-sizing:border-box;width:100%}
.ai-box textarea{min-height:140px;resize:vertical}
.ai-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.ai-row>label{flex:1 1 140px}
.ai-hint{opacity:.75;font-size:12px;margin:0}
.ai-msg{min-height:1.2em;margin:0}
.ai-warn{font-weight:600;margin:0}
.ai-cols{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ai-card{border:1px solid rgba(128,128,128,.4);border-radius:6px;padding:6px 8px;display:flex;flex-direction:column;gap:4px}
.ai-card.sub{margin-left:16px}
.ai-card .t{font-weight:600}
.ai-card .v{opacity:.8;font-size:12px}
.ai-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
`;

export function injectStyles(): void {
  if (document.getElementById('ai-styles')) return;
  const s = document.createElement('style');
  s.id = 'ai-styles';
  s.textContent = CSS;
  document.head.appendChild(s);
}

/**
 * The element a dock draws in: the one the page provides (id), or a new section added to the page when
 * the shell does not have one yet (the merger moves it into the dock layout).
 */
export function mountPoint(id: string, title: string, root?: HTMLElement | null): HTMLElement {
  injectStyles();
  const found = root ?? document.getElementById(id);
  const el = found ?? document.createElement('section');
  if (!found) {
    el.id = id;
    const h = document.createElement('h3');
    h.textContent = title;
    el.appendChild(h);
    (document.getElementById('docks') ?? document.body).appendChild(el);
  }
  el.classList.add('ai-box');
  return el;
}

export function download(name: string, text: string, mime = 'text/plain'): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const el = <T extends HTMLElement>(root: ParentNode, sel: string): T => root.querySelector(sel) as T;
