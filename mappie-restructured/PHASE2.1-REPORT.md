# Mappie Phase 2.1 report (26 December 2026)

Tests ran in headless Microsoft Edge against a test server on this computer. GPS tests use a
**simulated** receiver. Traffic tests use the **real** TomTom service; failure cases were simulated
by intercepting Mappie's own `/traffic/` routes. Nothing was tested on a physical phone.

| # | Requirement | Status |
|---|---|---|
| 1 | Intro on every entry, Replay removed | Implemented and verified (desktop browser) |
| 2 | Live speed badge | Implemented but requires physical-device testing |
| 3 | Feedback to Google Sheets | Implemented but requires external authorization |
| 4 | TomTom traffic | Implemented and verified (desktop browser) |

## 1. Intro on every entry

- **Problem:** returning to the site often landed on the Earth screen.
- **Root causes:**
  1. `boot.js` set a "skip" flag on every Skip click, after the intro code had handled it. The flag
     survived, so the next return was cut short.
  2. The "Earth view" button asked for the short transition.
  3. Opening the map added no history entry, so Back from the map left the site.
  4. Found while fixing: a discarded 3D canvas reported "context lost" late, which was read as the
     new scene failing and dropped to the static background.
- **Changes:** `boot.js` skip listener; `main.js` new `rewind()`, `closeOverlays()`, `comeBack()`,
  `popstate` / `pagehide` / `pageshow` handlers, history entry in `finish()`, context-loss guard.
  `bridge.notify` added in `app.js`. No Replay button existed in the code any more; the leftover
  `replay` test hook was removed.
- **Also fixed:** leaving while the panel was still animating in turned the heading into
  "Yourjourneystartshere." (GSAP moves hidden elements to measure them and drops the spaces).
  `reveal.js` now returns its timeline and `main.js` finishes it first (`settlePanel()`).
- **Behaviour:** Back while turn-by-turn navigation runs keeps the map and says to stop first.
- **Tested:** first visit, refresh, new tab, Back, Forward, back/forward cache restore, Earth view
  button, leave-site-and-return, reload on the map, tab switch (no restart), route and theme kept,
  no extra animation loops after repeated replays, reduced motion. All behaved as required. One
  scripted check reports a failure only because it did not clear its stage log first; the recorded
  order (map, then icon, then system) is correct.
- **Limitations:** not tried in Safari or Firefox, or by closing and reopening a real browser.
  Mobile browsers that only suspend a tab keep the page as it was, by design.

## 2. Speed badge

- **Problem:** no live speed on the marker.
- **Changes:** new `assets/app/speed.js` (`feed`, `read`, `badge`, `reset`); `app.js` `handleFix()`,
  `placeSpeed()`, `stopGPS()`, 3D `speed()`. It reads the existing single location watch.
- **Source:** the device's own speed when given; otherwise distance over time between fixes, only
  beyond what the reported accuracy allows. Jumps and speeds over 300 km/h are dropped.
- **Shows:** `0 km/h` when still, `— km/h` when unknown, and a dashed `— km/h` after 10 s without a fix.
- **Tested (simulated):** standing, 5 / 16 / 50 km/h, slowing to a stop, device speed missing, poor
  accuracy, stale, permission lost, travel-mode change, zoom, pan, satellite, both themes, 2D and 3D.
  17 calculation checks and the browser checks passed.
- **Limitations:** needs a moving phone over HTTPS to confirm accuracy and smoothness. Without a
  device-supplied speed, the first reading takes several seconds.
- **Also fixed:** the 3D button did nothing, silently, when no route existed. It now says to choose one.

## 3. Feedback

- **Problem:** nothing reached a Google Sheet.
- **Root cause:** `MAPPIE_FEEDBACK_URL` and `MAPPIE_FEEDBACK_SECRET` are not set, so the server has
  no destination and answers "Feedback delivery is not set up yet". No Sheet is connected, and no
  sheet with "Mappie" in its name was visible in the Google Drive connected to this session.
- **Changes:** name, email, category, rating and message are all required, checked in the browser
  (`feedback.js`) and again on the server (`routes/feedback.py`), with a message beside each field,
  a privacy notice, the requested success text, and a retry that cannot store a row twice.
  `tools/feedback_apps_script.gs` header names updated and required fields checked.
- **Tested:** form on desktop and mobile; 26 server checks against a **stand-in** for Google; 5 checks
  running the Apps Script against an in-memory stand-in sheet.
- **Not verified:** no real row has been written, so there is no success screenshot and no Sheet
  screenshot.
- **To finish:** follow "Google Sheets feedback setup" in `mappie/TEAMMATE-NOTES.md`, signed in as
  mitragna.me@gmail.com, then send one test entry.

## 4. Traffic

- **Problem:** the Traffic button did not show live traffic.
- **What was healthy:** the TomTom key, flow data, flow tiles and incidents all answered.
- **Root causes (in the app):** the Phase 2 change that opens with no route also blocked the button;
  turning it on needed a second click in a dialog; no legend; nothing in 3D; up to 100 identical
  triangles from the route box only.
- **Changes:** new `assets/app/traffic.js`; `app.js` `toggleFlow`, `enableFlow`, `disableFlow`,
  `checkTraffic`, `trafficPanel`, 3D `traffic()`; `routes/traffic.py` (see teammate notes).
- **APIs:** TomTom Traffic raster flow tiles (v4 `relative0`), Flow Segment Data (v4), Incident
  Details (v5).
- **Tested (live, Hyderabad):** data for HITEC City, Gachibowli, Madhapur, Ameerpet, Secunderabad and
  Charminar; on and off, incident popup, pan, zoom, route, Normal/Eco, refresh, satellite, 3D, both
  themes, mobile, marker on top; requests stop when switched off. Simulated: missing configuration,
  quota, provider error, network failure, empty area.
- **Limitations:** route times do not include live delay (none is invented). Route speeds are samples
  at three points. Zoomed far out, incidents cover only the central area or ask to zoom in. The
  "Closed" legend colour is from TomTom's documentation; the other four were matched to real tiles.
  New interface text is machine translated.

## Screenshots (`screenshots/phase2.1/`)

`01a`, `01b` intro after returning; `02` landing without Replay; `03-speed-*` badge; `04-feedback-*`
form; `07-traffic-*` overlay; `08-*` legend, incident and details.

## Teammate actions

1. Deploy the Apps Script and set the two feedback variables.
2. Review `routes/traffic.py`.
3. Add authentication or quotas for the keyed routes before a public deployment.
