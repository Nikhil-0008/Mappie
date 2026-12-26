"""Rider feedback, forwarded to a Google Sheet through an Apps Script web app."""
from __future__ import annotations

import json
import logging
import os
import re
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from http.client import HTTPException
from urllib.request import Request, urlopen

from flask import Blueprint, jsonify, request

from config import BACKEND


bp = Blueprint("feedback", __name__)
log = logging.getLogger(__name__)

APP_VERSION = "2.0"
CATEGORIES = ("Navigation", "GPS and location", "Eco Maps", "Normal Maps", "Voice assistant",
              "User interface", "Bug report", "Feature suggestion", "Other")
_recent: dict[str, deque] = defaultdict(deque)
_delivered: deque = deque(maxlen=500)
LIMITS = {"name": (2, 80), "email": (6, 160), "message": (10, 2000)}
EMAIL = re.compile(r"[^@\s]{1,64}@[^@\s.]+(\.[^@\s.]+)*\.[A-Za-z]{2,}")


def _option(name):
    return (os.environ.get(name) or BACKEND.get(name, "") or "").strip()


def _clean(value):
    return re.sub(r"[\x00-\x08\x0b-\x1f\x7f]", "", value or "").strip()


def _problems(fields, rating):
    """What is wrong with each field, in words the rider can act on."""
    found = {}
    name, email, message = fields["name"], fields["email"], fields["message"]
    low, high = LIMITS["name"]
    if not low <= len(name) <= high or not any(c.isalpha() for c in name):
        found["name"] = "Enter your full name."
    if len(email) > LIMITS["email"][1] or not EMAIL.fullmatch(email):
        found["email"] = "Enter a valid email address."
    if fields["category"] not in CATEGORIES:
        found["category"] = "Choose a category."
    if type(rating) is not int or not 1 <= rating <= 5:
        found["rating"] = "Choose a rating from 1 to 5."
    low, high = LIMITS["message"]
    # Ten characters with some real variety, so "aaaaaaaaaa" or "!!!!!!!!!!" does not pass.
    if (not low <= len(message) <= high or sum(c.isalpha() for c in message) < 3
            or len(set("".join(message.lower().split()))) < 4):
        found["message"] = "Write a message of 10 to 2000 characters."
    return found


def _plain(value):
    """Text that a spreadsheet will not read as a formula."""
    text = _clean(value)
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t") else text


def _fail(message, status, **more):
    return jsonify(ok=False, error=message, **more), status


@bp.post("/feedback")
def send_feedback():
    if request.content_length is None or request.content_length > 12000:
        return _fail("That message is too long.", 413)
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return _fail("Invalid request.", 400)
    fields = {k: _clean(body.get(k)) if isinstance(body.get(k), str) else ""
              for k in ("id", "name", "email", "category", "message")}
    rating = body.get("rating")
    if not re.fullmatch(r"[A-Za-z0-9-]{8,64}", fields["id"]):
        return _fail("Invalid request.", 400)
    problems = _problems(fields, rating)
    if problems:
        return _fail(next(iter(problems.values())), 400, fields=problems)
    if fields["id"] in _delivered:
        return jsonify(ok=True, duplicate=True)

    url = _option("MAPPIE_FEEDBACK_URL")
    if not url.startswith("https://script.google.com/"):
        return _fail("Feedback delivery is not set up yet. Your message was not sent.", 503)

    now = time.monotonic()
    calls = _recent[request.remote_addr or "?"]
    while calls and now - calls[0] > 60:
        calls.popleft()
    if len(calls) >= 5:
        return _fail("Too many messages. Wait a minute and try again.", 429)
    calls.append(now)

    row = {
        "secret": _option("MAPPIE_FEEDBACK_SECRET"),
        "id": fields["id"],
        "timestamp": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "name": _plain(fields["name"]),
        "email": _plain(fields["email"]),
        "category": fields["category"],
        "rating": rating,
        "message": _plain(fields["message"]),
        "version": APP_VERSION,
    }
    upstream = Request(url, data=json.dumps(row).encode(),
                       headers={"Content-Type": "application/json"})
    try:
        with urlopen(upstream, timeout=20) as response:
            result = json.loads(response.read(20000))
        if result.get("ok") is not True:
            raise ValueError("rejected")
    except (OSError, ValueError, AttributeError, HTTPException) as error:
        log.warning("feedback delivery failed: %s", type(error).__name__)
        return _fail("The feedback sheet did not confirm. Please try again.", 502)
    _delivered.append(fields["id"])
    return jsonify(ok=True)
