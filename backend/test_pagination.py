import unittest
from unittest.mock import patch

import httpx

import wanikani as wk


class PaginationTests(unittest.IsolatedAsyncioTestCase):
    async def test_preserves_cursor_and_filters(self):
        url = wk.WANIKANI_BASE + "/assignments"
        page_two = url + "?page_after_id=42&updated_after=2026-12-15"
        requests = []

        def respond(request):
            requests.append(str(request.url))
            first = len(requests) == 1
            return httpx.Response(200, json={
                "data": [{"id": 42 if first else 43}],
                "pages": {"next_url": page_two if first else None},
            })

        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            with patch.object(wk, "get_client", return_value=client):
                rows = await wk.get_all_pages(url, {"updated_after": "2026-12-15"})
        self.assertEqual(requests, [url + "?updated_after=2026-12-15", page_two])
        self.assertEqual(rows, [{"id": 42}, {"id": 43}])

    async def test_stops_repeated_page(self):
        url = wk.WANIKANI_BASE + "/assignments"

        def respond(request):
            return httpx.Response(200, json={"data": [], "pages": {"next_url": url}})

        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            with patch.object(wk, "get_client", return_value=client):
                with self.assertRaisesRegex(RuntimeError, "repeated pagination"):
                    await wk.get_all_pages(url)
