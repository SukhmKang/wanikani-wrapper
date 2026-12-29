"""Reconcile uncertain writes against the assignment, never GET /reviews.

WaniKani does not keep review records. A retry can only target the original
due slot. Retain the completion time even when a connection fails mid-write.
"""
import asyncio
from datetime import datetime, timedelta, timezone
from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import AwareDatetime, BaseModel, Field, PositiveInt

import stats
import wanikani as wk


class Completion(BaseModel):
    mode: Literal["reviews", "lessons"]
    assignment_id: PositiveInt
    subject_id: PositiveInt
    completed_at: AwareDatetime
    srs_stage: int = Field(ge=0, le=8)
    available_at: AwareDatetime | None = None
    unlocked_at: AwareDatetime | None = None
    incorrect_meaning_answers: int = Field(default=0, ge=0)
    incorrect_reading_answers: int = Field(default=0, ge=0)
    retry: bool = False


def _date(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00")) if value else None


async def _already_processed(item: Completion) -> bool:
    data = (await wk.get_one(f"/assignments/{item.assignment_id}"))["data"]
    if data["subject_id"] != item.subject_id or data.get("hidden"):
        raise HTTPException(409, "This assignment changed. Check WaniKani before discarding the local result.")
    if item.mode == "lessons":
        if data.get("started_at"):
            return True
        if data["srs_stage"] != 0 or not data.get("unlocked_at"):
            raise HTTPException(409, "This lesson is no longer available.")
        if item.unlocked_at and _date(data["unlocked_at"]) != item.unlocked_at:
            raise HTTPException(409, "This lesson was reset. Check WaniKani before continuing.")
        return False
    due = _date(data["available_at"])
    if data.get("burned_at") and due is None and data["srs_stage"] == 9:
        return True
    if due and due > item.completed_at:
        return True
    if due != item.available_at or data["srs_stage"] != item.srs_stage:
        raise HTTPException(409, "The review schedule changed. This result has not been replayed.")
    return False


async def _save(item: Completion, start_assignment):
    now = datetime.now(timezone.utc)
    if item.completed_at > now + timedelta(minutes=2):
        raise HTTPException(422, "Check your device clock and retry.")
    # Allow small differences between device and server clocks.
    completed = min(item.completed_at, now)
    if item.mode == "reviews":
        if not item.available_at or item.srs_stage == 0 or completed <= item.available_at:
            raise HTTPException(422, "The review does not match its due time.")
    elif item.srs_stage != 0 or (item.unlocked_at and completed < item.unlocked_at):
        raise HTTPException(422, "The lesson does not match its unlock time.")

    # A fresh answer takes just one upstream write. Reopened tabs, delayed
    # offline work and retries must verify the original slot before writing.
    if item.retry or completed < now - timedelta(minutes=1):
        if await _already_processed(item):
            return {"status": "advanced"}
    try:
        if item.mode == "lessons":
            await start_assignment(item.assignment_id, started_at=completed.isoformat())
        else:
            await wk.post("/reviews", {"review": {
                "assignment_id": item.assignment_id,
                "incorrect_meaning_answers": item.incorrect_meaning_answers,
                "incorrect_reading_answers": item.incorrect_reading_answers,
                "created_at": completed.isoformat(),
            }})
    except (HTTPException, httpx.HTTPStatusError) as exc:
        code = exc.status_code if isinstance(exc, HTTPException) else exc.response.status_code
        if code in (409, 422) and await _already_processed(item):
            # Includes a concurrent completion from another device.
            return {"status": "advanced"}
        raise
    return {"status": "saved"}


def sync_router(start_assignment) -> APIRouter:
    router = APIRouter()
    # Serialise same-assignment submissions in this worker without growing a
    # lock table indefinitely. WaniKani also checks the timestamp and stage.
    locks = [asyncio.Lock() for _ in range(64)]

    @router.post("/api/progress")
    async def submit(item: Completion):
        async with locks[item.assignment_id % len(locks)]:
            try:
                result = await _save(item, start_assignment)
                stats.progress_changed()
                return result
            except httpx.HTTPStatusError as exc:
                # Keep an upstream token failure distinct from an expired app session.
                status = exc.response.status_code
                raise HTTPException(502 if status == 401 else status,
                                    "WaniKani could not confirm this result.") from exc
            except httpx.RequestError as exc:
                raise HTTPException(503, "Connection interrupted. Check the assignment before retrying.") from exc

    return router
