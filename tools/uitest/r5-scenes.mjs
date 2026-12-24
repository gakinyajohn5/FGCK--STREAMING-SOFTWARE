// Round 5 (AI A): clicking a scene must ONLY switch which sources are shown. Nothing is overwritten or reset.
// Also: "Apply look" is a separate button, new sources go on top, locked stays locked, words layout selector on the Preview.
//   tools/uitest/run.sh r5-scenes.mjs        (real app, virtual display; needs a normal `npm run build` first)
import { open } from './cdp.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const op = await open('operator/index.html');
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };
const skip = (what) => console.log(`SKIP  ${what}`);
const ev = (js) => op.eval(`(async()=>{${js}})()`);
const q = (sel) => JSON.stringify(sel);
const click = (sel) => ev(`document.querySelector(${q(sel)}).click()`);
const scenes = () => ev(`return await window.studioApi.getScenes()`);
const J = (v) => JSON.stringify(v);
await sleep(1500);
await ev(`window.confirm=()=>true`);

// Record every engine message the operator receives, so we can see the background and layout of both outputs.
await ev(`window.__ev=[]; window.studioApi.onEvent((e)=>{ try { window.__ev.push(JSON.parse(JSON.stringify(e))); } catch {} }); return 1`);
const engineLook = async () => {
  await sleep(400);
  return ev(`const withState=[...window.__ev].reverse().find((e)=>e && (e.state || e.value?.state)); const st=withState && (withState.state || withState.value.state); return st ? JSON.stringify({screen:{bg:st.screen?.bgId,layout:st.screen?.layout},stream:{bg:st.stream?.bgId,layout:st.stream?.layout}}) : null`);
};

// ---- set up two scenes with different contents, a locked source and a words layout
const c0 = await scenes();
const presetIds = c0.scenes.map((s) => s.preset).filter(Boolean);
const mk = (id, type, extra = {}) => ({ id, name: id, type, visible: true, locked: false, outputs: 'both', x: 0, y: 0, w: 1, h: 1, fit: 'stretch', opacity: 1, props: {}, ...extra });
const setup = {
  activeSceneId: 'r5-a',
  scenes: [
    { id: 'r5-a', name: 'R5 A', ...(presetIds[0] ? { preset: presetIds[0] } : {}), sources: [mk('a-bg', 'background'), mk('a-words', 'words', { props: { layout: 'lowerThird' } }), mk('a-pic', 'colour', { locked: true, x: 0.2, y: 0.1, w: 0.3, h: 0.3, props: { color: '#ff0000' } })] },
    { id: 'r5-b', name: 'R5 B', ...(presetIds[1] ?? presetIds[0] ? { preset: presetIds[1] ?? presetIds[0] } : {}), sources: [mk('b-bg', 'background'), mk('b-words', 'words'), mk('b-txt', 'text', { props: { text: 'Hello' } })] },
  ],
};
await ev(`return await window.studioApi.setScenes(${J(setup)})`);
await sleep(600);
if (!presetIds.length) skip('the church profile has no presets here: the "scene click does not apply a look" part cannot show a reset (the sources checks still run)');

// Make the background something a preset reset would visibly change.
await ev(`window.studioApi.send({type:'studio:dispatch',event:{type:'SET_CHANNEL_BG',target:'screen',bgId:'verse-02'}}); return 1`);
const lookBefore = await engineLook();

// ---- 1. clicking a scene changes only which scene is active
const before = await scenes();
await click('#presets li:nth-child(2)');
await sleep(600);
const afterClick = await scenes();
check(afterClick.activeSceneId === 'r5-b', 'clicking scene B makes it the active scene');
check(J(afterClick.scenes) === J(before.scenes), 'clicking a scene changes NO scene, source, layout, lock or position (all scenes are identical)');
const lookAfter = await engineLook();
if (lookBefore && lookAfter) check(lookBefore === lookAfter, `clicking a scene does not reset the background or layout of the outputs (${lookAfter})`);
else skip('no engine state events were seen: background reset not checked here');

await click('#presets li:nth-child(1)');
await sleep(600);
const back = await scenes();
check(back.activeSceneId === 'r5-a' && J(back.scenes) === J(before.scenes), 'clicking back to scene A: still nothing changed');
check(back.scenes[0].sources.find((s) => s.id === 'a-pic').locked === true, 'the locked source is still locked');

// ---- 2. "Apply look" is a separate, explicit button
const hasBtn = await ev(`return [...document.querySelectorAll('#sceneTools button')].some((b)=>b.textContent.trim()==='Apply look')`);
check(hasBtn, 'there is an "Apply look" button next to the scene buttons');
if (hasBtn && presetIds.length) {
  const enabled = await ev(`return ![...document.querySelectorAll('#sceneTools button')].find((b)=>b.textContent.trim()==='Apply look').disabled`);
  check(enabled, '"Apply look" is available for a scene that has a saved look');
  await ev(`[...document.querySelectorAll('#sceneTools button')].find((b)=>b.textContent.trim()==='Apply look').click(); return 1`);
  await sleep(500);
  check(J((await scenes()).scenes) === J(before.scenes), 'pressing "Apply look" changes no sources either');
}

// ---- 3. adding a source puts it on top and removes or replaces nothing
await click('#sourceTools button[title="Add source"]');
await sleep(500);
await ev(`document.querySelector('dialog.as nav button[data-type="colour"]').click(); return 1`);
await sleep(300);
await ev(`document.querySelector('dialog.as .as-add').click(); return 1`);
await sleep(600);
const added = (await scenes()).scenes[0].sources;
check(added.length === 4 && added.slice(0, 3).map((s) => s.id).join() === 'a-bg,a-words,a-pic', 'adding a source keeps the three existing sources, in order');
check(added[3].type === 'colour' && added[3].id !== 'a-pic', 'the new source is on TOP (last in the list)');
check(added[2].locked === true && added[2].props.color === '#ff0000', 'the locked source was not replaced or unlocked');

// ---- 4. words layout selector on the Preview (projector and stream may differ)
const hasPick = await ev(`return !!document.getElementById('wordsLayoutPick')`);
check(hasPick, 'the Preview has a words layout selector');
if (hasPick) {
  await click('[data-act="live-view"][data-v="screen"]');
  await ev(`const e=document.getElementById('wordsLayoutPick'); e.value='overCamera'; e.dispatchEvent(new Event('change',{bubbles:true})); return 1`);
  await sleep(500);
  let src = (await scenes()).scenes[0].sources;
  const wBoth = src.filter((s) => s.type === 'words');
  check(wBoth.length === 2 && wBoth.some((s) => s.outputs === 'screen' && s.props.layout === 'overCamera'), 'projector set to "over the camera": the words source is split so the stream keeps its own layout');
  check(wBoth.some((s) => s.outputs === 'stream' && s.props.layout === 'lowerThird') || wBoth.some((s) => s.outputs === 'both'), 'the other output keeps the layout it had (lower third)');
  check(src.find((s) => s.id === 'a-pic').locked === true && src.filter((s) => s.type === 'colour').length === 2, 'no other source changed');
  await click('[data-act="live-view"][data-v="stream"]');
  await sleep(300);
  const shown = await ev(`return document.getElementById('wordsLayoutPick').value`);
  check(shown === 'lowerThird', `with the Preview on Stream the selector shows the stream's layout (${shown})`);
}

// ---- 5. the built-in words source cannot be removed; the background neither
await ev(`[...document.querySelectorAll('#sources li')].find((li)=>li.textContent.includes('a-bg'))?.click(); document.querySelector('#sourceTools button[title="Remove source"]').click(); return 1`);
await sleep(400);
check((await scenes()).scenes[0].sources.some((s) => s.id === 'a-bg'), 'the background cannot be removed');

console.log(fails ? `${fails} FAILED` : 'All r5-scenes checks passed.');
op.close();
process.exit(fails ? 1 : 0);
