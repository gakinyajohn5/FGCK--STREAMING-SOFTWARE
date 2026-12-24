# HANDBACK: Phase 2, Claude 2 (operator screen)

Only `app/renderer/operator/**` and this file are in the zip. Claude 3's package (`shared/phase2.ts`, `shared/motion/`) must be merged before this builds: the operator now imports it, through one file (`core/phase2bridge.ts`).

## What changed
1. **Profile menu** (real data): current profile line, list of saved profiles (radio, tick on the active one), "Save current settings as profile…", "Remove profile" submenu, "Manage…". Applying a profile = `studioApi.setExtras(profile.extras)`; the sound device and projector are changed **only if they differ** from now (so the projector window does not blink and the feed does not restart for nothing); if a stream or recording is running and the sound device would change, it asks first. A profile never holds the stream key, and its server address is **not** applied (it is cut short by design; Settings > Stream stays the place for it).
2. **Service plans menu** (real data): Save current slides as plan…, Open plan (replace slide list, `APP_REPLACE_ALL`, asks first when the list is not empty), Add plan to slide list (`APP_ADD_SLIDES`, never changes what is live), Remove plan, Manage plans…. Lists are refreshed whenever the pointer reaches the menu bar.
3. **"Plans, profiles and backups" window** (File > Manage…): open/add/delete plans, use/delete profiles, list of backups, Back up now (also File > Back up now). Help > Open logs folder works.
4. **English / Kiswahili** switch in Settings > General (kept on this computer only; it does not touch songs or the projector, and is not stored in profiles). Every visible word goes through `core/i18n.ts`: shared `app/i18n/en.json, sw.json` first, then the operator supplement `operator/i18n/en.json, sw.json` (404 keys, all `op.*`). Static HTML keeps its English text and is swapped by exact-text lookup (so Gemini's `check.mjs` convention still holds); text drawn by code uses `t('key')`.
5. **Audio mixer**: *Microphone* is now a real level meter (Web Audio, input chosen in Settings > Audio, matched by label, with dB readout; it only measures, never plays or records). *Master* has the real volume/mute; its meter is labelled as an estimate (mic level after master volume/mute) and shows how the last volume change reached the stream. The sample **Music / Aux channel is removed** and a note says so. Every failure (no device, not allowed, device not found) shows a plain sentence in the mic row and never touches the stream sound. New switch Settings > Audio "Show the microphone level meter" (turn it off if the sound ever cuts out).
6. **Library > Media** tab: lists `Videos/<shortName>/media` (needs REQUEST 1), small previews, **Show** adds `{kind:'blank', lines:[], ref: mediaRef(kind,url)}` with `APP_ADD_SLIDES` (the slide list shows the file name), **As background** (photos) sends `SET_CHANNEL_BG` with `photoBgId(url)` to both outputs. Until REQUEST 1 exists the tab says "not connected yet".
7. **Library > Backgrounds** tab: swatches for the 30 animated backgrounds (`listMotionBackgrounds()`, bgId `motion:<id>`) and the still ones; choose Both / Projector / Stream. Settings > Video also lists the animated ones.
8. **Service log dock** (new, `log`, shown by default, in Docks menu): today's log (file, start time, number of entries), earlier services, buttons **New service**, **Export songs used** (shows the saved path), **Open log folder**. Refreshes shortly after slides change.
9. Small: status bar, camera banner, notices, shortcuts list, hotkey names, dialogs all translated; operator CSP now allows `file:` images/videos (for media previews).

## How to test
`npm install`, `npm run typecheck`, `npm run test:stream`, `npm run build`, then `tools/uitest/run.sh p1-operator-shell.mjs` and `tools/uitest/run.sh p2-operator.mjs` (copy it from `app/renderer/operator/uitest/` into `tools/uitest/`; it needs ffmpeg to make a test photo and video).
By hand: Settings > General > Kiswahili; Service plans > Save current slides as plan…, clear the list, open the plan; Profile > Save…; Audio mixer with a real microphone chosen in Settings > Audio; Library > Media/Backgrounds; Service log dock buttons.

## Results (Linux sandbox, xvfb + ffmpeg)
typecheck OK · test:stream "All checks passed" · build OK · `p1-operator-shell.mjs` 58 PASS, 0 FAIL · `p2-operator.mjs` all PASS (language switch, plan save/open through servicesApi, profile save/apply and "no key in a profile", mic meter moves with a Chromium fake device and shows a message for an unknown one, mute empties the master meter, Settings switch turns the meter off, Media list/preview/Show/As background, 32 background swatches and picking one, service log entries/export/new service). I overlaid Claude 3's package (and a reference `listMedia`, below) on my working copy to run these.

## What I could not test
- **Windows**: the real match between the Windows (DirectShow) device name saved in Settings and the browser's microphone label, and whether opening the same microphone in the operator window next to ffmpeg is always fine. Matching ignores case, "(1234:abcd)" ids and "Default - " prefixes, and accepts a contained name. If it ever disturbs the stream sound, switch the meter off in Settings > Audio.
- **Kiswahili wording** is mine and should be read by a Kiswahili speaker (Gemini / church). Not translated because they come from elsewhere: Pre-service check result lines, service type names, church name, Bible and song text.
- Real playback of a media slide on the projector/stream (output side is Claude 3's), animated backgrounds on the church PC (their CPU note applies), and the audio files kind (`MediaKind 'audio'`): the Media panel lists photos and videos only.
- The service log dock shows the summary the contract gives (file, start, count), not the row contents.
- `app/i18n/check.mjs` reports my `op.*` words as missing because it reads only the shared tables: expected until Gemini merges the supplement (REQUEST 2).
- The operator bundle grew to about 280 KB because `listMotionBackgrounds` lives next to the scene code in `shared/motion`.

## REQUESTS (lines for REQUESTS.md)
[claude2] app/shared/ipc.ts + app/main/index.ts + app/preload/operator.ts (Claude 1): add `listMedia()` to the operator API: `CH.listMedia`, returns `{ ok:true, value: MediaFile[] } | { ok:false, error }` with `MediaFile = { name, kind:'image'|'video', url (file:// URL), sizeBytes }` from `<Videos>/<CHURCH_PROFILE.shortName>/media` (create the folder if missing). The operator already calls `window.studioApi.listMedia` when it exists. Reference code I used for testing (about 30 lines):
```
// ipc.ts
listMedia: 'app:listMedia',                       // in CH
listMedia(): Promise<{ ok: true; value: MediaFile[] } | { ok: false; error: string }>;   // in OperatorApi
export interface MediaFile { name: string; kind: 'image' | 'video'; url: string; sizeBytes: number }
// main/index.ts (needs: import { mkdirSync, readdirSync, statSync } from 'fs'; import { pathToFileURL } from 'url';)
handle(CH.listMedia, () => {
  const dir = join(recordingsDir, 'media');
  const IMAGE = /\.(jpe?g|png|webp|gif|bmp)$/i, VIDEO = /\.(mp4|webm|mov|m4v|mkv)$/i;
  try {
    mkdirSync(dir, { recursive: true });
    const value = readdirSync(dir).filter((n) => IMAGE.test(n) || VIDEO.test(n)).sort((a, b) => a.localeCompare(b)).slice(0, 300)
      .map((name) => ({ name, kind: IMAGE.test(name) ? ('image' as const) : ('video' as const), url: pathToFileURL(join(dir, name)).href, sizeBytes: statSync(join(dir, name)).size }));
    return { ok: true as const, value };
  } catch { return { ok: false as const, error: 'The media folder could not be read.' }; }
});
// preload/operator.ts
listMedia: () => ipcRenderer.invoke(CH.listMedia),
```
[claude2] app/i18n/en.json + sw.json (Gemini): merge `app/renderer/operator/i18n/en.json` and `sw.json` (404 keys, all start with `op.`, same keys in both files, placeholders like `{name}` kept). Please review the Kiswahili. Once merged the operator can drop its own copy (shared tables already win on a clash).
[claude2] tools/uitest (Claude 1): add `app/renderer/operator/uitest/p2-operator.mjs` as `tools/uitest/p2-operator.mjs`.
[claude2] (info, Claude 1) merge order: Claude 3's `shared/phase2.ts` and `shared/motion/` first; `core/phase2bridge.ts` imports `../../shared/motion` and `../../shared/phase2` (`thumbFor` is not used: swatches come from the registry).
