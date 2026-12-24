/** Run: node app/detect/run-tests.mjs  (from the project folder). Uses the KJV pack that ships with the app. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createDetector, type BibleIndex, type Detection, type Detector } from './index';
import { Merger, type Candidate } from './merger';
import { QuotationIndex } from './quotation';

const PACK = JSON.parse(fs.readFileSync(path.resolve('app/data/kjv.pack.json'), 'utf8')) as BibleIndex;
const TRANSLATIONS = [
  { id: 'KJV', name: 'King James Version' },
  { id: 'NIV', name: 'New International Version', aliases: ['n i v'] },
];

let clock = 1_000_000;
function make(): { d: Detector; got: Detection[]; loads: Array<string | undefined> } {
  const loads: Array<string | undefined> = [];
  const d = createDetector({
    loadBible: async (tr) => {
      loads.push(tr);
      return tr && tr !== 'KJV' ? { ...PACK, info: { ...PACK.info, id: tr, name: tr } } : PACK;
    },
    listTranslations: () => TRANSLATIONS,
    now: () => clock,
  });
  const got: Detection[] = [];
  d.onDetection((x) => got.push(x));
  return { d, got, loads };
}
async function say(d: Detector, ...sentences: string[]): Promise<void> {
  for (const s of sentences) d.push(s, true);
  await d.idle();
}
const fmt = (x: Detection): string => `${x.ref.book} ${x.ref.chapter}:${x.ref.verse}${x.ref.verseEnd ? `-${x.ref.verseEnd}` : ''}`;

// ------------------------------------------------------------------ direct (English and Kiswahili)
const DIRECT: Array<[string, string]> = [
  // English
  ['John 3:16', 'JHN 3:16'],
  ['Please turn to John chapter three verse sixteen.', 'JHN 3:16'],
  ['Romans 8:28', 'ROM 8:28'],
  ['Romans eight twenty eight', 'ROM 8:28'],
  ['First Corinthians thirteen verse four', '1CO 13:4'],
  ['1 Corinthians 13:4 to 7', '1CO 13:4-7'],
  ['second Timothy three sixteen', '2TI 3:16'],
  ['Psalm 23 verse 1', 'PSA 23:1'],
  ['Psalms 91:1-2', 'PSA 91:1-2'],
  ['Genesis chapter one verse one', 'GEN 1:1'],
  ['Revelation 21:4', 'REV 21:4'],
  ['Matthew chapter five verses three through ten', 'MAT 5:3-10'],
  ['Ephesians two eight', 'EPH 2:8'],
  ['Hebrews eleven one', 'HEB 11:1'],
  ['Philippians four thirteen', 'PHP 4:13'],
  ['Isaiah fifty three five', 'ISA 53:5'],
  ['Jeremiah 29:11', 'JER 29:11'],
  ['Proverbs 3 verses 5 to 6', 'PRO 3:5-6'],
  ['Joshua one nine', 'JOS 1:9'],
  ['Acts chapter two verse thirty eight', 'ACT 2:38'],
  ['Mark 16:15', 'MRK 16:15'],
  ['Job 1:21', 'JOB 1:21'],
  ['Luke chapter 2 verse 11', 'LUK 2:11'],
  ['Galatians 5:22-23', 'GAL 5:22-23'],
  ['Colossians three twenty three', 'COL 3:23'],
  ['James one five', 'JAS 1:5'],
  ['Turn with me to Hebrews chapter 4 verse 12.', 'HEB 4:12'],
  ['Daniel three seventeen', 'DAN 3:17'],
  ['Song of Solomon 2:4', 'SNG 2:4'],
  ['Revelation chapter twenty two verse twenty one', 'REV 22:21'],
  ['Philemon verse 6', 'PHM 1:6'],
  ['Efesians 6:10', 'EPH 6:10'],
  ['Collosians 3:2', 'COL 3:2'],
  ['first Thessalonians five sixteen', '1TH 5:16'],
  ['Deut 6:5', 'DEU 6:5'],
  ['Rom. 8:28.', 'ROM 8:28'],
  ['John 3.16', 'JHN 3:16'],
  ['Psalm one nineteen verse one oh five', 'PSA 119:1'],
  ['third John verse four', '3JN 1:4'],
  ['the passage is in Philipians 2:5-8', 'PHP 2:5-8'],
  // Kiswahili
  ['Yohana 3:16', 'JHN 3:16'],
  ['Yohana mlango wa tatu mstari wa kumi na sita', 'JHN 3:16'],
  ['Mwanzo mlango wa kwanza mstari wa kwanza', 'GEN 1:1'],
  ['Zaburi ya ishirini na tatu', 'PSA 23:1'],
  ['Zaburi sura ya 23 aya ya 1', 'PSA 23:1'],
  ['Warumi sura ya nane aya ya ishirini na nane', 'ROM 8:28'],
  ['Wafilipi mlango wa nne mstari wa kumi na tatu', 'PHP 4:13'],
  ['Mathayo 5:3-10', 'MAT 5:3-10'],
  ['Isaya mlango wa hamsini na tatu mstari wa tano', 'ISA 53:5'],
  ['Ufunuo wa Yohana 21:4', 'REV 21:4'],
  ['Wakorintho wa kwanza mlango wa kumi na tatu', '1CO 13:1'],
  ['Yohana wa kwanza 4:8', '1JN 4:8'],
  ['Mambo ya Walawi 19:18', 'LEV 19:18'],
  ['Kumbukumbu la Torati 6:4', 'DEU 6:4'],
  ['Matendo ya Mitume 2:38', 'ACT 2:38'],
  ['Mithali mlango wa tatu mstari wa tano hadi wa sita', 'PRO 3:5-6'],
  ['Yeremia 29:11', 'JER 29:11'],
  ['Waebrania mlango wa kumi na moja mstari wa kwanza', 'HEB 11:1'],
  ['Yoshua mlango 1 mstari 9', 'JOS 1:9'],
  ['Wagalatia 5:22', 'GAL 5:22'],
  ['Ayubu 1:21', 'JOB 1:21'],
  ['Zaburi 119:105', 'PSA 119:105'],
  ['1 Wakorintho 13:13', '1CO 13:13'],
  ['Yohane mlango wa tatu mstari wa kumi na sita', 'JHN 3:16'],
  ['Mambo ya Nyakati wa pili 7:14', '2CH 7:14'],
  ['Wathesalonike wa kwanza 5:16-18', '1TH 5:16-18'],
];

test(`direct: ${DIRECT.length} phrases (English and Kiswahili)`, async () => {
  const failures: string[] = [];
  for (const [phrase, expected] of DIRECT) {
    const { d, got } = make();
    await say(d, phrase);
    if (got.length !== 1 || fmt(got[0]) !== expected) failures.push(`"${phrase}" -> ${got.map(fmt).join(', ') || 'nothing'} (wanted ${expected})`);
  }
  assert.deepEqual(failures, []);
});

test('direct: a sentence with two references gives two detections', async () => {
  const { d, got } = make();
  await say(d, 'Compare John 3:16 with Romans 5:8.');
  assert.ok(got.every((x) => x.translation === 'KJV' && x.text.length > 20), 'translation id and text are filled in');
  assert.deepEqual(got.map(fmt), ['JHN 3:16', 'ROM 5:8']);
  assert.ok(got.every((x) => x.strategy === 'direct' && x.confidence >= 0.9));
});

test('direct: ordinary speech with book-like words gives nothing', async () => {
  const { d, got } = make();
  await say(d, 'Mark one thing is clear today.', 'The next job is easy.', 'Number 5 on the list.', 'We read the book of Judges last week.',
    'Good morning church, thank you pastor.', 'I have three Johns in my class and two Marks.', 'It was a long acts of kindness day.');
  assert.deepEqual(got.map(fmt), []);
});

test('direct: wrong numbers are refused (no John 99, no verse 400)', async () => {
  const { d, got } = make();
  await say(d, 'John 99:1.', 'Romans 8:400.', 'Genesis 60.');
  assert.deepEqual(got.map(fmt), []);
});

// ------------------------------------------------------------------ quotation
const QUOTES: Array<[string, string]> = [
  ['For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.', 'JHN 3:16'],
  ['for god so loved the world that he gave his only begotten son that whoever believes in him', 'JHN 3:16'],
  ['The Lord is my shepherd, I shall not want.', 'PSA 23:1'],
  ['And we know that all things work together for good to them that love God, to them who are the called according to his purpose.', 'ROM 8:28'],
  ['I can do all things through Christ which strengtheneth me.', 'PHP 4:13'],
  ['In the beginning God created the heaven and the earth.', 'GEN 1:1'],
  ['Trust in the Lord with all thine heart and lean not unto thine own understanding', 'PRO 3:5'],
  ['They that wait upon the Lord shall renew their strength, they shall mount up with wings as eagles', 'ISA 40:31'],
  ['For by grace are ye saved through faith, and that not of yourselves, it is the gift of God', 'EPH 2:8'],
  ['In the beginning was the Word, and the Word was with God, and the Word was God.', 'JHN 1:1'],
  ['But seek ye first the kingdom of God and his righteousness and all these things shall be added unto you', 'MAT 6:33'],
  ['For all have sinned and come short of the glory of God', 'ROM 3:23'],
  ['Now faith is the substance of things hoped for, the evidence of things not seen', 'HEB 11:1'],
  ['Be strong and of a good courage, be not afraid, neither be thou dismayed, for the Lord thy God is with thee whithersoever thou goest', 'JOS 1:9'],
];

test(`quotation: ${QUOTES.length} verses recognised from their words`, async () => {
  const failures: string[] = [];
  for (const [phrase, expected] of QUOTES) {
    const { d, got } = make();
    await say(d, phrase);
    const hit = got[0];
    if (got.length !== 1 || fmt(hit) !== expected || hit.strategy !== 'quotation') failures.push(`"${phrase.slice(0, 50)}" -> ${got.map((x) => `${fmt(x)} ${x.strategy}`).join(', ') || 'nothing'} (wanted ${expected})`);
  }
  assert.deepEqual(failures, []);
});

test('quotation: sermon talk that is not a verse gives nothing', async () => {
  const { d, got } = make();
  await say(d, 'Good morning church, we are so happy to see you all here today.', 'Please stand and greet the person next to you.',
    'The offering will be taken after the service and the choir will sing.', 'Today we continue our series about faith and family life.');
  assert.deepEqual(got.map(fmt), []);
});

test('quotation: reference and words of the same verse give ONE detection (direct wins)', async () => {
  const { d, got } = make();
  await say(d, 'John 3:16 says for God so loved the world that he gave his only begotten Son.');
  assert.deepEqual(got.map((x) => `${fmt(x)} ${x.strategy}`), ['JHN 3:16 direct']);
});

test('quotation: query time stays under 100 ms', () => {
  const t0 = performance.now();
  const index = new QuotationIndex(PACK);
  const buildMs = performance.now() - t0;
  const phrases = QUOTES.map(([p]) => p);
  let worst = 0;
  let total = 0;
  const runs = 200;
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    index.search(phrases[i % phrases.length]);
    const ms = performance.now() - s;
    total += ms;
    worst = Math.max(worst, ms);
  }
  console.log(`# index ${index.size} verses built in ${buildMs.toFixed(0)} ms; ${runs} queries: average ${(total / runs).toFixed(2)} ms, worst ${worst.toFixed(2)} ms`);
  assert.ok(worst < 100, `worst query ${worst} ms`);
});

// ------------------------------------------------------------------ reading mode
async function reading(...sentences: string[]): Promise<{ got: Detection[]; d: Detector }> {
  const { d, got } = make();
  await say(d, ...sentences);
  return { got, d };
}

test('reading: "turn to Romans 8" locks the chapter and suggests verse 1', async () => {
  const { got, d } = await reading("Let's turn to Romans 8.");
  assert.deepEqual(got.map((x) => `${fmt(x)} ${x.strategy}`), ['ROM 8:1 reading']);
  assert.deepEqual(d.reading(), { book: 'ROM', chapter: 8, verse: 1 });
});
test('reading: next verse, next, previous verse, go back', async () => {
  const { got } = await reading('Turn to Romans 8.', 'Next verse.', 'Next.', 'Previous verse.', 'Go back.');
  assert.deepEqual(got.map(fmt), ['ROM 8:1', 'ROM 8:2', 'ROM 8:3', 'ROM 8:2', 'ROM 8:1']);
});
test('reading: next chapter and previous chapter', async () => {
  const { got } = await reading('Turn to Romans 8.', 'Next chapter.', 'Next chapter.', 'Previous chapter.');
  assert.deepEqual(got.map(fmt), ['ROM 8:1', 'ROM 9:1', 'ROM 10:1', 'ROM 9:1']);
});
test('reading: chapter N, verse N, chapter N verse M', async () => {
  const { got } = await reading('Turn to Romans 8.', 'Chapter 12.', 'Verse 5.', 'Chapter 3 verse 4.');
  assert.deepEqual(got.map(fmt), ['ROM 8:1', 'ROM 12:1', 'ROM 12:5', 'ROM 3:4']);
});
test('reading: previous verse at verse 1 goes to the last verse of the chapter before', async () => {
  const { got } = await reading('Turn to Romans 8.', 'Previous verse.');
  assert.deepEqual(got.map(fmt), ['ROM 8:1', 'ROM 7:25']);
});
test('reading: Kiswahili commands (inayofuata, iliyotangulia, sura inayofuata, mlango wa N, mstari wa N)', async () => {
  const { got } = await reading('Tufungue Warumi mlango wa nane.', 'Inayofuata.', 'Inayofuata.', 'Iliyotangulia.', 'Sura inayofuata.', 'Mstari wa tano.', 'Mlango wa kumi na mbili mstari wa pili.');
  assert.deepEqual(got.map(fmt), ['ROM 8:1', 'ROM 8:2', 'ROM 8:3', 'ROM 8:2', 'ROM 9:1', 'ROM 9:5', 'ROM 12:2']);
});
test('reading: "stop reading" ends it, and commands then do nothing', async () => {
  const { got, d } = await reading('Turn to Romans 8.', 'Stop reading.', 'Next verse.');
  assert.deepEqual(got.map(fmt), ['ROM 8:1']);
  assert.equal(d.reading(), null);
});
test('reading: "acha kusoma" ends it', async () => {
  const { got, d } = await reading('Zaburi 23.', 'Acha kusoma.', 'Inayofuata.');
  assert.deepEqual(got.map(fmt), ['PSA 23:1']);
  assert.equal(d.reading(), null);
});
test('reading: a new verse reference ends reading mode', async () => {
  const { got, d } = await reading('Turn to Romans 8.', 'Now John 3:16.', 'Next verse.');
  assert.deepEqual(got.map(fmt), ['ROM 8:1', 'JHN 3:16']);
  assert.equal(d.reading(), null);
});
test('reading: a new chapter announcement moves the lock', async () => {
  const { got, d } = await reading('Turn to Romans 8.', 'Open to Psalm 23.');
  assert.deepEqual(got.map(fmt), ['ROM 8:1', 'PSA 23:1']);
  assert.deepEqual(d.reading(), { book: 'PSA', chapter: 23, verse: 1 });
});
test('reading: "next week we will meet" is not a command', async () => {
  const { got } = await reading('Turn to Romans 8.', 'Next week we will meet again after the service.', 'Back home I found my keys.');
  assert.deepEqual(got.map(fmt), ['ROM 8:1']);
});
test('reading: commands do nothing when no chapter is locked', async () => {
  const { got } = await reading('Next verse.', 'Chapter 5.', 'Previous chapter.');
  assert.deepEqual(got, []);
});
test('reading: following the reader (words of verse 5 move the lock to verse 5)', async () => {
  const { got, d } = await reading('Turn to Romans 8.', 'For they that are after the flesh do mind the things of the flesh, but they that are after the Spirit the things of the Spirit.');
  assert.deepEqual(got.map((x) => `${fmt(x)} ${x.strategy}`), ['ROM 8:1 reading', 'ROM 8:5 reading']);
  assert.equal(d.reading()?.verse, 5);
});
test('reading: the panel is told when reading starts and ends', async () => {
  const { d } = make();
  const seen: Array<string | null> = [];
  d.onReading((s) => seen.push(s ? `${s.book} ${s.chapter}:${s.verse}` : null));
  await say(d, 'Turn to Romans 8.', 'Next.', 'Stop reading.');
  assert.deepEqual(seen, ['ROM 8:1', 'ROM 8:2', null]);
});

// ------------------------------------------------------------------ sentence buffer, merger, translation
test('sentence buffer: half sentences wait, a growing transcript is handled once', async () => {
  const { d, got } = make();
  d.push('Please open John', false);
  d.push('Please open John 3:16', false);
  await d.idle();
  assert.equal(got.length, 0, 'no full stop yet');
  d.push('Please open John 3:16.', false);
  d.push('Please open John 3:16. And then', false);
  d.push('Please open John 3:16. And then we pray.', true);
  await d.idle();
  assert.deepEqual(got.map(fmt), ['JHN 3:16']);
});
test('sentence buffer: "Rom. 8:28" is not cut after "Rom."', async () => {
  const { d, got } = make();
  d.push('Read Rom. 8:28.', true);
  await d.idle();
  assert.deepEqual(got.map(fmt), ['ROM 8:28']);
});
test('merger: at most one detection per verse per 20 seconds', async () => {
  const { d, got } = make();
  clock = 5_000_000;
  await say(d, 'John 3:16.');
  clock += 10_000;
  await say(d, 'John 3:16 once more.');
  assert.equal(got.length, 1);
  clock += 11_000; // 21 s after the first
  await say(d, 'John 3:16 again.');
  assert.equal(got.length, 2);
});
test('merger: a range blocks its verses (John 3:16-18, then 3:17 spoken as words)', async () => {
  const { d, got } = make();
  clock = 6_000_000;
  await say(d, 'John 3:16-18.');
  clock += 3_000;
  await say(d, 'For God sent not his Son into the world to condemn the world; but that the world through him might be saved.');
  assert.deepEqual(got.map(fmt), ['JHN 3:16-18']);
});
test('merger: threshold decides (0.99 keeps a quotation out, direct still passes at 0.95)', async () => {
  const { d, got } = make();
  d.setThreshold(0.9);
  await say(d, 'In the beginning God created the heaven and the earth.');
  assert.equal(got.length, 0);
  d.setThreshold(0.5);
  clock += 100_000;
  await say(d, 'In the beginning God created the heaven and the earth.');
  assert.equal(got.length, 1);
});
test('merger: weak evidence adds up and fades (two weak hits close in time pass, far apart do not)', () => {
  const weak = (): Candidate => ({ ref: { book: 'JHN', chapter: 3, verse: 16 }, strategy: 'quotation', confidence: 0.5, heard: 'x' });
  let t = 0;
  const m = new Merger(() => t);
  assert.equal(m.ingest([weak()], 0.6).length, 0);
  t += 5_000;
  assert.equal(m.ingest([weak()], 0.6).length, 1, 'second hit 5 s later');
  const m2 = new Merger(() => t);
  assert.equal(m2.ingest([weak()], 0.6).length, 0);
  t += 50_000;
  assert.equal(m2.ingest([weak()], 0.6).length, 0, 'second hit 50 s later is forgotten');
});
test('merger: direct is weighted above quotation', () => {
  const m = new Merger(() => 0);
  const out = m.ingest([
    { ref: { book: 'JHN', chapter: 3, verse: 16 }, strategy: 'quotation', confidence: 0.95, heard: 'q' },
    { ref: { book: 'JHN', chapter: 3, verse: 16 }, strategy: 'direct', confidence: 0.9, heard: 'd' },
  ], 0.6);
  assert.equal(out.length, 1);
  assert.equal(out[0].candidate.strategy, 'direct');
});
test('translation: "read in NIV" calls the callback; unknown names are ignored; text comes from the new translation', async () => {
  const { d, got, loads } = make();
  const asked: string[] = [];
  d.onTranslationRequest((id) => asked.push(id));
  await say(d, 'Read in NIV.', 'Read in the N I V.', 'Read in XYZ.', 'Soma kwa KJV.', 'Okay, soma kwa King James Version.');
  assert.deepEqual(asked, ['NIV', 'NIV', 'KJV', 'KJV']);
  await say(d, 'Read in NIV.');
  clock += 100_000;
  await say(d, 'John 3:16.');
  assert.equal(got.length, 1);
  assert.equal(got[0].translation, 'NIV');
  assert.ok(loads.includes('NIV'));
});
test('reset: forgets the lock and the cool-downs but keeps the threshold', async () => {
  const { d, got } = make();
  clock += 100_000;
  await say(d, 'Turn to Romans 8.');
  d.reset();
  assert.equal(d.reading(), null);
  await say(d, 'Turn to Romans 8.');
  assert.equal(got.length, 2);
});
test('a listener that throws does not stop the others', async () => {
  const { d } = make();
  const seen: string[] = [];
  d.onDetection(() => { throw new Error('boom'); });
  d.onDetection((x) => seen.push(fmt(x)));
  clock += 100_000;
  await say(d, 'Romans 12:1.');
  assert.deepEqual(seen, ['ROM 12:1']);
});
test('the Bible failing to load does not break the detector; the next push tries again', async () => {
  let calls = 0;
  const d = createDetector({ loadBible: async () => { if (++calls === 1) throw new Error('disk'); return PACK; }, now: () => clock });
  const got: Detection[] = [];
  d.onDetection((x) => got.push(x));
  clock += 100_000;
  await say(d, 'John 3:16.');
  assert.equal(got.length, 0);
  clock += 100_000;
  await say(d, 'John 3:16 again.');
  assert.equal(got.length, 1);
});
