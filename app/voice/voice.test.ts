/**
 * Unit tests for the voice detector: spoken-number reader, reference parser (English + Kiswahili),
 * verse-text matcher (on the real KJV that ships with the app) and the detector's card logic.
 * Run:  node app/voice/runVoiceTest.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BOOK_NAMES, CHAPTER_COUNT } from './books';
import { Detector } from './detect';
import { parseNumber } from './numbers';
import { canonicalLabel, parseSpokenReferences } from './refParser';
import { VOICE_EN, VOICE_SW } from './strings';
import type { PackData } from './types';
import { VerseIndex } from './verseMatcher';

let passed = 0;
const failures: string[] = [];
function test(name: string, fn: () => void): void {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push(`${name}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
  }
}

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const pack = JSON.parse(fs.readFileSync(path.join(here, '../data/kjv.pack.json'), 'utf8')) as PackData;
const index = new VerseIndex([pack]);

const labels = (text: string, counts = false): string[] =>
  parseSpokenReferences(text, counts ? { counts: index.maxVerse } : {}).map((r) => canonicalLabel(r));

// ---------------------------------------------------------------- numbers
const num = (s: string): number | null => parseNumber(s.split(' '), 0)?.value ?? null;
const NUMBERS: [string, number][] = [
  ['sixteen', 16], ['twenty three', 23], ['one hundred and nineteen', 119], ['a hundred', 100], ['three', 3], ['ninety nine', 99],
  ['16', 16], ['3rd', 3], ['kumi na sita', 16], ['ishirini na tano', 25], ['mia moja', 100], ['mia moja na kumi na tisa', 119],
  ['mia mbili na hamsini', 250], ['mia moja hamsini na tatu', 153], ['kumi', 10], ['themanini na nne', 84], ['kwanza', 1], ['pili', 2],
];
for (const [text, want] of NUMBERS) test(`number "${text}"`, () => assert.equal(num(text), want));
test('hundred style: one nineteen / one oh five (Psalms only)', () => {
  assert.equal(parseNumber(['one', 'nineteen'], 0, { hundredStyle: true })?.value, 119);
  assert.equal(parseNumber(['one', 'oh', 'five'], 0, { hundredStyle: true })?.value, 105);
  assert.equal(parseNumber(['one', 'nineteen'], 0)?.value, 1);
});
test('words that are not numbers', () => {
  assert.equal(parseNumber(['constructor'], 0), null);
  assert.equal(parseNumber(['hello'], 0), null);
});

// ---------------------------------------------------------------- reference parser: English
const EN: [string, string][] = [
  ['John chapter three verse sixteen', 'John 3:16'],
  ['John 3:16', 'John 3:16'],
  ['John three sixteen', 'John 3:16'],
  ['turn to Romans chapter eight verse twenty eight', 'Romans 8:28'],
  ['Psalm twenty three verse one', 'Psalms 23:1'],
  ['first Corinthians chapter thirteen verse four', '1 Corinthians 13:4'],
  ['second Timothy three sixteen', '2 Timothy 3:16'],
  ['third John verse four', '3 John 1:4'],
  ['1 John 4:8', '1 John 4:8'],
  ['Genesis one twenty six to twenty eight', 'Genesis 1:26-28'],
  ['Matthew chapter five verses three through twelve', 'Matthew 5:3-12'],
  ['Psalm one nineteen verse one oh five', 'Psalms 119:105'],
  ['Psalm one hundred and nineteen verse one hundred and five', 'Psalms 119:105'],
  ['Psalm one fifty verse six', 'Psalms 150:6'],
  ['Revelation chapter twenty one verse four', 'Revelation 21:4'],
  ['Song of Solomon chapter two verse four', 'Song of Solomon 2:4'],
  ['Acts two thirty eight', 'Acts 2:38'],
  ['Jude verse three', 'Jude 1:3'],
  ['Jude 3', 'Jude 1:3'],
  ['Philemon verse six', 'Philemon 1:6'],
  ['Isaiah fifty three verse five', 'Isaiah 53:5'],
  ['John 3 16 and 17', 'John 3:16-17'],
  ['John chapter 3 verse 16 to 18', 'John 3:16-18'],
  ['Ephesians chapter two verses eight and nine', 'Ephesians 2:8-9'],
  ['galations chapter five verse twenty two', 'Galatians 5:22'],
  ['Hebrews eleven one', 'Hebrews 11:1'],
  ['Exodus twenty verse three', 'Exodus 20:3'],
  ['Lamentations three twenty two', 'Lamentations 3:22'],
  ['Deuteronomy six four', 'Deuteronomy 6:4'],
  ['Philippians four thirteen', 'Philippians 4:13'],
  ['Psalms ninety one verse eleven', 'Psalms 91:11'],
];
for (const [text, want] of EN) test(`EN "${text}"`, () => assert.deepEqual(labels(text), [want]));

// ---------------------------------------------------------------- reference parser: Kiswahili
const SW: [string, string][] = [
  ['Yohana mlango wa tatu mstari wa kumi na sita', 'John 3:16'],
  ['Yohana 3:16', 'John 3:16'],
  ['Zaburi ishirini na tatu mstari wa kwanza', 'Psalms 23:1'],
  ['Warumi sura ya nane aya ya ishirini na nane', 'Romans 8:28'],
  ['1 Wakorintho mlango wa kumi na tatu mstari wa nne', '1 Corinthians 13:4'],
  ['Wakorintho wa kwanza mlango wa kumi na tatu mstari wa nne', '1 Corinthians 13:4'],
  ['Waraka wa kwanza kwa Wakorintho 13:4', '1 Corinthians 13:4'],
  ['Mwanzo mlango wa kwanza mstari wa ishirini na sita hadi ishirini na nane', 'Genesis 1:26-28'],
  ['Mathayo mlango wa tano mstari wa tatu mpaka wa kumi na mbili', 'Matthew 5:3-12'],
  ['Ufunuo wa Yohana mlango wa ishirini na moja mstari wa nne', 'Revelation 21:4'],
  ['Zaburi mia moja na kumi na tisa mstari wa mia moja na tano', 'Psalms 119:105'],
  ['Yuda mstari wa tatu', 'Jude 1:3'],
  ['Yohana wa tatu mstari wa nne', '3 John 1:4'],
  ['Matendo ya Mitume mlango wa pili mstari wa thelathini na nane', 'Acts 2:38'],
  ['Isaya mlango wa hamsini na tatu mstari wa tano', 'Isaiah 53:5'],
  ['Ayubu mlango wa kumi na tisa mstari wa ishirini na tano', 'Job 19:25'],
  ['Kutoka ishirini mstari wa tatu', 'Exodus 20:3'],
  ['Wafilipi 4:13', 'Philippians 4:13'],
  ['Soma Yohana chapter three verse sixteen', 'John 3:16'],
];
for (const [text, want] of SW) test(`SW "${text}"`, () => assert.deepEqual(labels(text), [want]));

// ---------------------------------------------------------------- reference parser: things that must NOT match
for (const text of ['I was reading John and then he said that three people came', 'Mark my words', 'the numbers are going up', 'Yohana alisema habari njema', 'Romans chapter seventeen verse one', 'Genesis chapter fifty one verse two'])
  test(`no reference in "${text}"`, () => assert.deepEqual(labels(text), []));
test('impossible verse dropped when the Bible is known', () => {
  assert.deepEqual(labels('John chapter three verse ninety nine', true), []);
  assert.deepEqual(labels('John chapter three verse ninety nine', false), ['John 3:99']);
});
test('two references in one sentence', () => assert.deepEqual(labels('Matthew 28:19 and then Mark 16:15'), ['Matthew 28:19', 'Mark 16:15']));
test('confidence: exact > bare numbers > chapter only', () => {
  const a = parseSpokenReferences('John chapter three verse sixteen')[0].confidence;
  const b = parseSpokenReferences('John three sixteen')[0].confidence;
  const c = parseSpokenReferences('Psalm twenty three')[0].confidence;
  assert.ok(a > b && b > c, `${a} ${b} ${c}`);
  assert.ok(c < 0.6, 'a bare chapter without the word "chapter" stays under the default threshold (0.6)');
});

// ---------------------------------------------------------------- verse-text matcher
const top = (q: string): string => {
  const m = index.match(q)[0];
  return m ? `${m.ref.book} ${m.ref.chapter}:${m.ref.verseStart}` : 'none';
};
const QUOTES: [string, string][] = [
  ['for God so loved the world that he gave his only begotten son that whosoever believes in him should not perish but have everlasting life', 'JHN 3:16'],
  ['the Lord is my shepherd I shall not want', 'PSA 23:1'],
  ['my brothers this morning I want to remind you that I can do all things through Christ which strengtheneth me', 'PHP 4:13'],
  ['in the beginning God created the heaven and the earth', 'GEN 1:1'],
  ['and we know that all things work together for good to them that love God to them who are the called according to his purpose', 'ROM 8:28'],
  ['trust in the Lord with all thine heart and lean not unto thine own understanding', 'PRO 3:5'],
  ['be still and know that I am God', 'PSA 46:10'],
  ['seek ye first the kingdom of God and his righteousness and all these things shall be added unto you', 'MAT 6:33'],
  ['our Father which art in heaven hallowed be thy name', 'MAT 6:9'],
  ['they that wait upon the Lord shall renew their strength they shall mount up with wings as eagles', 'ISA 40:31'],
  ['in the beginning was the Word and the Word was with God and the Word was God', 'JHN 1:1'],
  ['and God shall wipe away all tears from their eyes and there shall be no more death', 'REV 21:4'],
];
for (const [q, want] of QUOTES) test(`quote "${q.slice(0, 40)}..."`, () => assert.equal(top(q), want));
for (const q of ['we had a nice lunch and then went to the market and bought some vegetables for the week', 'God is good all the time and the world is full of love and he is with us today', 'Jesus wept', 'good morning church how are you all doing today']) {
  test(`no verse for "${q.slice(0, 30)}"`, () => assert.deepEqual(index.match(q), []));
}
test('at most 3 results, strongest first, each above the floor', () => {
  const m = index.match('in the beginning God created the heaven and the earth', { limit: 3 });
  assert.ok(m.length >= 1 && m.length <= 3);
  for (let i = 1; i < m.length; i++) assert.ok(m[i - 1].confidence >= m[i].confidence);
  assert.ok(m.every((x) => x.confidence >= 0.6));
});
test('results carry the verse text for the card', () => assert.match(index.match('the Lord is my shepherd I shall not want')[0].text, /shepherd/));

// ---------------------------------------------------------------- detector (cards)
test('detector: chapter first, verse next sentence -> one card replaces the other', () => {
  const d = new Detector();
  d.setIndex(index);
  const a = d.feed('turn with me to John chapter three', true, 1000);
  assert.equal(a[0]?.label, 'John 3');
  const b = d.feed('verse sixteen', true, 3000);
  assert.equal(b[0]?.label, 'John 3:16');
  assert.equal(b[0]?.supersedes, a[0].id);
});
test('detector: the same verse is not offered twice in a row', () => {
  const d = new Detector();
  d.setIndex(index);
  assert.equal(d.feed('John 3:16', true, 1000).length, 1);
  assert.equal(d.feed('as John 3:16 says', true, 5000).length, 0);
  assert.equal(d.feed('for God so loved the world that he gave his only begotten son', true, 9000).length, 0);
  assert.equal(d.feed('John 3:16', true, 1000 + 31_000).length, 1);
});
test('detector: references wait for the final text, quotes may show early only when very sure', () => {
  const d = new Detector();
  d.setIndex(index);
  assert.equal(d.feed('John chapter three verse one', false, 1000).length, 0);
  const q = d.feed('the Lord is my shepherd I shall not want', false, 3000);
  assert.equal(q[0]?.ref.book, 'PSA');
  assert.equal(q[0]?.kind, 'quote');
});
test('detector: confidence below the threshold gives no card', () => {
  const d = new Detector({ threshold: 0.9 });
  d.setIndex(index);
  assert.equal(d.feed('John three sixteen', true, 1000).length, 0);
});
test('detector: a card never claims more than it heard', () => {
  const d = new Detector();
  d.setIndex(index);
  const s = d.feed('Psalm twenty three verse one', true, 1000)[0];
  assert.ok(s.heard.length > 0 && s.preview.toLowerCase().includes('shepherd'));
});

// ---------------------------------------------------------------- data consistency
test('chapter table matches the shipped KJV', () => {
  for (const [id, chapters] of Object.entries(pack.books)) assert.equal(CHAPTER_COUNT[id], Object.keys(chapters).length, id);
  assert.equal(Object.keys(CHAPTER_COUNT).length, 66);
});
test('every book of the name table is known', () => assert.deepEqual(BOOK_NAMES.map((b) => b.id).sort(), Object.keys(CHAPTER_COUNT).sort()));
test('English and Kiswahili labels have the same keys', () => assert.deepEqual(Object.keys(VOICE_EN).sort(), Object.keys(VOICE_SW).sort()));

console.log(`voice tests: ${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`FAIL  ${f}`);
process.exit(failures.length === 0 ? 0 : 1);
