# HANDBACK - Claude 3 (output pages), Phase 1 + Phase 2 combined

Files: `app/renderer/output/**`, `app/renderer/shared/**`, `tools/uitest/motion-scenes.mjs`. Nothing else touched (`extras.ts`, `windows.ts` untouched).

## 1. Are the 30 backgrounds the church's own? YES - all 30, none new

I ported the church's old page (BACKGROUNDS list, old lines 2303-2345; drawing functions and RENDERERS, old lines 4635-5764). Evidence:

- **List check:** my registry was compared by script with the old list: 30 of 30 have identical id, name, category and swatch colours.
- **Pixel check:** the original drawing code and my TypeScript port were run side by side at 4 different times each (t = 0, 1.7, 6, 23.3 s). **30 of 30 are pixel-identical** (max difference 0).
- The only code changes are TypeScript types and `export`. The three point arrays and `drawRadialBg` are shared in `common.ts`. No "Abana" word and no network call anywhere in `output/` or `shared/` (checked by `runPhase2Unit.mjs`).
- **Scenes that are NOT ports of an old one: none.**
- Not ported on purpose: the old page's custom-photo / verse-image backgrounds (they are replaced by the Phase 2 photo backgrounds).

**Naming note:** I kept the old ids, so the id you send is `motion:<old id>`, e.g. `SET_CHANNEL_BG ... bgId: 'motion:jesusCarryingCross'`. The `sacred-01`-style ids are the engine's *static* backgrounds with the same names; each scene uses its static twin when motion is switched off (`extras.motion.enabled=false`). They are not new ids for the scenes.

| # | Old id (old page) | Name | Category | bgId to send | Static twin (motion off) | File -> function | Same as old list |
|---|---|---|---|---|---|---|---|
| 1 | `jesusCarryingCross` | Jesus Carrying Cross | sacred | `motion:jesusCarryingCross` | `sacred-01` | `shared/motion/sacred.ts` → `bgJesusCarryingCross` | yes |
| 2 | `calvaryThreeCrosses` | Calvary Three Crosses | sacred | `motion:calvaryThreeCrosses` | `sacred-02` | `shared/motion/sacred.ts` → `bgCalvaryThreeCrosses` | yes |
| 3 | `emptyTombResurrection` | Empty Tomb Glory | sacred | `motion:emptyTombResurrection` | `sacred-03` | `shared/motion/sacred.ts` → `bgEmptyTombResurrection` | yes |
| 4 | `crownOfThornsLight` | Crown of Thorns & Light | sacred | `motion:crownOfThornsLight` | `sacred-04` | `shared/motion/sacred.ts` → `bgCrownOfThornsLight` | yes |
| 5 | `doveHolySpirit` | Descending Dove & Glory | sacred | `motion:doveHolySpirit` | `sacred-05` | `shared/motion/sacred.ts` → `bgDoveHolySpirit` | yes |
| 6 | `stainedGlassCathedral` | Stained Glass Sanctuary | sacred | `motion:stainedGlassCathedral` | `sacred-06` | `shared/motion/sacred.ts` → `bgStainedGlassCathedral` | yes |
| 7 | `gethsemaneOliveNight` | Gethsemane Prayer Light | sacred | `motion:gethsemaneOliveNight` | `sacred-07` | `shared/motion/sacred.ts` → `bgGethsemaneOliveNight` | yes |
| 8 | `shepherdStarryHills` | Bethlehem Starry Hills | sacred | `motion:shepherdStarryHills` | `sacred-08` | `shared/motion/sacred.ts` → `bgShepherdStarryHills` | yes |
| 9 | `neonSquareTunnel` | Neon Square Tunnel | tunnels | `motion:neonSquareTunnel` | `tunnels-01` | `shared/motion/tunnels.ts` → `bgNeonSquareTunnel` | yes |
| 10 | `neonTriangleTunnel` | Neon Triangle Tunnel | tunnels | `motion:neonTriangleTunnel` | `tunnels-02` | `shared/motion/tunnels.ts` → `bgNeonTriangleTunnel` | yes |
| 11 | `neonHexTunnel` | Neon Hexagon Tunnel | tunnels | `motion:neonHexTunnel` | `tunnels-03` | `shared/motion/tunnels.ts` → `bgNeonHexTunnel` | yes |
| 12 | `neonCrossTunnel` | Neon Cross Tunnel | tunnels | `motion:neonCrossTunnel` | `tunnels-04` | `shared/motion/tunnels.ts` → `bgNeonCrossTunnel` | yes |
| 13 | `synthRingWarp` | Synthwave Ring Warp | tunnels | `motion:synthRingWarp` | `tunnels-05` | `shared/motion/tunnels.ts` → `bgSynthRingWarp` | yes |
| 14 | `chromaticArchway` | Chromatic Archway | tunnels | `motion:chromaticArchway` | `tunnels-06` | `shared/motion/tunnels.ts` → `bgChromaticArchway` | yes |
| 15 | `cyberGridCorridor` | Cyber Grid Corridor | tunnels | `motion:cyberGridCorridor` | `tunnels-07` | `shared/motion/tunnels.ts` → `bgCyberGridCorridor` | yes |
| 16 | `starfieldInward` | Starfield Warp Inward | tunnels | `motion:starfieldInward` | `tunnels-08` | `shared/motion/tunnels.ts` → `bgStarfieldInward` | yes |
| 17 | `darkBlueCross` | Dark Blue Cross | worship | `motion:darkBlueCross` | `worship-01` | `shared/motion/worship.ts` → `bgDarkBlueCross` | yes |
| 18 | `neonPurpleLines` | Neon Purple Lines | worship | `motion:neonPurpleLines` | `worship-02` | `shared/motion/worship.ts` → `bgNeonPurpleLines` | yes |
| 19 | `neonTealOrange` | Neon Teal & Orange | worship | `motion:neonTealOrange` | `worship-03` | `shared/motion/worship.ts` → `bgNeonTealOrange` | yes |
| 20 | `swirlingBlueInk` | Swirling Blue Ink | worship | `motion:swirlingBlueInk` | `worship-04` | `shared/motion/worship.ts` → `bgSwirlingBlueInk` | yes |
| 21 | `magentaRays` | Magenta Rays | worship | `motion:magentaRays` | `worship-05` | `shared/motion/worship.ts` → `bgMagentaRays` | yes |
| 22 | `plexusConstellation` | Plexus Constellation | worship | `motion:plexusConstellation` | `worship-06` | `shared/motion/worship.ts` → `bgPlexusConstellation` | yes |
| 23 | `liquidMeshGradient` | Liquid Mesh Gradient | worship | `motion:liquidMeshGradient` | `worship-07` | `shared/motion/worship.ts` → `bgLiquidMeshGradient` | yes |
| 24 | `auroraBorealisWave` | Aurora Borealis Wave | worship | `motion:auroraBorealisWave` | `worship-08` | `shared/motion/worship.ts` → `bgAuroraBorealisWave` | yes |
| 25 | `goldenParticles` | Golden Particles | worship | `motion:goldenParticles` | `worship-09` | `shared/motion/worship.ts` → `bgGoldenParticles` | yes |
| 26 | `velvetVioletWaves` | Velvet Violet Waves | worship | `motion:velvetVioletWaves` | `worship-10` | `shared/motion/worship.ts` → `bgVelvetVioletWaves` | yes |
| 27 | `cathedralLightBeams` | Cathedral Light Beams | worship | `motion:cathedralLightBeams` | `worship-11` | `shared/motion/worship.ts` → `bgCathedralLightBeams` | yes |
| 28 | `prismBokeh` | Prism Bokeh | worship | `motion:prismBokeh` | `worship-12` | `shared/motion/worship.ts` → `bgPrismBokeh` | yes |
| 29 | `emberRising` | Ember Rising | worship | `motion:emberRising` | `worship-13` | `shared/motion/worship.ts` → `bgEmberRising` | yes |
| 30 | `midnightGrid` | Midnight Grid | worship | `motion:midnightGrid` | `worship-14` | `shared/motion/worship.ts` → `bgMidnightGrid` | yes |

## 2. Dimmer fix (scenes were too dark)

Motion scenes now get **only the operator's dimmer** (0-80 %). Before, the engine also added the static twin's built-in overlay (0.30-0.42) on top. Static backgrounds are unchanged (still operator + built-in overlay). Done in `output/output.ts` after the engine renders, with two new headless checks (motion = exactly 0.25 at dimmer 25; static stays above 0.25). Average brightness of the 30 Stream stills is now 22 (range 3-66, grey level 0-255); scenes are clearly recognisable.
Note: photo backgrounds still get the engine's overlay (0.45 via the `verse-01` look). Not changed because you only asked for motion; tell me if photos should follow the same rule.

## 3. What Phase 2 contains (all kept)

- **Bilingual** (`extras.bilingual` both/first/second): lines are `first // second`; lines without `//` show unchanged.
- **Media slides:** slide `{kind:'blank', lines:[], ref:'media:image|video|audio:<file URL>'}`. Image/video full screen (cut, no fade), audio is silent picture-wise. Sound plays on the Screen only; the Stream window plays video muted and ignores audio. Missing files and internet addresses are ignored (the slide then shows normally). Blackout hides media.
- **Photo backgrounds:** bgId `photo:<file URL>` (max 100 characters). A missing photo falls back to a static background.
- **Green / transparent output:** green is exactly #00b140, transparent is alpha 0; no motion, no dimmer; blackout in green leaves plain green. Each window reads only its own field.
- **Thumbnails:** `shared/thumbnails.ts` - `thumbFor(bgId)` and `drawBackgroundThumb(canvas, bgId)` (still frame at t=6 s, no timers).
- **Fade / cut and motion frame rate** come from `window.outputApi.getExtras()` / `onExtras()`. Motion is drawn with a timer (not requestAnimationFrame) because the offscreen Stream window never gets rAF; only the Screen window pauses when hidden.
- Helpers for the operator: `shared/motion` (`MOTION_BACKGROUNDS`, `listMotionBackgrounds()`, `findMotion()`), `shared/phase2.ts` (`mediaRef`, `photoBgId`, ...).

## 4. Gate results (this sandbox: Linux, 1 CPU core, no GPU, virtual display)

| Gate | Result |
|---|---|
| `npm install` | OK |
| `npm run typecheck` | OK |
| `npm run test:stream` | All checks passed |
| `npm run build` | OK |
| `node app/renderer/shared/runPhase2Unit.mjs` | 17/17 |
| `node app/renderer/output/uitest/phase2-headless.mjs` (real built page, stub `outputApi`) | 27/27 |
| `tools/uitest/run.sh motion-scenes.mjs` (real app) | all PASS (see below) |
| `tools/uitest/run.sh smoke-extras.mjs` | All extras checks passed (7/7) |
| `tools/uitest/run.sh regress-song-bible.mjs` | Ran to the end, exit 0. This driver only prints the operator's state (song slides, Bible John 3:16, LIVE marker, app log) and has no PASS/FAIL lines, so "exit 0 and expected slides present" is all I can say. |

**motion-scenes.mjs:** (1) each `motion:<id>` set on the Stream: the Stream window reports that scene, runs, no error, and a still from it is not blank - 30/30. (2) A 36 s recording through the real feeder while cycling all 30 scenes (1 s each): 1085/1085 frames not blank, 29/29 scene switches visible. (3) CPU below.

**CPU (Electron processes, % of ONE core; this sandbox has one core, software rendering):** static background 2 % - motion on 1 output (Stream) 64 % - motion on 2 outputs (Screen + Stream) 100 % (core full). This is a worst case with no GPU; please re-measure on the church PC. If it is too heavy there, set `extras.motion.fps` to 15 (the page follows it live).

## 5. Known test-only issues (left as they are)

- `motion-scenes.mjs` holds each scene 1 s (about 36 s recording). A 5 s recording of all 30 scenes (165 ms each) drops the short slots on this 1-core machine because the feeder drops frames under load; `MOTION_HOLD_MS=165` runs that variant. The recording is >= 5 s.
- The per-scene frames the driver saves from the recording (`/tmp/rec-<n>-<id>.png`) can be off by up to a keyframe (seeks snap to keyframes). The per-scene stills from the Stream window (`/tmp/motion-<id>.png`) are the exact ones.

## REQUESTS (for Claude 1 / you to apply)

```
[claude3] app/shared/extras.ts - add `output: { screen: 'normal'|'green'|'transparent'; stream: 'normal'|'green'|'transparent' }` (default both 'normal') to AppExtras, DEFAULT_EXTRAS and sanitizeExtras. The output page already reads it (shared/phase2.ts readOutputMode); until then every window stays 'normal'.
[claude3] app/main/windows.ts - create the Screen window with `transparent: true, backgroundColor: '#00000000'` (frameless). Needed for transparent mode; the page paints black in normal mode.
[claude3] operator media panel (Claude 2) + main-process listing of Videos/<shortName>/media as file URLs (Claude 4) - add with APP_ADD_SLIDES { kind:'blank', lines:[], ref: mediaRef(kind,url) }; photo background via photoBgId(url). ref max 200, bgId max 100 characters.
[claude3] operator background picker (Claude 2) - list the 30 scenes with listMotionBackgrounds() (name, category, swatch) and send bgId `motion:<id>`; use thumbFor(bgId) / drawBackgroundThumb() for previews.
```
