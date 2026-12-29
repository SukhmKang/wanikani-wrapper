"""Read public kanji lists and the optional, private library of frequency counts."""
import json
import os
from functools import lru_cache
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"


@lru_cache(maxsize=1)
def load_sources():
    reference = json.loads((DATA / "reference.json").read_text(encoding="utf-8"))
    state = Path(os.environ["WK_CACHE_PATH"]).parent if os.getenv("WK_PRODUCTION") == "1" else DATA
    library = state / "library.json"
    sources = json.loads(library.read_text(encoding="utf-8")) if library.exists() else []
    # Do not expose input paths or other manifest metadata to the browser.
    return {**reference, "library": [
        {key: row[key] for key in ("kind", "title", "subtitle", "counts") if key in row}
        for row in sources
    ]}
