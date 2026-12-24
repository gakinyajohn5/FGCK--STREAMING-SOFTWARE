/**
 * Service log dock: today's log (file, start time, number of entries), earlier services, and the buttons
 * New service, Export songs used and Open log folder. Rows are written by the main process (Claude 4);
 * this dock only shows the summary and asks for the actions.
 */
import type { ServiceLogInfo } from '../../../main/services/contract';
import { registerActs } from '../core/acts';
import { $, esc, note, on } from '../core/ctx';
import { t, whenText } from '../core/i18n';
import { call, lists, refreshLists, servicesApi } from '../core/services';

let sig = '';
const rowsText = (n: number): string => (n === 1 ? t('op.log.rows1') : t('op.log.rows', { n }));

export function renderServiceLog(): void {
  const root = $('serviceLog');
  const api = servicesApi();
  const now: ServiceLogInfo | undefined = lists.logs.find((l) => l.current);
  const earlier = lists.logs.filter((l) => !l.current).slice(0, 5);
  const off = api ? '' : 'disabled';
  const html = `<div class="logbox">
    <div class="big">${esc(t('op.log.today'))}${now ? `<span class="tag">${esc(t('op.log.current'))}</span>` : ''}</div>
    ${now ? `<div>${esc(now.id)}</div><div class="hint">${esc(t('op.log.started', { t: whenText(now.startedAt) }))} · ${esc(rowsText(now.rows))}</div>` : `<div class="hint">${esc(api ? t('op.log.none') : t('op.svc.unavailable'))}</div>`}
    <div class="btns">
      <button class="plain small" data-act="log-new" ${off}>${esc(t('op.log.newService'))}</button>
      <button class="plain small" data-act="log-export" ${off}>${esc(t('op.log.export'))}</button>
      <button class="plain small" data-act="log-folder" ${off}>${esc(t('op.log.openFolder'))}</button>
    </div>
    <div class="hint">${esc(t('op.log.earlier'))}</div>
    ${earlier.length ? `<ul>${earlier.map((l) => `<li>${esc(l.id)} · ${esc(rowsText(l.rows))}</li>`).join('')}</ul>` : `<div class="hint">${esc(t('op.log.noneEarlier'))}</div>`}
  </div>`;
  if (html === sig) return;
  sig = html;
  root.innerHTML = html;
}

export async function openLogFolder(): Promise<void> {
  await call((a) => a.openLogFolder());
}

let timer: number | undefined;
function refreshSoon(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void refreshLists(['logs']), 1500);
}

export function initServiceLog(): void {
  registerActs({
    'log-new': async () => {
      if (!confirm(t('op.log.confirmNew'))) return;
      if ((await call((a) => a.newService())) !== null) note(t('op.log.newDone'), 4000);
      await refreshLists(['logs']);
    },
    'log-export': async () => {
      const r = await call((a) => a.exportSongsUsed());
      if (!r) return;
      note(r.songs > 0 ? t('op.log.exported', { songs: r.songs, path: r.path }) : t('op.log.exportNone'), 9000);
    },
    'log-folder': () => openLogFolder(),
  });
  on('services', renderServiceLog);
  on('lang', () => { sig = ''; renderServiceLog(); });
  on('studio', refreshSoon); // a slide going live adds a log entry
  renderServiceLog();
}
