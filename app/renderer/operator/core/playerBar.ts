/** A player under the screens: where the video has reached, play, pause, seek, previous and next. */
import { playerSet, playerState, playerStep, putOnScreen } from '../docks/scenes';
import { fileKindFromUrl, localUrl } from '../../shared/sceneLayout';
import { t } from './i18n';
import { FileCheck } from './fileCheck';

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
  // Only the selected file's own player: another video or a camera on the monitors must not answer for it.
  const player = (id: string) => ['#monLive', '#monPreview']
    .map((m) => document.querySelector<HTMLVideoElement>(`${m} [data-source-id="${CSS.escape(id)}"] video`))
    .find(Boolean) ?? null;
  const check = new FileCheck();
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
  setInterval(() => {
    const { item, waiting } = playerState();
    bar.style.display = item ? 'flex' : 'none';
    if (!item) return;
    const url = localUrl(item.props.url, 'media') ?? '';
    const kind = item.type === 'image' || fileKindFromUrl(url) === 'image' ? 'image' : fileKindFromUrl(url);
    const picture = kind === 'image';
    check.look(picture ? '' : url, kind === 'audio' ? 'audio' : 'video');
    const v = picture ? null : player(item.id);
    const duration = check.duration;
    play.hidden = again.hidden = seek.hidden = picture;
    go.hidden = !waiting;
    play.textContent = item.props.paused === true ? '▶ Play' : '⏸ Pause';
    if (duration) seek.max = String(duration);
    if (v && document.activeElement !== seek) seek.value = String(v.currentTime);
    text.textContent = !picture && check.broken
      ? t(kind === 'audio' ? 'op.player.brokenSound' : 'op.player.broken', { name: item.name })
      : `${item.name}${duration ? `  ${v ? `${clock(v.currentTime)} / ` : ''}${clock(duration)}` : ''}${waiting ? '  (in Preview only)' : ''}`;
  }, 400);
  (host ?? document.body).append(bar);
}
