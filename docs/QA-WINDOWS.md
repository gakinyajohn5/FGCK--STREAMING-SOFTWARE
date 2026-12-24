# Windows Manual QA Checklist (from Gemini, Phase 2)

## Environment and setup
- [ ] Windows PC connected to the operator display and a second display or projector.
- [ ] Sound device (sound desk or microphone) connected and visible in Windows.
- [ ] Working internet with a real RTMPS server address and stream key (YouTube or Facebook test stream).

## Installer and start-up
- [ ] Run the installer on a clean PC; desktop shortcut appears; app opens.
- [ ] Normal start and `start-safe-graphics.bat` both work.
- [ ] Operator window and projector window open on the right screens; the projector never shows the controls.

## Display, Studio Mode and show controls
- [ ] Projector fills the second monitor with no border. Unplug it: the picture moves to a window. Plug it back: it returns.
- [ ] Studio Mode: pick a slide in Preview, press Show now, Live changes (and fades if Fade is chosen).
- [ ] Service plans: save a plan, reload it, slides come back.
- [ ] Notices loop: start, see notices rotate, stop, the old slide list returns.

## Sound, camera, Bible
- [ ] Choose the sound device. Speak: the meter moves. Mute and volume affect the stream and the recording, not the projector.
- [ ] Camera: choose a camera, the "Show it?" question appears, answer Stream, it shows only on the stream. Unplug it: nothing breaks.
- [ ] Bible: John 3:16, Yohana 3:16 and a word search ("shepherd") all work; first start installs the full Bible.

## Streaming, recording, failure
- [ ] Start a real stream: chip says LIVE, platform shows the picture and hears the sound. Stop cleanly.
- [ ] Start recording alone and while streaming. The file in Videos/FGCK Kiserian plays with sound, in sync.
- [ ] Pull the internet cable for 2 minutes: projector unaffected, recording continues, chip shows reconnecting, stream returns by itself.
- [ ] Power cut: switch the PC off mid-service, restart: slides and settings return; start stream and recording again.
- [ ] Phone remote and stage display (when built): PIN works, wrong PIN refused.
