"""Build assets/app/i18n-data.js from tools/i18n_strings.json with the configured Sarvam key.

Run from the project folder:  python tools/build_i18n.py
Only interface strings are sent; the key is read server-side and never written out.
The output is machine translation: have a native speaker review it before release.
"""
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from config import setting  # noqa: E402

LANGUAGES = {"hi": "Hindi", "te": "Telugu", "ta": "Tamil", "kn": "Kannada",
             "ml": "Malayalam", "mr": "Marathi", "bn": "Bengali"}
OUT = ROOT / "assets" / "app" / "i18n-data.js"


def ask(language, batch):
    prompt = (
        f"Translate these navigation app interface strings from English to natural, short {language} "
        "in its own script. Keep every '#' and '{x}' placeholder. Keep 'Mappie', 'GPS', 'AQI', 'PM2.5', "
        "'SOS', 'km', 'SMS', 'GPX' and proper place names as they are. "
        "Reply with ONLY a JSON object mapping each number to its translation.\n"
        + json.dumps({str(i): s for i, s in enumerate(batch)}, ensure_ascii=False))
    body = {"model": "sarvam-105b", "messages": [{"role": "user", "content": prompt}],
            "max_tokens": 4000, "temperature": 0.1, "reasoning_effort": None}
    request = Request("https://api.sarvam.ai/v1/chat/completions", data=json.dumps(body).encode(),
                      headers={"api-subscription-key": setting("SARVAM_API_KEY"),
                               "Content-Type": "application/json"})
    for attempt in range(4):
        try:
            with urlopen(request, timeout=60) as response:
                text = json.loads(response.read())["choices"][0]["message"]["content"]
            found = json.loads(text[text.find("{"):text.rfind("}") + 1])
            return {s: found[str(i)].strip() for i, s in enumerate(batch)
                    if isinstance(found.get(str(i)), str)
                    and found[str(i)].count("#") == s.count("#")
                    and ("{x}" in found[str(i)]) == ("{x}" in s)}
        except HTTPError as error:
            time.sleep(8 * (attempt + 1) if error.code == 429 else 2)
        except Exception:
            time.sleep(2)
    return {}


def main():
    strings = json.loads((ROOT / "tools" / "i18n_strings.json").read_text(encoding="utf-8"))
    result = {}
    if OUT.exists():
        result = json.loads(OUT.read_text(encoding="utf-8").split("=", 1)[1])
    jobs = []
    for code in LANGUAGES:
        missing = [s for s in strings if s not in result.get(code, {})]
        jobs += [(code, missing[i:i + 30]) for i in range(0, len(missing), 30)]
    print("requests:", len(jobs), flush=True)
    with ThreadPoolExecutor(5) as pool:
        for (code, _), done in zip(jobs, pool.map(lambda j: ask(LANGUAGES[j[0]], j[1]), jobs)):
            result.setdefault(code, {}).update(done)
            OUT.write_text("window.MAPPIE_I18N=" + json.dumps(result, ensure_ascii=False, separators=(",", ":")),
                           encoding="utf-8")
    for code in LANGUAGES:
        print(code, f"{len(result.get(code, {}))}/{len(strings)}")


if __name__ == "__main__":
    main()
