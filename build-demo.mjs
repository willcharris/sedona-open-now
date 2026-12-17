// Builds the sample-sponsor layer and the tour from demo.src.json.
//
// Run:  node build-demo.mjs        (after node fetch-places.mjs)
// Output: data/sponsors.json, data/tour.json
//
// The sample sponsors are FICTIONAL. Each one is placed at the real OpenStreetMap
// food/drink place nearest to its approximate position (within 700 m), so the dots
// land on real streets. That real place is hidden from the map (its "hostId").

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import OpeningHours from 'opening_hours';

const src = JSON.parse(await readFile('demo.src.json', 'utf8'));

let places = [];
try {
  places = JSON.parse(await readFile('data/places.json', 'utf8'));
} catch {
  console.warn('data/places.json not found: sponsors will keep their approximate positions.');
}

function gridFor(text) {
  if (!text) return null;
  const oh = new OpeningHours(text);
  let out = '';
  for (let i = 0; i < 336; i++) {
    // Monday 2027-01-04. Wall-clock times, no time-zone conversion.
    out += oh.getState(new Date(2027, 0, 4, 0, i * 30)) ? '1' : '0';
  }
  return out;
}

function metres(lat1, lon1, lat2, lon2) {
  const k = Math.PI / 180;
  const dx = (lon2 - lon1) * k * Math.cos(((lat1 + lat2) / 2) * k) * 6371000;
  const dy = (lat2 - lat1) * k * 6371000;
  return Math.hypot(dx, dy);
}

const toMin = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const used = new Set();
const sponsors = src.sponsors.map((s) => {
  let lat = s.near[0];
  let lon = s.near[1];
  let hostId = null;
  let best = 700;
  for (const p of places) {
    if (used.has(p.id)) continue;
    const d = metres(lat, lon, p.lat, p.lon);
    if (d < best) { best = d; hostId = p.id; }
  }
  if (hostId) {
    const host = places.find((p) => p.id === hostId);
    used.add(hostId);
    lat = host.lat;
    lon = host.lon;
    console.log(`${s.name}: placed at real place "${host.name}" (${Math.round(best)} m from target)`);
  } else {
    console.log(`${s.name}: no real place within 700 m, kept approximate position`);
  }
  return {
    id: s.id, name: s.name, kind: s.kind, lat, lon, hostId,
    text: { hours: s.hours, kitchen: s.kitchen, happy: s.happy, music: s.music },
    grids: { open: gridFor(s.hours), kitchen: gridFor(s.kitchen), happy: gridFor(s.happy), music: gridFor(s.music) },
    special: s.special || null,
    blurb: s.blurb || null,
  };
});

const byId = new Map(sponsors.map((s) => [s.id, s]));
const tour = {
  name: src.tour.name,
  day: src.tour.day,
  start: toMin(src.tour.start),
  end: toMin(src.tour.end),
  stops: src.tour.stops.map((st) => {
    const sp = byId.get(st.sponsor);
    if (!sp) throw new Error(`Tour stop refers to unknown sponsor ${st.sponsor}`);
    return {
      sponsor: sp.id, name: sp.name, lat: sp.lat, lon: sp.lon,
      arrive: toMin(st.arrive), depart: toMin(st.depart),
      next: st.next || null,
    };
  }),
};

await mkdir('data', { recursive: true });
await writeFile('data/sponsors.json', JSON.stringify(sponsors));
await writeFile('data/tour.json', JSON.stringify(tour));
console.log(`Saved ${sponsors.length} sample sponsors and a ${tour.stops.length}-stop tour.`);
