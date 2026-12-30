/** Operator panel for the private preacher's timer. Nothing here is sent to the projector or stream. */
import type { RemoteControl, RemoteInfo } from '../../../../shared/ipc';
import type { AddonDock } from './shell';

type Api = { remoteControl?(c: RemoteControl): Promise<RemoteInfo> };

export const preacherDock: AddonDock = {
  id: 'preacher',
  title: 'Preacher’s timer',
  mount(body) {
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = ''): HTMLElementTagNameMap[K] => {
      const e = document.createElement(tag);
      e.textContent = text;
      body.appendChild(e);
      return e;
    };
    const api = (window as unknown as { studioApi?: Api }).studioApi;
    const status = make('p');
    const minutes = make('input');
    minutes.type = 'number';
    minutes.min = '1';
    minutes.max = '600';
    minutes.value = '30';
    minutes.setAttribute('aria-label', 'Minutes');
    const show = (info: RemoteInfo): void => {
      const p = info.preacher;
      const left = p?.endMs ? Math.ceil((p.endMs - Date.now()) / 1000) : null;
      status.textContent = left === null ? 'Timer stopped' : `${left < 0 ? 'Over by' : 'Left:'} ${Math.floor(Math.abs(left) / 60)}:${String(Math.abs(left) % 60).padStart(2, '0')}`;
      if (p?.note) status.textContent += ` · Note: ${p.note}`;
      if (document.activeElement !== link) link.value = info.preacherUrl ?? '';
    };
    const send = (c: RemoteControl): void => void api?.remoteControl?.(c).then(show).catch(() => (status.textContent = 'The timer did not respond.'));
    const button = (text: string, run: () => void): void => {
      const b = make('button', text);
      b.type = 'button';
      b.className = 'plain';
      b.onclick = run;
    };
    button('Start timer', () => send({ action: 'preacherStart', minutes: Number(minutes.value) }));
    button('Stop and clear', () => send({ action: 'preacherStop' }));
    const note = make('input');
    note.type = 'text';
    note.maxLength = 120;
    note.placeholder = '5 minutes';
    note.setAttribute('aria-label', 'Note to the preacher');
    button('Send note', () => send({ action: 'preacherNote', note: note.value.trim() }));
    button('Remove note', () => send({ action: 'preacherNote', note: '' }));
    button('Open timer window', () => send({ action: 'openPreacher' }));
    make('p', 'Tablet link (same Wi-Fi). Open it again after restarting the studio:');
    const link = make('input');
    link.readOnly = true;
    link.onfocus = () => link.select();
    send({ action: 'status' });
    const timer = setInterval(() => send({ action: 'status' }), 1000);
    return () => clearInterval(timer);
  },
};
