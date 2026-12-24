#!/bin/bash
# Real Electron + virtual display (Linux): the no-prompt capture recipes against the real app/main/capture.ts.
# needs: node_modules (electron, esbuild) and xvfb. If a window manager (openbox, fluxbox, ...) is installed it is used so windows can be listed.
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
H="$REPO/tools/uitest/capture-harness"
OUT="$(mktemp -d)"
cd "$REPO"
node -e "
const {buildSync}=require('esbuild');
buildSync({entryPoints:['$H/main.ts'],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:'$OUT/main.cjs'});
buildSync({entryPoints:['$H/preload.ts'],bundle:true,platform:'node',format:'cjs',external:['electron'],outfile:'$OUT/preload.cjs'});
" || exit 1
cp "$H/page.html" "$OUT/page.html"
WM=""; for w in openbox fluxbox icewm twm; do command -v $w >/dev/null && WM="$w" && break; done
# Run twice: a normal window, then a hidden offscreen window (what the stream picture window is).
for MODE in 0 1; do
  HARNESS_OFFSCREEN=$MODE xvfb-run -a -s "-screen 0 1280x800x24" bash -c "${WM:+$WM &} sleep 1; timeout 90 node_modules/electron/dist/electron --no-sandbox --disable-gpu --disable-dev-shm-usage $OUT/main.cjs" 2>&1 | grep -v "bus.cc\|Openbox-Message"
done
