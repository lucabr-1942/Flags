// Builds data/flags.json, data/world.json and copies the flag images.
// Run from the repository root:  node build/build.js
// Needs (in /tmp/build or any folder on NODE_PATH): i18n-iso-countries world-atlas@2 topojson-client d3-geo d3-array flag-icons@7.7.0

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const NM = process.env.BUILD_MODULES || '/tmp/build/node_modules';
const req = (m) => require(path.join(NM, m));

const iso = req('i18n-iso-countries');
const topojson = req('topojson-client');
const d3 = req('d3-geo');
const world = JSON.parse(fs.readFileSync(path.join(NM, 'world-atlas/countries-50m.json'), 'utf8'));
const FLAG_SRC = path.join(NM, 'flag-icons/flags/4x3');

const entries = require('./entries.js');
const content = {};
for (const f of fs.readdirSync(path.join(__dirname, 'content'))) {
  if (!f.endsWith('.js')) continue;
  for (const [code, obj] of Object.entries(require(path.join(__dirname, 'content', f)))) content[code] = Object.assign(content[code] || {}, obj);
}
const lookalikes = require('./lookalikes.js');

// Places with no shape of their own in the map data get a dot.
const POINTS = {
  'tv': [179.2, -8.52], 'gi': [-5.35, 36.14], 'tk': [-171.85, -9.2], 'cx': [105.62, -10.49],
  'cc': [96.87, -12.16], 'mq': [-61.02, 14.64], 'gb-eng': [-1.5, 52.6], 'gb-sct': [-4.2, 56.8],
  'gb-wls': [-3.7, 52.3]
};
// Map ids that differ from the usual numeric code, or that sit inside another country's shape.
const PARENT = { 'gb-eng': '826', 'gb-sct': '826', 'gb-wls': '826', 'mq': '250' };
const NAME_MATCH = { 'xk': 'Kosovo' };
// Map shapes that are not in the list, folded into a country that is.
const FOLD = { 'Somaliland': 'so', 'N. Cyprus': 'cy', 'Siachen Glacier': 'in', 'St-Martin': 'fr', 'St-Barthélemy': 'fr' };

const geoms = world.objects.countries.geometries;
const codeOfGeom = new Array(geoms.length).fill(null);
const geomOfCode = {};

for (const [code, name, region, fame, aliases, type] of entries) {
  let idx = -1;
  if (NAME_MATCH[code]) idx = geoms.findIndex(g => g.properties.name === NAME_MATCH[code]);
  else if (!POINTS[code]) {
    const a2 = code === 'sh-hl' ? 'SH' : code.toUpperCase();
    const num = iso.alpha2ToNumeric(a2);
    if (num) idx = geoms.findIndex(g => g.id === num);
    if (idx === -1) console.warn('No map shape for', code, name, num);
  }
  if (idx >= 0) { codeOfGeom[idx] = code; geomOfCode[code] = idx; }
}
geoms.forEach((g, i) => { if (!codeOfGeom[i] && FOLD[g.properties.name]) codeOfGeom[i] = FOLD[g.properties.name]; });

const neighbourIdx = topojson.neighbors(geoms);
const fc = topojson.feature(world, world.objects.countries);

const NAMED = { red: '#ff0000', white: '#ffffff', black: '#000000', blue: '#0000ff', green: '#008000', yellow: '#ffff00', gold: '#ffd700', navy: '#000080', maroon: '#800000', orange: '#ffa500', lime: '#00ff00', silver: '#c0c0c0', gray: '#808080', grey: '#808080', purple: '#800080', brown: '#a52a2a', aqua: '#00ffff', teal: '#008080' };
function colours(svg) {
  const found = new Set();
  const re = /(?:fill|stop-color)\s*[:=]\s*"?\s*(#[0-9a-fA-F]{3,6}\b|[a-zA-Z]+)/g;
  let m;
  while ((m = re.exec(svg))) {
    let c = m[1].toLowerCase();
    if (c[0] !== '#') { if (!NAMED[c]) continue; c = NAMED[c]; }
    if (c.length === 4) c = '#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3];
    found.add(c);
  }
  return [...found];
}

// The biggest piece of a country, so France centres on France and not on French Guiana.
function mainShape(feature) {
  const g = feature.geometry;
  if (!g || g.type !== 'MultiPolygon') return feature;
  let best = null, bestArea = -1;
  for (const coords of g.coordinates) {
    const poly = { type: 'Feature', geometry: { type: 'Polygon', coordinates: coords } };
    const a = d3.geoArea(poly);
    if (a > bestArea && a < 2 * Math.PI) { bestArea = a; best = poly; }
  }
  return best || feature;
}

fs.mkdirSync(path.join(ROOT, 'flags'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });

const out = [];
const missing = [];
for (const [code, name, region, fame, aliases, type] of entries) {
  const svg = fs.readFileSync(path.join(FLAG_SRC, code + '.svg'), 'utf8');
  fs.writeFileSync(path.join(ROOT, 'flags', code + '.svg'), svg);
  const cols = colours(svg);
  const rec = { c: code, n: name, a: aliases, r: region, f: fame, t: type };

  if (geomOfCode[code] !== undefined) {
    const i = geomOfCode[code];
    rec.m = geoms[i].id || geoms[i].properties.name;
    const main = mainShape(fc.features[i]);
    rec.ctr = d3.geoCentroid(main).map(v => Math.round(v * 100) / 100);
    rec.bb = d3.geoBounds(main).flat().map(v => Math.round(v * 100) / 100);
    const nb = new Set();
    for (const j of neighbourIdx[i]) { const nc = codeOfGeom[j]; if (nc && nc !== code) nb.add(nc); }
    rec.nb = [...nb];
  } else {
    rec.pt = POINTS[code];
    rec.ctr = POINTS[code];
    if (PARENT[code]) rec.m = PARENT[code];
    rec.nb = [];
  }
  // Spot the fake only on flags with detail, so a colour swap can't turn into another real flag.
  rec.fake = cols.length >= 2 && (svg.length > 1200 || cols.length >= 4);

  const k = content[code];
  if (k) Object.assign(rec, k); else missing.push(code);
  out.push(rec);
}

// Fix-ups for borders the map data gets wrong or that are worth adding.
const byCode = Object.fromEntries(out.map(r => [r.c, r]));
const addNb = (a, b) => { if (!byCode[a].nb.includes(b)) byCode[a].nb.push(b); if (!byCode[b].nb.includes(a)) byCode[b].nb.push(a); };
addNb('gb-eng', 'gb-sct'); addNb('gb-eng', 'gb-wls');

const data = { version: 1, flags: out, lookalikes };
fs.writeFileSync(path.join(ROOT, 'data', 'flags.json'), JSON.stringify(data));

// World map for the app: keep only what it needs.
const slim = JSON.parse(JSON.stringify(world));
slim.objects.countries.geometries.forEach(g => { g.properties = { name: g.properties.name }; });
delete slim.objects.land;
fs.writeFileSync(path.join(ROOT, 'data', 'world.json'), JSON.stringify(slim));

console.log('Flags:', out.length, ' with content:', out.length - missing.length);
if (missing.length) console.log('Missing content:', missing.join(' '));
console.log('Fakeable:', out.filter(r => r.fake).length);

// Offline support: a service worker that keeps every file on the phone.
const crypto = require('crypto');
const listFiles = (dir) => fs.readdirSync(path.join(ROOT, dir)).filter(f => !f.startsWith('.')).map(f => dir + '/' + f);
const files = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  ...listFiles('lib'), ...listFiles('data'), ...listFiles('icons'), ...listFiles('flags')];
const hash = crypto.createHash('sha1');
for (const f of files) if (f !== './') hash.update(fs.readFileSync(path.join(ROOT, f)));
const version = hash.digest('hex').slice(0, 10);
const sw = `// Generated by build/build.js. Keeps the app working offline.
const CACHE = 'flags-${version}';
const FILES = ${JSON.stringify(files)};

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('index.html').then((r) => r || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req)));
});
`;
fs.writeFileSync(path.join(ROOT, 'sw.js'), sw);
console.log('Service worker version', version, 'with', files.length, 'files');
