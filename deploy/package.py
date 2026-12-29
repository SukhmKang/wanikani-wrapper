"""Package backend source only. Run from a trusted working tree, never include secrets."""
import argparse
import hashlib
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def files():
    for name in ("backend/data/reference.json", "backend/data/REFERENCE.md",
                 "backend/data/kanji-data.LICENSE", "kanji_mnemonics.json", "backend/requirements.txt",
                 "deploy/wanikani.service", "deploy/constraints.txt", "deploy/Caddyfile",
                 "deploy/env.example", "deploy/release.sh", "deploy/check.py"):
        yield ROOT / name
    for source in sorted((ROOT / "backend").rglob("*.py")):
        rel = source.relative_to(ROOT / "backend")
        if (source.name.startswith("test_") or source.name == "benchmark.py"
                or any(part.startswith(".") or part in {"tests", "venv"} for part in rel.parts)):
            continue
        yield source


def build(output):
    with tarfile.open(output, "x:gz") as archive:
        for path in files():
            if path.resolve() != path or not path.is_file():
                raise ValueError(f"Missing or linked release input: {path}")
            archive.add(path, arcname=path.relative_to(ROOT), recursive=False)
    print(hashlib.sha256(output.read_bytes()).hexdigest(), output.name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    build(parser.parse_args().output)
