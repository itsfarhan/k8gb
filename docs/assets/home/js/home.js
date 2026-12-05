// k8gb docs homepage hero: the traffic view and the DNS answer, both views of one fleet.
// Loaded only on the homepage, from overrides/partials/home-hero.html.
import { createFleet, optionsFromUrl, DRAIN_MS } from './state.js';
import { mountAnswer } from './answer.js';

const home = document.querySelector('.k8-home');
const $ = sel => home.querySelector(sel);
const EASE = [.16, 1, .3, 1];
const MODE_LABEL = { roundRobin: 'RoundRobin', weighted: 'Weighted', failover: 'Failover', geoip: 'GeoIP' };

const opts = optionsFromUrl(location.search);
const REDUCED = opts.isStatic || matchMedia('(prefers-reduced-motion: reduce)').matches;
const fleet = createFleet({ mode: opts.mode, down: opts.down, drainMs: REDUCED ? 0 : DRAIN_MS });
const { state } = fleet;
const Motion = window.Motion;

// strategy control: labels and the answer change together
const segButtons = [...home.querySelectorAll('.seg button')];
function chooseMode(mode) {
  if (mode === state.mode) return;
  if (!REDUCED && document.startViewTransition) document.startViewTransition(() => fleet.setMode(mode));
  else fleet.setMode(mode);
}
segButtons.forEach(b => b.addEventListener('click', () => chooseMode(b.dataset.mode)));

function renderStatus(_s, change = {}) {
  const live = state.clusters.filter(c => c.up).length, total = state.clusters.length;
  segButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode)));
  const say = {
    down: `${change.id} failed. ${live} of ${total} clusters answering.`,
    up: `${change.id} is back.`,
    mode: `Strategy: ${MODE_LABEL[state.mode]}.`,
    reset: 'All clusters restored. Strategy: RoundRobin.',
  }[change.type];
  if (say) $('#k8-announce').textContent = say;
  $('#mesh-status').innerHTML = live === total ? `All <em>${total}</em> clusters answering.` : `<em>${live} of ${total}</em> still answering.`;
}
fleet.subscribe(renderStatus);
renderStatus();

// hero field (Three.js); the docs header sits above the hero, so the nav line is the hero's top edge
let field = null;
try {
  const { mountField } = await import('./field.js');
  field = mountField({
    hero: $('.hero'), canvas: $('#field'), polesEl: $('#poles'), stageEl: $('#stage'), navEl: $('.k8-navline'),
    maskEls: [$('.copy'), $('.run'), $('.control')], fleet, reduced: REDUCED, drainMs: REDUCED ? 0 : DRAIN_MS,
  });
} catch (err) {
  document.documentElement.classList.add('no-webgl');
  console.warn('k8gb: hero field unavailable', err);
}

// the DNS answer
mountAnswer({ root: $('#ask'), fleet, reduced: REDUCED, isStatic: opts.isStatic, againEl: $('#again') });

// the mesh: Three.js only once the band is near, a flat diagram when WebGL is missing or fails
const meshSection = $('#mesh');
let meshStarted = false;
async function startMesh() {
  if (meshStarted) return;
  meshStarted = true;
  const args = { stage: $('#mesh-stage'), canvas: $('#mesh-canvas'), labelsEl: $('#mesh-labels'), svg: $('#mesh-flat'), fleet, reduced: REDUCED };
  const flat = async () => {
    const { mountFlatMesh } = await import('./mesh-flat.js');
    meshSection.classList.add('flat');
    mountFlatMesh(args);
  };
  if (document.documentElement.classList.contains('no-webgl')) { await flat(); return; }
  try {
    const { mountMesh } = await import('./mesh.js');
    mountMesh(args);
  } catch (err) {
    console.warn('k8gb: 3D mesh unavailable, showing the flat diagram', err);
    await flat();
  }
}
new IntersectionObserver(([e]) => { if (e.isIntersecting) startMesh(); }, { rootMargin: '100% 0px' }).observe(meshSection);

// copy command
const copyBtn = $('.cmd button');
copyBtn.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(copyBtn.dataset.copy); } catch { /* clipboard blocked: the command stays selectable */ }
  const label = copyBtn.querySelector('span');
  label.textContent = 'Copied';
  setTimeout(() => { label.textContent = 'Copy'; }, 1600);
});

// one authored entrance for the hero; the answer heading rises when it scrolls in
if (!REDUCED && Motion) {
  const { animate, stagger, inView } = Motion;
  const all = sel => home.querySelectorAll(sel);
  if (field?.uniforms) animate(field.uniforms.uGrow, { value: 1 }, { duration: 2.2, ease: EASE });
  animate(all('h1 .ln > span'), { transform: ['translateY(105%)', 'translateY(0)'] }, { duration: .9, delay: stagger(.09, { startDelay: .15 }), ease: EASE });
  animate(all('.lede, .foot'), { opacity: [0, 1], transform: ['translateY(14px)', 'translateY(0)'] }, { duration: .8, delay: stagger(.1, { startDelay: .45 }), ease: EASE });
  animate(all('.pole'), { opacity: [0, 1], transform: ['translate(-50%,-50%) scale(.9)', 'translate(-50%,-50%) scale(1)'] }, { duration: .7, delay: stagger(.08, { startDelay: .6 }), ease: EASE });
  const below = el => el.getBoundingClientRect().top > innerHeight;
  all('.lines').forEach(h => {
    const spans = h.querySelectorAll('.ln > span');
    if (!below(h)) return;
    spans.forEach(s => { s.style.transform = 'translateY(105%)'; });
    inView(h, () => { animate(spans, { transform: 'translateY(0)' }, { duration: .8, delay: stagger(.08), ease: EASE }); }, { amount: .6 });
  });
}
