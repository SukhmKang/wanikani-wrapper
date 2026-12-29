# Deploy the study API on a VPS

The browser calls `/api/*` on the Vercel app's own origin. Vercel rewrites
these requests to the VPS, where Caddy forwards only `/api/*` and `/healthz`
to Uvicorn on `127.0.0.1:18128`. One worker shares the rate limiter and
assignment locks. systemd runs it as `wanikani` with private, persistent
state in `/var/lib/wanikani`. Keep the state directory across releases.

## Register the web app

Create a [Google Identity Services web client](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)
for the app. Under **Authorized JavaScript origins** enter the exact frontend
origin, e.g. `https://wanikani-wrapper.vercel.app`. The popup returns a
credential to the page, so no redirect URI or client secret is needed.
Use a separate client for local development. Keep testing access restricted
to the owner when using a test audience.

Record the web client ID and the owner's verified email and
[Google subject ID](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)
(`sub`) from a trusted Google account profile. Never use a value supplied
by an unverified sign-in attempt. The backend checks the allowlist even if
Google lets other accounts choose the app.

## Prepare a release

Use a trusted checkout containing the frontend and backend you want to release.
The package includes local backend Python changes, dependency constraints, the
mnemonic JSON and service files. It excludes local credentials, databases, tests,
the PDF, the frontend and Git history. Keep this private archive out of Git.

```sh
archive="$(mktemp -d)/wanikani.tar.gz"
python3 deploy/package.py "$archive"
tar -tzf "$archive"
scp "$archive" VPS_HOST:wanikani.tar.gz
```

Record the SHA-256 printed by the packager. On the VPS, compare it with
`sha256sum wanikani.tar.gz` before unpacking. Use a new release directory
each time. The baseline is Debian 12 with Python 3.11, python3-venv,
systemd, Caddy 2, curl, iproute2 and util-linux. Verify that the service
name, local port and system user are available on the first install.

```sh
release="/opt/wanikani/releases/$(date -u +%Y%m%dT%H%M%SZ)"
sudo install -d -m 0755 /opt/wanikani /opt/wanikani/releases
sudo mkdir -m 0755 "$release"
sudo tar --no-same-owner -xzf wanikani.tar.gz -C "$release"
```

## Configure once

```sh
sudo test -e /etc/wanikani.env || sudo install -m 0600 -o root -g root "$release/deploy/env.example" /etc/wanikani.env
sudoedit /etc/wanikani.env
```

Use plain `KEY=value` lines and keep the file root-only. Set `GOOGLE_CLIENT_ID`,
`GOOGLE_ALLOWED_SUB`, `GOOGLE_ALLOWED_EMAIL` and `WK_ORIGIN` as above. Remove
`APP_PASSWORD_SHA256` and `WK_ORIGINS` when migrating. Keep `WANIKANI_API_KEY`
and the provider keys on the server. The unit sets the production flag
and cache path automatically. Restart the service after any configuration
change. Finish syncing existing reviews before switching versions.

## Private reading library

The release archive includes the public kanji reference sets. The optional
personal library lives beside the database and survives upgrades. Build
`backend/data/library.json` locally with `tools/build_library.py` and copy
only that file over SSH. Keep the input manifest and all original works local.
On the server, install the counts before launching the release, or restart
the service after changing them. For an existing installation use these
commands on the local machine with a root SSH alias for the host.

```sh
ssh VPS_HOST 'set -eu; cd /var/lib/wanikani; umask 077; cat > library.json.new; chown wanikani:wanikani library.json.new; mv library.json.new library.json' < backend/data/library.json
```

## Daily AI limits

Use nonnegative integers in the environment file. The API shares the
limits across all sessions, resets them at midnight UTC and disables the
corresponding calls when a value is zero.

| Setting | Default | What counts |
|---|---:|---|
| `WK_DAILY_GRADING_CALLS` | 500 | Each provider request, including second opinions and direct Claude calls |
| `WK_DAILY_VOICE_CALLS` | 50 | Each transcription request |
| `WK_DAILY_OPENROUTER_CENTS` | 100 | Estimated OpenRouter spend in US cents |

Local answers and cache hits are free. OpenRouter requests reserve one
cent each. The app replaces the reservation with the reported cost when
available. Timeouts and missing costs leave the reservation in place. A
request can cost more than its reservation, so the invoice can exceed the
budget. Direct Claude and voice requests have only call limits. The standalone
benchmark bypasses the API limits.

Keep `wk-ai-budget.sqlite3` alongside the configured cache database across
deployments. If the API cannot reserve usage in SQLite, it blocks paid
calls. Manual grading and typed answers remain available.

## Launch and verify

```sh
sudo bash "$release/deploy/release.sh"
sudo systemctl status wanikani.service
sudo systemd-analyze verify /etc/systemd/system/wanikani.service
python3 "$release/deploy/check.py"
```

The release script builds its own virtual environment, switches the current
symlink, restarts only the study API and verifies health, anonymous access
denial, the Google challenge cookie and rejection of cross-origin sign-in.
The checks need no credentials. For diagnostics use
`sudo journalctl -u wanikani.service -n 60 --no-pager`.

## Publish the API

Point a dedicated hostname at the VPS. Verify its DNS records and reachability
over ports 80 and 443. Leave port 18128 private. On first setup copy the site
block to a separate file. Replace `wk-api.example.com` with the chosen name.

```sh
sudo install -m 0644 "$release/deploy/Caddyfile" /etc/caddy/wanikani.caddy
sudoedit /etc/caddy/wanikani.caddy
sudoedit /etc/caddy/Caddyfile
```

Preserve existing sites and add a single top-level line,
`import /etc/caddy/wanikani.caddy`, unless an existing import already covers that file.
Validate the combined configuration before reloading Caddy.

```sh
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
python3 "$release/deploy/check.py" https://wk-api.example.com
```

## Publish and check the frontend

Check that the `/api/:path*` rewrite in `frontend/vercel.json` targets the
correct HTTPS API hostname. Deploy the matching frontend to Vercel. Never
cache API responses or strip `Cookie`, `Set-Cookie`, `Origin` or
`X-WK-Request` at the proxy. Browser API calls must stay on the frontend
origin. Cross-origin calls and arbitrary preview domains are unsupported.

```sh
python3 deploy/check.py https://wanikani-wrapper.vercel.app
```

For another frontend domain, pass `--origin` with that exact origin on all
checks. In the production browser sign in, confirm the dashboard and reload
after the service worker updates. Sign in on a second device, revoke it from
the first, then confirm the second is asked to sign in on its next request.
Check logout and sign back in. No review submission is needed. After
verifying production, suspend the old Render service so the legacy
password endpoint cannot still reach the same account.

## Roll back

On failure the script tries to restore a previous Google-enabled release.
If none is available it leaves the service stopped. Correct the configuration
or release and rerun the script. To roll back manually, run
`sudo bash /opt/wanikani/releases/PREVIOUS_ID/deploy/release.sh` for a
known-good Google-enabled release and restore its matching frontend.
Keep browser data and VPS state. Never roll back to the passcode service.
