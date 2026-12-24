# MERGE REPORT (Claude 1)
Merged into the base in this order: AI 2 (inside a1_2_finished_work.zip), AI 3, AI 5, AI 4, AI 1. No file was changed by two zips, so there were no conflicts.

## Merge edits made (from the REQUESTS lines)
- app/shared/scenes.ts: `ndi` added to SourceType, TYPES, "full stage" and "contain" lists; catalog entry now `state:'now'`.
- operator.ts: `initDetections()` and `initVoice()` called. index.html: `#dock-detections` section added; CSP now allows `worker-src 'self' blob:` and `'wasm-unsafe-eval'`.
- voice.ts: transcripts are also sent to AI 5's `pushTranscript(text, final)`, so the Detections panel receives the heard text.
- package.json: scripts test:main, test:shared, test:voice, test:detect; optionalDependency @stagetimerio/grandiose 0.2.1; devDependency jsdom.
- build.mjs: esbuild entry for app/voice/worker.ts. builder.config.cjs: grandiose in `files` and `asarUnpack`.
- i18n: AI 5's `op.det.*` keys added to operator/i18n/en.json. AI 4's voice strings still use its own `vt()` (not moved into the JSON). sw.json unchanged.
- sourceLayers.ts (AI 3): `new ImageData(new Uint8ClampedArray(bytes), w, h)`, a typing fix only.

## NOT run (no network / no Electron here)
npm install, npm run build, npm run test:*, UI tests, anything on Windows. Typecheck was run in a relaxed mode (no Node types): the only errors left are missing Node/Electron types (`__dirname`, `Electron` namespace, `unref`), not code errors.

## Known issues to check on your computer
1. AI 4's voice dock has its own verse parser and suggestion cards AND AI 5's Detections panel now also gets the text: you may see two suggestions for one verse. Decide which to keep (AI 5's panel is the fuller one).
2. Done in the finishing pass: NDI on/off button in the Sources dock toolbar; Preview and Live boxes now use mountOutputPreview (old drawing kept as fallback). Both are untested.
3. AI 5 loads the KJV only unless `initDetections({ loadBible, listTranslations })` is given the app's own loaders.
4. Check the scripture slide format used by AI 5 against what the Bible tab creates.
5. Run first: npm install, npm run typecheck, npm run build, npm run test:stream, test:main, test:shared, test:voice, test:detect, then tools/uitest scripts.
