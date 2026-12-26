# Mappie

A route planner built with Python and Flask, with a 3D intro that leads from space down to the map.

![Earth view](mappie-restructured/screenshots/desktop-07-earth.jpg)

## About the project

Mappie is a navigation web app aimed at riders in India. Besides the quickest route, it offers an **Eco Maps** choice that favours less travel near major roads, even if the trip takes somewhat longer.

It supports 8 languages for speech and assistant replies: English, Telugu, Hindi, Tamil, Kannada, Malayalam, Marathi and Bengali.

## How it works

The browser does most of the work. It calls public map services directly for search, routing and weather. The Flask server serves the app and its bundled assets, keeps API keys private, and handles the features that need a server.

```
Browser ──► Photon (search), Valhalla / OSRM (routes),
   │        Open-Meteo (weather, air), Overpass (places), map tile servers
   ▼
Flask server ──► TomTom, Sarvam, OpenRouter, Google Sheets
   │       ◄──── Twilio (incoming SMS)
   ▼
SQLite (temporary reports, group positions, SMS pages)
```

### Planning a route

1. You choose a start and destination by searching, tapping the map or using your location.
2. The browser asks Valhalla for the route and up to two alternatives. If that fails, it tries OSRM for car, bicycle and walking. Scooter routes have no fallback.
3. It samples each route and measures how many kilometres lie within 34 m of a motorway, trunk road or primary road.
4. It fetches PM2.5 and air quality forecasts at points along each route.
5. **Normal** is the fastest route. **Eco** is the lowest-scoring route among those within the allowed extra time (40% by default). The score combines travel time, distance near major roads and PM2.5. Eco and Normal can be the same route.

If road or air data is unavailable, that part is left out of the score. Rider preferences (air, heat, night, comfort), reported closures and remembered places to avoid can also change the choice. Distance near major roads is an estimate of traffic exposure, not a pollution measurement.

### Server features

| Route | What it does |
|---|---|
| `/traffic/...` | Fetches road speed, incidents and traffic tiles from TomTom, so the key stays on the server |
| `/ask_assistant/chat` | Tries Sarvam first, then OpenRouter. The reply can request an app action, such as finding places or checking traffic |
| `/voice/listen`, `/voice/speak` | Speech to text and text to speech through Sarvam. The app does not save recordings |
| `/ride` | Hazard reports (up to 24 hours), group trip positions (45 seconds) and responder alerts (15 seconds, verified drivers only) |
| `/sms` | Text `MAP TE Hyderabad > Secunderabad` for car directions, then `NEXT <code>` for more |
| `/export.gpx` | Turns a route into a GPX download without storing it |
| `/feedback` | Validates feedback and forwards it to a Google Sheet |

### Safety measures in the code

- Request inputs are validated and size-limited.
- Traffic, assistant and feedback requests are rate-limited per address.
- Browser requests from other sites to the main API routes are refused.
- Incoming SMS messages must carry a valid Twilio signature.

These are basic protections, not a replacement for real authentication.

Without a proxy token, `/ride` accepts requests only from the same computer and nobody counts as a verified driver. Group trips between different people therefore need a deployment with an authenticated proxy.

## Features

- Route planning, including a comparison of Normal Maps and Eco Maps
- Turn-by-turn preview and GPX track export
- Live speed, traffic and incidents (needs a TomTom key)
- Assistant chat and voice (needs OpenRouter or Sarvam keys)
- SMS directions (needs Twilio)
- Feedback form that can send to Google Sheets (needs setup)
- Light and dark themes

## Requirements

- Python 3.10 or newer
- Internet access for searches, routes, weather and most map tiles

## Run it locally

```bash
git clone https://github.com/<your-username>/<your-repo>.git
cd <your-repo>/mappie
python -m venv .venv
.venv\Scripts\activate          # Windows
source .venv/bin/activate       # macOS / Linux (use instead of the line above)
python -m pip install -r requirements.txt
python app.py --self-test
python app.py
```

Open http://127.0.0.1:5000/. Use `--port 5050` for another port, and `/?cinematic=off` to skip the intro.

## Configuration

All keys are optional. Set them as environment variables; never commit them.

| Variable | Used for |
|---|---|
| `TOMTOM_API_KEY` | Live speed, traffic tiles and incidents |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Online assistant answers |
| `SARVAM_API_KEY` | Assistant chat, speech recognition and synthesis |
| `TWILIO_AUTH_TOKEN`, `MAPPIE_SMS_NUMBER`, `MAPPIE_SMS_URL` | SMS directions |
| `MAPPIE_FEEDBACK_URL`, `MAPPIE_FEEDBACK_SECRET` | Feedback to Google Sheets |
| `MAPPIE_PROXY_TOKEN`, `MAPPIE_VERIFIED_DRIVERS`, `MAPPIE_TRUSTED_HOSTS` | Deployment behind a proxy |
| `MAPPIE_DB` | Database path (default `~/.mappie/rides.sqlite3`) |

PowerShell example:

```powershell
$env:TOMTOM_API_KEY = "your-key"
python app.py
```

SMS also needs `python -m pip install "twilio>=9,<10"`.

## Project structure

```
mappie/
├── app.py          # Flask entry point and self-test
├── config.py       # Settings (environment variables override)
├── routes/         # API routes
├── services/       # Storage, security, providers, validation
├── templates/      # index.html
├── static/         # Planner CSS and JavaScript
├── assets/         # Map data, intro scene, vendor libraries
└── tools/          # Development scripts
screenshots/        # App screenshots
```

## Limitations

- The built-in server is for local use. Public deployment needs HTTPS, authentication and rate limiting.
- Emergency alerts are a prototype with no dispatch connection.

## Credits
Map data © OpenStreetMap contributors, with OpenFreeMap, OpenMapTiles and CARTO. Outlines are simplified from DataMeet India via geoBoundaries (CC BY 2.5 India). Waterways from Natural Earth and OpenStreetMap. Weather and air data from Open-Meteo, including CAMS. See mappie/assets/cinematic/ATTRIBUTION.md and the vendor licence files for the rest.
Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), with OpenFreeMap, OpenMapTiles and CARTO. Outlines are simplified from DataMeet India via geoBoundaries ([CC BY 2.5 India](https://creativecommons.org/licenses/by/2.5/in/)). Waterways from Natural Earth and OpenStreetMap. Weather and air data from Open-Meteo, including CAMS. See `mappie/assets/cinematic/ATTRIBUTION.md` and the vendor licence files for the rest.
