/** Use the stream picture as a camera in Zoom or Meet, through the free NDI Webcam. NDI Tools is linked, never bundled. */
import type { NdiOutputState } from '../../../../shared/ipc';
import type { AddonDock } from './shell';

export const ndiCameraDock: AddonDock = {
  id: 'ndiCamera',
  title: 'Zoom and Meet',
  mount(body) {
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', parent: HTMLElement = body): HTMLElementTagNameMap[K] => {
      const e = document.createElement(tag);
      e.textContent = text;
      parent.appendChild(e);
      return e;
    };
    const link = (text: string, href: string): void => {
      const a = make('a', text, make('p'));
      a.href = href;
      a.target = '_blank'; // the main process opens only the two official NDI pages
    };
    const status = make('p', 'Checking…');
    const button = make('button', 'Turn NDI output on');
    button.type = 'button';
    button.className = 'plain';
    let on = false;
    const show = (s: NdiOutputState): void => {
      on = s.on;
      button.textContent = on ? 'Turn NDI output off' : 'Turn NDI output on';
      button.disabled = !s.available;
      status.textContent = !s.available ? `NDI is not working on this computer: ${s.reason ?? 'unknown reason'}` : on ? `On. Choose “${s.name}” in NDI Webcam.` : (s.reason ?? 'Off');
    };
    const failed = (): void => void (status.textContent = 'NDI did not respond.');
    button.onclick = () => void window.studioApi?.setNdiOutput(!on).then(show).catch(failed);
    const steps = make('ol');
    for (const step of [
      'Install NDI Tools on this computer (link below). You only do this once.',
      'Press “Turn NDI output on” above.',
      'Open NDI Webcam and choose the studio’s name from the list.',
      'In Zoom or Google Meet, open video settings and choose the NDI camera.',
      'Sound is not included. Choose your microphone in Zoom or Meet as usual.',
    ]) make('li', step, steps);
    link('Download NDI Tools (official site)', 'https://ndi.video/tools/');
    link('ndi.video', 'https://ndi.video/');
    make('p', 'NDI® is a registered trademark of Vizrt NDI AB.');
    const refresh = (): void => void window.studioApi?.getNdiOutput().then(show).catch(failed);
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  },
};
