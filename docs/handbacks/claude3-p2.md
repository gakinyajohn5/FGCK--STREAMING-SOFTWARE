# HANDBACK: Part 3, Claude 3 (output pages), Phase 2

**The old Abana Voices backgrounds are not used.** The 30 motion scenes from p1-claude3 stay as they are (nothing in `app/renderer` mentions Abana; `AbanaVoices_round3.zip` was not opened for scenes).

## What is new (all inside `app/renderer/output` and `app/renderer/shared`)
1. **Bilingual first/second.** Uses `extras.bilingual` that already exists. A lyric line is `first // second`: `first` shows the first part, `second` the second part, and a line with no `//` shows as it is. Changing the mode fades like a slide change.
2. **Media slides** (announcement pictures, videos, audio). A slide whose `ref` is `media:<image|video|audio>:<file URL>` is shown full screen while it is live. Use `mediaRef(kind, fileUrl)` from `shared/phase2.ts` to build the ref; the slide itself is `kind: 'blank', lines: []`. Image and video fill the screen (letter-boxed); video plays on the Screen with sound and **muted in the Stream window**; audio plays on the Screen only. Blackout and test pattern hide it. A missing or unreadable file is skipped and the slide shows normally. Only local `file:` URLs are accepted (an internet address is ignored).
3. **Custom photo background.** bgId `photo:<file URL>` (`photoBgId(fileUrl)` builds it; max 100 characters because of the engine's bgId limit). Drawn behind the text with the usual dimmer. A missing photo falls back to the static background.
4. **Green-screen / transparent output.** Reads `extras.output = { screen, stream }` with `'normal' | 'green' | 'transparent'`. Green = pure #00b140, no motion, no dimmer, blackout leaves plain green. Transparent = see-through page. Each window only follows its own setting. **Until the extras contract has this field it stays 'normal'** (see REQUESTS).
5. **Static thumbnails** for the operator picker: `thumbFor(bgId)` gives a CSS gradient, a motion swatch or a photo URL; `drawBackgroundThumb(canvas, bgId)` paints one still frame (motion) or the cropped photo. No animation.
6. `output.html`: CSP now also allows `file:` images and media; new `#photo` and `#media` layers.

## REQUESTS.md lines
```
[claude3] app/shared/extras.ts - add `output: { screen: 'normal'|'green'|'transparent'; stream: 'normal'|'green'|'transparent' }` (default both 'normal') to AppExtras, DEFAULT_EXTRAS and sanitizeExtras - the output page already reads it (shared/phase2.ts readOutputMode); without it green/transparent can never be switched on
[claude3] app/main/windows.ts (Claude 4) - create the Screen window with `transparent: true, backgroundColor: '#00000000'` (frameless) - transparent mode only works if the window itself is transparent; the page paints black in normal mode so nothing changes visibly
[claude3] operator media panel (Claude 2) + a main-process folder listing (Claude 4) - list files in Videos/<shortName>/media as file URLs; to show one, add a slide { kind: 'blank', lines: [], ref: mediaRef(kind, fileUrl) } with APP_ADD_SLIDES; for a photo background use photoBgId(fileUrl) with SET_CHANNEL_BG - slide ref is limited to 200 characters and bgId to 100, so long folder paths will not fit
[claude3] app/main/services/install.ts (Claude 4) - optional: also write a service-log row for blank slides whose ref starts with "media:" - media shown in a service is not logged today
```

## Tested
- Real output page in **headless Chromium** (`node app/renderer/output/uitest/phase2-headless.mjs`, 23 checks): bilingual modes; image, video, audio; Stream window muted; blackout; missing and internet files; photo and its fallback; green (pixel 0,177,64), transparent (alpha 0), back to normal; each window follows its own mode; no page errors.
- Unit checks `node app/renderer/shared/runPhase2Unit.mjs` (10 checks), `npm run test:stream`, `npm run build`, and a typecheck with an Electron stub: all pass.

## Not tested
- The real Electron app and `tools/uitest/run.sh` (no Electron here), so the CPU check with motion on is not re-run. Headless Chromium has no hardware video decoding, so check a real MP4 on the church PC: Chromium's built-in codecs play H.264/AAC in Electron, but I tested with WebM.
- Facts to know: the fade between slides does not cover the media layer (a media slide cuts in). A video's sound is heard on the projector PC only; the stream's sound is still the mixer input, so clip sound reaches the stream only if routed into that input.

## Files in p2-claude3.zip
`app/renderer/output/output.ts`, `output.html`, `uitest/phase2-headless.mjs`; `app/renderer/shared/phase2.ts`, `thumbnails.ts`, `phase2.test.ts`, `runPhase2Unit.mjs`; `REQUESTS-claude3.md`; this file. Unchanged p1-claude3 files are not repeated.
