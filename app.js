'use strict';

/* ---------- Basics ---------- */

const $ = (id) => document.getElementById(id);
const STORE = 'flagsapp.v1';
const REGIONS = [
  ['AF', 'Africa'], ['ME', 'Middle East'], ['AS', 'Asia'], ['EU', 'Europe'],
  ['NA', 'North and Central America'], ['CB', 'Caribbean'], ['SA', 'South America'], ['OC', 'Oceania']
];
const REGION_NAME = Object.fromEntries(REGIONS);
const TYPE_LABEL = { c: '', p: 'Partly recognised', t: 'Territory', h: 'Part of the United Kingdom' };
const REVIEW_GAPS = [3, 7, 14, 30, 60, 90, 120];
const PLACEMENT_SIZE = 24;

let FLAGS = [];
let BY = {};
let GROUPS = [];
let GROUPS_OF = {};
let NAMES = [];
let WORLD = null;
let FEAT_BY_M = {};
let S = null;
let Q = null;
let screen = 'loading';
let pendingReload = false;

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (a) => a[Math.floor(Math.random() * a.length)];

function today() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
}

function show(id) {
  for (const s of document.querySelectorAll('main > section')) s.hidden = s.id !== id;
  screen = id;
  clearFlash();
  window.scrollTo(0, 0);
  if (id === 'home' && pendingReload) location.reload();
}

let toastTimer = null;
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2000);
}

/* ---------- Saved progress ---------- */

function freshState() {
  return { placed: false, points: 0, quiet: false, cards: {} };
}
function load() {
  try {
    const raw = localStorage.getItem(STORE);
    S = raw ? Object.assign(freshState(), JSON.parse(raw)) : freshState();
  } catch (e) {
    S = freshState();
  }
}
function save() {
  try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) { /* storage full or blocked */ }
}
function card(code) {
  if (!S.cards[code]) S.cards[code] = { seen: 0, right: 0, wrong: 0, days: [], known: false, step: 0, due: null, last: null };
  return S.cards[code];
}
function status(code) {
  const k = S.cards[code];
  if (!k || !k.seen) return 'new';
  return k.known ? 'known' : 'learn';
}
function knownIn(codes) { return codes.filter((c) => status(c) === 'known').length; }

function levelInfo(points) {
  // Level 2 at 100 points, level 3 at 300, level 4 at 600, and so on.
  let level = 1, need = 100, start = 0;
  while (points >= start + need) { start += need; level++; need = level * 100; }
  return { level, into: points - start, need };
}
function addPoints(n) {
  const before = levelInfo(S.points).level;
  S.points += n;
  const after = levelInfo(S.points).level;
  if (after > before) toast('Level ' + after + '!');
}

/* ---------- Answer matching ---------- */

function norm(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[’'`]/g, '').replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\bsaint\b/g, 'st').replace(/\s+/g, ' ').trim();
}
const FILLER = /^(?:(?:i think|i guess|maybe|its|it s|it is|is it|thats|that s|that is|the flag of|flag of|um|uh|er|erm|oh|okay|ok|the)\s+)+/;
function clean(s) { return norm(s).replace(FILLER, '').replace(/\s+(?:maybe|i think)$/, '').trim(); }

// Names that fairly belong to more than one flag.
const SHARED = { 'congo': ['cg', 'cd'], 'virgin islands': ['vg', 'vi'] };

function buildNames() {
  NAMES = [];
  for (const f of FLAGS) {
    for (const nm of [f.n, ...(f.a || []), ...(f.v || [])]) NAMES.push({ code: f.c, name: clean(nm) });
  }
  for (const [nm, codes] of Object.entries(SHARED)) for (const c of codes) NAMES.push({ code: c, name: nm });
}

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

// Returns the flag codes an answer points to, or null.
function matchAnswer(text) {
  const t = clean(text || '');
  if (!t) return null;
  const exact = NAMES.filter((x) => x.name === t);
  if (exact.length) return [...new Set(exact.map((x) => x.code))];
  // A name said inside a longer sentence, like "I reckon Kuwait".
  const padded = ' ' + t + ' ';
  const inside = NAMES.filter((x) => x.name.length >= 4 && padded.includes(' ' + x.name + ' '));
  if (inside.length) {
    const longest = Math.max(...inside.map((x) => x.name.length));
    return [...new Set(inside.filter((x) => x.name.length === longest).map((x) => x.code))];
  }
  // Close spellings. An exact name always wins first, so Niger never counts as Nigeria.
  let best = Infinity, codes = [];
  for (const x of NAMES) {
    const L = x.name.length;
    const limit = L <= 4 ? 0 : L <= 6 ? 1 : L <= 10 ? 2 : 3;
    if (Math.abs(L - t.length) > limit) continue;
    const d = lev(t, x.name);
    if (d > limit) continue;
    if (d < best) { best = d; codes = [x.code]; } else if (d === best) codes.push(x.code);
  }
  return codes.length ? [...new Set(codes)] : null;
}

function judge(texts, target) {
  let guess = null;
  for (const t of texts) {
    const codes = matchAnswer(t);
    if (codes && codes.includes(target)) return { right: true };
    if (codes && !guess) guess = codes[0];
  }
  return { right: false, guess };
}

/* ---------- Practice sets ---------- */

function setCodes(key) {
  if (key === 'mix') return FLAGS.map((f) => f.c);
  if (key === 'miss') {
    return FLAGS.filter((f) => S.cards[f.c] && S.cards[f.c].wrong > 0 && !S.cards[f.c].known)
      .sort((a, b) => S.cards[b.c].wrong - S.cards[a.c].wrong).map((f) => f.c);
  }
  if (key === 'look') return [...new Set(GROUPS.flatMap((g) => g.ids))].filter((c) => BY[c]);
  if (key === 'terr') return FLAGS.filter((f) => f.t === 't' || f.t === 'h').map((f) => f.c);
  return FLAGS.filter((f) => f.r === key && (f.t === 'c' || f.t === 'p')).map((f) => f.c);
}
function setLabel(key) {
  return { mix: 'Mix for me', miss: 'Ones I keep missing', look: 'Look-alikes', terr: 'Territories and UK nations' }[key] || REGION_NAME[key];
}

/* ---------- Home ---------- */

function renderHome() {
  const all = FLAGS.map((f) => f.c);
  const known = knownIn(all);
  $('knownNum').textContent = known;
  $('knownLbl').textContent = 'of ' + all.length + ' flags known';
  $('knownBar').style.width = Math.round((known / all.length) * 100) + '%';
  const li = levelInfo(S.points);
  $('pointsNum').textContent = S.points;
  $('pointsLbl').textContent = 'points · ' + (li.need - li.into) + ' to level ' + (li.level + 1);
  $('levelBar').style.width = Math.round((li.into / li.need) * 100) + '%';
  $('levelPill').textContent = 'Level ' + li.level;

  const sets = $('sets');
  sets.innerHTML = '';
  const keys = ['mix'];
  if (setCodes('miss').length) keys.push('miss');
  keys.push('look', ...REGIONS.map((r) => r[0]), 'terr');
  for (const key of keys) {
    const codes = setCodes(key);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'set' + (key === 'mix' ? ' main' : '');
    const nm = document.createElement('span'); nm.className = 'name'; nm.textContent = setLabel(key);
    const ct = document.createElement('span'); ct.className = 'count';
    ct.textContent = key === 'miss' ? codes.length + ' to work on' : knownIn(codes) + ' of ' + codes.length;
    b.append(nm, ct);
    b.addEventListener('click', () => startPractice(key));
    sets.append(b);
  }
  $('quietToggle').classList.toggle('on', !!S.quiet);
  drawWorld();
  show('home');
}

/* ---------- Maps ---------- */

const MAP_COL = { known: '#2e9e5b', learn: '#e0a43a', new: '#dedee4' };

function featureKey(f) { return f.id || f.properties.name; }

function drawWorld() {
  const svg = $('worldmap');
  if (!WORLD) return;
  const W = 640, H = 330;
  const feats = WORLD.features.filter((f) => featureKey(f) !== '010');
  const proj = d3.geoEqualEarth().fitExtent([[6, 6], [W - 6, H - 6]], { type: 'FeatureCollection', features: feats });
  const path = d3.geoPath(proj);
  const owner = {};
  for (const f of FLAGS) if (f.m && !f.pt) owner[f.m] = f.c;
  let out = '';
  for (const ft of feats) {
    const code = owner[featureKey(ft)];
    const fill = code ? MAP_COL[status(code)] : '#ececf0';
    out += '<path d="' + path(ft) + '" fill="' + fill + '" stroke="#fff" stroke-width="0.4"/>';
  }
  // Small places get a dot once they've been seen, so they don't vanish.
  for (const f of FLAGS) {
    const st = status(f.c);
    if (st === 'new') continue;
    const tiny = f.pt || (f.bb && Math.abs(f.bb[2] - f.bb[0]) < 2.5 && Math.abs(f.bb[3] - f.bb[1]) < 2.5);
    if (!tiny) continue;
    const p = proj(f.ctr);
    if (p) out += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3" fill="' + MAP_COL[st] + '" stroke="#fff" stroke-width="1"/>';
  }
  svg.innerHTML = out;
}

function drawCardMap(code) {
  const f = BY[code];
  const svg = $('cardMap');
  if (!WORLD) { svg.innerHTML = ''; return; }
  const W = 400, H = 300;
  const [lon, lat] = f.ctr;
  let span = 0;
  if (f.bb) {
    const [w, s, e, n] = f.bb;
    const lonSpan = e >= w ? e - w : e + 360 - w;
    span = Math.max(n - s, lonSpan * Math.cos((lat * Math.PI) / 180));
  }
  // Islands far from anything get zoomed out so there's land in view.
  const lonely = (f.pt || span < 1.5) && !(f.nb && f.nb.length) && f.t !== 'h';
  const view = Math.min(150, Math.max(lonely ? 75 : 14, span * 2.6));
  const half = Math.min((view / 2) * (Math.PI / 180), 1.45);
  const proj = d3.geoOrthographic().rotate([-lon, -lat]).scale((W * 0.5) / Math.sin(half)).translate([W / 2, H / 2]).clipAngle(90);
  const path = d3.geoPath(proj);
  const nb = new Set(f.nb || []);
  const nbM = new Set();
  for (const c of nb) if (BY[c] && BY[c].m && !BY[c].pt) nbM.add(BY[c].m);
  let out = '<path d="' + path({ type: 'Sphere' }) + '" fill="#d6e6f5"/>';
  for (const ft of WORLD.features) {
    const key = featureKey(ft);
    const d = path(ft);
    if (!d) continue;
    let fill = '#f3f0e8';
    if (key === f.m && !f.pt) fill = '#e8643c';
    else if (key === f.m && f.pt) fill = '#f6d2bf';
    else if (nbM.has(key)) fill = '#f6d2bf';
    out += '<path d="' + d + '" fill="' + fill + '" stroke="#b9b2a3" stroke-width="0.5"/>';
  }
  const small = f.pt || span < 1.5;
  if (small) {
    const p = proj(f.ctr);
    if (p) {
      out += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="13" fill="none" stroke="#e8643c" stroke-width="2.5"/>';
      out += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="5" fill="#e8643c" stroke="#fff" stroke-width="1.5"/>';
    }
  }
  svg.innerHTML = out;
  svg.setAttribute('aria-label', 'Map showing where ' + f.n + ' is');
}

/* ---------- Spot the fake ---------- */

const colourCtx = document.createElement('canvas').getContext('2d');
function toHex(c) {
  colourCtx.fillStyle = '#010203';
  colourCtx.fillStyle = c;
  const v = colourCtx.fillStyle;
  if (v === '#010203' && c.toLowerCase() !== '#010203') return null;
  return v.startsWith('#') ? v : null;
}
const TOKEN = /((?:fill|stop-color|stroke)\s*(?:=\s*"|:\s*))(#[0-9a-fA-F]{3,8}\b|[a-zA-Z]+)/g;

function hexToRgb(h) { return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); }
function rgbToHex(r, g, b) { return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }
function colourGap(a, b) { const x = hexToRgb(a), y = hexToRgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); }
function hueTurn(hex, deg) {
  let [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  if (s < 0.2) return null;
  h = (h + deg) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return rgbToHex((r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255);
}
function recolour(svg, mapping) {
  return svg.replace(TOKEN, (all, pre, tok) => {
    const h = toHex(tok);
    return h && mapping[h] ? pre + mapping[h] : all;
  });
}
const svgCache = {};
async function svgText(code) {
  if (!svgCache[code]) svgCache[code] = await (await fetch('flags/' + code + '.svg')).text();
  return svgCache[code];
}
const asDataUri = (svg) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

// Spot the fake: every fake is drawn and compared with the real flag pixel by pixel,
// so a fake that looks the same as the real one (or the other fake) is never used.
const DW = 480, DH = 360;
const MIN_CHANGE = 0.04;

function loadImg(src) {
  return new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = src; });
}
async function rasterise(src) {
  const img = await loadImg(src);
  const c = document.createElement('canvas'); c.width = DW; c.height = DH;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, DW, DH);
  x.drawImage(img, 0, 0, DW, DH);
  return x.getImageData(0, 0, DW, DH);
}
function pixelDiff(a, b) {
  const mask = new Uint8Array(DW * DH);
  let n = 0;
  for (let i = 0, p = 0; i < a.data.length; i += 4, p++) {
    const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    if (d > 40) { mask[p] = 1; n++; }
  }
  return { frac: n / (DW * DH), mask };
}

function colourName(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d < 0.1) return l > 0.85 ? 'white' : l < 0.2 ? 'black' : 'grey';
  if (l < 0.1) return 'black';
  if (l > 0.94) return 'white';
  let h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 12 || h >= 340) return l < 0.3 ? 'maroon' : l > 0.75 ? 'pink' : 'red';
  if (h < 40) return l < 0.33 ? 'brown' : 'orange';
  if (h < 68) return 'yellow';
  if (h < 172) return l < 0.22 ? 'dark green' : 'green';
  if (h < 200) return 'turquoise';
  if (h < 255) return l > 0.62 ? 'light blue' : l < 0.28 ? 'dark blue' : 'blue';
  if (h < 300) return 'purple';
  return 'pink';
}
function swapText(a, b) {
  const na = colourName(a), nb = colourName(b);
  return na === nb ? 'Two shades of ' + na + ' are swapped' : 'The ' + na + ' and ' + nb + ' are swapped';
}
function turnText(a, b) {
  const na = colourName(a), nb = colourName(b);
  return na === nb ? 'The ' + na + ' is a different shade' : 'The ' + na + ' is changed to ' + nb;
}

async function makeFakes(code) {
  const svg = await svgText(code);
  const found = new Set();
  svg.replace(TOKEN, (all, pre, tok) => { const h = toHex(tok); if (h) found.add(h); return all; });
  const cols = [...found];
  const candidates = [];
  for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) {
    if (colourGap(cols[i], cols[j]) > 90) candidates.push({ map: { [cols[i]]: cols[j], [cols[j]]: cols[i] }, desc: swapText(cols[i], cols[j]) });
  }
  for (const c of cols) {
    const t = hueTurn(c, 150);
    if (t && colourGap(c, t) > 90) candidates.push({ map: { [c]: t }, desc: turnText(c, t) });
  }
  shuffle(candidates);

  const realSrc = asDataUri(svg);
  const realPx = await rasterise(realSrc);
  const fakes = [];
  for (const cand of candidates.slice(0, 12)) {
    if (fakes.length === 2) break;
    const src = asDataUri(recolour(svg, cand.map));
    const px = await rasterise(src);
    const vsReal = pixelDiff(realPx, px);
    if (vsReal.frac < MIN_CHANGE) continue;
    if (fakes.some((f) => pixelDiff(f.px, px).frac < MIN_CHANGE)) continue;
    fakes.push({ src, px, mask: vsReal.mask, desc: cand.desc });
  }
  if (fakes.length < 2) return null;
  return { real: realSrc, fakes };
}

// The fake exactly as she saw it, with a pink ring drawn just outside every part that was changed.
function highlightFake(fake) {
  const c = document.createElement('canvas'); c.width = DW; c.height = DH;
  const x = c.getContext('2d');
  const out = x.createImageData(DW, DH);
  const src = fake.px.data, m = fake.mask, o = out.data;
  const R = 5;
  const nearChange = (p) => {
    const px = p % DW, py = (p / DW) | 0;
    for (let dy = -R; dy <= R; dy++) {
      const ny = py + dy;
      if (ny < 0 || ny >= DH) continue;
      for (let dx = -R; dx <= R; dx++) {
        const nx = px + dx;
        if (nx >= 0 && nx < DW && m[ny * DW + nx]) return true;
      }
    }
    return false;
  };
  for (let p = 0, i = 0; p < m.length; p++, i += 4) {
    if (!m[p] && nearChange(p)) { o[i] = 255; o[i + 1] = 0; o[i + 2] = 160; }
    else { o[i] = src[i]; o[i + 1] = src[i + 1]; o[i + 2] = src[i + 2]; }
    o[i + 3] = 255;
  }
  x.putImageData(out, 0, 0);
  return c.toDataURL('image/png');
}

/* ---------- Quiz ---------- */

function startPlacement() {
  const countries = FLAGS.filter((f) => f.t === 'c');
  const byFame = (n) => shuffle(countries.filter((f) => f.f === n).map((f) => f.c));
  const list = [...byFame(1).slice(0, 8), ...byFame(2).slice(0, 10), ...byFame(3).slice(0, 6)];
  Q = newSession('placement', list, 'Quick start');
  Q.placement = list;
  Q.placementRight = 0;
  nextQuestion();
}

function startPractice(key) {
  const codes = setCodes(key);
  if (!codes.length) { toast('Nothing here yet'); return; }
  Q = newSession('practice', codes, setLabel(key));
  Q.key = key;
  nextQuestion();
}

function newSession(mode, codes, label) {
  return { mode, set: codes, label, counter: 0, retries: [], done: new Set(), current: null, last: null, attempt: 1, hinted: false, busy: false, firstGuess: null };
}

function pickNext() {
  Q.counter++;
  const lastCode = Q.current;
  if (Q.mode === 'placement') {
    const code = Q.placement[Q.counter - 1];
    return code ? { code } : null;
  }
  const ri = Q.retries.findIndex((r) => r.at <= Q.counter && r.code !== lastCode);
  if (ri >= 0) return { code: Q.retries.splice(ri, 1)[0].code };

  if (Q.counter % 7 === 0) {
    const cand = Q.set.filter((c) => BY[c].fake && S.cards[c] && S.cards[c].seen && c !== lastCode);
    if (cand.length) return { code: pick(cand), fake: true };
  }

  const t = today();
  const avail = Q.set.filter((c) => c !== lastCode && !Q.done.has(c));
  const due = avail.filter((c) => S.cards[c] && S.cards[c].seen && S.cards[c].due && S.cards[c].due <= t)
    .sort((a, b) => (S.cards[a].due < S.cards[b].due ? -1 : 1));
  if (due.length) return { code: pick(due.slice(0, 3)) };

  const fresh = avail.filter((c) => !S.cards[c] || !S.cards[c].seen);
  if (fresh.length) {
    const easiest = Math.min(...fresh.map((c) => BY[c].f));
    return { code: pick(fresh.filter((c) => BY[c].f === easiest)) };
  }

  let rest = avail.length ? avail : Q.set.filter((c) => c !== lastCode);
  if (!avail.length) Q.done.clear();
  if (!rest.length) rest = Q.set;
  const order = (c) => (status(c) === 'known' ? 1 : 0);
  rest = rest.slice().sort((a, b) => order(a) - order(b) || ((S.cards[a] && S.cards[a].last) || '') .localeCompare((S.cards[b] && S.cards[b].last) || ''));
  return { code: rest[0] };
}

function nextQuestion() {
  if (Q.current && !Q.wasFake) Q.last = Q.current;
  const item = pickNext();
  if (!item) { finishPlacement(); return; }
  if (item.fake) { showFake(item.code); return; }
  showQuestion(item.code);
}

function quizHeader() {
  if (Q.mode === 'placement') $('quizProgress').textContent = 'Quick start · flag ' + Q.counter + ' of ' + Q.placement.length;
  else $('quizProgress').textContent = Q.label + ' · ' + knownIn(Q.set) + ' of ' + Q.set.length + ' known';
  const chip = $('lastChip');
  if (Q.last && Q.mode === 'practice') { chip.hidden = false; chip.textContent = '‹ ' + BY[Q.last].n; } else chip.hidden = true;
  $('quietQuick').classList.toggle('on', !!S.quiet);
}

function showQuestion(code) {
  Q.current = code; Q.wasFake = false; Q.attempt = 1; Q.hinted = false; Q.busy = false; Q.firstGuess = null;
  $('qNormal').hidden = false; $('qFake').hidden = true;
  $('qFlag').src = 'flags/' + code + '.svg';
  clearFeedback();
  clearFlash();
  $('qHeard').textContent = '';
  $('qHint').hidden = true;
  $('answerInput').value = '';
  $('hintBtn').hidden = Q.mode === 'placement' || !BY[code].h;
  $('hintBtn').disabled = false;
  $('qPrompt').textContent = BY[code].t === 't' ? 'Which territory is this?' : BY[code].t === 'h' ? 'Which UK nation is this?' : 'Which country is this?';
  renderAnswerMode();
  quizHeader();
  show('quiz');
}

function renderAnswerMode() {
  $('qTyped').hidden = !!S.quiet;
  $('qChoices').hidden = !S.quiet;
  if (S.quiet) renderChoices();
}

function renderChoices() {
  const code = Q.current;
  if (!Q.choices || Q.choicesFor !== code) {
    const pool = [];
    for (const g of GROUPS_OF[code] || []) for (const c of g.ids) if (c !== code && BY[c]) pool.push(c);
    const sameRegion = shuffle(FLAGS.filter((f) => f.r === BY[code].r && f.c !== code).map((f) => f.c));
    const others = shuffle(FLAGS.filter((f) => f.c !== code).map((f) => f.c));
    const picks = [];
    for (const c of [...shuffle(pool), ...sameRegion, ...others]) { if (!picks.includes(c)) picks.push(c); if (picks.length === 3) break; }
    Q.choices = shuffle([code, ...picks]);
    Q.choicesFor = code;
    Q.wrongChoices = new Set();
  }
  const box = $('qChoices');
  box.innerHTML = '';
  for (const c of Q.choices) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'choice' + (Q.wrongChoices.has(c) ? ' wrong' : '');
    b.disabled = Q.wrongChoices.has(c);
    b.textContent = BY[c].n;
    b.addEventListener('click', () => {
      if (Q.busy) return;
      if (c === Q.current) { b.classList.add('right'); onRight(); }
      else { Q.wrongChoices.add(c); b.classList.add('wrong'); b.disabled = true; onWrong(c); }
    });
    box.append(b);
  }
}

function submitAnswer(texts) {
  if (Q.busy) return;
  texts = texts.filter((t) => t && t.trim());
  if (!texts.length) return;
  const r = judge(texts, Q.current);
  if (r.right) onRight(); else onWrong(r.guess);
}

function onRight() {
  Q.busy = true;
  const code = Q.current;
  const f = BY[code];
  if (Q.mode === 'placement') {
    record(code, 'clean');
    Q.placementRight++;
    addPoints(10);
    feedback('Correct! ' + f.n, 'ok', 10);
  } else {
    const clean = Q.attempt === 1 && !Q.hinted;
    const becameKnown = record(code, clean ? 'clean' : 'helped');
    addPoints(clean ? 10 : 5);
    if (!clean) queueRetry(code);
    feedback('Correct! ' + f.n, 'ok', clean ? 10 : 5);
    if (becameKnown) setTimeout(() => toast(f.n + ' is now known'), 300);
  }
  save();
  Q.done.add(code);
  setTimeout(nextQuestion, 1200);
}

function onWrong(guess) {
  const code = Q.current;
  if (Q.mode === 'placement') {
    Q.busy = true;
    feedback('It’s ' + BY[code].n, 'bad');
    setTimeout(nextQuestion, 1800);
    return;
  }
  if (Q.attempt === 1) {
    Q.attempt = 2;
    Q.firstGuess = guess;
    feedback(guess ? 'Not ' + BY[guess].n + '. Have another go.' : 'Not quite. Have another go.', 'bad');
    const inp = $('answerInput');
    inp.select();
    return;
  }
  missed(code, guess || Q.firstGuess);
}

function dontKnow() {
  if (Q.busy) return;
  if (Q.mode === 'placement') { onWrong(null); return; }
  missed(Q.current, Q.firstGuess);
}

function missed(code, guess) {
  Q.busy = true;
  record(code, 'miss');
  queueRetry(code);
  save();
  Q.done.add(code);
  showCard(code, { guess: guess && guess !== code ? guess : null, from: 'quiz' });
}

function queueRetry(code) {
  if (Q.set.length < 5) return;
  Q.retries.push({ code, at: Q.counter + 3 + Math.floor(Math.random() * 3) });
}

const TICK = '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const CROSS = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

// Big result banner, plus a coloured border round the whole screen.
function feedback(text, kind, pts, el) {
  el = el || $('qFeedback');
  el.className = 'feedback ' + kind;
  el.innerHTML = kind === 'ok' ? TICK : CROSS;
  const span = document.createElement('span');
  span.textContent = text;
  el.append(span);
  if (pts) { const p = document.createElement('span'); p.className = 'pts'; p.textContent = '+' + pts; el.append(p); }
  flash(kind);
}
function clearFeedback(el) { el = el || $('qFeedback'); el.className = 'feedback'; el.innerHTML = ''; }

let flashTimer = null;
function flash(kind) {
  const f = $('flash');
  f.className = 'flash ' + kind;
  f.hidden = false;
  clearTimeout(flashTimer);
  if (kind === 'bad') flashTimer = setTimeout(clearFlash, 1300);
}
function clearFlash() { clearTimeout(flashTimer); const f = $('flash'); if (f) f.hidden = true; }

// Returns true when this answer made the flag "known".
function record(code, kind) {
  const k = card(code);
  const t = today();
  k.seen++;
  k.last = t;
  if (kind === 'clean') {
    k.right++;
    if (!k.days.includes(t)) k.days.push(t);
    k.days = k.days.slice(-5);
    const was = k.known;
    if (k.days.length >= 2) k.known = true;
    if (k.known) { k.step = was ? Math.min(k.step + 1, REVIEW_GAPS.length - 1) : 0; k.due = addDays(t, REVIEW_GAPS[k.step]); }
    else k.due = addDays(t, 1);
    return !was && k.known;
  }
  if (kind === 'helped') { k.right++; k.due = addDays(t, 1); return false; }
  k.wrong++;
  k.due = addDays(t, 1);
  if (k.known) { k.known = false; k.days = k.days.slice(-1); k.step = 0; }
  return false;
}

function useHint() {
  if (Q.busy || Q.hinted) return;
  Q.hinted = true;
  const f = BY[Q.current];
  $('qHint').textContent = f.h + ' It starts with “' + f.n[0] + '”.';
  $('qHint').hidden = false;
  $('hintBtn').disabled = true;
}

function finishPlacement() {
  S.placed = true;
  save();
  const n = Q.placementRight;
  $('sumNum').textContent = n + ' / ' + Q.placement.length;
  $('sumTitle').textContent = n >= 18 ? 'Great start!' : n >= 10 ? 'Nice start!' : 'Good start!';
  $('sumText').textContent = n
    ? 'Each one you knew needs one more right answer on another day to count as known.'
    : 'Every flag from here is a new one to learn. They’ll start with the easier ones.';
  $('sumGo').textContent = 'Start practising';
  show('summary');
}

/* Spot the fake */

async function showFake(code) {
  Q.current = code; Q.wasFake = true; Q.busy = false;
  let set = null;
  try { set = await makeFakes(code); } catch (e) { set = null; }
  if (!set) { showQuestion(code); return; }
  $('qNormal').hidden = true; $('qFake').hidden = false;
  $('fakeName').textContent = 'Which one is the real ' + BY[code].n + '?';
  clearFeedback($('fakeFeedback'));
  clearFlash();
  $('fakeNext').hidden = true;
  const opts = shuffle([{ src: set.real, real: true }, ...set.fakes.map((f) => ({ src: f.src, real: false, fake: f }))]);
  const box = $('fakeChoices');
  box.innerHTML = '';
  const els = [];
  for (const o of opts) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fakebtn';
    const img = document.createElement('img'); img.src = o.src; img.alt = '';
    const cap = document.createElement('div'); cap.className = 'fake-cap'; cap.hidden = true;
    b.append(img, cap);
    b.addEventListener('click', () => {
      if (Q.busy) return;
      Q.busy = true;
      revealFakes(opts, els, o);
      if (o.real) { addPoints(5); save(); feedback('Yes! That’s the real ' + BY[code].n, 'ok', 5, $('fakeFeedback')); }
      else feedback('That one’s a fake', 'bad', 0, $('fakeFeedback'));
      $('fakeNext').hidden = false;
    });
    els.push({ b, img, cap });
    box.append(b);
  }
  quizHeader();
  show('quiz');
}

// After an answer: label every flag, and show what was changed on each fake.
function revealFakes(opts, els, picked) {
  opts.forEach((o, i) => {
    const { b, img, cap } = els[i];
    b.disabled = true;
    cap.hidden = false;
    cap.innerHTML = '';
    const title = document.createElement('div'); title.className = 'fake-title';
    const what = document.createElement('div'); what.className = 'fake-what';
    if (o.real) {
      b.classList.add('right');
      title.textContent = '✓ The real ' + BY[Q.current].n + (o === picked ? ' (your pick)' : '');
      what.textContent = 'This is how it really looks.';
    } else {
      b.classList.add(o === picked ? 'wrong' : 'fake');
      img.src = highlightFake(o.fake);
      title.textContent = '✗ Fake' + (o === picked ? ' (your pick)' : '');
      what.textContent = o.fake.desc + '. The changed parts are ringed in pink.';
    }
    cap.append(title, what);
  });
}

/* ---------- Voice ---------- */

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, listening = false;

function setupVoice() {
  const btn = $('micBtn');
  if (!Recognition) { btn.hidden = true; $('answerInput').placeholder = 'Type the country'; return; }
  rec = new Recognition();
  rec.lang = 'en-AU';
  rec.interimResults = false;
  rec.maxAlternatives = 5;
  rec.continuous = false;
  rec.onstart = () => { listening = true; btn.classList.add('listening'); $('qHeard').textContent = 'Listening…'; };
  rec.onend = () => { listening = false; btn.classList.remove('listening'); if ($('qHeard').textContent === 'Listening…') $('qHeard').textContent = ''; };
  rec.onresult = (e) => {
    const alts = Array.from(e.results[0]).map((a) => a.transcript);
    $('qHeard').textContent = 'Heard: ' + alts[0];
    $('answerInput').value = alts[0];
    submitAnswer(alts);
  };
  rec.onerror = (e) => {
    const msgs = {
      'not-allowed': 'The microphone is blocked. Tap the icon left of the web address, then Permissions, and allow the microphone.',
      'service-not-allowed': 'The microphone is blocked. Tap the icon left of the web address, then Permissions, and allow the microphone.',
      'network': 'Voice answers need internet. You can type instead.',
      'no-speech': 'Didn’t catch that. Tap the mic and try again.',
      'audio-capture': 'Couldn’t find a microphone.'
    };
    $('qHeard').textContent = msgs[e.error] || '';
  };
  btn.addEventListener('click', () => {
    if (Q && Q.busy) return;
    if (listening) { rec.stop(); return; }
    try { rec.start(); } catch (err) { /* already starting */ }
  });
}

/* ---------- Saying names out loud ---------- */

const TTS = 'speechSynthesis' in window ? window.speechSynthesis : null;
let VOICES = [];
function loadVoices() { if (TTS) VOICES = TTS.getVoices(); }
if (TTS) { loadVoices(); TTS.addEventListener('voiceschanged', loadVoices); }

// Some languages go by older codes on some phones.
const LANG_ALT = { nb: ['no', 'nn'], he: ['iw'], fil: ['tl'], id: ['in'], 'de-CH': ['de'], 'fr-CA': ['fr'], 'es-MX': ['es-US', 'es-419', 'es'], 'es-ES': ['es'], 'pt-PT': ['pt'], 'pt-BR': ['pt'], 'zh-HK': ['yue'], 'zh-TW': ['zh'], 'zh-CN': ['cmn', 'zh'], 'en-AU': ['en-GB', 'en'] };
function findVoice(lang) {
  if (!VOICES.length) return null;
  const norm = (l) => l.replace('_', '-').toLowerCase();
  const tries = [lang, ...(LANG_ALT[lang] || [])];
  for (const t of tries) {
    const exact = VOICES.find((v) => norm(v.lang) === t.toLowerCase());
    if (exact) return exact;
  }
  for (const t of tries) {
    const base = t.toLowerCase().split('-')[0];
    const loose = VOICES.find((v) => norm(v.lang).split('-')[0] === base);
    if (loose) return loose;
  }
  return null;
}
// True when the phone can say this language. Before the voice list arrives, assume it can.
function canSay(lang) { return !!TTS && (!VOICES.length || !!findVoice(lang)); }

function speak(text, lang, btn) {
  if (!TTS) return;
  TTS.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = findVoice(lang);
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = lang;
  u.rate = 0.85;
  if (btn) {
    btn.classList.add('playing');
    u.onend = u.onerror = () => btn.classList.remove('playing');
  }
  TTS.speak(u);
}

const SPEAKER = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';

function sayRow(label, name, native, sound, speakText, lang, langName) {
  const row = document.createElement('div'); row.className = 'say-row';
  const text = document.createElement('div'); text.className = 'say-text';
  const lab = document.createElement('div'); lab.className = 'say-label'; lab.textContent = label;
  const nm = document.createElement('div'); nm.className = 'say-name'; nm.textContent = name;
  if (native && native !== name) { const nat = document.createElement('span'); nat.className = 'say-native'; nat.textContent = native; nm.append(nat); }
  text.append(lab, nm);
  if (sound) { const s = document.createElement('div'); s.className = 'say-sound'; s.textContent = sound; text.append(s); }
  if (canSay(lang)) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'speak';
    b.setAttribute('aria-label', 'Hear ' + name);
    b.innerHTML = SPEAKER;
    b.addEventListener('click', () => speak(speakText, lang, b));
    row.append(b);
  } else if (TTS) {
    const n = document.createElement('div'); n.className = 'say-novoice';
    n.textContent = 'This phone doesn’t have ' + (/^[AEIOU]/.test(langName) ? 'an ' : 'a ') + langName + ' voice, so use the sound-out.';
    text.append(n);
  }
  row.append(text);
  return row;
}

function renderSay(f) {
  const box = $('cardSayRows');
  box.innerHTML = '';
  box.append(sayRow('In English', f.n, null, f.p || null, f.say || f.n, 'en-AU', 'English'));
  for (const [name, native, lang, sound, langName] of (f.L || [])) {
    box.append(sayRow('Locals say · ' + langName, name, native, sound, native, lang, langName));
  }
}

/* ---------- Facts, written live by Google's Gemini ---------- */

const KEY_STORE = 'flagsapp.geminiKey';
const MODEL_STORE = 'flagsapp.geminiModel';
// Tried in order until one works; the one that works is remembered.
const MODELS = ['gemini-flash-latest', 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'];
const MAX_MORE = 5;
let F = null;

function geminiKey() { try { return (localStorage.getItem(KEY_STORE) || '').trim(); } catch (e) { return ''; } }
const failure = (kind, msg) => Object.assign(new Error(msg || kind), { kind });

// One request to one model. Returns { ok, status, msg, text, cut }.
async function askModel(model, key, contents, signal) {
  let res;
  try {
    res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      // Newer models think before answering and that thinking counts towards this limit,
      // so it's set high enough that the answer itself never gets cut off.
      body: JSON.stringify({ contents, generationConfig: { temperature: 1, maxOutputTokens: 8192 } })
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw failure('offline');
  }
  if (!res.ok) {
    let msg = '';
    try { msg = ((await res.json()).error || {}).message || ''; } catch (e) { /* ignore */ }
    return { ok: false, status: res.status, msg };
  }
  const data = await res.json();
  const cand = (data.candidates || [])[0] || {};
  const parts = (cand.content || {}).parts || [];
  const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
  return { ok: true, text, cut: cand.finishReason === 'MAX_TOKENS' };
}

async function gemini(contents, signal) {
  const key = geminiKey();
  if (!key) throw failure('nokey');
  if (!navigator.onLine) throw failure('offline');
  let saved = null;
  try { saved = localStorage.getItem(MODEL_STORE); } catch (e) { /* ignore */ }
  const order = saved ? [saved, ...MODELS.filter((m) => m !== saved)] : MODELS;
  let last = failure('other');
  for (const model of order) {
    const r = await askModel(model, key, contents, signal);
    if (r.ok && r.text) {
      try { localStorage.setItem(MODEL_STORE, model); } catch (e) { /* ignore */ }
      let text = r.text;
      // If the answer still stopped part way, ask once for the rest and join it on.
      if (r.cut) {
        const more = [...contents, { role: 'model', parts: [{ text }] }, { role: 'user', parts: [{ text: 'You were cut off. Carry on from exactly where you stopped, without repeating anything.' }] }];
        const r2 = await askModel(model, key, more, signal).catch((e) => { if (e.name === 'AbortError') throw e; return null; });
        if (r2 && r2.ok && r2.text) text = text + (/[\s-]$/.test(text) ? '' : ' ') + r2.text;
      }
      return tidy(text);
    }
    if (r.ok) { last = failure('other'); continue; }
    if ((r.status === 400 && /api key/i.test(r.msg)) || r.status === 401 || r.status === 403) throw failure('badkey', r.msg);
    last = failure(r.status === 429 ? 'limit' : 'other', r.msg);
    // A model that's gone (404), busy (5xx) or over its free limit (429): try the next one.
  }
  throw last;
}
function tidy(t) { return t.replace(/\*+/g, '').replace(/^#+\s*/gm, '').replace(/\n{2,}/g, '\n').trim(); }

function factPrompt(f) {
  const kind = f.t === 'c' ? 'the country' : f.t === 'h' ? 'the UK nation' : f.t === 't' ? 'the territory' : 'the place';
  const seen = (S.facts && S.facts[f.c]) || [];
  let p = 'You are writing for a flag-learning app used by an adult in Australia. Give one surprising, true and well-established fact about ' + kind + ' ' + f.n + '. ' +
    'Pick something memorable, such as food, wildlife, traditions, history, geography, records, sport, language, inventions or everyday life. ' +
    'State the fact, then explain it properly: the background, why it is the way it is, and what it means for the people who live there. ' +
    'Write one paragraph of 4 to 6 sentences (about 90 to 130 words) in plain everyday English with Australian spelling. Start straight with the fact, with no heading, list or "Did you know". ' +
    'Leave out anything you are not sure is true.';
  if (seen.length) p += ' These facts were already given, so choose a different topic and do not repeat them: ' + seen.map((s) => '"' + s + '"').join('; ') + '.';
  return p;
}
const MORE_PROMPT = 'Tell me more about that. Go a level deeper and really explain it: the history behind it, the causes, how it works, ' +
  'and any surprising connections or effects, with specific names, places, dates or numbers where you are sure of them. ' +
  'Write one or two paragraphs (about 150 to 220 words) in plain everyday English with Australian spelling, with no headings or lists. ' +
  'Do not repeat anything already said, and leave out anything you are not sure is true.';

function rememberFact(code, text) {
  S.facts = S.facts || {};
  const list = S.facts[code] || [];
  list.push(text.split(/(?<=[.!?])\s/)[0].slice(0, 140));
  S.facts[code] = list.slice(-20);
  save();
}

function renderFacts(code) {
  if (F && F.ctrl) F.ctrl.abort();
  F = { code, history: [], more: 0, ctrl: null, busy: false };
  $('factText').innerHTML = '';
  $('factMsg').textContent = '';
  setFactButtons('start');
}

function setFactButtons(state) {
  const start = $('factStart'), btns = $('factBtns'), more = $('factMore'), nu = $('factNew');
  start.hidden = state !== 'start';
  btns.hidden = state === 'start';
  start.textContent = geminiKey() ? 'Tell me a fact' : 'Set up facts';
  const busy = state === 'loading';
  start.disabled = busy; more.disabled = busy || F.more >= MAX_MORE; nu.disabled = busy;
  more.textContent = F.more >= MAX_MORE ? 'Deep dive done' : 'Tell me more' + (F.more ? ' (' + F.more + ' of ' + MAX_MORE + ')' : '');
  if (busy) { $('factMsg').textContent = 'Thinking…'; }
}

function addFactPara(text, isMore) {
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const p = document.createElement('p');
    p.className = 'fact-p' + (isMore ? ' more' : '');
    p.textContent = line.trim();
    $('factText').append(p);
  }
}

const FACT_ERRORS = {
  nokey: 'Facts need a free Google key. Tap Set up facts.',
  badkey: 'That Google key didn’t work. Check it in Settings.',
  limit: 'Google’s free limit has been reached for now. Try again in a minute.',
  offline: 'Facts need internet. Check Wi-Fi or mobile data.',
  other: 'Couldn’t get a fact just then. Try again.'
};

async function askFact(isMore) {
  if (F.busy) return;
  F.busy = true;
  const code = F.code;
  setFactButtons('loading');
  F.ctrl = new AbortController();
  try {
    const text = await gemini(F.history, F.ctrl.signal);
    if (!F || F.code !== code) return;
    F.history.push({ role: 'model', parts: [{ text }] });
    $('factMsg').textContent = '';
    addFactPara(text, isMore);
    if (!isMore) rememberFact(code, text);
    F.busy = false;
    setFactButtons('ready');
  } catch (e) {
    if (e.name === 'AbortError' || !F || F.code !== code) return;
    F.history.pop();
    if (isMore) F.more--;
    F.busy = false;
    $('factMsg').textContent = FACT_ERRORS[e.kind] || FACT_ERRORS.other;
    setFactButtons(F.history.length ? 'ready' : 'start');
    $('factMsg').textContent = FACT_ERRORS[e.kind] || FACT_ERRORS.other;
  }
}

function newFact() {
  if (!geminiKey()) { openSettings(true); return; }
  if (F.busy) return;
  F.history = [{ role: 'user', parts: [{ text: factPrompt(BY[F.code]) }] }];
  F.more = 0;
  $('factText').innerHTML = '';
  askFact(false);
}
function moreFact() {
  if (F.busy || F.more >= MAX_MORE || !F.history.length) return;
  F.history.push({ role: 'user', parts: [{ text: MORE_PROMPT }] });
  F.more++;
  askFact(true);
}

/* Settings */

let settingsReturn = null;
function openSettings(fromCard) {
  settingsReturn = fromCard && F ? { code: F.code, from: cardFrom } : null;
  $('settingsBack').textContent = settingsReturn ? '‹ Back to ' + BY[settingsReturn.code].n : '‹ Home';
  $('restoreMsg').textContent = ''; $('restoreInput').value = '';
  const k = geminiKey();
  $('keyInput').value = '';
  $('keyInput').placeholder = k ? 'Key saved (ends in ' + k.slice(-4) + ')' : 'Paste key here';
  $('keyMsg').textContent = '';
  show('settings');
}
function leaveSettings() {
  if (settingsReturn) { const r = settingsReturn; settingsReturn = null; showCard(r.code, { from: r.from }); }
  else renderHome();
}
function keyMessage(text, ok) { const m = $('keyMsg'); m.textContent = text; m.style.color = ok ? 'var(--ok)' : 'var(--bad)'; }
function saveKey() {
  const v = $('keyInput').value.trim();
  if (!v) { keyMessage('Paste the key first.', false); return false; }
  try { localStorage.setItem(KEY_STORE, v); localStorage.removeItem(MODEL_STORE); } catch (e) { keyMessage('Couldn’t save the key on this phone.', false); return false; }
  $('keyInput').value = '';
  $('keyInput').placeholder = 'Key saved (ends in ' + v.slice(-4) + ')';
  keyMessage('Key saved. Tap Test to check it works.', true);
  return true;
}
async function testKey() {
  if ($('keyInput').value.trim() && !saveKey()) return;
  if (!geminiKey()) { keyMessage('Paste the key first.', false); return; }
  keyMessage('Testing…', true);
  $('keyMsg').style.color = 'var(--muted)';
  try {
    await gemini([{ role: 'user', parts: [{ text: 'Reply with the single word OK.' }] }]);
    keyMessage('It works! Facts are ready on every flag card.', true);
  } catch (e) {
    keyMessage(FACT_ERRORS[e.kind] || FACT_ERRORS.other, false);
  }
}

/* ---------- Answer card ---------- */

let cardFrom = null;

function miniFig(code, label) {
  const fig = document.createElement('figure');
  const img = document.createElement('img'); img.src = 'flags/' + code + '.svg'; img.alt = BY[code].n;
  const cap = document.createElement('figcaption'); cap.textContent = label || BY[code].n;
  fig.append(img, cap);
  return fig;
}

function showCard(code, opts) {
  opts = opts || {};
  cardFrom = opts.from || 'browse';
  const f = BY[code];
  $('cardFlag').src = 'flags/' + code + '.svg';
  $('cardFlag').alt = 'Flag of ' + f.n;
  $('cardName').textContent = f.n;
  const st = status(code);
  $('cardSub').textContent = [TYPE_LABEL[f.t], REGION_NAME[f.r], st === 'known' ? 'Known' : st === 'learn' ? 'Learning' : 'New'].filter(Boolean).join(' · ');
  renderSay(f);
  renderFacts(code);

  // Mix-up: the flag she said, next to the right one.
  const mix = $('cardMixup');
  const sharedGroup = opts.guess ? (GROUPS_OF[code] || []).find((g) => g.ids.includes(opts.guess)) : null;
  if (opts.guess && BY[opts.guess]) {
    mix.hidden = false;
    mix.innerHTML = '';
    const h = document.createElement('h3'); h.textContent = 'You said ' + BY[opts.guess].n;
    const pair = document.createElement('div'); pair.className = 'pair';
    pair.append(miniFig(opts.guess, BY[opts.guess].n), miniFig(code, f.n + ' (this one)'));
    mix.append(h, pair);
    if (sharedGroup) { const p = document.createElement('p'); p.textContent = sharedGroup.tip; mix.append(p); }
  } else mix.hidden = true;

  // Trick: her own one wins.
  const own = S.cards[code] && S.cards[code].trick;
  $('cardTrickTitle').textContent = own ? 'Your trick' : 'Memory trick';
  $('cardTrick').textContent = own || f.k || 'No trick yet. Write your own below.';
  $('editTrick').hidden = true;
  $('trickEditBtn').hidden = false;
  $('trickEditBtn').textContent = own ? 'Change my trick' : 'Write my own trick';

  $('cardMeaningBlock').hidden = !f.s;
  $('cardMeaning').textContent = f.s || '';

  // Look-alikes, unless the mix-up box already showed the same tip.
  const groups = (GROUPS_OF[code] || []).filter((g) => g !== sharedGroup);
  if (groups.length) {
    $('cardLookBlock').hidden = false;
    const minis = $('cardLookMinis'); minis.innerHTML = '';
    const seen = new Set([code]);
    for (const g of groups) for (const c of g.ids) if (!seen.has(c) && BY[c]) { seen.add(c); minis.append(miniFig(c)); }
    $('cardLookTip').textContent = groups.map((g) => g.tip).join(' ');
  } else $('cardLookBlock').hidden = true;

  drawCardMap(code);
  const nb = (f.nb || []).filter((c) => BY[c]).map((c) => BY[c].n);
  $('cardNeighbours').textContent = nb.length ? 'Borders ' + listJoin(nb) + '.' : (f.t === 'h' ? 'Part of the United Kingdom.' : 'No land borders with other countries.');

  $('cardBack').hidden = cardFrom === 'quiz';
  $('cardNextTop').hidden = cardFrom === 'browse';
  $('cardNextTop').textContent = cardFrom === 'quiz' ? 'Next flag ›' : 'Back to quiz ›';
  $('cardNext').textContent = cardFrom === 'quiz' ? 'Next flag' : cardFrom === 'peek' ? 'Back to the quiz' : 'Back to all flags';
  $('cardNext').dataset.code = code;
  show('card');
}

function listJoin(a) {
  if (a.length <= 1) return a.join('');
  return a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
}

function leaveCard() {
  if (TTS) TTS.cancel();
  if (F && F.ctrl) F.ctrl.abort();
  if (cardFrom === 'quiz') nextQuestion();
  else if (cardFrom === 'peek') show('quiz');
  else openBrowse(true);
}

/* ---------- Browse ---------- */

function openBrowse(keepSearch) {
  if (!keepSearch) $('browseSearch').value = '';
  renderBrowse();
  show('browse');
}
function renderBrowse() {
  const q = norm($('browseSearch').value || '');
  const list = $('browseList');
  list.innerHTML = '';
  let count = 0;
  for (const [r, rname] of REGIONS) {
    const items = FLAGS.filter((f) => f.r === r && (!q || norm(f.n).includes(q) || (f.a || []).some((a) => norm(a).includes(q))))
      .sort((a, b) => a.n.localeCompare(b.n));
    if (!items.length) continue;
    const h = document.createElement('div'); h.className = 'region-head'; h.textContent = rname;
    list.append(h);
    for (const f of items) {
      count++;
      const b = document.createElement('button'); b.type = 'button'; b.className = 'item';
      const img = document.createElement('img'); img.src = 'flags/' + f.c + '.svg'; img.alt = ''; img.loading = 'lazy';
      const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = f.n;
      const dot = document.createElement('span'); dot.className = 'dot ' + status(f.c);
      b.append(img, nm, dot);
      b.addEventListener('click', () => showCard(f.c, { from: 'browse' }));
      list.append(b);
    }
  }
  $('browseCount').textContent = knownIn(FLAGS.map((f) => f.c)) + ' known';
  if (!count) { const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'No flags match that.'; list.append(p); }
}

/* ---------- Backup ---------- */

function copyBackup() {
  const code = btoa(unescape(encodeURIComponent(JSON.stringify(S))));
  const done = () => toast('Backup copied');
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code).then(done, () => fallbackCopy(code));
  else fallbackCopy(code);
}
function fallbackCopy(code) {
  const box = $('restoreInput');
  box.value = code; box.select();
  try { document.execCommand('copy'); toast('Backup copied'); } catch (e) { toast('Select the text and copy it'); }
}
function restoreBackup() {
  const msg = $('restoreMsg');
  try {
    const obj = JSON.parse(decodeURIComponent(escape(atob($('restoreInput').value.trim()))));
    if (!obj || typeof obj.cards !== 'object') throw new Error('bad');
    S = Object.assign(freshState(), obj);
    save();
    msg.textContent = 'Progress restored.';
    msg.style.color = 'var(--ok)';
  } catch (e) {
    msg.textContent = 'That doesn’t look like a backup. Copy the whole thing and try again.';
    msg.style.color = 'var(--bad)';
  }
}
let resetArmed = false;
function resetAll() {
  const b = $('resetBtn');
  if (!resetArmed) { resetArmed = true; b.textContent = 'Tap again to clear everything'; setTimeout(() => { resetArmed = false; b.textContent = 'Start over'; }, 4000); return; }
  S = freshState(); save(); resetArmed = false; b.textContent = 'Start over';
  show('welcome');
}

/* ---------- Wiring ---------- */

function wire() {
  $('startPlacement').addEventListener('click', startPlacement);
  $('sumGo').addEventListener('click', renderHome);
  $('quitQuiz').addEventListener('click', () => {
    if (rec && listening) rec.stop();
    if (Q && Q.mode === 'placement') { S.placed = true; save(); }
    renderHome();
  });
  $('answerForm').addEventListener('submit', (e) => { e.preventDefault(); submitAnswer([$('answerInput').value]); });
  $('hintBtn').addEventListener('click', useHint);
  $('dontKnowBtn').addEventListener('click', dontKnow);
  $('fakeNext').addEventListener('click', nextQuestion);
  $('lastChip').addEventListener('click', () => { if (Q && Q.last && !Q.busy) showCard(Q.last, { from: 'peek' }); });
  $('quietQuick').addEventListener('click', () => { S.quiet = !S.quiet; save(); $('quietQuick').classList.toggle('on', S.quiet); if (!$('qNormal').hidden) renderAnswerMode(); toast(S.quiet ? 'Quiet mode on' : 'Quiet mode off'); });
  $('quietToggle').addEventListener('click', () => { S.quiet = !S.quiet; save(); $('quietToggle').classList.toggle('on', S.quiet); });
  $('cardNext').addEventListener('click', leaveCard);
  $('cardBack').addEventListener('click', leaveCard);
  $('cardNextTop').addEventListener('click', leaveCard);
  $('trickEditBtn').addEventListener('click', () => {
    const code = $('cardNext').dataset.code;
    $('trickInput').value = (S.cards[code] && S.cards[code].trick) || '';
    $('editTrick').hidden = false; $('trickEditBtn').hidden = true; $('trickInput').focus();
  });
  $('trickCancel').addEventListener('click', () => { $('editTrick').hidden = true; $('trickEditBtn').hidden = false; });
  $('trickSave').addEventListener('click', () => {
    const code = $('cardNext').dataset.code;
    const v = $('trickInput').value.trim();
    const k = card(code);
    if (v) k.trick = v; else delete k.trick;
    save();
    $('cardTrickTitle').textContent = v ? 'Your trick' : 'Memory trick';
    $('cardTrick').textContent = v || BY[code].k || 'No trick yet. Write your own below.';
    $('trickEditBtn').textContent = v ? 'Change my trick' : 'Write my own trick';
    $('editTrick').hidden = true; $('trickEditBtn').hidden = false;
    toast('Trick saved');
  });
  $('openBrowse').addEventListener('click', () => openBrowse(false));
  $('browseBack').addEventListener('click', renderHome);
  $('browseSearch').addEventListener('input', renderBrowse);
  $('openSettings').addEventListener('click', () => openSettings(false));
  $('settingsBack').addEventListener('click', leaveSettings);
  $('keySave').addEventListener('click', saveKey);
  $('keyTest').addEventListener('click', testKey);
  $('factStart').addEventListener('click', newFact);
  $('factNew').addEventListener('click', newFact);
  $('factMore').addEventListener('click', moreFact);
  $('copyBackup').addEventListener('click', copyBackup);
  $('restoreBtn').addEventListener('click', restoreBackup);
  $('resetBtn').addEventListener('click', resetAll);
}

/* ---------- Start ---------- */

async function init() {
  load();
  wire();
  setupVoice();
  const data = await (await fetch('data/flags.json')).json();
  FLAGS = data.flags;
  BY = Object.fromEntries(FLAGS.map((f) => [f.c, f]));
  GROUPS = data.lookalikes.filter((g) => g.ids.every((c) => BY[c]));
  for (const g of GROUPS) for (const c of g.ids) (GROUPS_OF[c] = GROUPS_OF[c] || []).push(g);
  buildNames();
  try {
    const topo = await (await fetch('data/world.json')).json();
    WORLD = topojson.feature(topo, topo.objects.countries);
    for (const ft of WORLD.features) FEAT_BY_M[featureKey(ft)] = ft;
  } catch (e) { WORLD = null; }
  if (S.placed) renderHome(); else show('welcome');
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) { hadController = true; return; }
    if (screen === 'home' || screen === 'welcome') location.reload(); else pendingReload = true;
  });
}

init();
