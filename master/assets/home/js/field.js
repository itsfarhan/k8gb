// Hero: a field of needles that all lean towards the clusters currently taking traffic.
// Throws if WebGL is unavailable; main.js catches that and switches to the CSS fallback.
import * as THREE from '../vendor/three.module.min.js';
import { CLUSTERS, PRIMARY, fieldStrengths, shares } from './strategy.js';
import { seeded } from './rand.js';

// Pole positions as fractions of the .stage box. 'flip' puts the label on the left.
const LAYOUT = {
  wide:   { 'eu-west-1': [.62, .40], 'us-east-1': [.34, .14], 'ap-south-1': [.86, .80, 'flip'], 'us-west-2': [.10, .60] },
  narrow: { 'eu-west-1': [.36, .64], 'us-east-1': [.60, .10], 'ap-south-1': [.84, .50], 'us-west-2': [.16, .26] },
};

function hintFor(mode, clusters) {
  const primary = clusters.find(c => c.id === PRIMARY);
  if (mode === 'weighted') return 'Traffic splits 40 / 30 / 20 / 10 by weight. <b>Fail one and the rest re-split.</b>';
  if (mode === 'geoip') return 'Each caller gets the closest healthy cluster. <b>Fail one to see its region re-routed.</b>';
  if (mode === 'failover') {
    return primary.up && !primary.draining
      ? `${PRIMARY} is primary and takes everything. <b>Fail it to watch traffic move.</b>`
      : `<b>${PRIMARY} is out</b>, so the next healthy cluster takes everything until it is back.`;
  }
  return 'Every healthy cluster takes a turn. <b>Click a cluster to fail it.</b>';
}

const VERTEX = /* glsl */`
  #define N 4
  uniform vec2 uPoles[N]; uniform float uStr[N]; uniform float uGeo;
  uniform vec2 uMouse; uniform float uMouseOn; uniform float uTime; uniform float uGrow;
  uniform vec4 uMasks[3]; uniform float uMaskMin[3]; uniform float uMaskFeather[3]; uniform vec2 uNav;
  attribute vec2 aBase; attribute float aRand;
  varying float vT; varying float vA; varying vec2 vUv;
  vec2 pull(vec2 p, vec2 x, float s) { vec2 d = p - x; return s * d / (dot(d, d) + 1600.0) * 1000.0; }
  void main() {
    vec2 x = aBase;
    vec2 F = vec2(0.0); vec2 G = vec2(0.0);
    float best = 1e9; float nearest = 1e9;
    for (int i = 0; i < N; i++) {
      F += pull(uPoles[i], x, uStr[i]);
      float d = distance(uPoles[i], x);
      float score = uStr[i] > 0.04 ? d : 1e9;
      if (score < best) { best = score; G = pull(uPoles[i], x, 1.0); }
      nearest = min(nearest, d);
    }
    F = mix(F, G, uGeo);                       // GeoIP: each needle answers only to its nearest live cluster
    float t = smoothstep(0.9, 7.5, length(F));
    float ang = atan(F.y, F.x);
    ang += sin(uTime * 0.55 + aRand * 6.2831) * 0.07 * (1.0 - t);
    vec2 dm = x - uMouse; float md = length(dm);
    ang += uMouseOn * exp(-(md * md) / (2.0 * 120.0 * 120.0)) * 1.5;
    float delay = clamp(nearest / 1400.0, 0.0, 1.0) * 0.62 + aRand * 0.12;
    float g = smoothstep(delay, delay + 0.3, uGrow);
    float len = mix(5.0, 16.5, t) * g;
    float thick = mix(1.05, 1.75, t);
    vec2 local = vec2(position.x * len, position.y * thick);
    float c = cos(ang); float s = sin(ang);
    vec2 world = x + vec2(local.x * c - local.y * s, local.x * s + local.y * c);
    float mask = 1.0;                          // calm zones under the copy, the command and the control
    for (int i = 0; i < 3; i++) {
      vec4 m = uMasks[i];
      vec2 q = max(vec2(m.x - x.x, m.y - x.y), vec2(x.x - (m.x + m.z), x.y - (m.y + m.w)));
      mask *= mix(uMaskMin[i], 1.0, smoothstep(0.0, uMaskFeather[i], length(max(q, 0.0))));
    }
    mask *= mix(0.22, 1.0, smoothstep(uNav.x, uNav.y, x.y));
    vT = t; vA = mix(0.2, 0.92, t) * mask * g; vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 0.0, 1.0);
  }`;

const FRAGMENT = /* glsl */`
  uniform vec3 uInk; uniform vec3 uRed;
  varying float vT; varying float vA; varying vec2 vUv;
  void main() {
    vec3 col = mix(uInk, uRed, smoothstep(0.42, 0.95, vT));
    float tip = 1.0 - smoothstep(0.8, 1.0, abs(vUv.x - 0.5) * 2.0);
    gl_FragColor = vec4(col, vA * tip);
  }`;

// Three r187 needs WebGL2. Probing a throwaway canvas first keeps Three from logging a context error.
function hasWebGL2() {
  try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; }
}

function createRenderer(canvas) {
  if (!hasWebGL2()) return null;
  try {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    r.setClearColor(0x000000, 0);
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    return r;
  } catch {
    return null; // no WebGL: the poles and controls still work over the CSS fallback
  }
}

export function mountField({ hero, canvas, polesEl, stageEl, maskEls, navEl, fleet, reduced, drainMs }) {
  const renderer = createRenderer(canvas);
  if (!renderer) document.documentElement.classList.add('no-webgl');
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(0, 1, 0, 1, -1, 1);
  const { state } = fleet;

  const uniforms = {
    uPoles: { value: CLUSTERS.map(() => new THREE.Vector2()) },
    uStr: { value: fieldStrengths(state.mode, fleet.ups()) },
    uGeo: { value: state.mode === 'geoip' ? 1 : 0 },
    uMouse: { value: new THREE.Vector2(-9999, -9999) },
    uMouseOn: { value: 0 },
    uTime: { value: 0 },
    uGrow: { value: reduced ? 1 : 0 },
    uMasks: { value: maskEls.map(() => new THREE.Vector4()) },
    uMaskMin: { value: [.16, .16, .2] },
    uMaskFeather: { value: [150, 150, 70] },
    uNav: { value: new THREE.Vector2(90, 170) },
    uInk: { value: new THREE.Vector3(23 / 255, 20 / 255, 15 / 255) },
    uRed: { value: new THREE.Vector3(220 / 255, 0, 50 / 255) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  });

  let mesh = null, W = 0, H = 0;
  function buildField() {
    if (mesh) { scene.remove(mesh); mesh.geometry.dispose(); }
    const rand = seeded(20260805);
    const gap = 12, cols = Math.ceil(W / gap) + 1, rows = Math.ceil(H / gap) + 1, n = cols * rows;
    const base = new Float32Array(n * 2), rnd = new Float32Array(n);
    let k = 0;
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) {
      base[k * 2] = (i + .5 + (rand() - .5) * .7) * gap;
      base[k * 2 + 1] = (j + .5 + (rand() - .5) * .7) * gap;
      rnd[k] = rand();
    }
    const plane = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = plane.index;
    geo.setAttribute('position', plane.getAttribute('position'));
    geo.setAttribute('uv', plane.getAttribute('uv'));
    geo.setAttribute('aBase', new THREE.InstancedBufferAttribute(base, 2));
    geo.setAttribute('aRand', new THREE.InstancedBufferAttribute(rnd, 1));
    geo.instanceCount = n;
    mesh = new THREE.Mesh(geo, material);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  // cluster buttons over the field
  const poles = CLUSTERS.map((c, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pole'; b.dataset.id = c.id;
    b.style.setProperty('--drain', `${drainMs}ms`);
    b.innerHTML = `<svg class="ring" viewBox="0 0 64 64" aria-hidden="true"><circle class="track" cx="32" cy="32" r="28"/><circle class="ttl" cx="32" cy="32" r="28"/></svg>
      <span class="core" aria-hidden="true"></span><span class="tag"><span class="share" style="view-transition-name:share-${i}"></span><b>${c.id}</b><span class="pods"></span></span>`;
    b.addEventListener('click', () => fleet.toggle(c.id));
    polesEl.append(b);
    return b;
  });

  const target = { str: uniforms.uStr.value.slice(), geo: uniforms.uGeo.value };
  function paint() {
    const ups = fleet.ups();
    const s = shares(state.mode, ups);
    state.clusters.forEach((c, i) => {
      const b = poles[i];
      b.classList.toggle('down', !c.up);
      b.classList.toggle('draining', c.draining);
      b.setAttribute('aria-label', `${c.id}, ${c.draining ? 'draining' : c.up ? 'healthy' : 'failed'}. ${c.up && !c.draining ? 'Fail' : 'Restore'} it.`);
      b.querySelector('.share').textContent = s ? `${s[i]}%` : 'geo';
      b.querySelector('.pods').textContent = c.draining ? 'TTL draining' : c.up ? '3/3 pods ready' : '0/3 ready, out of DNS';
    });
    target.str = fieldStrengths(state.mode, ups);
    target.geo = state.mode === 'geoip' ? 1 : 0;
    document.getElementById('hint').innerHTML = hintFor(state.mode, state.clusters);
    if (reduced) { uniforms.uStr.value = target.str.slice(); uniforms.uGeo.value = target.geo; draw(); }
  }
  // reduced motion has no frame loop: the field is drawn once per change
  function draw() { if (renderer) renderer.render(scene, camera); }

  function rectIn(el, origin) {
    const r = el.getBoundingClientRect();
    return [r.left - origin.left, r.top - origin.top, r.width, r.height];
  }
  function layout() {
    const r = hero.getBoundingClientRect();
    const sizeChanged = r.width !== W || r.height !== H;
    W = r.width; H = r.height;
    renderer?.setSize(W, H, false);
    camera.right = W; camera.bottom = H; camera.updateProjectionMatrix();
    const narrow = matchMedia('(max-width: 760px)').matches;
    const spots = LAYOUT[narrow ? 'narrow' : 'wide'];
    const [sx, sy, sw, sh] = rectIn(stageEl, r);
    CLUSTERS.forEach((c, i) => {
      const [fx, fy, flip] = spots[c.id];
      const x = sx + fx * sw, y = sy + fy * sh;
      uniforms.uPoles.value[i].set(x, y);
      poles[i].style.left = `${x}px`; poles[i].style.top = `${y}px`;
      poles[i].classList.toggle('flip', flip === 'flip');
    });
    maskEls.forEach((el, i) => uniforms.uMasks.value[i].set(...rectIn(el, r)));
    uniforms.uMaskFeather.value = narrow ? [36, 36, 30] : [150, 150, 70];
    const navBottom = navEl.getBoundingClientRect().bottom - r.top;
    uniforms.uNav.value.set(navBottom - 12, navBottom + 64);
    if (sizeChanged && renderer) buildField();
    draw();
  }

  let mouseTarget = 0;
  hero.addEventListener('pointermove', e => {
    const r = hero.getBoundingClientRect();
    uniforms.uMouse.value.set(e.clientX - r.left, e.clientY - r.top);
    mouseTarget = reduced ? 0 : 1;
  });
  hero.addEventListener('pointerleave', () => { mouseTarget = 0; });

  // smooth every strength towards its target so the field swings, never jumps
  let visible = true, last = performance.now();
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(hero);
  function frame(now) {
    const dt = Math.min((now - last) / 1000, .05); last = now;
    const k = reduced ? 1 : 1 - Math.exp(-dt * 2.4);
    uniforms.uStr.value = uniforms.uStr.value.map((v, i) => v + (target.str[i] - v) * k);
    uniforms.uGeo.value += (target.geo - uniforms.uGeo.value) * k;
    uniforms.uMouseOn.value += (mouseTarget - uniforms.uMouseOn.value) * (1 - Math.exp(-dt * 3));
    if (!reduced) uniforms.uTime.value = now / 1000;
    if (renderer && visible && !document.hidden) renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }

  fleet.subscribe(paint);
  paint();
  layout();
  new ResizeObserver(() => requestAnimationFrame(layout)).observe(hero);
  if (renderer && !reduced) requestAnimationFrame(frame);
  return { uniforms: renderer ? uniforms : null, poles, layout };
}
