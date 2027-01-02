/** Director's Team panel, the waiting notice, and song and verse lookups for helpers. */
import { BibleStore, songToSlides } from '../../../../../services/bibleStore';
import { makeRef } from '../../../../../state/verseParser';
import type { TeamBridge, TeamControl, TeamLookup, TeamView } from '../../../../shared/team';
import { activeScene, setSourceProps } from '../scenes';
import { listBackgrounds } from '../../../../../render/backgrounds';
import { listMotionBackgrounds } from '../../../shared/motion';
import { helperCamera, helperCameraUndo, helperCameras } from '../cameraSwitcher';
import type { AddonDock } from './shell';

const bridge = (): TeamBridge | undefined => (window as unknown as { teamApi?: TeamBridge }).teamApi;

const el = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.textContent = text;
  parent.appendChild(e);
  return e;
};

let started = false;
/** Runs from start-up, so lookups and the notice work with the panel closed. */
export function startTeam(): void {
  const api = bridge();
  if (started || !api) return;
  started = true;
  const bible = new BibleStore();
  api.onLookup(async (q: TeamLookup) => {
    if (q.kind === 'backgrounds') {
      const still = (['sacred', 'worship', 'tunnels', 'verse'] as const).flatMap((c) => listBackgrounds(c as 'sacred')).map((b) => ({ id: b.id, name: b.name }));
      return [...still, ...listMotionBackgrounds().map((m) => ({ id: m.bgId, name: m.name }))];
    }
    if (q.kind === 'cameras') return helperCameras();
    if (q.kind === 'camera') return helperCamera(q.slot, q.frame);
    if (q.kind === 'cameraUndo') return helperCameraUndo(q.slot, q.frame, q.before);
    if (q.kind === 'search') {
      const songs = q.text ? (await bible.searchSongs(q.text, 15)).map((h) => h.song) : (await bible.listSongs()).slice(0, 15);
      return songs.map((s) => ({ id: s.id, title: s.title }));
    }
    if (q.kind === 'addSong') {
      // Never replaces a song that is already saved.
      const taken = (await bible.listSongs()).some((s) => s.title.trim().toLowerCase() === q.title.toLowerCase());
      await bible.saveSong({ title: taken ? `${q.title} (from helper)` : q.title, text: q.text, author: q.artist });
      return true;
    }
    if (q.kind === 'split') {
      const cameras = activeScene().sources.filter((s) => s.type === 'camera' && !s.locked && s.props.layout !== 'pip');
      cameras.forEach((s) => setSourceProps(s.id, { layout: q.on ? 'split' : 'full' }));
      return cameras.length > 0;
    }
    const a = q.action;
    if (a.type === 'song') {
      const song = await bible.getSong(a.id);
      return song ? { title: song.title, slides: songToSlides(song, 4) } : null;
    }
    const slides = await bible.refToSlides(makeRef(a.book as Parameters<typeof makeRef>[0], a.chapter, a.from, a.to > a.from ? a.to : null), {});
    return slides.length ? { title: slides[0].ref ?? 'Bible', slides } : null;
  });
  const chip = el(document.body, 'div');
  chip.setAttribute('role', 'status');
  chip.style.cssText = 'position:fixed;top:30px;right:12px;z-index:50;background:var(--gold);color:#1b1404;padding:6px 10px;border-radius:6px;font-weight:700;display:none';
  setInterval(() => {
    void api.control({ action: 'view' }).then((v) => {
      const n = v.items.filter((i) => i.status === 'waiting').length;
      chip.style.display = n ? 'block' : 'none';
      chip.textContent = `${n} waiting: open Extras > Team`;
    });
  }, 1500);
}

export const teamDock: AddonDock = {
  id: 'team',
  title: 'Team',
  mount(body) {
    const api = bridge();
    let drawn = '';
    const send = (c: TeamControl): void => void api?.control(c).then(draw);
    const button = (parent: HTMLElement, text: string, c: TeamControl): void => {
      const b = el(parent, 'button', text);
      b.type = 'button';
      b.className = 'plain';
      b.onclick = () => send(c);
    };
    const toggle = (parent: HTMLElement, text: string, on: boolean, c: (on: boolean) => TeamControl): void => {
      const label = el(parent, 'label');
      label.style.display = 'block';
      const box = el(label, 'input');
      box.type = 'checkbox';
      box.checked = on;
      box.onchange = () => send(c(box.checked));
      label.append(` ${text} `);
    };
    function draw(v: TeamView): void {
      const json = JSON.stringify(v);
      if (json === drawn) return;
      drawn = json;
      body.replaceChildren();
      button(body, v.paused ? 'Resume all helpers' : 'Pause all helpers', { action: 'pause', on: !v.paused });
      button(body, 'Require approval for everyone', { action: 'askAll' });
      el(body, 'p', v.address ? `Helpers open: ${v.address}` : 'Turn on the phone remote in Settings > Stream first.');
      for (const [role, label] of [['words', 'Words'], ['graphics', 'Graphics'], ['backgrounds', 'Backgrounds'], ['camera', 'Camera']] as const) {
        const p = el(body, 'p', `${label} PIN: ${v.pins[role]} `);
        button(p, 'New PIN', { action: 'newPin', role });
      }
      el(body, 'h4', 'Waiting');
      for (const i of v.items.filter((x) => x.status === 'waiting')) {
        const box = el(body, 'fieldset');
        el(box, 'legend', `${i.name}: ${i.summary}`);
        el(box, 'p', i.lines.join(' / ')).style.cssText = 'max-height:7em;overflow:auto';
        button(box, 'Approve', { action: 'approve', item: i.id });
        button(box, 'Reject', { action: 'reject', item: i.id });
      }
      el(body, 'h4', 'Helpers');
      for (const h of v.helpers) {
        const box = el(body, 'fieldset');
        el(box, 'legend', `${h.name} (${h.role})${h.online ? '' : ', not connected'}`);
        toggle(box, h.role === 'words' ? 'Send songs and verses direct' : 'Send direct', h.direct, (on) => ({ action: 'direct', helper: h.id, on }));
        if (h.role === 'words') toggle(box, 'Next and Previous direct', h.navDirect, (on) => ({ action: 'navDirect', helper: h.id, on }));
        toggle(box, 'Locked', h.locked, (on) => ({ action: 'lock', helper: h.id, on }));
        button(box, 'Disconnect', { action: 'disconnect', helper: h.id });
      }
      el(body, 'h4', 'Recent');
      for (const i of v.items.filter((x) => x.status !== 'waiting').reverse().slice(0, 8)) {
        const p = el(body, 'p', `${i.name}: ${i.summary} (${i.status}) `);
        if (i.status === 'sent' && i.canUndo) button(p, 'Undo', { action: 'undo', item: i.id });
      }
    }
    send({ action: 'view' });
    const timer = setInterval(() => send({ action: 'view' }), 1000);
    return () => clearInterval(timer);
  },
};
