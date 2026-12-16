#!/usr/bin/env bash
# Run only on the VPS, from a root-owned release unpacked under /opt/wanikani/releases.
set -euo pipefail
base=/opt/wanikani
unit=/etc/systemd/system/wanikani.service
envfile=/etc/wanikani.env
release=$(cd "$(dirname "$0")/.." && pwd -P)
fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ $EUID = 0 && $(uname -s) = Linux ]] || fail "Run as root on the Linux VPS"
[[ $(dirname "$release") = "$base/releases" && -O $release ]] || fail "Unexpected release location or owner"
[[ -f $envfile && ! -L $envfile && $(stat -c '%u:%a' "$envfile") = 0:600 ]] || fail "Expected root-owned $envfile with mode 0600"
grep -Eq '^APP_PASSWORD_SHA256=[a-fA-F0-9]{64}$' "$envfile" || fail "Missing or malformed app passcode hash"
grep -Eq '^WANIKANI_API_KEY=.+$' "$envfile" || fail "Missing WaniKani key"
grep -Eq '^WK_ORIGINS=https://[^/ ]+' "$envfile" || fail "Set WK_ORIGINS"
grep -Eq '^(WK_PRODUCTION|WK_CACHE_PATH)=' "$envfile" && fail "Leave production and cache settings in the service unit"
exec 9>"$base/.deploy.lock"
flock -n 9 || fail "Another rollout is running"
previous=$(readlink -e "$base/current" || true)
if [[ -z $previous ]]; then
    [[ ! -e $unit ]] || fail "An existing service needs manual review"
    ! ss -H -lnt 'sport = :18128' | grep -q . || fail "TCP port 18128 is already in use"
fi
if ! id wanikani >/dev/null 2>&1; then
    useradd --system --user-group --home-dir /var/lib/wanikani --shell /usr/sbin/nologin wanikani
fi
cd "$release"
if [[ ! -f .installed ]]; then
    python3 -m venv .venv
    .venv/bin/python -m pip install --disable-pip-version-check --only-binary=:all: -r backend/requirements.txt -c deploy/constraints.txt
    .venv/bin/python -m pip check
    .venv/bin/python -m compileall -q backend
    touch .installed
fi
origin=$(sed -n 's/^WK_ORIGINS=\([^,]*\).*/\1/p' "$envfile")
activate() {
    local target=$1
    ln -sfn "$target" "$base/next" || return 1
    mv -Tf "$base/next" "$base/current" || return 1
    install -m 0644 "$target/deploy/wanikani.service" "$unit" || return 1
    systemctl daemon-reload || return 1
    systemctl reset-failed wanikani.service 2>/dev/null || true
    systemctl restart wanikani.service || return 1
    for _ in {1..20}; do
        if systemctl is-active --quiet wanikani.service &&
           curl -fsS --max-time 2 http://127.0.0.1:18128/healthz >/dev/null 2>&1; then
            python3 "$target/deploy/check.py" --origin "$origin"
            return $?
        fi
        sleep 1
    done
    return 1
}
if activate "$release"; then
    systemctl enable wanikani.service
    printf 'Active release %s\nPrevious release %s\n' "$release" "${previous:-none}"
else
    systemctl stop wanikani.service || true
    if [[ -n $previous && $previous != "$release" ]]; then
        activate "$previous" || fail "Rollback failed. Inspect journalctl -u wanikani.service"
        printf 'Restored %s\n' "$previous" >&2
    fi
    fail "Release did not pass health checks. Inspect journalctl -u wanikani.service"
fi
