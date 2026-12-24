/**
 * Profile and Service plans: the actions behind the two menus and the "Plans, profiles and backups" window.
 * All data comes from window.servicesApi (Claude 4). A profile never holds the stream key, and its server
 * address is not applied here (it is cut short on purpose); the stream address stays in Settings > Stream.
 */
import { registerActs } from './core/acts';
import { askText, openDialog } from './core/dialogs';
import { $, api, ctx, esc, note, on, recordingBusy, send, streamBusy } from './core/ctx';
import { t, whenText } from './core/i18n';
import { prefs, savePrefs } from './core/prefs';
import { call, lists, refreshLists } from './core/services';

// ------------------------------------------------------------------ profiles
export async function applyProfile(id: string): Promise<void> {
  const p = await call((a) => a.loadProfile(id));
  if (!p) return;
  const deviceChanges = (ctx.info?.audioDevice ?? null) !== (p.audioDevice ?? null);
  if (deviceChanges && (streamBusy() || recordingBusy()) && !confirm(t('op.prof.confirmLive', { name: p.name }))) return;
  try {
    await api.setExtras(p.extras);
    // Only touch the sound device and the projector when they really differ: changing them can restart the video
    // feed or reopen the projector window, which must not happen mid-service for nothing.
    if (deviceChanges) await api.setAudioDevice(p.audioDevice);
    if ((ctx.info?.projectorDisplayId ?? null) !== (p.projectorDisplayId ?? null)) await api.setProjectorDisplay(p.projectorDisplayId);
  } catch {
    note(t('op.svc.failed', { error: '…' }), 6000);
    return;
  }
  prefs.activeProfile = { id: p.id, name: p.name };
  savePrefs();
  note(`${t('op.prof.applied', { name: p.name })} ${t('op.prof.keyNote')}`, 9000);
}

export async function saveProfileFlow(): Promise<void> {
  const name = await askText(t('op.prof.saveTitle'), t('op.prof.saveLabel'));
  if (!name) return;
  const saved = await call((a) => a.saveProfile(name));
  if (!saved) return;
  prefs.activeProfile = { id: saved.id, name: saved.name };
  savePrefs();
  note(t('op.prof.saved', { name: saved.name }), 4000);
  await refreshLists(['profiles']);
}

export async function removeProfile(id: string, name: string): Promise<void> {
  if (!confirm(t('op.prof.confirmRemove', { name }))) return;
  if ((await call((a) => a.deleteProfile(id))) === null) return;
  if (prefs.activeProfile?.id === id) {
    prefs.activeProfile = null;
    savePrefs();
  }
  note(t('op.prof.removed', { name }), 4000);
  await refreshLists(['profiles']);
}

// ------------------------------------------------------------------ plans
export async function savePlanFlow(): Promise<void> {
  if (ctx.studio.slides.length === 0) {
    note(t('op.plan.noSlides'), 4000);
    return;
  }
  const name = await askText(t('op.plan.saveTitle'), t('op.plan.saveLabel'), ctx.studio.songTitle);
  if (!name) return;
  const saved = await call((a) => a.savePlan({ name, songTitle: ctx.studio.songTitle, slides: ctx.studio.slides }));
  if (!saved) return;
  note(t('op.plan.saved', { name: saved.name }), 4000);
  await refreshLists(['plans']);
}

/** mode 'replace' = APP_REPLACE_ALL, 'add' = APP_ADD_SLIDES (what is live never changes with 'add'). */
export async function openPlan(id: string, mode: 'replace' | 'add'): Promise<void> {
  const plan = await call((a) => a.loadPlan(id));
  if (!plan) return;
  if (plan.slides.length === 0) {
    note(t('op.plan.emptyPlan'), 4000);
    return;
  }
  const title = plan.songTitle || plan.name;
  if (mode === 'add') {
    send({ type: 'APP_ADD_SLIDES', title, slides: plan.slides });
    note(t('op.plan.added', { name: plan.name, n: plan.slides.length }), 4000);
    return;
  }
  if (ctx.studio.slides.length > 0 && !confirm(t('op.plan.confirmReplace', { name: plan.name }))) return;
  send({ type: 'APP_REPLACE_ALL', title, slides: plan.slides, previewIndex: 0, liveIndex: 0 });
  note(t('op.plan.replaced', { name: plan.name, n: plan.slides.length }), 4000);
}

export async function removePlan(id: string, name: string): Promise<void> {
  if (!confirm(t('op.plan.confirmRemove', { name }))) return;
  if ((await call((a) => a.deletePlan(id))) === null) return;
  note(t('op.plan.removed', { name }), 4000);
  await refreshLists(['plans']);
}

// ------------------------------------------------------------------ backups
export async function backupNow(): Promise<void> {
  const r = await call((a) => a.backupNow());
  note(r ? t('op.manage.backupDone') : t('op.manage.backupNothing'), 4000);
  await refreshLists(['backups']);
}

// ------------------------------------------------------------------ the management window
const section = (title: string, rows: string): string => `<section><h3>${esc(title)}</h3>${rows}</section>`;
const empty = (): string => `<p class="hint">${esc(t('op.manage.none'))}</p>`;

export function renderManage(): void {
  const dlg = $<HTMLDialogElement>('manageDialog');
  if (!dlg.open) return;
  const when = (iso: string) => t('op.manage.saved', { when: whenText(iso) });
  const plans = lists.plans.length
    ? `<ul>${lists.plans
        .map((p) => `<li><span class="nm" title="${esc(p.name)}">${esc(p.name)}</span><span class="when">${esc(when(p.savedAt))}</span>
          <button class="plain small" data-act="mg-plan-open" data-id="${esc(p.id)}">${esc(t('op.manage.open'))}</button>
          <button class="plain small" data-act="mg-plan-add" data-id="${esc(p.id)}">${esc(t('op.manage.addTo'))}</button>
          <button class="plain small" data-act="mg-plan-del" data-id="${esc(p.id)}" data-name="${esc(p.name)}">${esc(t('op.manage.delete'))}</button></li>`)
        .join('')}</ul>`
    : empty();
  const profiles = lists.profiles.length
    ? `<ul>${lists.profiles
        .map((p) => `<li><span class="nm" title="${esc(p.name)}">${esc(p.name)}${prefs.activeProfile?.id === p.id ? ' ✓' : ''}</span><span class="when">${esc(when(p.savedAt))}</span>
          <button class="plain small" data-act="mg-prof-use" data-id="${esc(p.id)}">${esc(t('op.manage.use'))}</button>
          <button class="plain small" data-act="mg-prof-del" data-id="${esc(p.id)}" data-name="${esc(p.name)}">${esc(t('op.manage.delete'))}</button></li>`)
        .join('')}</ul><p class="hint">${esc(t('op.prof.keyNote'))}</p>`
    : empty();
  const backups = lists.backups.length
    ? `<ul>${lists.backups.slice(0, 8).map((b) => `<li><span class="nm">${esc(whenText(b.createdAt))}</span><span class="when">${esc(t('op.manage.backupFiles', { n: b.files }))}</span></li>`).join('')}</ul>`
    : empty();
  $('manageBody').innerHTML = section(t('op.manage.plans'), plans) + section(t('op.manage.profiles'), profiles) + section(t('op.manage.backups'), backups);
}

export async function openManage(): Promise<void> {
  openDialog('manageDialog');
  renderManage();
  await refreshLists();
}

export function initPlansProfiles(): void {
  registerActs({
    'mg-plan-open': (el) => openPlan(el.dataset.id ?? '', 'replace'),
    'mg-plan-add': (el) => openPlan(el.dataset.id ?? '', 'add'),
    'mg-plan-del': (el) => removePlan(el.dataset.id ?? '', el.dataset.name ?? ''),
    'mg-prof-use': (el) => applyProfile(el.dataset.id ?? ''),
    'mg-prof-del': (el) => removeProfile(el.dataset.id ?? '', el.dataset.name ?? ''),
    'backup-now': () => backupNow(),
  });
  on('services', renderManage);
  on('lang', renderManage);
  on('prefs', renderManage);
}
