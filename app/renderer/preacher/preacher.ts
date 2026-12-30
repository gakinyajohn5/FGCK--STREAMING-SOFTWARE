/** Private preacher's timer for a tablet or third screen. Read-only; text goes in with textContent. */
import { REMOTE_HEADER_VIEW } from '../../shared/remote';
import { takeCredentialsFromAddress } from '../remote/link';

const $ = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
let endMs = 0;
let offset = 0;

function draw(): void {
  if (!endMs) {
    $('time').textContent = '--:--';
    return;
  }
  const left = Math.ceil((endMs - Date.now() - offset) / 1000);
  const s = Math.abs(left);
  // A minus sign means the preacher has gone over time.
  $('time').textContent = `${left < 0 ? '-' : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

async function poll(): Promise<void> {
  try {
    const res = await fetch('/api/preacher', { headers: { [REMOTE_HEADER_VIEW]: sessionStorage.getItem('fgck.view') ?? '' }, cache: 'no-store' });
    if (res.status === 401 || res.status === 403) {
      // Stop: repeating a wrong token would lock this address out.
      endMs = 0;
      $('note').textContent = '';
      $('conn').textContent = 'Open the new link from the studio computer.';
      return draw();
    }
    if (!res.ok) throw new Error('busy');
    const v = (await res.json()) as { endMs: number; note: string; serverNow: number };
    endMs = v.endMs;
    offset = v.serverNow - Date.now();
    $('note').textContent = v.note;
    $('conn').textContent = '';
  } catch {
    $('conn').textContent = 'Lost contact with the studio';
  }
  draw();
  setTimeout(() => void poll(), 1000);
}

$('full').addEventListener('click', () => void document.documentElement.requestFullscreen());
takeCredentialsFromAddress();
setInterval(draw, 500);
void poll();
