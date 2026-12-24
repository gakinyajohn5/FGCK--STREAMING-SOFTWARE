// Bundles and runs the Claude 4 services tests (no Electron needed): unit tests, then the wiring test with a fake electron.
// usage: node app/test/runServicesTest.mjs
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
const common = { bundle: true, platform: 'node', format: 'cjs', logLevel: 'warning' };
await build({ ...common, entryPoints: ['app/test/services.test.ts'], outfile: 'build/test/services.test.cjs', external: ['electron'] });
await build({ ...common, entryPoints: ['app/test/servicesWiring.test.ts'], outfile: 'build/test/servicesWiring.test.cjs', alias: { electron: './app/test/fakeElectron.ts' } });
let status = 0;
for (const f of ['services.test.cjs', 'servicesWiring.test.cjs']) {
  const r = spawnSync(process.execPath, [`build/test/${f}`], { stdio: 'inherit' });
  if (r.status !== 0) status = r.status ?? 1;
}
process.exit(status);
