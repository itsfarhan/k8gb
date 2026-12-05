// The answer card in the story: the name a resolver asks for and the A records it gets back
// right now, one chip each. The name is set in Recursive so the type itself moves as it resolves.
import { CLUSTERS, answer, regionForTimeZone } from './strategy.js';

const PERIOD_MS = 3200;           // one TTL, sped up
const NAME = 'shop.example.com';

export function mountAnswer({ root, fleet, reduced, isStatic }) {
  const { state } = fleet;
  const qname = root.querySelector('.qname');
  const chipsEl = root.querySelector('.chips');
  const caller = regionForTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone || '');
  const autoplay = !reduced && !isStatic;

  const letters = [...NAME].map(ch => {
    const s = document.createElement('span');
    s.textContent = ch; s.setAttribute('aria-hidden', 'true');
    qname.append(s);
    return s;
  });
  qname.setAttribute('aria-label', NAME);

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
        el.style.setProperty('--w', String(Math.round(700 - v * 220)));
      });
      if (busy) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // one chip per cluster, kept mounted so order and state changes can transition
  const chips = CLUSTERS.map(c => {
    const li = document.createElement('li');
    li.className = 'chip';
    li.innerHTML = `<span class="ip">${c.ip}</span><span class="from">${c.id}</span>`;
    chipsEl.append(li);
    return li;
  });

  let tick = 0, rand = isStatic ? .2 : Math.random(), order = [];
  const compute = () => { order = answer(state.mode, fleet.ups(), { tick, rand, caller }); };

  function render() {
    chips.forEach((li, i) => {
      const pos = order.indexOf(i), c = state.clusters[i];
      li.hidden = pos === -1;
      li.style.order = String(pos);
      li.classList.toggle('lead', pos === 0);
      li.classList.toggle('struck', c.draining || !c.up);
    });
    chipsEl.classList.toggle('nx', order.length === 0);
  }

  function ask() { tick += 1; rand = isStatic ? rand : Math.random(); compute(); ripple(); render(); }

  // a new strategy answers at once; health changes show now and settle at the next TTL
  fleet.subscribe((_s, change) => {
    if (change.type === 'mode' || change.type === 'reset' || !autoplay) { compute(); ripple(); }
    render();
  });

  let visible = false, elapsed = 0, last = performance.now();
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(root);
  function loop(now) {
    const dt = now - last; last = now;
    if (visible && !document.hidden) {
      elapsed += dt;
      if (elapsed >= PERIOD_MS) { elapsed = 0; ask(); }
    }
    requestAnimationFrame(loop);
  }

  compute(); render();
  if (autoplay) requestAnimationFrame(loop);
  return { ask };
}
