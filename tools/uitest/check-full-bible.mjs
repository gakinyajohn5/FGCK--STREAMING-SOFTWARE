// First run installs the full KJV in the background; then Psalm 23:1 and a word search work.
import { open } from './cdp.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const op = await open('operator/index.html');
let versions = '';
for (let i = 0; i < 40; i++) {
  versions = await op.eval(`document.getElementById('bibleNote')?.textContent ?? ''`);
  if (!versions.includes('sample') && !versions.includes('No Bible')) break;
  await sleep(1500);
}
console.log('bible note after wait:', JSON.stringify(versions));
await op.eval(`document.getElementById('bibleSearch').value='Psalm 23:1'; document.querySelector('[data-act="bible-go"]').click()`);
await sleep(1200);
console.log('result:', await op.eval(`document.getElementById('bibleResults').innerText.slice(0,120)`));
await op.eval(`document.getElementById('bibleSearch').value='shepherd'; document.querySelector('[data-act="bible-go"]').click()`);
await sleep(1500);
console.log('word search:', await op.eval(`document.querySelectorAll('#bibleResults li').length + ' results'`));
op.close();
