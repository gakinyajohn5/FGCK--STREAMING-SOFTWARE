/** Clara: offline help first, online AI only when asked. It never changes or shows anything by itself. */
import { HELP } from '../../../../ai/helpGuide';
import type { AiBridge } from '../../../../ai/types';

const studio = () => (window as unknown as { studioApi?: Partial<AiBridge> & { speechControl?: (c: { action: 'status' }) => Promise<unknown> } }).studioApi;

function offline(question: string): string | null {
  const words = question.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2);
  let best = { score: 0, answer: '' };
  for (const h of HELP) {
    const keys = `${h.words} ${h.sw}`.split(' ');
    const score = words.filter((w) => keys.includes(w)).length;
    if (score > best.score) best = { score, answer: h.answer };
  }
  return best.score >= 2 ? best.answer : null;
}

async function checkUp(): Promise<string> {
  const out: string[] = [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  const has = (kind: MediaDeviceKind) => devices.some((d) => d.kind === kind);
  out.push(has('videoinput') ? 'OK: a camera is connected.' : 'PROBLEM: no camera found. Check the cable and power.');
  out.push(has('audioinput') ? 'OK: a microphone or sound input is connected.' : 'PROBLEM: no microphone found.');
  out.push(navigator.onLine ? 'OK: the computer is on a network.' : 'NOTE: no network. Offline help still works; streaming and online help will not.');
  try {
    const reply = (await studio()?.speechControl?.({ action: 'status' })) as { data?: { status?: { missing?: unknown } }; value?: { status?: { missing?: unknown } } } | undefined;
    const status = (reply?.data ?? reply?.value)?.status;
    if (status) out.push(status.missing ? 'PROBLEM: speech listening is missing a file. Open the Voice panel.' : 'OK: speech engine and model are installed.');
  } catch {
    out.push('NOTE: could not check speech listening.');
  }
  out.push('Please look at the projector yourself: I cannot check it.');
  return out.join('\n');
}

function mountChat(body: HTMLElement, useOnline: () => boolean): void {
    const el = <K extends keyof HTMLElementTagNameMap>(tag: K, css = '', text = '') => {
      const e = document.createElement(tag);
      e.style.cssText = css;
      e.textContent = text;
      return e;
    };
    const chat = el('div', 'display:flex;flex-direction:column;gap:8px;flex:1;min-height:0;overflow-y:auto;padding:4px');
    const say = (text: string, mine = false) => {
      const bubble = el('div', `white-space:pre-wrap;padding:8px 10px;border-radius:12px;max-width:90%;line-height:1.4;${mine ? 'align-self:flex-end;background:var(--sel);color:var(--sel-ink)' : 'align-self:flex-start;background:var(--ctl);border:1px solid var(--edge)'}`, text);
      chat.append(bubble);
      chat.scrollTop = chat.scrollHeight;
      return bubble;
    };
    const input = el('input', 'flex:1;min-width:0;padding:8px');
    input.placeholder = 'Ask Clara...';
    input.maxLength = 600;
    input.setAttribute('aria-label', 'Question for Clara');
    const button = (label: string, run: () => void) => {
      const b = el('button', 'padding:6px 10px;border-radius:14px;cursor:pointer', label);
      b.type = 'button';
      b.onclick = run;
      return b;
    };
    const askOnline = async (question: string) => {
      const ask = studio()?.aiAsk;
      const bubble = say('Thinking...');
      try {
        const r = ask ? await ask({ task: 'help', text: question }) : null;
        bubble.textContent = !r ? 'Online help is not available here.' : r.ok ? r.text : `${r.error} Check Settings > AI.`;
      } catch {
        bubble.textContent = 'Online help failed. Check the internet and Settings > AI.';
      }
    };
    const answer = (question: string) => {
      if (!question.trim()) return;
      say(question.trim(), true);
      input.value = '';
      const found = offline(question);
      if (useOnline()) void askOnline(question.trim());
      else if (found) say(found);
      else say('I have no offline answer for that.').append(el('br'), button('Ask online', () => void askOnline(question.trim())));
    };
    input.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') answer(input.value); };
    const chips = el('div', 'display:flex;flex-wrap:wrap;gap:4px;margin:6px 0');
    for (const q of ['How do I add a video?', 'Why is my camera black?', 'How do I change Bible version?', 'How do rules work?']) chips.append(button(q, () => answer(q)));
    chips.append(button('Check my computer', () => void checkUp().then((t) => say(t)).catch(() => say('The check could not run.'))));
    const row = el('div', 'display:flex;gap:6px');
    row.append(input, button('Send', () => answer(input.value)));
    say('Hello, I am Clara. Ask me about this app, or tap a question below.');
    body.replaceChildren(chat, chips, row);
}

/** Clara's own window, floating over the app so it does not take a dock. */
export function initClara(bar: HTMLElement): void {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = '') => {
    const e = document.createElement(tag);
    e.style.cssText = css;
    e.textContent = text;
    return e;
  };
  const panel = make('section', 'position:fixed;right:16px;bottom:16px;width:min(400px,calc(100vw - 32px));height:min(560px,calc(100vh - 80px));z-index:60;flex-direction:column;background:Canvas;color:CanvasText;border:1px solid var(--edge);border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.45);overflow:hidden;display:none');
  panel.setAttribute('aria-label', 'Clara, AI helper');
  const head = make('header', 'display:flex;align-items:center;gap:8px;padding:10px 12px;background:var(--sel);color:var(--sel-ink)');
  const online = make('input', '');
  online.type = 'checkbox';
  const label = make('label', 'display:flex;gap:4px;align-items:center;margin-left:auto');
  label.append(online, 'Online AI');
  const close = make('button', 'cursor:pointer;padding:2px 8px', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close Clara');
  head.append(make('strong', 'font-size:15px', '\u2728 Clara'), label, close);
  const body = make('div', 'flex:1;min-height:0;display:flex;flex-direction:column;padding:10px');
  panel.append(head, body);
  document.body.append(panel);
  mountChat(body, () => online.checked);
  const open = make('button', '', '\u2728 Clara');
  open.type = 'button';
  open.className = 'addon-tab';
  const show = (on: boolean) => { panel.style.display = on ? 'flex' : 'none'; };
  open.onclick = () => show(panel.style.display === 'none');
  close.onclick = () => show(false);
  bar.append(open);
}
