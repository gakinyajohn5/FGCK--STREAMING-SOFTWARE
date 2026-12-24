# MERGE AUDIT — FGCK Kiserian Studio

This folder combines the integrated studio baseline, the later voice-detection update, the Bible-browser fixes, and the R5 recorder/export implementation.

## Included
- Integrated studio layout, streaming, NDI, service tools, Bible and song library.
- Updated spoken Scripture detection and speech engine services from `fgck-kiserian-studio-update-2`.
- Dedicated Bible browser and scenes-dock fixes from `fix-bible-browser`. The voice-aware `detections.ts` and its CSS remain from the later speech update to avoid losing speech transcript integration.
- R5 recorder, exporter, media watcher, recorder dock, and their tests are included as source modules.

## Important integration status
The R5 recorder is **not yet fully wired into the main application**. Its changes to `app/main/index.ts`, `app/main/mediaFeed.ts`, `app/shared/ipc.ts`, and `app/preload/operator.ts` conflict with the speech-enabled baseline. Those four files were deliberately preserved rather than blindly overwritten: the R5 versions remove speech-tap and/or AI bridge wiring. Consequently, do not assume the Recorder dock is available or that recording/export flows work from the UI in this package. The recorder modules are present for a safe integration pass.

## Required next integration pass
1. Merge R5 IPC channel/type additions into `app/shared/ipc.ts` while retaining `SpeechControl`, speech status/suggestion events, and the AI bridge types.
2. Merge recorder preload methods into `app/preload/operator.ts` while retaining `aiPreloadApi` and all speech methods.
3. Integrate `installRecorder()` into the existing speech-enabled `app/main/index.ts`; include projector-frame subscription, close/quit disposal, and recording-busy checks.
4. Merge R5 feeder holds (`hold`, `release`, audio-only/video layout handling) into the existing speech-tap `MediaFeed`, retaining tap methods and fallback behaviour.
5. Add `initRecorder()` after `initActs()` in operator startup, add a `data-act="recorder-open"` entry, and merge `rec.*` English/Kiswahili translations.
6. Wire watched-media added/updated events into the Media library and source reload logic.

## Verification still required
Run `npm ci`, `npm run typecheck`, `npm run build`, then speech, detection, voice, stream, services, recorder and UI tests. Real Windows microphone/Whisper, FFmpeg filter availability, projector capture, and long recording tests are still required.

## Recommended additions
- Automated service-plan checklist and pre-service health check (microphone, Bible translation, projector, stream destination, disk space).
- Scheduled/local backup with restore test and a visible backup status.
- Role-based operator permissions and an audit trail for destructive actions.
- Offline Kiswahili Bible pack plus translation/source metadata and a clear missing-translation warning.
- One-click Sunday service workflow: open plan, run checks, start stream/recording, save service log, and create share-ready clips.
