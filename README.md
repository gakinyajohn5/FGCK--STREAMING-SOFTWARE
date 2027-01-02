# NodeFinity Church Studio


**Something not working? Read [TROUBLESHOOTING.md](TROUBLESHOOTING.md).**
A Windows desktop app (Electron) for showing songs and Scripture on the church projector and live stream, and for recording the service.

- **Church operator:** read the [Sunday guide](READ-ME-FIRST.txt) and [what is new](SUNDAY-GUIDE.txt).
- **Developer:** read `DEVELOPER-NOTES.md`. Quick start: `npm install`, then `npm start` (or double-click `start.bat`).

## What you get

| Part | What it does, in plain words |
|---|---|
| Song and Scripture slides | Keeps track of the slide on the preview, the slide that is live, and what the projector and the stream each show |
| Backgrounds | 32 ready backgrounds: 8 sacred scenes, 8 neon tunnels, 14 worship looks, 2 calm ones for Scripture. You can also use your own photo |
| Bible and songs | Looks up verses and prepares song words, including English and Kiswahili on one line |
| Notices loop | Rotates your announcements on a timer |
| Pre-service check | Reminds you of things to look at before going live, such as a blackout left on or a camera showing |
| Service types | One-click setups: Praise & Worship, Sermon & Scripture, Notices & Giving, Choir / Special Item |
| Live stream and recording | Sends the service online and saves a copy on the computer at the same time |

## Good to know about the live stream

- **If the internet drops, the projector keeps going.** The stream tries again by itself, waiting a little longer each time, up to 30 seconds. The recording keeps saving the whole time.
- **The recording is saved in 10-minute pieces.** If the power goes off, the pieces already saved can still be played.
- **Keep your stream key private.** It is never written to any log or shown back on screen. Still, only trusted people should log in to the church computer.
- **The computer works harder** while streaming and recording together. Do a full practice run before a Sunday.

## Backgrounds

The backgrounds are still pictures made from colours that match each scene (for example "Calvary Three Crosses" or "Neon Square Tunnel"). The moving versions from the old studio page are not included yet. If a background name is ever wrong or missing, the screen falls back to the first sacred one instead of going blank.

## Camera

`shell/cameraWatch.ts` is now included: it notices a camera and asks before showing it.

## For the person setting it up

1. Install Node.js 20 or newer from nodejs.org.
2. FFmpeg comes with `npm install`; there is nothing to install by hand.
3. In this folder run:
   ```
   npm install
   npm run typecheck
   ```
   No red errors means everything fits together.

### Folder guide

```
types.ts                    Shared definitions (do not edit)
config/churchProfile.ts     Church name, languages, service types (do not edit)
state/reducer.ts            Slide and output changes
state/verseParser.ts        Understands typed or spoken verse references
render/backgrounds.ts       The backgrounds
render/outputs.ts           Works out what the projector and stream show
services/bibleStore.ts      Offline Bible and songs
services/aiClient.ts        Optional online helper for songs and translations
shell/preflightCheck.ts     Pre-service checks
shell/presets.ts            Service types and recovery helpers
shell/announcementLoop.ts   Notices loop
host/streamRunner.ts        Stream and recording
host/ipcBridge.ts           Messages between the control screen, the outputs and the streamer
```

### Connecting the streamer

```ts
import { StreamRunner } from './host/streamRunner';
import { IpcBridge } from './host/ipcBridge';
import { reduce, INITIAL_STATE } from './state/reducer';

let state = INITIAL_STATE;
const listeners = new Set<() => void>();
const store = {
  getState: () => state,
  dispatch: (event) => { state = reduce(state, event); listeners.forEach((l) => l()); },
  subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); },
};

const media = {
  streamInputArgs: ['-i', 'udp://127.0.0.1:23001'],
  recording: { directory: 'D:/FGCK/recordings', inputArgs: ['-i', 'udp://127.0.0.1:23002'], segmentSeconds: 600 },
};

const bridge = new IpcBridge(store, new StreamRunner(), media);
```

Then call `bridge.attach(peer)` for the control screen, the Stream output and the Screen output, and `await bridge.dispose()` when the app closes.

- The stream and the recording are two separate FFmpeg processes and each needs its own video feed, so have the mixer publish two local feeds (two UDP ports above).
- The server address must start with `rtmps://`.
- FFmpeg receives the stream key as a command-line argument, so other users logged in to the same PC could see it in the process list.
- The notices loop (`AnnouncementLoop`) only decides what to show. The host still has to draw it.
