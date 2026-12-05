// Hero: a slowly turning globe. Field lines arc from a DNS query to the clusters that answer it,
// as many lines to each cluster as its share of the answers. A plain 2D canvas, so it draws in
// every browser, WebGL or not. The clusters are real buttons laid over it.
import { CLUSTERS, PRIMARY, shares, answer, regionForTimeZone } from './strategy.js';
import {
  alloc, landDots, vec, slerp, rotate, spinToFace, project, arcPoints, REGION_AT, CALLERS, callerRegion, callerFor,
  spreadLabels, TILT, OPENING_SPIN,
} from './globe-geo.js';
import * as DOTS from './globe-dots.js';

const LINES = 12;
const TURN_MS = 72000;          // one full turn of the globe
const CALLER_MS = 7000;         // how long the query stays in one place
const TAU = Math.PI * 2;
const inOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

function hintFor(mode, clusters) {
  const primary = clusters.find(c => c.id === PRIMARY);
  if (mode === 'weighted') return 'Traffic splits 40 / 30 / 20 / 10 by weight. <b>Fail one and the rest re-split.</b>';
  if (mode === 'geoip') return 'Each query gets the closest healthy cluster. <b>Fail one to see its region re-routed.</b>';
  if (mode === 'failover') {
    return primary.up && !primary.draining
      ? `${PRIMARY} is primary and takes everything. <b>Fail it to watch traffic move.</b>`
      : `<b>${PRIMARY} is out</b>, so the next healthy cluster takes everything until it is back.`;
  }
  return 'Every healthy cluster takes a turn. <b>Click a cluster to fail it.</b>';
}

function visitorRegion() {
  try { return regionForTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch { return 'eu-west-1'; }
}

export function mountGlobe({ hero, canvas, polesEl, stageEl, fleet, reduced, drainMs }) {
  const ctx = canvas.getContext('2d');
  const { state } = fleet;
  const css = getComputedStyle(hero);
  const token = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const INK = token('--ink', '#17140F'), RED = token('--red', '#DC0032'), DISC = token('--paper-3', '#FBF9F5');
  const FONT = token('--data', 'ui-monospace, monospace');
  const dots = landDots(DOTS);
  const sites = CLUSTERS.map(c => vec(...REGION_AT[c.id]));

  let W = 0, H = 0, dpr = 1, disc = { cx: 0, cy: 0, R: 1 }, narrow = false;
  let spin = OPENING_SPIN, spinTo = null, hover = false, focused = false, drag = null, visible = true;
  let caller = callerFor(visitorRegion()), cFrom = vec(...CALLERS[caller]), cNow = cFrom, cT = 1, callerClock = 0;
  let pulseTok = null, nextTok = 0;
  const lines = Array.from({ length: LINES }, (_, k) => ({ k, to: -1, from: -1, t: 1 }));
  const front = CLUSTERS.map(() => true), shift = CLUSTERS.map(() => 0);
  let tagSize = CLUSTERS.map(() => [0, 0]);
  const measureTags = () => { tagSize = poles.map(b => { const t = b.querySelector('.tag'); return [t.offsetWidth, t.offsetHeight]; }); };

  // cluster buttons over the globe
  const poles = CLUSTERS.map((c, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pole'; b.dataset.id = c.id;
    b.style.setProperty('--drain', `${drainMs}ms`);
    b.innerHTML = `<svg class="ring" viewBox="0 0 64 64" aria-hidden="true"><circle class="track" cx="32" cy="32" r="28"/><circle class="ttl" cx="32" cy="32" r="28"/></svg>
      <span class="core" aria-hidden="true"></span><span class="tag"><span class="share" style="view-transition-name:share-${i}"></span><b>${c.id}</b><span class="pods"></span></span>`;
    b.addEventListener('click', () => fleet.toggle(c.id));
    // a cluster on the far side stays in the tab order; focusing it turns the globe to face it
    b.addEventListener('focus', () => { focused = true; if (!front[i]) faceCluster(i); kick(); });
    b.addEventListener('blur', () => { focused = false; kick(); });
    polesEl.append(b);
    return b;
  });

  function faceCluster(i) {
    const target = spin + wrap(spinToFace(REGION_AT[CLUSTERS[i].id][0]) - spin);
    if (reduced) { spin = target; spinTo = null; } else spinTo = target;
  }

  // share of the 12 lines per cluster: the strategy's split, or for GeoIP the one nearest cluster
  function lineShares() {
    const ups = fleet.ups();
    if (state.mode !== 'geoip') return shares(state.mode, ups);
    const [pick] = answer('geoip', ups, { caller: callerRegion(...CALLERS[caller]) });
    return ups.map((_, i) => (i === pick ? 1 : 0));
  }

  // keep lines that still have a place, move the rest to clusters that need more
  function syncLines() {
    const quota = alloc(lineShares(), LINES);
    lines.forEach(l => { l.keep = l.to >= 0 && quota[l.to] > 0; if (l.keep) quota[l.to] -= 1; });
    lines.forEach(l => {
      if (l.keep) return;
      const j = quota.findIndex(q => q > 0);
      if (j >= 0) quota[j] -= 1;
      if (j !== l.to) { l.from = l.to; l.to = j; l.t = reduced ? 1 : 0; }
    });
  }

  function paint() {
    const s = shares(state.mode, fleet.ups());
    state.clusters.forEach((c, i) => {
      const b = poles[i];
      b.classList.toggle('down', !c.up);
      b.classList.toggle('draining', c.draining);
      b.setAttribute('aria-label', `${c.id}, ${c.draining ? 'draining' : c.up ? 'healthy' : 'failed'}. ${c.up && !c.draining ? 'Fail' : 'Restore'} it.`);
      b.querySelector('.share').textContent = s ? `${s[i]}%` : 'geo';
      b.querySelector('.pods').textContent = c.draining ? 'TTL draining' : c.up ? '3/3 pods ready' : '0/3 ready, out of DNS';
    });
    document.getElementById('hint').innerHTML = hintFor(state.mode, state.clusters);
    measureTags();
    syncLines();
    kick();
  }

  function moveCaller(next) {
    cFrom = cNow; caller = next; cT = reduced ? 1 : 0;
    if (state.mode === 'geoip') syncLines();
  }

  function pulse(b) {
    b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit');
  }

  // advance every animation by dt ms; true while something is still moving
  function step(dt, now) {
    let busy = !!drag;
    const paused = hover || focused || !!drag;
    if (spinTo !== null) {
      spin += (spinTo - spin) * (1 - Math.exp(-dt / 160));
      if (Math.abs(spinTo - spin) < 1e-3) { spin = spinTo; spinTo = null; } else busy = true;
    } else if (!reduced && !paused) spin += (dt * TAU) / TURN_MS;
    if (!reduced && !paused && (callerClock += dt) >= CALLER_MS) { callerClock = 0; moveCaller((caller + 1) % CALLERS.length); }
    if (cT < 1) { cT = Math.min(1, cT + dt / 1400); busy = true; }
    cNow = slerp(cFrom, vec(...CALLERS[caller]), inOut(cT));
    lines.forEach(l => { if (l.t < 1) { l.t = Math.min(1, l.t + dt / 900); busy = true; } });
    if (!reduced && !pulseTok && now > nextTok) {
      const settled = lines.filter(l => l.to >= 0 && l.t >= 1);
      if (settled.length) pulseTok = { k: settled[Math.floor(Math.random() * settled.length)].k, t: 0 };
    }
    if (pulseTok) {
      const l = lines[pulseTok.k];
      pulseTok.t += dt / 1300;
      if (l.to < 0 || l.t < 1) pulseTok = null;
      else if (pulseTok.t >= 1.35) { pulseTok = null; nextTok = now + 500; }
      else if (pulseTok.t >= 1 && !pulseTok.hit) { pulseTok.hit = true; pulse(poles[l.to]); }
    }
    return busy;
  }

  function strokeArc(P, n, end) {
    ctx.beginPath();
    let pen = false;
    for (let i = 0; i < n; i++) {
      const q = P[i];
      if (q[2] <= 0 && q[0] * q[0] + q[1] * q[1] <= 1) { pen = false; continue; }
      const [x, y] = project(q, disc);
      if (pen) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      pen = true;
    }
    if (end && pen) ctx.lineTo(end[0], end[1]);
    ctx.stroke();
  }

  function drawQuery(x, y, a) {
    ctx.globalAlpha = a * 0.35; ctx.strokeStyle = INK; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x, y, 8.5, 0, TAU); ctx.stroke();
    ctx.globalAlpha = a; ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(x, y, 3.5, 0, TAU); ctx.fill();
    ctx.font = `500 12px ${FONT}`;
    const w = ctx.measureText('query').width;
    ctx.globalAlpha = a * 0.9; ctx.fillStyle = DISC; ctx.fillRect(x + 12, y - 8, w + 8, 16);
    ctx.globalAlpha = a * 0.8; ctx.fillStyle = INK; ctx.fillText('query', x + 16, y + 4);
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const { cx, cy, R } = disc;
    ctx.globalAlpha = 1; ctx.fillStyle = DISC;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.fill();
    ctx.globalAlpha = 0.12; ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.stroke();

    // land, darker towards the middle of the front face
    const r = Math.max(1, R / 200), shade = [[], [], []];
    for (const p of dots) {
      const q = rotate(p, spin, TILT);
      if (q[2] > 0) shade[q[2] < 0.35 ? 0 : q[2] < 0.7 ? 1 : 2].push(q);
    }
    ctx.fillStyle = INK;
    shade.forEach((qs, i) => {
      ctx.globalAlpha = [0.12, 0.22, 0.32][i];
      ctx.beginPath();
      for (const q of qs) { const [x, y] = project(q, disc); ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); }
      ctx.fill();
    });

    // field lines from the query, fanned per cluster
    const groups = CLUSTERS.map((_, i) => lines.filter(l => l.to === i));
    for (const l of lines) {
      let b, frac = 1, fan = 0;
      if (l.to >= 0) {
        const g = groups[l.to];
        fan = g.indexOf(l) - (g.length - 1) / 2;
        b = sites[l.to];
        if (l.t < 1) { if (l.from >= 0) b = slerp(sites[l.from], b, inOut(l.t)); else frac = inOut(l.t); }
      } else if (l.from >= 0 && l.t < 1) { b = sites[l.from]; frac = 1 - inOut(l.t); } else continue;
      if (frac < 0.02) continue;
      const P = arcPoints(cNow, b, fan, frac).map(p => rotate(p, spin, TILT));
      ctx.globalAlpha = 0.3; ctx.strokeStyle = INK; ctx.lineWidth = 1;
      strokeArc(P, P.length);
      if (pulseTok && pulseTok.k === l.k) {
        ctx.lineWidth = 1.6; ctx.strokeStyle = RED;
        if (pulseTok.t < 1) {
          const i = Math.max(1, Math.round(inOut(pulseTok.t) * (P.length - 1)));
          ctx.globalAlpha = 0.85; strokeArc(P, i + 1);
          const q = P[i];
          if (q[2] > 0 || q[0] * q[0] + q[1] * q[1] > 1) {
            const [x, y] = project(q, disc);
            ctx.globalAlpha = 1; ctx.fillStyle = RED; ctx.beginPath(); ctx.arc(x, y, 3.2, 0, TAU); ctx.fill();
          }
        } else { ctx.globalAlpha = 0.85 * (1 - (pulseTok.t - 1) / 0.35); strokeArc(P, P.length); }
      }
    }

    const q = rotate(cNow, spin, TILT);
    if (q[2] > 0) drawQuery(...project(q, disc), Math.min(1, q[2] * 4));
    ctx.globalAlpha = 1;
    placePoles();
  }

  // each mark sits on its region; its label goes to the right (left near the edge of the hero)
  // and moves down, easing, when it would cover another label
  function placePoles() {
    const boxes = [], shown = [];
    sites.forEach((p, i) => {
      const q = rotate(p, spin, TILT), [x, y] = project(q, disc), b = poles[i], [w, h] = tagSize[i];
      const gap = narrow ? 30 : 40, flip = x + gap + w + 8 > W;  // gap: the label offset in home.css
      front[i] = q[2] > 0.06;
      b.classList.toggle('behind', !front[i]);
      b.classList.toggle('flip', flip);
      b.style.left = `${x}px`; b.style.top = `${y}px`;
      if (!front[i]) return;
      const x0 = flip ? x - gap - w : x + gap;
      boxes.push({ x0, x1: x0 + w, y0: y - h / 2, h });
      shown.push(i);
    });
    const dy = spreadLabels(boxes, 6);
    shown.forEach((i, k) => {
      shift[i] = reduced ? dy[k] : shift[i] + (dy[k] - shift[i]) * 0.25;
      poles[i].style.setProperty('--dy', `${shift[i].toFixed(1)}px`);
    });
  }

  function layout() {
    const r = hero.getBoundingClientRect(), s = stageEl.getBoundingClientRect();
    W = r.width; H = r.height; dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    disc = { cx: s.left - r.left + s.width / 2, cy: s.top - r.top + s.height / 2, R: Math.max(60, (Math.min(s.width, s.height) / 2) * 0.8) };
    narrow = matchMedia('(max-width: 760px)').matches;
    measureTags();
    draw();
  }

  // drag to turn; hovering the globe holds it still
  const overGlobe = e => {
    const r = hero.getBoundingClientRect();
    return Math.hypot(e.clientX - r.left - disc.cx, e.clientY - r.top - disc.cy) < disc.R * 1.1;
  };
  canvas.addEventListener('pointerdown', e => {
    if (!overGlobe(e)) return;
    drag = { x: e.clientX, spin }; spinTo = null;
    canvas.setPointerCapture(e.pointerId);
    kick();
  });
  canvas.addEventListener('pointermove', e => {
    if (drag) { spin = drag.spin + (e.clientX - drag.x) / disc.R; return; }
    hover = overGlobe(e);
    canvas.style.cursor = hover ? 'grab' : '';
  });
  const release = () => { drag = null; kick(); };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { hover = false; });

  // one frame loop, running only while the hero is on screen and the tab is shown
  let running = false, last = 0;
  function frame(now) {
    const dt = last ? Math.min(64, now - last) : 16;
    last = now;
    const busy = step(dt, now);
    draw();
    if (visible && !document.hidden && (busy || !reduced)) requestAnimationFrame(frame);
    else { running = false; last = 0; }
  }
  function kick() {
    if (running || !W) return;
    running = true;
    requestAnimationFrame(frame);
  }
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) kick(); }).observe(hero);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });

  fleet.subscribe(paint);
  layout();
  nextTok = performance.now() + 1400;  // let the lines draw in before the first pulse
  paint();
  new ResizeObserver(() => requestAnimationFrame(layout)).observe(hero);
  if (document.fonts) document.fonts.ready.then(layout);
  return { poles, layout };
}
