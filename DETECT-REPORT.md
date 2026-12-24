# DETECT-REPORT: verse detection by voice

## What was broken
1. **The speech engine panel was never started.** Nothing called `initSpeech`, so in this source there was no Listen or Test button for the Whisper engine and nothing received its results. `initVoice()` also looked for `#voiceDock`, which does not exist, so the old in-browser engine opened in a floating box.
   - If your running app already shows "Test this computer", it was built from different source than this zip. Check that before testing.
2. **The detector never got the spoken text.** The panel passed on only the matched reference, so quoted verses and reading commands could not work.
3. **The detector used its own KJV file**, not the Bibles in the Bible tab.
4. **Slow computers:** only 2 threads; a slow or timing-out model switched listening off instead of trying the smaller one; audio arriving while the engine was busy replaced what was already waiting.
5. **False-positive risk:** the hint sent to the engine contained real references, which an engine can repeat in silence.
6. **The Voice tab could go blank** after the window was resized.
7. **Incomplete imported Bibles** had existing verses rejected.
8. Some phrases were missed: "Jon", "Romance" (for Romans), "Matendo ya Mitume ...", and a book name and chapter split by a pause.

## What changed
- Voice tab: speech engine panel mounted, with a **Last heard** line (audio length and time taken). The in-browser engine is a manual backup, hidden unless chosen, and shows no cards of its own. Its own confidence slider, suggestion list and history were removed; use the slider in Verses.
- The full text of each utterance now goes to one detector. Cards appear only in Verses and need a click. Default confidence stays 60%.
- The detector reads the translation selected in the Bible tab, and "Send to Preview" uses the Bible tab's slide builder (including "both languages").
- Threads: about 60% of processors (2 to 6). Two slow utterances, one timeout or high CPU now change to the next smaller model with a message; with no smaller model, the old protection applies. "Test this computer" also tries the smaller model if one will not start.
- Temporary log lines start with `speech:` (app log) or `detect:` (developer console). They record lengths, times and references, never the spoken words or keys.
- If Notes listening is on, sermon notes now receive the full speech text, not only references.

Extra files: `app/detect/spoken.test.ts`, `app/test/voiceToCard.test.ts`, `app/test/jsdom.d.ts`; `tools/uitest/run-speech-test.mjs` now runs both speech tests.

## Commands (Linux, `npm ci --ignore-scripts`)
| Command | Result |
|---|---|
| npm run typecheck | PASS |
| npm run build | PASS |
| npm run test:speech | PASS (includes WAV to card with a mocked engine) |
| npm run test:detect | PASS (60, including the new spoken samples) |
| npm run test:voice | PASS (105) |
| npm run test:services | PASS |
| test:stream, test:remote, test:main, test:ai | PASS |
| test:shared | **FAIL**, 1 check ("no network calls in output/ or shared/"). It fails the same way on the untouched zip. Not changed here. |

## Not tested
- No Windows, Electron window, microphone, `whisper-server.exe` or model was used. The audio in the test is a synthetic tone and the engine's text is scripted, so **real recognition accuracy is unproven**, Kiswahili especially.
- **Speed of medium or base on your computer was not measured.** Medium on a CPU is likely too slow for live use; expect to end up on base, which is weaker in Kiswahili.
- No Swahili Bible ships with the app. Until you import one in the Bible tab, Kiswahili references show KJV. The translation test used a one-verse stand-in.

## Test on Windows
1. Unzip over a **copy** of your project, replacing files. Keep the engine in `app/resources/speech` and both models in `app/resources/speech/models`.
2. `npm start` (this builds first).
3. Settings, Audio: choose the microphone.
4. Bible tab: choose the version you want on screen.
5. Voice tab: Engine = Speech engine. Press **Test this computer** and note the message.
6. Press **Listen**. Speak, then pause. Say "John chapter three verse sixteen".
7. Watch **Last heard** on the Voice tab, then open Verses. Click **Send to Preview**.
8. Also try "Yohana mlango wa tatu mstari wa kumi na sita", and quote "For God so loved the world, that he gave his only begotten Son". Wait 20 seconds between tries, or the repeat guard hides the same verse.

If it fails, send: the status text on the Voice tab, the Last heard line, the `speech:` log lines and a screenshot.
- Level bar not moving: microphone or Windows permission.
- Level moving but no "Last heard": engine or model.
- Words heard correctly but no card: send me the exact Last heard text.

## Update after the first Windows run
- Screen: Preview is on top; Live Projector and Live Stream are side by side below it.
- Songs: pressing a song (or **Show slides**) replaces the slide list with that song. The slide on the screen stays, marked "still on screen", until you show another. Verses, notes, media and blank slides are still added to the list. Service plans saved earlier load as before.
- "Test this computer": it only moved to the smaller model when a model would not **start**. It now also does so when a model does not **answer in time**, turns off the engine's slow retries, and says which model failed and why.
- The `wgc_capture_session ... ProcessFrame failed, using existing frame` lines come from Windows screen capture inside Electron: a frame could not be read and the previous one was reused. Not changed; unrelated to voice.
- Checked in the real Electron app on a Linux virtual screen: the layout and the song list. Not checked there: voice (no engine or model).
