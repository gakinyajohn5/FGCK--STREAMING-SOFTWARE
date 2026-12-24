import { ctx } from '../../core/ctx';
import { commands } from './commands';
import { judge, type Light } from './healthModel';
import type { AddonDock } from './shell';

const COLOURS: Record<Light, string> = { green: '#3fb950', amber: '#d9a21b', red: '#e5534b', off: '#777' };
const LABELS: Record<Light, string> = { green: 'Good', amber: 'Check', red: 'Problem', off: '—' };

export const healthDock: AddonDock = {
  id: 'health',
  title: 'Stream health',
  mount(body) {
    const line = () => body.appendChild(document.createElement('div'));
    body.textContent = '';
    const head = line(), advice = line(), bitrate = line(), dropped = line(), recording = line();
    head.style.fontWeight = 'bold';
    const paint = () => {
      const s = ctx.stats && Date.now() - ctx.stats.at < 3000 ? ctx.stats.value : undefined;
      const h = judge({ state: ctx.runner.stream.status?.state, speed: s?.streamSpeed, newDrops: s?.newDroppedFrames });
      head.textContent = `● ${LABELS[h.light]}`;
      head.style.color = COLOURS[h.light];
      advice.textContent = h.advice;
      bitrate.textContent = `Bitrate: ${s?.bitrateKbps === undefined ? '—' : `${Math.round(s.bitrateKbps)} kb/s`}`;
      dropped.textContent = `Dropped frames: ${s?.droppedFrames ?? '—'}`;
      const ms = commands.recordingMs();
      recording.textContent = `Recording time: ${ms === null ? '—' : new Date(ms).toISOString().slice(11, 19)}`;
    };
    paint();
    const timer = setInterval(paint, 1000);
    return () => clearInterval(timer);
  },
};
