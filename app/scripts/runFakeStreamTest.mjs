import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
await build({ entryPoints: ['app/test/fakeStream.test.ts'], outfile: 'build/test/fakeStream.test.cjs', bundle: true, platform: 'node', format: 'cjs', logLevel: 'warning', external: ['electron'] });
const r = spawnSync(process.execPath, ['build/test/fakeStream.test.cjs'], { stdio: 'inherit' });
process.exit(r.status ?? 1);
