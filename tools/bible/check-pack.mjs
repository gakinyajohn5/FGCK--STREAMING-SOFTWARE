#!/usr/bin/env node
// Check a Bible pack file against the BiblePack shape and expected counts.
//
//   node tools/bible/check-pack.mjs                      (checks app/data/kjv.pack.json as full KJV)
//   node tools/bible/check-pack.mjs --pack app/data/swh1850.pack.json --partial
//
// Full KJV expectations: 66 books, 1189 chapters, 31102 verses, and the three spot checks.
// --partial skips the count/spot checks (for portions like swh1850) and only checks the shape.
// Exit code 0 = all passed, 1 = something failed.
import fs from 'node:fs';
import { BOOK_IDS } from './books.mjs';
import { parseArgs, countPack } from './packUtil.mjs';

const args = parseArgs(process.argv.slice(2));
const file = args.pack || args._[0] || 'app/data/kjv.pack.json';
const partial = !!args.partial;
let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failed++; };

if (!fs.existsSync(file)) { console.error(`Pack not found: ${file}`); process.exit(1); }
const pack = JSON.parse(fs.readFileSync(file, 'utf8'));

// --- shape (BiblePack in services/bibleStore.ts)
const info = pack.info ?? {};
ok(typeof info.id === 'string' && /^[A-Za-z0-9_-]+$/.test(info.id), `info.id "${info.id}" is letters/digits/_/-`);
ok(typeof info.name === 'string' && info.name.length > 0, `info.name "${info.name}"`);
ok(info.language === 'en' || info.language === 'sw', `info.language "${info.language}" is en or sw`);
ok(Object.keys(pack).sort().join() === 'books,info', 'top level has only info and books');
ok(Object.keys(info).sort().join() === 'id,language,name', 'info has only id, name, language');

let shapeBad = 0;
const keys = Object.keys(pack.books ?? {});
for (const id of keys) {
  if (!BOOK_IDS.includes(id)) { shapeBad++; console.log(`  unknown book id ${id}`); continue; }
  for (const [ch, arr] of Object.entries(pack.books[id])) {
    if (!/^[1-9]\d*$/.test(ch) || !Array.isArray(arr)) { shapeBad++; continue; }
    for (const v of arr) if (v !== null && typeof v !== 'string') shapeBad++;
  }
}
ok(shapeBad === 0, 'every book id is a BookId, chapters are "1".."N", verses are string or null');
const order = keys.map((k) => BOOK_IDS.indexOf(k));
ok(order.every((v, i) => i === 0 || v > order[i - 1]), 'books are in canonical order');

const c = countPack(pack);
console.log(`      counts: ${c.books} books, ${c.chapters} chapters, ${c.verses} verses, ${c.nulls} gaps, ${c.empty} empty`);

const verse = (b, ch, v) => pack.books?.[b]?.[String(ch)]?.[v - 1] ?? null;

if (!partial) {
  ok(c.books === 66, `66 books (got ${c.books})`);
  ok(c.chapters === 1189, `1189 chapters (got ${c.chapters})`);
  ok(c.verses === 31102, `31102 verses (got ${c.verses})`);
  ok(c.nulls === 0 && c.empty === 0, 'no gaps or empty verses');
  const spots = [
    ['JHN', 3, 16, 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.'],
    ['PSA', 23, 1, 'The LORD is my shepherd; I shall not want.'],
    ['REV', 22, 21, 'The grace of our Lord Jesus Christ be with you all. Amen.'],
  ];
  for (const [b, ch, v, want] of spots) {
    const got = verse(b, ch, v);
    ok(got === want, `${b} ${ch}:${v} = "${got}"`);
  }
} else {
  for (const ref of String(args.spot || '').split(',').filter(Boolean)) {
    const m = ref.match(/^(\w{3})\.(\d+)\.(\d+)$/);
    if (!m) continue;
    const got = verse(m[1], +m[2], +m[3]);
    ok(typeof got === 'string' && got.length > 0, `${ref} = "${got}"`);
  }
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
