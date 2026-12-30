/** Draws the stinger above everything on an output. Sound comes from the projector window only. */
import type { StingerCue } from '../../shared/stingers';

export function initStingerLayer(root: HTMLElement, channel: 'screen' | 'stream'): void {
  const bridge = (window as unknown as { stingerOutput?: { onCue(l: (c: StingerCue) => void): void } }).stingerOutput;
  let video: HTMLVideoElement | null = null;
  const clear = (): void => {
    video?.pause();
    video?.removeAttribute('src');
    video?.load();
    video?.remove();
    video = null;
  };
  bridge?.onCue((cue) => {
    clear();
    if (!cue) return;
    const v = document.createElement('video');
    v.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;z-index:2147483647;pointer-events:none';
    v.muted = channel !== 'screen';
    v.volume = Math.max(0, Math.min(1, cue.volume / 100));
    const done = (): void => { if (video === v) clear(); };
    v.onended = done;
    v.onerror = done;
    v.src = cue.url;
    video = v;
    root.appendChild(v);
    void v.play().catch(done);
    setTimeout(done, 15_000); // a file that stalls must never stay on the screen
  });
}
