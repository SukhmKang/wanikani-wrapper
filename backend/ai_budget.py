"""Server-wide UTC daily quotas. Reserve before dispatch, even on a timeout."""
import logging
import math
import os
import sqlite3
import time
from pathlib import Path
from threading import Lock

log = logging.getLogger(__name__)
MICROS_PER_DOLLAR = 1_000_000
MICROS_PER_CENT = MICROS_PER_DOLLAR // 100


class BudgetExhausted(Exception):
    pass


class AIBudget:
    def __init__(self):
        self.limits = {
            "grading": int(os.getenv("WK_DAILY_GRADING_CALLS", "500")),
            "voice": int(os.getenv("WK_DAILY_VOICE_CALLS", "50")),
            "openrouter": int(os.getenv("WK_DAILY_OPENROUTER_CENTS", "100")) * MICROS_PER_CENT,
        }
        if any(not 0 <= limit < 2**63 for limit in self.limits.values()):
            raise ValueError("Invalid daily AI quota")

        # Never tie the budget to a session, a provider key or disposable cache entries.
        cache = os.getenv("WK_CACHE_PATH", "wk-cache.sqlite3")
        path = ":memory:" if cache == ":memory:" else Path(cache).with_name("wk-ai-budget.sqlite3")
        self.lock = Lock()
        self.db = None
        try:
            self.db = sqlite3.connect(path, timeout=0.05, check_same_thread=False)
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.execute("""CREATE TABLE IF NOT EXISTS usage (
                day INTEGER, bucket TEXT, used INTEGER NOT NULL CHECK(used >= 0),
                PRIMARY KEY (day, bucket))""")
        except sqlite3.Error:
            self.close()
            log.error("AI budget unavailable. Paid requests disabled.")

    def close(self):
        if self.db is not None:
            self.db.close()
            self.db = None

    def _reserve(self, charges):
        if self.db is None:
            raise BudgetExhausted
        day = int(time.time() // 86400)
        try:
            # One transaction for both the call count and the OpenRouter hold.
            with self.lock, self.db:
                for bucket, amount in charges:
                    limit = self.limits[bucket]
                    if amount > limit or self.db.execute("""
                        INSERT INTO usage VALUES (?, ?, ?)
                        ON CONFLICT(day, bucket) DO UPDATE SET used = used + excluded.used
                        WHERE used + excluded.used <= ?
                    """, (day, bucket, amount, limit)).rowcount != 1:
                        raise BudgetExhausted
        except sqlite3.Error as exc:
            raise BudgetExhausted from exc
        return day

    def reserve_voice(self):
        try:
            self._reserve([("voice", 1)])
            return True
        except BudgetExhausted:
            return False

    def reserve_grade(self, *, openrouter):
        charges = [("grading", 1)]
        if openrouter:
            charges.append(("openrouter", MICROS_PER_CENT))
        return self._reserve(charges)

    def report_cost(self, day, usd):
        # Missing cost, timeout or cancellation keeps the one-cent hold. The
        # provider reports usage after billing, so a call can exceed its hold.
        if type(usd) not in (float, int) or not 0 <= usd < math.inf:
            return
        limit = self.limits["openrouter"]
        micros = limit if usd >= limit / MICROS_PER_DOLLAR else math.ceil(usd * MICROS_PER_DOLLAR)
        try:
            with self.lock, self.db:
                self.db.execute("""UPDATE usage SET used = used + ?
                    WHERE day = ? AND bucket = 'openrouter'""",
                    (micros - MICROS_PER_CENT, day))
        except sqlite3.Error:
            log.warning("Could not reconcile OpenRouter charge. Keeping reservation.")
