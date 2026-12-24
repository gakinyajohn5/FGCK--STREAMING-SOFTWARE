/** Rules dock: "When X happens, do Y". Rules keep working with the dock closed. */
import { makeRef, type BookId } from '../../../../../state/verseParser';
import { newId, type Source } from '../../../../shared/scenes';
import { BOOK_NAMES, CHAPTER_COUNT } from '../../../../voice/books';
import { bible } from '../library';
import { on, recordingBusy, streamBusy } from '../../core/ctx';
import { liveSceneId, sceneCollection } from '../scenes';
import { btn, el, guard, line, makeStore, select } from './c4ui';
import { commands } from './commands';
import { onDockEvent } from './events';
import { DO, IF, WHEN, cleanRules, day, hhmm, makeEngine, type Action, type Cond, type Do, type If, type Rule, type RuleData, type When } from './rulesModel';
import type { AddonDock } from './shell';

const scenes = () => sceneCollection().scenes;
const allSources = () => scenes().flatMap((sc) => sc.sources.map((s) => ({ s, scene: sc.name })));
const sourceName = (id: string) => allSources().find((x) => x.s.id === id)?.s.name ?? '(deleted source)';
const sceneName = (id: string) => scenes().find((s) => s.id === id)?.name ?? '(deleted scene)';
const needsScene = (d: Do) => d === 'scene';
const needsSource = (d: Do) => d === 'show' || d === 'hide' || d === 'mute' || d === 'unmute';

const verseName = (target: string) => {
  const [book, chapter, verse] = target.split('|');
  return `${BOOK_NAMES.find((b) => b.id === book)?.en ?? book} ${chapter}:${verse}`;
};

/** Book, chapter and verse dropdowns. value() is '' until the verses have loaded. */
function versePicker(start: string) {
  const [b, c, v] = start.split('|');
  const book = select(BOOK_NAMES.map((x) => [x.id, x.en] as const), b || 'JHN', 'Book');
  if (!book.value) book.selectedIndex = 0;
  const chapter = select([], '', 'Chapter'), verse = select([], '', 'Verse');
  let ticket = 0;
  const loadVerses = async (keep?: string) => {
    const mine = ++ticket;
    verse.replaceChildren();
    const p = await bible.getPassage(makeRef(book.value as BookId, Number(chapter.value), null, null));
    if (mine !== ticket) return;
    verse.replaceChildren(...(p?.verses ?? []).map((x) => new Option(String(x.verse))));
    if (keep) verse.value = keep;
  };
  const fill = (keepChapter?: string, keepVerse?: string) => {
    chapter.replaceChildren(...Array.from({ length: CHAPTER_COUNT[book.value] ?? 0 }, (_, i) => new Option(String(i + 1))));
    if (keepChapter) chapter.value = keepChapter;
    void loadVerses(keepVerse).catch((err) => console.error(err));
  };
  book.onchange = () => fill();
  chapter.onchange = () => void loadVerses().catch((err) => console.error(err));
  fill(c, v);
  return { row: line(book, chapter, verse), value: () => (verse.value ? `${book.value}|${chapter.value}|${verse.value}` : '') };
}

function act(r: Rule): { text: string; switchedTo?: string } {
  const refused = (what: string) => ({ text: `could not ${what} (deleted or locked)` });
  const graphic = ({ ltOn: ['showLt', true], ltOff: ['showLt', false], liveOn: ['showBug', true], liveOff: ['showBug', false], socialOn: ['showSoc', true], socialOff: ['showSoc', false], qrOn: ['qrEnabled', true], qrOff: ['qrEnabled', false] } as Partial<Record<Do, [string, boolean]>>)[r.do];
  if (graphic) { // the same message the TV graphics dock sends, so both show one state
    window.dockApi?.send({ dock: 'tvGraphics', target: 'both', data: { cmd: 'set', patch: { show: { [graphic[0]]: graphic[1] } } } });
    return { text: `${graphic[1] ? 'showed' : 'hid'} a TV graphic` };
  }
  if (r.do === 'verse') {
    const [book, chapter, verse] = r.target.split('|');
    if (!book || !Number(chapter) || !Number(verse)) return refused('show the verse');
    commands.showVerse(book, Number(chapter), Number(verse));
    return { text: `asked to show ${verseName(r.target)}` };
  }
  if (r.do === 'verseNext') { commands.nextVerse(); return { text: 'asked to show the next verse' }; }
  if (r.do === 'wordsShow') { commands.showWords(); return { text: 'showed the words' }; }
  if (r.do === 'wordsHide') { commands.hideWords(); return { text: 'hid the words' }; }
  if (r.do === 'recordStart') {
    if (recordingBusy()) return { text: 'already recording' };
    commands.startRecording();
    return { text: 'asked to start recording' };
  }
  if (r.do === 'recordStop') {
    if (!recordingBusy()) return { text: 'was not recording' };
    commands.stopRecording();
    return { text: 'asked to stop recording' };
  }
  if (r.do === 'scene') {
    const name = sceneName(r.target);
    return commands.switchScene(r.target) ? { text: `switched to ${name}`, switchedTo: r.target } : refused('switch scene');
  }
  const name = sourceName(r.target);
  const ok = r.do === 'show' || r.do === 'hide'
    ? commands.setSourceVisible(r.target, r.do === 'show')
    : commands.setSourceMuted(r.target, r.do === 'mute');
  const past = { show: 'showed', hide: 'hid', mute: 'muted', unmute: 'unmuted' }[r.do as 'show' | 'hide' | 'mute' | 'unmute'];
  return ok ? { text: `${past} ${name}` } : refused(`${r.do} ${name}`);
}

const store = typeof window === 'undefined' ? undefined : makeStore<RuleData>('rules', cleanRules);
const engine = store && makeEngine({ data: () => store.get(), save: (d) => store.set(d), now: () => Date.now(), liveScene: liveSceneId, recording: recordingBusy, streaming: streamBusy, act });
if (store && engine) {
  // Subscribed here, not in mount, so rules run while the dock is closed.
  onDockEvent((e) => guard(() => { if (store.loaded) engine.event(e); }));
  on('tick', () => guard(() => { if (store.loaded) engine.tick(); }));
  watchCameras((ok) => guard(() => { if (store.loaded) engine.emit(ok ? 'cameraBack' : 'cameraLost'); }));
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const condScene = (i: If) => i === 'sceneIs' || i === 'sceneNot';
const condTime = (i: If) => i === 'after' || i === 'before';

const actionText = (a: Action) =>
  DO.find(([d]) => d === a.do)![1] + (a.do === 'verse' ? ` ${verseName(a.target)}` : needsScene(a.do) ? ` ${sceneName(a.target)}` : needsSource(a.do) ? ` ${sourceName(a.target)}` : '');
const condText = (c: Cond) =>
  IF.find(([i]) => i === c.is)![1] + (condScene(c.is) ? ` ${sceneName(c.value)}` : condTime(c.is) ? ` ${c.value}` : c.is === 'weekday' ? ` ${DAYS[Number(c.value)]}` : '');

/** Notices a camera unplugged, or one on the monitors that stops sending pictures. */
function watchCameras(report: (ok: boolean) => void): void {
  let before: { count: number; dead: boolean } | null = null;
  const look = async () => {
    const count = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').length;
    const dead = Array.from(document.querySelectorAll<HTMLVideoElement>('#monLive video, #monPreview video')).some((v) =>
      v.srcObject instanceof MediaStream && v.srcObject.getVideoTracks().some((t) => t.readyState === 'ended' || t.muted));
    if (before && (count < before.count || (dead && !before.dead))) report(false);
    else if (before && (count > before.count || (!dead && before.dead && count >= before.count))) report(true);
    before = { count, dead };
  };
  setInterval(() => void look().catch((err) => console.error(err)), 2000);
}

const timed = (a: Action) => `${a.wait ? `wait ${a.wait} s, ` : ''}${actionText(a)}${a.for ? ` for ${a.for} s` : ''}`;

function describe(r: Rule): string {
  const when = WHEN.find(([w]) => w === r.when)![1] + (r.when === 'sceneSwitched' ? ` (${sceneName(r.whenScene)})` : r.when === 'time' ? ` ${r.time}` : '');
  const only = r.only?.length ? `, only if ${r.only.map(condText).join(r.any ? ' or ' : ' and ')}` : '';
  const wait = r.wait ? `, wait ${r.wait} s, then` : ',';
  return `When ${when}${only}${wait} ${[{ do: r.do, target: r.target, for: r.for }, ...(r.also ?? [])].map(timed).join(', then ')}.`;
}

/** One "do" line. read() is null while something is still to be chosen. */
function actionRow(start: Action | null) {
  const action = select(DO, start?.do ?? 'scene', 'Do');
  const target = select([], '', 'Scene or source');
  const picker = versePicker(start?.do === 'verse' ? start.target : '');
  const refresh = () => {
    const d = action.value as Do;
    const usable = (s: Source) => (d === 'mute' || d === 'unmute' ? s.type === 'media' || (s.type as string) === 'video-online' : s.type !== 'audioInput');
    const options: (readonly [string, string])[] = needsScene(d)
      ? scenes().map((s) => [s.id, s.name] as const)
      : needsSource(d) ? allSources().filter((x) => usable(x.s)).map((x) => [x.s.id, `${x.s.name} (${x.scene})`] as const) : [];
    target.replaceChildren(...options.map(([v, t]) => new Option(t, v)));
    if (options.some(([v]) => v === start?.target)) target.value = start!.target;
    target.hidden = !needsScene(d) && !needsSource(d);
    picker.row.hidden = d !== 'verse';
  };
  action.onchange = () => guard(refresh);
  const number = (value: number | undefined, label: string) => {
    const n = el('input');
    n.type = 'number';
    n.min = '0';
    n.max = '3600';
    n.value = String(value ?? 0);
    n.style.width = '5em';
    n.setAttribute('aria-label', label);
    return n;
  };
  const before = number(start?.wait, 'Seconds to wait before this step');
  const keep = number(start?.for, 'Seconds to keep it (0 means leave it)');
  refresh();
  const read = (): Action | null => {
    const d = action.value as Do;
    const value = d === 'verse' ? picker.value() : needsScene(d) || needsSource(d) ? target.value : '';
    return !value && (d === 'verse' || needsScene(d) || needsSource(d)) ? null : { do: d, target: value, wait: Number(before.value) || 0, for: Number(keep.value) || 0 };
  };
  return { node: el('div', '', line(el('span', 'after'), before, el('span', 's, do'), action, target), line(el('span', 'for'), keep, el('span', 's (0 = leave it)')), picker.row), read };
}

/** One "only if" line. */
function condRow(start: Cond | null) {
  const is = select(IF, start?.is ?? 'sceneIs', 'Only if');
  const scene = select(scenes().map((s) => [s.id, s.name] as const), start?.value ?? '', 'Scene');
  const time = el('input');
  time.type = 'time';
  time.value = start && condTime(start.is) ? start.value : '10:00';
  const weekday = select(DAYS.map((n, i) => [String(i), n] as const), start?.is === 'weekday' ? start.value : '0', 'Day');
  const refresh = () => {
    const i = is.value as If;
    scene.hidden = !condScene(i);
    time.hidden = !condTime(i);
    weekday.hidden = i !== 'weekday';
  };
  is.onchange = () => guard(refresh);
  refresh();
  const read = (): Cond | null => {
    const i = is.value as If;
    const value = condScene(i) ? scene.value : condTime(i) ? time.value.slice(0, 5) : i === 'weekday' ? weekday.value : '';
    return !value && (condScene(i) || condTime(i)) ? null : { is: i, value };
  };
  return { node: line(el('span', 'only if'), is, scene, time, weekday), read };
}

/** A growing list of lines, each with a Remove button (except the ones that must stay). */
function rows<T>(make: (start: T | null) => { node: HTMLElement; read(): T | null }, start: T[], keep: number, addLabel: string) {
  const box = el('div');
  const made: ReturnType<typeof make>[] = [];
  const add = (value: T | null) => {
    if (made.length >= 10) return;
    const row = make(value);
    const wrap = el('div', '', row.node);
    if (made.length >= keep) wrap.append(btn('Remove', () => { made.splice(made.indexOf(row), 1); wrap.remove(); }));
    made.push(row);
    box.append(wrap);
  };
  start.forEach(add);
  while (made.length < keep) add(null);
  return { node: el('div', '', box, line(btn(addLabel, () => add(null)))), read: () => made.map((r) => r.read()) };
}

/** The add / edit form. */
function editor(rule: Rule | null, done: (r: Rule | null) => void): HTMLElement {
  const when = select(WHEN, rule?.when ?? 'countdownEnded', 'When');
  const whenScene = select(scenes().map((s) => [s.id, s.name] as const), rule?.whenScene ?? '', 'Scene switched to');
  const time = el('input');
  time.type = 'time';
  time.value = rule?.time || '10:00';
  time.setAttribute('aria-label', 'Time');
  const match = select([['all', 'all the checks are true'], ['any', 'any check is true']], rule?.any ? 'any' : 'all', 'Match');
  const conds = rows<Cond>(condRow, rule?.only ?? [], 0, 'Add an "only if" check');
  const actions = rows<Action>(actionRow, rule ? [{ do: rule.do, target: rule.target, for: rule.for }, ...(rule.also ?? [])] : [], 1, 'Add another step');
  const wait = el('input');
  wait.type = 'number';
  wait.min = '0';
  wait.max = '3600';
  wait.value = String(rule?.wait ?? 0);
  wait.setAttribute('aria-label', 'Wait in seconds');
  const message = el('div');
  const text = (value: string | undefined, label: string) => {
    const t = el('input');
    t.value = value ?? '';
    t.maxLength = 60;
    t.placeholder = label;
    t.setAttribute('aria-label', label);
    return t;
  };
  const name = text(rule?.name, 'Rule name'), group = text(rule?.group, 'Group (for example: Sunday service)');
  const refresh = () => {
    whenScene.hidden = when.value !== 'sceneSwitched';
    time.hidden = when.value !== 'time';
  };
  when.onchange = () => guard(refresh);
  refresh();
  return el('div', '',
    line(name, group),
    line(el('span', 'When'), when, whenScene, time),
    line(el('span', 'Run if'), match),
    conds.node,
    line(el('span', 'Wait (seconds)'), wait),
    actions.node,
    message,
    line(
      btn('Save rule', () => {
        const w = when.value as When;
        const only = conds.read(), list = actions.read();
        if (w === 'time' && !time.value) { message.textContent = 'Choose a time.'; return; }
        if (only.includes(null) || list.includes(null)) { message.textContent = 'Finish every line first.'; return; }
        const [first, ...also] = list as Action[];
        if (first.wait) wait.value = String((Number(wait.value) || 0) + first.wait);
        const seconds = Math.min(3600, Math.max(0, Math.round(Number(wait.value) || 0)));
        const now = new Date();
        done({
          id: rule?.id ?? newId('rule'), on: rule?.on ?? true, when: w, whenScene: w === 'sceneSwitched' ? whenScene.value : '',
          time: w === 'time' ? time.value.slice(0, 5) : '', do: first.do, target: first.target, for: first.for, name: name.value.trim(), group: group.value.trim(),
          only: only as Cond[], any: match.value === 'any', also, wait: seconds,
          // Saving a rule for the current minute must not fire it straight away.
          lastDay: w === 'time' && time.value.slice(0, 5) === hhmm(now) ? day(now) : '',
        });
      }),
      btn('Cancel', () => done(null)),
    ),
  );
}

export const rulesDock: AddonDock = {
  id: 'rules',
  title: 'Rules',
  mount(body) {
    if (!store || !engine) return;
    const top = el('div'), list = el('div'), form = el('div'), log = el('div');
    body.replaceChildren(top, list, form, log);
    const set = (part: Partial<RuleData>) => store.set({ ...store.get(), ...part });
    const edit = (rule: Rule | null) => {
      form.replaceChildren(editor(rule, (made) => {
        form.replaceChildren();
        if (!made) return;
        const rules = store.get().rules;
        set({ rules: rules.some((r) => r.id === made.id) ? rules.map((r) => (r.id === made.id ? made : r)) : [...rules, made] });
      }));
    };
    const render = () => {
      if (!store.loaded) { list.textContent = 'Loading…'; return; }
      const { off, rules, log: entries } = store.get();
      const main = btn(off ? 'Automation is OFF. Turn it on' : 'Automation off', () => set({ off: !store.get().off }));
      main.style.cssText = 'width:100%;font-weight:bold;font-size:1.1em;padding:8px';
      main.setAttribute('aria-pressed', String(off));
      top.replaceChildren(main, line(btn('Add rule', () => edit(null))));
      const groups = [...new Set(rules.map((r) => r.group ?? ''))].sort();
      const heading = (g: string) => {
        const allOn = rules.filter((r) => (r.group ?? '') === g).every((r) => r.on);
        return line(el('h4', g || 'No group'), btn(allOn ? 'Turn group off' : 'Turn group on', () => set({ rules: store.get().rules.map((r) => ((r.group ?? '') === g ? { ...r, on: !allOn } : r)) })));
      };
      const boxFor = (r: Rule) => {
        const box = el('input');
        box.type = 'checkbox';
        box.checked = r.on;
        box.setAttribute('aria-label', 'Rule is on');
        box.onchange = () => guard(() => set({ rules: store.get().rules.map((x) => (x.id === r.id ? { ...x, on: box.checked } : x)) }));
        return el('div', '',
          line(box, el('span', `${r.name ? `${r.name}: ` : ''}${describe(r)}`)),
          line(
            btn('Test', () => {
              if ((streamBusy() || recordingBusy()) && !confirm(`You are live or recording. Test will really do this:\n\n${describe(r)}\n\nContinue?`)) return;
              engine.test(r);
            }),
            btn('Edit', () => edit(r)),
            btn('Delete', () => { if (confirm(`Delete this rule?\n\n${describe(r)}`)) set({ rules: store.get().rules.filter((x) => x.id !== r.id) }); }),
          ),
        );
      };
      list.replaceChildren(...groups.flatMap((g) => [...(groups.length > 1 || g ? [heading(g)] : []), ...rules.filter((r) => (r.group ?? '') === g).map(boxFor)]));
      if (rules.length === 0) list.textContent = 'No rules yet.';
      log.replaceChildren(el('h4', 'What rules did'), ...entries.slice(0, 10).map((e) => el('div', `${new Date(e.at).toLocaleTimeString()}  ${e.text}`)));
    };
    const stop = store.watch(render);
    render();
    return stop;
  },
};
