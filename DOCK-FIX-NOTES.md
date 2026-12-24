# Dock initialization fix

## What changed
- Core production docks (Scenes, Layers, Audio Mixer, Transitions) now initialize immediately after the central preview, before optional library/AI panels.
- Layers now performs an initial render instead of waiting for a studio/timer event.
- Audio Mixer now paints its initial Microphone and Master rows before the first extras event.
- Transitions now applies its saved/default values on first mount.
- Scenes already had an initial render; moving it earlier makes its default Scene 1 and built-in Background/Words sources available before later panels initialize.

## Expected first launch
- Scenes: `Scene 1`
- Sources: `Background`, `Words (songs and verses)`
- Layers: Test pattern, Countdown, Ticker, Logo, Full logo, Camera, Lyrics
- Audio mixer: Microphone and Master (microphone meter requires a selected/allowed device)
- Transitions: Cut (default), with Fade duration available when Fade is selected

## Verification status
The source changes are applied. A TypeScript/build verification could not be completed in this environment because project dependencies are not installed (`@types/node` is missing). On Windows, run `npm ci`, `npm run typecheck`, and `npm start` to verify in the target environment.
