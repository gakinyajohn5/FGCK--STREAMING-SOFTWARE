/**
 * Browser side of the LAN link, shared by the phone page and the stage page.
 * Keeps the PIN only in this tab (sessionStorage), never in a URL the server sees:
 * a "#pin=1234" or "#view=token" part of the address is read once and then removed.
 */
import {
  REMOTE_HEADER_PIN,
  REMOTE_HEADER_VIEW,
  type RemoteCommand,
  type RemoteUnchanged,
  type RemoteView,
} from '../../shared/remote';

export type LinkProblem = 'pin' | 'locked' | 'offline' | 'slow';

export interface LinkHandlers {
  onView(view: RemoteView, clockOffsetMs: number): void;
  onProblem(problem: LinkProblem, detail?: number): void;
  onConnected(): void;
}

const KEY_PIN = 'fgck.pin';
const KEY_VIEW = 'fgck.view';

function remember(key: string, value: string | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Private tabs may refuse storage; the page then asks again after a reload.
  }
}
function recall(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Picks credentials out of the address hash (and removes them from the address bar). */
export function takeCredentialsFromAddress(): void {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  const pin = params.get('pin');
  const view = params.get('view');
  if (pin && /^\d{4}$/.test(pin)) remember(KEY_PIN, pin);
  if (view && /^[0-9a-f]{32,128}$/.test(view)) remember(KEY_VIEW, view);
  if (pin || view) history.replaceState(null, '', location.pathname + location.search);
}

export function savedPin(): string | null {
  return recall(KEY_PIN);
}
export function savePin(pin: string): void {
  remember(KEY_PIN, pin);
}
export function forgetPin(): void {
  remember(KEY_PIN, null);
}

function authHeaders(): Record<string, string> | null {
  const pin = recall(KEY_PIN);
  if (pin) return { [REMOTE_HEADER_PIN]: pin };
  const view = recall(KEY_VIEW);
  if (view) return { [REMOTE_HEADER_VIEW]: view };
  return null;
}

export function hasCredentials(): boolean {
  return authHeaders() !== null;
}

let epoch = 0;

/** Long-polls /api/state. Calls onView for every change; stops by itself on a wrong PIN. */
export function startLink(handlers: LinkHandlers): void {
  const mine = ++epoch; // an older loop notices the new number and stops
  let since = 0;
  let connected = false;
  const loop = async (): Promise<void> => {
    while (mine === epoch) {
      const headers = authHeaders();
      if (!headers) {
        handlers.onProblem('pin');
        break;
      }
      try {
        const sent = Date.now();
        const res = await fetch(`/api/state?since=${since}&wait=20`, { headers, cache: 'no-store' });
        if (res.status === 401 || res.status === 403) {
          handlers.onProblem('pin');
          break;
        }
        if (res.status === 429) {
          const retry = Number(res.headers.get('Retry-After')) || 2;
          if (retry > 5) handlers.onProblem('locked', retry); // a short slow-down is handled quietly
          await new Promise((r) => setTimeout(r, Math.min(retry, 65) * 1000));
          continue;
        }
        if (!res.ok) throw new Error('bad status');
        const data = (await res.json()) as RemoteView | RemoteUnchanged;
        if (!connected) {
          connected = true;
          handlers.onConnected();
        }
        since = data.v;
        if (!('unchanged' in data)) {
          // Use the middle of the request as the moment the host clock was read.
          const offset = data.serverNow - (sent + Date.now()) / 2;
          handlers.onView(data, offset);
        }
      } catch {
        connected = false;
        handlers.onProblem('offline');
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  };
  void loop();
}

export function stopLink(): void {
  epoch++;
}

export type SendResult = { ok: true; state: RemoteView } | { ok: false; problem: LinkProblem | 'refused' };

export async function sendCommand(command: RemoteCommand): Promise<SendResult> {
  const headers = authHeaders();
  if (!headers) return { ok: false, problem: 'pin' };
  try {
    const res = await fetch('/api/cmd', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
    });
    if (res.status === 401 || res.status === 403) return { ok: false, problem: 'pin' };
    if (res.status === 429) return { ok: false, problem: res.headers.get('Retry-After') === '1' ? 'slow' : 'locked' };
    if (!res.ok) return { ok: false, problem: 'refused' };
    const data = (await res.json()) as { state: RemoteView };
    return { ok: true, state: data.state };
  } catch {
    return { ok: false, problem: 'offline' };
  }
}
