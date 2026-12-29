import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from stats_sources import load_sources


class SourceTests(unittest.TestCase):
    def test_private_library_separate_from_attributed_reference_sets(self):
        load_sources.cache_clear()
        self.addCleanup(load_sources.cache_clear)
        with tempfile.TemporaryDirectory() as folder, patch.dict(
                os.environ, WK_PRODUCTION="1", WK_CACHE_PATH=folder + "/cache.sqlite3"):
            sources = load_sources()
            self.assertEqual(sources["library"], [])
            for key, size in (("joyo", 2136), ("jlpt", 2211)):
                chars = "".join(sources[key].values())
                self.assertEqual(len(chars), size)
                self.assertEqual(len(set(chars)), size)
            self.assertEqual(len(set(sources["frequency"])), 2501)
            sample = {"title": "Sample", "kind": "book", "subtitle": "例", "counts": {"日": 2}}
            (Path(folder) / "library.json").write_text(json.dumps([{**sample, "file": "private path"}]))
            load_sources.cache_clear()
            self.assertEqual(load_sources()["library"], [sample])
