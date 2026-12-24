# Bible sources and licences

| Pack | Source | Licence found | What it means for us |
|---|---|---|---|
| `app/data/kjv.pack.json` (KJV) | `bibles/kjv.json` from the old studio folder (midvash/bible-data, field `"license": "public-domain"`). Capitals (LORD, GOD, I AM) restored from thiagobodruk/bible `json/en_kjv.json`. | Public domain. | Free to ship. Only exception worldwide: in the United Kingdom the KJV is under Crown letters patent. Not a concern for use in Kenya. |
| `swh1850` (eBible.org, Krapf 1850, Kimvita dialect) | https://ebible.org/Bible/details.php?id=swh1850 | Public domain (stated on the eBible page). | Free to ship. **Portions only** (eBible calls it "Portions of the New Testament"; other listings say NT and OT portions), so many books/chapters will be missing. The sample verses eBible shows read like modern Kiswahili, so a native speaker should look at the downloaded text before the church relies on it. |
| `swhulb` (Swahili Unlocked Literal Bible, Door43, 2019) | https://ebible.org/Bible/details.php?id=swhulb | Creative Commons Attribution-ShareAlike 4.0. | Free to ship **if** we show the copyright line "© 2019 Door43 World Missions Community" with the text, say if we changed anything, and keep it under CC BY-SA. Our importer drops footnotes, headings and cross-references, so to be safe the credit line should say "formatted for projection; notes removed". |
| Biblica *Neno* versions on eBible (`swhonen`, `swhonmm`) | eBible.org | Copyright Biblica, Inc.; `swhonmm` page shows CC BY-SA 4.0. | Not used. Check the page carefully before importing; the Union Version (SUV) that most Kenyan churches read is copyrighted by the Bible Societies, so do not import it without their written permission. |

Licences checked on eBible.org on 10 Dec 2026. Check again before release.

## Extra Bibles (app/data/extra)
Converted by tools/bible/open-bibles.py from https://github.com/seven1m/open-bibles, whose README lists each of these as Public Domain. Check the Swahili text with a native speaker.

## Kenyan Bibles (CC BY-SA 4.0, via github.com/BibleNLP/ebible)
Changed: converted to this app's format; merged verse ranges keep their text on the first verse.
- Neno Kiswahili (swhonen), Kikuyu (kik), Dholuo (luo): translation by Biblica, Inc. The original work by Biblica, Inc. is available for free at www.biblica.com and open.bible.
- Kiswahili ULB (swhulb): © 2019 Door43 World Missions Community.
