# Build and verification status

This package contains the merged FGCK Kiserian Studio source, including the dock startup/render initialization changes documented in `DOCK-FIX-NOTES.md`.

A compiled Windows installer/executable is **not included**. The build environment used to prepare this package could not complete dependency installation, so a successful TypeScript check and production build could not be verified here.

## Build and run on Windows

1. Install Node.js LTS from https://nodejs.org.
2. Extract this ZIP to a writable folder.
3. Double-click `BUILD-WINDOWS.bat`.
4. On first run, keep the computer connected to the internet while npm installs dependencies. The script runs the TypeScript check, builds the app, and launches it.

To create a Windows installer on a Windows build machine after dependencies are installed, run:

```bat
npm run dist
```

The installer output is written by electron-builder under `dist/`.
