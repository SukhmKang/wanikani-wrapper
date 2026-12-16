# WaniKani personal study app

A single-account React PWA and FastAPI service. WaniKani owns the schedule.
The server stores reusable study data in SQLite. The browser keeps temporary
dashboard counts, static subjects, answer decisions and pending progress.

## Run locally

Use Python 3.11 and Node 20 or newer. On a fresh checkout, create the virtual
environment and install the dependencies.

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt -c deploy/constraints.txt
(cd frontend && npm ci)
```

Use the environment or a private `backend/.env` for `WANIKANI_API_KEY`,
`APP_PASSWORD_SHA256`, `OPENROUTER_API_KEY` and optional `OPENAI_API_KEY`
for speech. See [deployment instructions](deploy/README.md) for the passcode
digest. Keep these values out of the frontend and Git.

```sh
.venv/bin/python run-local.py
```

Open [the local app](http://127.0.0.1:3000) and unlock with your app passcode.
This build connects to the configured **real account**. Completing an item
submits progress to WaniKani. Stop the server with Ctrl+C. Finish syncing
before changing the API URL or clearing browser storage.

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

## Checks

```sh
(cd backend && ../.venv/bin/python -m unittest discover)
(cd frontend && npm test && npm run build)
```

The tests use mocked services. For a separate browser fixture run these
in two terminals, then use [the fixture](http://127.0.0.1:3490) with passcode
`demo`. The first review write simulates a disconnect. Use `slow` to exercise
the grading timeout or `betterment` for an accepted synonym.

```sh
(cd backend && PYTHONPATH=. ../.venv/bin/python tests/demo.py)
(cd frontend && VITE_API_BASE_URL=http://127.0.0.1:8490 npm run dev -- --host 127.0.0.1 --port 3490 --strictPort)
```

The optional benchmark **bills OpenRouter**. It uses hand-labeled synthetic
pairs and bypasses caches. Run 200 decisions with the following command.

```sh
(cd backend && ../.venv/bin/python benchmark.py --pairs 100 --routes auto)
```

In one local run the median was 101.5 ms and p95 was 366 ms. The grader
accepted 90 of 100 positive cases and none of 100 negative cases. The
remaining answers went to manual controls. This sample is small and mostly
vocabulary. Cold connections, device latency and VPS geography can differ.

## Production

Install the [backend first](deploy/README.md) and verify the API and CORS.
Set `VITE_API_BASE_URL` on the Vercel frontend to the HTTPS API origin and
rebuild. The browser validates assignment timestamps before studying. Keep
one backend worker so the WaniKani rate limiter is shared. The local runner
is for loopback use only.

The live site connects directly to the VPS. If the browser cannot reach
the API hostname, it can use the site's same-origin Vercel rewrite to the
same VPS for five minutes. Only GET requests are immediately retried.
The sync queue still reconciles uncertain writes. When changing domains,
keep the production origins in `frontend/src/utils/transport.js` and the
destination in `frontend/vercel.json` aligned with the Vite setting.
