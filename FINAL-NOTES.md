# Final merge notes

## Merge
FOUNDATION.zip was not supplied to the final merge. MERGED-B is used as the base plus the TV graphics files from MERGED-A
(tvGraphics dock, service, server, output layer, resources, main/index.ts, output.ts, builder.config.cjs).
A and B changed no file in common apart from notes. No v7 file is missing.

## Fixed during the final merge
- Extra docks covered the slide list and Start buttons. They now have their own column (shell.ts, styles.css).
- The second "Docks" button is renamed "Extras".
- The first press of Show lower third / LIVE only opened the designer. It is now applied (tvGraphicsServer.ts).

## Not done
- Stream health: bitrate and dropped frames (feature 6, never delivered).
- Banner and TV lower third overlap when both are shown.
- TV graphics and banner do not show in the operator preview boxes.
- Layouts do not wait for "Send changes live" in Studio Mode.
- "Video finished" works only for local videos that do not loop.
- Recording export panel remains unconnected and excluded from the type check.

## Checked on Linux, in the real app on a virtual screen
Launch, six panels open/close, lower third on projector and recording, a recording, one rule test, one marker,
saving a layout, 40 quick scene switches, restart, start with damaged settings files.

## Not checked
Windows, the installer, a real projector, camera or graphics card, a real stream, a real banner video,
internet unplugged, rules triggered by countdown/video/time in the real app, a long service.
