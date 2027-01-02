/** Smaller windows: Notices loop, Pre-service check, Words on top, Keyboard shortcuts, About. */
import { CHURCH_PROFILE } from '../../../config/churchProfile';
import { readOnlineState, runPreflight } from '../../../shell/preflightCheck';
import { panicClear } from '../../../shell/presets';
import { cancelStinger } from './core/stinger';
import type { NoticeSettings } from '../../shared/ipc';
import { registerActs } from './core/acts';
import { closeDialog, openDialog } from './core/dialogs';
import { $, api, ctx, esc, note, on, send, sendStudio } from './core/ctx';
import { t } from './core/i18n';
import { ACTIONS, prefs, savePrefs } from './core/prefs';
import { prettyCombo } from './core/hotkeys';
import { bible, bibleVersions } from './docks/library';

let noticeItems: NoticeSettings['items'] = [];

async function saveNotices(): Promise<void> {
  await api.saveNotices({ items: noticeItems, intervalSeconds: Number($<HTMLInputElement>('noticeSecs').value) || 12 });
}

export function renderNotices(): void {
  const info = ctx.info;
  if (!info) return;
  noticeItems = info.notices.items;
  const secs = $<HTMLInputElement>('noticeSecs');
  if (document.activeElement !== secs) secs.value = String(info.notices.intervalSeconds);
  $('noticeList').innerHTML = noticeItems.length
    ? noticeItems.map((n, i) => `<li><span>${esc(n.title || n.body)}</span><button class="plain small" data-act="notice-del" data-i="${i}">${esc(t('op.notices.remove'))}</button></li>`).join('')
    : `<li class="empty">${esc(t('op.notices.none'))}</li>`;
  $('btnNotices').textContent = info.noticesRunning ? t('notices.stop') : t('notices.start');
  $('btnNotices').classList.toggle('accent', !info.noticesRunning);
}

function runCheck(): void {
  void (async () => {
    const info = ctx.info;
    const songs = await bible.listSongs();
    const langs = [...new Set(songs.map((s) => s.language).filter((l): l is 'en' | 'sw' => l === 'en' || l === 'sw'))];
    const selected = $<HTMLSelectElement>('bibleVersion').value;
    const report = runPreflight({
      state: ctx.studio,
      outputs: { displayCount: info?.displays.length ?? null, screenOutputOpen: info?.screenOutputOpen ?? null, streamOutputOpen: info?.streamOutputOpen ?? null },
      library: {
        bible: { ready: bibleVersions.length > 0, version: selected || CHURCH_PROFILE.defaultBible, verseCount: bibleVersions.length > 0 ? 1 : 0 },
        songs: { ready: true, count: songs.length, languages: langs },
      },
      stream: { plannedToday: $<HTMLInputElement>('pfStream').checked, serverConfigured: !!info?.hasStreamKey, hasStreamKey: !!info?.hasStreamKey, label: CHURCH_PROFILE.defaultStreamLabel },
      online: readOnlineState(),
    });
    $('preflight').innerHTML =
      `<div class="pfsum">${esc(report.summary)}</div>` +
      report.items.map((i) => `<div class="pf ${i.status}"><span class="dot"></span><div><b>${esc(i.label)}</b><span>${esc(i.message)}</span>${i.action === 'clear_overlays' ? `<button class="plain small" data-act="panic-check">${esc(t('op.check.clear'))}</button>` : ''}</div></div>`).join('');
  })();
}

export function renderShortcutList(): void {
  const lines = ACTIONS.map((a) => {
    const keys = prefs.hotkeys[a.id];
    return `${keys.length ? keys.map(prettyCombo).join(t('op.sc.or')) : t('op.sc.noKey')}: ${t(`op.hk.${a.id}`)}`;
  });
  lines.push(
    t('op.sc.presets'), t('op.sc.dbl'), t('op.sc.right'),
    'Ctrl + Z: undo a scene or source change. Ctrl + Y or Ctrl + Shift + Z: redo',
    'Ctrl + Alt + S: open or close the singers’ stage window',
    '1 to 5: choose a camera (Cameras dock or camera view open). Enter in camera view: take it. Escape: close it',
    'Sources list: Delete removes. Ctrl + C copy, Ctrl + V paste, Ctrl + R reset, Ctrl + F fit, Ctrl + S stretch, Ctrl + D centre',
    'Scenes list: Enter opens a scene, F2 renames it',
    'Banner preview: arrow keys move it (Shift for bigger steps)',
    'Lower third (Ctrl + Alt + your letter) and marker keys: set them in their own docks',
    'Escape: close a menu or the big mixer',
  );
  $('shortcuts').innerHTML = lines.map((t) => `<li>${esc(t)}</li>`).join('');
}

export function openShortcuts(): void {
  renderShortcutList();
  openDialog('shortcutsDialog');
}
export function openCheck(): void {
  openDialog('checkDialog');
  runCheck();
}
export function openAbout(): void {
  $('aboutTitle').textContent = CHURCH_PROFILE.churchName;
  $('aboutText').textContent = t('op.about.text', { name: CHURCH_PROFILE.shortName, ver: ctx.info ? t('op.about.version', { v: ctx.info.version }) : '' });
  openDialog('aboutDialog');
}
export function openApps(): void {
  openDialog('appsDialog');
}
export function openNotices(): void {
  renderNotices();
  openDialog('noticesDialog');
}
export function openWords(): void {
  openDialog('wordsDialog');
}
export function toggleTestPattern(): void {
  send({ type: 'APP_TEST_PATTERN' });
}

export function initTools(): void {
  registerActs({
    'open-app': (el) => void api.openAppPage(el.dataset.app === 'concat' ? 'concat' : 'artcraft'),
    'dialog-close': (el) => closeDialog(el.dataset.d ?? ''),
    preflight: () => runCheck(),
    'panic-check': () => { cancelStinger(); panicClear(sendStudio); runCheck(); },
    'ticker-show': () => {
      const text = $<HTMLInputElement>('tickerText').value.trim();
      if (text) { prefs.lastTicker = text; savePrefs(); }
      send({ type: 'APP_TICKER', text, pos: $<HTMLSelectElement>('tickerPos').value as 'bottom' });
    },
    'ticker-clear': () => send({ type: 'APP_TICKER', text: '' }),
    'count-start': () => {
      const m = Math.max(1, Math.min(180, Number($<HTMLInputElement>('countMin').value) || 10));
      send({ type: 'APP_COUNTDOWN', endMs: Date.now() + m * 60_000, pos: $<HTMLSelectElement>('countPos').value as 'corner' });
    },
    'count-clear': () => send({ type: 'APP_COUNTDOWN', endMs: 0 }),
    'notice-add': async () => {
      const title = $<HTMLInputElement>('noticeTitle');
      const body = $<HTMLTextAreaElement>('noticeBody');
      if (!title.value.trim() && !body.value.trim()) return;
      noticeItems = [...noticeItems, { id: `n${Date.now()}`, title: title.value.trim(), body: body.value.trim() }];
      title.value = '';
      body.value = '';
      await saveNotices();
    },
    'notice-del': async (el) => {
      noticeItems = noticeItems.filter((_n, i) => i !== Number(el.dataset.i));
      await saveNotices();
    },
    'notices-start': async () => {
      if (ctx.info?.noticesRunning) await api.stopNotices();
      else {
        if (noticeItems.length === 0) { note(t('op.notices.addFirst')); return; }
        await saveNotices();
        await api.startNotices();
      }
    },
  });
  $('noticeSecs').addEventListener('change', () => void saveNotices());
  $<HTMLInputElement>('tickerText').value = prefs.lastTicker;
  on('info', renderNotices);
  on('lang', () => { renderNotices(); renderShortcutList(); });
  on('prefs', () => { if ($<HTMLDialogElement>('shortcutsDialog').open) renderShortcutList(); });
}
