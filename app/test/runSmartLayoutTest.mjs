/** Words make room for a lower third, moved words stay put, split-screen background is not stretched. */
import assert from 'node:assert';
import { build } from 'esbuild';

const r = await build({ stdin: { contents: "export * from './app/renderer/shared/sceneLayout'; export { makeSource } from './app/shared/scenes';", resolveDir: '.', loader: 'ts' }, bundle: true, write: false, format: 'esm' });
const m = await import(`data:text/javascript,${encodeURIComponent(r.outputFiles[0].text)}`);
const full = { x: 0, y: 0, w: 1280, h: 720 };
assert.deepEqual(m.avoidCover(full, null), full);
for (const box of [full, { x: 640, y: 0, w: 640, h: 720 }, { x: 0, y: 500, w: 1280, h: 220 }]) {
  const got = m.avoidCover(box, 0.75);
  assert.ok(got.y >= 0 && got.y + got.h <= 540 - 12 + 0.01 && got.w === box.w && got.h > 0, JSON.stringify(got));
}
assert.equal(m.avoidCover({ x: 0, y: 500, w: 1280, h: 150 }, 0.75, true).h, 150);
console.log('PASS  words stay above the lower third');

const words = m.makeSource('words', 'Words');
const camera = m.makeSource('camera', 'Camera', { layout: 'split' });
assert.equal(words.type, 'words');
words.props = { layout: 'full' };
assert.equal(m.wordsPlacement([camera, words], words).rect.w, 640);
Object.assign(words, { x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
assert.equal(Math.round(m.wordsPlacement([camera, words], words).rect.x), 128);
console.log('PASS  moved words stay where they were put');
assert.equal(m.coverTransform({ x: 640, y: 0, w: 640, h: 720 }), 'translate(-320px, 0px) scale(1)');
console.log('PASS  split background keeps its shape');
