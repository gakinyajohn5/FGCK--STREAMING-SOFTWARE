/** Phone page: big buttons plus the live and next slide. Sends only the eight allowed commands. */
import type { RemoteCommand, RemoteView } from '../../shared/remote';
import { forgetPin, hasCredentials, savePin, savedPin, sendCommand, startLink, takeCredentialsFromAddress, type LinkProblem } from './link';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const gate = $('gate');
const deck = $('deck');
const status = $('status');
let confirmTimer: ReturnType<typeof setTimeout> | null = null;
let listKey = '';

function showGate(message: string): void {
  deck.hidden = true;
  gate.hidden = false;
  $('gateMsg').textContent = message;
  $<HTMLInputElement>('pinInput').focus();
}

function setLines(box: HTMLElement, lines: string[] | undefined, empty: string): void {
  box.replaceChildren();
  const list = lines && lines.length ? lines : [empty];
  for (const line of list) {
    const d = document.createElement('div');
    d.textContent = line || '\u00a0'; // textContent only: slide text is never treated as HTML
    box.appendChild(d);
  }
}

function setStatus(text: string, bad = false): void {
  status.textContent = text;
  status.classList.toggle('bad', bad);
}

/** The church's name and logo, shown before and after the PIN. */
async function showBrand(): Promise<void> {
  try {
    const res = await fetch('/api/brand', { cache: 'no-store' });
    if (!res.ok) return;
    const { name, logo } = (await res.json()) as { name: string; logo: string };
    document.title = `${name} Remote`;
    document.querySelectorAll('[data-brand="name"]').forEach((e) => (e.textContent = name));
    document.querySelectorAll<HTMLImageElement>('[data-brand="logo"]').forEach((img) => {
      img.hidden = !logo;
      if (logo) img.src = logo;
    });
  } catch { /* the page still works without it */ }
}
void showBrand();

function draw(view: RemoteView): void {
  setStatus(view.title ? `${view.title} · ${view.count} slides` : `${view.count} slides`);
  const cur = view.current;
  $('liveNo').textContent = cur ? `#${cur.n} of ${view.count}` : '';
  $('liveSection').textContent = cur ? cur.section : '';
  setLines($('current'), cur?.kind === 'blank' ? ['(blank slide)'] : cur?.lines, 'No slides loaded yet');
  const nx = view.next;
  $('nextNo').textContent = nx ? `#${nx.n}` : '';
  $('nextSection').textContent = nx ? nx.section : '';
  setLines($('next'), nx ? (nx.kind === 'blank' ? ['(blank slide)'] : nx.lines) : undefined, 'End of the list');
  $('bBlank').classList.toggle('on', view.blankWords);
  $('bBlackScreen').classList.toggle('on', view.blackScreen);
  $('bBlackStream').classList.toggle('on', view.blackStream);
  $('bBlackScreen').textContent = view.blackScreen ? 'Screen is BLACK' : 'Black screen';
  $('bBlackStream').textContent = view.blackStream ? 'Stream is BLACK' : 'Black stream';
  $('bBlank').textContent = view.blankWords ? 'Words are BLANK' : 'Blank words';

  const key = JSON.stringify(view.list) + '|' + view.live + '|' + (view.live + 1);
  if (key !== listKey) {
    listKey = key;
    const ol = $('list');
    ol.replaceChildren();
    for (const row of view.list) {
      const li = document.createElement('li');
      li.dataset.n = String(row.n);
      if (row.n - 1 === view.live) li.className = 'live';
      else if (row.n - 1 === view.live + 1) li.className = 'next';
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = String(row.n);
      const body = document.createElement('span');
      body.className = 'txt';
      const sec = document.createElement('span');
      sec.className = 'sec';
      sec.textContent = row.section;
      body.appendChild(sec);
      body.appendChild(document.createTextNode(row.text || '(blank)'));
      li.append(n, body);
      ol.appendChild(li);
    }
    ol.querySelector('li.live')?.scrollIntoView({ block: 'nearest' });
  }
}

function onProblem(problem: LinkProblem, detail?: number): void {
  if (problem === 'pin') {
    forgetPin();
    showGate('Wrong or missing PIN. Check the number on the studio computer.');
  } else if (problem === 'locked') {
    setStatus(`Too many wrong PINs. Try again in ${detail ?? 60} seconds.`, true);
  } else if (problem === 'slow') {
    setStatus('Slow down a little...', true);
  } else {
    setStatus('Not connected to the studio. Check the Wi-Fi.', true);
  }
}

function connect(): void {
  gate.hidden = true;
  deck.hidden = false;
  setStatus('Connecting...');
  startLink({
    onView: (view) => draw(view),
    onProblem,
    onConnected: () => setStatus('Connected'),
  });
}

async function run(command: RemoteCommand): Promise<void> {
  navigator.vibrate?.(20);
  const result = await sendCommand(command);
  if (result.ok) draw(result.state);
  else if (result.problem === 'pin') {
    forgetPin();
    showGate('Wrong or missing PIN.');
  } else if (result.problem === 'refused') setStatus('The studio did not accept that.', true);
  else onProblem(result.problem === 'locked' ? 'locked' : result.problem);
}

document.querySelectorAll<HTMLButtonElement>('button[data-cmd]').forEach((b) => {
  b.addEventListener('click', () => {
    const cmd = b.dataset.cmd as RemoteCommand['cmd'];
    if (cmd === 'clearAll') {
      // Clear all blanks everything on both outputs: ask for a second tap.
      if (!b.classList.contains('confirm')) {
        b.classList.add('confirm');
        b.textContent = 'Tap again to clear all';
        confirmTimer = setTimeout(() => {
          b.classList.remove('confirm');
          b.textContent = 'Clear all';
        }, 3000);
        return;
      }
      if (confirmTimer) clearTimeout(confirmTimer);
      b.classList.remove('confirm');
      b.textContent = 'Clear all';
    }
    void run({ cmd } as RemoteCommand);
  });
});

$('list').addEventListener('click', (e) => {
  const li = (e.target as HTMLElement).closest('li');
  const n = Number(li?.dataset.n);
  if (Number.isInteger(n) && n >= 1) void run({ cmd: 'takeSlide', n });
});

function submitPin(): void {
  const pin = $<HTMLInputElement>('pinInput').value.trim();
  if (!/^\d{4}$/.test(pin)) {
    $('gateMsg').textContent = 'The PIN has 4 digits.';
    return;
  }
  savePin(pin);
  $('gateMsg').textContent = '';
  connect();
}
$('pinGo').addEventListener('click', submitPin);
$('pinInput').addEventListener('keydown', (e) => {
  if ((e as KeyboardEvent).key === 'Enter') submitPin();
});

takeCredentialsFromAddress();
if (hasCredentials() && savedPin()) connect();
else showGate('');
