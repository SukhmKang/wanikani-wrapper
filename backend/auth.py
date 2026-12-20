"""Single-owner Google sign-in. Only opaque session tokens cross the API boundary after login."""
import asyncio
import hashlib
import os
import re
import secrets
import sqlite3
import time
from collections import deque
from functools import partial
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from google.auth import exceptions
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2 import id_token
from pydantic import BaseModel, Field

SESSION_SECONDS = 30 * 86400
CHALLENGE_SECONDS = 600
router = APIRouter(prefix="/api/auth")


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


class Window:
    """One process, one account. Bound total work even behind a shared proxy."""
    def __init__(self, limit):
        self.limit = limit
        self.times = deque()

    def allow(self):
        now = time.monotonic()
        while self.times and self.times[0] <= now - 60:
            self.times.popleft()
        if len(self.times) >= self.limit:
            return False
        self.times.append(now)
        return True


class Auth:
    @classmethod
    def from_env(cls):
        origin = os.getenv("WK_ORIGIN", "")
        client = os.getenv("GOOGLE_CLIENT_ID", "")
        sub = os.getenv("GOOGLE_ALLOWED_SUB", "")
        email = os.getenv("GOOGLE_ALLOWED_EMAIL", "").lower()
        cache = os.getenv("WK_CACHE_PATH", "wk-cache.sqlite3")
        local = (os.getenv("WK_PRODUCTION") != "1"
                 and re.fullmatch(r"http://(localhost|127\.0\.0\.1):[0-9]+", origin))
        if not (
            (local or re.fullmatch(r"https://[a-zA-Z0-9.-]+(:[0-9]+)?", origin))
            and re.fullmatch(r"[\w-]+\.apps\.googleusercontent\.com", client, re.ASCII)
            and re.fullmatch(r"[!-~]{1,255}", sub)
            and re.fullmatch(r"[^@\s]+@[^@\s]+", email)
            and cache and cache != ":memory:" and os.getenv("WANIKANI_API_KEY")
        ):
            raise RuntimeError("Configure the Google client, owner, app origin, persistent state and WaniKani key")
        return cls(origin, client, sub, email, Path(cache).with_name("wk-sessions.sqlite3"))

    def __init__(self, origin, client, sub, email, path):
        self.origin, self.client, self.sub, self.email = origin, client, sub, email
        self.secure = origin.startswith("https://")
        prefix = "__Host-wk-" if self.secure else "wk-local-"
        self.session_cookie = prefix + "session"
        self.challenge_cookie = prefix + "nonce"
        self.cookie_flags = dict(path="/", httponly=True, secure=self.secure, samesite="lax")
        self.attempts = Window(60)
        self.logins = Window(10)
        self.challenges = Window(60)
        self.requests = Window(600)
        self.writes = Window(180)
        # Session and challenge lookups are scoped to the configured owner and deployment.
        self.scope = digest("\0".join([origin, client, sub, email]))
        self.db = sqlite3.connect(path, timeout=.5, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS challenges (token TEXT PRIMARY KEY, expires_at INTEGER);
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY, id TEXT UNIQUE, user_agent TEXT,
                created_at INTEGER, last_seen_at INTEGER, expires_at INTEGER
            );
        """)
        with self.db:
            for table in ("challenges", "sessions"):
                self.db.execute(f"DELETE FROM {table} WHERE expires_at <= ? OR token NOT LIKE ?",
                                (time.time(), self.scope + "%"))

    def key(self, token):
        return self.scope + digest(token or "")

    def challenge(self, request, response):
        # Reuse a pending challenge across tabs. An ID token alone cannot replace
        # the browser's HttpOnly random value, even if its nonce is known.
        now = int(time.time())
        cookie = request.cookies.get(self.challenge_cookie)
        if cookie and self.db.execute("SELECT 1 FROM challenges WHERE token=? AND expires_at>?",
                                      (self.key(cookie), now)).fetchone():
            return digest(cookie)
        cookie = secrets.token_urlsafe(32)
        with self.db:
            self.db.execute("DELETE FROM challenges WHERE expires_at<=?", (now,))
            self.db.execute("INSERT INTO challenges VALUES (?, ?)",
                            (self.key(cookie), now + CHALLENGE_SECONDS))
        response.set_cookie(self.challenge_cookie, cookie, max_age=CHALLENGE_SECONDS, **self.cookie_flags)
        return digest(cookie)

    def consume(self, cookie):
        with self.db:
            return bool(cookie and self.db.execute(
                "DELETE FROM challenges WHERE token=? AND expires_at>?",
                (self.key(cookie), time.time())).rowcount)

    async def verify(self, credential, nonce):
        try:
            claims = await asyncio.to_thread(
                id_token.verify_oauth2_token, credential, partial(GoogleRequest(), timeout=5), self.client)
        except exceptions.TransportError:
            raise HTTPException(503, "Google verification unavailable. Try again.") from None
        except (exceptions.GoogleAuthError, ValueError, TypeError, AttributeError, KeyError):
            raise HTTPException(401, "Invalid Google credential") from None
        if claims.get("nonce") != nonce or claims.get("azp", self.client) != self.client:
            raise HTTPException(401, "Invalid sign-in challenge")
        if (claims.get("sub") != self.sub or claims.get("email_verified") is not True
                or str(claims.get("email")).lower() != self.email):
            raise HTTPException(403, "This account does not have access")

    def find(self, token):
        if not token:
            return None
        now = int(time.time())
        row = self.db.execute("SELECT id, expires_at, last_seen_at FROM sessions WHERE token=? AND expires_at>?",
                              (self.key(token), now)).fetchone()
        if row and now - row["last_seen_at"] >= 60:
            with self.db:
                self.db.execute("UPDATE sessions SET last_seen_at=? WHERE id=?", (now, row["id"]))
        return row

    def create(self, user_agent):
        now = int(time.time())
        token = secrets.token_urlsafe(32)
        with self.db:
            self.db.execute("DELETE FROM sessions WHERE expires_at<=?", (now,))
            self.db.execute("INSERT INTO sessions VALUES (?,?,?,?,?,?)",
                            (self.key(token), secrets.token_urlsafe(16), user_agent[:256],
                             now, now, now + SESSION_SECONDS))
        return token, now + SESSION_SECONDS

    def revoke(self, session_id):
        with self.db:
            self.db.execute("DELETE FROM sessions WHERE id=? AND token LIKE ?", (session_id, self.scope + "%"))

    def guard(self, request):
        """Default-deny for all API paths, including future routes and direct VPS calls."""
        method, path = request.method, request.scope["path"]
        origin = request.headers.get("origin")
        write = method not in ("GET", "HEAD")
        if ((write or origin is not None) and origin != self.origin
                or request.headers.get("x-wk-request") != "1"
                or request.headers.get("sec-fetch-site", "same-origin") != "same-origin"):
            return JSONResponse({"detail": "Use the study app"}, 403)
        login = (method, path) == ("POST", "/api/auth/google")
        status = (method, path) == ("GET", "/api/auth/session")
        session = request.state.session = self.find(request.cookies.get(self.session_cookie))
        if not session and not (login or status):
            return JSONResponse({"detail": "Sign in required"}, 401)
        if login:
            limit = self.attempts
        elif not session:
            limit = self.challenges
        elif write:
            limit = self.writes
        else:
            limit = self.requests
        if not limit.allow():
            return JSONResponse({"detail": "Too many requests"}, 429, headers={"Retry-After": "60"})
        if write:
            maximum = 1_100_000 if path == "/api/transcribe" else (16_384 if login else 131_072)
            length = request.headers.get("content-length")
            if length and (len(length) > 10 or not length.isdecimal() or int(length) > maximum):
                return JSONResponse({"detail": "Request too large"}, 413)
        return None


class Login(BaseModel):
    credential: str = Field(min_length=1, max_length=8192)


class Revoke(BaseModel):
    id: str = Field(min_length=1, max_length=64)


@router.get("/session")
async def session(request: Request, response: Response):
    auth = request.app.state.auth
    current = request.state.session
    if current:
        return {"authenticated": True, "email": auth.email, "expires_at": current["expires_at"]}
    return {"authenticated": False, "client_id": auth.client, "nonce": auth.challenge(request, response)}


@router.post("/google")
async def google(body: Login, request: Request, response: Response):
    auth = request.app.state.auth
    cookie = request.cookies.get(auth.challenge_cookie)
    if not auth.consume(cookie):
        raise HTTPException(401, "Sign-in expired. Try again.")
    if not auth.logins.allow():
        raise HTTPException(429, "Too many sign-in attempts", headers={"Retry-After": "60"})
    await auth.verify(body.credential, digest(cookie))
    if request.state.session:
        auth.revoke(request.state.session["id"])
    token, expires = auth.create(request.headers.get("user-agent", "Browser"))
    response.delete_cookie(auth.challenge_cookie, **auth.cookie_flags)
    response.set_cookie(auth.session_cookie, token, max_age=SESSION_SECONDS, **auth.cookie_flags)
    return {"authenticated": True, "email": auth.email, "expires_at": expires}


@router.get("/sessions")
async def sessions(request: Request):
    auth = request.app.state.auth
    rows = auth.db.execute("""SELECT id, user_agent, created_at, last_seen_at, expires_at
        FROM sessions WHERE token LIKE ? AND expires_at>? ORDER BY last_seen_at DESC""",
        (auth.scope + "%", time.time()))
    return {"sessions": [dict(row, current=row["id"] == request.state.session["id"]) for row in rows]}


@router.post("/logout")
async def logout(request: Request, response: Response):
    auth = request.app.state.auth
    auth.revoke(request.state.session["id"])
    response.delete_cookie(auth.session_cookie, **auth.cookie_flags)
    return {"ok": True}


@router.post("/revoke")
async def revoke(body: Revoke, request: Request, response: Response):
    if body.id == request.state.session["id"]:
        return await logout(request, response)
    request.app.state.auth.revoke(body.id)
    return {"ok": True}
