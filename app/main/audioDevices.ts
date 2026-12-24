import { execFile } from 'child_process';

/** Pulls microphone / mixer names out of `ffmpeg -list_devices true -f dshow -i dummy` output. */
export function parseDshowAudioDevices(output: string): string[] {
  const names: string[] = [];
  let section: 'audio' | 'video' | null = null;
  for (const line of output.split(/\r?\n/)) {
    // Newer ffmpeg: every entry ends with "(audio)" or "(video)"; older: section headers.
    const typed = /"([^"]+)"\s+\((audio|video|none)\)/.exec(line);
    if (typed) {
      if (typed[2] === 'audio') names.push(typed[1]);
      continue;
    }
    if (/DirectShow audio devices/i.test(line)) section = 'audio';
    else if (/DirectShow video devices/i.test(line)) section = 'video';
    else if (section === 'audio' && !/Alternative name/i.test(line)) {
      const old = /\]\s+"([^"]+)"\s*$/.exec(line);
      if (old) names.push(old[1]);
    }
  }
  return [...new Set(names)];
}

/** Windows only. Returns [] elsewhere or if ffmpeg cannot list devices. */
export function listAudioDevices(ffmpegPath: string): Promise<string[]> {
  if (process.platform !== 'win32') return Promise.resolve([]);
  return new Promise((resolve) => {
    execFile(
      ffmpegPath,
      ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'],
      { windowsHide: true, timeout: 10_000 },
      // ffmpeg exits non-zero here by design; the list is on stderr.
      (_error, stdout, stderr) => resolve(parseDshowAudioDevices(`${stdout}\n${stderr}`)),
    );
  });
}
