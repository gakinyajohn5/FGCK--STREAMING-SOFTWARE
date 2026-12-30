/** Where songs, settings and designs live. Kept apart from the product name, so a rename never moves them. */
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Folder names used by earlier releases. Never rename or remove one. */
export const DATA_FOLDERS = ['fgck-kiserian-studio', 'FGCK Kiserian Studio'];
/** Files that show a folder has been used. activation.txt is left out: a brand-new install has it too. */
export const USED_MARKS = ['studio-state.json', 'settings.json', 'policy.json', 'scenes.json'];

/** The folder with the newest saved data; the first name for a new install. */
export function chooseDataFolder(appData: string): string {
  let best = join(appData, DATA_FOLDERS[0]);
  let newest = 0;
  for (const name of DATA_FOLDERS) {
    for (const file of USED_MARKS) {
      const path = join(appData, name, file);
      if (existsSync(path) && statSync(path).mtimeMs > newest) {
        newest = statSync(path).mtimeMs;
        best = join(appData, name);
      }
    }
  }
  return best;
}
