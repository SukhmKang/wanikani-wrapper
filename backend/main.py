import asyncio
import logging
import os
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel

import auth
import grading
import stats
import study
import wanikani as wk
from cache_store import Cache
from review_sync import sync_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger(__name__)
load_dotenv(os.path.join(os.path.dirname(__file__), ".env"))
wk.API_KEY = os.getenv("WANIKANI_API_KEY", "")
cache = Cache(wk.API_KEY)
grader = grading.Grader(cache)
level_lock = asyncio.Lock()
MAX_DAILY_LESSONS = 20
voice_client = None
_kakasi = None


@asynccontextmanager
async def lifespan(app):
    app.state.auth = auth.Auth.from_env()
    try:
        yield
    finally:
        app.state.auth.db.close()
        await grader.close()
        await wk.close_client()
        if voice_client:
            await voice_client.close()
        cache.close()


app = FastAPI(title="WaniKani Review App", lifespan=lifespan, openapi_url=None)
app.include_router(auth.router)


@app.get("/healthz")
async def health():
    return {"ok": True}


@app.middleware("http")
async def authenticate(request: Request, call_next):
    start = time.perf_counter()
    response = None
    if request.scope["path"].startswith("/api/"):
        response = app.state.auth.guard(request)
    if response is None:
        response = await call_next(request)
    response.headers["Server-Timing"] = f"app;dur={(time.perf_counter()-start)*1000:.1f}"
    response.headers["Cache-Control"] = "private, no-store"
    return response


@app.exception_handler(RequestValidationError)
async def invalid_input(request, exc):
    if request.scope["path"].startswith("/api/auth/"):
        # FastAPI's default 422 body includes rejected input, possibly an ID token.
        return JSONResponse({"detail": "Invalid sign-in request"}, status_code=422)
    return await request_validation_exception_handler(request, exc)


@app.exception_handler(httpx.HTTPStatusError)
async def upstream_error(request, exc):
    code = exc.response.status_code
    detail = f"WaniKani returned HTTP {code}. Please retry."
    if code == 403 and "hibernating" in exc.response.text.lower():
        detail = "Your account is hibernating. Sign in on wanikani.com, then retry."
    if code == 401:
        code, detail = 502, "WaniKani rejected the server API key."
    return JSONResponse({"detail": detail}, status_code=code)


@app.exception_handler(httpx.RequestError)
async def unavailable(request, exc):
    return JSONResponse({"detail": "WaniKani is unavailable. Please retry."}, status_code=503)


class ReviewBody(BaseModel):
    assignment_id: int
    incorrect_meaning_answers: int = 0
    incorrect_reading_answers: int = 0


class StudyMaterialCreateBody(BaseModel):
    subject_id: int
    meaning_synonyms: list[str] = []
    meaning_note: str = ""
    reading_note: str = ""


class StudyMaterialUpdateBody(BaseModel):
    meaning_synonyms: list[str] | None = None
    meaning_note: str | None = None
    reading_note: str | None = None


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.get("/api/summary")
async def get_summary(defer_lessons: bool = False) -> dict:
    # After a long absence the first lesson count can span many API pages.
    # The new client can resolve that card separately without delaying reviews.
    data = (await wk.get_one("/summary"))["data"]
    now = datetime.now(timezone.utc)

    def due(name):
        return [sid for bucket in data.get(name, [])
                if bucket.get("available_at") and datetime.fromisoformat(
                    bucket["available_at"].replace("Z", "+00:00")) <= now
                for sid in bucket.get("subject_ids", [])]

    lessons = due("lessons")
    remaining = study.cached_remaining(cache, now, MAX_DAILY_LESSONS)
    pending = bool(lessons and defer_lessons and remaining is None)
    if lessons and remaining is None and not pending:
        remaining = max(0, MAX_DAILY_LESSONS - await study.lessons_today(cache))
    return {
        "lessons": [] if pending else lessons[:remaining],
        "lessons_pending": pending,
        "reviews": due("reviews"),
        "next_reviews_at": data.get("next_reviews_at"),
        "grading_version": grader.version,
        "sync_version": 1,
    }


REVIEW_BATCH_SIZE = 50


@app.get("/api/assignments")
async def get_assignments(mode: str = "reviews", exclude: str = "") -> list[dict]:
    """Lightweight endpoint — returns assignment IDs only, no subject hydration."""
    if mode not in ("reviews", "lessons"):
        raise HTTPException(status_code=400, detail="mode must be 'reviews' or 'lessons'")
    if mode == "reviews":
        try:
            excluded = {int(value) for value in exclude.split(",") if value}
        except ValueError:
            raise HTTPException(400, "Invalid assignment IDs")
        # Filter pending and recently submitted reviews before limiting the batch.
        rows = await wk.get_one("/assignments", params={"immediately_available_for_review": "true"})
        assignments = [row for row in rows["data"] if row["id"] not in excluded][:REVIEW_BATCH_SIZE]
    else:
        lessons_page, lessons_done_today = await asyncio.gather(
            wk.get_one("/assignments", params={"immediately_available_for_lessons": "true"}),
            study.lessons_today(cache),
        )
        all_assignments = lessons_page["data"]
        remaining = max(0, MAX_DAILY_LESSONS - lessons_done_today)
        assignments = all_assignments[:remaining]

    return [
        {"assignment_id": a["id"], "subject_id": a["data"]["subject_id"], "srs_stage": a["data"]["srs_stage"], "available_at": a["data"].get("available_at"), "unlocked_at": a["data"].get("unlocked_at")}
        for a in assignments
    ]


@app.get("/api/subjects/batch")
async def get_subjects_batch(ids: str, cached_ids: str = "") -> list[dict]:
    """Fetch enriched subject data for a comma-separated list of subject IDs."""
    try:
        subject_ids = list(dict.fromkeys(int(i) for i in ids.split(",") if i.strip()))
        cached = {int(i) for i in cached_ids.split(",") if i.strip()}
        if len(subject_ids) > 500 or not cached.issubset(subject_ids):
            raise ValueError
    except ValueError:
        raise HTTPException(status_code=400, detail="ids must be comma-separated integers")
    if not subject_ids:
        return []
    return await study.subjects_batch(cache, subject_ids, cached)


@app.get("/api/stats")
async def get_stats() -> JSONResponse:
    import stats_sources

    data = await stats.snapshot(cache)
    return JSONResponse({**data, "sources": stats_sources.load_sources()})


@app.get("/api/level")
async def get_level() -> dict:
    async with level_lock:
        progressions = cache.get("levels")
        if progressions is None:
            progressions = await wk.get_all_pages(f"{wk.WANIKANI_BASE}/level_progressions")
            cache.put("levels", progressions, 300)

    if not progressions:
        return {"level": 1, "started_at": None, "passed_at": None}

    current = progressions[-1]["data"]
    return {
        "level": current["level"],
        "started_at": current.get("started_at"),
        "passed_at": current.get("passed_at"),
    }


@app.get("/api/queue")
async def get_queue(mode: str = "reviews") -> list[dict]:
    assignments = await get_assignments(mode)
    if not assignments:
        return []
    items = await get_subjects_batch(",".join(str(a["subject_id"]) for a in assignments))
    by_id = {item["subject_id"]: item for item in items}
    return [{**by_id[a["subject_id"]], **a} for a in assignments if a["subject_id"] in by_id]


@app.get("/api/subjects/{subject_id}")
async def get_subject(subject_id: int) -> dict:
    rows = await get_subjects_batch(str(subject_id))
    if not rows:
        raise HTTPException(404, "Subject unavailable")
    return rows[0]


@app.post("/api/reviews")
async def create_review(body: ReviewBody) -> dict:
    payload = {
        "review": {
            "assignment_id": body.assignment_id,
            "incorrect_meaning_answers": body.incorrect_meaning_answers,
            "incorrect_reading_answers": body.incorrect_reading_answers,
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
    }
    response = await wk.post("/reviews", payload)
    stats.progress_changed()
    return response


@app.put("/api/assignments/{assignment_id}/start")
async def start_assignment(assignment_id: int, started_at: str | None = None) -> dict:
    payload = {"assignment": {"started_at": started_at}} if started_at else {}
    response = await wk.put(f"/assignments/{assignment_id}/start", payload)
    stats.progress_changed()
    await study.record_lesson(cache, assignment_id, response.get("data", {}).get("started_at") or started_at)
    return response


app.include_router(sync_router(start_assignment))


@app.post("/api/study_materials")
async def create_study_material(body: StudyMaterialCreateBody) -> dict:
    payload = {
        "study_material": {
            "subject_id": body.subject_id,
            "meaning_synonyms": body.meaning_synonyms,
            "meaning_note": body.meaning_note,
            "reading_note": body.reading_note,
        }
    }
    try:
        return await wk.post("/study_materials", payload)
    except httpx.HTTPStatusError as e:
        if e.response.status_code != 422:
            raise
        # A stale tab may still think this is the first synonym. Never clear notes.
        existing = await wk.get_all_pages(
            f"{wk.WANIKANI_BASE}/study_materials",
            params={"subject_ids": str(body.subject_id)},
        )
        if not existing:
            raise HTTPException(status_code=422, detail=e.response.text)
        sm_id = existing[0]["id"]
        update = body.model_dump(exclude_unset=True, exclude={"subject_id"})
        if "meaning_synonyms" in update:
            previous = existing[0]["data"].get("meaning_synonyms") or []
            update["meaning_synonyms"] = list(dict.fromkeys(previous + body.meaning_synonyms))
        result = await wk.put(f"/study_materials/{sm_id}", {"study_material": update})
        result["data"] = {**result.get("data", {}), "id": sm_id}
        return result


@app.put("/api/study_materials/{study_material_id}")
async def update_study_material(study_material_id: int, body: StudyMaterialUpdateBody) -> dict:
    payload = {"study_material": body.model_dump(exclude_none=True)}
    return await wk.put(f"/study_materials/{study_material_id}", payload)


@app.get("/api/study_materials")
async def get_study_materials() -> dict:
    rows = await wk.get_all_pages(f"{wk.WANIKANI_BASE}/study_materials")
    return study.parse_study_materials(rows)


@app.post("/api/check_meaning")
async def check_meaning(body: grading.CheckMeaningBody) -> dict:
    return await grader.check(body)


@app.post("/api/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    language: str = Form(...),
) -> dict:
    global voice_client, _kakasi
    openai_api_key = os.getenv("OPENAI_API_KEY", "")
    if not openai_api_key or openai_api_key == "your_openai_key_here":
        raise HTTPException(status_code=503, detail="OpenAI API key not configured")

    if language not in ("ja", "en"):
        raise HTTPException(status_code=400, detail="language must be 'ja' or 'en'")

    try:
        from openai import AsyncOpenAI

        if voice_client is None:
            voice_client = AsyncOpenAI(api_key=openai_api_key, max_retries=0, timeout=15)
        audio_bytes = await file.read(1_000_001)
        if len(audio_bytes) > 1_000_000:
            raise HTTPException(413, "Please use a shorter recording.")

        if not audio_bytes:
            raise HTTPException(400, "Recording is empty.")
        if not grader.budget.reserve_voice():
            raise HTTPException(429, "Daily transcription limit reached or unavailable. Try typing instead.")
        transcription = await voice_client.audio.transcriptions.create(
            model="gpt-4o-transcribe",
            file=(file.filename or "audio.webm", audio_bytes, file.content_type or "audio/webm"),
            language=language,
        )
        text = transcription.text
        if language == "ja":
            if _kakasi is None:
                import pykakasi
                _kakasi = pykakasi.kakasi()
            text = "".join(item["hira"] for item in _kakasi.convert(text))
        return {"transcript": text}
    except HTTPException:
        raise
    except Exception as exc:
        log.warning("Transcription failed: %s", type(exc).__name__)
        raise HTTPException(502, "Transcription failed. Please try again.") from exc


if __name__ == '__main__':
    import uvicorn
    port = int(os.getenv('PORT', 8000))
    uvicorn.run('main:app', host='127.0.0.1', port=port)
