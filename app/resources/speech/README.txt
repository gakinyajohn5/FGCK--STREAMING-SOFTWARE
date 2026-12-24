Spoken-verse suggestions (AI Bible detection): files that go INSIDE the installer.
Nothing here is downloaded by the app or by the build. Put the files here yourself, then run the installer build.

  resources/speech/whisper-server.exe      whisper.cpp server, Windows x64 CPU build (plus any .dll files it needs, same folder)
  resources/speech/models/ggml-base-q5_1.bin   the base model (about 57 MB)
  resources/speech/manifest.json           optional but recommended: SHA-256 of each file (see manifest.example.json)

If whisper-server.exe is missing the installer is built without speech and the app shows "not installed" for it.
A bigger model (ggml-small-q5_1.bin) is NOT bundled; the operator copies it from a USB stick with "Copy model from USB".
