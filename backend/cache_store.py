"""Expiring disposable cache. No passwords, API keys, notes or raw answers stored."""
import hashlib
import json
import logging
import os
import sqlite3
import time


def digest(data):
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


class Cache:
    def __init__(self, account):
        self.scope = digest(account)
        self.db = None
        try:
            self.db = sqlite3.connect(os.getenv("WK_CACHE_PATH", "wk-cache.sqlite3"),
                                      timeout=0.05, check_same_thread=False)
            self.db.execute("CREATE TABLE IF NOT EXISTS entries "
                            "(key TEXT PRIMARY KEY, value TEXT, expires INTEGER)")
            self.db.execute("DELETE FROM entries WHERE expires <= ?", (time.time(),))
            self.db.commit()
        except sqlite3.Error:
            self.db = None
            logging.warning("SQLite cache unavailable")

    def get(self, key):
        if self.db is None:
            return None
        try:
            row = self.db.execute("SELECT value FROM entries WHERE key=? AND expires>?",
                                  (self.scope + key, time.time())).fetchone()
            return json.loads(row[0]) if row else None
        except (sqlite3.Error, ValueError):
            return None

    def put(self, key, value, ttl):
        self.put_many({key: value}, ttl)

    def put_many(self, values, ttl):
        if self.db is None or not values:
            return
        now = time.time()
        try:
            with self.db:
                rows = [(self.scope + key, json.dumps(value, ensure_ascii=False), now + ttl)
                        for key, value in values.items()]
                self.db.executemany("INSERT OR REPLACE INTO entries VALUES (?, ?, ?)", rows)
                if self.db.total_changes % 500 < len(rows):
                    self.db.execute("DELETE FROM entries WHERE expires <= ?", (now,))
        except sqlite3.Error:
            logging.warning("Skipping cache write")

    def close(self):
        if self.db is not None:
            self.db.close()
            self.db = None
