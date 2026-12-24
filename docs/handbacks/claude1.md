# HANDBACK: Claude 1 (integrator), phone remote + singers' stage display

Base: `merged-p1.zip`. Returned: the whole project (`merged-p1b-claude1.zip`).

## What was built
1. **Phone remote on the church Wi-Fi** with a random 4-digit PIN.
   - `app/main/remote/` (server, LAN address picker, service, stage window helper, tests), plain Node `http`, no new packages.
   - `app/renderer/remote/` phone page: big Prev / Next, Take preview, Blank words, Black screen, Black stream, Clear all (needs a second tap), LIVE and NEXT text, tappable slide list (= Take slide N). Works offline (no external files).
   - `app/shared/remote.ts`: the ONLY commands a phone can send: `prev, next, take, takeSlide{n}, blankWords, blackScreen, blackStream, clearAll`. Everything else gets 400 and changes nothing. No stream key, settings or file route exists.
   - PIN shown through `CH.remoteInfo` -> `RemoteInfo` (`url`, `pin`, plus optional `stageUrl, enabled, clients, stageOpen, error`). Pushed at start, on change and when the operator sends `operator:ready`.
   - New `CH.remoteControl` (`status|start|stop|newPin|openStage|closeStage`).
2. **Singers' stage display** (`app/renderer/stage/`): current words (auto-sized), NEXT slide, clock, countdown, flags (SCREEN BLACK / STREAM BLACK / WORDS BLANK, words stay visible, dimmed). Third output as a window on this computer (`Ctrl+Alt+S` in the operator window, or `remoteControl openStage`) and as a page for a tablet at `stageUrl` (same PIN). Read-only. Uses the studio computer's clock and time zone.

## Safety (all tested)
- PIN checked on every request, also from this computer (the old reference let local requests skip it; I did not copy that). Constant-time compare. PIN travels in a header, not in the address; `#pin=` in a link is read once and removed from the address bar.
- 5 wrong PINs in a minute lock that address for a minute (429, even for the right PIN). 30 wrong PINs from anywhere in 10 minutes make the PIN change itself (logged without the PIN).
- Rate limits for commands, polls and page loads; body max 512 bytes, JSON only; no CORS headers; Host must be an IP or `localhost`; strict page CSP; slide text is only ever inserted with `textContent`.
- The stage window on this computer uses a read-only token that cannot send commands. The PIN and token are never logged or saved (the PIN changes every start).

## Defaults I chose (change if you disagree)
- Remote starts ON with the app (saved choice in `remote.json`; `FGCK_REMOTE=0` = off for one run). Windows will show a firewall prompt the first time: choose Private networks.
- `Prev`/`Next` move the **Live** slide (clicker style, no wrap at the ends); `Take` puts the **Preview** slide Live. Like any Take, this also resets Preview to the new Live slide.
- `Blank words` blanks both outputs; it is a toggle that shows its state. If either output is blank, one tap clears both.
- 4-digit PIN (as in the brief), protected by the lock-out and auto-change above.
- Port 8787, else any free port.

## Gates (run in my sandbox)
| Gate | Result |
|---|---|
| `npm run typecheck` | PASS (see limits below) |
| `npm run test:stream` | PASS |
| `npm run build` | PASS (also builds `build/renderer/remote` and `build/renderer/stage`) |
| `node app/test/runServicesTest.mjs` (`npm run test:services`) | PASS |
| `npm run test:remote` (new, 85 checks, real HTTP) | PASS |
| `node tools/uitest/remote-pin.mjs --standalone` (new driver: right PIN moves slides, no PIN = 401, wrong PIN = 403, commands refused with a wrong PIN, other commands refused, lock-out) | PASS |
| Both pages in headless Chromium against the built files (phone 390x844, tablet 1280x800): PIN from link, typed PIN, wrong PIN gate, Next, tap slide, Black stream, Clear all two taps, live update from the studio, NEXT text, clock, countdown, WORDS BLANK, text fit, read-only token, no console errors | PASS (script is not shipped: needs Playwright) |
| Search for the old project name over my output | Nothing in my files. Two files I do not own still contain it: `app/data/kjv.pack.json` (a river named in 2 Kings 5:12, real Bible text) and `docs/handbacks/claude3-p2.md` (an old note). The guard in `p1-operator-shell.mjs` now builds the word from two parts. |

## NOT tested (be honest)
- **The real Electron app was never started here**: the sandbox could not download the Electron binary. So these are untested: `app/main/index.ts` wiring, `stageWindow.ts`, the `Ctrl+Alt+S` shortcut, the `operator:ready` push to the operator window, and `tools/uitest/run.sh remote-pin.mjs` (real-app mode of the driver; written but not run). Please run it on a machine with xvfb + ffmpeg: `npm run build && tools/uitest/run.sh remote-pin.mjs`.
- Typecheck used a local type stub for `electron` (types only; not shipped) and esbuild 0.28 instead of 0.24, because `npm install` could not finish here. `app/main/remote/service.ts`, `server.ts` and everything outside Electron are fully type-checked; Electron calls are only checked loosely. Run `npm install && npm run typecheck` on your side.
- Needs a real Windows test: firewall prompt, phone and tablet on the real Wi-Fi, stage window on a second monitor, CPU while streaming (the remote adds one idle HTTP server; no polling in the main process).

## Merge status
- **No `p2-*.zip` files had arrived**, so nothing was merged this round (still missing `p1-claude3.zip`, see `docs/MERGE-NOTES.md`). I read only the files you listed, plus the ones I own and the few exports I had to call.
- The reference server zip arrived late; I read only lines 100-215 of its Python server file as told. I took the ideas (routes `/remote`, `/cmd`, PIN, command list) and fixed its gaps (local PIN bypass, PIN in the query string, no rate limit, plain `==` compare).

## Open requests (also added to `REQUESTS.md`)
1. Claude 4: add `remoteControl` to `app/preload/operator.ts` (one line). Until then the operator UI cannot switch the remote off or make a new PIN; the type is optional so nothing breaks.
2. Claude 2: show `ctx.remote` (URL, big PIN, tablet URL, clients, error) and the On/Off, New PIN, Open stage buttons in Settings > Stream.
3. Not done, not requested: showing the PIN as a QR code (would need a QR library).

## Files changed or added
New: `app/shared/remote.ts`, `app/main/remote/{server,service,lan,assets,stageWindow,remote.test}.ts`, `app/renderer/remote/{remote.html,remote.css,remote.ts,link.ts}`, `app/renderer/stage/{stage.html,stage.css,stage.ts}`, `app/scripts/runRemoteTest.mjs`, `tools/uitest/{remote-pin.mjs,remote-harness.ts}`.
Changed: `app/shared/ipc.ts` (RemoteInfo fields, `CH.remoteControl`, `RemoteControl`, optional `remoteControl`), `app/main/index.ts`, `app/scripts/build.mjs`, `package.json` (`test:services`, `test:remote`), `app/CONTRACTS.md`, `REQUESTS.md`, `docs/MERGE-NOTES.md`, `tools/uitest/p1-operator-shell.mjs` (one string).
