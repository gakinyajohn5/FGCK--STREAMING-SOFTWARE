#!/usr/bin/env node
// Strings check for app/i18n.
//   node app/i18n/check.mjs [path/to/operator/index.html ...]
// 1. en.json and sw.json have the same keys and no empty values.
// 2. Every visible text, placeholder, title, aria-label and label in the given HTML files
//    (default: app/renderer/operator/index.html and any app/renderer/operator/docks/*.html)
//    is an English value in en.json. Anything missing is printed so it can be added.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const en = JSON.parse(fs.readFileSync(path.join(here, 'en.json'), 'utf8'));
const sw = JSON.parse(fs.readFileSync(path.join(here, 'sw.json'), 'utf8'));
let failed = 0;
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) failed++; };

const ek = Object.keys(en), sk = Object.keys(sw);
const onlyEn = ek.filter((k) => !(k in sw)), onlySw = sk.filter((k) => !(k in en));
ok(onlyEn.length === 0 && onlySw.length === 0, `same keys in en.json and sw.json (${ek.length})` + (onlyEn.length + onlySw.length ? `: ${[...onlyEn, ...onlySw].join(', ')}` : ''));
const empty = [...ek.filter((k) => !String(en[k]).trim()), ...sk.filter((k) => !String(sw[k]).trim())];
ok(empty.length === 0, 'no empty values' + (empty.length ? `: ${empty.join(', ')}` : ''));
const root = path.resolve(here, '..');
let files = process.argv.slice(2);
if (!files.length) {
  files = [path.join(root, 'renderer/operator/index.html')];
  const docks = path.join(root, 'renderer/operator/docks');
  if (fs.existsSync(docks)) for (const f of fs.readdirSync(docks)) if (f.endsWith('.html')) files.push(path.join(docks, f));
}

const decode = (s) => s.replace(/&#10;/g, '\n').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ');
const values = new Set(Object.values(en).map((v) => v.trim()));
for (const f of files) {
  if (!fs.existsSync(f)) { console.log(`skip  ${f} (not found)`); continue; }
  let html = fs.readFileSync(f, 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<head>[\s\S]*?<\/head>/, '');
  const found = new Set();
  for (const m of html.matchAll(/\s(?:placeholder|title|aria-label)="([^"]+)"/g)) found.add(decode(m[1]).trim());
  for (const m of html.matchAll(/>([^<>]+)</g)) {
    const t = decode(m[1]).replace(/\s+/g, ' ').trim();
    if (t && /[A-Za-z]/.test(t)) found.add(t);
  }
  const missing = [...found].filter((t) => !values.has(t) && !values.has(t.replace(/\s+/g, ' ')));
  ok(missing.length === 0, `${path.relative(process.cwd(), f)}: ${found.size} visible strings, ${missing.length} not in en.json`);
  for (const t of missing) console.log(`        missing: ${JSON.stringify(t)}`);
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nStrings check passed');
process.exit(failed ? 1 : 0);
