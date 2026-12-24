/** Banner area: messages and video tool warnings. */
import { $, ctx, esc, on } from './core/ctx';
import { t } from './core/i18n';

export function renderBanner(): void {
  const parts: string[] = [];
  const toast = ctx.toast;
  if (toast && Date.now() < toast.until) parts.push(`<div class="banner error"><strong>${esc(toast.text)}</strong></div>`);
  const info = ctx.info;
  if (info && !info.ffmpegReady) {
    parts.push(`<div class="banner error"><strong>${esc(t('op.banner.ffmpeg'))}</strong></div>`);
  }
  if (info?.feedError) parts.push(`<div class="banner"><strong>${esc(t('op.banner.feed', { error: info.feedError }))}</strong></div>`);
  const html = parts.join('');
  const zone = $('banner');
  if (zone.dataset.sig !== html) {
    zone.dataset.sig = html;
    zone.innerHTML = html;
  }
}

export function initBanner(): void {
  on('studio', renderBanner);
  on('info', renderBanner);
  on('toast', renderBanner);
  on('lang', () => { $('banner').dataset.sig = ''; renderBanner(); });
  on('tick', renderBanner);
}
