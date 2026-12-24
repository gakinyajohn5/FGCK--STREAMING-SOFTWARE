/** Small helpers for the Layouts, Markers and Rules docks. */
import type { DockId } from '../../../../shared/docks';

export const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A dock's saved data: read once, held in memory, written after each change. */
export function makeStore<T>(id: DockId, clean: (raw: unknown) => T) {
  let value = clean(null);
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((fn) => guard(fn));
  let loaded = false;
  const ready = Promise.resolve(window.dockApi?.load(id))
    .then((raw) => { value = clean(raw ?? null); })
    .catch((err: unknown) => console.error(id, err))
    .then(() => { loaded = true; changed(); });
  return {
    ready,
    get loaded() { return loaded; },
    get: (): T => value,
    /** Ignored until the saved file has been read, so it can never be overwritten by defaults. */
    set(next: T): void {
      if (!loaded) return;
      value = next;
      void window.dockApi?.save(id, value).then((ok) => { if (!ok) console.error(`${id}: not saved`); }).catch((err: unknown) => console.error(id, err));
      changed();
    },
    watch(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

/** An error inside a dock stays inside it. */
export function guard(fn: () => unknown): void {
  const fail = (err: unknown) => console.error('dock', err);
  try {
    const r = fn();
    if (r instanceof Promise) r.catch(fail);
  } catch (err) { fail(err); }
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', ...children: Node[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  e.append(...children);
  return e;
}

export function btn(text: string, run: () => unknown): HTMLButtonElement {
  const b = el('button', text);
  b.type = 'button';
  b.className = 'plain small';
  b.onclick = () => guard(run);
  return b;
}

export const line = (...children: Node[]): HTMLDivElement => {
  const d = el('div', '', ...children);
  d.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:4px 0';
  return d;
};

export function select(options: readonly (readonly [string, string])[], value: string, label: string): HTMLSelectElement {
  const s = el('select');
  s.setAttribute('aria-label', label);
  for (const [v, t] of options) s.append(new Option(t, v));
  if (options.some(([v]) => v === value)) s.value = value;
  return s;
}
