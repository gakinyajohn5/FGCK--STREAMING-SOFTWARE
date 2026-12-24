import { app } from 'electron';
import { existsSync } from 'fs';
import { join } from 'path';

/**
 * Where ffmpeg lives. Installed app: resources/ffmpeg/ffmpeg.exe (copied in by the installer).
 * Development: the ffmpeg-static package. FGCK_FFMPEG_PATH overrides both (used for testing).
 */
export function resolveFfmpegPath(): string | null {
  const override = process.env.FGCK_FFMPEG_PATH;
  if (override && existsSync(override)) return override;

  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  if (app.isPackaged) {
    const bundled = join(process.resourcesPath, 'ffmpeg', exe);
    return existsSync(bundled) ? bundled : null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('ffmpeg-static') as string | null;
    return path && existsSync(path) ? path : null;
  } catch {
    return null;
  }
}
