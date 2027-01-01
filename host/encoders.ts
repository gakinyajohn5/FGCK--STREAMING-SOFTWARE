/** H.264 encoders for the stream and recording: graphics card first, processor (x264) as the safe fallback. */
import { execFile } from 'child_process';

export type VideoEncoder = 'h264_nvenc' | 'h264_qsv' | 'h264_amf' | 'libx264';

export const ENCODER_NAMES: Record<VideoEncoder, string> = {
  h264_nvenc: 'NVIDIA NVENC',
  h264_qsv: 'Intel Quick Sync',
  h264_amf: 'AMD',
  libx264: 'Processor (x264)',
};

const SPEED: Record<VideoEncoder, string[]> = {
  h264_nvenc: ['-preset', 'p4', '-rc', 'cbr', '-pix_fmt', 'yuv420p'],
  h264_qsv: ['-preset', 'veryfast', '-pix_fmt', 'nv12'],
  h264_amf: ['-quality', 'speed', '-rc', 'cbr', '-pix_fmt', 'yuv420p'],
  libx264: ['-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-sc_threshold', '0'],
};

export function videoArgs(encoder: VideoEncoder): string[] {
  return ['-c:v', encoder, ...SPEED[encoder], '-r', '30', '-g', '60', '-keyint_min', '60', '-b:v', '2500k', '-maxrate', '2500k', '-bufsize', '5000k'];
}

export type Probe = (encoder: VideoEncoder) => Promise<boolean>;

/** Encodes a few blank frames with the real settings: being listed by FFmpeg does not mean the card is there. */
export const ffmpegProbe = (binary: string): Probe => (encoder) =>
  new Promise((resolve) => {
    const args = ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=black:s=1280x720:r=30', '-frames:v', '10', ...videoArgs(encoder), '-f', 'null', '-'];
    execFile(binary, args, { windowsHide: true, timeout: 10_000 }, (error) => resolve(!error));
  });

export async function detectEncoder(probe: Probe): Promise<VideoEncoder> {
  for (const encoder of ['h264_nvenc', 'h264_qsv', 'h264_amf'] as const) {
    if (await probe(encoder).catch(() => false)) return encoder;
  }
  return 'libx264';
}

/** FFmpeg messages that mean the graphics card encoder itself failed, not the network or the disk. */
export const isEncoderFailure = (line: string): boolean =>
  /nvenc|_qsv|_amf|\bAMF\b|\bMFX\b|Error while opening encoder|No capable devices|Device creation failed/i.test(line);
