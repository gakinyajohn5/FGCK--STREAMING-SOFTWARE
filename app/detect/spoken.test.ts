/** Spoken-text samples as the speech engine would write them (English and Kiswahili). Run with: npm run test:detect */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createDetector, type BibleIndex, type Detection } from './index';

const PACK = JSON.parse(fs.readFileSync(path.resolve('app/data/kjv.pack.json'), 'utf8')) as BibleIndex;

async function hear(...utterances: string[]): Promise<string[]> {
  const d = createDetector({ loadBible: async () => PACK });
  const got: Detection[] = [];
  d.onDetection((x) => got.push(x));
  for (const u of utterances) {
    d.push(u, true);
    await d.idle();
  }
  return got.map((x) => `${x.ref.book} ${x.ref.chapter}:${x.ref.verse}${x.ref.verseEnd ? `-${x.ref.verseEnd}` : ''}`);
}

const SAMPLES: [said: string, expected: string][] = [
  ['John chapter three verse sixteen.', 'JHN 3:16'],
  [' John chapter 3, verse 16.', 'JHN 3:16'],
  ['Psalm 23:1', 'PSA 23:1'],
  ['Romans 8:28', 'ROM 8:28'],
  ['First Corinthians thirteen verse four', '1CO 13:4'],
  ['Second Timothy one seven', '2TI 1:7'],
  ['Psalm one hundred and nineteen verse one hundred and five', 'PSA 119:105'],
  ['Hebrews eleven one', 'HEB 11:1'],
  ['Ephesians chapter two verses eight to nine', 'EPH 2:8-9'],
  ['Jon chapter three verse sixteen', 'JHN 3:16'],
  ['Romance eight twenty eight', 'ROM 8:28'],
  ['Filipians four thirteen', 'PHP 4:13'],
  ['Efesians six ten', 'EPH 6:10'],
  ['Revelations 3:20', 'REV 3:20'],
  ['Yohana mlango wa tatu mstari wa kumi na sita', 'JHN 3:16'],
  ['Yohana sura ya tatu mstari wa kumi na sita.', 'JHN 3:16'],
  ['Zaburi ya ishirini na tatu mstari wa kwanza', 'PSA 23:1'],
  ['Warumi sura ya nane mstari wa ishirini na nane', 'ROM 8:28'],
  ['Luka mlango wa kumi na tano mstari wa saba', 'LUK 15:7'],
  ['Isaya arobaini mstari wa thelathini na moja', 'ISA 40:31'],
  ['Wakorintho wa kwanza kumi na tatu mstari wa nne', '1CO 13:4'],
  ['Matendo ya Mitume mbili thelathini na nane', 'ACT 2:38'],
  ['Yeremia ishirini na tisa mstari wa kumi na moja', 'JER 29:11'],
  ['For God so loved the world that he gave his only begotten son', 'JHN 3:16'],
];

for (const [said, expected] of SAMPLES) {
  test(`heard: ${said.trim()}`, async () => assert.deepEqual(await hear(said), [expected]));
}

test('a book and its chapter in two breaths', async () => {
  assert.deepEqual(await hear('Turn with me to John', 'chapter three verse sixteen'), ['JHN 3:16']);
});

test('a short sermon without references shows nothing', async () => {
  assert.deepEqual(
    await hear(
      'Good morning church, we thank God for this day.',
      'Please sit down. We have three announcements today.',
      'Mark my words, the number one thing is prayer.',
      'Bwana asifiwe, leo tunataka kumshukuru Mungu.',
      'Job number two is to clean the hall by three.',
      'I spoke to John.',
      'Five people came.',
      'We love romance.',
      'Chapter one of our lives.',
    ),
    [],
  );
});

test('the same verse is not shown twice within 20 seconds', async () => {
  assert.deepEqual(await hear('John 3:16', 'John 3:16', 'Yohana 3:16'), ['JHN 3:16']);
});
