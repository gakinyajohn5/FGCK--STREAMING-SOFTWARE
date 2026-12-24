#!/usr/bin/env node
// Runs import-ebible.mjs on the small made-up samples in tools/bible/samples/ and checks the results.
//   node tools/bible/test-import.mjs
// The sample text is invented test text ("Mfano ..."), not Scripture.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'biblepack-'));
let failed = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) failed++; };

function run(input, id) {
  const out = path.join(tmp, `${id}.pack.json`);
  const log = execFileSync(process.execPath, [path.join(here, 'import-ebible.mjs'), '--in', path.join(here, 'samples', input), '--id', id, '--name', `Test ${id}`, '--out', out], { encoding: 'utf8' });
  console.log(log.trim().split('\n').map((l) => '      ' + l).join('\n'));
  execFileSync(process.execPath, [path.join(here, 'check-pack.mjs'), '--pack', out, '--partial'], { encoding: 'utf8' });
  return JSON.parse(fs.readFileSync(out, 'utf8'));
}
const v = (p, b, c, n) => p.books?.[b]?.[String(c)]?.[n - 1];

console.log('VPL text (BOM, Windows line ends, unknown book, empty verse)');
let p = run('sample_vpl.txt', 'T1');
ok(p.info.language === 'sw' && p.info.id === 'T1', 'info is { id: T1, language: sw }');
ok(v(p, 'GEN', 1, 1)?.startsWith('Mfano wa majaribio'), 'GEN 1:1 read, BOM removed');
ok(v(p, 'PSA', 23, 2) === 'Mfano: Zaburi 23 mstari wa 2.', 'PSA 23:2 read, no \\r left');
ok(v(p, 'JHN', 3, 16) === 'Mfano: Yohana 3:16.' && v(p, 'JHN', 3, 1) === null, 'JHN 3:16 read; verses 1-15 are null gaps');
ok(v(p, 'JHN', 3, 17) === undefined, 'empty verse line ignored');
ok(!('TOB' in p.books), 'Tobit skipped');
ok(v(p, 'REV', 22, 21) === 'Mfano: Ufunuo 22:21.', 'REV 22:21 read');

console.log('VPL XML');
p = run('sample_vpl.xml', 'T2');
ok(v(p, 'MAT', 5, 3) === 'Mfano: Mathayo 5:3 & alama "za" XML.', 'MAT 5:3 with XML entities decoded');
ok(v(p, '1JN', 4, 8) === 'Mfano: 1 Yohana 4:8.', '1JN 4:8 read');

console.log('Kiswahili book names');
p = run('sample_names.txt', 'T3');
ok(v(p, 'JHN', 3, 16)?.includes('Yohana 3:16'), 'Yohana -> JHN');
ok(v(p, '1CO', 13, 4) !== undefined, '1 Wakorintho -> 1CO');
ok(v(p, '1SA', 3, 10) !== undefined, 'I Samweli -> 1SA');
ok(v(p, 'ACT', 2, 38) !== undefined, 'Matendo ya Mitume -> ACT');
ok(v(p, 'PSA', 119, 105) !== undefined, 'Zaburi -> PSA');
ok(v(p, 'SNG', 2, 4) !== undefined, 'Wimbo Ulio Bora -> SNG');
ok(v(p, 'REV', 22, 20)?.startsWith('Mfano') && v(p, 'REV', 22, 21) === '', 'range 20-21: text on 20, 21 empty');

console.log('USFM folder');
p = run('sample_usfm', 'T4');
ok(v(p, 'JHN', 3, 1) === 'Mfano: Yohana 3:1 na neno lenye alama.', 'word attributes and footnote removed');
ok(v(p, 'JHN', 3, 2) === 'Mfano: Yohana 3:2 bila marejeo.', 'cross-reference removed');
ok(v(p, 'JHN', 3, 16) === 'Mfano: Yohana 3:16, mstari wa kwanza wa shairi, na mstari wa pili wa shairi.', 'poetry lines joined, heading after it not included');
ok(v(p, 'JHN', 3, 17) === 'Mfano: mistari 17 na 18 pamoja, neno la ziada na Bwana.', 'character styles kept as plain words');
ok(v(p, 'PSA', 23, 1) === 'Mfano: Zaburi 23:1.', 'psalm title (\\d) not part of verse 1');
ok(Object.keys(p.books).join() === 'PSA,JHN', 'books in canonical order (PSA before JHN)');

// Full-size round trip: write the KJV pack out as eBible VPL, import it back, compare every verse.
const kjvFile = path.join(here, '..', '..', 'app', 'data', 'kjv.pack.json');
if (fs.existsSync(kjvFile)) {
  console.log('Round trip: app/data/kjv.pack.json -> VPL -> importer');
  const kjv = JSON.parse(fs.readFileSync(kjvFile, 'utf8'));
  const lines = [];
  for (const [b, chs] of Object.entries(kjv.books)) for (const [c, vs] of Object.entries(chs)) vs.forEach((t, i) => lines.push(`${b} ${c}:${i + 1} ${t}`));
  fs.mkdirSync(path.join(tmp, 'rt'));
  fs.writeFileSync(path.join(tmp, 'rt', 'kjv_vpl.txt'), lines.join('\n'));
  const out = path.join(tmp, 'RT.pack.json');
  execFileSync(process.execPath, [path.join(here, 'import-ebible.mjs'), '--in', path.join(tmp, 'rt', 'kjv_vpl.txt'), '--id', 'RT', '--lang', 'en', '--out', out]);
  const back = JSON.parse(fs.readFileSync(out, 'utf8'));
  ok(JSON.stringify(back.books) === JSON.stringify(kjv.books), `all ${lines.length} verses identical after round trip`);
} else console.log('(skipped KJV round trip: run convert.mjs first)');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} test(s) FAILED` : '\nAll importer tests passed');
process.exit(failed ? 1 : 0);
