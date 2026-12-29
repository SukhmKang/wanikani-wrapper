# WaniKani personal study app

A single-account React PWA and FastAPI service. WaniKani owns the schedule.
The server stores reusable study data in SQLite. The browser keeps temporary
dashboard counts, static subjects, answer decisions and pending progress.

## Sign-in and devices

Only the configured Google account can sign in. The server verifies the
Google credential, checks the account ID and verified email, and issues a
30-day session in an HttpOnly cookie. The dashboard opens after the browser
confirms the session with the server. Use **Devices** on the dashboard to
sign out here or revoke another browser's session. Revocation blocks its next
API request. Pending results saved on that device can sync when you sign back
in there. Keep the tab open until any results held only in memory sync.

## Run locally

Use Python 3.11 and Node 20 or newer. On a fresh checkout, create the virtual
environment and install the dependencies.

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt -c deploy/constraints.txt
(cd frontend && npm ci)
```

Create a separate [Google web client](deploy/README.md#register-the-web-app)
for local development. Authorize `http://localhost:3000` as a JavaScript
origin. Set `GOOGLE_CLIENT_ID`, `GOOGLE_ALLOWED_SUB`, `GOOGLE_ALLOWED_EMAIL`
and `WANIKANI_API_KEY` in the environment or a private `backend/.env`.
Add `OPENROUTER_API_KEY` for alternate meanings and `OPENAI_API_KEY` for
speech if needed. Keep API keys out of Git and the frontend. For a demo
without real accounts or keys, use the [browser fixture](#checks).

```sh
.venv/bin/python run-local.py
```

The runner binds to loopback and sets `WK_ORIGIN`. Open
[the local app](http://localhost:3000) and sign in with Google. This build
connects to the configured **real account**. Completing an item submits
progress to WaniKani. Finish syncing before stopping with Ctrl+C or
clearing browser storage.

## Review behavior

- Exact answers, whitelisted meanings, personal synonyms and conservative
  spelling corrections run locally. Short words of three characters or fewer
  require an exact match locally. Readings stay local.
- Alternate meanings go to the grader. You can choose Typo, Accept or Wrong
  immediately. A timeout never counts as a mistake. Mark wrong overrides
  an AI acceptance on this device. Escape retries a warning or uncertain
  answer, Cmd/Ctrl+Z undoes the current answer, Enter advances confirmed
  answers, and Ctrl+Space records audio. Swipe left to advance or right to undo.
- Lessons run in groups of five. Completing an item's quiz starts its
  assignment. Lesson quizzes never create review records.
- A confirmed completion goes into the browser's sync queue before the
  network request. Delayed retries check the original due slot. Open the
  sync indicator to inspect rejected submissions. No answer text is queued.
  You can keep working through downloaded cards while disconnected. New
  sessions and unsaved study material edits require connectivity.

## Stats and milestones

Open **Stats & milestones** from the dashboard or go to `/stats`. The page
defaults to Guru or above. The selector also offers started, Master or above,
and burned. Study cards hide individual levels and stages. The WaniKani tab
lets you explore the catalog by level, type, stage, character, meaning or reading.

Library milestones measure the share of kanji appearances covered in each
source. A character used 30 times counts 30 times. Repeats and characters
outside WaniKani stay in the denominator. Open a row to see the most frequent
remaining kanji for the next attainable goal and the full character grid.
Reading compares coverage now with the entire WaniKani curriculum through
a chosen level. Neither measure predicts comprehension or tracks pages read.
OCR and short excerpts can skew the results. The JLPT, Jōyō and newspaper
frequency tabs use distinct characters. See the [sources and licences](backend/data/REFERENCE.md).

The authenticated `GET /api/stats` loads only when Stats opens. The first
request assembles a compact catalog. Later requests update changed assignments
after a minute or after study progress syncs. Catalog changes and resets are
checked daily. Temporary failures can return the last complete snapshot with
a warning and its timestamp.

Build a private library with `.venv/bin/python tools/build_library.py`.
The script documents the local manifest format. The manifest and computed
counts stay out of Git. Only the counts and work titles go to the private
API host. See [deployment](deploy/README.md#private-reading-library).
Without a library, the WaniKani and reference views still work.

## Grading

`GRADING_ROUTE=auto` is the default when OpenRouter is available. It sends
the Japanese text, item type, accepted meanings and typed alternative to
Jev 1.14 through OpenRouter. A probability at least 0.90 accepts the answer.
Scores strictly between 0.10 and 0.90 get a second check with Qwen 3.8 27B
on Cerebras. Other results go to manual review. Provider failures and the
1.8 second server deadline also fall back to manual controls. A 2.4 second
browser deadline covers the round trip. User notes and personal synonym
lists stay out of the model payload.

Set `GRADING_ROUTE` to `jev`, `cerebras`, `wafer`, `groq` or `haiku` to
force a single OpenRouter route. `direct` uses `ANTHROPIC_API_KEY` and is
the fallback configuration when there is no OpenRouter key. `off` keeps
alternative answers entirely manual. The client and server reuse positive
decisions for seven days and negative decisions for an hour. The version
fingerprint changes with the rule and model configuration.

[Daily AI limits](deploy/README.md#daily-ai-limits) default to 500 grader calls,
50 transcriptions and an estimated US$1 OpenRouter budget per server.
The budget can be exceeded because final costs arrive after each request.
Limits reset at midnight UTC. Manual review remains available.

## Checks

```sh
(cd backend && ../.venv/bin/python -m unittest discover)
(cd frontend && npm test && npm run build)
```

The tests use mocked services. For an isolated browser fixture run these
in two terminals, then open [the fixture](http://127.0.0.1:3490) and select
**Sign in to demo**. The first review write simulates a disconnect. Use
`slow` to exercise the grading timeout or `betterment` for an accepted synonym.

```sh
(cd backend && PYTHONPATH=. ../.venv/bin/python tests/demo.py)
(cd frontend && WK_API_PROXY=http://127.0.0.1:8490 npm run dev -- --host 127.0.0.1 --port 3490 --strictPort)
```

The optional benchmark **bills OpenRouter**. It uses hand-labeled synthetic
pairs and bypasses caches and the server's daily limits. Run 200 decisions
with the following command.

```sh
(cd backend && ../.venv/bin/python benchmark.py --pairs 100 --routes auto)
```

In one local run the median was 101.5 ms and p95 was 366 ms. The grader
accepted 90 of 100 positive cases and none of 100 negative cases. The
remaining answers went to manual controls. This sample is small and mostly
vocabulary. Cold connections, device latency and VPS geography can differ.

## Production

Follow the [deployment guide](deploy/README.md) to register the production
Google client, deploy the VPS backend and verify the matching Vercel app.
The browser uses same-origin `/api/*` requests. The rewrite in
`frontend/vercel.json` forwards them to the HTTPS backend. Keep `WK_ORIGIN`
and the Google client's authorized JavaScript origin set to the exact
frontend origin. Keep one backend worker so rate limits are shared.
