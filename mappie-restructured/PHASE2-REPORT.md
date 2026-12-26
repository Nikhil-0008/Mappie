# Mappie Phase 2 report (26 December 2026)

All browser tests ran in desktop Edge with **simulated** GPS. Nothing was tested on a physical phone or vehicle.

## The 15 requirements

Screenshot numbers refer to `screenshots/phase2/`.

### 1. Multilingual interface: partially implemented
- **Issue / cause:** only route directions and a few labels had translations; the rest was hard-coded English.
- **Change:** `assets/app/i18n.js` and `i18n-data.js` (about 740 strings in 7 languages) translate the page as it changes. Street-map labels use the map data's local names. A language menu was added to the landing page.
- **API:** Sarvam `sarvam-105b`, once, at build time (`tools/build_i18n.py`).
- **Tested:** Telugu (landing, sidebar, map labels) and Hindi (sidebar) (13, 15).
- **Limits:** Tamil, Kannada, Malayalam, Marathi and Bengali were generated but not viewed. All are machine translations. 3D map labels, place and road names, "Eco Maps"/"Normal Maps" and some sentences built at run time stay in English. Satellite imagery has no translatable labels.

### 2. Ask Mappie panel and voice: implemented; microphone needs a real device
- **Issue / cause:** a small modal with keyword answers.
- **Change:** `assets/app/assistant.js` and `.css`: large side panel (bottom sheet on phones), history, mic, send, stop, clear, minimise, close, mute and state indicators.
- **APIs:** `/voice/listen`, `/voice/speak`, `/ask_assistant/chat`.
- **Tested:** typed chat, spoken replies (the voice service returned audio), stop, refused microphone (11, 12, 20).
- **Limits:** speaking into a real microphone through the panel was not tested.

### 3. Manual and current location: implemented and verified (simulated GPS)
- **Issue / cause:** current location filled only the landing source, with no place name.
- **Change:** both fields offer type, search, current location and choose on map, on the landing page and in the sidebar. Coordinates are kept when no name is found.
- **Tested:** landing source, sidebar destination, phone pick-on-map (01, 08, 09).

### 4. "Hey Mappie": implemented, requires physical-device testing
- **Change:** a switch in the panel, off by default. It pauses while Mappie talks or records so it cannot wake itself.
- **Tested:** with a stand-in speech recogniser only: wake, command, answer, switch off.
- **Limits:** needs Chrome or Edge. The browser's speech service processes the audio. Works only while the page is open and visible.

### 5. GPS button glitch: implemented and verified (simulated GPS)
- **Cause:** pressing the button while tracking switched location off, and every update deleted and recreated the marker.
- **Change:** one shared location watch, one marker that moves, separate messages for denied, timed out, unavailable, insecure and low accuracy.
- **Tested:** movement, denial, timeout, ±1800 m accuracy (07, 19).

### 6. From here / To here: implemented and verified
- **Change:** tapping the map shows the address, latitude, longitude and both buttons (04).
- **Tested:** desktop click and phone tap. The 3D map version was not tested.

### 7. Launch symbol: implemented; installable app not implemented
- **Change:** dark first paint and the official icon while loading (17), icon as favicon and touch icon.
- **Limits:** there is no web-app manifest or service worker; that needs the teammate's asset serving.

### 8. Open map uses your location: implemented and verified (simulated GPS)
- **Cause:** the app always planned the Hyderabad example at startup.
- **Change:** the map opens empty, centres on you, and offers retry, manual entry, search or the demo trip (02, 07).

### 9. Context-aware assistant: implemented and verified, with the usual model limits
- **Causes:** keyword matching without word boundaries ("car repair" counted as "air"), and a Hindi drinking-water question filed a flood report. The configured OpenRouter model has been retired.
- **Change:** the model can request a fixed set of app actions; changing the destination or reporting a hazard asks you to confirm. Sarvam first, OpenRouter as backup, app data if both fail.
- **Tested:** where am I, nearest hospital and follow-up, car repair, set destination, compare routes, Eco reason, rain and AQI, traffic, a Hindi question, service down, the two keyword bugs, hazard cancel.
- **Limits:** a language model can still word things wrongly. One early Eco explanation was backwards; the rule was tightened and the retest was correct. Nearby distances are straight-line.

### 10. Live tracking and vehicle markers: implemented, requires physical-device testing
- **Change:** top-down markers for car, bike, cycle, walk, bus and train that turn with the heading; accuracy circle; stale state; follow and recentre.
- **Tested:** simulated movement, switching modes, one marker in 2D and 3D, navigation following (25).
- **Fixed during testing:** navigation had stopped zooming in, and the car icon did not appear after the first route.

### 11. Animated companion: implemented and verified
- **Change:** an original emerald robot sharing the assistant's history, with idle, greeting, listening, thinking, speaking, success and error states.
- **Tested:** greeting with and without location permission (10). The animations were not judged frame by frame.

### 12. Feedback to Google Sheets: implemented, requires external authorization
- **Change:** `routes/feedback.py`, `assets/app/feedback.js`, `tools/feedback_apps_script.gs`, a Feedback button (16, 21).
- **Tested:** without a sheet connected, the form says the message was **not** sent and keeps the text.
- **To finish:** follow "Google Sheets feedback setup" in `mappie/TEAMMATE-NOTES.md`. No message has reached a sheet yet.

### 13. Compass: implemented, requires physical-device testing
- **Change:** asks permission from a tap, shows "unavailable" with the reason instead of inventing a heading, separates map bearing from phone heading, adds North up.
- **Tested:** the unavailable state on desktop.

### 14. Weather and AQI points: implemented and verified
- **Cause:** the points shared a layer with the route lines, which were redrawn on top at every zoom; the 3D map drew none.
- **Change:** separate weather and AQI chips in their own layer above routes, merged when crowded (14, 26).
- **Tested:** zoom, popup, route-mode switch, 2D and 3D.

### 15. Intro on every entry: implemented and verified
- **Cause:** the intro was remembered for the browser session.
- **Change:** plays on each load; "Replay intro" removed; Skip and reduced motion kept.
- **Tested:** first load, refresh, back. The browser's instant back-cache restore is handled in code but was not triggered in testing.

## Files

- **New:** `assets/app/` (app.css, assistant.js, assistant.css, vehicles.js, i18n.js, i18n-data.js, feedback.js), `routes/feedback.py`, `tools/build_i18n.py`, `tools/i18n_strings.json`, `tools/feedback_apps_script.gs`
- **Changed:** `static/js/app.js`, `templates/index.html`, `routes/assistant.py`, `app.py` (feedback route), `assets/cinematic/`, `TEAMMATE-NOTES.md`
- **Dependencies added:** none

## Services

| Service | State |
|---|---|
| Sarvam chat, speech-to-text, text-to-speech | Responded |
| TomTom traffic | Responded |
| Open-Meteo weather and air, Photon search | Responded |
| OpenRouter | Key works; configured model is retired |
| Google Sheets | Not set up |
| SMS | Not tested |

## Regression

`python app.py --self-test` passes. Routing (both modes), the Places, Book, Group, Report, Tools, SOS, Weather, Preferences and Directions panels, and starting navigation all opened without console errors. Group rides, hazard sharing between riders, GPX export, SMS and offline behaviour were **not** exercised.

## Before you submit

1. `mappie/config.py` holds live API keys and there is no `.gitignore`. Remove them from anything you upload, and do not upload `.venv`.
2. Paid endpoints have no real authentication. Do not publish a public link without the protection described in the teammate notes.
3. On a phone, GPS, compass and microphone need HTTPS. A plain `http://192.168…` address will not work.
4. Try on a real device: GPS while moving, compass, microphone, "Hey Mappie".
