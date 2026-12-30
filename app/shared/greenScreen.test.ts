// Run: npx esbuild app/shared/greenScreen.test.ts --bundle --platform=node | node
import assert from 'node:assert';
import { defaultScenes, makeSource, sanitizeScenes } from './scenes';

const col = defaultScenes();
const cam = makeSource('camera', 'Cam', { deviceId: 'a' });
cam.filters = { brightness: 1, contrast: 1, saturate: 1, blur: 0, chroma: { color: '#11aa33', strength: 9, edge: 0.2, spill: 0.4 } };
const bg = makeSource('image', 'Bg', { url: 'file:///a.png', greenBgFor: cam.id });
col.scenes[0]!.sources.push(bg, cam);
const out = sanitizeScenes(JSON.parse(JSON.stringify(col))).scenes[0]!.sources;
assert.deepStrictEqual(out.find((s) => s.id === cam.id)?.filters?.chroma, { color: '#11aa33', strength: 1, edge: 0.2, spill: 0.4 });
assert.strictEqual(out.find((s) => s.id === bg.id)?.props.greenBgFor, cam.id);
console.log('green screen settings survive save and load');
