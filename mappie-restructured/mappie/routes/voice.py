"""Speech recognition and synthesis."""
from __future__ import annotations

import json
import secrets
from http.client import HTTPException
from io import BytesIO
from urllib.request import Request, urlopen

from flask import Blueprint, Response, abort, jsonify, request

from config import setting
from services.providers import read_provider


bp = Blueprint("voice", __name__)


SPEECH_LANGUAGES = {"en-IN", "hi-IN", "te-IN", "ta-IN", "ml-IN", "kn-IN", "mr-IN", "bn-IN"}


AUDIO_FORMATS = {"audio/mp4": "mp4", "audio/ogg": "ogg", "audio/webm": "webm",
                 "audio/mpeg": "mp3", "audio/wav": "wav"}


def speech_request(operation, payload, content_type):
    key = setting("SARVAM_API_KEY")
    if not key:
        abort(503)
    return Request("https://api.sarvam.ai/" + operation, data=payload,
                   headers={"api-subscription-key": key, "Content-Type": content_type})


@bp.post("/voice/listen")
def transcribe_question():
    if not setting("SARVAM_API_KEY"):
        abort(503)
    if (request.content_length or 0) > 3_100_000:
        abort(413)
    language = request.form.get("language")
    clip = request.files.get("file")
    if language not in SPEECH_LANGUAGES | {"unknown"} or not clip:
        abort(400)
    ext = AUDIO_FORMATS.get(clip.mimetype)
    if not ext:
        abort(415)
    audio = clip.stream.read(3_000_001)
    if not 0 < len(audio) <= 3_000_000:
        abort(400)
    # Generate the form from a fixed field list. Client paths and headers
    # are never copied. No recording is saved by the application.
    boundary = secrets.token_hex(24)
    body = BytesIO()
    for name, value in (("model", "saaras:v4"), ("mode", "codemix"),
                        ("language_code", language)):
        body.write((f'--{boundary}\r\nContent-Disposition: form-data; '
                    f'name="{name}"\r\n\r\n{value}\r\n').encode())
    body.write((f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
                f'filename="voice.{ext}"\r\nContent-Type: {clip.mimetype}\r\n\r\n').encode())
    body.write(audio)
    body.write(f"\r\n--{boundary}--\r\n".encode())
    upstream = speech_request("speech-to-text", body.getvalue(),
                              "multipart/form-data; boundary=" + boundary)
    data = read_provider(upstream, timeout=17)
    if not isinstance(data, dict) or not isinstance(data.get("transcript"), str):
        abort(502)
    return jsonify(transcript=data["transcript"])


@bp.post("/voice/speak")
def speak_prompt():
    if not setting("SARVAM_API_KEY"):
        abort(503)
    data = request.get_json()
    if not isinstance(data, dict):
        abort(400)
    language, text = data.get("language"), data.get("text")
    if not isinstance(language, str) or language not in SPEECH_LANGUAGES:
        abort(400)
    if not isinstance(text, str) or not text.strip() or len(text) > 1200:
        abort(400)
    body = dict(text=text, language_code=language, model="bulbul:v3",
                speaker="shubh", output_audio_codec="mp3")
    req = speech_request("text-to-speech/stream", json.dumps(body).encode(), "application/json")
    try:
        with urlopen(req, timeout=6) as response:
            if not response.headers.get("Content-Type", "").lower().startswith("audio/"):
                abort(502)
            audio = response.read(3_000_001)
    except (OSError, ValueError, HTTPException):
        abort(502)
    if not 0 < len(audio) <= 3_000_000:
        abort(502)
    return Response(audio, mimetype="audio/mpeg")
