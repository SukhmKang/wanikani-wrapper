"""Run from backend: PYTHONPATH=. ../.venv/bin/python tests/demo.py

Synthetic, loopback-only UI test fixture. Use the demo sign-in button. Never import real credentials.
"""
import asyncio
import os
from datetime import datetime, timedelta, timezone

from unittest.mock import patch

import httpx
import uvicorn

os.environ.update(WANIKANI_API_KEY="fixture",
                  WK_CACHE_PATH=":memory:", OPENAI_API_KEY="", ANTHROPIC_API_KEY="",
                  OPENROUTER_API_KEY="", GRADING_ROUTE="off", PYTHON_DOTENV_DISABLED="1")
import main
from main import wk
from mnemonics import _mnemonics

past = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
words = {11: ("改善", "improvement", "かいぜん"), 12: ("冷蔵庫", "refrigerator", "れいぞうこ")}
finished = set()


def demo_catalog():
    # Use local glyphs to exercise a complete grid. Synthetic IDs, levels
    # and assignments are unrelated to any account.
    for index, char in enumerate(k for k in _mnemonics if len(k) == 1):
        yield 100 + index, "kanji", char, "Demo kanji", None, min(60, 1 + index // 39)
    for sid, (word, meaning, reading) in words.items():
        yield sid, "vocabulary", word, meaning, reading, 16
    yield 13, "radical", "亠", "Lid", None, 1
    yield 14, "kana_vocabulary", "これ", "This", None, 1
    yield 15, "vocabulary", "日本", "Japan", "にほん", 2


async def get(path, params=None):
    if path == "/summary":
        return {"data": {mode: [{"available_at": past, "subject_ids": list({sid} - finished)}]
                         for mode, sid in [("reviews", 11), ("lessons", 12)]}}
    if path == "/assignments":
        lesson = "immediately_available_for_lessons" in params
        sid = 12 if lesson else 11
        return {"data": [] if sid in finished else [
            {"id": sid, "data": {"subject_id": sid, "srs_stage": 0 if lesson else 2,
                                "unlocked_at": past, "available_at": None if lesson else past}}]}
    if path == "/assignments/11":
        return {"data": {"subject_id": 11, "srs_stage": 2, "available_at": past}}
    raise AssertionError(path)


async def pages(url, params=None, *, project=None):
    if url.endswith("level_progressions"):
        await asyncio.sleep(.6)
        return [{"data": {"level": 28}}]
    if url.endswith("assignments"):
        stages = {11: 3 if 11 in finished else 2, 12: 1 if 12 in finished else 0}
        rows = []
        for sid, _, _, _, _, level in demo_catalog():
            if level > 28 or (params and sid not in finished):
                continue
            data = {"subject_id": sid, "unlocked_at": past,
                    "srs_stage": stages.get(sid, sid % 10 if level == 28 else 1 + sid % 9)}
            if sid == 12 and sid in finished:
                data["started_at"] = datetime.now(timezone.utc).isoformat()
            rows.append({"id": sid, "data": data})
        return rows
    if url.endswith("subjects") and project:
        return [project({"id": sid, "object": kind, "data": {
            "characters": char, "level": level,
            "meanings": [{"meaning": meaning, "primary": True}],
            "readings": [{"reading": reading, "primary": True}] if reading else [],
        }}) for sid, kind, char, meaning, reading, level in demo_catalog() if kind == params.get("types")]
    if url.endswith("subjects"):
        rows = []
        for sid in map(int, params["ids"].split(",")):
            word, meaning, reading = words[sid]
            rows.append({"id": sid, "object": "vocabulary", "data": {
                "characters": word, "level": 16, "meanings": [{"meaning": meaning, "accepted_answer": True, "primary": True}],
                "readings": [{"reading": reading, "accepted_answer": True, "primary": True}],
                "meaning_mnemonic": "Think of the word <meaning>" + meaning + "</meaning>.",
            }})
        return rows
    return []


async def grade(body):
    if body.user_answer == "slow":
        await asyncio.sleep(3)
    if body.user_answer == "failure":
        return {"manual": True, "accepted": False}
    return {"accepted": body.user_answer in ("slow", "betterment", "fridge")}


async def post(path, body):
    if path == "/reviews":
        if not getattr(post, "failed", False):
            post.failed = True
            raise httpx.ReadTimeout("fixture disconnect")
        finished.add(body["review"]["assignment_id"])
        return {}
    if path == "/study_materials":
        return {"id": 1000, "data": body["study_material"]}
    raise AssertionError(path)


async def put(path, body):
    if path == "/assignments/12/start":
        finished.add(12)
        return {"data": body["assignment"]}
    raise AssertionError(path)


wk.get_one, wk.get_all_pages, wk.post, wk.put = get, pages, post, put
main.grader.check = grade
if __name__ == "__main__":
    # This module is excluded from the deploy archive. No demo mode in the API.
    class DemoAuth(main.auth.Auth):
        async def verify(self, credential, nonce):
            if credential != "demo":
                raise main.HTTPException(401)

    fixture = DemoAuth("http://127.0.0.1:3490", "demo", "fixture", "demo@example.com", ":memory:")
    with patch.object(main.auth.Auth, "from_env", return_value=fixture):
        uvicorn.run(main.app, host="127.0.0.1", port=8490)
