# SPEECH-JOIN-REPORT

Rebuilt 3.0's spoken Bible suggestions from the recovered compiled files, as typed TypeScript, and joined them into this source.

## The 13 files
| 3.0 file | Result |
|---|---|
| services/tcpPort.ts, childGuard.ts, speechContract.ts, modelImport.ts, citationWindow.ts, suggestions.ts, vad.ts, speechTap.ts, whisperServer.ts, speech.ts, speechInstall.ts, app/main/splash.ts | Rebuilt as typed TypeScript (same logic as 3.0). Types/imports restored. |
| app/main/media.ts | **Not recreated.** This source already has the same job in `capture.ts` + `mediaIpc.ts` (file window, screen/window list, capture access with `armCapture`). Kept the source versions. Only 3.0 detail not carried over: it remembered the last folder of the file window. |

## Also changed (join)
- `app/main/mediaFeed.ts`: added 3.0's speech tap (`addListener`, `setTapPort`, `isTapActive`, `isTapDisabled`, `getAudioDevice`, `hasMicrophone`, `setBeforeSpawn`, `audioInputOverride`). With no tap port set, the feeder builds exactly the old arguments.
- `app/main/services/install.ts` + `contract`-style context: starts the speech service (`installSpeech`), disposes it. `index.ts`: splash window, `ffmpegPath`/`operatorWindow` passed on, `FGCK_FAKE_MIC=1` test switch.
- `app/shared/ipc.ts`, `app/preload/operator.ts`: `speechControl`, `onSpeechStatus`, `onSpeechSuggestion`; new `app/shared/speechTypes.ts`.
- Operator: new `docks/speech.ts` (Listen/Stop, Test this computer, language, model, Copy model from USB, open folder, level). Voice dock now mounts in `#voiceBody`; **engine selector: speech engine (default) or in-browser (fallback)**. Suggestions are shown only in the Detections panel (the Voice dock's own suggestion cards were removed; heard phrases go to `pushTranscript`).
- `app/resources/speech/` (README, manifest example) + `builder.config.cjs` extraResources `speech`.
- i18n: `op.speech.*` (English + Kiswahili). Tests: new `test:speech` (36 checks), 3 speech checks in `test:services`, fake electron got `dialog`/`isPackaged`.

## Checks (run here, Linux, `npm install --ignore-scripts`)
typecheck PASS, build PASS, test:stream PASS, test:services PASS, test:remote PASS, test:main PASS, test:shared PASS (17), test:voice PASS (105), test:detect PASS (33), test:speech PASS (36).

## NOT run / still missing
- `whisper-server.exe` and the speech models (`ggml-base-q5_1.bin`): not in any zip. Put them in `app/resources/speech` (see README.txt there) before `npm run dist`; until then the app shows "not installed".
- Real speech, microphone, the Electron window, splash, Windows installer, `tools/uitest` UI scripts: not run.
- Rebuilt from compiled code: names/comments from the original TypeScript are lost; behaviour was checked only by the tests above.
