/** A player under the screens: where the video has reached, play, pause, seek, previous and next. */
import { playerSet, playerState, playerStep, putOnScreen } from '../docks/scenes';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function mountPlayerBar(): void {
  const host = document.getElementById('monLive')?.closest('section, .centre, main') as HTMLElement | null;
  const bar = document.createElement('div');
  bar.id = 'playerBar';
  bar.style.cssText = 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:4px 8px';
  const button = (label: string, act: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'plain';
    b.textContent = label;
    b.onclick = act;
    bar.append(b);
    return b;
  };
  const video = () => document.querySelector<HTMLVideoElement>('#monLive video') ?? document.querySelector<HTMLVideoElement>('#monPreview video');
  const jump = (to: number) => { const i = playerState().item; if (i) playerSet(i.id, { seekTo: Math.max(0, to), seekSeq: Date.now() }); };
  button('⏮ Previous', () => playerStep(-1));
  const play = button('Pause', () => { const i = playerState().item; if (i) playerSet(i.id, { paused: i.props.paused !== true }); });
  const again = button('↺ Start again', () => jump(0));
  button('Next ⏭', () => playerStep(1));
  const seek = document.createElement('input');
  seek.type = 'range';
  seek.min = '0';
  seek.step = '0.1';
  seek.style.cssText = 'flex:1;min-width:120px';
  seek.setAttribute('aria-label', 'Position in the video');
  seek.onchange = () => jump(Number(seek.value));
  const text = document.createElement('span');
  bar.append(seek, text);
  const go = button('Put on screen', putOnScreen);
  go.classList.add('accent');
  let since = 0, last = '';
  setInterval(() => {
    const { item, waiting } = playerState();
    bar.style.display = item ? 'flex' : 'none';
    if (!item) return;
    const picture = item.type === 'image';
    const v = picture ? null : video();
    if (item.id !== last) { last = item.id; since = Date.now(); }
    play.hidden = again.hidden = seek.hidden = picture;
    go.hidden = !waiting;
    play.textContent = item.props.paused === true ? '▶ Play' : '⏸ Pause';
    if (v && v.duration && document.activeElement !== seek) { seek.max = String(v.duration); seek.value = String(v.currentTime); }
    const broken = !picture && !(v && v.readyState > 0) && Date.now() - since > 4000;
    text.textContent = broken ? `${item.name}: cannot play this file. Use an MP4 (H.264) video.`
      : `${item.name}${v?.duration ? `  ${clock(v.currentTime)} / ${clock(v.duration)}` : ''}${waiting ? '  (in Preview only)' : ''}`;
  }, 400);
  (host ?? document.body).append(bar);
}
