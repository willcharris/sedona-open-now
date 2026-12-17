// Optional: makes the tour line follow real roads.
// Asks the public OSRM demo routing server for a driving route through the tour stops.
//
// Run:  node fetch-route.mjs        (after node build-demo.mjs)
// Output: data/route.json
//
// If this is skipped or fails, the map draws straight dashed lines between stops
// and labels them "approximate".

import { readFile, writeFile } from 'node:fs/promises';

const tour = JSON.parse(await readFile('data/tour.json', 'utf8'));
const coords = tour.stops.map((s) => `${s.lon.toFixed(6)},${s.lat.toFixed(6)}`).join(';');
const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`;

console.log('Asking the OSRM demo server for a route ...');
const res = await fetch(url, { headers: { 'User-Agent': 'sedona-open-now-prototype/0.1' } });
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const json = await res.json();
if (json.code !== 'Ok' || !json.routes?.[0]) throw new Error(`Routing failed: ${json.code} ${json.message || ''}`);

const line = json.routes[0].geometry.coordinates;
await writeFile('data/route.json', JSON.stringify({ coordinates: line }));
console.log(`Saved route with ${line.length} points to data/route.json`);
