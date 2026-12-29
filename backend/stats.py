"""On-demand WaniKani progress. No catalog traffic on the study path."""
import asyncio
import time
from datetime import datetime, timezone

import httpx

import wanikani as wk

_KEY = "stats:v1"
_DAY = 86400
_COLD_TIMEOUT = 45
_REFRESH_TIMEOUT = 12
_lock = asyncio.Lock()
_last_write = 0.0


def progress_changed():
    """Check for changes on the next stats visit even within the cache TTL."""
    global _last_write
    _last_write = time.time()


def _iso(timestamp):
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat()


def _subject(row):
    data = row["data"]
    if data.get("hidden_at"):
        return {"id": row["id"], "hidden": True}
    meanings = data.get("meanings") or []
    primary = next((m for m in meanings if m["primary"]), meanings[0] if meanings else {})
    readings = sorted(data.get("readings", []), key=lambda r: not r["primary"])
    return {
        "id": row["id"],
        "type": row["object"],
        "character": data.get("characters") or data["slug"],
        "level": data["level"],
        "meaning": primary.get("meaning", ""),
        "readings": list(dict.fromkeys(r["reading"] for r in readings if r.get("type") != "nanori")),
        "stage": None,
    }


async def _catalog(cache, previous):
    url = f"{wk.WANIKANI_BASE}/subjects"
    if previous:
        items = {item["id"]: item for item in previous["items"]}
        changes = await wk.get_all_pages(url, params={"updated_after": _iso(previous["full"] - 60)},
                                         project=_subject)
        for item in changes:
            if item.get("hidden"):
                items.pop(item["id"], None)
            else:
                item["stage"] = items.get(item["id"], {}).get("stage")
                items[item["id"]] = item
        return items

    # On first load, checkpoint each subject type so a failed page doesn't
    # discard all prior work. Only compact records survive page boundaries.
    items = {}
    for kind in ("kanji", "radical", "kana_vocabulary", "vocabulary"):
        key = f"{_KEY}:initial:{kind}"
        group = cache.get(key)
        if group is None:
            group = await wk.get_all_pages(url, params={"types": kind, "hidden": "false"},
                                           project=_subject)
            cache.put(key, group, 3600)
        items.update((item["id"], item) for item in group if not item.get("hidden"))
    return items


async def _reconcile_progress(previous):
    # A confirmed reset can remove assignments entirely. Otherwise replay
    # only changes since the catalog sync, including work on new subjects.
    url = f"{wk.WANIKANI_BASE}/assignments"
    if previous:
        since = {"updated_after": _iso(previous["full"] - 60)}
        resets = await wk.get_all_pages(f"{wk.WANIKANI_BASE}/resets", params=since)
        if not any(r["data"]["confirmed_at"] for r in resets):
            return await wk.get_all_pages(url, params=since), False
    return await wk.get_all_pages(url), True


async def _refresh(cache, previous, now):
    # Overlap incremental cursors to cover writes during earlier pagination.
    if previous and 0 <= now - previous["full"] < _DAY:
        assignments = await wk.get_all_pages(f"{wk.WANIKANI_BASE}/assignments",
                                             params={"updated_after": _iso(previous["at"] - 60)})
        items = {item["id"]: item for item in previous["items"]}
        full = previous["full"]
    else:
        tasks = [asyncio.create_task(_catalog(cache, previous)),
                 asyncio.create_task(_reconcile_progress(previous))]
        try:
            items, (assignments, rebuild) = await asyncio.gather(*tasks)
        finally:
            # Stop the other pagination chain on failure or timeout.
            for task in tasks:
                task.cancel()
        if rebuild:
            for item in items.values():
                item["stage"] = None
        items = dict(sorted(items.items(), key=lambda pair: (pair[1]["level"], pair[0])))
        full = now

    # No assignment means locked. A reset can also leave a locked assignment
    # with stage zero, which is distinct from an available lesson.
    for row in assignments:
        data = row["data"]
        sid = data["subject_id"]
        if data.get("hidden"):
            items.pop(sid, None)
        elif sid in items:
            items[sid]["stage"] = data["srs_stage"] if data.get("unlocked_at") else None
    return {"items": list(items.values()), "at": now, "full": full}


async def snapshot(cache):
    async with _lock:
        data = cache.get(_KEY)
        now = time.time()
        stale = False
        if not data or data["at"] < _last_write or not 0 <= now - data["at"] < 60:
            try:
                # A request timeout per upstream page does not bound a complete
                # catalog. Finish before the browser aborts a slow connection.
                async with asyncio.timeout(_REFRESH_TIMEOUT if data else _COLD_TIMEOUT):
                    data = await _refresh(cache, data, now)
                cache.put(_KEY, data, 30 * _DAY)
            except TimeoutError as exc:
                if not data:
                    raise httpx.ReadTimeout("Timed out loading WaniKani stats") from exc
                stale = True
            except httpx.HTTPError as exc:
                # Never mask auth errors or serve partial results on an outage.
                if not data or (isinstance(exc, httpx.HTTPStatusError)
                                and exc.response.status_code < 500 and exc.response.status_code != 429):
                    raise
                stale = True
        return {
            "kanji": [item for item in data["items"] if item["type"] == "kanji"],
            "items": [item for item in data["items"] if item["type"] != "kanji"],
            "updated_at": _iso(data["at"]),
            "stale": stale,
        }
