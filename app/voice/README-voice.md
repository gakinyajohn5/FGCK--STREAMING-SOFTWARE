# Voice: Bible verse suggestions (AI 4)

The app listens to the service and SUGGESTS verses as cards. Nothing is shown on the projector or stream until the operator clicks **Send to Preview**.

## What it recognises
1. **A reference said aloud**, English or Kiswahili, also mixed: "John chapter three verse sixteen", "Yohana mlango wa tatu mstari wa kumi na sita", "1 Wakorintho 13:4", "Psalm one nineteen verse one oh five", "Jude 3".
2. **Quoted verse text with no reference**: matched against the Bible text installed with the app (word overlap weighted by rarity + word pairs, best stretch of the heard words). Needs at least about 7 heard words.
Result: up to 3 cards, each with a confidence; anything under the Sensitivity slider (default 60%) is ignored.

## Files
- `numbers.ts`, `books.ts`, `refParser.ts`: spoken numbers, book names, reference parser.
- `verseMatcher.ts`: quote matcher. `detect.ts`: rolling window, cooldown, card logic. `worker.ts`: Web Worker entry.
- `controller.ts`: microphone, offline engine (Vosk), optional online engine, worker. `strings.ts`: English/Kiswahili labels.
- `voice.test.ts`, `runVoiceTest.mjs`: unit tests. Run: `node app/voice/runVoiceTest.mjs`.

## Speech to text: what works offline
- Detection (parser, matcher) is fully offline and needs no model.
- Speech to text offline uses **Vosk** (`vosk-browser`, WebAssembly). It is NOT bundled here. To enable it put these in the build output next to the operator page:
  - `voice/vendor/vosk.js` (the browser bundle of vosk-browser)
  - `voice/models/vosk-en.tar.gz` (a Vosk English model, e.g. a "small en-us" one)
  - `voice/models/vosk-sw.tar.gz` (a Kiswahili model, if one is available to you)
  Without them the dock says so and the typing test box still works; the microphone is not opened for nothing.
- Online engine (browser speech service): off by default, labelled "online", needs a tick box every time. In Electron it often does not work at all (no speech service keys); the dock then reports it is not available.
