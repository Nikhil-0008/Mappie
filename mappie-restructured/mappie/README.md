# Mappie for Python

```
mappie/
├── app.py              # Flask entry point, page and asset routes, self-test
├── config.py           # settings (environment variables override)
├── routes/             # ride, sms, export, traffic, assistant, voice
├── services/           # resources, storage, security, providers, validation
├── templates/          # index.html
├── static/             # css/main.css, js/app.js
└── assets/             # map data and vendor libraries
```

Keep all these folders together.

## Start the planner

Use Python 3.10 or newer. Open a terminal in this folder and run

    python -m pip install -r requirements.txt
    python app.py --self-test
    python app.py

To install only Flask, use the following command.

    python -m pip install "Flask>=3.1,<4"

Open http://127.0.0.1:5000/ on this computer. Keep the terminal running.
To use another port, try python app.py --port 5050. Press Ctrl+C to stop.

## First trip

Try the included Hyderabad example. Choose Car, compare Normal Maps and Eco Maps,
then pick a route. Open directions to preview turns and export a GPX track.
Web access is needed for new searches, routes, forecast updates and most map tiles.

## Service configuration

See Mappie-Guide.docx for the walkthrough, examples, data sources and limitations.
Page 13 covers optional server settings. Set environment variables or edit BACKEND
in config.py in a private copy. Never share a copy that contains credentials.
The default local database is created as needed at ~/.mappie/rides.sqlite3.

The SMS receiver additionally needs the optional package shown below.

    python -m pip install "twilio>=9,<10"

The development server runs on loopback only. Multi-user deployment requires
production hosting, authenticated identities and HTTPS. No ambulance drivers are
approved by default. Alerts are a prototype with no dispatch connection.

## Map data and licences

See the in-map credits and the embedded vendor notices. Map and road data include
OpenStreetMap contributors (https://www.openstreetmap.org/copyright), OpenFreeMap,
OpenMapTiles and CARTO. Indicative outlines are simplified from DataMeet India
via geoBoundaries under CC BY 2.5 India (https://creativecommons.org/licenses/by/2.5/in/).
Waterway data include Natural Earth and OpenStreetMap. Weather and air data
come from Open-Meteo including CAMS. Check provider terms and usage limits before
any production deployment. Public endpoints can rate limit or decline requests.
