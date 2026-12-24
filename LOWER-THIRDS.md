# Animated Lower Thirds (built in)

Tool: "Animated Lower Thirds with dockable Control Panel" by noeal-dac (MIT licence, in app/resources/lower-thirds/LICENSE). The OBS-only hotkey script was left out.

## Use
1. Controls dock > **Lower thirds**. The app adds a web source "Animated Lower Thirds" on TOP of the active scene (it goes live at once) and opens the **control panel** window.
2. In the panel, type the name/title, press the show button; it slides in over the projector and the stream. Hide it in the panel, or hide the source in Sources/Layers.
3. Panel settings (fonts, colours, logos) are remembered on this computer.

## How it works
The app serves the tool's folder on 127.0.0.1 only (port 48731, or the next free one; GET only; nothing outside the folder). The panel and the on-screen page need the same address to talk (BroadcastChannel), which is why they are not opened as plain files.

## Limits
- The small Preview box shows a grey label for web sources (it does not load the page a second time), so you see the lower third only on the real Projector/Stream outputs and in the Live boxes if they load web pages.
- Not run here: the real app window. Server, address and safety checks are in `npm run test:services` (6 checks, pass).
