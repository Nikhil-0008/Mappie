"""GPX download."""
from __future__ import annotations

from io import BytesIO
from xml.etree import ElementTree as XML

from flask import Blueprint, abort, request, send_file

from services.validation import coordinate


bp = Blueprint("export", __name__)


@bp.post("/export.gpx")
def export():
    """Produce a GPX track locally. No track or location history is persisted."""
    content = request.get_json()
    if not isinstance(content, dict):
        abort(400)
    points = content.get("points")
    if not isinstance(points, list) or not 2 <= len(points) <= 150_000:
        abort(400)
    name = str(content.get("name", "Mappie route"))[:160]
    name = "".join(ch for ch in name if ch.isprintable())
    doc = XML.Element("gpx", version="1.1", creator="Mappie",
                      xmlns="http://www.topografix.com/GPX/1/1")
    track = XML.SubElement(doc, "trk")
    XML.SubElement(track, "name").text = name
    segment = XML.SubElement(track, "trkseg")
    for pt in points:
        if not (isinstance(pt, list) and len(pt) == 2
                and coordinate(pt[0], 90) and coordinate(pt[1], 180)):
            abort(400)
        XML.SubElement(segment, "trkpt", lat=f"{pt[0]:.6f}", lon=f"{pt[1]:.6f}")
    output = BytesIO(XML.tostring(doc, encoding="utf-8", xml_declaration=True))
    response = send_file(output, download_name="Mappie-route.gpx",
                         mimetype="application/gpx+xml", as_attachment=True)
    response.cache_control.no_store = True
    return response
