# Phase 1 hand-back: data, words, guides (p1-gemini)

Folders in this zip (all owned by this role): `app/data/`, `app/i18n/`, `docs/`, `tools/bible/`. Nothing else was touched.
Needs only Node 18+ (tested on Node 22). No npm packages. Run every command from the project root.

## What is new
| File | What it is |
|---|---|
| `app/data/kjv.pack.json` | Full KJV in the `BiblePack` shape from `services/bibleStore.ts`: `{ info: { id: "KJV", name, language: "en" }, books: { GEN: { "1": [verse1, ...] } } }`. Compact JSON, 4.0 MB. |
| `app/data/book-names.json` | The 66 engine ids with English name, Kiswahili name, testament. |
| `tools/bible/convert.mjs` | JSON Bible (books/chapters/verses shape) -> pack. |
| `tools/bible/check-pack.mjs` | Shape check + KJV counts and spot checks. |
| `tools/bible/import-ebible.mjs` | eBible.org VPL (.txt/.xml), USFM folder, or "Yohana 3:16 ..." lines -> pack. Kiswahili, English, OSIS and USFM book names mapped to engine ids. |
| `tools/bible/test-import.mjs`, `tools/bible/samples/` | Importer tests on invented sample text ("Mfano ..."), plus a full KJV round trip. |
| `tools/bible/books.mjs`, `packUtil.mjs` | Shared book table and helpers. |
| `app/i18n/en.json`, `sw.json` | 94 keys, every visible string in `app/renderer/operator/index.html`. `app/i18n/check.mjs` checks coverage. |
| `docs/guide-v2.md` | One-page Windows guide for the operator (draft). |
| `docs/sw-review.md` | Kiswahili lines for a native speaker. |
| `docs/bible-sources.md` | Licence for each Bible source. |

## How to run
```
# 1. KJV pack (kjv.json is in the old studio zip under bibles/)
curl -L -o tools/bible/source/en_kjv.json https://raw.githubusercontent.com/thiagobodruk/bible/master/json/en_kjv.json
node tools/bible/convert.mjs --in <path>/bibles/kjv.json --caps-from tools/bible/source/en_kjv.json
node tools/bible/check-pack.mjs

# 2. Kiswahili: download swh1850_vpl.zip from https://ebible.org/Bible/details.php?id=swh1850 and unzip
node tools/bible/import-ebible.mjs --in swh1850_vpl.txt --id SWH1850 --name "Biblia Takatifu (Krapf 1850)"
node tools/bible/check-pack.mjs --pack app/data/swh1850.pack.json --partial --spot JHN.3.16
node tools/bible/test-import.mjs

# 3. Strings
node app/i18n/check.mjs
```

## Check results (run here)
- `check-pack.mjs` on `kjv.pack.json`: **all passed**. 66 books, 1189 chapters, 31102 verses, 0 gaps; John 3:16, Psalm 23:1 ("The LORD is my shepherd; I shall not want."), Revelation 22:21 exact.
- `test-import.mjs`: **all 22 sample checks passed** (VPL text with BOM and Windows line ends, VPL XML entities, Kiswahili names incl. "I Samweli", "Wimbo Ulio Bora", "Matendo ya Mitume", verse ranges, USFM footnotes/cross-refs/headings/psalm titles/poetry removed or joined correctly, non-66 books skipped) and **all 31102 KJV verses identical** after pack -> VPL -> importer.
- `app/i18n/check.mjs`: same 94 keys in both files, no empty values, 85 of 85 visible strings in `index.html` covered.

## Findings you should know about
1. **The given kjv.json has lost the KJV capitals**: 0 "LORD", 0 "GOD"; it prints "the Lord" for both the LORD and the Lord, and "I Am That I Am". Without a fix the Psalm 23:1 spot check fails. `--caps-from` copies capitals from a second public-domain KJV, word by word, only when the word matches: 6889 words fixed in 5783 verses. About 52 verses with capitals in the reference could not be matched word-for-word and keep the lower-case form. The shipped pack was built with `--caps-from`.
2. **The word rule vs Scripture**: 2 Kings 5:12 names a river of Damascus that has the same spelling as the old product name (the verse that starts "Are not ... and Pharpar"). I left the Bible text unchanged; any grep gate for that name must skip `app/data/*.pack.json`. This file and that verse are the only hits.
3. **swh1850 is portions only** (public domain). Expect many missing books; the app will show them as not available. The full CC BY-SA option is `swhulb` (needs the credit line, see `docs/bible-sources.md`).
4. **No `docks/` folder** exists in `baseline-p0.zip`; strings come from `index.html` only. Text set from `operator.ts` (chips, banners, notes, preflight results) is **not** covered yet; that is the Phase 2 coverage check. Five keys are inferred from the hints (Stop stream, Stop recording, Stop notices, camera "Off", Edit song); please confirm.

## Defaults I picked
- Keys are flat with dots (`transport.take`), grouped by screen area. "Every [n] seconds" is split into `notices.everyBefore` / `notices.everyAfter` because Kiswahili word order differs.
- Pack id from `--id`, upper-case; output defaults to `app/data/<id>.pack.json`. Verse ranges ("16-17") keep the text on the first verse and leave the others as `""`.
- `book-names.json` is written by `convert.mjs`.

## Not tested
- Loading the packs inside the running app (`bibleStore.importBible`) and the gate commands (`npm run typecheck` etc.); this role ships no app code.
- A real eBible download: ebible.org is not reachable from my sandbox, so the importer was tested on samples written in eBible's formats.
- The guide on a real Windows machine.

## REQUESTS.md lines (for Claude 1 to add)
- Gemini, `app/scripts/build.mjs` (Claude 1): copy `app/data/*.pack.json` and `app/i18n/*.json` into the build; needed so the full KJV and strings ship.
- Gemini, `app/renderer/operator/**` (Claude 2): read labels from `app/i18n/<lang>.json` by key instead of text in HTML; keys listed in `en.json`.
- Gemini, song parser (owner of `state/`, Claude 1): accept "Ubeti N" as a part name like "Verse N", or tell me to drop it from the Kiswahili song hint.
- Gemini, `tools/uitest/**` (Claude 1): the old-name grep must exclude `app/data/*.pack.json` (2 Kings 5:12).
