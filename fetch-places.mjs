// Downloads named food & drink places around Sedona / Village of Oak Creek
// from OpenStreetMap (Overpass API) and precomputes a weekly "open" grid for each.
//
// Run:  node fetch-places.mjs
// Output: data/places.json
//
// grid = 336 characters ('1' open, '0' closed), one per half hour,
// starting Monday 00:00 local time. null = no hours listed (or unreadable).
// The grid is evaluated for a reference week in January 2027, so seasonal
// hours (e.g. "Mar-Oct") will reflect their winter state.

import { mkdir, writeFile } from 'node:fs/promises';
import OpeningHours from 'opening_hours';

const [S, W, N, E] = [34.74, -111.88, 34.93, -111.66]; // Sedona + Village of Oak Creek

const QUERY = `
[out:json][timeout:60];
(
  nwr["amenity"~"^(restaurant|bar|pub|cafe|biergarten)$"]["name"](${S},${W},${N},${E});
  nwr["craft"~"^(brewery|distillery)$"]["name"](${S},${W},${N},${E});
  nwr["shop"="wine"]["name"](${S},${W},${N},${E});
);
out center tags;
`;

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const ROUNDS = 3; // go through the whole list up to 3 times, pausing between rounds
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KIND = {
  restaurant: 'Restaurant', bar: 'Bar', pub: 'Pub', cafe: 'Café',
  biergarten: 'Beer garden', brewery: 'Brewery', distillery: 'Distillery', wine: 'Wine shop',
};

async function overpass() {
  let lastErr;
  for (let round = 1; round <= ROUNDS; round++) {
    for (const url of ENDPOINTS) {
      try {
        console.log(`Asking ${url} (round ${round}/${ROUNDS}) ...`);
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'User-Agent': 'sedona-open-now-prototype/0.1' },
          body: new URLSearchParams({ data: QUERY }),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        try {
          return JSON.parse(text);
        } catch {
          // Overpass reports busy/timeout/rate-limit problems as an XML/HTML page.
          const msg = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
          throw new Error(`server said: ${msg}`);
        }
      } catch (err) {
        lastErr = err;
        console.warn('  failed:', err.message);
      }
    }
    if (round < ROUNDS) {
      console.log('All servers busy. Waiting 20 seconds, then trying again...');
      await sleep(20000);
    }
  }
  throw new Error(`Could not reach any Overpass server. Last problem: ${lastErr.message}`);
}

function gridFor(hoursText) {
  let oh;
  try {
    oh = new OpeningHours(hoursText);
  } catch {
    return null; // unreadable hours -> treat as unknown
  }
  let out = '';
  for (let i = 0; i < 336; i++) {
    // 2027-01-04 is a Monday. OSM hours are local wall-clock times, so we
    // evaluate wall-clock fields and never convert time zones.
    const d = new Date(2027, 0, 4, 0, i * 30);
    out += oh.getState(d) ? '1' : '0';
  }
  return out;
}

function address(t) {
  const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  return [street, t['addr:city']].filter(Boolean).join(', ') || null;
}

const data = await overpass();
const seen = new Set();
const places = [];

for (const el of data.elements) {
  const t = el.tags || {};
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (!t.name || lat == null || lon == null) continue;

  const key = `${t.name.toLowerCase()}|${lat.toFixed(4)}|${lon.toFixed(4)}`;
  if (seen.has(key)) continue;
  seen.add(key);

  const kindKey = t.amenity || t.craft || t.shop;
  places.push({
    id: `${el.type[0]}${el.id}`,
    name: t.name,
    kind: KIND[kindKey] || 'Place',
    lat, lon,
    hours: t.opening_hours || null,
    grid: t.opening_hours ? gridFor(t.opening_hours) : null,
    website: t.website || t['contact:website'] || null,
    phone: t.phone || t['contact:phone'] || null,
    address: address(t),
    cuisine: t.cuisine || null,
  });
}

places.sort((a, b) => a.name.localeCompare(b.name));
await mkdir('data', { recursive: true });
await writeFile('data/places.json', JSON.stringify(places));

const withGrid = places.filter((p) => p.grid).length;
console.log(`Saved ${places.length} places to data/places.json`);
console.log(`  ${withGrid} have readable hours, ${places.length - withGrid} do not`);
