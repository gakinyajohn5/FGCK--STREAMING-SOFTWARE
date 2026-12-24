import type { ChildProcess } from 'child_process';

const alive = new Set<ChildProcess>();
let hooked = false;

/** Makes sure a child process (ffmpeg, the speech engine) is killed when the app exits. */
export function guardChild(child: ChildProcess): void {
  alive.add(child);
  child.once('exit', () => alive.delete(child));
  if (hooked) return;
  hooked = true;
  process.on('exit', () => {
    for (const c of alive) {
      try {
        c.kill();
      } catch {
        // already gone
      }
    }
  });
}
