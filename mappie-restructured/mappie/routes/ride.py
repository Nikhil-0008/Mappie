"""Temporary reports, group trips and verified emergency broadcasts."""
from __future__ import annotations

import json
import math
import re
import secrets
from contextlib import closing

from flask import Blueprint, abort, jsonify, request

from config import setting
from services.security import owner
from services.storage import clock, open_store
from services.validation import number, point


bp = Blueprint("ride", __name__)

EVENTS = {"water", "festival", "market", "rally", "block", "procession",
          "pothole", "dark", "lit", "busy"}


@bp.post("/ride")
def signals():
    uid, verified = owner()
    a = request.get_json()
    if not isinstance(a, dict) or (request.content_length or 0) > 3500:
        abort(400)
    action = a.get("action")
    now = clock()
    if action == "config":
        return jsonify(driver=verified, sms=setting("MAPPIE_SMS_NUMBER"))
    pt = a.get("pt")
    with closing(open_store()) as db, db:
        def put(key, room, data, ttl):
            db.execute("INSERT OR REPLACE INTO signals VALUES(?,?,?,?,?)",
                       (key, room, uid, json.dumps(data), ttl))

        def listed(room):
            rows = db.execute("""SELECT id, owner, body FROM signals
                WHERE room=? AND expires>? ORDER BY expires DESC LIMIT 300""", (room, now))
            for key, writer, body in rows:
                yield dict(json.loads(body), id=key, mine=writer == uid)

        if action == "reports":
            return jsonify(items=list(listed("events")))
        if action == "report":
            start, end = a.get("start"), a.get("end")
            if not (point(pt) and isinstance(a.get("type"), str) and a["type"] in EVENTS
                    and number(start) and number(end) and now - 120000 < start <= now + 86400000
                    and max(now, start) < end <= start + 86400000):
                abort(400)
            if sum(v["mine"] for v in listed("events")) >= 24:
                abort(429)
            key = secrets.token_hex(16)
            put(key, "events", dict(pt=pt, type=a["type"], start=start, end=end), end)
            return jsonify(id=key)
        if action == "remove":
            db.execute("DELETE FROM signals WHERE id=? AND room='events' AND owner=?",
                       (str(a.get("id")), uid))
            return jsonify(ok=True)
        if action in ("group", "leave"):
            if not all(re.fullmatch("[a-f0-9]{32}", str(a.get(k))) for k in ("code", "session")):
                abort(400)
            room = "trip:" + str(a["code"])
            key = room + ":" + uid + ":" + str(a["session"])
            if action == "leave":
                db.execute("DELETE FROM signals WHERE owner=? AND id=?", (uid, key))
                return jsonify(ok=True)
            alias = a.get("alias")
            if not (point(pt) and isinstance(alias, str) and alias.strip() and len(alias) <= 25):
                abort(400)
            put(key, room, dict(alias=alias, pt=pt, time=now), now + 45000)
            return jsonify(people=[dict(self=p["id"] == key, alias=p["alias"],
                                        pt=p["pt"], time=p["time"]) for p in listed(room)])
        if action in ("broadcast", "resolve"):
            if not verified:
                abort(403)
            if action == "resolve":
                db.execute("DELETE FROM signals WHERE room='responders' AND owner=?", (uid,))
            else:
                side, heading = a.get("side"), a.get("heading")
                if not (point(pt) and side in ("left", "right", "clear")
                        and number(heading) and 0 <= heading < 360):
                    abort(400)
                put("driver:" + uid, "responders", dict(pt=pt, heading=heading,
                                                         side=side), now + 15000)
            return jsonify(ok=True)
        if action == "listen" and point(pt):
            sides = []
            for p in listed("responders"):
                lat, lon = p["pt"]
                dx = 111195 * math.cos(math.radians(lat)) * (pt[1] - lon)
                dy = 111195 * (pt[0] - lat)
                if (not p["mine"] and math.hypot(dx, dy) < 900 and
                        math.cos(math.atan2(dx, dy) - math.radians(p["heading"])) > .8):
                    sides.append(p["side"])
            return jsonify(side=sides[0] if len(sides) == 1 else "clear" if sides else None)
    abort(400)
