"""Mappie. Single-file Flask route planner. Python 3.10 or newer.

    python -m pip install "Flask>=3.1,<4"
    python app.py --self-test
    python app.py

Open http://127.0.0.1:5000 on this computer. To change the port, use --port 5050.
Install "twilio>=9,<10" as well if you enable the signed SMS receiver.

File map (use Find to jump to a section)
    1. Backend configuration and embedded resources
    2. Temporary reports, group trips and verified emergency broadcasts
    3. Signed SMS directions
    4. Flask pages, local GPX downloads and optional service adapters
    5. Startup tests and launcher
    6. Editable HTML and CSS
    7. Editable browser JavaScript
    8. Embedded resource archive (libraries, licenses, fonts, tiles and samples)

No companion files, frontend build tools or resource downloads are needed to start.
For external use, deploy behind an authenticated HTTPS server. Do not enable debug.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

try:
    from flask import Flask, Response, abort, jsonify, request
except ImportError:
    raise SystemExit('Install Flask first with python -m pip install "Flask>=3.1,<4"')

from config import setting, split_setting
from routes import assistant, export, feedback, ride, sms, traffic, voice
from services.resources import resources_zip
from services.security import owner

BASE_DIR = Path(__file__).resolve().parent
PLANNER_HTML = (BASE_DIR / "templates" / "index.html").read_text(encoding="utf-8")
PLANNER_CSS = (BASE_DIR / "static" / "css" / "main.css").read_text(encoding="utf-8")
PLANNER_JS = (BASE_DIR / "static" / "js" / "app.js").read_text(encoding="utf-8")


app = Flask(__name__, static_folder=None)
for module in (ride, sms, export, traffic, assistant, voice, feedback):
    app.register_blueprint(module.bp)
app.config["MAX_CONTENT_LENGTH"] = 8 * 1024 * 1024
app.config["TRUSTED_HOSTS"] = ["localhost", "127.0.0.1", "[::1]"]
app.config["TRUSTED_HOSTS"] += split_setting("MAPPIE_TRUSTED_HOSTS")
TYPES = {
    ".pbf": "application/x-protobuf",
    ".js": "text/javascript",
    ".svg": "image/svg+xml",
    ".ttf": "font/ttf",
    ".css": "text/css",
    ".json": "application/json",
}


@app.after_request
def headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Permissions-Policy"] = "geolocation=(self), microphone=(self)"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if request.path.startswith(("/voice/", "/services", "/ride", "/ask_assistant", "/sms", "/feedback")):
        response.cache_control.no_store = True
    return response


@app.get("/")
def planner():
    return Response(PLANNER_HTML, mimetype="text/html", headers={"Cache-Control": "no-cache"})


@app.get("/planner.css")
def style():
    return Response(PLANNER_CSS, mimetype="text/css", headers={"Cache-Control": "no-cache"})


@app.get("/planner.js")
def code():
    return Response(PLANNER_JS, mimetype="text/javascript", headers={"Cache-Control": "no-cache"})


@app.get("/<path:asset>")
def resources(asset):
    # Only names inside our packaged resource archive may be served.
    with resources_zip() as data:
        try:
            info = data.getinfo(asset)
        except KeyError:
            abort(404)
        if info.is_dir():
            abort(404)
        body = data.read(info)
    content_type = TYPES.get(Path(asset).suffix, "text/plain")
    result = Response(body, content_type=content_type)
    result.cache_control.max_age = 86400
    result.set_etag(f"{info.CRC:x}-{info.file_size}")
    return result.make_conditional(request)


# Optional credentials stay on the server. Only these provider operations are
# available, and provider failures never include credential-bearing URLs.
@app.before_request
def local_connections_only():
    if request.path.startswith(("/traffic/", "/ask_assistant", "/services", "/ride", "/voice/", "/feedback")):
        if setting("MAPPIE_PROXY_TOKEN") and request.path != "/ride":
            owner()
        if request.headers.get("Sec-Fetch-Site") not in (None, "same-origin"):
            abort(403)
        origin = request.headers.get("Origin")
        if origin and origin != request.host_url.rstrip("/"):
            abort(403)


@app.get("/services")
def service_status():
    return jsonify(traffic=bool(setting("TOMTOM_API_KEY")),
                   ai=bool(setting("OPENROUTER_API_KEY")),
                   speech=bool(setting("SARVAM_API_KEY")))


# ============================ 5. Startup tests and launcher ============================
def self_test():
    """Exercise local features only. Does not send messages or call outside services."""
    failures = []
    def check(ok, name):
        if not ok:
            failures.append(name)

    with resources_zip() as package:
        check(package.testzip() is None, "embedded resource integrity")
        examples = json.loads(package.read("data/sample.json"))
        check(len(examples) == 8 and len(examples["auto0"]) >= 2, "example trips")
        check(len(json.loads(package.read("data/voice.json"))) == 8, "voice languages")
        check(len(json.loads(package.read("data/states.json"))) == 36, "state outlines")
        count = len(package.namelist())
    client = app.test_client()
    check(b'Mappie' in client.get("/").data, "planner page")
    check(b'data-path' in client.get("/planner.js").data, "browser code")
    check(client.get("/vendor/leaflet.js").status_code == 200, "map library")
    check(client.get("/app.py").status_code == 404, "source privacy")
    check(client.get("/../rides.sqlite3").status_code == 404, "database privacy")
    check(client.get("/services", headers={"Sec-Fetch-Site":"cross-site"}).status_code == 403,
          "same-origin check")
    status = client.get("/services").get_json()
    check(set(status) == {"ai", "speech", "traffic"} and all(type(x) is bool for x in status.values()),
          "boolean availability flags only")
    result = client.post("/export.gpx", json={"points":[[17.41963,78.4485],[17.43483,78.5013]]})
    check(result.status_code == 200 and result.data.count(b'<trkpt') == 2, "GPX output")
    check(client.post("/export.gpx", json={"points":[[170,0],[0,0]]}).status_code == 400,
          "reject invalid coordinates")
    if failures:
        raise SystemExit("Checks failed: " + ", ".join(failures))
    print(f"All local checks passed. {count} embedded resources verified.")


def main():
    parser = argparse.ArgumentParser(description="Run Mappie on this computer")
    parser.add_argument("--self-test", action="store_true", help="Check the app without a network")
    parser.add_argument("--port", type=int, default=5000, help="Local port, default 5000")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    if not 1 <= args.port <= 65535:
        parser.error("Choose a port from 1 to 65535")
    print(f"Open http://127.0.0.1:{args.port}/ in your browser.")
    app.run(host="127.0.0.1", port=args.port, debug=False, use_reloader=False, threaded=True)


if __name__ == "__main__":
    main()
