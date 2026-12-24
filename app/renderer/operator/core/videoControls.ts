/**
 * Control panels for the strips under the Sources dock (shown while the matching source is selected):
 *  - videoControls():       online video source: play / pause, from the start, go to m:ss, volume, mute, where the sound goes
 *  - lowerThirdControls():  text lower third: "show for N seconds", show, hide
 * They only change source props (the outputs read them): play state, seek (seekSec + seekNonce), volume, muted, audioTo,
 * live + liveUntil. The operator window never plays the video itself (its boxes are placeholders).
 */
import type { Source } from '../../../shared/scenes';
import { formatClock, parseClock, readVideoProps } from '../../shared/onlineVideo';
import type { AudioTo } from '../../shared/onlineVideo';
import { liveUntilFor } from '../../shared/sceneLayout';
import { t } from './i18n';
import { boolProp, h, line, numberProp } from './sourceKit';

interface Hooks {
  change(): void;
}

export function videoControls(s: Source, hooks: Hooks): HTMLElement {
  const root = h('div', 'vid-controls');
  const v = readVideoProps(s.props);
  const btn = (text: string, title: string, run: () => void): HTMLButtonElement => {
    const b = h('button', 'tool txt', text);
    b.type = 'button';
    b.title = title;
    b.setAttribute('aria-label', title);
    b.onclick = () => run();
    return b;
  };
  const seekTo = (sec: number, play = false): void => {
    s.props.seekSec = Math.max(0, sec);
    s.props.seekNonce = Math.floor(numberProp(s, 'seekNonce', 0)) + 1;
    if (play) s.props.playing = true;
    hooks.change();
  };
  const play = btn(v.playing ? `⏸ ${t('op.ov.pause')}` : `▶ ${t('op.ov.play')}`, t('op.ov.play'), () => {
    s.props.playing = !boolProp(s, 'playing', false);
    hooks.change();
  });
  const restart = btn(`⏮ ${t('op.ov.restart')}`, t('op.ov.restart'), () => seekTo(0, true));
  const go = h('input');
  go.type = 'text';
  go.size = 6;
  go.placeholder = formatClock(0);
  go.setAttribute('aria-label', t('op.ov.goto'));
  const goBtn = btn(t('op.ov.go'), t('op.ov.goto'), () => {
    const sec = parseClock(go.value);
    if (sec !== null) seekTo(sec);
  });
  go.onkeydown = (e) => { if (e.key === 'Enter') goBtn.click(); };
  const volume = h('input');
  volume.type = 'range';
  volume.min = '0'; volume.max = '1'; volume.step = '0.05';
  volume.value = String(v.volume);
  volume.onchange = () => { s.props.volume = Number(volume.value); hooks.change(); };
  const mute = h('input');
  mute.type = 'checkbox';
  mute.checked = v.muted;
  mute.onchange = () => { s.props.muted = mute.checked; hooks.change(); };
  const route = h('select');
  for (const a of ['screen', 'stream', 'both', 'none'] as AudioTo[]) route.append(new Option(t(`op.ov.audio.${a}`), a));
  route.value = v.audioTo;
  route.onchange = () => { s.props.audioTo = route.value; hooks.change(); };
  const hide = h('input');
  hide.type = 'checkbox';
  hide.checked = v.hideWhenFinished;
  hide.onchange = () => { s.props.hideWhenFinished = hide.checked; hooks.change(); };
  const row1 = h('div', 'vid-row');
  row1.append(play, restart);
  const row2 = h('div', 'vid-row');
  row2.append(h('span', '', t('op.ov.goto')), go, goBtn);
  root.append(row1, row2, line(t('op.ov.volume'), volume), line(t('op.ov.mute'), mute), line(t('op.ov.audio'), route), line(t('op.ov.hideEnd'), hide));
  return root;
}

export function lowerThirdControls(s: Source, hooks: Hooks): HTMLElement {
  const root = h('div', 'lt-controls');
  const secs = h('input');
  secs.type = 'number';
  secs.min = '1'; secs.max = '600';
  secs.value = String(numberProp(s, 'ltSeconds', 8));
  const seconds = (): number => Math.min(600, Math.max(1, Number(secs.value) || 8));
  secs.onchange = () => { s.props.ltSeconds = seconds(); hooks.change(); };
  const btn = (text: string, run: () => void): HTMLButtonElement => {
    const b = h('button', 'tool txt', text);
    b.type = 'button';
    b.onclick = () => run();
    return b;
  };
  const showFor = btn(t('op.lt.showFor', { n: seconds() }), () => {
    s.props.ltSeconds = seconds();
    s.props.live = true;
    s.props.liveUntil = liveUntilFor(Date.now(), seconds());
    hooks.change();
  });
  secs.oninput = () => { showFor.textContent = t('op.lt.showFor', { n: seconds() }); };
  const show = btn(t('op.lt.show'), () => { s.props.live = true; s.props.liveUntil = 0; hooks.change(); });
  const hide = btn(t('op.lt.hide'), () => { s.props.live = false; s.props.liveUntil = 0; hooks.change(); });
  const row = h('div', 'vid-row');
  row.append(showFor, show, hide);
  root.append(line(t('op.lt.seconds'), secs), row);
  return root;
}
