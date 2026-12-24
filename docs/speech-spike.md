# Speech spike: spoken-verse suggestions (Phase 2, step 1)

Author: Claude 4. Status: **research only, nothing built.** Waiting for the user's "go" (see "Decisions needed").

Goal: the preacher says "John chapter three verse sixteen" or "Yohana sura ya tatu mstari wa kumi na sita". The operator sees a suggestion button and accepts it. **Nothing ever goes live by itself.** Offline only. No audio or sermon text is ever written to disk.

## 0. How reliable is this document

I had no microphone, no Windows PC and no model downloads in the sandbox, so **no engine was run**. What is solid and what is not:

| Item | Source |
|---|---|
| Vosk small English model = 40 MB, ~300 MB RAM, Apache-2.0, small models accept a runtime word list | alphacephei.com/vosk/models (checked today) |
| Whisper code and weights are MIT | openai/whisper README (checked today) |
| Whisper accuracy is much worse on Swahili than English, and falls fast on tiny/base | Whisper paper, FLEURS tables (exact Swahili numbers not re-verified here; treat as "far worse than English") |
| whisper.cpp file sizes, RAM, speed on old CPUs | my recollection of the whisper.cpp README. **Marked "approx". Must be measured on the church PC** (section 8) |
| No official Vosk Swahili model | not found on the model list; confirm once more on alphacephei.com/vosk/models before the decision |
| `parseCitation` behaviour | **run today** against the merged `state/verseParser.ts` (section 4) |

## 1. What the task really needs

We do not need a transcript. We need to catch one very small phrase shape: *book name + number words*, in two languages, from a live room microphone, on an old PC that is already running two video encoders. A wrong suggestion costs the operator one glance. A missed one costs nothing (they type it as today). So: **favour low CPU, bias toward the phrase, and accept misses.**

## 2. Candidates

| | Vosk (Kaldi) | whisper.cpp | sherpa-onnx | Others |
|---|---|---|---|---|
| English model download | small-en-us 40 MB (verified) | tiny ~75 MB, base ~142 MB, small ~466 MB; quantised q5_1 about 31 / 57 / 181 MB (approx) | streaming zipformer English ~20-70 MB | Moonshine: English only, small |
| Kiswahili model | **none official** (not on list) | **same multilingual file** as English. Nothing extra to download | no ready Swahili model that I could verify | MMS covers Swahili but weights are non-commercial licence and 1B params: excluded |
| Total for both languages | impossible without training our own | **one file, 57-181 MB** | English only | |
| CPU on an old PC | very low, streams in real time | bursty: only while someone speaks. base-q5 on 2 threads is probably ~0.3-0.8x real time on a Core i3, worse on Pentium/Celeron (approx, measure) | low | |
| English accuracy (live, accented, echoey hall) | weak: small model trained on clean US read speech. A grammar limited to book names and numbers helps a lot | good even for tiny/base; robust to Kenyan accent | good | |
| Kiswahili accuracy | n/a | **the weak point.** Tiny/base are poor on free Swahili; small is much better; medium is too heavy. Helped a lot by our narrow task, an initial prompt, and our tolerant parser | n/a | Community Swahili fine-tunes of Whisper exist (Common Voice is CC0) and can be converted to ggml. A later upgrade, licence checked per model |
| Licence | Apache-2.0 (models mostly Apache-2.0) | MIT (code and weights) | Apache-2.0 | |
| Electron bundling | the Node binding uses ffi, which has repeatedly broken on new Node/Electron (we are on Electron 33). WASM version is slow and has no Swahili | **ship `whisper-server.exe` as a child process**, the same pattern as the bundled ffmpeg. No native Node addon, no rebuild | official N-API addon with prebuilt binaries (no rebuild) | |
| Latency | ~0.3 s, streaming partials | not streaming. Rolling window, ~2-4 s after the last word (approx) | ~0.3 s | |

Excluded: browser Web Speech API and any cloud API (sends audio out), Windows built-in speech (online, no offline Swahili), Parakeet/Canary (English or European, large), MMS (licence, size).

### Why not Vosk, even though it is lighter
It would be the best English-only choice, but it has **no Kiswahili**, and the whole point is the two languages. Running Vosk for English plus something else for Swahili doubles the moving parts on a PC that is already tight. Vosk's grammar mode is attractive; we get most of that benefit from Whisper's prompt plus our own parser.

### Why not sherpa-onnx
Good engine and a reasonable second choice (N-API, Apache-2.0, hotwords). But it brings no Kiswahili model that I could verify, so it does not remove the problem. Revisit if a Swahili streaming model appears.

## 3. Recommendation

**whisper.cpp, run as a bundled `whisper-server.exe` child process on 127.0.0.1, with the multilingual `ggml-base-q5_1` model as default and `ggml-small-q5_1` as an optional upgrade for PCs with 8 GB RAM and a faster CPU.** One model covers both languages, MIT licence, no Node native addon.

Honest risks:
1. **Kiswahili accuracy at base size will be mediocre.** Mitigation: prompt bias, tolerant parser, operator sees what was heard. If the field test shows base is too weak, small-q5 or a Swahili fine-tune is the next step, not a different engine.
2. **Old CPUs.** Cheap Pentium/Celeron machines before ~2021 often have no AVX. The whisper.cpp Windows build must be one that runs without it. Check on the real PC before anything else (section 8, test 1).
3. **CPU competition with the encoders.** See section 6.

## 4. Text to reference: use the engine's parser

`findCitations` / `parseCitation` in `state/verseParser.ts` (no new parser). Results of a probe run today:

| Heard text | Result | Confidence |
|---|---|---|
| John chapter three verse sixteen | John 3:16 | 0.91 |
| Yohana sura ya tatu mstari wa kumi na sita | John 3:16 | 0.91 |
| Warumi sura ya nane mstari wa ishirini na tisa | Romans 8:29 | 0.91 |
| John 3:16 (Whisper often writes digits) | John 3:16 | 0.97 |
| john three sixteen / yohana tatu kumi na sita | John 3:16 | 0.79 |
| First Corinthians thirteen verse four to seven | 1 Corinthians 13:4-7 | 0.91 |
| turn with me to Romans eight | Romans 8 (chapter only) | 0.84 |
| thank you for watching (a typical Whisper hallucination) | none | |
| **John chapter three and verse sixteen** | **John 3 (verse lost)** | 0.91 |

Finding: the last row is a real gap, because preachers say "and verse". The parser is not mine to edit (`state/` belongs to Claude 1). I will add a line to REQUESTS.md. Meanwhile step 2 can work around it by removing filler words ("and", "na", "ile") before calling the parser; the workaround lives in my own service and is covered by a test.

Rules applied on top of the parser (all in my service, all unit-tested):
- Run it over a **rolling text window** of the current utterance (last ~15 s), because the book and the number may arrive in different chunks.
- Accept only `isValidRef(ref)` and confidence >= 0.6 (adjustable).
- A chapter-only result (Romans 8) is offered, labelled as a chapter. If the verse arrives within the window, the suggestion upgrades in place instead of creating a second button.
- Same reference is not suggested again for 60 s after accept or dismiss. A suggestion expires after 30 s. At most 3 pending; a newer one pushes out the oldest.
- Language is taken from `ParsedCitation.language`, so the button label is shown in the language the preacher used (`formatRef(ref, lang)`).

## 5. Design

```
 mixer input (dshow device, already open in the feeder ffmpeg)
        |
        | asplit BEFORE volume@mix (so a muted stream still hears the preacher)
        v
 extra ffmpeg output: s16le, 16 kHz, mono  --> 127.0.0.1:<tapPort> (UDP)
        |
 main process: speechTap.ts (dgram socket, in-memory ring buffer, ~20 s, never written)
        |
 vad.ts: simple energy gate + hang time, makes "utterances" (max 10 s)
        |  only while speech is present, one job at a time, never queued
        v
 whisperServer.ts: POST WAV (in memory) -> whisper-server child on 127.0.0.1
        |  text, kept in RAM only
        v
 citationWindow.ts: filler removal -> findCitations -> rules in section 4
        v
 suggestions.ts: dedupe, expiry, upgrade -> push to operator only
```

### 5.1 Where audio is captured
**Same device as the mixer, by construction.** The feeder ffmpeg already opens the dshow device (`mediaFeed.ts`, `-f dshow ... -i audio=<name>`). I add one more output from the same input. No second open of the device (legacy DirectShow capture can refuse a second open), no `getUserMedia` permission prompt, no renderer involved.

Risks and how they are handled:
- **If the tap output fails, ffmpeg dies and the stream audio dies with it.** Mitigation: the main process **always binds the tap UDP socket before the feeder starts** (it just discards data when listening is off), so ffmpeg never sends to a closed port (on Windows that can give a connection-reset error). If the tap is ever the cause of a feeder exit, the feeder restarts once without the tap, and speech shows "unavailable". Stream first.
- No audio device (silent `anullsrc` case) means speech shows "No microphone selected" and nothing runs.
- **Fallback B** if the tap proves unreliable: a second small ffmpeg process with its own dshow open of the same device (works on most Windows 10/11 drivers in shared mode, not guaranteed with exclusive-mode or ASIO-only mixers). Both are behind the same `speechTap` interface.
- Change needed in `mediaFeed.ts` (mine): the filter graph and one extra output. I will keep its existing tests green.

### 5.2 Engine and bundling
- `resources/speech/whisper-server.exe` (+ its DLLs): CPU build from whisper.cpp releases, a few MB. **No CUDA/cuBLAS build** (hundreds of MB, useless on these PCs). Binary hash pinned in a manifest.
- Started on demand (not at app start), on `127.0.0.1` and a random free port, `-t 2` threads (or half the cores), language from the setting, below-normal process priority (`os.setPriority`). Stopped when listening is turned off.
- Spawned with `stdio: 'ignore'` so its console output (which can contain transcript text) never reaches our logger or a file. We send 16 kHz mono 16-bit WAV, so no ffmpeg conversion and no temp files. **Step 2 must verify with a file-watch test that the server writes nothing to disk during a run.**
- Prompt: a short example string built from `BIBLE_BOOKS` names in both languages ("John chapter 3 verse 16. Yohana sura ya tatu mstari wa kumi na sita.") plus the books of today's service plan if one is loaded. Stays under Whisper's ~224-token limit.
- Language setting: **Auto / English / Kiswahili**, default taken from the church profile. Auto is convenient but short clips detect language badly, so pinning is offered.

### 5.3 Models: where they live and how they get there
- Folder: `userData/speech/models/`. Detected by file name; SHA-256 checked against a small pinned list.
- Offline-only rule: the app never downloads by itself. Models arrive by (a) bundled in the installer, or (b) copied from a USB stick into the folder, or (c) an explicit operator-pressed download button, opt-in, which I recommend **not** building in step 2 (see decisions).
- Model size is a trade-off the operator can see: "Fast (base, 57 MB)" and "Better Kiswahili (small, 181 MB, needs 8 GB RAM)".

### 5.4 How suggestions reach the operator
New IPC, declared the same way as `servicesApi` (types in `app/main/services/speechContract.ts` now; Claude 1 moves them into `shared/ipc.ts`). Proposed REQUESTS.md lines (to be added in step 2, not now):

```
[claude4] app/shared/ipc.ts - add speech channels CH.speechSuggestion ('speech:suggestion', main->operator: SpeechSuggestion|{removeId}), CH.speechStatus ('speech:status', main->operator: SpeechStatus), CH.speechControl ('speech:control', operator->main: setEnabled/setLanguage/setModel/dismiss/accept), types in app/main/services/speechContract.ts - spoken-verse suggestions; same pattern as servicesApi
[claude4] state/verseParser.ts - findCitations drops the verse when the speaker says "chapter three AND verse sixteen" (returns John 3). Please accept "and"/"na" between chapter and verse - preachers say it
[claude2] app/renderer/operator/** - a Suggestions strip (docks/suggest.ts): buttons "John 3:16  (heard: ...)"; Accept = put verse in Preview, Dismiss = remove. Accept must NEVER dispatch a Take Live. A Listen on/off toggle with a visible indicator and the status text
[claude1] app/preload / app/shared - none beyond the above; window.speechApi lives in the operator preload (mine)
```

Payload (what crosses the process boundary):
```ts
interface SpeechSuggestion {
  id: string;
  ref: ScriptureRef;          // from the parser
  label: string;              // "John 3:16" or "Yohana 3:16" (formatRef in the heard language)
  heard: string;              // ONLY the matched phrase, e.g. "John chapter three verse sixteen"
  confidence: number;
  chapterOnly: boolean;
  expiresAt: number;
}
type SpeechStatus =
  | { state: 'off' } | { state: 'no-model' } | { state: 'no-microphone' }
  | { state: 'loading' } | { state: 'listening'; level: number }
  | { state: 'paused-cpu' } | { state: 'error'; code: string };
```
The full transcript is **never** sent to a window: only the matched phrase, in memory, dropped on dismiss or expiry.

### 5.5 "Nothing may go live by itself": enforced in code, not by promise
1. The speech service has **no import** of the state, dispatch, or `sanitizeEvent`. A step-2 test greps the module imports and fails if that changes.
2. There is no IPC channel from speech to the engine. The only thing it can emit is `speech:suggestion`.
3. Accept returns a `ScriptureRef` to the operator window. What the operator does with it (Preview) is the operator code's choice and is specified as Preview only.
4. Listening is **off by default each launch**, has a visible indicator, and one click turns it off. Suggestions do not stack up unseen: they expire.

### 5.6 Privacy
- Audio: UDP loopback into an in-memory ring buffer, overwritten continuously. No file, no `-f segment`, no debug dump.
- Text: in memory, per utterance, dropped after parsing. Not in `log.ts`, not in service log, not in backups, not in crash text. Logs hold only counters and states ("listening", "inference 640 ms", "suggested 1").
- whisper-server stdio ignored (above). The loopback port is closed when listening is off.
- No network use at all by this feature.

## 6. CPU: it must never hurt the stream
The machine already runs the feeder and two x264 encoders. Rules:
- Inference runs **only while the VAD hears speech**; idle cost is the 16 kHz resample only (about 1%).
- One job at a time. If a job is still running when the next window is due, the window is **dropped**, not queued. Latency grows rather than CPU.
- Below-normal priority, 2 threads maximum.
- The stats service already reports CPU once a second. If total CPU stays above ~85% for 10 s, or inference runs slower than real time for 3 jobs in a row, speech goes to `paused-cpu` (status shown, no suggestions) and retries after 60 s. It never asks the user to choose between stream and suggestions.
- Latency target: suggestion visible within about 4 s of the last number word on a mid PC (to be measured, section 8).

## 7. Fallback when no model is installed (or the engine cannot run)
Status = `no-model`. The Suggestions strip shows one calm line: "Spoken suggestions need a speech model. Copy it to the folder shown here, or ask the administrator." plus a button to open the folder. Nothing else changes. Manual typed Bible search stays exactly as today and is the primary path anyway. Same for `no-microphone`, a missing or blocked `whisper-server.exe` (antivirus can quarantine unsigned exes), or a CPU without the needed instructions: the feature disables itself with a status text, never an error dialog, never a crash.

## 8. Acceptance test on the real church PC (1 hour, before step 2 is called finished)
1. **Does it run:** `whisper-server.exe` starts on the PC (no illegal-instruction crash). If not, try the non-AVX build; if that is also too slow, the feature is "off" on that PC.
2. **Speed:** transcribe a 6 s clip with base-q5 and small-q5, note the real-time factor with the stream running. Pass: base-q5 < 1.0x.
3. **Hit rate:** three volunteers (one fluent in Swahili, one with a strong Kenyan English accent) each read 30 scripted phrases (15 English, 15 Kiswahili, in the hall, with the real mixer). Pass: >= 80% give the correct suggestion within 4 s; Kiswahili is reported separately, because it is the likely weak one.
4. **False suggestions:** one full service of music and preaching with listening on: <= 2 wrong suggestions. Hallucinated "thank you for watching" is harmless because the parser returns nothing.
5. **Stream health:** no extra dropped frames or audio glitches compared with listening off.

Volunteer test clips are the only recordings, are made by a dev-only script, are not sermons, and are deleted after the test.

## 9. Step 2 plan (only after "go")
Files in `app/main/services/`: `speechContract.ts`, `speechTap.ts`, `vad.ts`, `whisperServer.ts`, `citationWindow.ts`, `suggestions.ts`, `speech.ts` (orchestrator, a status/CPU guard), wired through `install.ts`. Plus `mediaFeed.ts` tap output, and `window.speechApi` in the operator preload. Tests in `app/test/`: VAD on synthetic audio, ring buffer, filler removal and the "and verse" case, all rows of the table in section 4, dedupe/expiry/upgrade, CPU-guard states, a fake whisper server, the "no import of state/dispatch" test, a "nothing written to disk" test, and tap-failure behaviour. No real audio is needed to run them.

## 10. Decisions needed from the user
1. **Engine:** OK with whisper.cpp (base-q5 default, small-q5 optional)?
2. **Model delivery:** put base-q5 (~57 MB) **inside the installer** (works with no internet in Kiserian, installer grows by ~57 MB), or USB/manual copy only?
3. **Capture:** OK to add the extra output to the feeder (best, same device), with the second-ffmpeg fallback if testing shows problems?
4. **Test PC:** what CPU and RAM does the church PC have? Especially: is it a Pentium/Celeron, and how much RAM? That decides base vs small and whether the feature is realistic on it.
5. Accept that Kiswahili will be less accurate than English at first, and judged only after the test in section 8.
