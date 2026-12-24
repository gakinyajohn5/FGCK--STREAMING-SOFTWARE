"""Converts freely licensed Bibles from github.com/seven1m/open-bibles into app/data/extra/*.pack.json.
Run: python tools/bible/open-bibles.py <folder of the cloned repository>"""
import json, os, re, sys
import xml.etree.ElementTree as ET

IDS = "GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN JUD REV".split()
OSIS = "Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song Isa Jer Lam Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev".split()
# id (also the word said after "change to"), name shown, file
BIBLES = [
    ("SWAHILI", "Swahili Bible", "swa-swahili.osis"), ("WEB", "World English Bible", "eng-web.usfx"),
    ("ASV", "American Standard Version", "eng-asv.zefania"), ("BSB", "Berean Standard Bible", "eng-bsb.usfx"),
    ("BBE", "Bible in Basic English", "eng-bbe.usfx"), ("DARBY", "Darby Bible", "eng-darby.zefania"),
    ("DOUAY", "Douay-Rheims", "eng-dra.usfx"), ("BRITISH", "World English Bible British", "eng-gb-webbe.usfx"),
    ("OPEN", "Open English Bible (incomplete)", "eng-us-oeb.osis"), ("SPANISH", "Spanish Reina Valera 1909", "spa-rv1909.usfx"),
    ("PORTUGUESE", "Portuguese 1911", "por-arc1911.usfx"), ("GERMAN", "German Luther 1912", "deu-luther1912.osis"),
    ("DUTCH", "Dutch Statenvertaling", "dut-statenvertaling.zefania"), ("ITALIAN", "Italian Riveduta", "ita-riveduta.osis"),
    ("RUSSIAN", "Russian Synodal", "rus-synodal.zefania"), ("CHINESE", "Chinese Union Version", "chi-cuv-simp.usfx"),
    ("KOREAN", "Korean Revised", "kor-korean.osis"), ("JAPANESE", "Japanese Colloquial", "jpn-kougo.osis"),
    ("TAGALOG", "Tagalog", "tgl-tagalog.osis"), ("SWEDISH", "Swedish", "swe-swedish.osis"),
]
SKIP = {"f", "x", "fe", "note", "title", "h", "s", "toc", "rdg", "id", "ide", "rem"}

def read(path):
    verses, at = {}, {"book": None, "chapter": 0, "verse": 0}
    def add(text):
        if text and at["verse"] and at["book"]:
            key = (at["book"], at["chapter"], at["verse"])
            verses[key] = verses.get(key, "") + text
    def walk(e):
        tag = e.tag.split("}")[-1]
        closes = False
        if tag in SKIP: return
        if tag == "book": at.update(book=e.get("id"), chapter=0, verse=0)
        elif tag == "BIBLEBOOK":
            n = int(e.get("bnumber")); at.update(book=IDS[n - 1] if n <= 66 else None, verse=0)
        elif tag in ("c", "CHAPTER"): at.update(chapter=int(e.get("id") or e.get("cnumber")), verse=0)
        elif tag == "chapter": at["verse"] = 0
        elif tag == "v": at["verse"] = int(re.match(r"\d+", e.get("id")).group())
        elif tag == "ve": at["verse"] = 0
        elif tag == "VERS": at["verse"] = int(e.get("vnumber")); closes = True
        elif tag == "verse":
            if e.get("eID"): at["verse"] = 0
            else:
                b, c, v = e.get("osisID").split()[0].split(".")[:3]
                at.update(book=IDS[OSIS.index(b)] if b in OSIS else None, chapter=int(c), verse=int(re.match(r"\d+", v).group()))
                closes = not e.get("sID")
        add(e.text)
        for child in e:
            walk(child)
            add(child.tail)
        if closes: at["verse"] = 0
    walk(ET.parse(path).getroot())
    books = {}
    for (b, c, v), t in verses.items():
        t = " ".join(t.split())
        if b not in IDS or not t: continue
        chapter = books.setdefault(b, {}).setdefault(str(c), [])
        chapter.extend([None] * (v - len(chapter)))
        chapter[v - 1] = t
    return {b: books[b] for b in IDS if b in books}

os.makedirs("app/data/extra", exist_ok=True)
index = []
for code, name, stem in BIBLES:
    books = read(os.path.join(sys.argv[1], stem + ".xml"))
    lang = "sw" if code == "SWAHILI" else "en"
    file = code.lower() + ".pack.json"
    with open("app/data/extra/" + file, "w", encoding="utf-8") as out:
        json.dump({"info": {"id": code, "name": name, "language": lang}, "books": books}, out, ensure_ascii=False, separators=(",", ":"))
    index.append({"id": code, "file": file})
    john = books.get("JHN", {}).get("3", [])
    print(code, len(books), sum(1 for b in books.values() for c in b.values() for v in c if v), (john[15] if len(john) > 15 else "NO JOHN 3:16")[:70])
json.dump(index, open("app/data/extra/index.json", "w"))
