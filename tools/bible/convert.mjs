#!/usr/bin/env node
// Convert a "books[].chapters[].verses[]" JSON Bible (e.g. kjv.json from the old
// studio's bibles/ folder, or midvash/bible-data) into the app's BiblePack format.
//
//   node tools/bible/convert.mjs --in path/to/kjv.json
//   node tools/bible/convert.mjs --in path/to/kjv.json --out app/data/kjv.pack.json --id KJV --name "King James Version" --lang en
//   node tools/bible/convert.mjs --in path/to/kjv.json --caps-from path/to/en_kjv.json
//
// --caps-from: the kjv.json we were given has lost the KJV capitals ("the Lord" where the
// printed KJV has "the LORD", "I Am" for "I AM"). Pass a second KJV in the
// thiagobodruk/bible en_kjv.json shape ([{ name, chapters: [[verse, ...]] }], 66 books in
// order) and every ALL-CAPS word in it is copied onto the same word in our text. Only
// letter case changes, and only where both verses have the same
// number of words and the word itself matches.
//
// Writes the pack (BiblePack from services/bibleStore.ts):
//   { info: { id, name, language }, books: { GEN: { "1": ["verse 1", "verse 2", ...] }, ... } }
// and app/data/book-names.json (engine id, English name, Kiswahili name, testament).
import fs from 'node:fs';
import path from 'node:path';
import { BOOKS, BOOK_IDS, toBookId } from './books.mjs';
import { parseArgs, cleanText, createPackBuilder, writePack, countPack } from './packUtil.mjs';

const args = parseArgs(process.argv.slice(2));
const input = args.in || args._[0] || 'tools/bible/source/kjv.json';
const output = args.out || 'app/data/kjv.pack.json';
const lang = args.lang || 'en';

if (!fs.existsSync(input)) {
  console.error(`Input not found: ${input}\nUse: node tools/bible/convert.mjs --in <path to kjv.json>`);
  process.exit(1);
}
if (!['en', 'sw'].includes(lang)) { console.error('--lang must be en or sw'); process.exit(1); }

const src = JSON.parse(fs.readFileSync(input, 'utf8'));
if (!Array.isArray(src.books)) { console.error('Input has no books[] array.'); process.exit(1); }

const id = String(args.id || src.version || 'KJV').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
const name = args.name || src.name || id;
const pb = createPackBuilder();

let capsRef = null; // set by --caps-from
const capsStats = { verses: 0, words: 0, mismatched: 0 };

src.books.forEach((b, index) => {
  // Prefer the English name; fall back to the OSIS code, then canonical position (bookId 1..66).
  let bookId = toBookId(b.englishName ?? '') || toBookId(b.book ?? '');
  if (!bookId && src.books.length === 66) bookId = BOOK_IDS[(Number(b.bookId) || index + 1) - 1];
  if (!bookId) { pb.warnings.push(`skipped book "${b.englishName ?? b.book}"`); return; }
  for (const ch of b.chapters ?? []) {
    for (const v of ch.verses ?? []) pb.put(bookId, Number(ch.chapter), Number(v.number), cleanText(v.text));
  }
});

if (args['caps-from']) restoreCaps(args['caps-from']);

const pack = { info: { id, name, language: lang }, books: packBooksRef() };
const bytes = writePack(output, pack);

const namesFile = path.join(path.dirname(output), 'book-names.json');
fs.writeFileSync(namesFile, JSON.stringify(BOOKS, null, 2) + '\n', 'utf8');

const c = countPack(pack);
console.log(`Wrote ${output} (${(bytes / 1048576).toFixed(2)} MB): ${c.books} books, ${c.chapters} chapters, ${c.verses} verses, ${c.nulls} gaps.`);
console.log(`Wrote ${namesFile}`);
if (pb.warnings.length) {
  console.log(`${pb.warnings.length} warning(s):`);
  for (const w of pb.warnings.slice(0, 20)) console.log('  ' + w);
}

function restoreCaps(refFile) {
  const raw = fs.readFileSync(refFile, 'utf8').replace(/^\uFEFF/, '');
  capsRef = JSON.parse(raw);
  if (!Array.isArray(capsRef) || capsRef.length !== 66) { console.error('--caps-from file is not a 66-book array'); process.exit(1); }
  const words = (t) => t.match(/[A-Za-z]+/g) ?? [];
  for (let bi = 0; bi < 66; bi++) {
    const id = BOOK_IDS[bi];
    const chapters = packBooksRef()[id];
    if (!chapters) continue;
    capsRef[bi].chapters.forEach((verses, ci) => {
      const arr = chapters[String(ci + 1)];
      if (!arr) return;
      verses.forEach((refText, vi) => {
        const ours = arr[vi];
        if (typeof ours !== 'string') return;
        const rw = words(refText.replace(/[{}]/g, '').replace(/(\w)-(\w)/g, '$1$2'));
        const ow = words(ours);
        // Same number of words is required; a word gets capitals only where both texts have that same word.
        if (rw.length !== ow.length) {
          if (rw.some((w) => w.length > 1 && w === w.toUpperCase())) capsStats.mismatched++;
          return;
        }
        let k = 0, changed = 0;
        const fixed = ours.replace(/[A-Za-z]+/g, (w) => {
          const r = rw[k++];
          if (r !== w && r.length > 1 && r === r.toUpperCase() && r.toLowerCase() === w.toLowerCase()) { changed++; return r; }
          return w;
        });
        if (changed) { arr[vi] = fixed; capsStats.verses++; capsStats.words += changed; }
      });
    });
  }
  console.log(`Capitals restored: ${capsStats.words} words in ${capsStats.verses} verses; ${capsStats.mismatched} verses with capitals could not be matched word-for-word.`);
}

function packBooksRef() { return (packBooksRef.cache ??= pb.build()); }
