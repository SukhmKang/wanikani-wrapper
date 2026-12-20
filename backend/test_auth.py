"""Offline Google sign-in and session checks against the complete ASGI app."""
import asyncio
import json
import os
import tempfile
import time
import unittest
from http.cookies import SimpleCookie
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from google.auth import crypt, jwt

import auth

with patch.dict(os.environ, WK_CACHE_PATH=":memory:", GRADING_ROUTE="off", PYTHON_DOTENV_DISABLED="1"):
    import main


ORIGIN = "https://study.example.test"
CLIENT = "12345-study.apps.googleusercontent.com"
OWNER = "123456789012345678901"
EMAIL = "owner@example.test"
STATUS = "/api/auth/session"
LOGIN = "/api/auth/google"
DEVICES = "/api/auth/sessions"
LOGOUT = "/api/auth/logout"
REVOKE = "/api/auth/revoke"


class AuthTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        # Use google-auth's real signature, audience, time and issuer checks.
        # The ephemeral public key is supplied by an in-process transport.
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        cls.signer = crypt.RSASigner(key, key_id="fixture")
        public = key.public_key().public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo)
        cls.certificates = json.dumps({"fixture": public.decode()}).encode()

    async def asyncSetUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(os.environ, WK_PRODUCTION="1", WK_ORIGIN=ORIGIN,
            WK_CACHE_PATH=str(Path(folder) / "cache.sqlite3"), WANIKANI_API_KEY="fixture",
            GOOGLE_CLIENT_ID=CLIENT, GOOGLE_ALLOWED_SUB=OWNER, GOOGLE_ALLOWED_EMAIL=EMAIL))
        self.service = self.new_service()
        self.enterContext(patch.object(main.app.state, "auth", self.service, create=True))
        self.fetch = self.enterContext(patch.object(auth, "GoogleRequest")).return_value
        self.fetch.return_value = SimpleNamespace(status=200, data=self.certificates)
        self.enterContext(patch.object(httpx.AsyncHTTPTransport, "handle_async_request",
                                      side_effect=AssertionError("Unexpected network request")))
        self.client = await self.browser("Laptop")

    def new_service(self):
        service = auth.Auth.from_env()
        self.addCleanup(service.db.close)
        return service

    async def browser(self, agent):
        return await self.enterAsyncContext(httpx.AsyncClient(
            base_url=ORIGIN, transport=httpx.ASGITransport(app=main.app),
            headers={"User-Agent": agent, "Origin": ORIGIN, "X-WK-Request": "1",
                     "Sec-Fetch-Site": "same-origin"}))

    def token(self, nonce, **claims):
        now = int(time.time())
        payload = dict(iss="https://accounts.google.com", aud=CLIENT, azp=CLIENT,
                       sub=OWNER, email=EMAIL, email_verified=True, nonce=nonce,
                       iat=now - 5, exp=now + 300)
        return jwt.encode(self.signer, {**payload, **claims}).decode()

    async def sign_in(self, browser):
        nonce = (await browser.get(STATUS)).json()["nonce"]
        response = await browser.post(LOGIN, json={"credential": self.token(nonce)})
        self.assertEqual(response.status_code, 200, response.text)
        return response

    def assert_private_cookie(self, response, name, lifetime):
        header = next(h for h in response.headers.get_list("set-cookie") if h.startswith(name + "="))
        cookie = SimpleCookie(header)[name]
        self.assertTrue(cookie["secure"] and cookie["httponly"])
        self.assertEqual(cookie["samesite"].lower(), "lax")
        self.assertEqual(cookie["path"], "/")
        self.assertEqual(cookie["domain"], "")
        self.assertEqual(int(cookie["max-age"]), lifetime)

    def test_production_requires_complete_configuration(self):
        for key, value in [
            ("WK_ORIGIN", "http://localhost:3000"), ("WK_ORIGIN", "*"),
            ("WK_ORIGIN", ORIGIN + "/api"), ("GOOGLE_CLIENT_ID", "demo"),
            ("GOOGLE_ALLOWED_SUB", ""), ("GOOGLE_ALLOWED_EMAIL", "invalid"),
            ("WK_CACHE_PATH", ":memory:"), ("WANIKANI_API_KEY", ""),
        ]:
            with self.subTest(key=key, value=value), patch.dict(os.environ, {key: value}):
                with self.assertRaises(RuntimeError):
                    self.new_service()

    async def test_default_deny_every_private_api_including_legacy_password(self):
        self.assertEqual((await self.client.get("/healthz")).json(), {"ok": True})
        self.client.headers["X-App-Password"] = "demo"
        self.assertFalse((await self.client.get(STATUS)).json()["authenticated"])
        paths = main.app.openapi()["paths"]
        for path, methods in {**paths, "/api/future": {"get": {}, "delete": {}}}.items():
            if not path.startswith("/api/"):
                continue
            for method in methods:
                if (method, path) in (("get", STATUS), ("post", LOGIN)):
                    continue
                with self.subTest(path=path, method=method):
                    result = await self.client.request(method, path)
                    self.assertEqual(result.status_code, 401)
                    self.assertIn("no-store", result.headers["cache-control"])

    async def test_signed_credential_and_private_cookie_lifetimes(self):
        start = await self.client.get(STATUS)
        self.assert_private_cookie(start, "__Host-wk-nonce", 600)
        self.assertEqual(start.json()["client_id"], CLIENT)
        self.assertNotIn(EMAIL, start.text)
        self.assertNotIn(self.client.cookies["__Host-wk-nonce"], start.text)
        self.assertEqual((await self.client.get(STATUS)).json(), start.json())
        signed = await self.sign_in(self.client)
        self.fetch.assert_called_once()
        self.assert_private_cookie(signed, "__Host-wk-session", 30 * 86400)
        self.assertNotIn("__Host-wk-nonce", self.client.cookies)
        self.assertIn("no-store", signed.headers["cache-control"])
        self.assertEqual(signed.json()["email"], EMAIL)
        self.assertTrue(signed.json()["authenticated"])
        self.assertEqual((await self.client.get(STATUS)).json(), signed.json())
        token = self.client.cookies["__Host-wk-session"]
        self.assertNotIn(token, signed.text)
        self.assertNotIn(token, (await self.client.get(DEVICES)).text)
        self.assertNotEqual(token, self.service.db.execute("SELECT token FROM sessions").fetchone()[0])
        with patch.object(main.wk, "get_one", return_value={"data": {}}):
            self.assertEqual((await self.client.get("/api/summary")).status_code, 200)

    async def test_invalid_issuer_audience_time_and_signature(self):
        for change in ({"iss": "https://example.test"}, {"aud": "different-client"},
                       {"iat": 1, "exp": 2}, {"iat": int(time.time()) + 120}, {}):
            with self.subTest(change=change):
                nonce = (await self.client.get(STATUS)).json()["nonce"]
                token = self.token(nonce, **change)
                if not change:
                    token = token.rsplit(".", 1)[0] + ".AAAA"
                response = await self.client.post(LOGIN, json={"credential": token})
                self.assertEqual(response.status_code, 401)
                self.assertNotIn(token, response.text)
                self.assertNotIn(self.service.session_cookie, self.client.cookies)

    async def test_owner_claims_and_browser_binding_are_all_required(self):
        for changes, code in [
            ({"sub": "other"}, 403), ({"email": "other@example.test"}, 403),
            ({"email_verified": False}, 403), ({"email_verified": "true"}, 403),
            ({"azp": "other"}, 401), ({"nonce": None}, 401), ({"nonce": "other"}, 401),
        ]:
            with self.subTest(changes=changes):
                nonce = (await self.client.get(STATUS)).json()["nonce"]
                claims = dict(sub=OWNER, email=EMAIL, email_verified=True, nonce=nonce)
                with patch.object(auth.id_token, "verify_oauth2_token", return_value={**claims, **changes}):
                    result = await self.client.post(LOGIN, json={"credential": "fixture"})
                self.assertEqual(result.status_code, code)
                self.assertNotIn(self.service.session_cookie, self.client.cookies)

    async def test_challenge_requires_original_cookie_and_is_single_use(self):
        nonce = (await self.client.get(STATUS)).json()["nonce"]
        body = {"credential": self.token(nonce)}
        other = await self.browser("Phone")
        self.assertEqual((await other.post(LOGIN, json=body)).status_code, 401)
        self.fetch.assert_not_called()
        other.cookies.update(self.client.cookies)
        results = await asyncio.gather(self.client.post(LOGIN, json=body), other.post(LOGIN, json=body))
        self.assertEqual(sorted(result.status_code for result in results), [200, 401])
        self.fetch.assert_called_once()

    async def test_expired_challenge_and_expired_session_rejected_server_side(self):
        nonce = (await self.client.get(STATUS)).json()["nonce"]
        cookie = self.client.cookies[self.service.challenge_cookie]
        with self.service.db:
            self.service.db.execute("UPDATE challenges SET expires_at=0")
        self.assertEqual((await self.client.post(LOGIN, json={"credential": self.token(nonce)})).status_code, 401)
        self.assertEqual(self.client.cookies[self.service.challenge_cookie], cookie)
        self.fetch.assert_not_called()
        await self.sign_in(self.client)
        with self.service.db:
            self.service.db.execute("UPDATE sessions SET expires_at=0")
        self.assertEqual((await self.client.get(DEVICES)).status_code, 401)
        self.assertFalse((await self.client.get(STATUS)).json()["authenticated"])

    async def test_logout_and_remote_revoke_survive_restart(self):
        phone = await self.browser("Phone")
        await self.sign_in(self.client)
        await self.sign_in(phone)
        self.service.db.close()
        main.app.state.auth = self.new_service()
        devices = (await self.client.get(DEVICES)).json()["sessions"]
        self.assertEqual({d["user_agent"]: d["current"] for d in devices}, {"Laptop": True, "Phone": False})
        remote = next(d for d in devices if not d["current"])
        self.assertEqual((await self.client.post(REVOKE, json={"id": remote["id"]})).status_code, 200)
        self.assertEqual((await phone.get(DEVICES)).status_code, 401)
        saved = self.client.cookies[self.service.session_cookie]
        self.assertEqual((await self.client.post(LOGOUT)).status_code, 200)
        self.assertNotIn(self.service.session_cookie, self.client.cookies)
        self.client.cookies.set(self.service.session_cookie, saved)
        main.app.state.auth = self.new_service()
        self.assertEqual((await self.client.get(DEVICES)).status_code, 401)

    async def test_changing_configured_owner_invalidates_existing_session(self):
        await self.sign_in(self.client)
        with patch.dict(os.environ, GOOGLE_ALLOWED_SUB="other"):
            main.app.state.auth = self.new_service()
        self.assertEqual((await self.client.get(DEVICES)).status_code, 401)

    async def test_csrf_checks_on_authenticated_requests(self):
        await self.sign_in(self.client)
        for key, value in [("Origin", None), ("Origin", "https://other.example.test"),
                           ("X-WK-Request", None), ("Sec-Fetch-Site", "cross-site")]:
            with self.subTest(key=key, value=value):
                request = self.client.build_request("POST", LOGOUT)
                if value is None:
                    del request.headers[key]
                else:
                    request.headers[key] = value
                self.assertEqual((await self.client.send(request)).status_code, 403)
        result = await self.client.get(DEVICES, headers={"Origin": "https://other.example.test"})
        self.assertEqual(result.status_code, 403)
        self.assertNotIn("access-control-allow-origin", result.headers)
        del self.client.headers["Origin"]
        self.assertEqual((await self.client.get(DEVICES)).status_code, 200)

    async def test_login_csrf_rejected_before_challenge_consumption(self):
        nonce = (await self.client.get(STATUS)).json()["nonce"]
        body = {"credential": self.token(nonce)}
        result = await self.client.post(LOGIN, json=body, headers={"Origin": "https://other.example.test"})
        self.assertEqual(result.status_code, 403)
        self.fetch.assert_not_called()
        self.assertEqual((await self.client.post(LOGIN, json=body)).status_code, 200)

    async def test_limits_and_invalid_input_never_echo_tokens(self):
        secret = "sensitive-token" * 600
        for value, status in [(secret, 422), (secret * 2, 413)]:
            response = await self.client.post(LOGIN, json={"credential": value})
            self.assertEqual(response.status_code, status)
            self.assertNotIn("sensitive-token", response.text)
        self.fetch.assert_not_called()

    async def test_failed_logins_are_throttled_before_verification(self):
        for _ in range(10):
            await self.client.get(STATUS)
            result = await self.client.post(LOGIN, json={"credential": "invalid"})
            self.assertEqual(result.status_code, 401)
        await self.client.get(STATUS)
        result = await self.client.post(LOGIN, json={"credential": "invalid"})
        self.assertEqual(result.status_code, 429)
        self.assertEqual(result.headers["retry-after"], "60")
        self.assertEqual(self.fetch.call_count, 10)

    async def test_missing_cookie_counts_only_against_public_attempts(self):
        self.service.attempts.limit = 2
        self.service.logins.limit = 1
        other = await self.browser("Phone")
        body = {"credential": "fixture"}
        self.assertEqual((await other.post(LOGIN, json=body)).status_code, 401)
        await self.sign_in(self.client)
        self.assertEqual((await other.post(LOGIN, json=body)).status_code, 429)
        self.fetch.assert_called_once()

    async def test_authenticated_reads_and_writes_have_separate_limits(self):
        self.service.requests.limit = self.service.writes.limit = 1
        await self.sign_in(self.client)
        self.assertEqual((await self.client.get(DEVICES)).status_code, 200)
        self.assertEqual((await self.client.get(DEVICES)).status_code, 429)
        self.assertEqual((await self.client.post(REVOKE, json={"id": "absent"})).status_code, 200)
        self.assertEqual((await self.client.post(REVOKE, json={"id": "absent"})).status_code, 429)

    async def test_certificate_outage_is_retryable_and_fails_closed(self):
        await self.client.get(STATUS)
        self.fetch.return_value = SimpleNamespace(status=503)
        result = await self.client.post(LOGIN, json={"credential": "fixture"})
        self.assertEqual(result.status_code, 503)
        self.assertEqual((await self.client.get(DEVICES)).status_code, 401)
