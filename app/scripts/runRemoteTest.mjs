// Bundles and runs the phone remote tests (real HTTP, no Electron needed).
// usage: node app/scripts/runRemoteTest.mjs
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
await build({ bundle: true, platform: 'node', format: 'cjs', logLevel: 'warning', entryPoints: ['app/main/remote/remote.test.ts'], outfile: 'build/test/remote.test.cjs' });
const r = spawnSync(process.execPath, ['build/test/remote.test.cjs'], { stdio: 'inherit' });
process.exit(r.status ?? 1);
