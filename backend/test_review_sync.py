import asyncio
from datetime import datetime, timedelta, timezone
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI

import review_sync


class SyncTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.now = datetime.now(timezone.utc) - timedelta(seconds=1)
        self.due = (self.now - timedelta(hours=1)).isoformat()
        self.body = {
            "mode": "reviews", "assignment_id": 42, "subject_id": 93, "srs_stage": 2,
            "available_at": self.due, "completed_at": self.now.isoformat(),
            "incorrect_meaning_answers": 1, "incorrect_reading_answers": 2,
        }
        self.current = {"subject_id": 93, "srs_stage": 2, "available_at": self.due}
        self.get = self.enterContext(patch.object(review_sync.wk, "get_one", return_value={"data": self.current}))
        self.post = self.enterContext(patch.object(review_sync.wk, "post", return_value={}))
        self.start = AsyncMock()
        app = FastAPI()
        app.include_router(review_sync.sync_router(self.start))
        self.client = await self.enterAsyncContext(
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        )

    async def send(self, **kwargs):
        return await self.client.post("/api/progress", json={**self.body, **kwargs})

    async def test_normal_review_has_no_preflight_and_preserves_counts(self):
        result = await self.send()
        self.assertEqual(result.json(), {"status": "saved"})
        self.get.assert_not_awaited()
        self.post.assert_awaited_once_with("/reviews", {"review": {
            "assignment_id": 42, "created_at": self.now.isoformat(),
            "incorrect_meaning_answers": 1, "incorrect_reading_answers": 2,
        }})
        self.start.assert_not_awaited()

    async def test_timeout_then_rescheduled_does_not_post_twice(self):
        self.post.side_effect = httpx.ReadTimeout("failed after write")
        result = await self.send()
        self.assertEqual(result.status_code, 503)
        # The assignment might be due again by the time connectivity returns.
        self.current["available_at"] = (self.now + timedelta(hours=4)).isoformat()
        result = await self.send(retry=True)
        self.assertEqual(result.json(), {"status": "advanced"})
        self.get.assert_awaited_once_with("/assignments/42")
        self.post.assert_awaited_once()

    async def test_concurrent_retries_share_one_due_slot(self):
        async def advance(*args):
            await asyncio.sleep(0)
            self.current["available_at"] = (self.now + timedelta(hours=4)).isoformat()
        self.post.side_effect = advance
        results = await asyncio.gather(self.send(retry=True), self.send(retry=True))
        self.assertCountEqual([r.json()["status"] for r in results], ["saved", "advanced"])
        self.post.assert_awaited_once()

    async def test_reconcile_srs_change_and_other_subject(self):
        for attrs in [{"srs_stage": 3}, {"subject_id": 16}, {"hidden": True}]:
            self.get.return_value = {"data": {**self.current, **attrs}}
            self.assertEqual((await self.send(retry=True)).status_code, 409)
        self.post.assert_not_awaited()

    async def test_old_offline_work_checks_before_writing(self):
        saved = (self.now - timedelta(minutes=10)).isoformat()
        result = await self.send(completed_at=saved)
        self.assertEqual(result.status_code, 200)
        self.get.assert_awaited_once()
        self.assertEqual(self.post.await_args.args[1]["review"]["created_at"], saved)

    async def test_lesson_only_starts_assignment_and_rechecks_after_timeout(self):
        self.body.update(mode="lessons", srs_stage=0, available_at=None, unlocked_at=self.due)
        self.assertEqual((await self.send()).json(), {"status": "saved"})
        self.current.update(started_at=self.now.isoformat())
        self.assertEqual((await self.send(retry=True)).json(), {"status": "advanced"})
        self.start.assert_awaited_once_with(42, started_at=self.now.isoformat())
        self.post.assert_not_awaited()

    async def test_bad_inputs_never_write(self):
        for args in [{"available_at": None}, {"completed_at": self.due},
                     {"srs_stage": 0}, {"incorrect_reading_answers": -1},
                     {"completed_at": "2026-12-14T00:00:00"}]:
            self.assertEqual((await self.send(**args)).status_code, 422)
        self.post.assert_not_awaited()
        self.start.assert_not_awaited()


class AppSyncTests(IsolatedAsyncioTestCase):
    async def test_full_app_auth_and_nested_lesson_payload(self):
        import os
        from cache_store import Cache
        self.enterContext(patch.dict(os.environ, WK_CACHE_PATH=":memory:", GRADING_ROUTE="off"))
        import main

        cache = Cache("test")
        self.addCleanup(cache.close)
        self.enterContext(patch.object(main, "cache", cache))
        auth = main.auth.Auth("http://test", "client", "owner", "me@example.com", ":memory:")
        self.addCleanup(auth.db.close)
        self.enterContext(patch.object(main.app.state, "auth", auth, create=True))
        now = datetime.now(timezone.utc) - timedelta(seconds=1)
        key = "lessons:" + now.date().isoformat()
        cache.put(key, {"ids": [], "at": now.timestamp()}, 60)
        put = self.enterContext(patch.object(main.wk, "put", return_value={"data": {"started_at": now.isoformat()}}))
        post = self.enterContext(patch.object(main.wk, "post", side_effect=AssertionError("Lesson wrote review")))
        self.enterContext(patch.object(main.wk, "get_one", side_effect=AssertionError("Unmocked request")))
        lesson = {
            "mode": "lessons", "assignment_id": 42, "subject_id": 93, "srs_stage": 0,
            "completed_at": now.isoformat(), "unlocked_at": (now - timedelta(hours=1)).isoformat(),
        }
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test",
                                     headers={"X-WK-Request": "1", "Origin": "http://test"}) as client:
            locked = await client.post("/api/progress", json=lesson)
            self.assertEqual(locked.status_code, 401)
            put.assert_not_awaited()
            token, _ = auth.create("test")
            client.cookies.set(auth.session_cookie, token)
            saved = await client.post("/api/progress", json=lesson)
            self.assertEqual(saved.json(), {"status": "saved"})
        put.assert_awaited_once_with("/assignments/42/start", {"assignment": {"started_at": now.isoformat()}})
        post.assert_not_awaited()
        self.assertEqual(cache.get(key)["ids"], [42])
