"""Build the small kanji sets for Stats. See backend/data/REFERENCE.md for sources."""
import argparse
import hashlib
import io
import json
import tarfile
from pathlib import Path
from urllib.request import urlopen


OUT = Path(__file__).resolve().parents[1] / "backend" / "data" / "reference.json"
RELEASE = "3.6.2%2B20261228215504"
KANJIDIC = (f"https://github.com/scriptin/jmdict-simplified/releases/download/{RELEASE}/"
            f"kanjidic2-en-{RELEASE}.json.tgz")
JLPT = ("https://raw.githubusercontent.com/davidluzgouveia/kanji-data/"
        "00fd7079c3890f430759536f91aa5e854ec0ca4f/kanji.json")


def download(url, digest):
    with urlopen(url, timeout=60) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected contents at {url}")
    return data


def kanjidic():
    data = download(KANJIDIC, "1eec6ce76b50f10096cd7df15b858714ecacca2dd0ebebec3344a4448788c601")
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
        return archive.extractfile("kanjidic2-en-3.6.2.json").read()


def build(characters, estimates):
    ranks = {row["literal"]: row["misc"]["frequency"] for row in characters
             if row["misc"]["frequency"] is not None}
    if sorted(ranks.values()) != list(range(1, 2502)):
        raise ValueError("Expected one character for each rank from 1 to 2,501")

    def group(members, counts):
        sets = {key: [] for key in counts}
        seen = set()
        for char, key in members:
            if len(char) != 1 or char in seen:
                raise ValueError(f"Invalid or duplicate kanji {char!r}")
            sets[key].append(char)
            seen.add(char)
        if {k: len(v) for k, v in sets.items()} != counts:
            raise ValueError(f"Unexpected group sizes for {list(counts)}")
        return {k: "".join(sorted(v, key=lambda ch: (ranks.get(ch, len(ranks) + 1), ch)))
                for k, v in sets.items()}

    # KANJIDIC2's jlptLevel uses the pre-2010 four-level scheme.
    jlpt = group(((ch, f"N{row['jlpt_new']}") for ch, row in estimates.items()
                  if row["jlpt_new"] is not None),
                 {"N5": 79, "N4": 166, "N3": 367, "N2": 367, "N1": 1232})
    grades = {1: "1", 2: "2", 3: "3", 4: "4", 5: "5", 6: "6", 8: "secondary"}
    joyo = group(((row["literal"], grades[row["misc"]["grade"]]) for row in characters
                  if row["misc"]["grade"] in grades),
                 {"1": 80, "2": 160, "3": 200, "4": 202, "5": 193, "6": 191, "secondary": 1110})
    return {"jlpt": jlpt, "joyo": joyo, "frequency": "".join(sorted(ranks, key=ranks.get))}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kanjidic", type=Path, help="Use a local kanjidic2-en JSON file")
    parser.add_argument("--jlpt", type=Path, help="Use a local kanji-data kanji.json file")
    args = parser.parse_args()
    dictionary = args.kanjidic.read_bytes() if args.kanjidic else kanjidic()
    jlpt = args.jlpt.read_bytes() if args.jlpt else download(
        JLPT, "561b72ea9df703c58fae0c68585812e172aaa7611d2fcee6719d55fd2dfd4fa4")
    result = build(json.loads(dictionary)["characters"], json.loads(jlpt))
    OUT.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
