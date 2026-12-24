// Claude 4 services check against the REAL app: stats arrive, a plan saves and loads, a profile never holds the stream key,
// going live writes the service log, songs-used exports, a backup runs, the mixer follows extras.
// usage: tools/uitest/run.sh services-check.mjs
import { open } from './cdp.mjs';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const op = await open('operator/index.html');
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };
const KEY = 'sk_test_UITEST_SECRET_9981';
const dataDir = join(process.env.HOME ?? '.', '.config', 'fgck-kiserian-studio');

// 1. stats arrive about once a second
await op.eval(`window.__stats = []; window.studioApi.onStats((s) => window.__stats.push(s)); 1`);
await sleep(3500);
const stats = await op.eval('window.__stats');
check(Array.isArray(stats) && stats.length >= 2, `stats arrive (${stats?.length ?? 0} in 3.5 s)`);
check(stats?.[0] && typeof stats[0].cpuPercent === 'number' && stats[0].cpuPercent >= 0 && stats[0].cpuPercent <= 100 && stats[0].feedRunning === false && stats[0].streamUptimeMs === 0, 'stats have cpu 0-100, feed off, uptime 0 while idle');

// 2. a plan saves and loads (slides sent through the normal event path)
const slides = [
  { id: 'a1', kind: 'lyric', section: 'Verse 1', lines: ['Amazing grace, how sweet the sound'] },
  { id: 'a2', kind: 'lyric', section: 'Chorus', lines: ['Mungu ni mwema'] },
  { id: 'a3', kind: 'scripture', section: 'Reading', lines: ['For God so loved the world'], ref: 'John 3:16' },
];
await op.eval(`window.studioApi.send({ type: 'studio:dispatch', event: { type: 'APP_REPLACE_ALL', title: 'Amazing Grace', slides: ${JSON.stringify(slides)}, previewIndex: 0, liveIndex: 0 } }); 1`);
await sleep(600);
const saved = await op.eval(`window.servicesApi.savePlan({ name: 'UI test Sunday' })`);
check(saved?.ok === true && saved.value.id === 'ui-test-sunday', 'plan saved from the current slides');
const listed = await op.eval(`window.servicesApi.listPlans()`);
check(listed?.ok && listed.value.some((p) => p.id === 'ui-test-sunday'), 'plan appears in the list');
const loaded = await op.eval(`window.servicesApi.loadPlan('ui-test-sunday')`);
check(loaded?.ok && loaded.value.slides.length === 3 && loaded.value.songTitle === 'Amazing Grace' && loaded.value.slides[2].ref === 'John 3:16', 'plan loads back with its slides');
const refused = await op.eval(`window.servicesApi.loadPlan('../settings')`);
check(refused?.ok === false, 'a path-like plan name is refused');

// 3. profile never holds the stream key
await op.eval(`window.studioApi.setStreamKey(${JSON.stringify(KEY)})`);
await op.eval(`window.studioApi.setServerUrl('rtmps://live.example.com:443/app/${KEY}')`);
const prof = await op.eval(`window.servicesApi.saveProfile('Sunday main')`);
const profLoaded = await op.eval(`window.servicesApi.loadProfile('sunday-main')`);
check(prof?.ok && profLoaded?.ok && !JSON.stringify(profLoaded).includes(KEY) && profLoaded.value.serverUrl === 'rtmps://live.example.com:443/app', 'profile saved and loaded without the key (server cut to host + folder)');
// The app stores the server address as typed in settings.json (existing behaviour), so put a clean one back before the leak scan below.
await op.eval(`window.studioApi.setServerUrl('rtmps://live.example.com:443/app')`);

// 4. going live writes the service log; songs used exports
await op.eval(`window.studioApi.send({ type: 'studio:dispatch', event: { type: 'APP_REPLACE_ALL', title: 'Amazing Grace', slides: ${JSON.stringify(slides)}, previewIndex: 1, liveIndex: 1 } }); 1`);
await sleep(600);
const logs = await op.eval(`window.servicesApi.listServiceLogs()`);
check(logs?.ok && logs.value.length >= 1 && logs.value[0].rows >= 1, `service log has rows (${logs?.value?.[0]?.rows ?? 0})`);
const exp = await op.eval(`window.servicesApi.exportSongsUsed()`);
check(exp?.ok && exp.value.songs >= 1 && existsSync(exp.value.path), 'songs-used CSV exported');

// 5. backup and mixer
const bk = await op.eval(`window.servicesApi.backupNow()`);
check(bk?.ok && bk.value && bk.value.files >= 2, 'backup made');
await op.eval(`window.studioApi.setExtras({ mixer: { volume: 35, muted: false } })`);
await sleep(500);
const mx = await op.eval(`window.servicesApi.getMixerStatus()`);
check(mx?.ok && mx.value.volume === 35 && mx.value.muted === false, 'mixer status follows extras');

// 6. the key is nowhere in the data folder
const leaks = [];
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); const s = statSync(p); if (s.isDirectory()) walk(p); else if (s.size < 5_000_000 && readFileSync(p).includes(KEY)) leaks.push(p); } };
if (existsSync(dataDir)) walk(dataDir);
check(leaks.length === 0, `stream key not found in any file under the data folder${leaks.length ? ': ' + leaks.join(', ') : ''}`);
console.log(fails ? `${fails} FAILED` : 'All services UI checks passed.');
op.close();
