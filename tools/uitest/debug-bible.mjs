import { open } from './cdp.mjs';
const op = await open('operator/index.html');
console.log('fetch:', await op.eval(`new Promise(r => { const x = new XMLHttpRequest(); x.open('GET','../data/kjv.pack.json'); x.onload = () => r('XHR ok ' + x.responseText.length); x.onerror = () => r('XHR ERR'); x.send(); })`));
console.log('versions:', await op.eval(`document.getElementById('bibleVersion')?.innerText`));
console.log('note:', await op.eval(`document.getElementById('bibleNote')?.textContent`));
op.close();
