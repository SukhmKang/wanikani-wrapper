# Deploy the study API on a VPS

The Vercel frontend calls a dedicated HTTPS hostname. Caddy forwards only
`/api/*` and `/healthz` to Uvicorn on `127.0.0.1:18128`. One worker shares
the WaniKani rate limiter and assignment locks. systemd runs it as
`wanikani` with private, persistent state in `/var/lib/wanikani`.
The service stays running between study sessions.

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

Keep the file root-only. Fill in the WaniKani and OpenRouter keys and the app
passcode digest from the current service. If needed, generate the digest with
the following command on a private terminal. Enter the app passcode at the
prompt. Only the digest is printed.

```sh
python3 -c 'import getpass, hashlib; print(hashlib.sha256(getpass.getpass("App passcode: ").strip().encode()).hexdigest())'
```

Use plain `KEY=value` lines. The unit sets the production flag and cache
path automatically. Voice needs `OPENAI_API_KEY`. Only direct Claude grading
needs `ANTHROPIC_API_KEY`. Set `WK_ORIGINS` to the exact Vercel frontend
origin. List additional trusted origins separated by commas without spaces.
The first origin is used for service checks. Keep all API keys on the server.

## Launch and verify

```sh
sudo bash "$release/deploy/release.sh"
sudo systemctl status wanikani.service
sudo systemd-analyze verify /etc/systemd/system/wanikani.service
python3 "$release/deploy/check.py" --authenticated
```

The release script builds its own virtual environment, switches the current
symlink, restarts only the study API, and verifies health, denied access
without a passcode and a browser preflight. Failed startup or health checks
trigger recovery of the previous release when one exists. For diagnostics
use `sudo journalctl -u wanikani.service -n 60 --no-pager`. The optional
authenticated check reads summary and level without submitting progress.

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
python3 "$release/deploy/check.py" https://wk-api.example.com --authenticated
```

Before switching traffic, use a trusted preview origin in `WK_ORIGINS` and a
preview build with `VITE_API_BASE_URL=https://wk-api.example.com`. Confirm
unlock, dashboard, review prefetch and the first card, then go back without
submitting an answer. For production set the same Vite variable and rebuild
the matching frontend. Verify via the live browser and check a fresh load
after the service worker updates. Keep Render available until production
has been verified. Restart the study API after changing its environment file.

## Roll back

Run `sudo bash /opt/wanikani/releases/PREVIOUS_ID/deploy/release.sh` to
reactivate a known-good VPS release. Its virtual environment is retained.
If reverting the initial migration, restore the previous Vercel deployment
and its Render URL together. Check for unsynced progress before changing
API versions. Preserve browser data and the VPS state directory.
