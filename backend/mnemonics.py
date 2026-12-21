import json
import os

_mnemonics: dict = {}


def load_mnemonics() -> None:
    global _mnemonics
    path = os.path.join(os.path.dirname(__file__), "..", "kanji_mnemonics.json")
    try:
        with open(path, encoding="utf-8") as f:
            _mnemonics = json.load(f)
    except FileNotFoundError:
        _mnemonics = {}

    # Keep personal additions separate from the generated course entries.
    _mnemonics.setdefault("綺", {"mnemonic": (
        "Recall the big man (大) balancing oddly atop 可 in 奇 (キ). "
        "Tie silk threads (糸) to his outstretched fingers. "
        "With every wobble he weaves a BEAUTIFUL deer into his kimono. "
        "In 綺麗 (きれい), look for that deer (鹿) at the bottom of 麗."
    )})


def get_kanji_mnemonics(characters: str) -> list[dict]:
    """Return a mnemonic entry for each kanji character found in the string."""
    results = []
    seen = set()
    for char in characters:
        if char in seen:
            continue
        seen.add(char)
        entry = _mnemonics.get(char)
        if entry:
            results.append({
                "kanji": char,
                "mnemonic": entry.get("mnemonic", ""),
            })
    return results


load_mnemonics()
