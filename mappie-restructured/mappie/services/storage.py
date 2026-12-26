"""SQLite store for temporary signals."""
from __future__ import annotations

import sqlite3
import time

from config import database_path


def clock():
    return int(time.time() * 1000)


def open_store():
    db = sqlite3.connect(database_path(), timeout=4)
    db.execute("""CREATE TABLE IF NOT EXISTS signals (
        id TEXT PRIMARY KEY, room TEXT, owner TEXT, body TEXT, expires INTEGER)""")
    db.execute("DELETE FROM signals WHERE expires <= ?", (clock(),))
    db.commit()
    return db
