# Setting up and fixing problems

For the developer (Nodefinity Developers). Church computers need only Setup.exe.

## 1. Downloads

| What | Link | Where it goes |
|---|---|---|
| Node.js 22 LTS | https://nodejs.org | Install on your computer |
| GitHub Desktop | https://desktop.github.com | Install on your computer |
| Speech engine: whisper-bin-x64.zip | https://github.com/ggml-org/whisper.cpp/releases | Copy whisper-server.exe and all .dll files into app\resources\speech |
| Speech model: ggml-base-q5_1.bin (about 60 MB) | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin | app\resources\speech\models |
| Electron and FFmpeg | No link needed: npm install downloads them | node_modules (leave it alone) |
| Electron, only if it fails to download | https://github.com/electron/electron/releases/tag/v33.4.11 | See problem 3 |

The speech engine and model must be in place **before** you build. They are then inside Setup.exe.

## 2. Build the installer

1. Put the project in a short folder with no spaces, such as C:\dev\fgck.
2. Open that folder, click the address bar, type cmd and press Enter.
3. Run these one at a time:

       npm install
       npm run dist

4. Setup.exe is in the release folder.

To only try the app, double-click start.bat.

## 3. Problems and fixes

**1. "Node.js is not installed" or "npm is not recognized".** Install Node.js 22 LTS, then close and reopen the window.

**2. PowerShell says running scripts is disabled.** Use cmd instead (step 2 above).

**3. electron.exe is missing.** Download electron-v33.4.11-win32-x64.zip from the link above, then run in PowerShell, inside the project folder:

    Expand-Archive -Path "$HOME\Downloads\electron-v33.4.11-win32-x64.zip" -DestinationPath node_modules\electron\dist
    Set-Content -NoNewline -Path node_modules\electron\path.txt -Value "electron.exe"

**4. Red "gyp ERR" text during npm install.** This is the optional NDI part. If the install finishes, carry on.

**5. Black or flickering picture.** Close the app and open start-safe-graphics.bat.

**6. Speech says "not installed".** A file from the table is missing or in the wrong folder. Add it and build again. Installed copies need the new Setup.exe.

**7. No projector picture.** Press Windows + P, choose Extend, then choose the projector under "Projector and monitors".

**8. No sound online.** Under "Sound from", choose the sound desk or microphone.

**9. Windows says "protected your PC".** The installer is not signed. For your own build, click More info, then Run anyway.

**10. npm install stops half way.** Check the internet and run it again.

**11. git push is refused (403).** The sign-in or token cannot write. Use GitHub Desktop and sign in through the browser. Never paste a token into a chat or a file.

**12. GitHub refuses a large file.** It blocks files over 100 MB. Do not upload node_modules, release or models.

## Tutorial and computer check

Both open on first start and are in the Help menu. Run the computer check on each church computer.

## 4. Before giving it to a church

Install Setup.exe on a computer that has never had your files. Test the projector, sound, camera, recording, streaming and speech.
