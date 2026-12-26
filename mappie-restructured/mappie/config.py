
from __future__ import annotations

import os
from pathlib import Path
BACKEND = {
    "TOMTOM_API_KEY": " ",             # Live speed, traffic tiles and incidents
    "OPENROUTER_API_KEY": "",         # Optional online answers
    "OPENROUTER_MODEL": "",
    "SARVAM_API_KEY": "",             # Optional speech recognition and synthesis
    "MAPPIE_SMS_NUMBER": " ",          # Inbound number with international prefix
    "TWILIO_AUTH_TOKEN": "",          # Used to validate incoming SMS requests
    "MAPPIE_SMS_URL": "",             # Exact public https URL ending in /sms
    "MAPPIE_PROXY_TOKEN": "",         # Shared only with your authenticated proxy
    "MAPPIE_VERIFIED_DRIVERS": "",    # Individually verified proxy IDs, comma separated
    "MAPPIE_TRUSTED_HOSTS": "",       # Optional extra public hosts, no scheme
    "MAPPIE_DB": "",                  # Defaults to ~/.mappie/rides.sqlite3
}


def setting(name):
    return os.environ.get(name, BACKEND[name]).strip()


def split_setting(name):
    return [s.strip() for s in setting(name).split(",") if s.strip()]


def database_path():
    configured = setting("MAPPIE_DB")
    if configured:
        return configured
    directory = Path.home() / ".mappie"
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    return str(directory / "rides.sqlite3")
