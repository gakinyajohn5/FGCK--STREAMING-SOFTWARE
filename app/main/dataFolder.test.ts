import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strictEqual } from 'node:assert';
import { chooseDataFolder } from './dataFolder';

for (const old of ['fgck-kiserian-studio', 'FGCK Kiserian Studio']) {
  const root = mkdtempSync(join(tmpdir(), 'data-'));
  strictEqual(chooseDataFolder(root), join(root, 'fgck-kiserian-studio'), 'new install');
  mkdirSync(join(root, old));
  writeFileSync(join(root, old, 'settings.json'), '{}');
  strictEqual(chooseDataFolder(root), join(root, old), 'upgrade keeps ' + old);
}
console.log('PASS data folder');
