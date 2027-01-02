/** Helper page. It only asks; the main computer decides. All text goes in with textContent. */
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const value = (id: string): string => $<HTMLInputElement>(id).value;
const say = (t: string): void => void ($('msg').textContent = t);
let token = sessionStorage.getItem('team') ?? '';
let lists = '';
let cameras: { slot: number; name: string; ready: boolean; frame: { zoom: number; x: number; y: number } }[] = [];
/** Shows the chosen camera's saved framing. */
function loadFrame(): void {
  const f = cameras.find((c) => String(c.slot) === value('cam'))?.frame;
  if (!f) return;
  $<HTMLInputElement>('zoom').value = String(f.zoom);
  $<HTMLInputElement>('panX').value = String(f.x);
  $<HTMLInputElement>('panY').value = String(f.y);
}

async function call(path: string, body?: unknown): Promise<Record<string, any> | null> {
  try {
    const res = await fetch(path, { method: body ? 'POST' : 'GET', cache: 'no-store', headers: { 'x-team': token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = (await res.json()) as Record<string, any>;
    if (res.status === 401) leave();
    if (!res.ok) {
      say(String(data.error ?? 'Not sent.'));
      return null;
    }
    return data;
  } catch {
    say('No connection to the main computer. Check whether your item arrived before sending again.');
    return null;
  }
}

function leave(): void {
  token = '';
  sessionStorage.removeItem('team');
  $('desk').hidden = true;
  $('join').hidden = false;
}

const act = (body: unknown): void => void call('/api/team/act', body).then((r) => r && (say(r.status === 'sent' ? 'Sent' : r.status === 'waiting' ? 'Waiting for the Director' : 'Not sent: the screen has changed'), poll()));

const option = (v: string, label: string): HTMLOptionElement => new Option(label, v);

let shownSlides = '';
let designs: { id: string; name: string; picture: string }[] = [];
function showChosen(): void {
  const picture = designs.find((p) => p.id === value('preset'))?.picture ?? '';
  $<HTMLImageElement>('chosen').src = picture;
  $('chosen').hidden = !picture;
}

async function poll(): Promise<void> {
  if (!token) return;
  const s = await call('/api/team/state');
  if (!s) return;
  if ($('msg').textContent?.startsWith('No connection')) say('Connected again.');
  $('join').hidden = true;
  $('desk').hidden = false;
  $('who').textContent = `${s.church}: ${s.name} (${s.role})${s.paused ? ' PAUSED' : s.locked ? ' LOCKED' : ''}`;
  $('live').textContent = `LIVE\n${s.live.join('\n')}\n\nNEXT\n${s.next.join('\n')}`;
  $('words').hidden = s.role !== 'words';
  $('graphics').hidden = s.role !== 'graphics';
  document.querySelectorAll<HTMLButtonElement>('#desk button').forEach((b) => (b.disabled = s.paused || s.locked || (b.dataset.nav !== undefined && !s.canNav)));
  const slides: string[] = s.slides ?? [];
  const slideKey = JSON.stringify([slides, s.liveIndex, s.paused, s.locked]);
  if (slideKey !== shownSlides) { // rebuilt only on change, so a tap is never lost
    shownSlides = slideKey;
    $('slides').replaceChildren(...slides.map((line, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `${i + 1}. ${line}`;
      b.disabled = s.paused || s.locked;
      if (i === s.liveIndex) b.setAttribute('aria-current', 'true');
      b.onclick = () => act({ type: 'goto', index: i });
      return b;
    }));
  }
  $('backgrounds').hidden = s.role !== 'backgrounds';
  $('camera').hidden = s.role !== 'camera';
  cameras = s.cameras ?? [];
  const next = JSON.stringify([s.books, s.presets, s.backgrounds, s.cameras?.map((c: { name: string; ready: boolean }) => [c.name, c.ready])]);
  if (next !== lists) {
    lists = next;
    if (s.books) $('book').replaceChildren(...s.books.map((b: { id: string; name: string }) => option(b.id, b.name)));
    if (s.presets) {
      const select = $<HTMLSelectElement>('preset'), kept = select.value;
      designs = s.presets;
      select.replaceChildren(...designs.map((p) => option(p.id, p.name)));
      if (designs.some((p) => p.id === kept)) select.value = kept;
      $('pictures').replaceChildren(...designs.filter((p) => p.picture).map((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        const img = document.createElement('img');
        img.src = p.picture;
        img.alt = p.name;
        b.append(img, p.name);
        b.onclick = () => { select.value = p.id; showChosen(); };
        return b;
      }));
      showChosen();
    }
    if (s.backgrounds) $('bg').replaceChildren(...s.backgrounds.map((b: { id: string; name: string }) => option(b.id, b.name)));
    if (s.cameras) {
      const chosen = value('cam');
      $('cam').replaceChildren(...cameras.map((c) => option(String(c.slot), c.ready ? c.name : `${c.name} (not connected)`)));
      if (chosen) $<HTMLSelectElement>('cam').value = chosen;
      else loadFrame();
    }
  }
  $('items').replaceChildren(...s.items.map((i: { summary: string; status: string }) => {
    const p = document.createElement('p');
    p.textContent = `${i.status === 'waiting' ? 'Waiting' : i.status === 'sent' ? 'Sent' : i.status === 'rejected' ? 'Rejected' : i.status === 'expired' ? 'Expired' : 'Undone'}: ${i.summary}`;
    return p;
  }));
}

$('go').onclick = async () => {
  const r = await call('/api/team/join', { name: value('name'), pin: value('pin') });
  if (!r) return;
  token = r.token;
  sessionStorage.setItem('team', token);
  say('');
  void poll();
};
$('find').onclick = async () => {
  const r = await call('/api/team/search', { text: value('q') });
  if (!r) return;
  $('songs').replaceChildren(...r.songs.map((s: { id: string; title: string }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `Send: ${s.title}`;
    b.onclick = () => act({ type: 'song', id: s.id });
    return b;
  }));
  say(r.songs.length ? '' : 'No songs found.');
};
document.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((b) => (b.onclick = () => act({ type: 'nav', step: Number(b.dataset.nav) })));
$('verse').onclick = () => act({ type: 'verse', book: value('book'), chapter: Number(value('ch')), from: Number(value('v1')), to: Number(value('v2') || value('v1')) });
$('lower').onclick = () => act({ type: 'lower', preset: value('preset'), title: value('title'), sub: value('sub') });
$('lowerHide').onclick = () => act({ type: 'lowerHide' });
$('tick').onclick = () => act({ type: 'ticker', text: value('ticker') });
$('tickOff').onclick = () => act({ type: 'ticker', text: '' });
$('count').onclick = () => act({ type: 'countdown', minutes: Number(value('mins')) });
$('countOff').onclick = () => act({ type: 'countdown', minutes: 0 });
$('logoOn').onclick = () => act({ type: 'logo', on: true });
$('logoOff').onclick = () => act({ type: 'logo', on: false });
$('preset').onchange = showChosen;
$('splitOn').onclick = () => act({ type: 'split', on: true });
$('splitOff').onclick = () => act({ type: 'split', on: false });
$('web').onclick = () => void window.open(`https://duckduckgo.com/?q=${encodeURIComponent(`${value('sTitle')} ${value('sArtist')} lyrics`)}`, '_blank', 'noopener');
$('addSong').onclick = () => act({ type: 'addSong', title: value('sTitle'), artist: value('sArtist'), text: value('sText') });
$('build').onclick = () => act({ type: 'newLower', from: value('preset'), name: value('nName'), title: value('nTitle'), sub: value('nSub') });
$('bgSend').onclick = () => act({ type: 'background', id: value('bg') });
$('cam').onchange = loadFrame;
$('camSend').onclick = () => act({ type: 'camera', slot: Number(value('cam')), zoom: Number(value('zoom')), x: Number(value('panX')), y: Number(value('panY')) });
setInterval(() => void poll(), 1000);
void poll();
