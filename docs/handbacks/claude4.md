# HANDBACK: Phase 1, Claude 4 (main-process services)

## What changed
All new code is in `app/main/services/`. Edited existing files: `app/main/mediaFeed.ts` (mixer) and `app/preload/operator.ts` (exposes `window.servicesApi`). `index.ts` was NOT touched (patched copy used only for my checks).

1. **Mixer.** Chose **live `azmq` + `volume`**, with a feeder restart as fallback.
   - The audio chain is `azmq=...,volume@mix=volume=G:eval=once,aresample...`; `azmq` listens on a free 127.0.0.1 port. A tiny built-in ZeroMQ client (`zmqLite.ts`, ~100 lines, no dependency) sends `volume@mix volume 0.5`. No break in sound.
   - Fallback: no control port, command refused, or no reply within about 2 s -> the feeder restarts with the new gain in its arguments. If ffmpeg has no azmq at all and exits, the feeder drops the control channel by itself and still starts.
   - The gain is baked into every start, so a crash-restart keeps the fader. Mute = gain 0. Volume/mute affect the **stream and the recording** (one feeder), never the projector. Straight-line taper (fader 50 = half the signal).
   - `MixerController` merges fader drags (max ~20 commands a second). It watches `getSettings().extras` once a second as well, so **no extras hook is needed in index.ts**.
   - "Per profile": a profile stores the whole `extras` (mixer included); applying a profile = operator calls `setExtras(profile.extras)` (see below).
2. **Stats.** `AppStats` on `CH.stats` every second. `cpuPercent` = Electron processes from `app.getAppMetrics()` as a share of the whole computer (0-100). **ffmpeg is not included** (it is a separate program). Uptimes are measured from when the runner reports `live` (runner status has no start time) and restart at 0 after a reconnect. No bitrate/drops (the runner cannot report them).
3. **Profiles and plans.** `userData/profiles/<id>.json`, `userData/plans/<id>.json`; atomic writes (temp file, fsync, rename); validated on load, damaged files are skipped and logged; ids are `[a-z0-9-]` only (no path tricks). A profile is built from a whitelist (extras, sound device, projector id, server address), so a key cannot ride along; the server address is cut to `scheme://host[:port]/first-folder`. A plan = name, song title, slides (validated with the engine's `isSlide`, max 600).
4. **Service log.** `userData/service-logs/service-YYYY-MM-DD.csv` (UTF-8 BOM, Excel-safe: a leading `= + - @` gets an apostrophe). A row is written when the live slide changes and is visible on at least one output (not blank slides, not while both outputs are blacked out). `newService(label)` starts a second file the same day; a new day after 6 hours of quiet starts a new file by itself. `exportSongsUsed(id?)` writes `userData/exports/songs-used-<id>.csv` (lyric slides only, first-shown order, slides shown per song) and returns the path.
5. **Backups.** `studio-state.json`, `settings.json` (server address trimmed), `plans/`, `profiles/` -> `userData/backups/backup-YYYYMMDD-HHMMSS/`. Runs 20 s after start, every 10 min, on quit, and on request. Skipped when nothing changed, so the 20 slots hold 20 different versions. The brief's "song library export" does not exist in the app yet, so it is not backed up.

## IPC (operator window only; every reply is `{ ok: true, value } | { ok: false, error }`, nothing throws)
`window.servicesApi`: `listProfiles, loadProfile(id), saveProfile(name), deleteProfile(id), listPlans, loadPlan(id), savePlan({id?, name, songTitle?, slides?}), deletePlan(id), listServiceLogs, newService(label?), exportSongsUsed(id?), openLogFolder, listBackups, backupNow, getMixerStatus`. Types and channel names: `app/main/services/contract.ts`.
- `saveProfile(name)` snapshots the **current** settings in the main process. `loadProfile` only returns the data; the operator applies it with the existing calls (`setExtras(p.extras)`, `setAudioDevice`, `setServerUrl`, `setProjectorDisplay`).
- `savePlan({ name })` without `slides` snapshots what the operator has loaded. To open a plan, the operator dispatches `APP_REPLACE_ALL` with the plan's slides (it decides the live/preview index, so nothing goes live by itself).

## REQUESTS.md lines (all four are already appended in the included REQUESTS.md)
```
[claude4] app/main/index.ts - add `import { installServices } from './services/install';` and the installServices({...}) call just before `handle(CH.getInfo, ...)` (exact lines in HANDBACK.md and index-hook.patch) - starts mixer sync, stats, profiles, plans, service log and backups; none of Phase 1 runs without it
[claude4] app/shared/ipc.ts - move the types and channel names from app/main/services/contract.ts (ServicesApi, Result, Profile, ServicePlan, PlanInput, ItemSummary, ServiceLogInfo, ExportResult, BackupInfo, MixerStatus, SVC) into shared/ipc.ts and either add `servicesApi?: ServicesApi` to Window or merge the methods into OperatorApi; keep contract.ts as a re-export - brief asks for the types in shared/ipc.ts; everything already works today as window.servicesApi
[claude4] package.json - add script "test:services": "node app/test/runServicesTest.mjs" and add it to the phase gate - runs the new unit and wiring tests (needs no Electron)
[claude4] app/main/index.ts - optional: in the CH.setServerUrl handler warn (or refuse) when the address has more than host plus one folder - settings.json stores the address exactly as typed, so a key pasted into the server box would sit in plain text (profiles and backups already cut it)
```
The hook for line 1 (also in `index-hook.patch`):
```ts
import { installServices } from './services/install';   // with the other imports
...
  // Claude 4 services: mixer, stats, profiles, plans, service log, backups.
  installServices({
    store, runner, feed,
    getSettings: () => settings,
    isOperator: fromOperator,
    sendToOperator: (channel, payload) => {
      if (operatorWin && !operatorWin.isDestroyed()) operatorWin.webContents.send(channel, payload);
    },
  });
```
(placed right before `handle(CH.getInfo, () => buildInfo());`). Nothing else is needed in `before-quit`: the services add their own listener (flush state, then backup).

## How to test
```
npm run typecheck && npm run test:stream && npm run build
node app/test/runServicesTest.mjs          # 58 checks: unit tests + installServices wired to a fake electron
tools/uitest/run.sh services-check.mjs     # real app (needs the index.ts hook applied)
```
`runServicesTest.mjs` also drives a real ffmpeg: the volume really drops to 0 and to half level over the built-in zmq client, the feeder changes volume live, and with an ffmpeg that has no azmq the feeder still starts. It skips those parts (and says so) if the local ffmpeg has no azmq.

## What I could NOT test (be honest)
- **Electron is not installed in my sandbox and there is no network**, so I could not run `npm run typecheck` with real Electron types, nor launch the real app. `tools/uitest/services-check.mjs` is written and syntax-checked but **has not been run**. What I did instead: typechecked with a stub for `electron` (my files and the tests are clean; the only errors were "implicit any" noise from the stub in files I do not own), ran `npm run test:stream` (all pass) and the esbuild build (works; `servicesApi` is in the preload bundle) on a copy with the hook applied. Please run the real gate on your side.
- The Windows ffmpeg-static build (libzmq, dshow input together with azmq) was not available. I tested ffmpeg 6.1 on Linux. If the Windows build refuses azmq, the feeder logs it and uses the restart route by itself.
- `app.getAppMetrics()` real values (my test feeds fake numbers). If the CPU number looks too low or too high on the church PC, the divide-by-cores choice in `stats.ts` is the place to look.

## Defaults I picked
- Fader curve is linear; mute and volume hit stream and recording together.
- Profile = extras + sound device + server address (trimmed) + projector id. Notices and camera are not in a profile.
- Max 200 profiles and 200 plans; 20 backups; backup every 10 minutes.
- Blank slides are not logged; scripture rows use the reference as the title.

## Finding (not fixed, not my file)
`settings.json` keeps the server address exactly as typed. If someone pastes `rtmps://host/app/KEY` into the server box, the key is stored in plain text there. Profiles and backups cut it, but the original stays. See the last REQUESTS line.

## Files in p1-claude4.zip
`app/main/mediaFeed.ts` (edited), `app/main/services/*` (new), `app/preload/operator.ts` (edited), `app/test/{services.test.ts,servicesWiring.test.ts,fakeElectron.ts,runServicesTest.mjs}`, `tools/uitest/services-check.mjs`, `REQUESTS.md`, `index-hook.patch`, `HANDBACK.md`. Unchanged files of my folders are included too, so the folders can be copied over as they are; `app/main/index.ts` is deliberately not included.
