/** Guided tour of the control window, and a computer check that suggests lighter settings. */
import { api } from './core/ctx';

const STEPS: [string, string, string][] = [
  ['#menubar', 'Menus', 'Settings, panels and tools are up here. Help opens this tutorial again.'],
  ['#dockLibrary', 'Library', 'Find songs, Bible verses, media and backgrounds. Add what you need to the slides.'],
  ['#dockSlides', 'Slides', 'The list for the service. Click a slide to get it ready.'],
  ['#viewPreview', 'Preview', 'What comes next. Check it here before anyone sees it.'],
  ['#btnTake', 'Show now', 'Sends the preview to the projector and stream.'],
  ['#viewLive', 'Live', 'What people are seeing now.'],
  ['#btnPanic', 'Clear everything', 'Use this if something wrong is on the screen. The F9 key does the same.'],
  ['#dockSources', 'Sources', 'Add a camera, pictures, the Bible or a background to a scene.'],
  ['#dockMixer', 'Sound', 'Set the sound level for the stream and recording.'],
  ['#dockControls', 'Go live', 'Start streaming or recording here. Set your stream key in Settings first.'],
];

function panel(): HTMLDialogElement {
  const d = document.createElement('dialog');
  d.style.cssText = 'position:fixed;inset:0;margin:0;padding:0;border:0;width:100vw;height:100vh;max-width:none;max-height:none;background:transparent;color:#f0f1f5;overflow:hidden';
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  return d;
}

const CARD = 'position:fixed;width:340px;max-width:90vw;box-sizing:border-box;padding:16px;background:#262a35;border:1px solid #6d7488;border-radius:8px;line-height:1.5';

function button(text: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.className = 'plain';
  b.addEventListener('click', run);
  return b;
}

export function openTour(): void {
  // Steps for panels that are closed are skipped.
  const steps = STEPS.filter(([sel]) => document.querySelector(sel)?.getClientRects().length);
  const d = panel();
  let at = 0;
  const show = () => {
    const [sel, title, words] = steps[at]!;
    const r = document.querySelector(sel)!.getBoundingClientRect();
    const ring = document.createElement('div');
    ring.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;outline:3px solid #ffcc4d;box-shadow:0 0 0 100vmax rgba(0,0,0,.65);pointer-events:none`;
    const card = document.createElement('div');
    card.style.cssText = CARD;
    const h = document.createElement('h3');
    h.textContent = `${title} (${at + 1} of ${steps.length})`;
    const p = document.createElement('p');
    p.textContent = words;
    const row = document.createElement('div');
    row.className = 'row end';
    if (at > 0) row.append(button('Back', () => { at--; show(); }));
    row.append(button('Close', () => d.close()), button(at === steps.length - 1 ? 'Finish' : 'Next', () => {
      if (at === steps.length - 1) { d.close(); void openMachineCheck(); } else { at++; show(); }
    }));
    card.append(h, p, row);
    d.replaceChildren(ring, card);
    // Below the highlighted part if it fits, else above, else over the middle of the window.
    const { offsetWidth: w, offsetHeight: ht } = card;
    const top = r.bottom + 12 + ht <= innerHeight ? r.bottom + 12 : r.top - 12 - ht >= 0 ? r.top - 12 - ht : (innerHeight - ht) / 2;
    card.style.top = `${top}px`;
    card.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
    (row.lastElementChild as HTMLButtonElement).focus();
  };
  d.showModal();
  show();
}

export async function openMachineCheck(): Promise<void> {
  const info = (window as unknown as { machineInfo?: () => { ramGB: number; cores: number } }).machineInfo?.();
  if (!info) return;
  // A computer sold as "8 GB" reports a little less, hence 7.
  const level = info.ramGB < 7 || info.cores < 4 ? 'light' : info.ramGB >= 15 && info.cores >= 8 ? 'strong' : 'normal';
  const motion = level === 'light' ? { enabled: false, fps: 15 as const } : { enabled: true, fps: level === 'strong' ? 25 as const : 15 as const };

  const d = panel();
  const card = document.createElement('div');
  card.style.cssText = `${CARD};left:50%;top:50%;transform:translate(-50%,-50%);box-shadow:0 0 0 100vmax rgba(0,0,0,.65)`;
  const line = (text: string) => { const p = document.createElement('p'); p.textContent = text; card.append(p); return p; };
  line(`This computer: ${info.ramGB.toFixed(1)} GB memory, ${info.cores} processor threads.`);
  line(`Suggested: ${motion.enabled ? `moving backgrounds at ${motion.fps} frames a second` : 'still backgrounds'}.`);
  if (level === 'light') line('Also close other programs, and leave voice suggestions off.');
  line('This lowers the load but cannot promise the computer will not hang. Practise with streaming and recording before a service.');
  const row = document.createElement('div');
  row.className = 'row end';
  const use = button('Use these settings', () => {
    use.disabled = true;
    void (async () => {
      try {
        await api.setExtras({ motion });
        d.close();
      } catch {
        use.disabled = false;
        line('The settings could not be saved. Try again.');
      }
    })();
  });
  row.append(button('Keep current settings', () => d.close()), use);
  card.append(row);
  d.append(card);
  d.showModal();
}

/** Shows the tutorial the first time the studio is opened on this computer. */
export function initTour(): void {
  try {
    if (localStorage.getItem('fgck-tour') === '1') return;
    localStorage.setItem('fgck-tour', '1');
  } catch {
    return;
  }
  setTimeout(openTour, 1200);
}
