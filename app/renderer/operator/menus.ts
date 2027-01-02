/** Menu bar contents and the right-click menu on the preview. Words come from t(); lists come from servicesApi. */
import { $, api, ctx, note, on, send } from './core/ctx';
import { firstKey } from './core/hotkeys';
import { t } from './core/i18n';
import { buildMenuBar, sep, showContextMenu, type MenuItem } from './core/menu';
import { DOCK_IDS, prefs, resetLayout, savePrefs } from './core/prefs';
import { dockAll } from './core/float';
import { askText } from './core/dialogs';
import { BUILT_IN, type DockPreset } from './core/dockPresetsModel';
import { toggleDock } from './core/layout';
import { lists, refreshLists, servicesApi } from './core/services';
import { exitApp, toggleStudioMode } from './docks/controls';
import { step, takeNow, toggleWords } from './docks/centre';
import { openLogFolder } from './docks/servicelog';
import { addBlank, clearList, duplicateSlide, removeSlide } from './docks/slides';
import { applyProfile, backupNow, openManage, openPlan, removePlan, removeProfile, saveProfileFlow, savePlanFlow } from './plansProfiles';
import { openSettings } from './settings';
import { openMachineCheck, openTour } from './tour';
import { openAbout, openApps, openCheck, openNotices, openShortcuts, openWords, toggleTestPattern } from './tools';

async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    note(t('op.fs.unavailable'), 4000);
  }
}
export const fullscreen = (): void => void toggleFullscreen();

function usePreset(preset: DockPreset): void {
  dockAll();
  for (const id of DOCK_IDS) prefs.docks[id] = preset.docks[id] ?? id === 'assist';
  prefs.sizes = { ...preset.sizes };
  prefs.widths = { ...preset.widths };
  prefs.activePreset = preset.name;
  savePrefs();
}

const panelsNow = (name: string): DockPreset => ({ name, docks: { ...prefs.docks }, sizes: { ...prefs.sizes }, widths: { ...prefs.widths } });
const taken = (name: string): boolean => [...BUILT_IN, ...prefs.presets].some((p) => p.name.toLowerCase() === name.toLowerCase());

async function savePreset(): Promise<void> {
  const name = (await askText('Save panels as a preset', 'Name', 'My panels'))?.trim().slice(0, 40);
  if (!name) return;
  if (BUILT_IN.some((p) => p.name.toLowerCase() === name.toLowerCase())) return note('Choose another name; that one is built in.', 4000);
  prefs.presets = [...prefs.presets.filter((p) => p.name.toLowerCase() !== name.toLowerCase()), panelsNow(name)];
  prefs.activePreset = name;
  savePrefs();
}

async function renamePreset(): Promise<void> {
  const old = prefs.activePreset;
  const name = (await askText('Rename preset', 'Name', old))?.trim().slice(0, 40);
  if (!name || name === old) return;
  if (taken(name) && name.toLowerCase() !== old.toLowerCase()) return note('That name is already used.', 4000);
  prefs.presets = prefs.presets.map((p) => (p.name === old ? { ...p, name } : p));
  prefs.activePreset = name;
  savePrefs();
}

function presetItems(): MenuItem[] {
  const own = prefs.presets.some((p) => p.name === prefs.activePreset);
  const item = (p: DockPreset): MenuItem => ({ label: `Panels: ${p.name}`, radio: true, checked: prefs.activePreset === p.name, disabled: prefs.locked, run: () => usePreset(p) });
  return [
    ...BUILT_IN.map(item),
    ...prefs.presets.map(item),
    { label: 'Save these panels as a preset…', run: () => void savePreset() },
    { label: 'Rename this preset…', disabled: !own, run: () => void renamePreset() },
    { label: 'Delete this preset', disabled: !own, run: () => { prefs.presets = prefs.presets.filter((p) => p.name !== prefs.activePreset); prefs.activePreset = ''; savePrefs(); } },
  ];
}

function docksItems(): MenuItem[] {
  return [
    { label: 'Preview (Studio Mode)', checked: prefs.studioMode, run: toggleStudioMode },
    sep(),
    ...DOCK_IDS.map((id): MenuItem => ({ label: t(`op.dock.${id}`), checked: prefs.docks[id], disabled: prefs.locked, run: () => toggleDock(id) })),
    sep(),
    ...presetItems(),
    sep(),
    { label: t('op.docks.reset'), run: () => { dockAll(); resetLayout(); } },
    { label: 'Put floating panels back', run: dockAll },
    { label: t('op.docks.lock'), checked: prefs.locked, run: () => { prefs.locked = !prefs.locked; savePrefs(); } },
  ];
}

function liveViewItems(): MenuItem[] {
  return [
    { label: t('op.view.liveProjector'), radio: true, checked: prefs.liveView === 'screen', run: () => { prefs.liveView = 'screen'; savePrefs(); } },
    { label: t('op.view.liveStream'), radio: true, checked: prefs.liveView === 'stream', run: () => { prefs.liveView = 'stream'; savePrefs(); } },
  ];
}

const unavailable = (): MenuItem[] => [{ label: t('op.svc.unavailable'), disabled: true }];

function profileItems(): MenuItem[] {
  if (!servicesApi()) return unavailable();
  const active = prefs.activeProfile;
  const list = lists.profiles;
  return [
    { label: active ? t('op.prof.current', { name: active.name }) : t('op.prof.none'), disabled: true },
    sep(),
    ...(list.length > 0
      ? list.map((p): MenuItem => ({ label: p.name, radio: true, checked: active?.id === p.id, title: t('op.prof.apply'), run: () => void applyProfile(p.id) }))
      : [{ label: t('op.prof.empty'), disabled: true } as MenuItem]),
    sep(),
    { label: t('op.prof.save'), run: () => void saveProfileFlow() },
    { label: t('op.prof.remove'), disabled: list.length === 0, submenu: list.map((p): MenuItem => ({ label: p.name, run: () => void removeProfile(p.id, p.name) })) },
    sep(),
    { label: t('op.file.manage'), run: () => void openManage() },
  ];
}

function planItems(): MenuItem[] {
  if (!servicesApi()) return unavailable();
  const list = lists.plans;
  const pick = (mode: 'replace' | 'add'): MenuItem[] => list.map((p): MenuItem => ({ label: p.name, run: () => void openPlan(p.id, mode) }));
  return [
    { label: t('op.plan.save'), disabled: ctx.studio.slides.length === 0, run: () => void savePlanFlow() },
    sep(),
    { label: t('op.plan.open'), disabled: list.length === 0, submenu: pick('replace') },
    { label: t('op.plan.add'), disabled: list.length === 0, submenu: pick('add') },
    { label: t('op.plan.remove'), disabled: list.length === 0, submenu: list.map((p): MenuItem => ({ label: p.name, run: () => void removePlan(p.id, p.name) })) },
    ...(list.length === 0 ? [{ label: t('op.plan.empty'), disabled: true } as MenuItem] : []),
    sep(),
    { label: t('op.plan.manage'), run: () => void openManage() },
  ];
}

export function initMenus(): void {
  const relabel = buildMenuBar($('menubar'), [
    {
      label: () => t('op.menu.file'),
      items: () => [
        { label: t('op.file.openRec'), run: () => void api.openRecordingsFolder() },
        sep(),
        { label: t('op.file.settings'), shortcut: firstKey('settings'), run: () => openSettings() },
        { label: t('op.file.backupNow'), disabled: !servicesApi(), run: () => void backupNow() },
        { label: t('op.file.manage'), disabled: !servicesApi(), run: () => void openManage() },
        sep(),
        { label: t('op.file.exit'), run: exitApp },
      ],
    },
    {
      label: () => t('op.menu.edit'),
      items: () => [
        { label: t('op.edit.prev'), shortcut: firstKey('prev'), run: () => step(-1) },
        { label: t('op.edit.next'), shortcut: firstKey('next'), run: () => step(1) },
        { label: t('op.edit.take'), shortcut: firstKey('take'), disabled: ctx.studio.slides.length === 0, run: () => takeNow() },
        sep(),
        { label: t('op.edit.addBlank'), run: addBlank },
        { label: t('op.edit.dup'), disabled: ctx.studio.slides.length === 0, run: () => duplicateSlide(ctx.studio.previewIndex) },
        { label: t('op.edit.remove'), disabled: ctx.studio.slides.length === 0, run: () => removeSlide(ctx.studio.previewIndex) },
        { label: t('op.edit.clear'), disabled: ctx.studio.slides.length === 0, run: clearList },
        sep(),
        { label: t('op.edit.words'), shortcut: firstKey('words'), run: toggleWords },
      ],
    },
    {
      label: () => t('op.menu.view'),
      items: () => [
        { label: t('op.view.studio'), shortcut: firstKey('studioMode'), checked: prefs.studioMode, run: toggleStudioMode },
        ...liveViewItems(),
        sep(),
        { label: t('op.view.statusBar'), checked: prefs.statusBar, run: () => { prefs.statusBar = !prefs.statusBar; savePrefs(); } },
        { label: t('op.menu.docks'), submenu: docksItems() },
        sep(),
        { label: t('op.view.fullscreen'), shortcut: firstKey('fullscreen'), checked: !!document.fullscreenElement, run: fullscreen },
      ],
    },
    { label: () => t('op.menu.docks'), items: docksItems },
    { label: () => t('op.menu.profile'), items: profileItems },
    { label: () => t('op.menu.plans'), items: planItems },
    {
      label: () => t('op.menu.tools'),
      items: () => [
        { label: t('op.tools.check'), run: openCheck },
        { label: t('op.tools.notices'), run: openNotices },
        { label: t('op.tools.words'), run: openWords },
        sep(),
        { label: t('op.tools.test'), checked: ctx.studio.overlays.testPattern, run: toggleTestPattern },
        { label: t('op.tools.blackProj'), checked: ctx.studio.screen.blackout, run: () => send({ type: 'APP_BLACKOUT', target: 'screen' }) },
        { label: t('op.tools.blackStream'), checked: ctx.studio.stream.blackout, run: () => send({ type: 'APP_BLACKOUT', target: 'stream' }) },
      ],
    },
    { label: () => t('op.menu.apps'), items: () => [{ label: t('op.apps.open'), run: openApps }] },
    {
      label: () => t('op.menu.help'),
      items: () => [
        { label: 'Tutorial', run: openTour },
        { label: 'Check this computer', run: () => void openMachineCheck() },
        { label: t('op.help.shortcuts'), run: openShortcuts },
        { label: t('op.help.logs'), disabled: !servicesApi(), run: () => void openLogFolder() },
        sep(),
        { label: t('op.help.about'), run: openAbout },
      ],
    },
  ]);
  on('lang', relabel);

  // The Profile and Service plans lists are read when the menu bar is touched, so they are fresh when a menu opens.
  const bar = $('menubar');
  let last = 0;
  const warm = () => {
    if (Date.now() - last < 1500) return;
    last = Date.now();
    void refreshLists(['profiles', 'plans']);
  };
  bar.addEventListener('mouseover', warm);
  bar.addEventListener('focusin', warm);
  void refreshLists();

  // Right-click on the preview area.
  $('viewArea').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const info = ctx.info;
    const current = info?.projectorDisplayId;
    const projector: MenuItem[] = [
      { label: t('op.projector.screenOf'), disabled: true },
      ...(info?.displays ?? []).map((d): MenuItem => ({
        label: `${d.label}  ${d.width}×${d.height}${d.primary ? t('op.projector.thisScreen') : ''}`,
        radio: true,
        checked: current === d.id,
        run: () => void api.setProjectorDisplay(d.id),
      })),
      { label: t('op.projector.window'), radio: true, checked: current === -1, run: () => void api.setProjectorDisplay(-1) },
      { label: t('op.projector.auto'), radio: true, checked: current === null, run: () => void api.setProjectorDisplay(null) },
      { label: t('op.projector.reopen'), run: () => void api.reopenProjector() },
    ];
    showContextMenu(e.clientX, e.clientY, [
      ...projector,
      sep(),
      ...liveViewItems(),
      sep(),
      { label: t('op.edit.words'), shortcut: firstKey('words'), run: toggleWords },
      { label: t('op.tools.blackProj'), checked: ctx.studio.screen.blackout, run: () => send({ type: 'APP_BLACKOUT', target: 'screen' }) },
      { label: t('op.tools.blackStream'), checked: ctx.studio.stream.blackout, run: () => send({ type: 'APP_BLACKOUT', target: 'stream' }) },
      sep(),
      { label: t('op.view.studio'), checked: prefs.studioMode, run: toggleStudioMode },
    ]);
  });
}
