/**
 * English / Kiswahili for the operator screen.
 * Words come from the shared tables (app/i18n/en.json, sw.json) first, then from the operator's own
 * supplement (operator/i18n/*.json, keys start with "op."). The supplement is there because the shared
 * tables were written for the old page; Gemini can merge it into app/i18n (see REQUESTS.md).
 *
 * Two ways to translate:
 *  - code:  t('op.take')  or  t('op.slides.titleWith', { title })
 *  - static HTML: the page keeps its English text; applyI18n() swaps every text, title, placeholder and
 *    aria-label whose English text is in the tables (so check.mjs still works on index.html).
 * The language is a screen preference kept on this computer. It never touches songs or the outputs.
 */
import { CHURCH_PROFILE } from '../../../../config/churchProfile';
import sharedEn from '../../../i18n/en.json';
import sharedSw from '../../../i18n/sw.json';
import opEn from '../i18n/en.json';
import opSw from '../i18n/sw.json';
import { emit } from './ctx';

export type Lang = 'en' | 'sw';
type Table = Record<string, string>;

const EN: Table = { ...(opEn as Table), ...(sharedEn as Table) };
const SW: Table = { ...(opSw as Table), ...(sharedSw as Table) };

const KEY = `${CHURCH_PROFILE.shortName.toLowerCase().replace(/\W+/g, '-')}:operator-lang:v1`;
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

function loadLang(): Lang {
  try {
    return localStorage.getItem(KEY) === 'sw' ? 'sw' : 'en';
  } catch {
    return 'en';
  }
}
let lang: Lang = loadLang();
export const getLang = (): Lang => lang;
export const locale = (): string => (lang === 'sw' ? 'sw-KE' : 'en-KE');

/** Reverse table: normalised English text -> key. The shared tables win over the supplement. */
const reverse = new Map<string, string>();
for (const table of [opEn as Table, sharedEn as Table]) for (const [k, v] of Object.entries(table)) reverse.set(norm(v), k);

/** Translates a key. Unknown keys show the English text, then the key itself (never an empty label). */
export function t(key: string, vars?: Record<string, string | number>): string {
  const raw = (lang === 'sw' ? SW[key] : EN[key]) ?? EN[key] ?? key;
  return vars ? raw.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m)) : raw;
}

/** Translates a piece of English text from the HTML, or returns null when it is not in the tables. */
function trText(english: string): string | null {
  const key = reverse.get(norm(english));
  if (!key) return null;
  return (lang === 'sw' ? SW[key] : EN[key]) ?? null;
}

const textOriginal = new WeakMap<Text, string>();
const attrOriginal = new WeakMap<Element, Record<string, string>>();
const ATTRS = ['title', 'placeholder', 'aria-label'] as const;

/** Swaps the words of every static element under `root`. Safe to call again and again. */
export function applyI18n(root: ParentNode = document.body): void {
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = n.parentElement;
      if (!p || p.closest('script, style, [data-noi18n]')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  for (const node of nodes) {
    const original = textOriginal.get(node) ?? node.data;
    const found = trText(original);
    if (found === null) continue;
    if (!textOriginal.has(node)) textOriginal.set(node, original);
    const lead = /^\s*/.exec(original)?.[0] ?? '';
    const trail = /\s*$/.exec(original)?.[0] ?? '';
    const next = lead + found + trail;
    if (node.data !== next) node.data = next;
  }
  const scope = root instanceof Element ? [root, ...Array.from(root.querySelectorAll('*'))] : Array.from(root.querySelectorAll('*'));
  for (const el of scope) {
    if (el.closest('[data-noi18n]')) continue;
    for (const a of ATTRS) {
      const stored = attrOriginal.get(el);
      const original = stored?.[a] ?? el.getAttribute(a);
      if (original === null || original === undefined) continue;
      const found = trText(original);
      if (found === null) continue;
      if (!stored?.[a]) attrOriginal.set(el, { ...(stored ?? {}), [a]: original });
      if (el.getAttribute(a) !== found) el.setAttribute(a, found);
    }
  }
  document.documentElement.lang = lang;
  const title = `${CHURCH_PROFILE.shortName} ${t('app.title')}`;
  if (document.title !== title) document.title = title;
}

/** Changes the language of the controls and redraws everything that was drawn by code. */
export function setLang(next: Lang): void {
  if (next === lang) return;
  lang = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Not remembered this time; the screen still switches.
  }
  applyI18n();
  emit('lang');
}

/** Time for lists ("Saved 12 Dec 2026, 10:30"). */
export function whenText(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
}
