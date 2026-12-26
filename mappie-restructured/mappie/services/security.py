"""Caller identity."""
from __future__ import annotations

import secrets

from flask import abort, request

from config import setting, split_setting


def owner():
    # An authenticated proxy must overwrite both headers. No proxy means
    # loopback-only use, with no responder publishing privileges.
    secret = setting("MAPPIE_PROXY_TOKEN")
    if not secret:
        if request.remote_addr not in ("127.0.0.1", "::1"):
            abort(403)
        return "local", False
    token = request.headers.get("X-Mappie-Proxy", "")
    uid = request.headers.get("X-Mappie-User", "")
    if not secrets.compare_digest(token.encode(), secret.encode()) or not uid:
        abort(403)
    return uid, uid in split_setting("MAPPIE_VERIFIED_DRIVERS")
