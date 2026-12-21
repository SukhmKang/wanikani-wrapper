"""WaniKani read models. Keep mutable notes separate from reusable subject data."""
import asyncio
from datetime import datetime, timezone

import wanikani as wk
from mnemonics import get_kanji_mnemonics

lesson_lock = asyncio.Lock()


async def record_lesson(cache, assignment_id, started_at):
    date = (datetime.fromisoformat(started_at.replace("Z", "+00:00")).astimezone(timezone.utc)
            if started_at else datetime.now(timezone.utc))
    async with lesson_lock:
        key = "lessons:" + date.date().isoformat()
        state = cache.get(key)
        if state and assignment_id not in state["ids"]:
            state["ids"].append(assignment_id)
            cache.put(key, state, 86400)


async def subjects_batch(cache, subject_ids, cached_ids):
    subjects, materials = await asyncio.gather(
        _fetch_subjects_by_ids(cache, [sid for sid in subject_ids if sid not in cached_ids]),
        _fetch_study_materials_for_ids(subject_ids),
    )
    return [
        {**subjects.get(sid, {}), "subject_id": sid, "study_material": materials.get(sid)}
        for sid in subject_ids if sid in subjects or sid in cached_ids
    ]


def _extract_subject_data(raw_subject: dict) -> dict:
    """Flatten a raw WaniKani subject API response into a simpler dict."""
    sid = raw_subject["id"]
    stype = raw_subject["object"]
    d = raw_subject["data"]

    characters = d.get("characters") or ""
    # Radical slugs contain the English answer. Only present the actual image.
    images = d.get("character_images", [])
    image = next((img["url"] for img in images if img.get("content_type") == "image/svg+xml"),
                 images[0]["url"] if images else None)

    meanings = [
        {
            "meaning": m["meaning"],
            "primary": m["primary"],
            "accepted_answer": m["accepted_answer"],
        }
        for m in d.get("meanings", [])
    ]

    auxiliary_meanings = [
        {"meaning": m["meaning"], "type": m["type"]}
        for m in d.get("auxiliary_meanings", [])
    ]

    readings = [
        {
            "reading": r["reading"],
            "primary": r["primary"],
            "accepted_answer": r["accepted_answer"],
            **({"type": r["type"]} if "type" in r else {}),
        }
        for r in d.get("readings", [])
    ]

    pronunciation_audios = [
        {
            "url": a["url"],
            "content_type": a["content_type"],
            "metadata": a.get("metadata", {}),
        }
        for a in d.get("pronunciation_audios", [])
    ]

    return {
        "subject_id": sid,
        "subject_type": stype,
        "characters": characters,
        "character_image": image if not characters else None,
        "level": d.get("level", 0),
        "meanings": meanings,
        "auxiliary_meanings": auxiliary_meanings,
        "meaning_mnemonic": d.get("meaning_mnemonic", "") or "",
        "reading_mnemonic": d.get("reading_mnemonic", "") or "",
        "readings": readings,
        "pronunciation_audios": pronunciation_audios,
    }


async def _fetch_subjects_by_ids(cache, subject_ids: list[int]) -> dict[int, dict]:
    """Batch-fetch subjects by their IDs (chunked to keep URL length sane)."""
    if not subject_ids:
        return {}

    subjects = {}
    for sid in set(subject_ids):
        value = cache.get(f"subject-v2:{sid}")
        if value is not None:
            subjects[sid] = value
    subject_ids = [sid for sid in dict.fromkeys(subject_ids) if sid not in subjects]
    chunk_size = 500

    for i in range(0, len(subject_ids), chunk_size):
        chunk = subject_ids[i : i + chunk_size]
        ids_param = ",".join(str(s) for s in chunk)
        raw_list = await wk.get_all_pages(
            f"{wk.WANIKANI_BASE}/subjects",
            params={"ids": ids_param},
        )
        fetched = {raw["id"]: _extract_subject_data(raw) for raw in raw_list}
        cache.put_many({f"subject-v2:{sid}": item for sid, item in fetched.items()}, 86400)
        subjects.update(fetched)

    # The local mnemonic collection can change independently of WaniKani.
    for item in subjects.values():
        item["kanji_mnemonics"] = get_kanji_mnemonics(item["characters"])
    return subjects


def cached_remaining(cache, now, daily_max):
    state = cache.get("lessons:" + now.date().isoformat())
    if state and 0 <= now.timestamp() - state["at"] < 30:
        return max(0, daily_max - len(state["ids"]))
    return None


async def lessons_today(cache) -> int:
    # Refresh incrementally. Overlap the cursor to tolerate timestamp boundaries.
    async with lesson_lock:
        now = datetime.now(timezone.utc)
        day = now.replace(hour=0, minute=0, second=0, microsecond=0)
        key = "lessons:" + day.date().isoformat()
        state = cache.get(key) or {"ids": [], "at": 0}
        ids = set(state["ids"])
        if now.timestamp() - state["at"] >= 30:
            since = max(day.timestamp(), state["at"] - 60)
            rows = await wk.get_all_pages(
                f"{wk.WANIKANI_BASE}/assignments",
                params={"updated_after": datetime.fromtimestamp(since, timezone.utc).isoformat()},
            )
            for row in rows:
                started = row["data"].get("started_at")
                if started and datetime.fromisoformat(started.replace("Z", "+00:00")) >= day:
                    ids.add(row["id"])
                else:
                    ids.discard(row["id"])
            cache.put(key, {"ids": list(ids), "at": now.timestamp()}, 86400)
        return len(ids)


async def _fetch_study_materials_for_ids(subject_ids: list[int]) -> dict[int, dict]:
    """Fetch study materials only for specific subject IDs."""
    ids_param = ",".join(str(i) for i in subject_ids)
    raw_list = await wk.get_all_pages(
        f"{wk.WANIKANI_BASE}/study_materials",
        params={"subject_ids": ids_param},
    )
    return parse_study_materials(raw_list)


def parse_study_materials(raw_list: list[dict]) -> dict[int, dict]:
    result: dict[int, dict] = {}
    for raw in raw_list:
        d = raw["data"]
        result[d["subject_id"]] = {
            "id": raw["id"],
            "subject_id": d["subject_id"],
            "meaning_note": d.get("meaning_note", "") or "",
            "reading_note": d.get("reading_note", "") or "",
            "meaning_synonyms": d.get("meaning_synonyms", []) or [],
        }
    return result
