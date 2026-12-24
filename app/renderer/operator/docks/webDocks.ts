/** Docks that show a web page from another tool (lower-third controller, chat, timer). Saved on this computer. */
import { askText } from '../core/dialogs';
import { $, note } from '../core/ctx';
import { icon } from '../core/icons';
import { savePrefs } from '../core/prefs';

const KEY = 'fgck.webDocks';
let docks: { id: string; url: string }[] = [];
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(docks)); } catch { /* kept until the app closes */ } };

function mount(d: { id: string; url: string }): void {
  const el = document.createElement('section');
  el.className = 'dock web-dock';
  el.id = d.id;
  const head = document.createElement('header');
  head.className = 'dock-h';
  const title = document.createElement('span');
  title.className = 'dock-t';
  title.textContent = new URL(d.url).host;
  const close = document.createElement('button');
  close.className = 'dock-x';
  close.innerHTML = icon('close');
  close.title = 'Remove this dock';
  close.onclick = () => { docks = docks.filter((x) => x.id !== d.id); store(); el.remove(); savePrefs(); };
  head.append(title, close);
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.src = d.url;
  el.append(head, frame);
  $('bottomRow').append(el);
}

async function add(): Promise<void> {
  const url = await askText('Add web dock', 'Web address (https://…)');
  if (!url) return;
  if (!/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url)) { note('That is not a web address. Start it with http:// or https://'); return; }
  const d = { id: `web-${Date.now()}`, url };
  docks.push(d);
  store();
  mount(d);
  savePrefs();
}

export function initWebDocks(): void {
  try { docks = JSON.parse(localStorage.getItem(KEY) ?? '[]'); docks.forEach(mount); } catch { docks = []; }
  const b = document.createElement('button');
  b.className = 'cbtn';
  b.innerHTML = `${icon('monitor')}<span class="cl">Add web dock</span>`;
  b.onclick = () => void add();
  document.querySelector('#dockControls .ctl')?.append(b);
  savePrefs();
}
