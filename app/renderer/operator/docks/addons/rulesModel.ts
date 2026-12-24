/** Rules: what is remembered, and when a rule runs. No screen code here, so it can be tested. */
import { isRec } from './c4ui';
import type { DockEvent } from './events';

export const WHEN = [
  ['countdownEnded', 'the countdown ends'],
  ['videoFinished', 'a video finishes'],
  ['sceneSwitched', 'a scene is switched to'],
  ['time', 'the time is'],
  ['cameraLost', 'a camera stops working'],
  ['cameraBack', 'a camera is working again'],
  ['recordStarted', 'recording starts'],
  ['recordStopped', 'recording stops'],
  ['streamStarted', 'the stream starts'],
  ['streamStopped', 'the stream stops'],
] as const;
export const DO = [
  ['scene', 'switch to scene'],
  ['show', 'show source'],
  ['hide', 'hide source'],
  ['mute', 'mute'],
  ['unmute', 'unmute'],
  ['recordStart', 'start recording'],
  ['recordStop', 'stop recording'],
  ['ltOn', 'show TV lower third'],
  ['ltOff', 'hide TV lower third'],
  ['liveOn', 'show LIVE badge'],
  ['liveOff', 'hide LIVE badge'],
  ['socialOn', 'show social graphic'],
  ['socialOff', 'hide social graphic'],
  ['qrOn', 'show QR code'],
  ['qrOff', 'hide QR code'],
  ['verse', 'show Bible verse'],
  ['verseNext', 'show the next verse'],
  ['wordsHide', 'hide the words'],
  ['wordsShow', 'show the words'],
] as const;
export type When = (typeof WHEN)[number][0];
export type Do = (typeof DO)[number][0];

export const IF = [
  ['sceneIs', 'the scene on screen is'],
  ['sceneNot', 'the scene on screen is not'],
  ['recording', 'recording is on'],
  ['notRecording', 'recording is off'],
  ['streaming', 'the stream is on'],
  ['notStreaming', 'the stream is off'],
  ['after', 'the time is at or after'],
  ['before', 'the time is before'],
  ['weekday', 'the day is'],
] as const;
export type If = (typeof IF)[number][0];
export interface Cond { is: If; value: string }
export interface Action {
  do: Do; target: string;
  /** Seconds to wait before this step. */
  wait?: number;
  /** Keep it this many seconds, then undo it (where it can be undone) and go on. */
  for?: number;
}
const PAIRS: [Do, Do][] = [['show', 'hide'], ['mute', 'unmute'], ['recordStart', 'recordStop'], ['ltOn', 'ltOff'], ['liveOn', 'liveOff'], ['socialOn', 'socialOff'], ['qrOn', 'qrOff'], ['wordsHide', 'wordsShow']];
export const opposite = (d: Do): Do | null => {
  for (const [a, b] of PAIRS) { if (d === a) return b; if (d === b) return a; }
  return null;
};
const seconds = (v: unknown): number => Math.min(3600, Math.max(0, Math.round(Number(v) || 0)));

export interface Rule {
  name?: string;
  group?: string;
  /** Seconds the first action is kept before it is undone. */
  for?: number;
  /** "Only if" checks. All must be true, or just one when `any` is set. */
  only?: Cond[];
  any?: boolean;
  /** More actions, done in order after the first. */
  also?: Action[];
  /** Seconds to wait before acting. */
  wait?: number;
  id: string;
  on: boolean;
  when: When;
  whenScene: string;
  /** "HH:MM", 24 hour. */
  time: string;
  do: Do;
  /** Scene or source id, depending on `do`. */
  target: string;
  /** The day a time rule last ran. */
  lastDay: string;
}
export interface RuleData { off: boolean; rules: Rule[]; log: { at: number; text: string }[] }

const str = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 200) : '');
export function cleanRules(raw: unknown): RuleData {
  if (!isRec(raw)) return { off: false, rules: [], log: [] };
  const rules = (Array.isArray(raw.rules) ? raw.rules : []).slice(0, 100).flatMap((r: unknown): Rule[] => {
    if (!isRec(r) || typeof r.id !== 'string') return [];
    if (!WHEN.some(([w]) => w === r.when) || !DO.some(([d]) => d === r.do)) return [];
    const time = str(r.time);
    if (r.when === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return [];
    const list = (v: unknown) => (Array.isArray(v) ? v.filter(isRec).slice(0, 10) : []);
    const only = list(r.only).filter((c) => IF.some(([i]) => i === c.is)).map((c) => ({ is: c.is as If, value: str(c.value) }));
    const also = list(r.also).filter((a) => DO.some(([d]) => d === a.do)).map((a) => ({ do: a.do as Do, target: str(a.target), ...(seconds(a.wait) ? { wait: seconds(a.wait) } : {}), ...(seconds(a.for) ? { for: seconds(a.for) } : {}) }));
    const wait = Math.min(3600, Math.max(0, Math.round(Number(r.wait) || 0)));
    const more = { ...(only.length ? { only } : {}), ...(r.any === true ? { any: true } : {}), ...(also.length ? { also } : {}), ...(wait ? { wait } : {}), ...(seconds(r.for) ? { for: seconds(r.for) } : {}), ...(str(r.name) ? { name: str(r.name) } : {}), ...(str(r.group) ? { group: str(r.group) } : {}) };
    return [{ ...more, id: r.id, on: r.on === true, when: r.when as When, whenScene: str(r.whenScene), time, do: r.do as Do, target: str(r.target), lastDay: str(r.lastDay) }];
  });
  const log = (Array.isArray(raw.log) ? raw.log : []).flatMap((e: unknown) =>
    isRec(e) && typeof e.at === 'number' && typeof e.text === 'string' ? [{ at: e.at, text: e.text.slice(0, 300) }] : []);
  // A damaged "off" switch counts as off: nothing should start by itself by mistake.
  return { off: raw.off !== undefined && raw.off !== false, rules, log: log.slice(0, 30) };
}

export const hhmm = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
export const day = (d: Date): string => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export interface RuleHost {
  data(): RuleData;
  save(next: RuleData): void;
  now(): number;
  liveScene(): string;
  recording?(): boolean;
  streaming?(): boolean;
  /** Does the action. Returns what happened, in plain words. */
  act(rule: Rule): { text: string; switchedTo?: string };
}

export function makeEngine(host: RuleHost) {
  const startedAt = host.now();
  /** Scene switches made by a rule. The app reports them up to a second later; no rule may react. */
  const ours = new Map<string, number>();

  /** Recording changes asked for by a rule; no rule may react to them (no endless start/stop). */
  let ownRecording = 0;
  let was: { rec: boolean; live: boolean } | null = null;

  /** Rules in the middle of their steps; a second trigger does not start them again. */
  const running = new Set<string>();
  const same = (r: Rule) => JSON.stringify({ ...r, lastDay: '', on: true });

  function doOne(rule: Rule, action: Action, why: string): void {
    const before = host.liveScene();
    let text: string;
    try {
      if (action.do === 'recordStart' || action.do === 'recordStop') ownRecording = host.now() + 10000;
      const done = host.act({ ...rule, do: action.do, target: action.target });
      if (done.switchedTo && done.switchedTo !== before) ours.set(done.switchedTo, host.now() + 2500);
      text = done.text;
    } catch (err) {
      console.error(err);
      text = 'something went wrong';
    }
    const data = host.data();
    host.save({ ...data, log: [{ at: host.now(), text: `${why}: ${text}` }, ...data.log].slice(0, 30) });
  }

  /** Runs the steps in order. Turning automation off, or changing the rule, stops the rest. */
  function run(rule: Rule, why: string, test = false): void {
    if (running.has(rule.id)) return;
    running.add(rule.id);
    const wasOff = host.data().off;
    const stopped = () => {
      const d = host.data();
      const now = d.rules.find((r) => r.id === rule.id);
      return (d.off && !wasOff) || !now || same(now) !== same(rule) || (!test && !now.on);
    };
    const queue: [number, () => void][] = [];
    let pause = 0;
    for (const a of [{ do: rule.do, target: rule.target, for: rule.for }, ...(rule.also ?? [])] as Action[]) {
      let previous = '';
      queue.push([pause + (a.wait ?? 0), () => { previous = host.liveScene(); doOne(rule, a, why); }]);
      pause = 0;
      if (!a.for) continue;
      const back = opposite(a.do);
      if (a.do === 'scene') queue.push([a.for, () => doOne(rule, { do: 'scene', target: previous }, why)]);
      else if (back) queue.push([a.for, () => doOne(rule, { do: back, target: a.target }, why)]);
      else pause = a.for;
    }
    const next = (): void => {
      const step = queue.shift();
      if (!step) { running.delete(rule.id); return; }
      const go = () => {
        if (step[0] && stopped()) { running.delete(rule.id); return; }
        step[1]();
        next();
      };
      if (step[0]) setTimeout(go, step[0] * 1000);
      else go();
    };
    next();
  }

  function check(c: Cond): boolean {
    const now = new Date(host.now());
    switch (c.is) {
      case 'sceneIs': return host.liveScene() === c.value;
      case 'sceneNot': return host.liveScene() !== c.value;
      case 'recording': return host.recording?.() === true;
      case 'notRecording': return host.recording?.() !== true;
      case 'streaming': return host.streaming?.() === true;
      case 'notStreaming': return host.streaming?.() !== true;
      case 'after': return hhmm(now) >= c.value;
      case 'before': return hhmm(now) < c.value;
      case 'weekday': return String(now.getDay()) === c.value;
    }
  }

  /** The trigger happened: check the conditions, wait if asked, then act. */
  function fire(rule: Rule, why: string): void {
    const only = rule.only ?? [];
    if (only.length && !(rule.any ? only.some(check) : only.every(check))) return;
    if (!rule.wait) return run(rule, why);
    setTimeout(() => {
      const d = host.data();
      // Turned off, deleted or edited while waiting: do nothing.
      if (!d.off && d.rules.some((r) => r.id === rule.id && r.on && same(r) === same(rule))) run(rule, why);
    }, rule.wait * 1000);
  }

  function emit(type: When): void {
    const { off, rules } = host.data();
    if (!off) for (const r of rules) if (r.on && r.when === type) fire(r, WHEN.find(([w]) => w === type)![1]);
  }

  return {
    test(rule: Rule): void { run(rule, 'Test', true); },
    emit,
    event(e: DockEvent): void {
      if (e.type === 'sceneSwitched') {
        const byRule = (ours.get(e.sceneId) ?? 0) >= host.now();
        ours.clear();
        if (byRule) return;
      }
      const { off, rules } = host.data();
      if (off) return;
      for (const r of rules) {
        if (!r.on || r.when !== e.type) continue;
        if (e.type === 'sceneSwitched' && r.whenScene !== e.sceneId) continue;
        fire(r, WHEN.find(([w]) => w === r.when)![1]);
      }
    },
    /** Call about once a second. */
    tick(): void {
      const is = { rec: host.recording?.() === true, live: host.streaming?.() === true };
      const old = was;
      was = is;
      if (old && is.rec !== old.rec && host.now() > ownRecording) emit(is.rec ? 'recordStarted' : 'recordStopped');
      if (old && is.live !== old.live) emit(is.live ? 'streamStarted' : 'streamStopped');
      const now = new Date(host.now());
      const minuteStart = now.getTime() - now.getSeconds() * 1000 - now.getMilliseconds();
      // Not late: the app must already have been running when the minute began.
      if (host.data().off || startedAt > minuteStart) return;
      const due = host.data().rules.filter((r) => r.on && r.when === 'time' && r.time === hhmm(now) && r.lastDay !== day(now));
      if (due.length === 0) return;
      const data = host.data();
      host.save({ ...data, rules: data.rules.map((r) => (due.some((d) => d.id === r.id) ? { ...r, lastDay: day(now) } : r)) });
      for (const r of due) fire(r, `${r.time}`);
    },
  };
}
