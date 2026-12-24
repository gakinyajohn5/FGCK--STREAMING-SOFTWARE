# Contracts (read this instead of the source)

Owner of everything in `app/shared/`, `app/main/index.ts`, `app/scripts/`, `package.json`, `tools/uitest/`: **Claude 1**.
Need a change there? One line in `REQUESTS.md`.

## State and events
- State = engine `StudioState`. Events = `AnyEvent` (engine `StudioEvent` + `APP_*` events) in `app/shared/appEvents.ts`.
  `APP_ADD_SLIDES / REMOVE_SLIDE / CLEAR_SLIDES / REPLACE_ALL / BLACKOUT / DIMMER / TICKER / COUNTDOWN / TEST_PATTERN / LOGO`.
- Every event from any window is validated by `sanitizeEvent()` in the main process. New event = add the type, the reducer case and the validator case together.
- Outputs receive `output:frame` only (`channel`, `slide`, `overlays`, `songTitle`).

## Windows talk through typed IPC only (`app/shared/ipc.ts`)
- Operator: `window.studioApi`. Outputs: `window.outputApi`. Channel names are in `CH`.
- The stream key never reaches a window. Start a stream with `studioApi.startStream()`.

## Extras (`app/shared/extras.ts`): NEW, working now
`AppExtras = { transition:{kind:'cut'|'fade',durationMs}, motion:{enabled,fps:15|25|30}, mixer:{volume,muted}, bilingual:'both'|'first'|'second' }`
- Read: `getExtras()`. Change: `setExtras(partial)` (operator only; validated and clamped; returns the full result). Listen: `onExtras(cb)` (operator and outputs; also fires for every window on change).
- Stored in `settings.json`. Nothing applies `mixer` to the feeder yet: that is **Claude 4**. Nothing draws `transition`, `motion` or `bilingual` yet: that is **Claude 3**.

## Channels declared, sender not built yet
- `CH.stats` -> `studioApi.onStats(cb)` with `AppStats` (**Claude 4** sends it once a second).
- `CH.remoteInfo` -> `studioApi.onRemoteInfo(cb)` with `RemoteInfo`: **DONE** (see "Phone remote and stage display" below).

## Phone remote and stage display (Claude 1): working now
- Server: `app/main/remote/` (plain Node `http`, no extra packages). Starts with the app (saved choice in `remote.json`; `FGCK_REMOTE=0` keeps it off for one run). Port 8787 if free, else any free port.
- **RemoteInfo** (`CH.remoteInfo`, pushed on start, on change and when the operator sends `operator:ready`): `{ running, url, pin, stageUrl?, enabled?, clients?, stageOpen?, error? }`. Show `url` + `pin` in Settings > Stream. The PIN is 4 digits, new on every start, never written to a file or the log.
- **RemoteControl** (`CH.remoteControl`, operator only, returns `RemoteInfo`): `status | start | stop | newPin | openStage{displayId?} | closeStage`. `OperatorApi.remoteControl?` is optional until the operator preload exposes it (REQUESTS.md). Until then `Ctrl+Alt+S` in the operator window opens/closes the stage window.
- The phone may send ONLY (`app/shared/remote.ts`): `prev`, `next` (live slide +/- 1), `take` (Preview goes Live), `takeSlide{n}` (n counts from 1), `blankWords` (both outputs, toggle), `blackScreen`, `blackStream` (toggles), `clearAll` (`CLEAR_ALL_OVERLAYS`). Anything else is refused with 400 and changes nothing. No stream key, settings or files are reachable.
- HTTP: pages `/remote`, `/stage` (no PIN, they hold no data). `GET /api/state?since=<v>&wait=<s>` (long wait) and `POST /api/cmd` need header `x-pin`. The stage window on this computer uses a read-only `x-view` token that cannot send commands. The PIN is checked on every request, also from this computer.
- Limits: 5 wrong PINs/minute/address = locked 1 minute (429, even for the right PIN); 30 wrong PINs from anywhere in 10 minutes = PIN changes by itself; commands, polls and page loads are rate limited per address; no CORS; Host header must be an IP or localhost.
- Stage display (`app/renderer/stage/`): current words, NEXT slide, clock, countdown (uses the studio computer's clock and time zone). Third output as a window on this computer and as a page for a tablet at `stageUrl`. Read-only.
- To add a remote command: add it to `RemoteCommand`, `parseRemoteCommand` and `commandToEvents` in `app/shared/remote.ts` and a test in `app/main/remote/remote.test.ts`. Nothing else may be added without a line in REQUESTS.md.

## Backgrounds
`bgId` starting with `motion:` is a motion background (drawn on a canvas by the output page, **Claude 3**). Any other id goes through the engine as today (`SET_CHANNEL_BG` accepts any string up to 100 characters).

## Gates (run before every hand-back)
```
npm run typecheck
npm run test:stream
npm run build
tools/uitest/run.sh smoke-extras.mjs        # real app, virtual display (Linux, needs xvfb + ffmpeg)
tools/uitest/run.sh regress-song-bible.mjs  # song, Bible, Take Live still work
npm run test:services                       # node app/test/runServicesTest.mjs
npm run test:remote                         # phone remote: real HTTP, no Electron
tools/uitest/run.sh remote-pin.mjs          # real app: right PIN moves slides, wrong PIN refused
node tools/uitest/remote-pin.mjs --standalone   # same checks, real server module, no Electron
```
Write your own driver in `tools/uitest/` next to `cdp.mjs` (`open(match)` -> `eval(js)`, `shot(file)`).

## Operator code layout (split is DONE)
```
app/renderer/operator/
  operator.ts        entry only: DOCKS list, updateAll(reason), mountAll(), event wiring
  core/state.ts      shared state (read live bindings; change via setStudio/setInfo/...), $, esc, api, send, note
  core/dock.ts       Dock + DockCtx + UpdateReason
  core/actions.ts    onClick / onInput / onChange: every button uses data-act="..."
  docks/*.ts         statusbar, slides, monitors, look, golive, info (these are Docks)
                     library, notices, camera, preflight (feature modules called from actions)
```
- `interface Dock { id; title; mount(root, ctx); update(ctx, reason) }`, `reason` = `'state' | 'info' | 'runner' | 'tick' | 'extras' | 'stats'`. Ignore reasons you do not need.
- `DockCtx = { state, info, extras, stats }` (extras and stats are `null` until the first message).
- The HTML in `index.html` is still the old static page; the docks bind to its element ids. **Claude 2** replaces `index.html` and `styles.css` with the OBS-style shell and may reorganise docks freely (only touch `app/renderer/operator/**`).
- Add a panel: create `docks/<name>.ts`, export a `Dock`, add it to `DOCKS` in `operator.ts`. Add a button handler: add a `case` in `core/actions.ts`.

## Phase 0 status: DONE
Extras contract, channels, test tools, operator split. Still open (not Phase 0): the `motion:` hook in `output.ts` (Claude 3), stats sender (Claude 4), remote (Claude 1).
Regression drivers: `tools/uitest/regress-song-bible.mjs`, `tools/uitest/smoke-extras.mjs`.

## Scenes and Sources (Round 3, OBS style): contract is DONE, features are being built
Types, validation, defaults and the Add Source catalog: `app/shared/scenes.ts` (read it; about 170 lines).
- `Scene { id, name, preset?, sources[] }`, `Source { id, name, type, visible, locked, outputs:'both'|'screen'|'stream', x,y,w,h (0..1 of the 1280x720 stage), fit, opacity, props }`.
- Types: `background, words` (built-in, in every new scene), `colour, image, slideshow, media, text, camera, display, window, browser, scene, audioInput`. Props per type are listed in the comment above `SourceProps`.
- Data flow: operator `getScenes()/setScenes(collection)/onScenes(cb)` (whole-collection replace, validated in main, saved to `scenes.json`, pushed to ALL windows). Outputs: `outputApi.getScenes()/onScenes(cb)`. The active scene is `activeSceneId`; choosing a scene that has `preset` also means calling the engine `applyPreset` (operator does it).
- `window.studioApi.pickMedia(kind, multiple)` and `listCaptureSources()` are STUBS in main (return `{ok:false}`) until Claude 4 builds them. Reply shape `Reply<T> = {ok:true,value}|{ok:false,error}`; `MediaFile {name, kind, url, sizeBytes}`; `CaptureSource {id, name, kind, thumbnail}`.
- Global overlays (logo in corner, message line, countdown, test pattern, blank words, blackout) stay in StudioState; they are NOT sources.
- Logo for the splash screen: `app/assets/logo-fgck.png` (+ `@2x`), copied to `build/assets/` by the build. (It says "KAKAMEGA TOWN": the church must confirm it is the right logo.)
- Test: `tools/uitest/run.sh smoke-scenes.mjs`.
