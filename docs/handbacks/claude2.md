# HANDBACK: Claude 2, Phase 1 (operator screen)

Zip contains only `app/renderer/operator/**` plus this file. No other folder was edited.

## What changed
The old single-page side-panel screen is now a flat dark, studio-style operator screen. Every old function was moved, not removed.

- **Menu bar**: File, Edit, View, Docks, Profile, Service plans, Tools, Help. Keyboard-usable (arrows, Enter, Escape).
- **Centre**: Studio Mode (Preview left, **Show now** between, Live right). A Projector/Stream switch on the Live canvas chooses which output both canvases draw. Studio Mode off = one Live canvas and a "Show now" button in the transport row. Under the canvases: Previous, Next, Hide words, Black out projector/stream, Clear everything.
- **Side docks**: Library (songs, Bible, song editor) left; Slides right.
- **Bottom docks**: Service types, Layers (eye + lock), Audio mixer, Transitions, Controls (Start Streaming, Start Recording, Studio Mode, Settings, Exit).
- **Status bar**: LIVE and REC timers, reconnect countdown, sound, CPU, bitrate/dropped (only when stats provide them), network light.
- **Settings window** (in-page window, changes apply at once): General, Stream, Output, Audio, Video, Hotkeys, Advanced. Server and key moved here; the key box is write-only and cleared on save/close. Added "Forget saved key" (uses the existing `forgetStreamKey`).
- **Right-click menus**: slides (Show now, Duplicate, Remove), layers (Show/Hide, Lock, Properties), service types, and the preview (Fullscreen projector on each monitor, window, automatic, black-outs, Studio Mode).
- **Dock behaviour**: show/hide from the Docks menu or each dock's x, drag the bars to resize (double-click resets), Lock docks, Reset layout. Saved in localStorage (never contains a key).
- **Tools menu**: Pre-service check, Notices loop, Words on top (message line, countdown), Test pattern, Black-outs.
- **Hotkeys** are editable (Settings > Hotkeys). Defaults keep the old keys (Left/Right/Up/Down/PageUp/PageDown, Enter, B and ".", F9 and Shift+C) and add F8 Studio Mode, F11 full-screen, Ctrl+, Settings. Stream and record toggles exist but have no key by default. Alt+1..9 still pick service types.
- Icons are my own simple SVG (`core/icons.ts`). Names come from `CHURCH_PROFILE`; the key is never shown or logged.

## Real vs placeholder
- **Real**: transitions (Cut/Fade, duration), mixer *Master* volume and mute (saved in extras), motion and bilingual settings (saved in extras), layers eye for Lyrics, Logo, Big logo, Message line, Countdown, Test pattern.
- **Placeholder**: Microphone and Music/Aux mixer channels (labelled "sample, not connected"). Level meters are deliberately **empty** (not animated) so nobody thinks sound is working when it is not. Profile and Service plans menus are disabled with sample entries. CPU shows `--` until `AppStats` arrives.
- **Camera layer**: the eye shows state but is disabled. The engine has no "show camera" event outside the camera question.

## Decisions worth a look
- Settings is an in-page modal, not a second OS window: opening one needs main-process changes outside my folder.
- With Studio Mode off, a single click only chooses a slide (Enter or double-click shows it) unless "one click shows it at once" is ticked in Settings > General. I kept this off by default for safety on a live service.
- The build only copies `index.html` and `styles.css`, so all CSS is in one file and everything else is bundled TypeScript.

## How to test
```
npm install && npm run typecheck && npm run test:stream && npm run build
cp app/renderer/operator/uitest/p1-operator-shell.mjs tools/uitest/
tools/uitest/run.sh p1-operator-shell.mjs
tools/uitest/run.sh smoke-extras.mjs
```
Results here: typecheck OK, test:stream all passed, build OK, p1-operator-shell 45+ checks passed (run 3 times), smoke-extras passed.

## What I could not test
- `tools/uitest/regress-song-bible.mjs` **does not exist** in baseline-p0.zip (only cdp.mjs, run.sh, smoke-extras.mjs). I could not run it. My `p1-operator-shell.mjs` covers the same ground (create song, add, show live, Bible John 3:16, add verse, hotkeys, take live) plus the new shell, notices, camera prompt, words on top, recording start/stop.
- Real streaming to a server (no server or key here). Start Streaming without a key correctly opens Settings > Stream; the start path itself is unchanged.
- Recording in the test box stopped with ffmpeg "no packets" after a few seconds. The test box has no real picture/sound feed; I did not change the recording path, but please re-check it on a real PC.
- Real second monitor / fullscreen projector placement, Windows look and fonts, high-DPI. Layout was checked at about 1389x868 only. Full-screen interface (F11) was not exercised.
- Keyboard-only and screen-reader use were not tested beyond roles and labels.

## Lines for REQUESTS.md
- Claude 1 / main: add an IPC "open logs folder" (Help > Open logs folder is disabled until then).
- Claude 1: please move `p1-operator-shell.mjs` into `tools/uitest/`.
- Claude 1: optional engine event to show/hide the camera layer directly (Layers > Camera eye).
- Claude 3/5: when real audio levels exist, send them over IPC and the mixer meters can draw them (meters are empty now).
- Claude 4: Profile and Service plans menus are placeholders ready to be wired.
