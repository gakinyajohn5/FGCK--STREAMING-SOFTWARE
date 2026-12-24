/**
 * Recorder & Export dock (AI B). One dialog, opened by any element with data-act="recorder-open" (or runAct('recorder-open')).
 *
 *   Record      picture + sound or sound only, which picture, quality, pause, marks, free space, the list of recordings
 *   Make a file WhatsApp / YouTube / Reels / MP3, cut, join, captioned clip, "Starting soon" countdown  (progress bar + cancel)
 *   Settings    recordings folder, watched media folder, programs for "Edit in..."
 *
 * It builds its own markup (no ids in index.html needed) and its own small style block, using the app's CSS variables with fallbacks.
 * Words go through t(); a key that is not in the tables shows the English text given here (so this file works before the
 * i18n tables are merged; see REQUESTS.md).
 *
 * Also here: data-act="edit-in-program" with data-url="file:///..." (for the source right-click menu): opens the file in the program
 * chosen in Settings. When the program saves the file, the document gets a "studio:media-updated" event: { url, path, version }.
 * New files in the watched folder fire "studio:media-added" with the same detail.
 */
import type { ExportProgress, ExportRequest, RecPrefs, RecStatus, RecordingInfo, WatchedMedia } from '../../../shared/ipc';
import { registerActs } from '../core/acts';
import { api, esc, note } from '../core/ctx';
import { t } from '../core/i18n';
import { pickFiles } from '../core/pickers';

/** t() with an English fallback for keys that are not in the tables yet. */
const L = (key: string, en: string, vars?: Record<string, string | number>): string => {
  const v = t(key, vars);
  if (v !== key) return v;
  return vars ? en.replace(/\{(\w+)\}/g, (m, n: string) => (n in vars ? String(vars[n]) : m)) : en;
};

interface Chosen { path: string; name: string; kind: 'video' | 'audio'; durationSec: number | null; marks: number[] }

let built = false;
let dlg: HTMLDialogElement;
let status: RecStatus | null = null;
let prefs: RecPrefs | null = null;
let recordings: RecordingInfo[] = [];
let chosen: Chosen | null = null;
const jobs = new Map<string, ExportProgress>();
let extraFiles: { join: { path: string; name: string }[]; background: string | null; music: string | null; captions: string | null } = { join: [], background: null, music: null, captions: null };

const q = <T extends HTMLElement>(id: string): T => dlg.querySelector<T>(`#${id}`) as T;

export function clock(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec < 0) return '–';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h > 0 ? `${h}:${String(m).padStart(2, '0')}` : String(m)}:${String(s % 60).padStart(2, '0')}`;
}

/** "83", "1:23" or "1:02:03" to seconds; null when it is not a time. */
export function parseTime(text: string): number | null {
  const t0 = text.trim().replace(',', '.');
  if (t0 === '') return null;
  const parts = t0.split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

const gb = (n: number | null): string => (n === null ? '–' : `${(n / 1024 ** 3).toFixed(1)} GB`);
const mb = (n: number): string => (n >= 1024 ** 3 ? gb(n) : `${Math.max(1, Math.round(n / 1024 ** 2))} MB`);

const STYLE = `
#recorderDialog{max-width:min(980px,96vw);width:96vw;max-height:92vh;padding:0;border:1px solid var(--line,#3a3f4b);border-radius:10px;background:var(--panel,#1b1e26);color:var(--text,#e8eaf0)}
#recorderDialog::backdrop{background:rgba(0,0,0,.55)}
#recorderDialog .rc-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--line,#3a3f4b)}
#recorderDialog .rc-head h2{margin:0;font-size:1.1rem}
#recorderDialog .rc-body{padding:12px 16px;overflow:auto;max-height:calc(92vh - 60px);display:grid;gap:14px}
#recorderDialog section{border:1px solid var(--line,#3a3f4b);border-radius:8px;padding:10px 12px}
#recorderDialog h3{margin:0 0 8px;font-size:.95rem}
#recorderDialog .row{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin:6px 0}
#recorderDialog label{display:inline-flex;gap:6px;align-items:center}
#recorderDialog input[type=text],#recorderDialog select{background:var(--field,#12141a);color:inherit;border:1px solid var(--line,#3a3f4b);border-radius:6px;padding:6px 8px}
#recorderDialog input.t{width:6.5em}
#recorderDialog button{cursor:pointer}
#recorderDialog button:disabled{opacity:.45;cursor:default}
#recorderDialog .rc-clock{font-size:2rem;font-variant-numeric:tabular-nums;min-width:5.5em}
#recorderDialog .rc-state{font-weight:600}
#recorderDialog .rc-state.rec{color:#ff5a5a}
#recorderDialog .rc-warn{color:#ffb454}
#recorderDialog .rc-muted{opacity:.75;font-size:.9rem}
#recorderDialog ul.rc-list{list-style:none;margin:0;padding:0;display:grid;gap:4px;max-height:210px;overflow:auto}
#recorderDialog ul.rc-list li{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:6px 8px;border:1px solid var(--line,#3a3f4b);border-radius:6px}
#recorderDialog ul.rc-list li.sel{outline:2px solid var(--accent,#4c9aff)}
#recorderDialog .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
#recorderDialog progress{width:160px;height:12px}
#recorderDialog .chip{padding:2px 8px;border-radius:12px;border:1px solid var(--line,#3a3f4b);background:transparent;color:inherit}
#recorderDialog .panel{display:none}
#recorderDialog .panel.on{display:block}
`;

function html(): string {
  return `
<div class="rc-head"><h2>${esc(L('rec.title', 'Recorder and files'))}</h2><button type="button" class="plain" data-act="recorder-close">${esc(L('rec.close', 'Close'))}</button></div>
<div class="rc-body">
 <section id="rcRecord">
  <h3>${esc(L('rec.record', 'Record'))}</h3>
  <div class="row">
   <label><input type="radio" name="rcMode" value="video" checked> ${esc(L('rec.modeVideo', 'Picture and sound'))}</label>
   <label><input type="radio" name="rcMode" value="audio"> ${esc(L('rec.modeAudio', 'Sound only (for sermons)'))}</label>
  </div>
  <div class="row" id="rcSourceRow">
   <span>${esc(L('rec.source', 'Which picture?'))}</span>
   <label><input type="radio" name="rcSource" value="stream" checked> ${esc(L('rec.sourceStream', 'What viewers see online'))}</label>
   <label><input type="radio" name="rcSource" value="projector"> ${esc(L('rec.sourceProjector', 'What the church screen shows'))}</label>
  </div>
  <div class="row">
   <label>${esc(L('rec.quality', 'Quality'))}
    <select id="rcQuality"><option value="low">${esc(L('rec.qLow', 'Low (small files, light on the computer)'))}</option><option value="normal" selected>${esc(L('rec.qNormal', 'Normal'))}</option><option value="high">${esc(L('rec.qHigh', 'High (big files)'))}</option></select></label>
   <label>${esc(L('rec.name', 'Name (optional)'))} <input type="text" id="rcTitle" maxlength="60" placeholder="${esc(L('rec.namePh', 'Sunday service'))}"></label>
  </div>
  <div class="rc-muted" id="rcCpu"></div>
  <div class="row">
   <span class="rc-clock" id="rcClock">0:00</span><span class="rc-state" id="rcState"></span>
   <button type="button" id="rcStart" data-act="rec-start">${esc(L('rec.start', 'Start recording'))}</button>
   <button type="button" id="rcPause" data-act="rec-pause">${esc(L('rec.pause', 'Pause'))}</button>
   <button type="button" id="rcResume" data-act="rec-resume">${esc(L('rec.resume', 'Resume'))}</button>
   <button type="button" id="rcMark" data-act="rec-mark">${esc(L('rec.mark', 'Mark this moment'))}</button>
   <button type="button" id="rcStop" data-act="rec-stop">${esc(L('rec.stop', 'Stop and save'))}</button>
  </div>
  <div class="rc-muted" id="rcMsg" role="status"></div>
  <div class="rc-muted" id="rcDisk"></div>
 </section>

 <section id="rcFiles">
  <h3>${esc(L('rec.files', 'Recordings'))} <button type="button" class="plain small" data-act="rec-choose-file">${esc(L('rec.chooseFile', 'Choose another file…'))}</button> <button type="button" class="plain small" data-act="rec-open-folder">${esc(L('rec.openFolder', 'Show folder'))}</button></h3>
  <ul class="rc-list" id="rcList"></ul>
 </section>

 <section id="rcMake">
  <h3>${esc(L('rec.make', 'Make a file'))}</h3>
  <div class="rc-muted" id="rcChosen"></div>
  <div class="row"><label>${esc(L('rec.action', 'What do you want?'))}
   <select id="rcAction">
    <option value="preset">${esc(L('rec.aPreset', 'Share it (WhatsApp, YouTube, Reels, MP3)'))}</option>
    <option value="clip">${esc(L('rec.aClip', 'Short clip with captions'))}</option>
    <option value="trim">${esc(L('rec.aTrim', 'Cut a part out'))}</option>
    <option value="join">${esc(L('rec.aJoin', 'Join videos (intro, outro)'))}</option>
    <option value="soon">${esc(L('rec.aSoon', '“Starting soon” countdown video'))}</option>
   </select></label></div>

  <div class="panel on" data-panel="preset">
   <div class="row"><label>${esc(L('rec.format', 'Format'))}
    <select id="rcPreset"><option value="whatsapp">${esc(L('rec.fWhatsapp', 'WhatsApp (small, about 14 MB at most)'))}</option><option value="youtube">${esc(L('rec.fYoutube', 'YouTube / Facebook (best quality)'))}</option><option value="vertical">${esc(L('rec.fVertical', 'Reels / Shorts (vertical)'))}</option><option value="mp3">${esc(L('rec.fMp3', 'MP3 sound only'))}</option></select></label>
    <label id="rcVertRow">${esc(L('rec.vert', 'Vertical:'))} <select id="rcVert"><option value="fit">${esc(L('rec.vFit', 'Whole picture on a soft background'))}</option><option value="crop">${esc(L('rec.vCrop', 'Fill the screen (cut the sides)'))}</option></select></label></div>
   <div class="row"><label><input type="checkbox" id="rcNorm"> ${esc(L('rec.norm', 'Even out the volume'))}</label><label><input type="checkbox" id="rcDenoise"> ${esc(L('rec.denoise', 'Reduce hiss and hum'))}</label><label><input type="checkbox" id="rcSilence"> ${esc(L('rec.silence', 'Cut silence at the start and end'))}</label></div>
  </div>

  <div class="panel" data-panel="clip">
   <div class="row"><label><input type="radio" name="rcClipFmt" value="vertical" checked> ${esc(L('rec.clipV', 'Vertical (Reels, Shorts, Status)'))}</label><label><input type="radio" name="rcClipFmt" value="horizontal"> ${esc(L('rec.clipH', 'Normal (wide)'))}</label></div>
   <div class="row"><button type="button" class="plain small" data-act="rec-pick-captions">${esc(L('rec.captions', 'Choose captions file (.srt or .txt)…'))}</button><span class="rc-muted" id="rcCapName"></span></div>
   <div class="rc-muted">${esc(L('rec.capHelp', 'An .srt file uses the times of the whole recording. A plain .txt is spread over the clip.'))}</div>
  </div>

  <div class="panel" data-panel="trim">
   <div class="row"><label><input type="checkbox" id="rcExact" checked> ${esc(L('rec.exact', 'Exact cut (slower). Untick for an instant cut that may start a second early.'))}</label></div>
  </div>

  <div class="panel" data-panel="join">
   <div class="row"><button type="button" class="plain small" data-act="rec-join-add">${esc(L('rec.joinAdd', 'Add videos or pictures…'))}</button><button type="button" class="plain small" data-act="rec-join-clear">${esc(L('rec.joinClear', 'Clear'))}</button></div>
   <ul class="rc-list" id="rcJoinList"></ul>
   <div class="rc-muted">${esc(L('rec.joinHelp', 'Put the intro first and the outro last. Pictures show for 5 seconds. Add the chosen recording from the list above with “Add this recording”.'))}</div>
   <div class="row"><button type="button" class="plain small" data-act="rec-join-current">${esc(L('rec.joinCurrent', 'Add this recording'))}</button></div>
  </div>

  <div class="panel" data-panel="soon">
   <div class="row"><label>${esc(L('rec.minutes', 'Minutes'))} <input type="text" class="t" id="rcMinutes" value="10"></label><label>${esc(L('rec.soonTitle', 'Words above the countdown'))} <input type="text" id="rcSoonTitle" maxlength="80" value="${esc(L('rec.soonDefault', 'Service starts in'))}"></label></div>
   <div class="row"><button type="button" class="plain small" data-act="rec-pick-bg">${esc(L('rec.bg', 'Background picture or video…'))}</button><span class="rc-muted" id="rcBgName"></span><button type="button" class="plain small" data-act="rec-pick-music">${esc(L('rec.music', 'Music…'))}</button><span class="rc-muted" id="rcMusicName"></span></div>
   <div class="rc-muted">${esc(L('rec.soonHelp', 'The video is as long as the countdown. Put it in your media folder and add it as a source in a scene.'))}</div>
  </div>

  <div class="row" id="rcTimes"><label>${esc(L('rec.from', 'From'))} <input type="text" class="t" id="rcFrom" placeholder="0:00"></label><label>${esc(L('rec.to', 'To'))} <input type="text" class="t" id="rcTo" placeholder="${esc(L('rec.toPh', 'end'))}"></label><span id="rcMarks"></span></div>
  <div class="row"><button type="button" id="rcGo" data-act="rec-go">${esc(L('rec.go', 'Make the file'))}</button></div>
  <ul class="rc-list" id="rcJobs"></ul>
 </section>

 <section id="rcSettings">
  <h3>${esc(L('rec.settings', 'Folders and programs'))}</h3>
  <div class="row"><span class="nm" id="rcDirRec"></span><button type="button" class="plain small" data-act="rec-pick-recdir">${esc(L('rec.change', 'Change…'))}</button></div>
  <div class="row"><span class="nm" id="rcDirMedia"></span><button type="button" class="plain small" data-act="rec-pick-mediadir">${esc(L('rec.mediaDirPick', 'Choose media folder…'))}</button><button type="button" class="plain small" data-act="rec-forget-mediadir">${esc(L('rec.forget', 'Stop watching'))}</button></div>
  <div class="rc-muted">${esc(L('rec.mediaHelp', 'New pictures, videos and sounds that appear in the media folder show up in the Media library by themselves.'))}</div>
  <div class="row"><span class="nm" id="rcEdImg"></span><button type="button" class="plain small" data-act="rec-pick-edimg">${esc(L('rec.change', 'Change…'))}</button><button type="button" class="plain small" data-act="rec-forget-edimg">${esc(L('rec.forget2', 'Forget'))}</button></div>
  <div class="row"><span class="nm" id="rcEdVid"></span><button type="button" class="plain small" data-act="rec-pick-edvid">${esc(L('rec.change', 'Change…'))}</button><button type="button" class="plain small" data-act="rec-forget-edvid">${esc(L('rec.forget2', 'Forget'))}</button></div>
  <div class="rc-muted">${esc(L('rec.edHelp', 'Right-click a picture or video source and choose “Edit in…”. The studio only opens your program; it does not include one.'))}</div>
 </section>
</div>`;
}

// ------------------------------------------------------------------------------------------------ rendering

function radio(name: string): string {
  return (dlg.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? '') as string;
}

function renderStatus(): void {
  if (!built || !status) return;
  const s = status;
  const active = s.state === 'starting' || s.state === 'recording' || s.state === 'paused' || s.state === 'finishing';
  q('rcClock').textContent = clock(s.elapsedMs / 1000);
  const label: Record<string, string> = {
    idle: L('rec.sIdle', 'Not recording'), starting: L('rec.sStarting', 'Starting…'), recording: L('rec.sRec', 'Recording'),
    paused: L('rec.sPaused', 'Paused'), finishing: L('rec.sFinishing', 'Saving…'), error: L('rec.sError', 'Problem'),
  };
  const st = q('rcState');
  st.textContent = label[s.state] ?? s.state;
  st.className = `rc-state${s.state === 'recording' ? ' rec' : ''}`;
  q('rcStart').toggleAttribute('disabled', active);
  q<HTMLButtonElement>('rcPause').disabled = !(s.state === 'recording' || s.state === 'starting');
  q<HTMLButtonElement>('rcResume').disabled = s.state !== 'paused';
  q<HTMLButtonElement>('rcMark').disabled = s.state !== 'recording';
  q<HTMLButtonElement>('rcStop').disabled = !(s.state === 'recording' || s.state === 'paused' || s.state === 'starting');
  dlg.querySelectorAll<HTMLInputElement>('input[name="rcMode"],input[name="rcSource"]').forEach((i) => (i.disabled = active));
  q<HTMLSelectElement>('rcQuality').disabled = active;
  q<HTMLInputElement>('rcTitle').disabled = active;
  q('rcSourceRow').style.display = radio('rcMode') === 'audio' ? 'none' : '';
  q('rcCpu').textContent = s.cpuNote;
  q('rcMsg').textContent = s.message ?? '';
  q('rcMsg').className = `rc-muted${s.state === 'error' ? ' rc-warn' : ''}`;
  const disk = q('rcDisk');
  disk.textContent = `${L('rec.free', 'Free space')}: ${gb(s.freeBytes)}${s.marks.length ? ` · ${L('rec.marks', 'Marks')}: ${s.marks.map((m) => clock(m)).join(', ')}` : ''}`;
  disk.className = `rc-muted${s.lowDisk ? ' rc-warn' : ''}`;
}

function renderList(): void {
  if (!built) return;
  const list = q('rcList');
  if (recordings.length === 0) {
    list.innerHTML = `<li><span class="nm rc-muted">${esc(L('rec.none', 'No recordings yet.'))}</span></li>`;
    return;
  }
  list.innerHTML = recordings
    .map((r, i) => {
      const kind = r.kind === 'audio' ? L('rec.kAudio', 'sound') : L('rec.kVideo', 'video');
      const rec = r.recovered ? ` · ${esc(L('rec.recovered', 'saved after a crash'))}` : '';
      return `<li class="${chosen?.path === r.path ? 'sel' : ''}"><span class="nm" title="${esc(r.name)}">${esc(r.name)}<br><span class="rc-muted">${esc(kind)} · ${esc(clock(r.durationSec))} · ${esc(mb(r.sizeBytes))}${rec}</span></span>
        <button type="button" class="small" data-act="rec-use" data-i="${i}">${esc(L('rec.use', 'Use'))}</button><button type="button" class="plain small" data-act="rec-reveal" data-i="${i}">${esc(L('rec.reveal', 'Show in folder'))}</button></li>`;
    })
    .join('');
}

function renderChosen(): void {
  if (!built) return;
  q('rcChosen').textContent = chosen ? `${L('rec.chosen', 'Chosen')}: ${chosen.name}${chosen.durationSec ? ` (${clock(chosen.durationSec)})` : ''}` : L('rec.chooseFirst', 'Choose a recording above, or “Choose another file…”.');
  const marks = q('rcMarks');
  marks.innerHTML = (chosen?.marks ?? []).map((m, i) => `<button type="button" class="chip" data-act="rec-mark-use" data-i="${i}" title="${esc(L('rec.markHelp', 'Use as start; the next mark becomes the end'))}">${esc(clock(m))}</button>`).join(' ');
  const action = (q<HTMLSelectElement>('rcAction').value as string) || 'preset';
  dlg.querySelectorAll<HTMLElement>('.panel').forEach((p) => p.classList.toggle('on', p.dataset.panel === action));
  q('rcTimes').style.display = action === 'preset' || action === 'trim' || action === 'clip' ? '' : 'none';
  q('rcVertRow').style.display = q<HTMLSelectElement>('rcPreset').value === 'vertical' ? '' : 'none';
  q('rcCapName').textContent = extraFiles.captions ? extraFiles.captions.split(/[\\/]/).pop() ?? '' : '';
  q('rcBgName').textContent = extraFiles.background ? extraFiles.background.split(/[\\/]/).pop() ?? '' : '';
  q('rcMusicName').textContent = extraFiles.music ? extraFiles.music.split(/[\\/]/).pop() ?? '' : '';
  q('rcJoinList').innerHTML = extraFiles.join.map((j, i) => `<li><span class="nm">${i + 1}. ${esc(j.name)}</span><button type="button" class="plain small" data-act="rec-join-up" data-i="${i}">↑</button><button type="button" class="plain small" data-act="rec-join-remove" data-i="${i}">✕</button></li>`).join('');
}

function renderJobs(): void {
  if (!built) return;
  const list = q('rcJobs');
  const items = [...jobs.values()].slice(-6).reverse();
  list.innerHTML = items
    .map((j) => {
      const running = j.state === 'running' || j.state === 'queued';
      const tail =
        j.state === 'done'
          ? `<span>✔ ${esc(j.outputName ?? '')}</span><button type="button" class="plain small" data-act="rec-job-reveal" data-id="${esc(j.id)}">${esc(L('rec.reveal', 'Show in folder'))}</button>`
          : j.state === 'error'
            ? `<span class="rc-warn">${esc(j.error ?? L('rec.failed', 'Could not finish'))}</span>`
            : j.state === 'cancelled'
              ? `<span class="rc-muted">${esc(L('rec.cancelled', 'Cancelled'))}</span>`
              : `<progress max="100" value="${j.percent}"></progress><span class="rc-muted">${j.percent}% · ${esc(j.step)}</span><button type="button" class="plain small" data-act="rec-job-cancel" data-id="${esc(j.id)}">${esc(L('rec.cancel', 'Cancel'))}</button>`;
      return `<li data-running="${running}"><span class="nm" title="${esc(j.label)}">${esc(j.label)}</span>${tail}</li>`;
    })
    .join('');
}

function renderPrefs(): void {
  if (!built || !prefs) return;
  q('rcDirRec').textContent = `${L('rec.dirRec', 'Recordings go to')}: ${prefs.recordingsDir}`;
  q('rcDirMedia').textContent = `${L('rec.dirMedia', 'Media folder watched')}: ${prefs.mediaDir ?? L('rec.nothing', 'none')}`;
  q('rcEdImg').textContent = `${L('rec.edImg', 'Program for pictures')}: ${prefs.editors.image ?? L('rec.nothing', 'none')}`;
  q('rcEdVid').textContent = `${L('rec.edVid', 'Program for videos')}: ${prefs.editors.video ?? L('rec.nothing', 'none')}`;
}

// ------------------------------------------------------------------------------------------------ actions

async function refreshList(): Promise<void> {
  const r = await api.listRecordings();
  if (r.ok) recordings = r.value;
  renderList();
}
async function refreshPrefs(): Promise<void> {
  prefs = await api.getRecPrefs();
  const d = prefs.defaults;
  dlg.querySelector<HTMLInputElement>(`input[name="rcMode"][value="${d.mode}"]`)!.checked = true;
  dlg.querySelector<HTMLInputElement>(`input[name="rcSource"][value="${d.source}"]`)!.checked = true;
  q<HTMLSelectElement>('rcQuality').value = d.quality;
  renderPrefs();
}

function fail(error: string): void {
  note(error);
}

/** The time boxes as seconds: from (default 0), to (default none). null = a box holds something that is not a time. */
function readTimes(): { start: number | null; end: number | null } | null {
  const f = q<HTMLInputElement>('rcFrom').value;
  const t2 = q<HTMLInputElement>('rcTo').value;
  const start = f.trim() === '' ? 0 : parseTime(f);
  const end = t2.trim() === '' ? null : parseTime(t2);
  if (start === null || (t2.trim() !== '' && end === null)) return null;
  return { start, end };
}

async function pick(kind: 'image' | 'video' | 'audio' | 'any', multiple: boolean): Promise<{ url: string; name: string; kind: string }[]> {
  const r = await pickFiles(kind, multiple);
  if (r.previewOnly && r.files.length > 0) {
    fail(L('rec.needReal', 'This file cannot be used here. Use “Choose file” from the Media library once the file window is available.'));
    return [];
  }
  return r.files.map((f) => ({ url: f.url, name: f.name, kind: f.kind }));
}

function request(): ExportRequest | string {
  const action = q<HTMLSelectElement>('rcAction').value;
  const times = readTimes();
  if (action === 'soon') {
    const minutes = parseTime(q<HTMLInputElement>('rcMinutes').value);
    if (minutes === null || minutes < 1 || minutes > 120) return L('rec.minutesBad', 'Type a number of minutes from 1 to 120.');
    return { kind: 'startingSoon', minutes, title: q<HTMLInputElement>('rcSoonTitle').value, background: extraFiles.background ?? undefined, music: extraFiles.music ?? undefined };
  }
  if (action === 'join') {
    if (extraFiles.join.length < 2) return L('rec.joinTwo', 'Add at least two files to join.');
    return { kind: 'join', items: extraFiles.join.map((j) => ({ path: j.path })) };
  }
  if (!chosen) return L('rec.chooseFirst', 'Choose a recording above, or “Choose another file…”.');
  if (!times) return L('rec.timeBad', 'The times must look like 1:30 or 90.');
  const vertical = { mode: q<HTMLSelectElement>('rcVert').value === 'crop' ? ('crop' as const) : ('fit' as const) };
  const cleanup = { normalize: q<HTMLInputElement>('rcNorm').checked, denoise: q<HTMLInputElement>('rcDenoise').checked, trimSilence: q<HTMLInputElement>('rcSilence').checked };
  if (action === 'preset') {
    const preset = q<HTMLSelectElement>('rcPreset').value as 'whatsapp' | 'youtube' | 'vertical' | 'mp3';
    if (preset !== 'mp3' && chosen.kind === 'audio') return L('rec.needVideo', 'This is a sound file. Choose MP3.');
    return { kind: 'preset', input: chosen.path, preset, start: times.start || undefined, end: times.end ?? undefined, cleanup, vertical };
  }
  if (chosen.kind === 'audio' && action !== 'trim') return L('rec.needVideo2', 'This needs a video.');
  if (times.end === null) return L('rec.needEnd', 'Type where it ends in “To”.');
  if (action === 'trim') return { kind: 'trim', input: chosen.path, start: times.start ?? 0, end: times.end, accurate: q<HTMLInputElement>('rcExact').checked };
  const format = radio('rcClipFmt') === 'horizontal' ? 'horizontal' : 'vertical';
  return { kind: 'clip', input: chosen.path, start: times.start ?? 0, end: times.end, format, vertical, captionsPath: extraFiles.captions ?? undefined, cleanup: { normalize: cleanup.normalize, denoise: cleanup.denoise } };
}

function chooseRecording(i: number): void {
  const r = recordings[i];
  if (!r) return;
  chosen = { path: r.path, name: r.name, kind: r.kind, durationSec: r.durationSec, marks: r.marks };
  renderList();
  renderChosen();
}

/** Opens a picture or video in the program chosen in Settings (for the source right-click menu). */
export async function editInProgram(urlOrPath: string): Promise<void> {
  const r = await api.openInEditor(urlOrPath);
  if (!r.ok) fail(r.error);
  else note(L('rec.opened', 'Opened in {program}. Save the file there and the studio shows the change.', { program: r.value.program }));
}

function wire(): void {
  registerActs({
    'recorder-open': async () => {
      ensure();
      if (!dlg.open) dlg.showModal();
      status = await api.recStatus();
      renderStatus();
      await Promise.all([refreshPrefs(), refreshList()]);
      renderChosen();
    },
    'recorder-close': () => dlg?.close(),
    'rec-start': async () => {
      const r = await api.recStart({ mode: radio('rcMode') === 'audio' ? 'audio' : 'video', source: radio('rcSource') === 'projector' ? 'projector' : 'stream', quality: q<HTMLSelectElement>('rcQuality').value as 'low' | 'normal' | 'high', title: q<HTMLInputElement>('rcTitle').value });
      if (!r.ok) fail(r.error);
    },
    'rec-pause': async () => { const r = await api.recPause(); if (!r.ok) fail(r.error); },
    'rec-resume': async () => { const r = await api.recResume(); if (!r.ok) fail(r.error); },
    'rec-mark': async () => { const r = await api.recMark(); if (!r.ok) fail(r.error); },
    'rec-stop': async () => { const r = await api.recStop(); if (!r.ok) fail(r.error); await refreshList(); },
    'rec-use': (el) => chooseRecording(Number(el.dataset.i)),
    'rec-reveal': (el) => void api.revealFile(recordings[Number(el.dataset.i)]?.path ?? ''),
    'rec-open-folder': () => void api.revealFile(recordings[0]?.path ?? ''),
    'rec-choose-file': async () => {
      const files = await pick('any', false);
      const f = files.find((x) => x.kind === 'video' || x.kind === 'audio');
      if (!f) return;
      chosen = { path: f.url, name: f.name, kind: f.kind === 'audio' ? 'audio' : 'video', durationSec: null, marks: [] };
      renderList();
      renderChosen();
    },
    'rec-mark-use': (el) => {
      const i = Number(el.dataset.i);
      const marks = chosen?.marks ?? [];
      q<HTMLInputElement>('rcFrom').value = clock(marks[i] ?? 0);
      q<HTMLInputElement>('rcTo').value = marks[i + 1] !== undefined ? clock(marks[i + 1]) : clock((marks[i] ?? 0) + 30);
    },
    'rec-pick-captions': async () => {
      // A captions file is a text file: the media file window does not list those, so use the browser's file input.
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.srt,.txt';
      input.onchange = () => {
        const f = input.files?.[0] as (File & { path?: string }) | undefined;
        const path = f && typeof f.path === 'string' ? f.path : '';
        if (!path) return fail(L('rec.capPath', 'This computer would not give the file location. Put the captions file next to the recording and try again.'));
        extraFiles.captions = path;
        renderChosen();
      };
      input.click();
    },
    'rec-pick-bg': async () => {
      const f = (await pick('any', false)).find((x) => x.kind === 'image' || x.kind === 'video');
      if (f) { extraFiles.background = f.url; renderChosen(); }
    },
    'rec-pick-music': async () => {
      const f = (await pick('audio', false))[0];
      if (f) { extraFiles.music = f.url; renderChosen(); }
    },
    'rec-join-add': async () => {
      const fs = (await pick('any', true)).filter((x) => x.kind === 'video' || x.kind === 'image');
      extraFiles.join.push(...fs.map((f) => ({ path: f.url, name: f.name })));
      renderChosen();
    },
    'rec-join-current': () => {
      if (chosen && chosen.kind === 'video') extraFiles.join.push({ path: chosen.path, name: chosen.name });
      renderChosen();
    },
    'rec-join-clear': () => { extraFiles.join = []; renderChosen(); },
    'rec-join-remove': (el) => { extraFiles.join.splice(Number(el.dataset.i), 1); renderChosen(); },
    'rec-join-up': (el) => {
      const i = Number(el.dataset.i);
      if (i > 0) [extraFiles.join[i - 1], extraFiles.join[i]] = [extraFiles.join[i], extraFiles.join[i - 1]];
      renderChosen();
    },
    'rec-go': async () => {
      const req = request();
      if (typeof req === 'string') return fail(req);
      const r = await api.exportFile(req);
      if (!r.ok) fail(r.error);
    },
    'rec-job-cancel': (el) => void api.cancelExport(el.dataset.id ?? ''),
    'rec-job-reveal': (el) => void api.revealFile(jobs.get(el.dataset.id ?? '')?.outputPath ?? ''),
    'rec-pick-recdir': async () => { const r = await api.pickFolder('recordings'); if (!r.ok && !/No folder/.test(r.error)) fail(r.error); await refreshPrefs(); await refreshList(); },
    'rec-pick-mediadir': async () => { const r = await api.pickFolder('media'); if (!r.ok && !/No folder/.test(r.error)) fail(r.error); await refreshPrefs(); },
    'rec-forget-mediadir': async () => { prefs = await api.setRecPrefs({ mediaDir: null }); renderPrefs(); },
    'rec-pick-edimg': async () => { const r = await api.pickEditorProgram('image'); if (!r.ok && !/No program/.test(r.error)) fail(r.error); await refreshPrefs(); },
    'rec-pick-edvid': async () => { const r = await api.pickEditorProgram('video'); if (!r.ok && !/No program/.test(r.error)) fail(r.error); await refreshPrefs(); },
    'rec-forget-edimg': async () => { prefs = await api.setRecPrefs({ editors: { image: null } }); renderPrefs(); },
    'rec-forget-edvid': async () => { prefs = await api.setRecPrefs({ editors: { video: null } }); renderPrefs(); },
    'edit-in-program': (el) => editInProgram(el.dataset.url ?? el.dataset.path ?? ''),
  });
}

function ensure(): void {
  if (built) return;
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.append(style);
  dlg = document.createElement('dialog');
  dlg.id = 'recorderDialog';
  dlg.innerHTML = html();
  document.body.append(dlg);
  built = true;
  const rerender = (): void => { renderStatus(); renderChosen(); };
  dlg.addEventListener('change', rerender);
  q('rcAction').addEventListener('change', renderChosen);
  renderStatus();
  renderList();
  renderChosen();
  renderJobs();
}

/** Called once at start-up: listens for events (also while the dialog is closed, so progress and new files are never missed). */
export function initRecorder(): void {
  wire();
  api.onRecStatus((s) => {
    const was = status?.state;
    status = s;
    renderStatus();
    if (built && was && was !== 'idle' && s.state === 'idle') void refreshList();
  });
  api.onExportProgress((p) => {
    jobs.set(p.id, p);
    renderJobs();
    if (p.state === 'done') note(L('rec.exportDone', 'Ready: {name}', { name: p.outputName ?? '' }));
    else if (p.state === 'error') note(`${p.label}: ${p.error ?? ''}`);
  });
  api.onMediaAdded((m: WatchedMedia) => {
    document.dispatchEvent(new CustomEvent(m.updated ? 'studio:media-updated' : 'studio:media-added', { detail: { url: m.url, path: m.path, name: m.name, kind: m.kind, version: m.version } }));
    if (!m.updated) note(L('rec.newMedia', 'New file in the media folder: {name}', { name: m.name }), 4000);
  });
}
