# Sedona Open Now

A prototype web map that answers "what's open, and what's on, at this time?" for food and drink places around Sedona, Arizona. Pick a day and time, or press play, and the map updates.

It explores what a live web companion to a printed visitor map could offer, using only public data and fictional sample listings.


https://github.com/user-attachments/assets/70a88a95-d20c-4881-9ba0-357cce5ae94d



## What it does

- **Time scrubber.** Choose a day and drag the clock. Places turn green (open), grey (closed) or yellow (no hours listed). A tick marks sunset.
- **Sample sponsor layer.** Ten *fictional* venues show richer, structured data: separate bar and kitchen hours, happy-hour windows, live music, specials. Filter buttons highlight what is on right now.
- **Evening tour.** A play button runs a four-stop Saturday evening. A marker travels the route, a card slides in at each stop, and the map darkens after sunset.

## Run it

You need Node.js 22 or newer and Python 3 (or any static file server).

```
npm install
node fetch-places.mjs      # downloads places from OpenStreetMap (Overpass API)
node build-demo.mjs        # builds the fictional sponsor layer and tour
node fetch-route.mjs       # optional: road-following route from the OSRM demo server
python -m http.server 8080
```

Then open http://localhost:8080. On Windows, use `py -m http.server 8080` if `python` points somewhere else.

The Overpass and OSRM public servers are sometimes busy. `fetch-places.mjs` retries across several servers; if it still fails, wait a few minutes and run it again.

## How it works

- `fetch-places.mjs` queries OpenStreetMap for named restaurants, bars, pubs, cafes, breweries and wine shops, then turns each place's `opening_hours` text into a 336-slot weekly grid (30-minute steps, Monday 00:00 first) using the [`opening_hours`](https://github.com/opening-hours/opening_hours.js) library.
- `demo.src.json` holds the fictional sponsors and the tour. `build-demo.mjs` snaps each sponsor to the nearest real place so dots land on real streets (that real place is hidden on the map), and writes `data/sponsors.json` and `data/tour.json`.
- `app.js` is plain JavaScript with no build step. It draws the map with [MapLibre GL JS](https://maplibre.org/), on the [OpenFreeMap](https://openfreemap.org/) basemap, and computes sunset with [SunCalc](https://github.com/mourner/suncalc). Times use Arizona time (no daylight saving).

## Known limits

- Hours come from OpenStreetMap volunteers, so many places have none and some are out of date. Most dots are yellow for that reason.
- Seasonal hours (for example "Mar-Oct") are evaluated for January, so they show as closed.
- The sample sponsors, their hours, specials and music are invented. Do not treat them as real listings.
- This is a prototype: no accounts, no analytics, no tracking.

## Data and credits

- Place data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the ODbL. The downloaded data is not stored in this repository; the scripts fetch it.
- Basemap by OpenFreeMap and OpenMapTiles; map rendering by MapLibre GL JS.

## Author

Will Harris, [williamharrismaps.com](https://williamharrismaps.com)
