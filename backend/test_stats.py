"""Exercise the authenticated stats route against a small paginated WK catalog."""
import asyncio
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import httpx

import stats
import wanikani as wk
from cache_store import Cache

with patch.dict(os.environ, WK_CACHE_PATH=":memory:", GRADING_ROUTE="off", PYTHON_DOTENV_DISABLED="1"):
    import main


def subject(sid, char, kind="kanji", **attrs):
    return {"id": sid, "object": kind, "data": {
        "level": 1, "characters": char, "meaning_mnemonic": "not in stats", **attrs}}


def assignment(sid, stage, **attrs):
    return {"data": {"subject_id": sid, "unlocked_at": "2020-01-01T00:00:00Z", "srs_stage": stage, **attrs}}


class StatsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.enterContext(patch.dict(os.environ, WK_CACHE_PATH=":memory:"))
        self.enterContext(patch.dict(sys.modules, {"stats_sources": SimpleNamespace(load_sources=lambda: {"test": 1})}))
        cache = Cache("test")
        self.addCleanup(cache.close)
        self.enterContext(patch.object(main, "cache", cache))
        self.now = datetime.now(timezone.utc).timestamp()
        self.enterContext(patch.object(stats, "time", SimpleNamespace(time=lambda: self.now)))
        self.enterContext(patch.object(stats, "_lock", asyncio.Lock()))
        self.enterContext(patch.object(stats, "_last_write", 0))
        self.enterContext(patch.object(wk, "_limiter", wk._TokenBucket(1, 55)))
        self.enterContext(patch.object(wk, "API_KEY", "fixture"))
        self.requests = []
        self.fail = None
        self.assignments = [assignment(1, 5), assignment(2, 0), assignment(4, 0, unlocked_at=None),
                            assignment(5, 7, hidden=True), assignment(8, 9)]
        self.changed = []
        self.deltas = []
        self.resets = []
        upstream = await self.enterAsyncContext(httpx.AsyncClient(transport=httpx.MockTransport(self.respond)))
        self.enterContext(patch.object(wk, "get_client", return_value=upstream))
        auth = main.auth.Auth("http://test", "client", "owner", "me@example.com", ":memory:")
        self.addCleanup(auth.db.close)
        self.enterContext(patch.object(main.app.state, "auth", auth, create=True))
        token, _ = auth.create("test")
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=main.app), base_url="http://test",
            headers={"X-WK-Request": "1", "Origin": "http://test"}, cookies={auth.session_cookie: token}))

    def respond(self, request):
        path = request.url.path
        params = request.url.params
        self.requests.append(request.url)
        kind = params.get("types")
        if self.fail and self.fail[0] in (kind, path):
            return httpx.Response(self.fail[1])
        if path == "/v2/resets":
            rows = self.resets
        elif path == "/v2/assignments":
            rows = self.deltas if "updated_after" in params else self.assignments
        elif path == "/v2/subjects" and "updated_after" in params:
            rows = self.changed
        elif path == "/v2/subjects" and kind == "kanji":
            if "page_after_id" not in params:
                rows = [subject(1, "日", meanings=[{"meaning": "Day", "primary": False},
                                                   {"meaning": "Sun", "primary": True}],
                                readings=[{"reading": "ひ", "primary": False, "type": "kunyomi"},
                                          {"reading": "にち", "primary": True, "type": "onyomi"},
                                          {"reading": "あき", "primary": False, "type": "nanori"}])]
                return httpx.Response(200, json={"data": rows, "pages": {
                    "next_url": str(request.url.copy_add_param("page_after_id", "1"))}})
            rows = [subject(2, "二"), subject(3, "三"), subject(4, "四"),
                    subject(5, "五"), subject(6, "六", hidden_at="2020-01-01T00:00:00Z")]
        elif path == "/v2/subjects":
            rows = {"radical": [subject(7, None, kind, slug="lid")],
                    "vocabulary": [subject(8, "日本", kind, readings=[{"reading": "にほん", "primary": True}])],
                    "kana_vocabulary": [subject(9, "これ", kind)]}[kind]
        else:
            raise AssertionError(request.url)
        return httpx.Response(200, json={"data": rows})

    async def test_private_compact_catalog_includes_locked_but_excludes_hidden(self):
        denied = await self.client.get("/api/stats", headers={"Cookie": ""})
        self.assertEqual(denied.status_code, 401)
        self.assertFalse(self.requests)
        response = await self.client.get("/api/stats")
        self.assertIn("no-store", response.headers["cache-control"])
        data = response.json()
        self.assertEqual(data["sources"], {"test": 1})
        self.assertFalse(data["stale"])
        self.assertEqual([(k["character"], k["stage"]) for k in data["kanji"]],
                         [("日", 5), ("二", 0), ("三", None), ("四", None)])
        self.assertEqual(data["kanji"][0]["meaning"], "Sun")
        self.assertEqual(data["kanji"][0]["readings"], ["にち", "ひ"])
        self.assertEqual([(item["type"], item["character"], item["stage"]) for item in data["items"]],
                         [("radical", "lid", None), ("vocabulary", "日本", 9), ("kana_vocabulary", "これ", None)])
        self.assertNotIn("meaning_mnemonic", response.text)

    async def test_concurrent_reads_and_progress_trigger_incremental_refresh(self):
        await asyncio.gather(*(self.client.get("/api/stats") for _ in range(3)))
        self.assertEqual(len(self.requests), 6)
        self.now += 1
        now = datetime.now(timezone.utc) - timedelta(seconds=1)
        body = {"mode": "reviews", "assignment_id": 42, "subject_id": 1, "srs_stage": 5,
                "available_at": (now - timedelta(hours=1)).isoformat(), "completed_at": now.isoformat()}
        with patch.object(wk, "post", return_value={}):
            saved = await self.client.post("/api/progress", json=body)
        self.assertEqual(saved.json(), {"status": "saved"})
        self.assertEqual(len(self.requests), 6)
        self.deltas = [assignment(1, 6), assignment(2, 0, unlocked_at=None)]
        refreshed = (await self.client.get("/api/stats")).json()
        self.assertEqual(len(self.requests), 7)
        self.assertIn("updated_after", self.requests[-1].params)
        self.assertEqual([k["stage"] for k in refreshed["kanji"]], [6, None, None, None])
        self.assertEqual(refreshed["items"][1]["stage"], 9)

    async def test_daily_reconciliation_and_outage_preserve_last_complete_snapshot(self):
        initial = (await self.client.get("/api/stats")).json()
        self.now += 86401
        self.fail = ("/v2/assignments", 503)
        fallback = (await self.client.get("/api/stats")).json()
        self.assertEqual(fallback, {**initial, "stale": True})
        self.fail = ("/v2/assignments", 401)
        self.assertEqual((await self.client.get("/api/stats")).status_code, 502)
        self.fail = None
        self.resets = [{"data": {"confirmed_at": "2024-01-02T00:00:00Z"}}]
        self.assignments = []
        self.changed = [subject(3, "三", hidden_at="2024-01-02"), subject(10, "十")]
        result = (await self.client.get("/api/stats")).json()
        self.assertFalse(result["stale"])
        self.assertEqual([k["character"] for k in result["kanji"]], ["日", "二", "四", "十"])
        self.assertTrue(all(item["stage"] is None for item in result["kanji"] + result["items"]))

    async def test_daily_refresh_preserves_stages_without_refetching_every_assignment(self):
        await self.client.get("/api/stats")
        self.requests.clear()
        self.now += 86401
        self.changed = [subject(1, "日", level=2), subject(10, "十")]
        self.deltas = [assignment(10, 1)]
        self.resets = [{"data": {"confirmed_at": None}}]
        result = (await self.client.get("/api/stats")).json()
        self.assertCountEqual([r.path for r in self.requests], ["/v2/resets", "/v2/assignments", "/v2/subjects"])
        self.assertTrue(all("updated_after" in r.params for r in self.requests))
        self.assertEqual([(k["id"], k["stage"]) for k in result["kanji"][-2:]], [(10, 1), (1, 5)])

    async def test_deadline_bounds_pagination_and_falls_back_only_if_warm(self):
        async def blocked(*args, **kwargs):
            await asyncio.Event().wait()

        with patch.object(wk, "get_all_pages", side_effect=blocked), patch.object(stats, "_COLD_TIMEOUT", .02):
            self.assertEqual((await self.client.get("/api/stats")).status_code, 503)
        initial = (await self.client.get("/api/stats")).json()
        self.now += 61
        with patch.object(wk, "get_all_pages", side_effect=blocked), patch.object(stats, "_REFRESH_TIMEOUT", .02):
            self.assertEqual((await self.client.get("/api/stats")).json(), {**initial, "stale": True})

    async def test_initial_failure_does_not_publish_partial_catalog(self):
        self.fail = ("vocabulary", 503)
        self.assertEqual((await self.client.get("/api/stats")).status_code, 503)
        self.fail = None
        self.requests.clear()
        response = await self.client.get("/api/stats")
        self.assertEqual(len(response.json()["items"]), 3)
        self.assertCountEqual([url.path for url in self.requests], ["/v2/assignments", "/v2/subjects"])
