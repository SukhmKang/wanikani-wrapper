"""Build private Stats counts using only local files and the Python standard library.

Run python3 tools/build_library.py with backend/data/library.private.json shaped like
[
  {"kind":"book", "title":"Sample", "subtitle":"例", "file":"~/ocr/book.json", "trim":4},
  {"kind":"game", "title":"Game", "file":"~/game.xlsx", "sheet":3, "column":"B"},
  {"kind":"game", "title":"Sampler", "sheet_html":"~/one.html"}
]

The manifest and output are gitignored. Deploy only library.json to the private
server. It contains work titles and kanji counts.
Source paths, OCR passages and game dialogue remain local.
"""
import argparse
from collections import Counter
from html import unescape
import json
from pathlib import Path
import re
import unicodedata
import xml.etree.ElementTree as ET
from zipfile import ZipFile


DATA = Path(__file__).resolve().parents[1] / "backend" / "data"
KANJI = re.compile(r"[㐀-䶿一-鿿]")


def study_lines(path, sheet, column):
    """Read only the Japanese column of a chronological XLSX study export."""
    with ZipFile(path) as workbook:
        shared = ET.fromstring(workbook.read("xl/sharedStrings.xml"))
        strings = ["".join(si.itertext()) for si in shared.findall("{*}si")]
        table = ET.fromstring(workbook.read(f"xl/worksheets/sheet{int(sheet)}.xml"))
        cell = re.compile(re.escape(column) + r"[0-9]+")
        for c in table.findall(".//{*}c"):
            if cell.fullmatch(c.get("r", "")) and c.get("t") == "s":
                yield strings[int(c.findtext("{*}v"))]


def excerpts(path):
    html = path.read_text(encoding="utf-8")
    lines = re.findall(r'<div class="Japanese">(.*?)</div>', html, re.S)
    if not lines:
        raise ValueError(f"No Japanese study excerpts found in {path.name}")
    return [unescape(re.sub(r"<[^>]*>", "", line)) for line in lines]


def build(entry, base):
    def source(name):
        return base / Path(name).expanduser()

    kind = entry["kind"]
    result = {"kind": kind, "title": entry["title"]}
    if kind == "book":
        pages = json.loads(source(entry["file"]).read_text(encoding="utf-8"))["pages"]
        trim = entry.get("trim", 0)
        if trim < 0 or 2 * trim >= len(pages):
            raise ValueError(f"Invalid front and back matter trim for {entry['title']}")
        # Blocks contain duplicate text and furigana. Use the full page text once.
        lines = (p["full_text"] for p in pages[trim:len(pages) - trim] if p)
        result["subtitle"] = entry["subtitle"]
    elif kind == "game" and "sheet_html" in entry:
        lines = excerpts(source(entry["sheet_html"]))
        result["subtitle"] = f"{len(lines):,} study excerpts"
    elif kind == "game":
        lines = list(study_lines(source(entry["file"]), entry["sheet"], entry["column"]))
        result["subtitle"] = f"{len(lines):,} study lines"
    else:
        raise ValueError(f"Unsupported library entry kind {kind}")
    counts = Counter()
    for line in lines:
        counts.update(KANJI.findall(unicodedata.normalize("NFKC", line)))
    if not counts:
        raise ValueError(f"No kanji found for {entry['title']}")
    # Avoid leaking text order even for characters that occur just once.
    result["counts"] = dict(sorted(counts.items(), key=lambda pair: (-pair[1], pair[0])))
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=DATA / "library.private.json")
    parser.add_argument("--output", type=Path, default=DATA / "library.json")
    args = parser.parse_args()
    entries = json.loads(args.manifest.read_text(encoding="utf-8"))
    result = [build(entry, args.manifest.parent) for entry in entries]
    args.output.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n",
                           encoding="utf-8")
    print(f"Built {len(result)} library entries")
