# FGCK Kiserian Studio – Dock repair report

## Root cause fixed

The Sources panel existed in `index.html` and its scene/source controls were mounted by `docks/scenes.ts`, but the central dock registry did not include `sources` in `DockId`, `DOCK_IDS`, or the layout element map. Consequently, the layout system could not manage/show/hide it or include it in bottom-row visibility calculations. This is why the Sources dock could be present in markup yet fail to behave as a real dock.

## Changes

- Registered `sources` in the dock ID type, list, labels and layout element map.
- Included Sources in bottom-row visibility calculations.
- Enabled Sources and Layers by default for a fresh layout.
- Removed the one-time migration that forcibly hid Layers.
- Added the Sources label to English dock-menu translations.

## Verification limits

The ZIP archive was inspected and the changes above were applied. A full TypeScript/build verification could not run because `npm ci` timed out and the environment does not have the project's Node type dependencies installed (`TS2688: Cannot find type definition file for 'node'`). This package must still be built and exercised on a Windows machine with dependencies installed. It is not represented as a verified compiled installer.
