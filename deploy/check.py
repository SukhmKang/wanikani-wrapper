"""Read-only API checks. Never put the passcode on the command line."""
import argparse
import getpass
import json
import urllib.error
import urllib.request
from urllib.parse import urlsplit


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def verify(base, origin, authenticated=False):
    url = urlsplit(base)
    if (url.scheme != "https" and not (url.scheme == "http" and url.hostname == "127.0.0.1")) or not url.hostname or url.path or url.query or url.fragment or url.username:
        raise ValueError("Use an HTTPS origin or http://127.0.0.1:18128")
    opener = urllib.request.build_opener(NoRedirect)

    def request(path, method="GET", expected=200, **headers):
        req = urllib.request.Request(base + path, method=method, headers={"Origin": origin, **headers})
        try:
            response = opener.open(req, timeout=20)
        except urllib.error.HTTPError as exc:
            response = exc
        with response:
            if response.status != expected:
                raise RuntimeError(f"{method} {path} returned {response.status}, expected {expected}")
            if response.headers.get("Access-Control-Allow-Origin") != origin:
                raise RuntimeError(f"{method} {path} did not allow {origin}")
            if method == "GET" and expected == 200:
                return json.load(response)

    if request("/healthz").get("ok") is not True:
        raise RuntimeError("Health check failed")
    request("/api/summary", expected=401)
    request("/api/check_meaning", method="OPTIONS", **{
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "x-app-password,content-type",
    })
    print("Health, passcode enforcement and CORS passed")
    if authenticated:
        headers = {"X-App-Password": getpass.getpass("App passcode: ")}
        summary = request("/api/summary", **headers)
        level = request("/api/level", **headers)
        if not all(isinstance(summary.get(k), list) for k in ("reviews", "lessons")) or "level" not in level:
            raise RuntimeError("Unexpected dashboard data")
        print("Authenticated dashboard passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", nargs="?", default="http://127.0.0.1:18128")
    parser.add_argument("--origin", default="https://wanikani-wrapper.vercel.app")
    parser.add_argument("--authenticated", action="store_true")
    args = parser.parse_args()
    verify(args.base.rstrip("/"), args.origin, args.authenticated)
