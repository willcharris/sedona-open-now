'use strict';

// ---------- constants ----------
const TZ = 'America/Phoenix'; // Arizona: no daylight saving
const SEDONA = { lat: 34.8697, lon: -111.761 };
const START_VIEW = { center: [-111.761, 34.83], zoom: 11.3 };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SLOTS_PER_DAY = 48; // half-hour steps in the hours grids
const MAX_MIN = 1435;     // slider runs 12:00 AM to 11:55 PM in 5-minute steps
const MODE_ICON = { shuttle: '🚐', drive: '🚗', walk: '🚶' };
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'happy', label: 'Happy hour now' },
  { key: 'music', label: 'Live music now' },
  { key: 'kitchen', label: 'Kitchen open' },
];

// ---------- state ----------
let dayIdx = 0;
let minutes = 1020; // minutes after midnight; fractional while the tour plays
let places = [];
const byId = new Map();
let sponsors = [];
const sponsorById = new Map();
const hostIds = new Set();
let map = null;
let mapReady = false;
let sunsetMinutes = null;
let sunriseMinutes = null;
let filter = 'all';
let lastKey = '';
let duskEl = null;

let tour = null;          // { name, day, start, end, stops, path }
let tourActive = false;
let playing = false;
let follow = true;
let camBusy = false;
let lastTs = 0;
let lastCardKey = '';

// ---------- elements ----------
const $ = (id) => document.getElementById(id);
const daysEl = $('days');
const sliderEl = $('time');
const timeLabelEl = $('time-label');
const countsEl = $('counts');
const sunsetTickEl = $('sunset-tick');
const sunsetBtn = $('btn-sunset');
const sunsetLabelEl = $('sunset-label');
const filtersEl = $('filters');
const tourBtn = $('btn-tour');
const tourExitBtn = $('btn-tour-exit');
const tourCardEl = $('tourcard');
const panelEl = document.querySelector('.panel');
let padBottom = 0;
let travelerMarker = null;
let lastDoneUpdate = 0;

// ---------- helpers ----------
function node(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
}

function phoenixNow(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type).value;
  return {
    day: DAYS.indexOf(get('weekday')),
    minutes: parseInt(get('hour'), 10) * 60 + parseInt(get('minute'), 10),
  };
}

function formatMinutes(total) {
  const t = Math.floor(total);
  const h24 = Math.floor(t / 60) % 24;
  const m = t % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

const slotNow = () => Math.min(SLOTS_PER_DAY - 1, Math.floor(minutes / 30));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function gridOn(grid) {
  return !!grid && grid[dayIdx * SLOTS_PER_DAY + slotNow()] === '1';
}

// ---------- open / closed ----------
function stateOf(place) {
  if (!place.grid) return 'unknown';
  return gridOn(place.grid) ? 'open' : 'closed';
}

function flagsOf(s) {
  return {
    open: gridOn(s.grids.open),
    kitchen: gridOn(s.grids.kitchen),
    happy: gridOn(s.grids.happy),
    music: gridOn(s.grids.music),
  };
}

function matchesFilter(flags) {
  return filter === 'all' ? true : !!flags[filter];
}

// ---------- dusk tint (darkens the map after sunset) ----------
function duskOpacity() {
  if (sunsetMinutes == null || sunriseMinutes == null) return 0;
  const m = minutes;
  let t = 0;
  if (m >= sunsetMinutes) t = (m - sunsetMinutes) / 45;
  else if (m < sunriseMinutes) t = (sunriseMinutes - m) / 45;
  return clamp(t, 0, 1) * 0.32;
}

// ---------- rendering ----------
function updateClock() {
  timeLabelEl.textContent = formatMinutes(minutes);
  sliderEl.value = String(Math.floor(minutes));
  if (duskEl) duskEl.style.opacity = String(duskOpacity());
}

function renderData(force) {
  const key = `${dayIdx}:${slotNow()}:${filter}`;
  if (!force && key === lastKey) return;
  lastKey = key;

  [...daysEl.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === dayIdx)));
  [...filtersEl.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.key === filter)));

  const counts = { open: 0, closed: 0, unknown: 0 };
  const features = [];
  for (const p of places) {
    if (hostIds.has(p.id)) continue; // replaced by a sample sponsor
    const state = stateOf(p);
    counts[state] += 1;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
      properties: { id: p.id, state },
    });
  }

  const sFeatures = [];
  const sc = { open: 0, happy: 0, music: 0, kitchen: 0 };
  for (const s of sponsors) {
    const f = flagsOf(s);
    Object.keys(sc).forEach((k) => { if (f[k]) sc[k] += 1; });
    const match = matchesFilter(f);
    sFeatures.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      properties: {
        id: s.id,
        state: f.open ? 'open' : 'closed',
        dim: filter !== 'all' && !match,
        glow: filter !== 'all' && match,
      },
    });
  }

  let text = `${counts.open} open · ${counts.closed} closed · ${counts.unknown} no hours listed`;
  if (sponsors.length) {
    text += `\nSample sponsors: ${sc.open} open · ${sc.kitchen} kitchens open · ${sc.happy} happy hour · ${sc.music} live music`;
  }
  countsEl.textContent = text;

  if (mapReady) {
    map.getSource('places').setData({ type: 'FeatureCollection', features });
    map.getSource('sponsors').setData({ type: 'FeatureCollection', features: sFeatures });
  }
}

function render(force = false) {
  updateClock();
  renderData(force);
  updateTour();
}

// ---------- popups (DOM calls only, so data can never inject HTML) ----------
function safeUrl(raw) {
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function popupNode(place) {
  const state = stateOf(place);
  const when = `${DAYS[dayIdx]} ${formatMinutes(minutes)}`;
  const statusText = { open: `Open ${when}`, closed: `Closed ${when}`, unknown: 'Hours not listed' }[state];

  const root = node('div', 'pop');
  root.append(node('strong', null, place.name));
  root.append(node('div', 'kind', place.cuisine ? `${place.kind} · ${place.cuisine.replace(/;/g, ', ')}` : place.kind));
  root.append(node('div', `status ${state}`, statusText));
  if (place.hours) root.append(node('div', 'hours', place.hours.replace(/;\s*/g, '\n')));
  if (place.address) root.append(node('div', null, place.address));
  if (place.phone) root.append(node('div', null, place.phone));

  const url = place.website ? safeUrl(place.website) : null;
  if (url) {
    const a = node('a', null, 'Website');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    root.append(a);
  }
  return root;
}

function chipsFor(flags) {
  const wrap = node('div', 'chips');
  wrap.append(node('span', `chip ${flags.open ? 'on-open' : 'off'}`, flags.open ? 'Open' : 'Closed'));
  if (flags.open) wrap.append(node('span', `chip ${flags.kitchen ? 'on' : 'off'}`, flags.kitchen ? 'Kitchen open' : 'Kitchen closed'));
  if (flags.happy) wrap.append(node('span', 'chip on-happy', 'Happy hour now'));
  if (flags.music) wrap.append(node('span', 'chip on-music', 'Live music now'));
  return wrap;
}

function sponsorPopupNode(s) {
  const flags = flagsOf(s);
  const root = node('div', 'pop');
  root.append(node('span', 'badge', 'Sample sponsor · fictional'));
  root.append(node('strong', null, s.name));
  root.append(node('div', 'kind', s.kind));
  root.append(node('div', 'when', `${DAYS[dayIdx]} ${formatMinutes(minutes)}`));
  root.append(chipsFor(flags));
  if (s.special) root.append(node('div', 'special', s.special));
  const line = (label, text) => {
    if (!text) return;
    const d = node('div', 'hours');
    d.append(node('b', null, `${label}: `), document.createTextNode(text.replace(/;\s*/g, ' · ')));
    root.append(d);
  };
  line('Bar', s.text.hours);
  line('Kitchen', s.text.kitchen);
  line('Happy hour', s.text.happy);
  line('Live music', s.text.music);
  if (s.blurb) root.append(node('div', 'blurb', s.blurb));
  return root;
}

// ---------- sunset ----------
function setupSunset() {
  if (!window.SunCalc) return;
  const times = window.SunCalc.getTimes(new Date(), SEDONA.lat, SEDONA.lon);
  const ok = (d) => d instanceof Date && !Number.isNaN(d.getTime());
  if (ok(times.sunrise)) sunriseMinutes = phoenixNow(times.sunrise).minutes;
  if (!ok(times.sunset)) return;

  sunsetMinutes = phoenixNow(times.sunset).minutes;
  sunsetTickEl.style.left = `${(sunsetMinutes / MAX_MIN) * 100}%`;
  sunsetTickEl.hidden = false;
  sunsetLabelEl.textContent = `Sunset ${formatMinutes(sunsetMinutes)}`;
  sunsetBtn.hidden = false;
}

// ---------- controls ----------
function buildDayButtons() {
  DAYS.forEach((name, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.addEventListener('click', () => { dayIdx = i; render(true); });
    daysEl.append(b);
  });
}

function buildFilters() {
  FILTERS.forEach(({ key, label }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.key = key;
    b.addEventListener('click', () => { filter = key; render(true); });
    filtersEl.append(b);
  });
  filtersEl.hidden = false;
}

function jumpToNow() {
  const now = phoenixNow();
  dayIdx = now.day;
  minutes = Math.floor(now.minutes / 5) * 5;
  render(true);
}

sliderEl.addEventListener('input', () => { minutes = Number(sliderEl.value); render(); });
$('btn-now').addEventListener('click', jumpToNow);
sunsetBtn.addEventListener('click', () => {
  if (sunsetMinutes == null) return;
  minutes = Math.round(sunsetMinutes / 5) * 5;
  render();
});

// ---------- tour ----------
function metres(a, b) {
  const k = Math.PI / 180;
  const dx = (b[0] - a[0]) * k * Math.cos(((a[1] + b[1]) / 2) * k) * 6371000;
  const dy = (b[1] - a[1]) * k * 6371000;
  return Math.hypot(dx, dy);
}

function buildPath(t, routeCoords) {
  const pts = routeCoords && routeCoords.length > 1 ? routeCoords : t.stops.map((s) => [s.lon, s.lat]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + metres(pts[i - 1], pts[i]));

  // index of the path vertex nearest to each stop, never going backwards
  const stopIdx = [];
  let from = 0;
  t.stops.forEach((s, n) => {
    if (!routeCoords) { stopIdx.push(n); return; }
    let best = from;
    let bestD = Infinity;
    for (let i = from; i < pts.length; i++) {
      const d = metres(pts[i], [s.lon, s.lat]);
      if (d < bestD) { bestD = d; best = i; }
    }
    stopIdx.push(best);
    from = best;
  });
  return { pts, cum, stopIdx, approximate: !routeCoords };
}

function pointAt(path, dist) {
  const { pts, cum } = path;
  if (dist <= 0) return pts[0];
  if (dist >= cum[cum.length - 1]) return pts[pts.length - 1];
  let i = 1;
  while (i < cum.length - 1 && cum[i] < dist) i++;
  const f = (dist - cum[i - 1]) / Math.max(1e-9, cum[i] - cum[i - 1]);
  return [pts[i - 1][0] + f * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + f * (pts[i][1] - pts[i - 1][1])];
}

function tourState(m) {
  const { stops, path } = tour;
  const n = stops.length;
  const at = (i, kind) => ({ kind, i, dist: path.cum[path.stopIdx[i]], pt: path.pts[path.stopIdx[i]] });
  if (m < stops[0].arrive) return at(0, 'start');
  for (let i = 0; i < n; i++) {
    if (m <= stops[i].depart) return at(i, 'stop');
    if (i < n - 1 && m < stops[i + 1].arrive) {
      const f = (m - stops[i].depart) / (stops[i + 1].arrive - stops[i].depart);
      const a = path.cum[path.stopIdx[i]];
      const b = path.cum[path.stopIdx[i + 1]];
      const dist = a + f * (b - a);
      return { kind: 'travel', i, f, dist, pt: pointAt(path, dist) };
    }
  }
  return at(n - 1, 'end');
}

function donePath(path, dist) {
  const first = path.stopIdx[0];
  const coords = [path.pts[first]];
  for (let i = first + 1; i < path.pts.length && path.cum[i] < dist; i++) coords.push(path.pts[i]);
  coords.push(pointAt(path, dist));
  return coords;
}

function buildCard(st) {
  const stop = tour.stops[st.i];
  const card = node('div', 'tc-inner');
  const nextLine = (s) => {
    if (!s.next) return null;
    return `${MODE_ICON[s.next.mode] || ''} ${s.next.label} · leaves ${formatMinutes(s.depart)}`;
  };

  if (st.kind === 'start') {
    card.append(node('div', 'tc-eyebrow', tour.name));
    card.append(node('strong', null, `Starts at ${formatMinutes(stop.arrive)}`));
    card.append(node('div', 'tc-sub', `First stop: ${stop.name}`));
  } else if (st.kind === 'travel') {
    const s = tour.stops[st.i];
    const nxt = tour.stops[st.i + 1];
    card.append(node('div', 'tc-eyebrow', `${tour.name} · on the way`));
    card.append(node('strong', null, `${MODE_ICON[s.next.mode] || ''} ${s.next.label}`));
    card.append(node('div', 'tc-sub', `Next: ${nxt.name} · arrives ${formatMinutes(nxt.arrive)}`));
    if (tour.path.approximate) card.append(node('div', 'tc-note', 'Route line is approximate.'));
  } else if (st.kind === 'end') {
    card.append(node('div', 'tc-eyebrow', tour.name));
    card.append(node('strong', null, 'Tour complete'));
    card.append(node('div', 'tc-sub', `Last stop: ${stop.name}`));
  } else {
    const sp = sponsorById.get(stop.sponsor);
    card.append(node('div', 'tc-eyebrow', `Stop ${st.i + 1} of ${tour.stops.length} · sample sponsor`));
    card.append(node('strong', null, stop.name));
    if (sp) {
      card.append(node('div', 'tc-sub', sp.kind));
      card.append(chipsFor(flagsOf(sp)));
      if (sp.special) card.append(node('div', 'special', sp.special));
    }
    const nl = nextLine(stop);
    if (nl) card.append(node('div', 'tc-next', nl));
  }
  return card;
}

// keep the traveler in the visible map area, above the control panel
function applyPadding() {
  if (!mapReady) return;
  const h = tourActive ? Math.round(panelEl.getBoundingClientRect().height + 30) : 0;
  if (h !== padBottom) {
    padBottom = h;
    map.setPadding({ top: 0, left: 0, right: 0, bottom: h });
  }
}
window.addEventListener('resize', () => { if (tourActive) applyPadding(); });

function updateTour() {
  if (!tour || !tourActive) return;
  applyPadding();
  const st = tourState(minutes);

  if (mapReady) {
    if (!travelerMarker) {
      travelerMarker = new maplibregl.Marker({ element: node('div', 'traveler') }).setLngLat(st.pt).addTo(map);
    }
    travelerMarker.setLngLat(st.pt); // moves in step with the camera
    const nowMs = performance.now();
    if (nowMs - lastDoneUpdate > 120) { // the solid trail can lag a little, so update it less often
      lastDoneUpdate = nowMs;
      map.getSource('route-done').setData({
        type: 'Feature', properties: {},
        geometry: { type: 'LineString', coordinates: donePath(tour.path, st.dist) },
      });
    }
    if (follow && !camBusy) map.jumpTo({ center: st.pt });
  }

  const key = `${st.kind}:${st.i}:${slotNow()}:${dayIdx}`;
  if (key !== lastCardKey) {
    lastCardKey = key;
    tourCardEl.replaceChildren(buildCard(st));
  }
}

function setPlaying(on) {
  playing = on;
  tourBtn.textContent = on ? '⏸ Pause' : '▶ Play evening tour';
  if (on) {
    lastTs = performance.now();
    requestAnimationFrame(frame);
  }
}

function frame(ts) {
  if (!playing) return;
  const dt = Math.min(0.1, (ts - lastTs) / 1000);
  lastTs = ts;
  const st = tourState(minutes);
  const speed = st.kind === 'travel' ? 4 : 8; // tour minutes per real second
  minutes += dt * speed;
  if (minutes >= tour.end) {
    minutes = tour.end;
    setPlaying(false);
  }
  render();
  if (playing) requestAnimationFrame(frame);
}

function startTour() {
  tourActive = true;
  follow = true;
  dayIdx = tour.day;
  if (minutes < tour.start || minutes >= tour.end - 1) minutes = tour.start;
  tourCardEl.hidden = false;
  tourExitBtn.hidden = false;
  document.body.classList.add('touring');
  lastCardKey = '';
  if (mapReady) {
    applyPadding();
    const st = tourState(minutes);
    camBusy = true;
    map.once('moveend', () => { camBusy = false; });
    map.flyTo({ center: st.pt, zoom: 14, duration: 1400 });
  }
  render(true);
}

function exitTour() {
  setPlaying(false);
  tourActive = false;
  tourCardEl.hidden = true;
  tourExitBtn.hidden = true;
  document.body.classList.remove('touring');
  if (mapReady) {
    if (travelerMarker) { travelerMarker.remove(); travelerMarker = null; }
    map.getSource('route-done').setData({ type: 'FeatureCollection', features: [] });
    camBusy = false;
    applyPadding();
    map.flyTo({ center: START_VIEW.center, zoom: START_VIEW.zoom, duration: 1200 });
  }
}

tourBtn.addEventListener('click', () => {
  if (!tour) return;
  if (playing) { setPlaying(false); return; }
  if (!tourActive) startTour();
  else {
    follow = true;
    if (minutes >= tour.end - 1) minutes = tour.start;
  }
  setPlaying(true);
});
tourExitBtn.addEventListener('click', exitTour);

// ---------- map ----------
function showMessage(text) {
  document.body.append(node('div', 'msg', text));
}

function emptyFC() { return { type: 'FeatureCollection', features: [] }; }

function startMap() {
  map = new maplibregl.Map({
    container: 'map',
    style: 'https://tiles.openfreemap.org/styles/liberty',
    center: START_VIEW.center,
    zoom: START_VIEW.zoom,
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  map.on('dragstart', () => { follow = false; });

  map.on('load', () => {
    duskEl = node('div', 'dusk');
    map.getCanvasContainer().append(duskEl);

    // route (under the dots)
    let routeLine = emptyFC();
    if (tour) {
      const p = tour.path;
      routeLine = {
        type: 'Feature', properties: {},
        geometry: { type: 'LineString', coordinates: p.pts.slice(p.stopIdx[0], p.stopIdx[p.stopIdx.length - 1] + 1) },
      };
    }
    map.addSource('route-all', { type: 'geojson', data: routeLine });
    map.addSource('route-done', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'route-all', type: 'line', source: 'route-all',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#b5472f', 'line-width': 3, 'line-opacity': 0.75, 'line-dasharray': [2, 2] },
    });
    map.addLayer({
      id: 'route-done', type: 'line', source: 'route-done',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#b5472f', 'line-width': 5 },
    });

    // OpenStreetMap places
    map.addSource('places', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'places', type: 'circle', source: 'places',
      layout: { 'circle-sort-key': ['match', ['get', 'state'], 'open', 2, 'unknown', 1, 0] },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4, 14, 8, 17, 11],
        'circle-color': ['match', ['get', 'state'], 'open', '#1f9d55', 'closed', '#9aa0a6', '#f2b134'],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 1.5,
      },
    });

    // sample sponsors (glow ring under bigger dots)
    map.addSource('sponsors', { type: 'geojson', data: emptyFC() });
    map.addLayer({
      id: 'sponsor-glow', type: 'circle', source: 'sponsors',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 13, 14, 24, 17, 30],
        'circle-color': '#f2b134',
        'circle-opacity': ['case', ['get', 'glow'], 0.5, 0],
        'circle-blur': 0.5,
      },
    });
    map.addLayer({
      id: 'sponsors', type: 'circle', source: 'sponsors',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 7, 14, 12, 17, 15],
        'circle-color': ['match', ['get', 'state'], 'open', '#1f9d55', '#9aa0a6'],
        'circle-stroke-color': '#b5472f',
        'circle-stroke-width': 3,
        'circle-opacity': ['case', ['get', 'dim'], 0.3, 1],
        'circle-stroke-opacity': ['case', ['get', 'dim'], 0.3, 1],
      },
    });

    for (const id of ['places', 'sponsors']) {
      map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; });
    }
    map.on('click', 'places', (e) => {
      const f = e.features && e.features[0];
      const place = f && byId.get(f.properties.id);
      if (!place) return;
      new maplibregl.Popup({ offset: 12, maxWidth: '280px' })
        .setLngLat([place.lon, place.lat]).setDOMContent(popupNode(place)).addTo(map);
    });
    map.on('click', 'sponsors', (e) => {
      const f = e.features && e.features[0];
      const s = f && sponsorById.get(f.properties.id);
      if (!s) return;
      new maplibregl.Popup({ offset: 16, maxWidth: '300px' })
        .setLngLat([s.lon, s.lat]).setDOMContent(sponsorPopupNode(s)).addTo(map);
    });

    mapReady = true;
    render(true);
  });
}

// ---------- start ----------
async function loadJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function init() {
  buildDayButtons();
  setupSunset();
  jumpToNow(); // day/time = "now" in Arizona

  try {
    places = await loadJson('data/places.json');
    places.forEach((p) => byId.set(p.id, p));
  } catch (err) {
    showMessage('Could not load data/places.json. Run "node fetch-places.mjs" first, then reload.');
    console.error(err);
  }

  // optional layers: they only appear if build-demo.mjs has been run
  try {
    sponsors = await loadJson('data/sponsors.json');
    sponsors.forEach((s) => {
      sponsorById.set(s.id, s);
      if (s.hostId) hostIds.add(s.hostId);
    });
    buildFilters();
  } catch (err) {
    console.info('No sample sponsors yet (run node build-demo.mjs).', err.message);
  }

  if (sponsors.length) {
    try {
      const t = await loadJson('data/tour.json');
      let routeCoords = null;
      try { routeCoords = (await loadJson('data/route.json')).coordinates; } catch { /* optional */ }
      t.path = buildPath(t, routeCoords);
      tour = t;
      tourBtn.hidden = false;
    } catch (err) {
      console.info('No tour yet (run node build-demo.mjs).', err.message);
    }
  }

  startMap();
  render(true);
}

init();
