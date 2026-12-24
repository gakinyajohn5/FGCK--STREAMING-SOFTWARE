// Shared book table for the Bible tools.
// ids follow BOOK_IDS in state/verseParser.ts (USFM codes, same order).
// en = the engine's English book name, sw = common Kiswahili (Union Version style) name.

export const BOOKS = [
  ['GEN', 'Genesis', 'Mwanzo', 'OT'],
  ['EXO', 'Exodus', 'Kutoka', 'OT'],
  ['LEV', 'Leviticus', 'Mambo ya Walawi', 'OT'],
  ['NUM', 'Numbers', 'Hesabu', 'OT'],
  ['DEU', 'Deuteronomy', 'Kumbukumbu la Torati', 'OT'],
  ['JOS', 'Joshua', 'Yoshua', 'OT'],
  ['JDG', 'Judges', 'Waamuzi', 'OT'],
  ['RUT', 'Ruth', 'Ruthu', 'OT'],
  ['1SA', '1 Samuel', '1 Samweli', 'OT'],
  ['2SA', '2 Samuel', '2 Samweli', 'OT'],
  ['1KI', '1 Kings', '1 Wafalme', 'OT'],
  ['2KI', '2 Kings', '2 Wafalme', 'OT'],
  ['1CH', '1 Chronicles', '1 Mambo ya Nyakati', 'OT'],
  ['2CH', '2 Chronicles', '2 Mambo ya Nyakati', 'OT'],
  ['EZR', 'Ezra', 'Ezra', 'OT'],
  ['NEH', 'Nehemiah', 'Nehemia', 'OT'],
  ['EST', 'Esther', 'Esta', 'OT'],
  ['JOB', 'Job', 'Ayubu', 'OT'],
  ['PSA', 'Psalms', 'Zaburi', 'OT'],
  ['PRO', 'Proverbs', 'Mithali', 'OT'],
  ['ECC', 'Ecclesiastes', 'Mhubiri', 'OT'],
  ['SNG', 'Song of Solomon', 'Wimbo Ulio Bora', 'OT'],
  ['ISA', 'Isaiah', 'Isaya', 'OT'],
  ['JER', 'Jeremiah', 'Yeremia', 'OT'],
  ['LAM', 'Lamentations', 'Maombolezo', 'OT'],
  ['EZK', 'Ezekiel', 'Ezekieli', 'OT'],
  ['DAN', 'Daniel', 'Danieli', 'OT'],
  ['HOS', 'Hosea', 'Hosea', 'OT'],
  ['JOL', 'Joel', 'Yoeli', 'OT'],
  ['AMO', 'Amos', 'Amosi', 'OT'],
  ['OBA', 'Obadiah', 'Obadia', 'OT'],
  ['JON', 'Jonah', 'Yona', 'OT'],
  ['MIC', 'Micah', 'Mika', 'OT'],
  ['NAM', 'Nahum', 'Nahumu', 'OT'],
  ['HAB', 'Habakkuk', 'Habakuki', 'OT'],
  ['ZEP', 'Zephaniah', 'Sefania', 'OT'],
  ['HAG', 'Haggai', 'Hagai', 'OT'],
  ['ZEC', 'Zechariah', 'Zekaria', 'OT'],
  ['MAL', 'Malachi', 'Malaki', 'OT'],
  ['MAT', 'Matthew', 'Mathayo', 'NT'],
  ['MRK', 'Mark', 'Marko', 'NT'],
  ['LUK', 'Luke', 'Luka', 'NT'],
  ['JHN', 'John', 'Yohana', 'NT'],
  ['ACT', 'Acts', 'Matendo ya Mitume', 'NT'],
  ['ROM', 'Romans', 'Warumi', 'NT'],
  ['1CO', '1 Corinthians', '1 Wakorintho', 'NT'],
  ['2CO', '2 Corinthians', '2 Wakorintho', 'NT'],
  ['GAL', 'Galatians', 'Wagalatia', 'NT'],
  ['EPH', 'Ephesians', 'Waefeso', 'NT'],
  ['PHP', 'Philippians', 'Wafilipi', 'NT'],
  ['COL', 'Colossians', 'Wakolosai', 'NT'],
  ['1TH', '1 Thessalonians', '1 Wathesalonike', 'NT'],
  ['2TH', '2 Thessalonians', '2 Wathesalonike', 'NT'],
  ['1TI', '1 Timothy', '1 Timotheo', 'NT'],
  ['2TI', '2 Timothy', '2 Timotheo', 'NT'],
  ['TIT', 'Titus', 'Tito', 'NT'],
  ['PHM', 'Philemon', 'Filemoni', 'NT'],
  ['HEB', 'Hebrews', 'Waebrania', 'NT'],
  ['JAS', 'James', 'Yakobo', 'NT'],
  ['1PE', '1 Peter', '1 Petro', 'NT'],
  ['2PE', '2 Peter', '2 Petro', 'NT'],
  ['1JN', '1 John', '1 Yohana', 'NT'],
  ['2JN', '2 John', '2 Yohana', 'NT'],
  ['3JN', '3 John', '3 Yohana', 'NT'],
  ['JUD', 'Jude', 'Yuda', 'NT'],
  ['REV', 'Revelation', 'Ufunuo', 'NT'],
].map(([id, en, sw, testament]) => ({ id, en, sw, testament }));

export const BOOK_IDS = BOOKS.map((b) => b.id);

// Extra spellings seen in eBible files, OSIS, BibleWorks and Kiswahili Bibles.
const ALIASES = {
  GEN: ['gn', 'ge'], EXO: ['exod', 'ex', 'kut'], LEV: ['lv', 'walawi', 'law'],
  NUM: ['nm', 'nb', 'hes'], DEU: ['deut', 'dt', 'kumbukumbu', 'kum', 'torati'],
  JOS: ['josh', 'yos'], JDG: ['judg', 'jdgs', 'amu'], RUT: ['ruth', 'ru', 'rut'],
  '1SA': ['1sam'], '2SA': ['2sam'], '1KI': ['1kgs', '1kin', '1fal'], '2KI': ['2kgs', '2kin', '2fal'],
  '1CH': ['1chr', '1nya', '1nyakati'], '2CH': ['2chr', '2nya', '2nyakati'],
  NEH: ['ne'], EST: ['esth'], JOB: ['jb', 'ayu'], PSA: ['ps', 'psalm', 'pss', 'zab', 'zaburi'],
  PRO: ['prov', 'pr', 'mit', 'methali'], ECC: ['eccl', 'qoh', 'mhu'],
  SNG: ['song', 'sos', 'songofsongs', 'canticles', 'wim', 'wimbowasulemani', 'wimbowanyimbo'],
  ISA: ['is', 'isa'], JER: ['je', 'yer'], LAM: ['la', 'omb'], EZK: ['ezek', 'eze', 'eze'],
  DAN: ['dn', 'dan'], HOS: ['ho'], JOL: ['joel', 'joe', 'yoe'], AMO: ['amos', 'am'],
  OBA: ['obad', 'ob'], JON: ['jonah', 'jnh'], MIC: ['mi', 'mik'], NAM: ['nah', 'na'],
  HAB: ['hb'], ZEP: ['zeph', 'sef'], HAG: ['hg'], ZEC: ['zech', 'zek'], MAL: ['ml'],
  MAT: ['matt', 'mt', 'mathayo', 'mat', 'mt'], MRK: ['mark', 'mk', 'mar', 'mko'],
  LUK: ['luke', 'lk', 'lu'], JHN: ['john', 'jn', 'joh', 'yoh'],
  ACT: ['acts', 'ac', 'matendo', 'mdo', 'mate'], ROM: ['ro', 'rum'],
  '1CO': ['1cor', '1kor'], '2CO': ['2cor', '2kor'], GAL: ['ga', 'gal'], EPH: ['eph', 'efe'],
  PHP: ['phil', 'php', 'flp', 'fil'], COL: ['col', 'kol'],
  '1TH': ['1thess', '1the'], '2TH': ['2thess', '2the'], '1TI': ['1tim'], '2TI': ['2tim'],
  TIT: ['titus', 'ti'], PHM: ['phlm', 'philem', 'flm'], HEB: ['heb', 'ebr'],
  JAS: ['jas', 'jam', 'jm', 'yak'], '1PE': ['1pet', '1pt'], '2PE': ['2pet', '2pt'],
  '1JN': ['1john', '1jo', '1yoh'], '2JN': ['2john', '2jo', '2yoh'], '3JN': ['3john', '3jo', '3yoh'],
  JUD: ['jude', 'jd', 'yud'], REV: ['rev', 're', 'rv', 'apocalypse', 'ufu', 'ufunuowayohana'],
};

/** Lower-case, drop spaces/dots, turn leading "I ", "II ", "III " or "First"... into 1/2/3. */
export function normName(s) {
  let t = String(s).trim().toLowerCase();
  t = t.replace(/^(iii|ii|i)[\s.]+/, (m, r) => String(r.length));
  t = t.replace(/[.\s_\-']/g, '');
  t = t.replace(/^(first|kwanza)/, '1').replace(/^(second|pili)/, '2').replace(/^(third|tatu)/, '3');
  return t;
}

const LOOKUP = new Map();
for (const b of BOOKS) {
  for (const n of [b.id, b.en, b.sw, ...(ALIASES[b.id] || [])]) LOOKUP.set(normName(n), b.id);
}

/** Any book code or name (English, Kiswahili, OSIS, USFM) -> engine BookId, or null. */
export function toBookId(name) {
  return LOOKUP.get(normName(name)) ?? null;
}
