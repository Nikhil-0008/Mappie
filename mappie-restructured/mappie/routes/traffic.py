"""Live traffic."""
from __future__ import annotations

import json
import logging
import time
from collections import defaultdict, deque
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from flask import Blueprint, Response, abort, jsonify, request

from config import setting
from services.validation import coordinate


bp = Blueprint("traffic", __name__)


log = logging.getLogger(__name__)
# One map view is some dozens of tiles; this stops a script draining the TomTom quota.
PER_MINUTE = 900
_recent: dict[str, deque] = defaultdict(deque)


@bp.before_request
def limit():
    now = time.monotonic()
    calls = _recent[request.remote_addr or "?"]
    while calls and now - calls[0] > 60:
        calls.popleft()
    if len(calls) >= PER_MINUTE:
        abort(429)
    calls.append(now)


def traffic_request(path, params, png=False):
    """Ask TomTom. Failures keep their meaning; the key never leaves the server."""
    key = setting("TOMTOM_API_KEY")
    if not key:
        abort(503)
    url = "https://api.tomtom.com/traffic/" + path
    try:
        with urlopen(Request(url + "?" + urlencode({**params, "key": key})), timeout=12) as upstream:
            data = upstream.read(3_000_001)
    except HTTPError as error:
        # The URL holds the key, so only the status is ever logged.
        log.warning("TomTom answered %s", error.code)
        # 400: no road data there. 401/403: the key was refused. 429: quota.
        abort({400: 404, 401: 503, 403: 503, 429: 429}.get(error.code, 502))
    except (OSError, HTTPException) as error:
        log.warning("TomTom request failed: %s", type(error).__name__)
        abort(502)
    if len(data) > 3_000_000:
        abort(502)
    if png:
        if not data.startswith(b"\x89PNG\r\n\x1a\n"):
            abort(502)
        response = Response(data, mimetype="image/png")
        response.cache_control.private = True
        response.cache_control.max_age = 60
        return response
    try:
        return json.loads(data)
    except ValueError:
        abort(502)


def numbers(name, bounds):
    try:
        values = [float(v) for v in request.args.get(name, "").split(",")]
    except ValueError:
        abort(400)
    if len(values) != len(bounds) or not all(
        coordinate(value, limit) for value, limit in zip(values, bounds)
    ):
        abort(400)
    return values


@bp.get("/traffic/speed")
def road_speed():
    latitude, longitude = numbers("point", [90, 180])
    res = traffic_request("services/4/flowSegmentData/absolute/14/json",
                                   {"point": f"{latitude},{longitude}", "unit": "KMPH"})
    if not isinstance(res, dict) or not isinstance(res.get("flowSegmentData"), dict):
        abort(502)
    return jsonify(flowSegmentData=res["flowSegmentData"])


@bp.get("/traffic/incidents")
def incidents():
    box = numbers("bbox", [180, 90, 180, 90])
    west, south, east, north = box
    if not (0 < east - west < .61 and 0 < north - south < .61):
        abort(400)
    fields = ("{incidents{type,geometry{type,coordinates},"
              "properties{iconCategory,magnitudeOfDelay,events{description},from,to,delay,length}}}")
    res = traffic_request("services/5/incidentDetails", {
        "bbox": ",".join(map(str, box)), "fields": fields, "language": "en-GB",
        "timeValidityFilter": "present"
    })
    if not isinstance(res, dict) or not isinstance(res.get("incidents"), list):
        abort(502)
    return jsonify(incidents=res["incidents"])


@bp.get("/traffic/tiles/<int:zoom>/<int:x>/<int:y>.png")
def traffic_tile(zoom, x, y):
    if not (6 <= zoom <= 18 and 0 <= x < 2**zoom and 0 <= y < 2**zoom):
        abort(400)
    return traffic_request(f"map/4/tile/flow/relative0/{zoom}/{x}/{y}.png", {}, png=True)
