/** Logos, countdown, message line and the all-scenes Words switch, moved out of the Layers dock. */
import { openDialog } from '../core/dialogs';
import { $, ctx, send } from '../core/ctx';
import { prefs, savePrefs } from '../core/prefs';
import { toggleWords } from './centre';

type Id = 'biglogo' | 'logo' | 'countdown' | 'ticker' | 'lyrics';
const NAMES: Record<Id, string> = { biglogo: 'Full logo', logo: 'Logo in corner', countdown: 'Countdown', ticker: 'Message line', lyrics: 'All words' };
type CountPos = 'corner' | 'center';
type TextPos = 'bottom' | 'bottom-static' | 'top';
interface Data { times: { minutes: number; pos: CountPos }[]; messages: { text: string; pos: TextPos }[]; last: { minutes: number; pos: CountPos } }

let data: Data = { times: [], messages: [], last: { minutes: 10, pos: 'corner' } };
const countPos = (v: unknown): CountPos => (v === 'center' ? 'center' : 'corner');
const textPos = (v: unknown): TextPos => (v === 'top' || v === 'bottom-static' ? v : 'bottom');
const mins = (v: unknown) => Math.max(1, Math.min(180, Math.round(Number(v)) || 10));

const isOn = (id: Id): boolean => {
  const s = ctx.studio;
  if (id === 'biglogo') return s.overlays.logoFull;
  if (id === 'logo') return s.overlays.logoCorner;
  if (id === 'countdown') return s.overlays.countdownEndMs > Date.now();
  if (id === 'ticker') return s.overlays.tickerText !== '';
  return !(s.screen.blankText && s.stream.blankText);
};
const locked = (id: Id) => prefs.layerLocks[id] === true;
const save = () => void window.dockApi?.save('overlays', data);

function startCountdown(minutes: number, pos: CountPos): void {
  if (locked('countdown')) return;
  data.last = { minutes, pos };
  $<HTMLInputElement>('countMin').value = String(minutes);
  $<HTMLSelectElement>('countPos').value = pos;
  send({ type: 'APP_COUNTDOWN', endMs: Date.now() + minutes * 60_000, pos });
  save();
}
function showMessage(text: string, pos: TextPos): void {
  if (locked('ticker')) return;
  prefs.lastTicker = text;
  savePrefs();
  send({ type: 'APP_TICKER', text, pos });
}

function toggle(id: Id): void {
  if (locked(id)) return;
  const on = !isOn(id);
  if (id === 'biglogo') send({ type: 'APP_LOGO', logoFull: on });
  else if (id === 'logo') send({ type: 'APP_LOGO', logoCorner: on });
  else if (id === 'lyrics') toggleWords();
  else if (id === 'countdown') {
    if (on) startCountdown(data.last.minutes, data.last.pos);
    else send({ type: 'APP_COUNTDOWN', endMs: 0 });
  } else if (!on) {
    prefs.lastTicker = ctx.studio.overlays.tickerText;
    savePrefs();
    send({ type: 'APP_TICKER', text: '' });
  } else if (prefs.lastTicker) showMessage(prefs.lastTicker, textPos($<HTMLSelectElement>('tickerPos').value));
  else openDialog('wordsDialog');
}

const button = (text: string, run: () => void) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.onclick = run;
  return b;
};
const row = (...items: HTMLElement[]) => {
  const d = document.createElement('div');
  d.className = 'row';
  d.append(...items);
  return d;
};

/** An ON/OFF button that keeps itself up to date. */
function onOff(id: Id): { el: HTMLButtonElement; paint: () => void } {
  const el = button('', () => { toggle(id); });
  const paint = () => {
    const on = isOn(id);
    const text = `${NAMES[id]}: ${on ? 'ON' : 'OFF'}${locked(id) ? ' (locked)' : ''}`;
    if (el.textContent !== text) el.textContent = text;
    el.setAttribute('aria-pressed', String(on));
    el.disabled = locked(id);
    el.style.background = on ? '#1a7f37' : '#b3261e';
    el.style.color = '#fff';
  };
  return { el, paint };
}
function withLock(id: Id): { el: HTMLElement; paint: () => void } {
  const main = onOff(id);
  const lock = button('', () => { prefs.layerLocks[id] = !locked(id); savePrefs(); paint(); });
  const paint = () => {
    main.paint();
    const text = locked(id) ? 'Unlock' : 'Lock';
    if (lock.textContent !== text) { lock.textContent = text; lock.setAttribute('aria-label', `${text} ${NAMES[id]}`); }
  };
  main.el.style.flex = '1';
  return { el: row(main.el, lock), paint };
}
const keepPainted = (paint: () => void) => {
  paint();
  const timer = setInterval(paint, 300);
  return () => clearInterval(timer);
};

/** The section shown at the top of TV graphics. */
export function overlaysSection(): { el: HTMLElement; dispose: () => void } {
  const el = document.createElement('div');
  const times = document.createElement('div');
  const messages = document.createElement('div');
  const switches = (['biglogo', 'logo', 'countdown', 'ticker'] as const).map(withLock);
  const saved = (label: string, run: () => void, remove: () => void) => {
    const use = button(label, run);
    use.style.flex = '1';
    const del = button('×', () => { remove(); save(); list(); });
    del.setAttribute('aria-label', `Delete saved ${label}`);
    return row(use, del);
  };
  const list = () => {
    times.replaceChildren(...data.times.map((x, i) => saved(`${x.minutes} min (${x.pos === 'center' ? 'centre' : 'corner'})`, () => startCountdown(x.minutes, x.pos), () => data.times.splice(i, 1))));
    messages.replaceChildren(...data.messages.map((x, i) => saved(x.text, () => showMessage(x.text, x.pos), () => data.messages.splice(i, 1))));
  };
  const saveTime = button('Save countdown time', () => {
    const item = { minutes: mins($<HTMLInputElement>('countMin').value), pos: countPos($<HTMLSelectElement>('countPos').value) };
    if (data.times.length < 20 && !data.times.some((x) => x.minutes === item.minutes && x.pos === item.pos)) data.times.push(item);
    save(); list();
  });
  const saveMessage = button('Save message', () => {
    const text = $<HTMLInputElement>('tickerText').value.trim();
    if (!text) { openDialog('wordsDialog'); return; }
    const item = { text, pos: textPos($<HTMLSelectElement>('tickerPos').value) };
    if (data.messages.length < 20 && !data.messages.some((x) => x.text === item.text && x.pos === item.pos)) data.messages.push(item);
    save(); list();
  });
  const hint = document.createElement('p');
  hint.textContent = 'To save a new one: press Edit, type it, close the window, then press Save.';
  el.append(...switches.map((x) => x.el), button('Edit message and countdown', () => openDialog('wordsDialog')), hint, row(saveTime, saveMessage), times, messages);
  list();
  const stop = keepPainted(() => switches.forEach((x) => x.paint()));
  // The saved lists arrive a moment after start-up; draw them again then.
  const again = setTimeout(list, 500);
  return { el, dispose: () => { stop(); clearTimeout(again); } };
}

export function initOverlays(): void {
  void window.dockApi?.load('overlays').then((raw) => {
    const r = (raw && typeof raw === 'object' ? raw : null) as Partial<Data> | null;
    if (r) {
      data = {
        times: (Array.isArray(r.times) ? r.times : []).slice(0, 20).map((x) => ({ minutes: mins(x?.minutes), pos: countPos(x?.pos) })),
        messages: (Array.isArray(r.messages) ? r.messages : []).filter((x) => typeof x?.text === 'string' && x.text).slice(0, 20).map((x) => ({ text: x.text.slice(0, 300), pos: textPos(x.pos) })),
        last: { minutes: mins(r.last?.minutes), pos: countPos(r.last?.pos) },
      };
    } else if (prefs.lastTicker) data.messages = [{ text: prefs.lastTicker, pos: 'bottom' }];
    $<HTMLInputElement>('countMin').value = String(data.last.minutes);
    $<HTMLSelectElement>('countPos').value = data.last.pos;
    if (!r) save();
  });
  // A countdown started from the window is remembered too.
  document.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('[data-act="count-start"]')) return;
    data.last = { minutes: mins($<HTMLInputElement>('countMin').value), pos: countPos($<HTMLSelectElement>('countPos').value) };
    save();
  });
  const quick = [onOff('biglogo'), onOff('countdown')];
  document.querySelector('.addon-menu')?.append(...quick.map((x) => x.el));
  const words = withLock('lyrics');
  words.el.title = 'Shows or hides words in every scene';
  $('sources').before(words.el);
  keepPainted(() => { quick.forEach((x) => x.paint()); words.paint(); });
}
