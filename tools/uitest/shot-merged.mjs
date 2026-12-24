import { open } from './cdp.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const op = await open('operator/index.html');
const ev = (event) => op.eval(`window.studioApi.send({type:'studio:dispatch',event:${JSON.stringify(event)}})`);
await ev({ type: 'APP_ADD_SLIDES', title: 'Amazing Grace', slides: [
  { id: 'a', kind: 'lyric', section: 'Verse 1', lines: ['Amazing grace how sweet the sound // Neema ya ajabu', 'That saved a wretch like me // Iliyoniokoa mimi'] },
  { id: 'b', kind: 'lyric', section: 'Chorus', lines: ['My chains are gone, I\'ve been set free', 'My God, my Savior has ransomed me'] }] });
await ev({ type: 'TAKE_LIVE', index: 0 });
await ev({ type: 'SELECT_PREVIEW', index: 1 });
await sleep(2500);
await op.shot('/tmp/operator-merged.png');
op.close();
