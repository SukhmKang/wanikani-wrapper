"""All provider calls are mocked. Use a real temporary DB to exercise restarts."""
import asyncio
import os
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx
from pydantic import ValidationError

import ai_budget
import grading
from cache_store import Cache


def answer(text):
    return grading.CheckMeaningBody(user_answer=text, accepted_meanings=["Improvement"],
                                    characters="改善", subject_type="vocabulary")


class BudgetTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, WK_CACHE_PATH=str(Path(folder) / "cache.db"),
            WK_DAILY_GRADING_CALLS="2", WK_DAILY_VOICE_CALLS="1", WK_DAILY_OPENROUTER_CENTS="2",
            GRADING_ROUTE="auto", OPENROUTER_API_KEY="test"))

    def grader(self):
        cache = Cache("test")
        self.addCleanup(cache.close)
        grader = grading.Grader(cache)
        self.addAsyncCleanup(grader.close)
        return grader

    def budget(self):
        budget = ai_budget.AIBudget()
        self.addCleanup(budget.close)
        return budget

    def test_voice_calls_atomic_across_connections_and_restarts(self):
        budgets = [self.budget() for _ in range(4)]
        with ThreadPoolExecutor(max_workers=4) as pool:
            self.assertEqual(sum(pool.map(lambda b: b.reserve_voice(), budgets)), 1)
        for b in budgets:
            b.close()
        restarted = self.budget()
        self.assertFalse(restarted.reserve_voice())
        restarted.reserve_grade(openrouter=False)

    def test_utc_rollover_and_late_response(self):
        budget = self.budget()
        with patch("ai_budget.time.time", return_value=86399):
            day = budget.reserve_grade(openrouter=True)
            self.assertTrue(budget.reserve_voice())
        with patch("ai_budget.time.time", return_value=86400):
            self.assertTrue(budget.reserve_voice())
            budget.reserve_grade(openrouter=True)
            budget.report_cost(day, 0.03)
            budget.reserve_grade(openrouter=True)

    async def test_second_stage_counts_but_cache_and_coalescing_are_free(self):
        grader = self.grader()
        with patch.object(grading, "decide", side_effect=[(.5, 0.0001), (1, 0.0002)]) as call:
            results = await asyncio.gather(*(grader.check(answer("betterment")) for _ in range(2)))
            self.assertTrue(all(r["accepted"] for r in results))
            self.assertTrue((await grader.check(answer("betterment")))["cached"])
            self.assertTrue((await grader.check(answer("increase")))["manual"])
            self.assertEqual([c.args[2] for c in call.await_args_list], ["jev", "cerebras"])

    async def test_no_partial_decision_if_second_stage_exceeds_cap(self):
        os.environ["WK_DAILY_GRADING_CALLS"] = "1"
        grader = self.grader()
        with patch.object(grading, "decide", return_value=(.6, 0)) as call:
            result = await grader.check(answer("betterment"))
            self.assertEqual(result, {"manual": True, "accepted": False})
            call.assert_awaited_once()

    async def test_usage_cost_blocks_second_stage_and_survives_restart(self):
        grader = self.grader()
        with patch.object(grader.client, "post", return_value=httpx.Response(
            200, request=httpx.Request("POST", "https://example.org"),
            json={"usage": {"cost": .011}, "answers": {"match": {"noul": .55}}}
        )) as post:
            self.assertTrue((await grader.check(answer("test")))["manual"])
            post.assert_awaited_once()
        grader.budget.close()
        restarted = self.grader()
        with patch.object(grading, "decide") as call:
            self.assertTrue((await restarted.check(answer("other")))["manual"])
            call.assert_not_awaited()
        # A rejected hold also rolls back its call count.
        restarted.budget.reserve_grade(openrouter=False)

    def test_concurrent_holds_block_until_cost_reported(self):
        os.environ["WK_DAILY_GRADING_CALLS"] = "3"
        first, second = self.budget(), self.budget()
        first_day = first.reserve_grade(openrouter=True)
        second_day = second.reserve_grade(openrouter=True)
        with self.assertRaises(ai_budget.BudgetExhausted):
            first.reserve_grade(openrouter=True)
        second.report_cost(second_day, .001)
        with self.assertRaises(ai_budget.BudgetExhausted):
            second.reserve_grade(openrouter=True)
        first.report_cost(first_day, .001)
        second.reserve_grade(openrouter=True)

    async def test_failed_and_unreported_calls_keep_hold(self):
        os.environ.update(WK_DAILY_GRADING_CALLS="100", GRADING_ROUTE="groq")
        grader = self.grader()
        with patch.object(grading, "decide", side_effect=[httpx.ReadTimeout("test"), (1, None)]) as call:
            self.assertTrue((await grader.check(answer("a")))["manual"])
            self.assertTrue((await grader.check(answer("b")))["accepted"])
            self.assertTrue((await grader.check(answer("c")))["manual"])
            self.assertEqual(call.await_count, 2)

    async def test_direct_route_honors_its_call_count(self):
        os.environ.update(GRADING_ROUTE="direct", WK_DAILY_GRADING_CALLS="1",
                          WK_DAILY_OPENROUTER_CENTS="0")
        grader = self.grader()
        grader.anthropic = AsyncMock()
        create = grader.anthropic.messages.create
        create.side_effect = httpx.ReadTimeout("test")
        self.assertTrue((await grader.check(answer("a")))["manual"])
        self.assertTrue((await grader.check(answer("b")))["manual"])
        create.assert_awaited_once()

    async def test_zero_limits_or_unavailable_storage_never_dispatch(self):
        with patch.object(grading, "decide") as call:
            with patch.dict(os.environ, WK_DAILY_VOICE_CALLS="0", WK_DAILY_OPENROUTER_CENTS="0"):
                grader = self.grader()
                self.assertFalse(grader.budget.reserve_voice())
                self.assertTrue((await grader.check(answer("a")))["manual"])
            grader = self.grader()
            grader.budget.close()
            self.assertFalse(grader.budget.reserve_voice())
            self.assertTrue((await grader.check(answer("b")))["manual"])
            call.assert_not_awaited()

    async def test_oversize_meanings_never_dispatched(self):
        with self.assertRaises(ValidationError):
            grading.CheckMeaningBody(**{**answer("a").model_dump(), "accepted_meanings": ["x" * 257]})
        body = answer("a")
        body.accepted_meanings = ["x" * 256] * 64
        with patch.object(grading, "decide") as call:
            self.assertTrue((await self.grader().check(body))["manual"])
            call.assert_not_awaited()

    async def test_transcription_quota_is_checked_before_paid_request(self):
        import main
        from fastapi import HTTPException, UploadFile
        from io import BytesIO
        voice = AsyncMock()
        voice.audio.transcriptions.create.return_value.text = "test"
        self.enterContext(patch.dict(os.environ, OPENAI_API_KEY="fixture"))
        self.enterContext(patch.object(main, "voice_client", voice))
        self.enterContext(patch.object(main, "grader", self.grader()))

        def recording(data=b"test"):
            return UploadFile(BytesIO(data), filename="demo.webm")

        for bad, status in [(b"", 400), (b"x" * 1_000_001, 413)]:
            with self.assertRaises(HTTPException) as error:
                await main.transcribe(recording(bad), "en")
            self.assertEqual(error.exception.status_code, status)
        self.assertEqual(await main.transcribe(recording(), "en"), {"transcript": "test"})
        with self.assertRaises(HTTPException) as error:
            await main.transcribe(recording(), "en")
        self.assertEqual(error.exception.status_code, 429)
        voice.audio.transcriptions.create.assert_awaited_once()
