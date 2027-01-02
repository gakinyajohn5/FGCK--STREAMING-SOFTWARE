# Troubleshooting

Steps marked * have not been tested on Windows.

## Installing and building
| Problem | What to do |
|---|---|
| "npm is not recognized" | Install Node.js 22 LTS from nodejs.org, then reopen the window. |
| PowerShell says scripts are disabled | Use Command Prompt (cmd) instead. |
| npm install stops half way | Check the internet and run it again. |
| Red "gyp ERR" text | This is the optional NDI part. If the install finishes, carry on. |
| electron.exe is missing | Download electron-v33.4.11-win32-x64.zip from Electron's GitHub releases and extract it into node_modules\electron\dist, then create node_modules\electron\path.txt containing electron.exe. |
| Build says the activation key or address is missing | Add them first: see tools/license/SETUP.md. |
| Windows says "protected your PC" | The installer is not signed. For your own build: More info, then Run anyway. |

## App and service
| Problem | What to do |
|---|---|
| App does not open | Close it in Task Manager and try again. Try start-safe-graphics.bat for a black or flickering screen. |
| App does not activate | Check the internet and that the Device ID appears in your sheet. |
| No projector picture | Press Windows + P, choose Extend, then pick the projector under "Projector and monitors". * |
| Camera does not show | Close other programs using it, allow camera access in Windows privacy settings, then choose the device again. * |
| No sound | Under "Sound from", choose the sound desk or microphone. Allow microphone access in Windows. * |
| Voice says "not installed" | Run GET-VOICE.ps1, then build again; or choose an online service in the Voice tab. * |
| Stream does not start | Check the internet upload speed and paste the stream key again. * |
| NDI button is greyed out | The optional NDI part was not built, or NDI is not available on this computer. * |
| Other computer cannot open the remote | Put both on the same network or hotspot and allow the app on private networks only. * |

## Updating and uninstalling
Close the app first. When uninstalling, choose **Yes** to keep songs and settings. Back up `%APPDATA%\fgck-kiserian-studio` before big changes. Recordings are in your Videos folder. *
