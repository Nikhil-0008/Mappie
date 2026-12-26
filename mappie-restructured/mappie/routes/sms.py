"""Signed SMS directions."""
from __future__ import annotations

import json
import re
import secrets
from contextlib import closing
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from flask import Blueprint, Response, abort, request

from config import setting
from services.resources import resources_zip
from services.storage import clock, open_store
from services.validation import point


bp = Blueprint("sms", __name__)


def remote(url, params):
    req = Request(url + "?" + urlencode(params), headers={"User-Agent": "Mappie/3"})
    with urlopen(req, timeout=4) as upstream:
        return json.loads(upstream.read(2000000))


def resolve(text):
    if re.fullmatch(r"[-.0-9]+,\s*[-.0-9]+", text):
        lat, lon = map(float, text.split(","))
    else:
        data = remote("https://photon.komoot.io/api/", {"q": text, "limit": 1})
        lon, lat = data["features"][0]["geometry"]["coordinates"][:2]
    if not point([lat, lon]):
        raise ValueError()
    return dict(lat=lat, lon=lon)


def directions_sms(lang, src, dst):
    with resources_zip() as data:
        words = json.loads(data.read("data/voice.json"))[lang]
    params = dict(costing="auto", locations=[resolve(src), resolve(dst)],
                  units="kilometers", language="en-US")
    result = remote("https://valhalla1.openstreetmap.de/route", {"json": json.dumps(params)})
    steps = result["trip"]["legs"][0]["maneuvers"]
    lines = []
    for i, step in enumerate(steps, 1):
        t = step["type"]
        key = {1: 0, 2: 0, 3: 0, 4: 17, 5: 35, 6: 34, 7: 1, 8: 1, 9: 5,
               10: 3, 11: 7, 12: 8, 13: 8, 14: 6, 15: 2, 16: 4, 17: 36,
               18: 5, 19: 4, 20: 14, 21: 14, 22: 1, 23: 10, 24: 9,
               25: 13, 26: 11, 27: 12, 28: 16}.get(t)
        phrase = words[key] if key is not None else step["instruction"]
        if t in (20, 21):
            phrase += " " + words[10 if t == 20 else 9]
        if t == 26 and step.get("roundabout_exit_count"):
            phrase += f' {words[18]} {step["roundabout_exit_count"]}'
        if key is not None:
            phrase += " " + (step.get("street_names") or [""])[0]
        distance = float(step.get("length", 0))
        suffix = f" {round(distance * 1000)}m" if distance > 0 else ""
        lines.append(f"{i}. {phrase.strip()}{suffix}")
    if not lines:
        raise ValueError()
    return lines


def sms_page(lines, code):
    page = []
    while lines and (not page or len("\n".join(page + [lines[0]])) < 245):
        page.append(lines.pop(0)[:350])
    if lines:
        page.append("NEXT " + code)
    return "\n".join(page)


@bp.post("/sms")
def sms():
    """Return TwiML to a verified gateway, without unsolicited outbound sends."""
    token = setting("TWILIO_AUTH_TOKEN")
    url = setting("MAPPIE_SMS_URL")
    if not token or not url or not url.startswith("https://"):
        abort(503)
    try:
        from twilio.request_validator import RequestValidator
        from twilio.twiml.messaging_response import MessagingResponse
    except ImportError:
        abort(503)
    signature = request.headers.get("X-Twilio-Signature", "")
    if not signature or not RequestValidator(token).validate(url, request.form, signature):
        abort(403)
    sender = request.form.get("From", "")
    if not sender:
        abort(400)
    body = request.form.get("Body", "").strip()
    new = re.fullmatch(r"MAP\s+(en|te|hi|kn|ml|bn|mr|ta)\s+([^>]{1,110})>([^>]{1,110})", body, re.I)
    more = re.fullmatch(r"NEXT\s+([A-F0-9]{8})", body, re.I)
    output = "MAP TE Hyderabad > Secunderabad. Languages EN TE HI TA KN ML MR BN."
    if new or more:
        code = secrets.token_hex(4).upper() if new else more.group(1).upper()
        lines = []
        if new:
            try:
                lines = directions_sms(new.group(1).lower(), new.group(2).strip(), new.group(3).strip())
            except (KeyError, IndexError, OSError, TypeError, ValueError):
                output = "No route. Try full place names with city or lat,lon."
        with closing(open_store()) as db, db:
            key = "sms:" + code
            if more:
                result = db.execute("SELECT body FROM signals WHERE id=? AND owner=?",
                                    (key, sender)).fetchone()
                lines = json.loads(result[0]) if result else []
                output = "Code expired. Request a new route."
            if lines:
                output = sms_page(lines, code)
                db.execute("DELETE FROM signals WHERE id=? AND owner=?", (key, sender))
                if lines:
                    db.execute("INSERT INTO signals VALUES(?,?,?,?,?)",
                               (key, "sms", sender, json.dumps(lines), clock() + 900000))
    response = MessagingResponse()
    response.message(output)
    return Response(str(response), mimetype="application/xml")
