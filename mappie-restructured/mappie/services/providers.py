"""Outside service requests."""
from __future__ import annotations

import json
from http.client import HTTPException
from urllib.request import urlopen

from flask import Response, abort


def read_provider(req, *, png=False, timeout=12):
    try:
        with urlopen(req, timeout=timeout) as upstream:
            data = upstream.read(3_000_001)
        if len(data) > 3_000_000:
            abort(502)
        if png:
            if not data.startswith(b"\x89PNG\r\n\x1a\n"):
                abort(502)
            response = Response(data, mimetype="image/png")
            response.cache_control.private = True
            response.cache_control.max_age = 60
            return response
        return json.loads(data)
    except (OSError, ValueError, HTTPException):
        abort(502, "The service did not return usable data.")
