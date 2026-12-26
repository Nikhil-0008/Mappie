# Cinematic landing page: notes for backend, serving and deployment

The landing page was added without changing `app.py`, routes, services, keys or
deployment. It works with the current server. The items below are for you.

## What changed in shared files

- `templates/index.html`: overlay markup, `data-theme="dark"` on `<html>`, the theme and
  cinematic stylesheets and scripts, and the official icon as favicon and header logo.
- `static/js/app.js`: a `window.mappieBridge` object at the end, plus small hooks so the
  drawn map, the CARTO fallback tiles and the MapLibre view follow the theme.
- `static/css/main.css`: not changed.
- `assets/cinematic/`: landing page code and media.
- `assets/theme/`: `theme.js`, `theme.css` and the generated `dark.css`.
- `tools/make_dark_theme.py`: development script, not used at runtime.

**When `main.css` changes,** run `python tools/make_dark_theme.py` and restart the server.
`assets/theme/dark.css` is generated from it, so do not edit that file by hand.

## Worth doing before a public deployment

1. **Content types.** `TYPES` in `app.py` has no entry for `.jpg`, `.png` or `.webp`, so
   they are sent as `text/plain`. Browsers still display them, but proxies and CDNs may
   not cache or compress them correctly. Add:
   ```python
   ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
   ```
2. **Stale files after an update.** `/` is `no-cache`, but assets are cached for 24 hours
   (`max-age=86400`). After a release, a returning browser can run yesterday's cinematic
   JavaScript against today's HTML. Either serve `.js` and `.css` under `/cinematic/`
   with `no-cache` (the ETag keeps revalidation cheap) or version the URLs. For now the
   theme and cinematic `.js` and `.css` URLs carry `?v=3`; raise that number everywhere
   (`templates/index.html` and the imports under `assets/cinematic/`) after changing them.
3. **Restart after editing assets.** `services/resources.py` packs `assets/` into memory
   once, so a running server never sees changes. This is also true of the existing files.
4. **Compression.** `vendor/three.bundle.min.js` is about 760 KB uncompressed. Gzip or
   Brotli at the reverse proxy reduces it a great deal. Images are already compressed.
5. **Range requests** are not supported. Nothing added here needs them.
6. **Content Security Policy.** None is set today. If you add one: the landing page has no
   inline scripts, and needs `img-src 'self' blob: data:` and `style-src` allowing the
   inline styles that GSAP writes.

## External services

The landing page uses no new service or key. It searches and plans through the code that
was already there (Photon, Valhalla/OSRM, Open-Meteo), plus the browser's own
geolocation. If they are unreachable the landing page still loads.

## Switches

- `/?cinematic=off` opens the planner directly.
- The full intro plays on every page load and back/forward visit; Skip is available.
- `window.mappieCinematic` (`skip`, `replay`, `seek`) exists for screenshots and tests.

## Phase 2 changes

- New: `assets/app/` (assistant, translation, vehicle markers, feedback form),
  `routes/feedback.py`, `tools/build_i18n.py`, `tools/feedback_apps_script.gs`.
- `app.py`: registers the feedback blueprint and applies the same-origin and no-store rules
  to `/feedback`.
- `routes/assistant.py`: new `POST /ask_assistant/chat`. It tries Sarvam `sarvam-105b`,
  then OpenRouter (`OPENROUTER_MODEL`, `meta-llama/llama-3.1-8b-instruct`, `openrouter/free`).
  **The configured `meta-llama/llama-3-8b-instruct` has been retired (HTTP 404)**; change
  `OPENROUTER_MODEL` so no request is wasted on it.

### Before putting this on a public address

- `/ask_assistant*`, `/voice/*`, `/traffic/*` and SMS spend paid credits and have no real
  authentication. The same-origin check does not stop a script outside a browser. The new
  24-per-minute limit on chat is per process and is not abuse protection. Add a login, a
  token or a gateway rate limit first.
- `config.py` holds live keys and there is no `.gitignore`. Move keys to environment
  variables and rotate any that have been shared.

### Google Sheets feedback setup (not yet connected)

1. Signed in as the account that should own the data, create a Google Sheet named
   `Mappie — User Feedback`.
2. Extensions > Apps Script. Paste `tools/feedback_apps_script.gs`.
3. Project Settings > Script properties: add `SECRET` with a long random value.
4. Deploy > New deployment > Web app. Execute as: **Me**. Who has access: **Anyone**.
   Approve the permission prompt.
5. Give the server `MAPPIE_FEEDBACK_URL` (the `/exec` address) and
   `MAPPIE_FEEDBACK_SECRET` (the same value) as environment variables. Restart.
6. Send one test message from the app and confirm exactly one row appears in the
   `Feedback Responses` tab.

On Windows, in the same PowerShell window that starts the app:

```powershell
$env:MAPPIE_FEEDBACK_URL    = "https://script.google.com/macros/s/.../exec"
$env:MAPPIE_FEEDBACK_SECRET = "the same value as the SECRET script property"
python app.py
```

The account that should own the data is mitragna.me@gmail.com. An address alone
grants nothing: that account has to create the sheet and deploy the script itself.

Until then the form keeps the rider's text and says the message was not sent.

### Translations

`assets/app/i18n-data.js` is machine translated (Sarvam). Have a native speaker check it.
After adding interface text, add the English to `tools/i18n_strings.json`, run
`python tools/build_i18n.py`, raise `?v=` and restart.

## Phase 2.1 changes

- Assets are now `?v=4`. New files: `assets/app/speed.js`, `assets/app/traffic.js`.
- `routes/traffic.py` (please review, it is your area):
  - calls TomTom itself so failures keep their meaning: 404 no road data there,
    503 key missing or refused, 429 quota, 502 anything else. Only the status is logged.
  - limits each address to 900 `/traffic/` requests a minute.
  - incidents now also ask for `iconCategory`, `magnitudeOfDelay` and `length`.
- Traffic costs TomTom quota: one screen is about 30-60 tiles, reloaded every two
  minutes while the layer is on. It is off until the rider switches it on.
- The same-origin check does not stop a script that fakes its headers. Before a public
  deployment put authentication or a gateway quota in front of `/traffic/`,
  `/ask_assistant`, `/voice/` and `/feedback`. The per-address limit also sees only the
  proxy's address behind a reverse proxy.
- Feedback now requires name and email (`routes/feedback.py`), and the Apps Script
  header row is `Full Name`, ..., `Message`, `App Version`. Deploy the current script.
