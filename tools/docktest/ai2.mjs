import assert from 'node:assert';
import { build } from 'esbuild';

const load = async (contents) => {
  const r = await build({ stdin: { contents, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, format: 'esm' });
  return import(`data:text/javascript,${encodeURIComponent(r.outputFiles[0].text)}`);
};
const m = await load(`export * from './app/renderer/operator/docks/addons/rulesModel'; export * from './state/verseParser';`);
const rule = (d, target = '') => ({ id: d, on: true, when: 'videoFinished', whenScene: '', time: '', do: d, target, lastDay: '' });
const rules = [rule('verse', 'JHN|3|16'), rule('verseNext'), rule('wordsHide')];
assert.equal(m.cleanRules({ rules }).rules.length, 3);
let data = { off: false, rules, log: [] };
const ran = [];
const engine = m.makeEngine({ data: () => data, save: (d) => { data = d; }, now: () => 1000, liveScene: () => 'a', act: (r) => { ran.push(r.do); return { text: 'ok' }; } });
engine.event({ type: 'videoFinished' });
assert.deepStrictEqual(ran, ['verse', 'verseNext', 'wordsHide']);
data = { ...data, off: true };
engine.event({ type: 'videoFinished' });
assert.equal(ran.length, 3);
// "Next verse" reads the label on the live slide, so every book's label must read back.
for (const lang of ['en', 'sw']) for (const b of m.BIBLE_BOOKS) {
  const got = m.parseCitation(m.formatRef(m.makeRef(b.id, 1, 2, 3), lang))?.ref;
  assert.ok(got && got.bookId === b.id && got.verseEnd === 3, `${lang} ${b.id}`);
}
console.log('PASS verse rules');
