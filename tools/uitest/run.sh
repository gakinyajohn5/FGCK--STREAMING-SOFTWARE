#!/bin/bash
# Launches the REAL app under a virtual display (Linux), runs one driver, prints the app log.
# usage: tools/uitest/run.sh <driver.mjs> [seconds to wait before the driver, default 16]
# needs: xvfb, a system ffmpeg (FGCK_FFMPEG_PATH overrides), npm run build done first.
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
export FGCK_FFMPEG_PATH="${FGCK_FFMPEG_PATH:-$(command -v ffmpeg)}"
pkill -x electron 2>/dev/null; pkill -x Xvfb 2>/dev/null; sleep 1
rm -rf ~/.config/fgck-kiserian-studio ~/Videos          # clean start; remove this line to test restore
cd "$REPO"
xvfb-run -a -s "-screen 0 1920x1080x24" node_modules/electron/dist/electron --no-sandbox --disable-gpu \
  --use-fake-device-for-media-stream --use-fake-ui-for-media-stream --remote-debugging-port=9222 . > /tmp/electron.log 2>&1 &
sleep "${2:-16}"
( cd "$REPO/tools/uitest" && timeout 90 node "$1" )
echo "--- app log"; cat ~/.config/fgck-kiserian-studio/logs/studio.log 2>/dev/null | cut -c1-200
pkill -x electron; pkill -x Xvfb; true
