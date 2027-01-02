# FGCK Kiserian Studio: developer notes

Electron desktop app (Windows) on top of the engine in `state/ render/ services/ shell/ host/`.
Engine files, `types.ts` and `config/churchProfile.ts` are unchanged. No engine bug was found, so none was edited.

## Run, test, package
```
npm install
npm run typecheck     # tsc --noEmit, strict
npm run build         # esbuild -> build/
npm start             # build + open the three windows
npm run test:stream   # mock-encoder test: backoff, recovery, projector unaffected, key never leaks
npm run dist          # Windows installer (NSIS) in release/, with desktop shortcut. Build this ON WINDOWS.
```
`start.bat` does install + build + start for a computer that has Node.js. `start-safe-graphics.bat` turns GPU acceleration off.
Env: `FGCK_FFMPEG_PATH` overrides the bundled ffmpeg (testing). `FGCK_SAFE_GRAPHICS=1` disables hardware acceleration.

## Layout of `app/`
- `main/` Electron main: store + autosave, IpcBridge wiring, windows, media feed, key vault, notices loop.
- `preload/` two preloads exposing only typed IPC (`studioApi` for the operator, `outputApi` for outputs).
- `renderer/operator/` control UI. `renderer/output/` projector and stream pages. `renderer/shared/` stage CSS and post-render fitting.
- `shared/appEvents.ts` events missing from `types.ts` (see below), plus validation.
- `shell/cameraWatch.ts` (outside `app/`, because the engine expects it in `shell/`).

## Why `app/shared/appEvents.ts` exists
`StudioEvent` cannot load slides, black out an output, set the ticker, countdown, logos, dimmer or test pattern, and `types.ts` must not be edited. `reduceApp()` handles those `APP_*` events and passes everything else to the engine `reduce()`.
Every event from a window goes through `sanitizeEvent()` first (the bridge only checks that `type` is a string). The engine also leaves all CSS for its `fgck-*` markup to the host: see `renderer/shared/stage.css`.

## Video path and CPU (decision)
```
Stream window (offscreen 1280x720) --BGRA--> feeder ffmpeg --MPEG-TS/UDP 127.0.0.1--> StreamRunner "stream"    (x264 -> RTMPS)
audio device (DirectShow) --------------------^           \--MPEG-TS/UDP 127.0.0.1--> StreamRunner "recording" (x264 -> .ts segments)
```
- StreamRunner runs two x264 encoders by design (stream and recording are separate processes so one cannot stop the other). Two real H.264 encodes are unavoidable with the engine as it is.
- To avoid a third heavy encode the feeder uses intra-only MPEG-2 (`-g 1`): cheap, every frame is a keyframe (a consumer can join at any time), and it also does the colour conversion and audio capture once.
- Frames are only converted when the page repaints; the last frame is re-sent at 25 fps so audio and video stay aligned (wall-clock timestamps).
- The feeder only runs while a stream or recording is active. It never sees the stream key and only uses 127.0.0.1 ports chosen at start-up.
- 1280x720 at 2500 kbit/s matches the engine's encoder settings. 1080p would triple the pipe load for no gain at that bitrate.
- Silent audio is generated when no sound device is chosen, so platforms always get an audio track.
- Option if CPU is still too high: let the recording use `-c:v copy` from a single x264 stream (needs a change in `host/streamRunner.ts`; not done).

## Security
`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, preloads expose typed IPC only, navigation and new windows denied, camera permission only for local pages, CSP on every page.
The stream key goes window -> main once (write-only), is stored with `safeStorage` (Windows DPAPI), and the operator window only learns "a key exists". `stream:start` is rewritten in the main process so the key never travels back through the UI. Logs hold no keys. FFmpeg still receives the key in its command line (as the engine README warns), so other Windows users on the same PC could see it in the process list.

## Behaviour choices
- Projector: full screen on a second monitor; with one monitor it is an ordinary window. Plugging a monitor in or out reopens it automatically.
- Loading a song or verse appends slides and never changes what is live. The live slide cannot be removed.
- Notices loop runs in the main process and temporarily replaces the slide list; Stop restores the list and live slide.
- Camera: off by default (nothing is opened). Choose one to enable presence/motion detection; `shell/cameraWatch.ts` then asks before showing it (`CHURCH_PROFILE.cameraDefaults`).
- Recordings: `<Videos>/<CHURCH_PROFILE.shortName>`, 10-minute MPEG-TS pieces.
- Bible: ships with the engine's sample verses only. Add a full Bible with "Add a Bible file" (JSON `{ info: {id,name,language}, books: {...} }`, the engine's `BiblePack`).
- `services/aiClient.ts` is not wired in (the app is fully offline).

## Not tested (no Windows machine, no real stream target available)
Real RTMPS publishing, DirectShow audio capture and device listing, fullscreen on a real second monitor / projector, GPU offscreen painting and high-DPI scaling, DPAPI key storage, the NSIS installer (needs Windows or wine), the installed app on Windows.
Tested on Linux under a virtual display with the real app: windows, UI, Take Live, song/Bible, ticker/countdown, camera prompt (fake camera), power-cut restore, real recording to disk from the stream window, stream failure with real ffmpeg (backoff, projector unaffected, key not in DOM/log/files), plus the mock-encoder test.

## Rules kept from older notes

- Module contracts: changes to shared types need a note in the pull request.
- Put the speech engine and models in app/resources/speech before building (GET-VOICE.ps1 does this).
- Never put tokens, stream keys or the private licence key in the repository.
- Before release, test on a computer that has never had your files: projector, sound, camera, recording, streaming, speech.
- Older design notes and reports remain in Git history.
