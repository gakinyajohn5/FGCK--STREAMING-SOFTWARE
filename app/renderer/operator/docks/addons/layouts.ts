/** Layouts dock: save how a scene is arranged, and get it back with one click. */
import { newId } from '../../../../shared/scenes';
import { note } from '../../core/ctx';
import { askText } from '../../core/dialogs';
import { liveSceneId, sceneCollection } from '../scenes';
import { btn, el, line, makeStore } from './c4ui';
import { commands } from './commands';
import { applyLayout, capture, cleanLayouts, type Layout } from './layoutsModel';
import type { AddonDock } from './shell';

let store: ReturnType<typeof makeStore<Layout[]>> | undefined;
const layouts = () => (store ??= makeStore('layouts', (raw) => cleanLayouts(raw)));
const save = (list: Layout[]) => layouts().set(list);
const change = (id: string, part: Partial<Layout>) => save(layouts().get().map((l) => (l.id === id ? { ...l, ...part } : l)));

/** What is on the projector and stream now, not an unsent preview. */
async function saveNow(id: string): Promise<void> {
  const col = await window.studioApi?.getScenes();
  const scene = col?.scenes.find((s) => s.id === liveSceneId());
  if (!scene) return;
  change(id, { sceneId: scene.id, sources: capture(scene) });
  note('Layout saved.', 3000);
}

/** Goes live at once, like the other dock commands. */
async function use(layout: Layout): Promise<void> {
  const live = await window.studioApi?.getScenes();
  if (!live || !applyLayout(live, layout)) return note('The scene for this layout was deleted.', 5000);
  applyLayout(sceneCollection(), layout); // keep Preview in step, also in Studio Mode
  await window.studioApi?.setScenes(live);
  commands.switchScene(live.activeSceneId);
}

export const layoutsDock: AddonDock = {
  id: 'layouts',
  title: 'Layouts',
  mount(body) {
    const list = el('div');
    const add = btn('Save current as new…', async () => {
      const name = await askText('New layout', 'Name', 'My layout');
      if (!name || !layouts().loaded) return;
      const id = newId('layout');
      save([...layouts().get(), { id, name: name.slice(0, 60), sceneId: null, sources: [] }]);
      await saveNow(id);
    });
    body.replaceChildren(list, line(add));
    const render = () => {
      if (!layouts().loaded) { list.textContent = 'Loading…'; return; }
      list.replaceChildren(...layouts().get().map((l) => {
        const go = btn(l.name, () => use(l));
        go.style.flex = '1';
        go.disabled = l.sceneId === null;
        go.title = l.sceneId === null ? 'Not saved yet' : 'Show this layout now';
        return line(
          go,
          btn(l.sceneId === null ? 'Save here' : 'Update', async () => {
            if (l.sceneId !== null && !confirm(`Replace “${l.name}” with what is showing now?`)) return;
            await saveNow(l.id);
          }),
          btn('Rename', async () => {
            const name = await askText('Rename layout', 'Name', l.name);
            if (name) change(l.id, { name: name.slice(0, 60) });
          }),
          btn('Delete', () => { if (confirm(`Delete the layout “${l.name}”?`)) save(layouts().get().filter((x) => x.id !== l.id)); }),
        );
      }));
    };
    const stop = layouts().watch(render);
    render();
    return stop;
  },
};
