import asyncio
import httpx
import logging
import os
import time

WANIKANI_BASE = "https://api.wanikani.com/v2"
API_KEY = os.getenv("WANIKANI_API_KEY", "")

log = logging.getLogger("wanikani")
_client: httpx.AsyncClient | None = None


class _TokenBucket:
    """Token bucket with a global backoff so one 429 pauses all requests."""
    def __init__(self, rate: float, capacity: int):
        self._rate = rate
        self._capacity = capacity
        self._tokens = float(capacity)
        self._last = time.monotonic()
        self._backoff_until = 0.0
        self._lock = asyncio.Lock()

    def notify_rate_limited(self, retry_after: int):
        """Drain the bucket and set a global cooldown. Call this on any 429."""
        deadline = time.monotonic() + retry_after
        if deadline > self._backoff_until:
            self._backoff_until = deadline
            self._tokens = 0
            log.warning("429 received — pausing all WaniKani requests for %ds", retry_after)

    async def acquire(self):
        # Never hold the lock while sleeping. A concurrent 429 can extend
        # the backoff and must be observed by every waiter before it sends.
        while True:
            async with self._lock:
                now = time.monotonic()
                self._tokens = min(self._capacity, self._tokens + (now - self._last) * self._rate)
                self._last = now
                wait = max(self._backoff_until - now, (1 - self._tokens) / self._rate)
                if wait <= 0:
                    self._tokens -= 1
                    return
            await asyncio.sleep(wait)


# 55 req/min gives comfortable headroom under WaniKani's 60/min limit
_limiter = _TokenBucket(rate=55 / 60, capacity=55)


def get_headers() -> dict[str, str]:
    return {
        "Authorization": f"Bearer {API_KEY}",
        "Wanikani-Revision": "20170710",
    }


def get_client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(timeout=12.0, limits=httpx.Limits(keepalive_expiry=60))
    return _client


async def close_client() -> None:
    global _client
    if _client is not None and not _client.is_closed:
        await _client.aclose()
    _client = None


async def _request_with_retry(client: httpx.AsyncClient, method: str, url: str, **kwargs) -> httpx.Response:
    """Retry a short rate limit on reads only. The progress queue owns writes."""
    for attempt in range(2):
        try:
            await asyncio.wait_for(_limiter.acquire(), timeout=5)
        except asyncio.TimeoutError:
            request = client.build_request(method, url)
            response = httpx.Response(429, request=request)
            raise httpx.HTTPStatusError("Rate limited", request=request, response=response)
        resp = await client.request(method, url, **kwargs)
        if resp.status_code == 429:
            try:
                delay = max(1, int(resp.headers.get("Retry-After", "10")))
            except ValueError:
                delay = 10
            _limiter.notify_rate_limited(delay)
            if method == "GET" and attempt == 0 and delay <= 3:
                continue
        resp.raise_for_status()
        return resp


async def get_all_pages(url: str, params: dict | None = None, *, project=None) -> list[dict]:
    """Optionally project rows per page to avoid retaining large subject payloads."""
    results: list[dict] = []
    client = get_client()
    next_url: str | None = url
    seen = set()
    while next_url:
        if not next_url.startswith(WANIKANI_BASE + "/"):
            raise ValueError("Unexpected WaniKani pagination host")
        if next_url in seen:
            raise RuntimeError("WaniKani returned a repeated pagination URL")
        seen.add(next_url)
        resp = await _request_with_retry(
            client, "GET", next_url,
            headers=get_headers(),
            # HTTPX replaces the query even with params={}. Keep the cursor in next_url.
            params=params,
        )
        data = resp.json()
        rows = data.get("data", [])
        results.extend(map(project, rows) if project else rows)
        next_url = data.get("pages", {}).get("next_url")
        # Free large raw vocabulary pages before fetching and decoding another.
        del rows, data, resp
        params = None
    log.info("get_all_pages fetched %d items from %s", len(results), url.replace(WANIKANI_BASE, ""))
    return results


async def get_one(path: str, params: dict | None = None) -> dict:
    resp = await _request_with_retry(
        get_client(), "GET", f"{WANIKANI_BASE}{path}",
        headers=get_headers(),
        params=params or {},
    )
    return resp.json()


async def post(path: str, body: dict) -> dict:
    resp = await _request_with_retry(
        get_client(), "POST", f"{WANIKANI_BASE}{path}",
        headers=get_headers(),
        json=body,
    )
    return resp.json()


async def put(path: str, body: dict) -> dict:
    resp = await _request_with_retry(
        get_client(), "PUT", f"{WANIKANI_BASE}{path}",
        headers=get_headers(),
        json=body,
    )
    return resp.json()
