import type { OutputChannelState, StudioState } from '../types';
import { CHURCH_PROFILE } from '../config/churchProfile';

export type PreflightStatus = 'pass' | 'warn' | 'fail';
export type PreflightArea = 'outputs' | 'library' | 'live' | 'stream' | 'network';

export interface PreflightItem {
  id: string;
  area: PreflightArea;
  status: PreflightStatus;
  label: string;
  message: string;
  /** Set when the "Clear overlays" button is the suggested fix. */
  action?: 'clear_overlays';
}

/** Facts the host app gathers. Use null when something cannot be detected. */
export interface PreflightInput {
  state: StudioState;
  outputs: {
    displayCount: number | null;
    screenOutputOpen: boolean | null;
    streamOutputOpen: boolean | null;
  };
  library: {
    bible: { ready: boolean; version: string; verseCount: number } | null;
    songs: { ready: boolean; count: number; languages: ('en' | 'sw')[] } | null;
  };
  stream: {
    plannedToday: boolean;
    serverConfigured: boolean;
    /** Pass only whether a key exists. Never pass the key itself. */
    hasStreamKey: boolean;
    label: string;
  };
  online: boolean | null;
  nowMs?: number;
}

export interface PreflightReport {
  overall: PreflightStatus;
  summary: string;
  counts: Record<PreflightStatus, number>;
  items: PreflightItem[];
  checkedAtMs: number;
}

const LANGUAGE_NAMES = { en: 'English', sw: 'Kiswahili' } as const;

export function readOnlineState(): boolean | null {
  return typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
    ? navigator.onLine
    : null;
}

function item(
  area: PreflightArea,
  id: string,
  status: PreflightStatus,
  label: string,
  message: string,
  action?: PreflightItem['action'],
): PreflightItem {
  return { id, area, status, label, message, ...(action ? { action } : {}) };
}

function checkOutputs({ outputs, stream }: PreflightInput): PreflightItem[] {
  const { displayCount, screenOutputOpen, streamOutputOpen } = outputs;
  const items: PreflightItem[] = [];

  if (displayCount === null) {
    items.push(item('outputs', 'displays', 'warn', 'Projector / second display',
      'Could not detect displays. Look at the projector and confirm it shows the right picture.'));
  } else if (displayCount < 2) {
    items.push(item('outputs', 'displays', 'fail', 'Projector / second display',
      'Only one display found. Check the projector power and cable, then set the computer to Extend.'));
  } else {
    items.push(item('outputs', 'displays', 'pass', 'Projector / second display',
      `${displayCount} displays connected.`));
  }

  if (screenOutputOpen === true) {
    items.push(item('outputs', 'screen-output', 'pass', 'Church screen window', 'Open.'));
  } else {
    items.push(item('outputs', 'screen-output',
      screenOutputOpen === false ? 'fail' : 'warn', 'Church screen window',
      screenOutputOpen === false
        ? 'Not open. Open the screen output and move it to the projector.'
        : 'Could not check. Confirm the screen output is on the projector.'));
  }

  if (stream.plannedToday) {
    items.push(item('outputs', 'stream-output',
      streamOutputOpen === true ? 'pass' : 'warn', 'Stream picture window',
      streamOutputOpen === true
        ? 'Open.'
        : 'Not confirmed open. Open the stream output and check your streaming software can see it.'));
  }

  return items;
}

function checkLibrary({ library, state }: PreflightInput): PreflightItem[] {
  const items: PreflightItem[] = [];
  const { bible, songs } = library;

  if (!bible || !bible.ready || bible.verseCount <= 0) {
    items.push(item('library', 'bible', 'fail', 'Offline Bible',
      'Bible is not ready on this computer. Reload the app; if it stays, call the technical lead.'));
  } else if (bible.version !== CHURCH_PROFILE.defaultBible) {
    items.push(item('library', 'bible', 'warn', 'Offline Bible',
      `${bible.version} is selected. The usual Bible is ${CHURCH_PROFILE.defaultBible}.`));
  } else {
    items.push(item('library', 'bible', 'pass', 'Offline Bible', `${bible.version} is ready.`));
  }

  if (!songs || !songs.ready || songs.count <= 0) {
    items.push(item('library', 'songs', 'fail', 'Song library',
      'No songs are ready on this computer. Reload or import the song library.'));
  } else {
    const missing = CHURCH_PROFILE.languages.filter((l) => !songs.languages.includes(l));
    items.push(item('library', 'songs', missing.length ? 'warn' : 'pass', 'Song library',
      missing.length
        ? `${songs.count} songs ready, but none in ${missing.map((l) => LANGUAGE_NAMES[l]).join(' or ')}.`
        : `${songs.count} songs ready.`));
  }

  items.push(item('library', 'slides', state.slides.length ? 'pass' : 'warn', 'Loaded slides',
    state.slides.length
      ? `${state.slides.length} slides loaded: ${state.songTitle || 'untitled'}.`
      : 'Nothing is loaded yet. Open the first song or reading.'));

  return items;
}

function checkChannel(
  id: 'stream' | 'screen',
  name: string,
  channel: OutputChannelState,
): PreflightItem[] {
  const problems: string[] = [];
  if (channel.blackout) problems.push('blackout is ON (press the Blackout button to turn it off)');
  if (channel.blankText) problems.push('words are hidden (press Show Words)');
  if (channel.showCamera) problems.push('camera is showing (confirm this is intended)');

  return [item('live', `${id}-state`, problems.length ? 'warn' : 'pass', name,
    problems.length ? `Please check: ${problems.join('; ')}.` : 'No blackout, hidden words or camera.')];
}

function checkLive({ state }: PreflightInput, nowMs: number): PreflightItem[] {
  const { overlays, cameraPrompt } = state;
  const items = [
    ...checkChannel('screen', 'Church screen', state.screen),
    ...checkChannel('stream', 'Live stream', state.stream),
  ];
  const overlay = (id: string, status: PreflightStatus, label: string, message: string) =>
    items.push(item('live', id, status, label, message, 'clear_overlays'));

  if (overlays.testPattern) {
    overlay('test-pattern', 'fail', 'Test pattern', 'Test pattern is on. Clear it before service.');
  }
  if (overlays.logoFull) {
    overlay('logo-full', 'warn', 'Full-screen logo', 'The logo is covering the picture.');
  }
  if (overlays.tickerText.trim()) {
    overlay('ticker', 'warn', 'Scrolling notice', `A notice is set: "${overlays.tickerText.trim()}"`);
  }
  if (overlays.countdownEndMs > 0) {
    overlay('countdown', 'warn', 'Countdown timer',
      overlays.countdownEndMs > nowMs
        ? `Running, about ${Math.ceil((overlays.countdownEndMs - nowMs) / 60_000)} min left.`
        : 'An old countdown has finished but is still set.');
  }
  if (cameraPrompt && cameraPrompt.snoozedUntil <= nowMs) {
    items.push(item('live', 'camera-prompt', 'warn', 'Camera question waiting',
      `Answer the question about ${cameraPrompt.deviceLabel || 'the camera'}.`));
  }
  if (!items.some((i) => i.action || i.id === 'camera-prompt')) {
    items.push(item('live', 'overlays', 'pass', 'Overlays and timers', 'Nothing extra is active.'));
  }

  return items;
}

function checkStreamAndNetwork({ stream, online }: PreflightInput): PreflightItem[] {
  const items: PreflightItem[] = [];

  if (!stream.plannedToday) {
    items.push(item('stream', 'stream-config', 'pass', 'Streaming', 'Not planned today.'));
  } else {
    const ready = stream.serverConfigured && stream.hasStreamKey;
    items.push(item('stream', 'stream-config', ready ? 'pass' : 'fail', 'Stream settings',
      ready
        ? 'Server and stream key are set. This does not test the key.'
        : `Missing ${!stream.serverConfigured ? 'server address' : 'stream key'}. Ask the stream lead.`));

    const labelOk = stream.label.trim() === CHURCH_PROFILE.defaultStreamLabel;
    items.push(item('stream', 'stream-label', labelOk ? 'pass' : 'warn', 'Stream title',
      labelOk
        ? CHURCH_PROFILE.defaultStreamLabel
        : `Title is "${stream.label}". Usual title: "${CHURCH_PROFILE.defaultStreamLabel}".`));
  }

  if (online === true) {
    items.push(item('network', 'network', 'pass', 'Network',
      'Computer reports a connection. Internet speed is not tested.'));
  } else if (online === false) {
    items.push(item('network', 'network', stream.plannedToday ? 'fail' : 'warn', 'Network',
      stream.plannedToday
        ? 'Offline: streaming will not work. Check Wi-Fi or cable. Local songs and Bible do not need internet.'
        : 'Offline. Local songs and Bible do not need internet.'));
  } else {
    items.push(item('network', 'network', 'warn', 'Network', 'Could not check the connection.'));
  }

  return items;
}

export function runPreflight(input: PreflightInput): PreflightReport {
  const nowMs = input.nowMs ?? Date.now();
  const items = [
    ...checkOutputs(input),
    ...checkLibrary(input),
    ...checkLive(input, nowMs),
    ...checkStreamAndNetwork(input),
  ];

  const counts: Record<PreflightStatus, number> = { pass: 0, warn: 0, fail: 0 };
  items.forEach((i) => { counts[i.status] += 1; });

  const overall: PreflightStatus = counts.fail ? 'fail' : counts.warn ? 'warn' : 'pass';
  const summary =
    overall === 'fail' ? `Fix ${counts.fail} problem(s) before service.`
    : overall === 'warn' ? `Check ${counts.warn} item(s) before service.`
    : `All checks passed. ${CHURCH_PROFILE.shortName} is ready.`;

  return { overall, summary, counts, items, checkedAtMs: nowMs };
}
