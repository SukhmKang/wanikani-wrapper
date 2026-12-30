"""Read and grading regressions. All external calls are replaced with fixtures."""
import asyncio
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

import httpx

import grading
import study
import wanikani as wk
from cache_store import Cache

with patch.dict(os.environ, WK_CACHE_PATH=":memory:", GRADING_ROUTE="off"):
    import main


class ReadTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.enterContext(patch.dict(os.environ, WK_CACHE_PATH=":memory:"))
        self.cache = Cache("test")
        self.addCleanup(self.cache.close)
        self.enterContext(patch.object(main, "cache", self.cache))
        self.get = self.enterContext(patch.object(wk, "get_one"))
        self.pages = self.enterContext(patch.object(wk, "get_all_pages"))
        auth = main.auth.Auth("http://test", "client", "owner", "me@example.com", ":memory:")
        self.addCleanup(auth.db.close)
        self.enterContext(patch.object(main.app.state, "auth", auth, create=True))
        token, _ = auth.create("test")
        self.client = await self.enterAsyncContext(httpx.AsyncClient(
            transport=httpx.ASGITransport(app=main.app), base_url="http://test",
            headers={"X-WK-Request": "1", "Origin": "http://test"}, cookies={auth.session_cookie: token}))

    async def test_cold_lesson_scan_does_not_block_reviews(self):
        bucket = {"available_at": "2018-02-10T01:00:00Z", "subject_ids": [1, 2]}
        self.get.return_value = {"data": {"reviews": [bucket], "lessons": [bucket]}}
        result = await self.client.get("/api/summary?defer_lessons=true")
        self.assertTrue(result.json()["lessons_pending"])
        self.assertEqual(result.json()["reviews"], [1, 2])
        self.pages.assert_not_awaited()
        self.pages.return_value = []
        self.assertEqual((await main.get_summary())["lessons"], [1, 2])
        self.assertFalse((await main.get_summary(True))["lessons_pending"])
        self.pages.assert_awaited_once()

    async def test_incremental_lesson_count_and_resets(self):
        now = datetime.now(timezone.utc)
        key = f"lessons:{now.date()}"
        self.pages.return_value = [{"id": 55, "data": {"started_at": now.isoformat()}}]
        self.assertEqual(await asyncio.gather(*[study.lessons_today(self.cache) for _ in range(3)]), [1, 1, 1])
        self.pages.assert_awaited_once()
        stamp = now.timestamp() - 70
        self.cache.put(key, {"at": stamp, "ids": [55, 66]}, 60)
        self.pages.return_value = [{"id": 55, "data": {"started_at": None}}]
        self.assertEqual(await study.lessons_today(self.cache), 1)
        self.assertEqual(self.cache.get(key)["ids"], [66])
        self.assertGreaterEqual(datetime.fromisoformat(self.pages.await_args.kwargs["params"]["updated_after"]).timestamp(), stamp - 60)
        await study.record_lesson(self.cache, 71, (now - timedelta(days=1)).isoformat())
        self.assertEqual(await study.lessons_today(self.cache), 1)

    async def test_filter_before_batch_limit(self):
        self.get.return_value = {"data": [
            {"id": i, "data": {"subject_id": i, "srs_stage": 4}} for i in range(1, 101)]}
        exclude = ",".join(str(i) for i in range(1, 51))
        result = await self.client.get("/api/assignments?mode=reviews&exclude=" + exclude)
        self.assertEqual([row["assignment_id"] for row in result.json()], list(range(51, 101)))

    async def test_static_cache_preserves_fresh_notes_and_hides_radical_answer(self):
        calls = []
        async def page(url, params):
            calls.append(url)
            if url.endswith("/subjects"):
                return [{"id": 7, "object": "radical", "data": {"characters": None,
                        "slug": "secret", "character_images": [{"content_type": "image/svg+xml",
                        "url": "https://example.org/image.svg"}]}}]
            return [{"id": 43, "data": {"subject_id": 7, "meaning_note": str(len(calls))}}]
        self.pages.side_effect = page
        first = (await main.get_subjects_batch("7"))[0]
        self.assertEqual(first["characters"], "")
        self.assertIn("image.svg", first["character_image"])
        second = (await main.get_subjects_batch("7"))[0]
        self.assertNotEqual(first["study_material"], second["study_material"])
        third = (await main.get_subjects_batch("7", "7"))[0]
        self.assertEqual(set(third), {"study_material", "subject_id"})
        self.assertEqual(sum(url.endswith("/subjects") for url in calls), 1)

    async def test_personal_mnemonic_on_cached_kanji_and_fresh_compound(self):
        self.cache.put("subject-v2:1479", {"subject_id": 1479, "characters": "綺",
                                           "kanji_mnemonics": []}, 86400)
        async def page(url, params):
            if url.endswith("/subjects"):
                self.assertEqual(params["ids"], "7")
                return [{"id": 7, "object": "vocabulary", "data": {"characters": "綺麗"}}]
            return []
        self.pages.side_effect = page
        response = await self.client.get("/api/subjects/batch?ids=1479,7")
        single, compound = [row["kanji_mnemonics"] for row in response.json()]
        self.assertEqual([entry["kanji"] for entry in single], ["綺"])
        self.assertIn("奇 (キ)", single[0]["mnemonic"])
        self.assertIn("BEAUTIFUL", single[0]["mnemonic"])
        self.assertEqual([entry["kanji"] for entry in compound], ["綺", "麗"])
        self.assertEqual(single[0], compound[0])

    async def test_corrected_course_mnemonics_replace_stale_data(self):
        self.cache.put("subject-v2:7", {"subject_id": 7, "characters": "勧誘",
            "kanji_mnemonics": [{"kanji": "勧", "mnemonic": "workers emerging"}]}, 86400)
        self.cache.put("subject-v2:8", {"subject_id": 8, "characters": "激励",
            "kanji_mnemonics": []}, 86400)
        self.pages.return_value = []
        rows = await main.get_subjects_batch("7,8")
        stories = {e["kanji"]: e["mnemonic"] for row in rows for e in row["kanji_mnemonics"]}
        self.assertIn("strong recommendation", stories["勧"])
        self.assertNotIn("workers emerging", stories["勧"])
        self.assertIn("workers emerging", stories["励"])
        self.assertIn("栃 2038", stories["励"])

    def test_scan_audit_distinguishes_similar_characters(self):
        stories = {row["kanji"]: row["mnemonic"] for row in
                   study.get_kanji_mnemonics("路賂県懸跡踪裏衷割剖寸壺壷遞逓")}
        self.assertEqual(len(stories), 15)
        self.assertIn("ROAD", stories["路"])
        self.assertIn("corrupt politician", stories["賂"])
        self.assertIn("PREFECTURAL", stories["県"])
        self.assertIn("SUSPENDED", stories["懸"])
        self.assertEqual(stories["壺"], stories["壷"])
        self.assertEqual(stories["遞"], stories["逓"])

    async def test_upstream_errors_do_not_expire_session(self):
        url = "/api/summary"
        denied = await self.client.get(url, headers={"Cookie": ""})
        self.assertEqual(denied.status_code, 401)
        self.assertNotIn("access-control-allow-origin", denied.headers)
        for code, expected in [(401, 502), (403, 403)]:
            request = httpx.Request("GET", "https://example.org")
            self.get.side_effect = httpx.HTTPStatusError("error", request=request,
                response=httpx.Response(code, json={"error": "The user is hibernating"}))
            response = await self.client.get(url)
            self.assertEqual(response.status_code, expected)
            if code == 403:
                self.assertIn("hibernating", response.text)

    async def test_racing_synonym_create_preserves_existing_notes(self):
        response = httpx.Response(422)
        error = httpx.HTTPStatusError("exists", request=httpx.Request("POST", "https://example.org"), response=response)
        self.pages.return_value = [{"id": 33, "data": {"meaning_synonyms": ["previous"], "meaning_note": "preserve"}}]
        with patch.object(wk, "post", side_effect=error), patch.object(wk, "put", return_value={}) as put:
            await main.create_study_material(main.StudyMaterialCreateBody(subject_id=1, meaning_synonyms=["new"]))
            put.assert_awaited_once_with("/study_materials/33", {"study_material": {"meaning_synonyms": ["previous", "new"]}})


class GradingTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.enterContext(patch.dict(os.environ, WK_CACHE_PATH=":memory:", GRADING_ROUTE="auto", OPENROUTER_API_KEY="test"))
        self.cache = Cache("test")
        self.addCleanup(self.cache.close)
        self.grader = grading.Grader(self.cache)
        self.addAsyncCleanup(self.grader.close)
        self.body = grading.CheckMeaningBody(user_answer="Betterment", characters="改善",
            accepted_meanings=["Improvement"], subject_type="vocabulary")

    async def test_ambiguous_only_uses_second_model_and_duplicate_shares_request(self):
        with patch.object(grading, "decide", side_effect=[(.6, 0), (1, 0)]) as call:
            results = await asyncio.gather(self.grader.check(self.body), self.grader.check(self.body))
            self.assertTrue(all(r["accepted"] for r in results))
            self.assertEqual([x.args[2] for x in call.await_args_list], ["jev", "cerebras"])
            self.body.user_answer = " betterment "
            self.assertTrue((await self.grader.check(self.body))["cached"])
            self.assertEqual(call.await_count, 2)

    async def test_failures_do_not_get_cached_as_wrong(self):
        with patch.object(grading, "decide", side_effect=[httpx.ReadTimeout("test"), (.04, 0), (.96, 0)]) as call:
            self.assertTrue((await self.grader.check(self.body))["manual"])
            self.assertFalse((await self.grader.check(self.body))["accepted"])
            self.assertTrue((await self.grader.check(self.body))["cached"])
            self.body.accepted_meanings.append("betterment")
            self.assertTrue((await self.grader.check(self.body))["accepted"])
            self.assertEqual(call.await_count, 3)

    async def test_malformed_model_response_never_accepts(self):
        async def respond(request):
            payload = json.loads(request.content)
            if "questions" in payload:
                return httpx.Response(200, json={"answers": {"match": {"noul": True}}})
            return httpx.Response(200, json={"choices": [{"message": {"content": "yes, but not really"}}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            for route in ("jev", "cerebras"):
                with self.assertRaises((ValueError, KeyError)):
                    await grading.decide(client, "test", route, {})

    async def test_cache_is_persistent_expiring_and_account_scoped(self):
        with tempfile.TemporaryDirectory() as folder:
            with patch.dict(os.environ, WK_CACHE_PATH=str(Path(folder)/"study.db")):
                first = Cache("one")
                first.put("key", 3, 10)
                first.put("expired", 1, -1)
                first.close()
                for account, expected in [("one", 3), ("two", None)]:
                    cache = Cache(account)
                    self.assertEqual(cache.get("key"), expected)
                    self.assertIsNone(cache.get("expired"))
                    cache.close()
