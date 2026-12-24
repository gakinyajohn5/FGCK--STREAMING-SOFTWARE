/** Status bar: LIVE and REC timers, reconnect countdown, CPU, network light. Uses AppStats when it arrives. */
import { readOnlineState } from '../../../shell/preflightCheck';
import { $, ctx, formatClock, on } from './core/ctx';
import { t } from './core/i18n';

const STATS_FRESH_MS = 3500;

export function renderStatusBar(): void {
  const now = Date.now();
  const fresh = ctx.stats && now - ctx.stats.at < STATS_FRESH_MS ? ctx.stats.value : null;
  const local = (ch: 'stream' | 'recording') => (ctx.runner[ch].liveSince ? now - (ctx.runner[ch].liveSince as number) : 0);
  const streamState = ctx.runner.stream.status?.state;
  const recState = ctx.runner.recording.status?.state;
  const liveMs = Math.max(fresh?.streamUptimeMs ?? 0, local('stream'));
  const recMs = Math.max(fresh?.recordingUptimeMs ?? 0, local('recording'));

  const sbLive = $('sbLive');
  sbLive.classList.toggle('active', streamState === 'live');
  sbLive.classList.toggle('pulse', streamState === 'live');
  $('sbLiveT').textContent = t('op.sb.live', { t: formatClock(streamState === 'live' || streamState === 'backoff' ? liveMs : 0) });
  const sbRec = $('sbRec');
  sbRec.classList.toggle('active', recState === 'live');
  sbRec.classList.toggle('pulse', recState === 'live');
  $('sbRecT').textContent = t('op.sb.rec', { t: formatClock(recState === 'live' || recState === 'backoff' ? recMs : 0) });

  const retry = (name: string, ch: 'stream' | 'recording'): string => {
    const { status, at } = ctx.runner[ch];
    if (status?.state === 'starting') return t('op.sb.starting', { name });
    if (status?.state !== 'backoff') return '';
    const left = Math.max(0, Math.ceil((status.retryInMs - (now - at)) / 1000));
    return t('op.sb.lost', { name, s: left, n: status.attempt });
  };
  const retryText = [retry(t('op.sb.nameStream'), 'stream'), retry(t('op.sb.nameRec'), 'recording')].filter(Boolean).join('   ');
  const sbRetry = $('sbRetry');
  sbRetry.hidden = retryText === '';
  sbRetry.textContent = retryText;
  const lastErr = ctx.runner.stream.status?.lastError || ctx.runner.recording.status?.lastError;
  sbRetry.title = lastErr ?? '';

  $('sbSound').textContent = ctx.info?.audioDevice ? t('op.sb.soundOn') : t('op.sb.soundOff');
  $('sbSound').classList.toggle('warn', !ctx.info?.audioDevice);

  $('sbCpu').textContent = fresh ? t('op.sb.cpu', { v: fresh.cpuPercent.toFixed(1) }) : t('op.sb.cpuNone');
  $('sbCpu').title = fresh ? t('op.sb.cpuTip') : t('op.sb.cpuWait');
  const bit = $('sbBitrate');
  const parts: string[] = [];
  if (fresh?.bitrateKbps !== undefined) parts.push(`${Math.round(fresh.bitrateKbps)} kb/s`);
  if (fresh?.droppedFrames !== undefined) parts.push(t('op.sb.dropped', { n: fresh.droppedFrames }));
  bit.hidden = parts.length === 0;
  bit.textContent = parts.join('  ');

  const online = readOnlineState();
  const light = $('sbNet').querySelector('.light') as HTMLElement;
  let cls = 'ok';
  let text = t('op.sb.netOk');
  if (online === false) { cls = 'bad'; text = t('op.sb.netNone'); }
  else if (streamState === 'backoff') { cls = 'warn'; text = t('op.sb.netReconnect'); }
  else if (streamState === 'starting') { cls = 'warn'; text = t('op.sb.netConnecting'); }
  else if (streamState === 'live') text = t('op.sb.netStreaming');
  light.className = `light ${cls}`;
  $('sbNetT').textContent = text;
}

export function initStatusBar(): void {
  on('lang', renderStatusBar);
  on('runner', renderStatusBar);
  on('stats', renderStatusBar);
  on('info', renderStatusBar);
  on('tick', renderStatusBar);
  renderStatusBar();
}
