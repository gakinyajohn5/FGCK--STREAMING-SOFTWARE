# Merge notes (after Phase 2 round 1)

## In this build
- Claude 1: phone remote with PIN (`app/main/remote`, `app/renderer/remote`) and singers' stage display (`app/renderer/stage`). Remote starts ON; Windows asks once about the firewall: choose Private networks.
- Claude 2 (Phase 2): profiles/plans menus wired to services, i18n switch, media panel, service log dock, mic meter, background picker.
- Claude 3 (full): the church's 30 animated backgrounds (same ids and names as the old page; all 30 mapped), fade transition, bilingual modes, media slides, photo backgrounds, green/transparent output (page side only).
- Claude 4: services (mixer, stats, profiles, plans, service log, backups). Speech research done (`docs/speech-spike.md`), NOT built.
- Gemini: full KJV pack, Bible tools, Kiswahili strings (partial), QA checklist.

## Integration changes by Claude 1/lead
- `extras.output` ('normal'|'green'|'transparent' per output) added; motion default is now **15 fps** (CPU). Transparent projector window NOT done (needs a frameless transparent window; not needed unless OBS/vMix is used).
- `listMedia()` added (IPC, preload, main): lists pictures/videos in `Videos/<church>/media`.
- Mixer applies at once on `setExtras`. Full KJV installs itself on first run.

## Tests that pass
typecheck, test:stream, test:services, test:remote (85), phase2-headless (27), and real-app drivers: smoke-extras, p1-operator-shell, p2-operator (39), services-check, check-full-bible, remote-pin (19), motion-scenes (30/30 scenes drawn, recording frames all non-blank).
Known test limitation: motion-scenes "scene switches seen in recording" is 23/29 on a 1-core sandbox (heuristic); scene stills are all correct.

## Open
- Kiswahili: 86 interface strings and the Swahili guide still need translating (Gemini pack sent; no answer yet). Swahili Bible needs a licence decision.
- Spoken verses: waiting for the user's decisions in `docs/speech-spike.md` section 10.
- CPU: motion on 1 output ~74% and on 2 outputs ~100% of ONE sandbox core without GPU. Must be measured on the church PC. Consider motion off for the Stream.
- Everything needs a real Windows test: RTMPS, DirectShow audio, projector, GPU, firewall prompt, installer.
