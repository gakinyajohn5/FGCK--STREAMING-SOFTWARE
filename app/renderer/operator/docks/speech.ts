/**
 * Voice dock, part 1: the spoken-suggestions service of 3.0 (speech engine in the main process, default engine).
 * Controls: Listen / Stop, Test this computer, language, speech model, "Copy model from USB", open the models folder.
 * What it hears NEVER goes live by itself, and it shows no suggestion buttons of its own: the text of each utterance is handed to the
 * Detections panel (pushTranscript), the one place where suggestions are shown. The in-browser engine (docks/voice.ts) is the
 * fallback, chosen with the "Engine" selector at the top of the dock.
 */
import type { SpeechLanguage, SpeechStatus, SpeechSuggestionMessage } from '../../../shared/speechTypes';
import { esc, note } from '../core/ctx';
import { t } from '../core/i18n';
import { pushTranscript } from './detections';

export type VoiceEngine = 'whisper' | 'browser';
const ENGINE_KEY = 'studio:voice:engine:v1';

/** Label with the app's i18n; the English text is the fallback until the key is in the tables. */
const L = (key: string, english: string): string => {
  const v = t(key);
  return v === key ? english : v;
};

let host: HTMLElement | null = null;
let status: SpeechStatus | null = null;
let engine: VoiceEngine = 'whisper';
let onEngine: (e: VoiceEngine) => void = () => undefined;
let lastHeard: { text: string; ms: number; tookMs: number } | null = null;

export const getVoiceEngine = (): VoiceEngine => engine;

function api() {
  return window.studioApi;
}

function loadEngine(): VoiceEngine {
  try {
    return localStorage.getItem(ENGINE_KEY) === 'browser' ? 'browser' : 'whisper';
  } catch {
    return 'whisper';
  }
}

/** Sends one control command; shows a plain message if the main process refused or failed. */
async function control(c: Parameters<NonNullable<ReturnType<typeof api>>['speechControl']>[0]): Promise<void> {
  const a = api();
  if (!a?.speechControl) return;
  try {
    const r = await a.speechControl(c);
    if (!r.ok) {
      note(r.error, 5000);
      return;
    }
    status = r.value.status;
    if (c.action === 'importModel' && r.value.imported) {
      note(r.value.imported.length ? `${L('op.speech.copied', 'Model copied')}: ${r.value.imported.join(', ')}` : L('op.speech.copiedNone', 'No speech model was copied.'), 5000);
    }
    draw();
  } catch {
    note(L('op.speech.failed', 'The speech request failed.'), 5000);
  }
}

const LANGS: { v: SpeechLanguage; key: string; en: string }[] = [
  { v: 'auto', key: 'op.speech.lang.auto', en: 'Automatic' },
  { v: 'en', key: 'op.speech.lang.en', en: 'English' },
  { v: 'sw', key: 'op.speech.lang.sw', en: 'Kiswahili' },
];

function draw(): void {
  if (!host) return;
  // Redrawing would close an open list before a choice could be made.
  if (document.activeElement instanceof HTMLSelectElement && host.contains(document.activeElement)) return;
  const s = status;
  const on = s?.state === 'listening' || s?.state === 'loading';
  const busy = s?.state === 'testing' || s?.state === 'loading';
  const notInstalled = !s || s.state === 'not-installed';
  const models = s?.models.filter((m) => m.ok) ?? [];
  const engineSel = `<label>${esc(L('op.speech.engine', 'Engine'))}<select id="spEngine">
      <option value="whisper">${esc(L('op.speech.engine.whisper', 'Speech engine (recommended)'))}</option>
      <option value="browser">${esc(L('op.speech.engine.browser', 'In-browser (fallback)'))}</option></select></label>`;
  let body = '';
  if (engine === 'whisper') {
    const test = s?.test;
    body = `
    <div class="row"><button id="spToggle" class="${on ? 'on' : 'primary'}" data-sp="toggle" ${notInstalled || busy ? 'disabled' : ''}>${esc(on ? L('op.speech.stop', 'Stop listening') : L('op.speech.listen', 'Listen'))}</button>
      <button data-sp="test" ${notInstalled || busy ? 'disabled' : ''}>${esc(L('op.speech.test', 'Test this computer'))}</button>
      <div class="meter"><i style="width:${Math.round((s?.level ?? 0) * 100)}%"></i></div></div>
    <div class="status ${s?.state === 'error' || s?.state === 'paused-cpu' ? 'err' : ''}">${esc(s?.message ?? L('op.speech.loading', 'Checking the speech engine...'))}</div>
    <div class="heard" id="spHeard">${esc(heardLine())}</div>
    ${test ? `<div class="status ${test.verdict === 'good' ? '' : 'err'}">${esc(test.message)}</div>` : ''}
    <div class="row">
      <label>${esc(L('op.speech.lang', 'Language'))}<select id="spLang">${LANGS.map((l) => `<option value="${l.v}" ${s?.language === l.v ? 'selected' : ''}>${esc(L(l.key, l.en))}</option>`).join('')}</select></label>
      <label>${esc(L('op.speech.model', 'Speech model'))}<select id="spModel" ${models.length === 0 ? 'disabled' : ''}>${models.length ? models.map((m) => `<option value="${esc(m.id)}" ${s?.model === m.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('') : `<option>${esc(L('op.speech.noModel', 'None installed'))}</option>`}</select></label>
    </div>
    <div class="row"><button data-sp="import">${esc(L('op.speech.import', 'Copy model from USB'))}</button><button data-sp="folder">${esc(L('op.speech.folder', 'Open the models folder'))}</button></div>`;
  }
  host.innerHTML = `<div class="vx"><div class="row"><h4>${esc(L('op.speech.title', 'Spoken suggestions'))}</h4></div>${engineSel}${body}</div>`;
  const sel = host.querySelector<HTMLSelectElement>('#spEngine');
  if (sel) sel.value = engine;
  drawOnline();
}

/** Engine switch (Voice panel) and keys (Settings > AI). Kept outside the redrawn panel so typing is not wiped. */
const SERVICES = [['deepgram', 'Deepgram'], ['assembly', 'AssemblyAI']] as const;
let onlineBox: HTMLElement | null = null;
let keyBox: HTMLElement | null = null;
function drawOnline(): void {
  if (!host) return;
  const o = status?.online;
  if (!onlineBox?.isConnected) {
    const box = document.createElement('div');
    box.className = 'vx';
    box.innerHTML = '<label>Listen with<select id="onPick"><option value="off">Offline (ggml)</option><option value="deepgram">Deepgram (online)</option><option value="assembly">AssemblyAI (online)</option></select></label><div class="status" id="onState"></div>';
    host.after(box);
    onlineBox = box;
    const pick = box.querySelector<HTMLSelectElement>('#onPick')!;
    pick.onchange = () => void control({ action: 'online', provider: pick.value as 'off' | 'deepgram' | 'assembly' });
  }
  const pane = document.querySelector('[data-pane="ai"]');
  if (pane && !keyBox?.isConnected) {
    const box = document.createElement('section');
    box.innerHTML = '<h4>Online listening keys</h4>' + SERVICES.map(([id, name]) => `<div class="row"><label>${name}<input type="password" autocomplete="off" id="key-${id}"></label><button type="button" data-save="${id}">Save</button><button type="button" data-remove="${id}">Remove</button></div>`).join('');
    pane.prepend(box);
    keyBox = box;
    for (const [id] of SERVICES) {
      const input = box.querySelector<HTMLInputElement>(`#key-${id}`)!;
      box.querySelector<HTMLButtonElement>(`[data-save="${id}"]`)!.onclick = () => {
        if (input.value.trim()) void control({ action: 'online', keyFor: id, key: input.value });
        input.value = '';
      };
      box.querySelector<HTMLButtonElement>(`[data-remove="${id}"]`)!.onclick = () => void control({ action: 'online', keyFor: id, key: '' });
    }
  }
  for (const [id] of SERVICES) {
    const input = keyBox?.querySelector<HTMLInputElement>(`#key-${id}`);
    if (input) input.placeholder = o?.has[id] ? 'Key saved (type to replace)' : 'Paste key';
  }
  const chosen = o?.provider ?? 'off';
  onlineBox.querySelector<HTMLSelectElement>('#onPick')!.value = chosen;
  onlineBox.querySelector('#onState')!.textContent = chosen === 'off' ? 'Offline listening.' : !o?.has[chosen] ? 'No key yet (Settings > AI): using offline.'
    : o.last === 'online' ? 'Last sentence heard ONLINE.' : o.last === 'offline' ? `Using OFFLINE backup: ${o.problem || 'waiting to retry'}.` : 'Online is ready. Press Listen.';
}

const heardLine = (): string =>
  lastHeard
    ? `${L('op.speech.heard', 'Last heard')} (${(lastHeard.ms / 1000).toFixed(1)} s, ${L('op.speech.took', 'took')} ${(lastHeard.tookMs / 1000).toFixed(1)} s): \u201c${lastHeard.text}\u201d`
    : L('op.speech.heardNone', 'Last heard: nothing yet.');

/** The full text of each utterance goes to the one verse detector. The service's own suggestion messages are not used here. */
function receive(m: SpeechSuggestionMessage): void {
  if (m.type !== 'heard' || engine !== 'whisper') return;
  lastHeard = m;
  const el = host?.querySelector<HTMLElement>('#spHeard');
  if (el) el.textContent = heardLine();
  pushTranscript(m.text, true);
}

export function initSpeech(el: HTMLElement, onEngineChange: (e: VoiceEngine) => void): void {
  if (host) return;
  host = el;
  engine = loadEngine();
  onEngine = onEngineChange;
  const a = api();
  host.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-sp]');
    if (!b) return;
    const act = b.dataset.sp;
    if (act === 'toggle') void control({ action: on() ? 'stop' : 'start' });
    else if (act === 'test') void control({ action: 'test' });
    else if (act === 'import') void control({ action: 'importModel' });
    else if (act === 'folder') void control({ action: 'openFolder' });
  });
  host.addEventListener('change', (e) => {
    const el2 = e.target as HTMLSelectElement;
    if (el2.id === 'spEngine') setEngine(el2.value === 'browser' ? 'browser' : 'whisper');
    else if (el2.id === 'spLang') void control({ action: 'setLanguage', language: el2.value as SpeechLanguage });
    else if (el2.id === 'spModel') void control({ action: 'setModel', model: el2.value });
  });
  if (a?.onSpeechStatus) {
    a.onSpeechStatus((s) => {
      const was = status;
      status = s;
      // The level moves often: only the meter is touched while nothing else changed.
      if (was && was.state === s.state && was.message === s.message && was.language === s.language && was.model === s.model && was.models.length === s.models.length && JSON.stringify(was.test) === JSON.stringify(s.test)) {
        const i = host?.querySelector<HTMLElement>('.meter i');
        if (i) i.style.width = `${Math.round(s.level * 100)}%`;
      } else draw();
    });
  }
  a?.onSpeechSuggestion?.(receive);
  draw();
  void control({ action: 'status' });
  onEngine(engine);
}

const on = (): boolean => status?.state === 'listening' || status?.state === 'loading';

export function setEngine(next: VoiceEngine): void {
  engine = next;
  try {
    localStorage.setItem(ENGINE_KEY, next);
  } catch {
    // preference not saved
  }
  if (next === 'browser' && on()) void control({ action: 'stop' });
  draw();
  onEngine(next);
}
