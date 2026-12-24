// Small helpers shared by convert.mjs, import-ebible.mjs and check-pack.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { BOOK_IDS } from './books.mjs';

/** Parse "--key value" and "--flag" arguments; bare words go to _. */
export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[k] = true;
      else { out[k] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

/** Clean one verse: collapse spaces, trim. */
export function cleanText(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}

/** Builder that turns (book, chapter, verse, text) into BiblePack.books. */
export function createPackBuilder() {
  const books = {};
  const warnings = [];
  return {
    warnings,
    put(bookId, chapter, verse, text) {
      if (!BOOK_IDS.includes(bookId)) { warnings.push(`unknown book ${bookId}`); return; }
      if (!(chapter >= 1) || !(verse >= 1)) { warnings.push(`bad ref ${bookId} ${chapter}:${verse}`); return; }
      const ch = ((books[bookId] ??= {})[String(chapter)] ??= []);
      while (ch.length < verse) ch.push(null);
      if (ch[verse - 1]) warnings.push(`duplicate ${bookId} ${chapter}:${verse} (kept first)`);
      else ch[verse - 1] = text;
    },
    /** Books in canonical order; holes stay null ("not available locally"). */
    build() {
      const ordered = {};
      for (const id of BOOK_IDS) {
        if (!books[id]) continue;
        const chs = Object.keys(books[id]).map(Number).sort((a, b) => a - b);
        ordered[id] = {};
        for (const c of chs) ordered[id][String(c)] = books[id][String(c)];
      }
      return ordered;
    },
  };
}

export function writePack(file, pack) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(pack), 'utf8');
  return fs.statSync(file).size;
}

/** Count books / chapters / verses (non-null) / nulls / empty strings. */
export function countPack(pack) {
  let books = 0, chapters = 0, verses = 0, nulls = 0, empty = 0;
  for (const id of Object.keys(pack.books)) {
    books++;
    for (const arr of Object.values(pack.books[id])) {
      chapters++;
      for (const v of arr) {
        if (v === null) nulls++;
        else if (v === '') empty++;
        else verses++;
      }
    }
  }
  return { books, chapters, verses, nulls, empty };
}
