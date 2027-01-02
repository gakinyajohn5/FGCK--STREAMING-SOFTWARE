// Bundles the app with esbuild into ./build (main, preloads, renderers, church profile).
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

await import('./addBackgrounds.mjs'); // your own backgrounds from my-backgrounds/
rmSync('build', { recursive: true, force: true });
mkdirSync('build', { recursive: true });

const common = { bundle: true, sourcemap: false, logLevel: 'warning', legalComments: 'none' };

await build({ ...common, entryPoints: ['app/main/index.ts'], outfile: 'build/main/index.js', loader: { '.txt': 'text' }, platform: 'node', format: 'cjs', target: 'node20', external: ['electron', 'ffmpeg-static'] });
await build({ ...common, entryPoints: ['app/preload/operator.ts'], outfile: 'build/preload/operator.js', platform: 'node', format: 'cjs', target: 'node20', external: ['electron'] });
await build({ ...common, entryPoints: ['app/preload/output.ts'], outfile: 'build/preload/output.js', platform: 'node', format: 'cjs', target: 'node20', external: ['electron'] });
await build({ ...common, entryPoints: ['app/renderer/operator/operator.ts'], outfile: 'build/renderer/operator/operator.js', platform: 'browser', format: 'iife', target: 'chrome120' });
await build({ ...common, entryPoints: ['app/voice/worker.ts'], outfile: 'build/renderer/voice/worker.js', platform: 'browser', format: 'iife', target: 'chrome120' });
await build({ ...common, entryPoints: ['app/renderer/output/output.ts'], outfile: 'build/renderer/output/output.js', platform: 'browser', format: 'iife', target: 'chrome120' });
// Phone remote and singers' stage pages: served by the LAN server in the main process, so no preload and no Node.
await build({ ...common, entryPoints: ['app/renderer/remote/remote.ts'], outfile: 'build/renderer/remote/remote.js', platform: 'browser', format: 'iife', target: 'chrome100' });
await build({ ...common, entryPoints: ['app/renderer/stage/stage.ts'], outfile: 'build/renderer/stage/stage.js', platform: 'browser', format: 'iife', target: 'chrome100' });
// The church name used by the installer comes from the same CHURCH_PROFILE as the app.
await build({ ...common, entryPoints: ['config/churchProfile.ts'], outfile: 'build/profile.cjs', platform: 'node', format: 'cjs' });

cpSync('app/renderer/operator/index.html', 'build/renderer/operator/index.html');
cpSync('app/renderer/operator/styles.css', 'build/renderer/operator/styles.css');
cpSync('app/data', 'build/renderer/data', { recursive: true });
cpSync('app/assets', 'build/assets', { recursive: true });
cpSync('app/renderer/output/output.html', 'build/renderer/output/output.html');
mkdirSync('build/renderer/remote', { recursive: true });
mkdirSync('build/renderer/stage', { recursive: true });
mkdirSync('build/renderer/preacher', { recursive: true });
mkdirSync('build/renderer/team', { recursive: true });
await build({ ...common, entryPoints: ['app/renderer/team/team.ts'], outfile: 'build/renderer/team/team.js', platform: 'browser', format: 'iife', target: 'chrome100' });
for (const f of ['team.html', 'team.css']) cpSync(`app/renderer/team/${f}`, `build/renderer/team/${f}`);
await build({ ...common, entryPoints: ['app/renderer/preacher/preacher.ts'], outfile: 'build/renderer/preacher/preacher.js', platform: 'browser', format: 'iife', target: 'chrome100' });
for (const f of ['preacher.html', 'preacher.css']) cpSync(`app/renderer/preacher/${f}`, `build/renderer/preacher/${f}`);
cpSync('app/renderer/remote/remote.html', 'build/renderer/remote/remote.html');
cpSync('app/renderer/remote/remote.css', 'build/renderer/remote/remote.css');
cpSync('app/renderer/stage/stage.html', 'build/renderer/stage/stage.html');
cpSync('app/renderer/stage/stage.css', 'build/renderer/stage/stage.css');
cpSync('app/renderer/shared/stage.css', 'build/renderer/operator/stage.css');
cpSync('app/renderer/shared/stage.css', 'build/renderer/output/stage.css');
console.log('Build finished.');
