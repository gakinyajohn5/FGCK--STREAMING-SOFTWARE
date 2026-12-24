// Electron main for preview-page.mjs: opens the bundled test page, waits for window.__done, prints the results.
const { app, BrowserWindow } = require('electron');
const { writeFileSync } = require('node:fs');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-gpu');
const [page, shot] = process.argv.slice(-2);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1400, height: 900, show: true, webPreferences: { sandbox: false, contextIsolation: false } });
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 2) console.log('  [page]', msg.slice(0, 200)); });
  await win.loadFile(page);
  const t0 = Date.now();
  while (Date.now() - t0 < 60000) {
    if (await win.webContents.executeJavaScript('window.__done === true')) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  const results = await win.webContents.executeJavaScript('window.__results || []');
  if (shot) { const img = await win.webContents.capturePage(); writeFileSync(shot, img.toPNG()); }
  let failed = 0;
  for (const [name, pass] of results) { console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`); if (!pass) failed++; }
  console.log(results.length === 0 ? '\nNO RESULTS (timeout)' : failed ? `\n${failed} FAILED` : `\nAll ${results.length} checks passed.`);
  app.exit(results.length === 0 || failed ? 1 : 0);
});
