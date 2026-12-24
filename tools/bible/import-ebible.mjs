#!/usr/bin/env node
// Import an eBible.org Bible (e.g. Kiswahili swh1850 or swhulb) into the app's BiblePack format.
//
// Download one of these from the translation's page on eBible.org and unzip it:
//   *_vpl.zip   -> *_vpl.txt   one verse per line:   GEN 1:1 Hapo mwanzo ...      (recommended)
//                  *_vpl.xml   <v b="GEN" c="1" v="1">...</v>
//   *_usfm.zip  -> a folder of .usfm/.SFM files (\id, \c, \v markers)
// Plain "Book C:V text" lines with English or Kiswahili book names also work
// ("Yohana 3:16 ...", "1 Wakorintho 13:4 ...").
//
//   node tools/bible/import-ebible.mjs --in swh1850_vpl.txt --id SWH1850 --name "Biblia Takatifu (Krapf 1850)"
//   node tools/bible/import-ebible.mjs --in swhulb_usfm/ --id SWHULB --name "Swahili Unlocked Literal Bible" --out app/data/swhulb.pack.json
//
// Options: --lang sw (default) | en, --out (default app/data/<id lower-case>.pack.json).
// Books are mapped to the engine's ids (GEN ... REV); books outside the 66 (e.g. Tobit) are skipped.
// Missing chapters/verses are simply absent or null, which the app shows as "not available".
import fs from 'node:fs';
import path from 'node:path';
import { toBookId } from './books.mjs';
import { parseArgs, cleanText, createPackBuilder, writePack, countPack } from './packUtil.mjs';

const args = parseArgs(process.argv.slice(2));
const input = args.in || args._[0];
if (!input || !fs.existsSync(input)) {
  console.error('Use: node tools/bible/import-ebible.mjs --in <file or folder> --id SWH1850 --name "Biblia Takatifu"');
  process.exit(1);
}
const id = String(args.id || path.basename(input).split(/[_.]/)[0] || 'SW').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
const name = args.name || id;
const lang = args.lang || 'sw';
const output = args.out || `app/data/${id.toLowerCase()}.pack.json`;
if (!['en', 'sw'].includes(lang)) { console.error('--lang must be en or sw'); process.exit(1); }

const pb = createPackBuilder();
const skipped = new Map(); // unknown book name -> count
const unknown = (b) => skipped.set(b, (skipped.get(b) ?? 0) + 1);
let ranges = 0;

const files = fs.statSync(input).isDirectory()
  ? fs.readdirSync(input).filter((f) => /\.(usfm|sfm|txt|xml)$/i.test(f)).sort().map((f) => path.join(input, f))
  : [input];

for (const f of files) {
  const text = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/^\s*\\id\s/m.test(text)) importUsfm(text);
  else if (/<v\s+b="/.test(text)) importVplXml(text);
  else importLines(text);
}

/** Put one verse, or a verse range "16-17" (text on the first verse, the rest left empty). */
function putVerse(bookId, chapter, verseSpec, raw) {
  const t = cleanText(raw);
  const m = String(verseSpec).match(/^(\d+)[a-z]?(?:\s*-\s*(\d+))?/);
  if (!m) return;
  const first = Number(m[1]);
  const last = m[2] ? Number(m[2]) : first;
  pb.put(bookId, chapter, first, t);
  if (last > first) { ranges++; for (let v = first + 1; v <= last; v++) pb.put(bookId, chapter, v, ''); }
}

// "GEN 1:1 text"  or  "Yohana 3:16 text"  or  "1 Wakorintho 13:4 text"
function importLines(text) {
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*((?:[1-3]|I{1,3})?\s*[^\d\s:][^:]*?)\s+(\d+):(\d+(?:-\d+)?[a-z]?)\s*(.*)$/u);
    if (!m) continue;
    const bookId = toBookId(m[1]);
    if (!bookId) { unknown(m[1].trim()); continue; }
    if (m[4].trim()) putVerse(bookId, Number(m[2]), m[3], m[4]);
  }
}

// <v b="GEN" c="1" v="1">text</v>
function importVplXml(text) {
  const re = /<v\s+b="([^"]+)"\s+c="(\d+)"\s+v="([^"]+)"\s*>([\s\S]*?)<\/v>/g;
  for (const m of text.matchAll(re)) {
    const bookId = toBookId(m[1]);
    if (!bookId) { unknown(m[1]); continue; }
    const body = decodeXml(m[4].replace(/<[^>]+>/g, ''));
    if (body.trim()) putVerse(bookId, Number(m[2]), m[3], body);
  }
}

function decodeXml(s) {
  return s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// USFM: keep verse text, drop footnotes, cross-references, headings and word attributes.
function importUsfm(text) {
  let t = text
    .replace(/\\(f|fe|x|ef|ex)\s[\s\S]*?\\\1\*/g, ' ')                       // notes
    .replace(/\\\+?w\s+([^|\\]*?)(?:\|[^\\]*)?\\\+?w\*/g, '$1')              // \w word|strong="..."\w*
    .replace(/\\\+?fig\s[\s\S]*?\\\+?fig\*/g, ' ');                          // figures
  const SKIP = /^(id|ide|h|toc\d*|toca\d*|mt\d*|mte\d*|ms\d*|mr|s\d*|sr|r|d|sp|cl|cp|ca|va|rem|sts|restore|imt\d*|is\d*|ip|ipi|im|imi|ipq|imq|ipr|iq\d*|ib|ili\d*|iot|io\d*|iex|imte\d*|ie|usfm|periph)$/;
  let book = null, chapter = 0, verse = null, buf = '', skipping = true;
  const flush = () => { if (book && verse !== null && buf.trim()) putVerse(book, chapter, verse, buf); verse = null; buf = ''; };
  const parts = t.split(/(\\\+?[a-z]+\d*\*?)/);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const mk = p.match(/^\\\+?([a-z]+\d*)(\*?)$/);
    if (!mk) { if (!skipping && verse !== null) buf += p; continue; }
    const [, tag, closing] = mk;
    if (closing) continue;                                // end of a character style: keep going
    const next = parts[i + 1] ?? '';
    if (tag === 'id') {
      flush();
      const code = next.trim().split(/\s+/)[0];
      book = toBookId(code);
      if (!book) unknown(code);
      chapter = 0; skipping = true; parts[i + 1] = ''; continue;
    }
    if (tag === 'c') { flush(); chapter = parseInt(next, 10); skipping = true; parts[i + 1] = ''; continue; }
    if (tag === 'v') {
      flush();
      const m = next.match(/^\s*(\S+)\s?([\s\S]*)$/);
      if (!m) continue;
      verse = m[1]; skipping = false; parts[i + 1] = m[2]; continue;
    }
    if (SKIP.test(tag)) { skipping = true; if (tag.startsWith('s') || tag === 'd' || tag === 'r' || tag === 'ms') { /* heading text ignored */ } continue; }
    // paragraph / poetry / character markers (\p \q1 \m \add \nd \wj ...): text continues
    skipping = false;
    if (verse !== null) buf += ' ';
  }
  flush();
}

const pack = { info: { id, name, language: lang }, books: pb.build() };
const c = countPack(pack);
if (c.verses === 0) {
  console.error('No verses found. Is this an eBible VPL (.txt/.xml) or USFM file?');
  process.exit(1);
}
const bytes = writePack(output, pack);
console.log(`Wrote ${output} (${(bytes / 1024).toFixed(1)} KB): ${c.books} books, ${c.chapters} chapters, ${c.verses} verses, ${c.nulls} gaps.`);
if (ranges) console.log(`${ranges} verse range(s) like "16-17": text kept on the first verse.`);
if (skipped.size) console.log('Skipped books not in the 66: ' + [...skipped].map(([b, n]) => `${b} (${n})`).join(', '));
if (pb.warnings.length) {
  console.log(`${pb.warnings.length} warning(s):`);
  for (const w of pb.warnings.slice(0, 20)) console.log('  ' + w);
}
