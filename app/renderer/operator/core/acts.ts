/** One click handler for every element with data-act. Each module registers its own actions. */
import { note } from './ctx';
import { t } from './i18n';

export type ActFn = (el: HTMLElement, e: MouseEvent) => void | Promise<void>;
const acts = new Map<string, ActFn>();

export function registerActs(map: Record<string, ActFn>): void {
  for (const [name, fn] of Object.entries(map)) acts.set(name, fn);
}

/** Runs an action from code (menus, hotkeys) the same way a button click would. */
export function runAct(name: string): void {
  const fn = acts.get(name);
  if (fn) void Promise.resolve(fn(document.body, new MouseEvent('click'))).catch(report);
}

function report(err: unknown): void {
  console.error('operator action failed', err instanceof Error ? err.message : '');
  note(t('op.err.button'));
}

export function initActs(): void {
  document.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    const fn = el ? acts.get(el.dataset.act ?? '') : undefined;
    if (el && fn) void Promise.resolve(fn(el, e)).catch(report);
  });
}
