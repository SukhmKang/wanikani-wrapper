"""Check the API and its sign-in boundary without credentials or study writes."""
import argparse
import json
import urllib.error
import urllib.request
from http.cookies import SimpleCookie
from urllib.parse import urlsplit


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def verify(base, origin):
    url = urlsplit(base)
    local = url.scheme == "http" and url.hostname == "127.0.0.1"
    if (not local and url.scheme != "https") or not url.hostname or url.path or url.query or url.fragment or url.username:
        raise ValueError("Use an HTTPS origin or http://127.0.0.1:18128")
    opener = urllib.request.build_opener(NoRedirect)

    def request(path, expected, *, headers=None, body=None):
        req = urllib.request.Request(base + path, data=body, headers=headers or {})
        try:
            response = opener.open(req, timeout=10)
        except urllib.error.HTTPError as exc:
            response = exc
        with response:
            if response.status != expected:
                raise RuntimeError(f"{req.get_method()} {path} returned {response.status}, expected {expected}")
            if "Access-Control-Allow-Origin" in response.headers:
                raise RuntimeError(f"Unexpected cross-origin access on {path}")
            if expected == 200:
                return json.load(response), response.headers

    # Only /api is forwarded by Vercel. Same-origin browser GETs can omit Origin.
    if base != origin:
        health, _ = request("/healthz", 200)
        if health.get("ok") is not True:
            raise RuntimeError("Health check failed")
    marker = {"X-WK-Request": "1"}
    request("/api/summary", 401, headers=marker)
    request("/api/stats", 401, headers=marker)
    request("/api/auth/session", 403)
    data, headers = request("/api/auth/session", 200, headers=marker)
    if (data.get("authenticated") is not False or not data.get("nonce")
            or not data.get("client_id", "").endswith(".apps.googleusercontent.com")):
        raise RuntimeError("Missing Google sign-in challenge")
    if "no-store" not in headers.get("Cache-Control", "").lower():
        raise RuntimeError("Sign-in challenge may be cached")
    cookies = SimpleCookie()
    for value in headers.get_all("Set-Cookie", []):
        cookies.load(value)
    nonce = cookies.get("__Host-wk-nonce")
    if (not nonce or not nonce.value or not nonce["secure"] or not nonce["httponly"]
            or nonce["domain"] or nonce["path"] != "/" or nonce["samesite"].lower() not in ("strict", "lax")):
        raise RuntimeError("Missing or unsafe sign-in cookie")
    request("/api/auth/google", 403, headers={
        **marker, "Origin": "https://untrusted.invalid", "Content-Type": "application/json",
        "Cookie": f"{nonce.key}={nonce.coded_value}",
    }, body=b'{"credential":"invalid"}')
    print("Anonymous access denied, Google challenge and cross-origin checks passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:18128")
    parser.add_argument("--origin", default="https://wanikani-wrapper.vercel.app")
    args = parser.parse_args()
    verify(args.base.rstrip("/"), args.origin.rstrip("/"))
