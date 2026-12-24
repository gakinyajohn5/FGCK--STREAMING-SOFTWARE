# Foundation contracts

Each builder owns their files in `app/renderer/operator/docks/addons/`. Export an `AddonDock` (`shell.ts`); `mount` returns a cleanup function that stops every timer and listener. `shell.ts` catches errors in `mount` and cleanup only, so catch errors inside your own click handlers and timers.

| Need | Use |
|---|---|
| Switch scene, show/hide, mute, record, recording time | `commands` in `commands.ts`. Scene and source commands go live at once, even in Studio Mode. Locked sources are refused (returns false). |
| Countdown ended, video finished, scene switched | `onDockEvent` in `events.ts`; it returns an unsubscribe function. Events fire even when a dock is closed, so subscribe outside `mount` for Rules. |
| Saved settings | `window.dockApi.load(id)` / `save(id, value)`. Load gives null if missing or damaged. Check the shape yourself. |
| Draw on projector/stream | `window.dockApi.send({dock, target, data})`; output page receives it with `window.dockOutput.onMessage`. Every window gets it, so filter by `target`. Nothing is replayed to a window opened later. |
| Types | `app/shared/docks.ts` |

Limits:
- "Video finished" covers local video files that are not looping, not YouTube or Vimeo.
- Bitrate and dropped frames are not sent yet. `StreamHealth` is the type for part two.
- Not provided: serving the TV designer, a file picker for banners, a Settings entry for the marker key. Put these under REQUESTS.
