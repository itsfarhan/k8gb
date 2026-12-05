// "Ask any resolver": the A records a resolver gets right now, set in Recursive so the type itself can move.
import { CLUSTERS, answer, shares, regionForTimeZone } from './strategy.js';

const PERIOD_MS = 3200;           // one TTL, sped up
const NAME = 'shop.example.com';

// `region` is the visitor's nearest cluster id, guessed from the time zone. Never a place name.
export function noteFor(mode, region) {
  if (mode === 'weighted') return '<b>Weighted.</b> Heavier clusters come first more often. Here the type weight follows the traffic weight.';
  if (mode === 'failover') return '<b>Failover.</b> Only the primary answers. If its pods stop being ready, the next cluster answers instead.';
  if (mode === 'geoip') {
    return `<b>GeoIP.</b> Your time zone puts you nearest ${region}, so you get the closest healthy cluster. k8gb itself uses the client subnet your resolver sends.`;
  }
  return '<b>Round robin.</b> Every healthy record comes back, rotated each TTL so traffic spreads evenly.';
}

function sizing(mode, share, isLead) {
  if (mode === 'weighted' && share != null) return { size: 22 + share * .9, wght: Math.round(300 + share * 11) };
  return isLead ? { size: 62, wght: 650 } : { size: 30, wght: 500 };
}

export function mountAnswer({ root, fleet, reduced, isStatic, againEl }) {
  const { state } = fleet;
  const qname = root.querySelector('#qname');
  const recordsEl = root.querySelector('#records');
  const bar = root.querySelector('#ttlbar');
  const note = root.querySelector('#ask-note');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  const caller = regionForTimeZone(tz);
  const autoplay = !reduced && !isStatic;

  const letters = [...NAME].map(ch => {
    const s = document.createElement('span');
    s.textContent = ch; s.setAttribute('aria-hidden', 'true');
    if (ch === '.') s.className = 'dot';
    qname.append(s);
    return s;
  });

  // the name morphs to monospace and back as it resolves, one letter after the next
  function ripple() {
    if (reduced) return;
    const t0 = performance.now();
    const step = now => {
      const t = (now - t0) / 1000;
      let busy = false;
      letters.forEach((el, i) => {
        const p = Math.min(Math.max((t - i * .04) / .7, 0), 1);
        const v = Math.sin(p * Math.PI);
        if (p < 1) busy = true;
        el.style.setProperty('--mono', v.toFixed(3));
        el.style.setProperty('--casl', (v * .5).toFixed(3));
        el.style.setProperty('--w', String(Math.round(800 - v * 260)));
      });
      if (busy) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function scramble(el, to, ms = 420) {
    if (reduced) { el.textContent = to; return; }
    const t0 = performance.now();
    const step = now => {
      const p = Math.min((now - t0) / ms, 1);
      el.textContent = [...to].map((ch, i) => (ch === '.' || p * to.length > i + Math.random() * 2 ? ch : String((Math.random() * 10) | 0))).join('');
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // one element per cluster, kept mounted so size and weight changes can transition
  const recs = CLUSTERS.map(c => {
    const d = document.createElement('div');
    d.className = 'rec';
    d.innerHTML = `<span class="ip">${c.ip}</span><span class="from">A record · <b>${c.id}</b></span>`;
    recordsEl.append(d);
    return d;
  });

  let tick = 0, rand = isStatic ? .2 : Math.random(), order = [];
  const compute = () => { order = answer(state.mode, fleet.ups(), { tick, rand, caller }); };

  function render(scrambleIps) {
    const s = shares(state.mode, fleet.ups());
    recs.forEach((d, i) => {
      const pos = order.indexOf(i);
      const c = state.clusters[i];
      d.hidden = pos === -1;
      d.style.order = String(pos);
      d.classList.toggle('lead', pos === 0);
      d.classList.toggle('struck', c.draining || !c.up);
      const { size, wght } = sizing(state.mode, s?.[i], pos === 0);
      d.style.setProperty('--size', `${size.toFixed(1)}px`);
      d.style.setProperty('--wght', String(wght));
      if (scrambleIps && pos !== -1) scramble(d.querySelector('.ip'), CLUSTERS[i].ip);
    });
    recordsEl.classList.toggle('nx', order.length === 0);
    note.innerHTML = noteFor(state.mode, caller);
  }

  function advance() {
    tick += 1; rand = Math.random();
    compute(); ripple(); render(true);
  }

  // a new strategy answers at once; health changes show now and settle at the next TTL
  fleet.subscribe((_s, change) => {
    if (change.type === 'mode' || change.type === 'reset' || !autoplay) { compute(); ripple(); render(true); return; }
    render(false);
  });

  let visible = false, elapsed = isStatic ? PERIOD_MS * .6 : 0, last = performance.now();
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(root);
  function loop(now) {
    const dt = now - last; last = now;
    if (visible && !document.hidden) {
      elapsed += dt;
      if (elapsed >= PERIOD_MS) { elapsed = 0; advance(); }
      bar.style.setProperty('--p', (elapsed / PERIOD_MS).toFixed(3));
    }
    requestAnimationFrame(loop);
  }

  againEl.addEventListener('click', () => { elapsed = 0; advance(); });

  compute(); render(false);
  bar.style.setProperty('--p', (elapsed / PERIOD_MS).toFixed(3));
  if (autoplay) requestAnimationFrame(loop);
  return { advance };
}
