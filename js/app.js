// State, tour building and controls.
{
const $ = id => document.getElementById(id), MIN = 60000, HOUR = 3600000;
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const store = { get() { try { return JSON.parse(localStorage.getItem('planetarium')) || {}; } catch { return {}; } }, set(v) { try { localStorage.setItem('planetarium', JSON.stringify(v)); } catch {} } };
const sky = new Sky($('gl'), $('sky'));
const S = { place: null, guessed: false, date: '', t: Date.now(), stop: -1, mode: 'home', obj: null, live: false, run: false, auto: false, voice: false, follow: false, red: false };
let night, tour = [], anim = null, autoAt = 0;

// ---------- time and place
const fmt = (d, o) => new Intl.DateTimeFormat(undefined, { timeZone: S.place.tz, ...o }).format(d);
const clock = d => fmt(d, { hour: 'numeric', minute: '2-digit' });
const parts = (d, tz) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(p => [p.type, p.value]));
const offset = (ms, tz) => { const p = parts(ms, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
const dayOf = (ms, tz) => { const p = parts(ms, tz); return `${p.year}-${p.month}-${p.day}`; };
const localNoon = (day, tz) => { const u = Date.parse(day + 'T12:00:00Z'); return u - offset(u - offset(u, tz), tz); };
const shiftDay = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); // pure calendar arithmetic
const mkPlace = p => ({ name: p[0], lat: p[1], lon: p[2], tz: p[3] });
function guessPlace() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', now = Date.now(); const here = PLACES.filter(p => p[3] === tz), city = tz.split('/').pop().replace(/_/g, ' ');
  let p = here.find(p => plain(p[0]) === plain(city)) || here[0];
  if (!p) { const same = PLACES.filter(p => offset(now, p[3]) === offset(now, tz)); p = same.find(p => p[3].split('/')[0] === tz.split('/')[0]) || same[0]; }
  return mkPlace(p || PLACES.find(p => p[0] === 'London'));
}
function nearest(lat, lon) { const v = vec(lon, lat); return PLACES.reduce((b, p) => { const d = dot(v, vec(p[2], p[1])); return d > b[0] ? [d, p] : b; }, [-2])[1]; }
const observer = () => new A.Observer(S.place.lat, S.place.lon, 0);
const sunAlt = ms => altOf(apply(horizonMatrix(new Date(ms), observer()), bodyVec('Sun', new Date(ms), observer()).v));
function tonight() {
  const n = Date.now(), d = dayOf(n, S.place.tz); return +parts(n, S.place.tz).hour < 12 && sunAlt(n) < -.8 ? shiftDay(d, -1) : d;
}

function setNight() {
  const obs = observer(), guess = localNoon(S.date, S.place.tz);
  const noon = +A.SearchHourAngle('Sun', obs, 0, new Date(guess - 10 * HOUR)).time.date, mid = noon + 12 * HOUR;
  const ms = t => t ? +t.date : null, find = (dir, alt, from) => ms(A.SearchAltitude('Sun', obs, dir, new Date(from), .5, alt));
  const down = h => { const a = find(-1, h, noon), b = find(1, h, mid); return a && b ? [a, b] : sunAlt(noon) < h ? [noon + 4 * HOUR, noon + 20 * HOUR] : sunAlt(mid) < h && (a || b) ? [a || noon + 4 * HOUR, b || noon + 20 * HOUR] : null; };
  const set = ms(A.SearchRiseSet('Sun', obs, -1, new Date(noon), .5)), rise = ms(A.SearchRiseSet('Sun', obs, 1, new Date(mid), .5));
  night = { noon, mid, set, rise, civil: down(-6), stars: down(-9), full: down(-18) };
  night.from = set ? set - 30 * MIN : noon + 4 * HOUR; night.to = rise ? rise + 30 * MIN : noon + 20 * HOUR;
  night.view = night.stars || night.civil || [mid - HOUR, mid + HOUR];
  const cols = [], stops = [[-18, 4, 20, 30], [-12, 10, 50, 70], [-6, 60, 100, 115], [-2, 235, 125, 105], [1, 250, 190, 150], [8, 150, 200, 215]];
  for (let i = 0; i <= 24; i++) {
    const h = sunAlt(mix(night.from, night.to, i / 24)); let k = 0; while (k < 4 && h > stops[k + 1][0]) k++;
    const f = clamp((h - stops[k][0]) / (stops[k + 1][0] - stops[k][0]), 0, 1); cols.push(`rgb(${[1, 2, 3].map(j => Math.round(mix(stops[k][j], stops[k + 1][j], f)))})`);
  }
  const el = $('time'); el.style.setProperty('--night', `linear-gradient(90deg,${cols})`); el.min = 0; el.max = Math.round((night.to - night.from) / MIN);
  $('t0').innerHTML = set ? '<i>Sunset </i>' + clock(set) : clock(night.from); $('t1').innerHTML = rise ? '<i>Sunrise </i>' + clock(rise) : clock(night.to);
  tour = buildTour();
}

function setTime(ms) {
  S.t = ms; sky.setTime(new Date(ms), observer());
  $('time').value = Math.round((ms - night.from) / MIN); $('time').setAttribute('aria-valuetext', clock(ms));
  $('now').textContent = clock(ms); $('clock').textContent = fmt(ms, { weekday: 'short', day: 'numeric', month: 'short' }) + ', ' + clock(ms);
}

// ---------- building tonight's tour
function track(v, from, to) { // altitude every ten minutes; v is a vector or a body name
  const out = [], obs = observer();
  for (let t = from; t <= to; t += 10 * MIN) { const d = new Date(t); out.push([t, altOf(apply(horizonMatrix(d, obs), typeof v === 'string' ? bodyVec(v, d, obs).v : v))]); }
  return out;
}
function bestTime(tr, comfy) { // the first moment it stands comfortably high
  const max = Math.max(...tr.map(p => p[1])); return { max, at: tr.find(p => p[1] >= Math.min(comfy, max * .85)) };
}
function buildTour() {
  const out = [], obs = observer(), [d0, d1] = night.view, [c0, c1] = night.civil || night.view;
  const midDate = new Date((d0 + d1) / 2), moonLit = A.Illumination('Moon', midDate).phase_fraction;
  for (const n of ['Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn']) {
    const inner = n === 'Mercury' || n === 'Venus', tr = inner ? track(n, c0, c1) : track(n, d0, d1), b = bestTime(tr, 18), mag = A.Illumination(n, midDate).mag;
    if (b.max < 7 || mag > 2.2 || (n === 'Moon' && moonLit < .01) || (n === 'Mercury' && mag > 1.2)) continue;
    // Something already up at dusk but sinking gets its earliest slot.
    out.push({ id: n, title: n === 'Moon' ? 'The Moon' : n, name: n, body: n, t: tr[0][1] > 8 && tr[0][1] >= tr[2]?.[1] ? tr[0][0] : b.at[0], setsAt: tr.filter(p => p[1] > 5).pop()?.[0], fov: 50, w: 200, close: { Moon: 1.1, Jupiter: .42, Saturn: .03, Venus: .02, Mars: .01 }[n] });
  }
  const [, mo, dy] = S.date.split('-').map(Number), doy = (m, d) => Date.UTC(2001, m - 1, d) / 864e5;
  for (const [name, m, d, ra, dec, con, rate, parent] of SHOWERS) {
    let off = doy(mo, dy) - doy(m, d); if (off > 180) off -= 365; if (off < -180) off += 365; if (Math.abs(off) > 2) continue;
    const tr = track(vec(ra, dec), d0, d1), b = bestTime(tr, 40); if (b.max < 15) continue;
    out.push({ id: 'shower', title: `The ${name.slice(0, -1)} meteor shower`, sub: 'Shooting stars', con, v: vec(ra, dec), ra, dec, fov: 80, t: b.at[0], w: 150, setsAt: d1,
      text: `${off === 0 ? 'The peak is around tonight' : off < 0 ? 'The peak is a day or two away' : 'The peak was in the last day or two'}. In perfect conditions this shower produces ${rate}; expect fewer in practice${moonLit > .6 ? ', and tonight’s bright Moon will drown out the faint ones' : ''}. The streaks seem to fan out from the highlighted constellation, but can appear anywhere, so lie back and take in as much sky as you can. Each one is a grain of dust from ${parent}.` });
  }
  const evening = Math.min(d1, d0 + 4.5 * HOUR), cand = [];
  for (const s of STOPS) {
    const from = (s.faint || s.id === 'sagittarius') && night.full ? Math.min(night.full[0], evening) : d0; // faint things need full darkness
    const tr = track(vec(s.ra, s.dec), from, evening), b = bestTime(tr, s.min + 6); if (!tr.length || b.max < s.min) continue;
    const sinking = tr[0][1] >= s.min && tr[0][1] > tr[tr.length - 1][1];
    cand.push({ ...s, v: vec(s.ra, s.dec), t: sinking ? tr[0][0] : b.at[0], setsAt: tr.filter(p => p[1] > 8).pop()?.[0] ?? d0, w: s.w + b.max / 4 - (s.faint ? moonLit * 35 : 0) });
  }
  cand.sort((a, b) => b.w - a.w); out.push(...cand.slice(0, clamp(10 - out.length, 5, 9)));
  // Walk the night in order; at the same hour, whatever sets first goes first.
  out.sort((a, b) => Math.round((a.t - b.t) / (20 * MIN)) || (a.setsAt - b.setsAt));
  let last = 0; for (const s of out) { s.t = Math.max(last + 5 * MIN, Math.ceil(s.t / (5 * MIN)) * 5 * MIN); last = s.t; }
  return out;
}

const DIRS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const dirOf = az => DIRS[Math.round(az / 45) % 8];
function where(v, ms) {
  const e = apply(horizonMatrix(new Date(ms), observer()), v), a = altOf(e); if (a < 0) return 'Below the horizon.';
  if (a > 78) return 'Look almost straight up.';
  const f = Math.round(a / 10), fist = f < 1 ? 'right down by the horizon' : f === 1 ? 'about one fist at arm’s length above the horizon' : `about ${['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'][f]} fists at arm’s length above the horizon`;
  return `Look ${dirOf(azOf(e))}, ${fist}.`;
}
const phaseName = d => { const p = A.MoonPhase(d); return p < 7 || p > 353 ? 'new Moon' : p < 83 ? 'waxing crescent' : p < 97 ? 'first quarter' : p < 173 ? 'waxing gibbous' : p <= 187 ? 'full Moon' : p < 263 ? 'waning gibbous' : p < 277 ? 'last quarter' : 'waning crescent'; };
const conAt = (ra, dec) => A.Constellation(ra / 15, dec).name;
const cap = s => s[0].toUpperCase() + s.slice(1);
const num = (n, d = 0) => n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }).replace('-', '−');
function bodyWords(n, ms) {
  const d = new Date(ms), b = bodyVec(n, d, observer()), i = A.Illumination(n, d), ra = (Math.atan2(b.v[1], b.v[0]) / D + 360) % 360, con = conAt(ra, Math.asin(b.v[2]) / D);
  if (n === 'Moon') {
    const ph = phaseName(d), km = Math.round(b.au * 149597.8707) * 1000, full = ph === 'full Moon';
    return { sub: `${cap(ph)}, in ${con}`, text: `${Math.round(i.phase_fraction * 100)}% of the face is lit, and it is about ${num(km)} km away${km < 362000 ? ', close to the nearest it ever gets' : km > 402000 ? ', near the far end of its orbit' : ''}. ${full ? 'A full Moon is dazzling but flat, because the Sun is shining straight down on it. Look for the bright rays spreading from the crater Tycho, near the southern edge, and expect the glare to hide fainter stars.' : i.phase_fraction < .4 ? 'Look for earthshine: the dark part glows faintly with sunlight bounced off the Earth.' : 'Along the line between light and dark, shadows are long and craters stand out best, even in binoculars.'}` };
  }
  const mins = b.au * 8.3168; let text = `Its light took ${mins < 90 ? num(mins) + ' minutes' : num(mins / 60, 1) + ' hours'} to reach you tonight. ${PLANETS[n][0]}`;
  if (n === 'Jupiter' && i.mag > BODY.Venus.mag) text = text.replace('easily the brightest thing here', 'brighter than any night-time star');
  if (n === 'Saturn') text += ` Tonight the tilt is about ${Math.round(Math.abs(i.ring_tilt))}°${Math.abs(i.ring_tilt) < 4 ? ', so they look almost like a thin line' : ''}.`;
  return { sub: `Planet, in ${con}, magnitude ${num(i.mag, 1)}`, text };
}

// ---------- the card
const card = $('card'), btn = (id, text, cls = '', extra = '') => `<button id="${id}" class="${cls}" ${extra}>${text}</button>`;
function show(html) { card.innerHTML = html; card.scrollTop = 0; $('panel').classList.remove('folded'); foldLabel(); layout(); }
function home() {
  stopAuto(); S.mode = 'home'; S.stop = -1; S.obj = null; sky.focus = null; sky.dirty = true;
  const isNow = S.date === tonight(), m = new Date(night.mid), n = night;
  const sun = n.set ? `The Sun sets at ${clock(n.set)}.` : sunAlt(n.noon) < 0 ? 'The Sun does not rise today.' : 'The Sun does not set tonight.';
  const dark = n.full ? n.set ? ` It is fully dark from ${clock(n.full[0])} to ${clock(n.full[1])}.` : '' : n.civil ? ' It never gets fully dark, so only the brighter stars show.' : ' The sky stays bright all night, so expect very few stars. For a dark sky, try another date or place.';
  show(`<h1>${isNow ? 'Tonight' : esc(fmt(night.set || night.mid - HOUR, { day: 'numeric', month: 'long' }))} over ${esc(S.place.name)}</h1>
  <p>${sun}${dark} ${phaseName(m) === 'new Moon' ? 'It is new Moon, so no moonlight.' : `The Moon is a ${phaseName(m).replace('first quarter', 'first-quarter Moon').replace('last quarter', 'last-quarter Moon').replace('full Moon', 'full one')}, ${Math.round(A.Illumination('Moon', m).phase_fraction * 100)}% lit.`}</p>
  ${S.guessed ? `<p class="soft">Place guessed from your time zone. Tap its name at the top to change it.</p>` : ''}
  <div class="btns">${btn('start', 'Start the tour', 'main')}</div>
  <ol>${tour.map((s, i) => `<li><button data-stop="${i}"><span>${clock(s.t)}</span>${esc(s.title)}</button></li>`).join('')}</ol>`);
}
function goStop(i, keepAuto) {
  if (!keepAuto) stopAuto(); const s = tour[i]; if (!s) return home();
  S.mode = 'stop'; S.stop = i; S.obj = null; S.live = false; setRun(false);
  const v = s.body ? bodyVec(s.body, new Date(s.t), observer()).v : s.v, w = s.body ? bodyWords(s.body, s.t) : s, look = where(v, s.t);
  const lastOne = i === tour.length - 1;
  show(`<div class="head"><span>Stop ${i + 1} of ${tour.length}, ${clock(s.t)}</span>${btn('all', 'All stops')}</div>
  <div><h2>${esc(s.title)}</h2><p class="soft">${esc(w.sub)}</p></div>
  <p class="where">${look}</p><p>${esc(w.text)}</p>
  ${s.close ? `<div class="btns">${btn('close', 'Zoom in close')}</div>` : ''}
  <div class="btns">${btn('auto', 'Play by itself', '', `aria-pressed="${S.auto}"`)}${'speechSynthesis' in window ? btn('voice', 'Read aloud', '', `aria-pressed="${S.voice}"`) : ''}</div>
  <div class="btns nav">${btn('back', 'Back', '', i ? '' : 'disabled')}${btn('next', lastOne ? 'Finish' : 'Next stop', 'main')}</div>`);
  // With a figure lit up, a ring in the middle of nowhere would only confuse.
  const named = s.body || DEEPS.concat(STARS).find(o => o.name && dot(o.v, s.v) > .99999)?.name;
  fly(s.body ? { kind: 'body', name: s.body } : { kind: 'stop', v: s.v, con: s.con, name: named, ring: named ? 1 : 0 }, s.fov, s.t);
  autoAt = performance.now() + 5000 + (w.text.length + look.length) * 52; if (S.voice) say(`${s.title}. ${look} ${w.text}`);
  card.focus({ preventScroll: true });
}
function describe(o) {
  if (o.kind === 'body') return { title: o.name === 'Moon' || o.name === 'Sun' ? 'The ' + o.name : o.name, sub: o.name === 'Sun' ? 'Our star, never look at it directly' : bodyWords(o.name, S.t).sub, text: o.name === 'Sun' ? '' : bodyWords(o.name, S.t).text };
  if (o.kind === 'deep') return { title: o.name, sub: `${o.type}, in ${conAt(o.ra, o.dec)}`, text: STOPS.find(s => dot(vec(s.ra, s.dec), o.v) > .9999)?.text || o.note + '.' };
  if (o.kind === 'con') return { title: o.name, sub: o.en === o.name ? 'Constellation' : `Constellation, “${o.en}”`, text: STOPS.find(s => s.con === o.id && !['m42', 'pleiades', 'andromeda', 'beehive', 'm13', 'omegacen'].includes(s.id))?.text || '' };
  const gen = CON[o.con]?.gen || '', des = o.des ? `${o.des} ${gen}` : '', k = Math.round(4600 * (1 / (.92 * o.bv + 1.7) + 1 / (.92 * o.bv + .62)) / 100) * 100;
  const c = o.bv < 0 ? 'Blue-white' : o.bv < .3 ? 'White' : o.bv < .6 ? 'Yellow-white' : o.bv < .85 ? 'Yellow' : o.bv < 1.4 ? 'Orange' : 'Red-orange';
  return { title: o.name || des || 'Star in ' + (CON[o.con]?.name || conAt(o.ra, o.dec)), sub: `Star${o.name && des ? ', ' + des : ''}`, rows: [['Constellation', CON[o.con]?.name || conAt(o.ra, o.dec)], ['Colour', `${c}, about ${num(k)} K`]], text: STOPS.find(s => dot(vec(s.ra, s.dec), o.v) > .9999)?.text || '' };
}
function events(o) {
  let b = o.name; if (o.kind !== 'body') { A.DefineStar('Star1', o.ra / 15, o.dec, 1000); b = 'Star1'; }
  const obs = observer(), from = new Date(night.noon), r = A.SearchRiseSet(b, obs, 1, from, 1), s = A.SearchRiseSet(b, obs, -1, from, 1), top = A.SearchHourAngle(b, obs, 0, from);
  return { rise: r && +r.date, set: s && +s.date, top: +top.time.date, topAlt: top.hor.altitude };
}
function showObj(o, move = true) {
  stopAuto(); S.mode = 'obj'; S.obj = o;
  const d = describe(o), ev = events(o), e = apply(sky.M, o.v), up = altOf(e), rows = [];
  if (up > 0) rows.push(['Now', `${Math.round(up)}° up, ${dirOf(azOf(e))}`]);
  if (o.mag !== undefined && o.name !== 'Sun') rows.push(['Magnitude', num(o.mag, 1)]);
  rows.push(...(d.rows || []));
  if (ev.rise && ev.set) rows.push(['Rises', clock(ev.rise)], ['Highest', `${clock(ev.top)}, ${Math.round(ev.topAlt)}° up`], ['Sets', clock(ev.set)]);
  else rows.push(['Tonight', ev.topAlt > 0 ? 'Never sets here' : 'Never rises here']);
  // If it's down, offer the first moment in the dark when it is properly up.
  let later = null; if (up < 5 && o.name !== 'Sun') later = track(o.kind === 'body' ? o.name : o.v, night.view[0], night.view[1]).find(p => p[1] > 12)?.[0];
  const vis = up < 0 && !later && ev.topAlt > 0 && o.name !== 'Sun' ? 'Not well placed during the dark hours of this night.' : up < 0 ? 'Below the horizon at the moment.' : where(o.v, S.t);
  show(`<div class="head"><span>${clock(S.t)}</span>${btn('all', S.stop >= 0 ? 'Back to the tour' : 'Tour of tonight')}</div>
  <div><h2>${esc(d.title)}</h2><p class="soft">${esc(d.sub)}</p></div><p class="where">${vis}</p>
  ${later ? `<div class="btns">${btn('later', 'See it at ' + clock(later), 'main', `data-t="${later}"`)}</div>` : ''}
  <dl>${rows.map(r => `<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('')}</dl>${d.text ? `<p>${esc(d.text)}</p>` : ''}
  ${o.kind === 'body' && ['Moon', 'Jupiter', 'Saturn', 'Venus', 'Mars'].includes(o.name) && up > 0 ? `<div class="btns">${btn('close', 'Zoom in close')}</div>` : ''}`);
  const f = o.kind === 'con' ? { kind: 'con', v: o.v, con: o.id, ring: 0 } : { ...o, con: null };
  if (move && up > -2) fly(f, o.kind === 'con' ? 50 : clamp(sky.fov, 20, 45), S.t); else { sky.focus = f; S.follow = false; sky.dirty = true; }
}
card.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const s = tour[S.stop];
  if (b.dataset.stop) return goStop(+b.dataset.stop);
  ({ start: () => goStop(0), next: () => goStop(S.stop + 1), back: () => goStop(S.stop - 1),
    all: () => S.mode === 'obj' && S.stop >= 0 ? goStop(S.stop) : home(),
    close: () => { stopAuto(); const n = s && S.mode === 'stop' ? s.body : S.obj.name, z = { Moon: 1.1, Jupiter: .42, Saturn: .03, Venus: .02, Mars: .01 }[n], near = sky.fov < z * 3; fly({ kind: 'body', name: n }, near ? 50 : z, S.t); $('close').textContent = near ? 'Zoom in close' : 'Zoom back out'; },
    later: () => { const o = S.obj; setRun(false); S.live = false; S.t = +b.dataset.t; fly({ ...o, con: o.kind === 'con' ? o.id : null, ring: o.kind === 'con' ? 0 : 1 }, 50, S.t, () => showObj(o, false)); },
    auto: () => { S.auto = !S.auto; $('auto').setAttribute('aria-pressed', S.auto); autoAt = performance.now() + 9000; },
    voice: () => { S.voice = !S.voice; $('voice').setAttribute('aria-pressed', S.voice); if (S.voice) { const p = [...card.querySelectorAll('h2,.where,.where+p')].map(x => x.textContent).join('. '); say(p); } else speechSynthesis.cancel(); },
  })[b.id]?.();
});
let talking = false;
function say(t) { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'en'; u.rate = .95; talking = true; u.onend = u.onerror = () => { talking = false; autoAt = Math.max(autoAt, performance.now() + 1500); }; speechSynthesis.speak(u); setTimeout(() => { if (!speechSynthesis.speaking) talking = false; }, 3000); }
function stopAuto() { S.auto = false; if ('speechSynthesis' in window) speechSynthesis.cancel(); talking = false; $('auto')?.setAttribute('aria-pressed', false); }

// ---------- moving the view
const aim = f => { const e = apply(sky.M, f.kind === 'body' ? BODY[f.name].v : f.v); return [azOf(e), altOf(e)]; };
const floorAlt = (alt, fov) => clamp(fov > 20 ? Math.max(alt, fov * .3) : alt, -10, 89.5); // keep some horizon in wide views, never all ground
function fly(focus, fov, t, done) {
  sky.focus = focus; if (focus.kind === 'body') focus.v = BODY[focus.name].v; S.follow = true;
  anim = { a: sky.az, h: sky.alt, f: sky.fov, t0: +sky.date, t1: t, fov, focus, start: performance.now(), dur: calm.matches ? 1 : 2200, done };
}
function stepAnim(now) {
  const n = anim, x = clamp((now - n.start) / n.dur, 0, 1), k = x * x * x * (x * (6 * x - 15) + 10);
  setTime(mix(n.t0, n.t1, k)); if (n.focus.kind === 'body') n.focus.v = BODY[n.focus.name].v;
  const [az, alt] = aim(n.focus), da = ((az - n.a + 540) % 360) - 180, h = floorAlt(alt, n.fov), far = Math.hypot(da * Math.cos(h * D), h - n.h);
  sky.az = (n.a + da * k + 360) % 360; sky.alt = mix(n.h, h, k);
  sky.fov = Math.exp(mix(Math.log(n.f), Math.log(n.fov), k)) + Math.sin(k * Math.PI) * Math.min(35, far * .35);
  sky.dirty = true; if (x === 1) { anim = null; n.done?.(); }
}
function recentre() { // keep a followed object in the middle as time runs
  const f = sky.focus; if (!f || !S.follow) return; if (f.kind === 'body') f.v = BODY[f.name].v; const [a, h] = aim(f); sky.az = a; sky.alt = floorAlt(h, sky.fov);
}
function layout() {
  sky.resize(); const p = $('panel').getBoundingClientRect(), W = innerWidth, H = innerHeight, bar = document.querySelector('footer').getBoundingClientRect().top;
  if (W >= 680) { const l = p.right; sky.freeW = W - l; sky.freeH = bar - 60; sky.cx = (l + W) / 2 / W; sky.cy = (60 + bar) / 2 / H; }
  else { const b = $('panel').classList.contains('folded') ? bar : p.top; sky.freeW = W; sky.freeH = Math.max(b - 60, 160); sky.cx = .5; sky.cy = (60 + b) / 2 / H; }
}

// ---------- pointer, wheel, keys
const el = $('sky'), ptr = new Map(); let moved = 0, pinch = 0;
const free = () => { anim = null; S.follow = false; sky.dirty = true; };
const zoomTo = f => { const keep = S.follow; free(); S.follow = keep; sky.fov = clamp(f, .008, 130); };
el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.clientX, e.clientY]); if (ptr.size === 1) moved = 0; pinch = 0; closeSettings(); });
el.addEventListener('pointermove', e => {
  const o = ptr.get(e.pointerId); if (!o) { el.style.cursor = sky.pick(e.clientX, e.clientY) ? 'pointer' : ''; return; }
  const dx = e.clientX - o[0], dy = e.clientY - o[1]; moved += Math.abs(dx) + Math.abs(dy); ptr.set(e.pointerId, [e.clientX, e.clientY]);
  if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoomTo(sky.fov * pinch / d); pinch = d; return; }
  if (moved < 5) return; free(); if (S.auto) stopAuto(); sky.view(); const deg = 1 / sky.s / D;
  sky.az = (sky.az - dx * deg / Math.max(Math.cos(sky.alt * D), .15) + 360) % 360; sky.alt = clamp(sky.alt + dy * deg, -25, 89.5);
});
const lift = e => { const had = ptr.delete(e.pointerId); pinch = 0; if (had && e.type === 'pointerup' && moved < 6) { const o = sky.pick(e.clientX, e.clientY); if (o) { setRun(false); showObj(o); } } };
el.addEventListener('pointerup', lift); el.addEventListener('pointercancel', lift);
el.addEventListener('wheel', e => { e.preventDefault(); zoomTo(sky.fov * Math.exp(clamp(e.deltaY * (e.deltaMode ? 20 : 1), -120, 120) * .0022)); }, { passive: false });
el.addEventListener('keydown', e => {
  const s = sky.fov / 10, m = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key];
  if (m) { free(); sky.az = (sky.az + m[0] + 360) % 360; sky.alt = clamp(sky.alt + m[1], -25, 89.5); e.preventDefault(); }
  else if (e.key === '+' || e.key === '=') zoomTo(sky.fov * .8); else if (e.key === '-') zoomTo(sky.fov * 1.25);
});
$('zin').onclick = () => zoomTo(sky.fov * .6); $('zout').onclick = () => zoomTo(sky.fov / .6);

// ---------- time bar
function setRun(on) { S.run = on; if (on) { S.live = false; anim = null; if (S.t >= night.to - MIN || S.t < night.from) setTime(night.from); } $('playIcon').setAttribute('d', on ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4l13 8-13 8z'); $('play').setAttribute('aria-label', on ? 'Pause' : 'Run the night forwards'); }
$('play').onclick = () => { stopAuto(); setRun(!S.run); };
$('time').oninput = e => { stopAuto(); setRun(false); anim = null; S.live = false; setTime(night.from + e.target.value * MIN); recentre(); };
$('live').onclick = () => { stopAuto(); setRun(false); anim = null; S.live = true; const d = tonight(); if (d !== S.date) { S.date = d; refresh(); S.live = true; } setTime(Date.now()); recentre(); };

// ---------- search
const INDEX = [...BODIES.map(o => [o.name, o.name === 'Sun' ? 'Star' : o.name === 'Moon' ? 'Moon' : 'Planet', o]), ...CONS.map(o => [o.name, 'Constellation, ' + o.en, o]), ...DEEPS.map(o => [o.name, o.type, o]),
  ...STARS.filter(s => s.name || (s.des && s.mag < 4.5)).map(o => [o.name || `${o.des} ${CON[o.con]?.gen || ''}`, `Star in ${CON[o.con]?.name || ''}${o.name && o.des ? ', ' + o.des : ''}`, o])]
  .filter((x, i, a) => x[2].kind !== 'con' || a.findIndex(y => y[2].kind === 'con' && y[0] === x[0]) === i);
let found = [], sel = 0;
function search() {
  const q = plain($('find').value.trim()); sel = 0;
  found = q ? INDEX.map(x => { const n = plain(x[0]), i = n.indexOf(q); return [i === 0 ? 0 : i > 0 && n[i - 1] === ' ' ? 1 : plain(x[1]).includes(q) ? 2 : i > 0 ? 3 : 9, x]; }).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).slice(0, 7).map(x => x[1]) : [];
  $('found').innerHTML = found.length ? found.map((x, i) => `<li role="option" id="f${i}" data-i="${i}" aria-selected="${i === sel}">${esc(x[0])}<small>${esc(x[1])}</small></li>`).join('') : q ? '<li>Nothing by that name</li>' : '';
  $('found').hidden = !q; $('find').setAttribute('aria-expanded', !!q); $('find').setAttribute('aria-activedescendant', found.length ? 'f0' : '');
}
function choose(i) { const x = found[i]; if (!x) return; $('find').value = ''; search(); $('find').blur(); setRun(false); showObj(x[2]); }
$('find').oninput = search; $('find').onfocus = () => { closeSettings(); search(); };
$('find').onblur = () => setTimeout(() => { $('found').hidden = true; }, 150);
$('find').onkeydown = e => {
  if (e.key === 'Enter') choose(sel); else if (e.key === 'Escape') { $('find').value = ''; search(); }
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length) { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length; [...$('found').children].forEach((l, i) => l.setAttribute('aria-selected', i === sel)); $('find').setAttribute('aria-activedescendant', 'f' + sel); }
};
$('found').onpointerdown = e => { const l = e.target.closest('[data-i]'); if (l) { e.preventDefault(); choose(+l.dataset.i); } };

// ---------- settings
const TOGGLES = [['lines', 'Constellation lines'], ['names', 'Names'], ['deep', 'Galaxies, clusters and nebulae'], ['mw', 'Milky Way'], ['atmo', 'Twilight, moonlight and haze'], ['grid', 'Height and direction grid'], ['red', 'Red light, to protect night vision']];
$('toggles').innerHTML = TOGGLES.map(([k, t]) => `<label><input type="checkbox" id="opt-${k}">${t}</label>`).join('');
$('city').innerHTML = '<option value="">Custom coordinates</option>' + PLACES.map((p, i) => `<option value="${i}">${esc(p[0])}</option>`).join('');
const setSettings = on => { $('settings').hidden = !on; for (const b of ['placeBtn', 'setBtn']) $(b).setAttribute('aria-expanded', on); };
function closeSettings() { setSettings(false); }
$('placeBtn').onclick = $('setBtn').onclick = () => setSettings($('settings').hidden);
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('settings').hidden) { closeSettings(); $('setBtn').focus(); } });
$('toggles').onchange = e => { const k = e.target.id.slice(4); if (k === 'red') { S.red = e.target.checked; $('red').hidden = !S.red; } else sky.opt[k] = e.target.checked; sky.dirty = true; save(); };
$('dark').onchange = e => { sky.opt.dark = +e.target.value; sky.dirty = true; save(); };
$('city').onchange = e => { if (e.target.value === '') return $('lat').focus(); moveTo(mkPlace(PLACES[e.target.value])); };
$('lat').onchange = $('lon').onchange = () => {
  const lat = parseFloat($('lat').value), lon = parseFloat($('lon').value); if (!(Math.abs(lat) <= 89 && Math.abs(lon) <= 180)) { fillPlace(); $('placeNote').textContent = 'Use −89 to 89 for latitude and −180 to 180 for longitude.'; return; }
  const n = nearest(lat, lon); moveTo({ name: `${num(Math.abs(lat), 1)}°${lat < 0 ? 'S' : 'N'}, ${num(Math.abs(lon), 1)}°${lon < 0 ? 'W' : 'E'}`, lat, lon, tz: n[3], near: n[0] });
};
$('date').onchange = e => { if (/^(19|20|21)\d\d-/.test(e.target.value)) { S.date = e.target.value; refresh(); opening(); save(); } else fillPlace(); };
function moveTo(p) { const was = S.date === tonight(); S.place = p; S.guessed = false; if (was) S.date = tonight(); refresh(); opening(); save(); }
function fillPlace() {
  const p = S.place, i = PLACES.findIndex(q => q[0] === p.name && !p.near); $('city').value = i < 0 ? '' : i; $('lat').value = +p.lat.toFixed(2); $('lon').value = +p.lon.toFixed(2); $('date').value = S.date; $('placeName').textContent = p.name;
  $('placeNote').textContent = p.near ? `Times use the clock in ${p.near}, the nearest listed city.` : 'East and north are positive. Times are local to the place.';
}
const save = () => store.set({ place: S.guessed ? null : S.place, opt: sky.opt });
function refresh() { stopAuto(); setRun(false); anim = null; S.live = false; setNight(); fillPlace(); setTime(clamp(S.t, night.from, night.to)); home(); }
function opening() { // face the most interesting part of the sky as the stars come out
  const n = Date.now(), v = night.view, now = S.date === tonight() && n > v[0] && n < v[1]; S.live = now; setTime(now ? n : v[0] + 20 * MIN);
  const up = tour.map(s => [s, apply(sky.M, s.body ? BODY[s.body].v : s.v)]).filter(x => altOf(x[1]) > 10), dirs = [...Array(24).keys()].map(i => i * 15);
  const score = a => up.reduce((q, [, e]) => q + Math.max(0, Math.cos((azOf(e) - a) * D) - .3), 0);
  sky.az = dirs.reduce((a, b) => score(b) > score(a) ? b : a, 180); sky.fov = 88; sky.alt = 29; sky.dirty = true;
}
const foldLabel = () => { const f = $('panel').classList.contains('folded'); $('fold').textContent = f ? 'Show guide' : 'Hide'; $('fold').setAttribute('aria-expanded', !f); };
$('fold').onclick = () => { $('panel').classList.toggle('folded'); foldLabel(); layout(); };

// ---------- main loop
let last = 0, lastGL = 0, tick = 0;
function frame(now) {
  const dt = Math.min(now - last, 100); last = now;
  if (anim) stepAnim(now);
  else if (S.run) { const t = S.t + dt * 720; if (t >= night.to) { setTime(night.to); setRun(false); } else setTime(t); recentre(); }
  else if (S.live && now - tick > 5000) { tick = now; setTime(Date.now()); recentre(); }
  if (S.auto && !anim && !talking && now > autoAt) S.stop < tour.length - 1 ? goStop(S.stop + 1, true) : home();
  const twinkle = !calm.matches && sky.fov > 2;
  if (sky.dirty || (twinkle && now - lastGL > 50)) { lastGL = now; sky.draw(now / 1000, twinkle); }
  requestAnimationFrame(frame);
}
function boot(d) {
  const s = store.get(); Object.assign(sky.opt, s.opt); const p = d?.place || s.place;
  if (p && isFinite(p.lat) && isFinite(p.lon) && p.tz) S.place = p; else { S.place = guessPlace(); S.guessed = true; }
  if (d?.guessed) S.guessed = true;
  for (const [k] of TOGGLES) $('opt-' + k).checked = !!sky.opt[k]; $('dark').value = sky.opt.dark;
  S.date = d?.date || tonight(); layout(); sky.setTime(new Date(S.t), observer()); refresh(); opening();
  if (d?.t) { S.live = false; setTime(d.t); Object.assign(sky, d.view); if (d.stop >= 0) goStop(d.stop); }
  addEventListener('resize', layout); document.fonts?.ready.then(() => { layout(); sky.dirty = true; }); requestAnimationFrame(frame);
}
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ place: S.place, guessed: S.guessed, date: S.date, t: S.live ? 0 : S.t, stop: S.stop, view: { az: sky.az, alt: sky.alt, fov: sky.fov } }));
hot?.ready ? hot.ready(boot) : boot(hot?.data);
window.planetarium = { sky, S, goStop, get tour() { return tour; }, get night() { return night; }, moveTo, mkPlace, setDate(d) { S.date = d; refresh(); opening(); }, showObj, INDEX };
}
