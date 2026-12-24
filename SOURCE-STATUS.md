# FGCK Kiserian Studio: source status

This is the complete source (no 3.0 source existed). It is the merged project: base app + operator screen, outputs, NDI/capture, voice and detection.
Start: `npm install` then `npm start`. Windows installer: `npm run dist`.

## Checks run on Linux (all passed)
typecheck, build, test:stream, test:services, test:remote, test:main, test:shared (17 checks), test:voice (105), test:detect (33).
(npm install was run with --ignore-scripts, so Electron itself was not downloaded.)

## NOT run
The real app (Electron window), tools/uitest UI scripts, Windows installer, camera, screen capture, NDI runtime, real streaming, speech model.

## Known
- This is NOT byte-for-byte the old 3.0 build; anything only in the compiled 3.0 portable is not here.
- README/DEVELOPER-NOTES.md in this folder explain the layout.
