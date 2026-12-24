# FGCK Kiserian Studio – integrated update

This package combines the previous lyrics/stage-layout and source-interaction update with the supplied spoken-verse detection update.

## Included
- Stage/scene layout and lyrics positioning improvements from the prior update.
- Source selection and properties/context-menu interaction changes from the prior update.
- Voice detection panel initialization and full-utterance routing.
- Bible-tab translation integration for spoken verse detection and preview slides.
- Slower-computer model fallback and queue handling improvements.
- Additional spoken phrase tests and speech test runner updates.

## Validation status
The supplied detection patch report records passing typecheck/build and several speech-related tests on its own patch. The combined package was not fully revalidated in this environment because `npm ci --ignore-scripts` timed out before installing TypeScript. Run the commands below on a machine with network access:

```bash
npm ci
npm run typecheck
npm run build
npm run test:speech
npm run test:detect
npm run test:voice
npm run test:services
```

The speech report notes that real microphone/Whisper recognition, Windows Electron behaviour, and Kiswahili recognition accuracy still require live testing.
