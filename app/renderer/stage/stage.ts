/**
 * Singers' stage display: current words, NEXT slide, clock and countdown.
 * Runs in the stage window on this computer and in a tablet browser over the LAN.
 * Read-only: it never sends commands. Slide text is only ever put in with textContent.
 */
import type { RemoteSlideBody, RemoteView } from '../../shared/remote';
import { forgetPin, hasCredentials, savePin, startLink, takeCredentialsFromAddress, type LinkProblem } from '../remote/link';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
let view: RemoteView | null = null;
let offset = 0; // studio computer clock minus this device's clock

function lines(box: HTMLElement, slide: RemoteSlideBody | null, empty: string): void {
  box.replaceChildren();
  const list = slide ? (slide.kind === 'blank' ? [''] : slide.lines) : [empty];
  for (const l of list.length ? list : ['']) {
    const d = document.createElement('div');
    d.textContent = l || '\u00a0';
    box.appendChild(d);
  }
}

/** Biggest text that still fits the box (a stage must be readable from the back of the platform). */
function fit(box: HTMLElement, prop: '--cur' | '--nxt', maxVh: number, minVh: number): void {
  const vh = window.innerHeight / 100;
  let size = maxVh;
  box.style.setProperty(prop, `${size * vh}px`);
  while (size > minVh && (box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1)) {
    size -= 0.5;
    box.style.setProperty(prop, `${size * vh}px`);
  }
}

function drawWords(): void {
  if (!view) return;
  $('curTag').textContent = view.current
    ? `NOW  ${view.current.n}/${view.count}${view.current.section ? '  ·  ' + view.current.section : ''}${view.current.ref ? '  ·  ' + view.current.ref : ''}`
    : '';
  lines($('current'), view.current, 'No slides loaded yet');
  $('nextTag').textContent = view.next ? `NEXT  ${view.next.n}${view.next.section ? '  ·  ' + view.next.section : ''}` : 'NEXT';
  lines($('next'), view.next, 'End of the list');
  const flags = $('flags');
  flags.replaceChildren();
  const add = (text: string, amber = false): void => {
    const f = document.createElement('span');
    f.className = amber ? 'flag amber' : 'flag';
    f.textContent = text;
    flags.appendChild(f);
  };
  if (view.blackScreen) add('SCREEN BLACK');
  if (view.blackStream) add('STREAM BLACK');
  if (view.blankWords) add('WORDS BLANK', true);
  document.body.classList.toggle('dim', view.blankWords || view.blackScreen);
  fit($('current'), '--cur', 11, 3);
  fit($('next'), '--nxt', 5, 2);
}

function tick(): void {
  const now = Date.now() + offset;
  const tz = view?.tz;
  let text: string;
  try {
    text = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit', hour12: false, ...(tz ? { timeZone: tz } : {}) }).format(now);
  } catch {
    text = new Date(now).toTimeString().slice(0, 5);
  }
  $('clock').textContent = text;
  const cd = $('countdown');
  const end = view?.countdownEndMs ?? 0;
  if (end > 0 && end > now - 1500) {
    const left = Math.max(0, Math.ceil((end - now) / 1000));
    const mm = Math.floor(left / 60);
    cd.textContent = `${mm}:${String(left % 60).padStart(2, '0')}`;
    cd.classList.toggle('low', left <= 30);
    cd.hidden = false;
  } else {
    cd.hidden = true;
  }
}

function showGate(message: string): void {
  $('stage').hidden = true;
  $('gate').hidden = false;
  $('gateMsg').textContent = message;
}

function onProblem(problem: LinkProblem): void {
  if (problem === 'pin') {
    forgetPin();
    showGate('Wrong or missing PIN.');
    return;
  }
  const c = $('conn');
  c.textContent = problem === 'offline' ? 'Lost contact with the studio' : 'Waiting...';
  c.hidden = false;
}

function connect(): void {
  $('gate').hidden = true;
  $('stage').hidden = false;
  startLink({
    onView: (v, o) => {
      view = v;
      offset = o;
      $('conn').hidden = true;
      document.title = `${v.church} Stage`;
      drawWords();
      tick();
    },
    onProblem,
    onConnected: () => ($('conn').hidden = true),
  });
}

function submitPin(): void {
  const pin = $<HTMLInputElement>('pinInput').value.trim();
  if (!/^\d{4}$/.test(pin)) {
    $('gateMsg').textContent = 'The PIN has 4 digits.';
    return;
  }
  savePin(pin);
  connect();
}
$('pinGo').addEventListener('click', submitPin);
$('pinInput').addEventListener('keydown', (e) => {
  if ((e as KeyboardEvent).key === 'Enter') submitPin();
});
window.addEventListener('resize', drawWords);
setInterval(tick, 500);

takeCredentialsFromAddress();
if (hasCredentials()) connect();
else showGate('');
