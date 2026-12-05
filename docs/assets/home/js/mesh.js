// "Lose any cluster": four glazed tokens on the corners of a tetrahedron, every pair tied together,
// nothing in the middle. Loaded lazily by main.js when the section gets close.
import * as THREE from '../vendor/three.module.min.js';
import { RoomEnvironment } from '../vendor/RoomEnvironment.js';
import { CLUSTERS } from './strategy.js';
import { seeded } from './rand.js';
import { layoutLabels, placeLabel, turnToward } from './label-place.js';

const RED = new THREE.Color('#DC0032');
const CLAY = new THREE.Color('#CFC6BA');
const FLOOR = -2.3;
const RADIUS = 1.55;
const TOKEN_R = .52;   // heptagon radius plus bevel, in world units
const CORNERS = { 'eu-west-1': [1, 1, 1], 'us-east-1': [-1, 1, -1], 'ap-south-1': [1, -1, -1], 'us-west-2': [-1, -1, 1] };
const PAIRS = CLUSTERS.flatMap((_, a) => CLUSTERS.map((_, b) => [a, b]).filter(([x, y]) => x < y)); // all six

function heptagonGeometry() {
  const shape = new THREE.Shape();
  for (let i = 0; i < 7; i++) {
    const a = Math.PI / 2 + (i * Math.PI * 2) / 7, r = .44;
    i ? shape.lineTo(Math.cos(a) * r, Math.sin(a) * r) : shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: .18, bevelEnabled: true, bevelThickness: .065, bevelSize: .065, bevelSegments: 6, curveSegments: 1 });
  geo.center();
  return geo;
}

function shadowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(60,35,20,.5)'); grd.addColorStop(1, 'rgba(60,35,20,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export function mountMesh({ stage, canvas, labelsEl, fleet, reduced }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
  scene.environmentIntensity = .6;
  const key = new THREE.DirectionalLight(0xffffff, 1.05);
  key.position.set(-4, 7, 6); scene.add(key);
  const camera = new THREE.PerspectiveCamera(30, 1, .1, 100);
  const LOOK = new THREE.Vector3(0, -.35, 0);

  const rand = seeded(42);
  const tokenGeo = heptagonGeometry();
  const shadowTex = shadowTexture();
  const nodes = CLUSTERS.map((c, i) => {
    const mat = new THREE.MeshPhysicalMaterial({ color: RED.clone(), roughness: .36, clearcoat: 1, clearcoatRoughness: .1 });
    const mesh = new THREE.Mesh(tokenGeo, mat);
    const p = new THREE.Vector3(...CORNERS[c.id]).normalize().multiplyScalar(RADIUS);
    mesh.position.copy(p); scene.add(mesh);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; scene.add(shadow);
    const label = document.createElement('button');
    label.type = 'button'; label.className = 'mlab';
    label.addEventListener('click', () => fleet.toggle(c.id));
    labelsEl.append(label);
    return { id: c.id, i, mesh, mat, shadow, label, p, v: new THREE.Vector3(), up: true, draining: false, glaze: 1, seed: rand() * 10, dir: [0, 1], size: [0, 0] };
  });

  const edges = PAIRS.map(([a, b]) => {
    const e = {
      a, b, rest: nodes[a].p.distanceTo(nodes[b].p), life: 1, t: rand(), speed: .22 + rand() * .2,
      mesh: new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, 1, 6), new THREE.MeshStandardMaterial({ color: '#2A241F', roughness: .6, transparent: true })),
      pulse: new THREE.Mesh(new THREE.SphereGeometry(.042, 12, 12), new THREE.MeshBasicMaterial({ color: '#DC0032', transparent: true })),
    };
    scene.add(e.mesh, e.pulse);
    return e;
  });

  // springs on live threads, light repulsion, a pull that keeps the survivors centred, gravity for the fallen
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  let simTime = 0, dragging = null;
  function step(dt) {
    simTime += dt;
    const live = nodes.filter(n => n.up);
    const forces = nodes.map(() => new THREE.Vector3());
    for (const e of edges) {
      if (!nodes[e.a].up || !nodes[e.b].up) continue;
      tmp.subVectors(nodes[e.b].p, nodes[e.a].p);
      const L = tmp.length() || 1e-4;
      tmp.multiplyScalar((5.5 * (L - e.rest)) / L);
      forces[e.a].add(tmp); forces[e.b].sub(tmp);
    }
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      if (!nodes[i].up || !nodes[j].up) continue;
      tmp.subVectors(nodes[i].p, nodes[j].p);
      const d = Math.max(tmp.length(), .3);
      tmp.multiplyScalar(2 / (d * d * d)); forces[i].add(tmp); forces[j].sub(tmp);
    }
    if (live.length) {
      const centroid = live.reduce((s, n) => s.add(n.p), tmp2.set(0, 0, 0)).divideScalar(live.length);
      const pull = tmp.subVectors(new THREE.Vector3(0, live.length < 4 ? .25 : 0, 0), centroid).multiplyScalar(1.4);
      live.forEach(n => forces[n.i].add(pull));
    }
    for (const n of nodes) {
      if (n === dragging) { n.v.set(0, 0, 0); continue; }
      if (n.up) {
        if (!reduced) forces[n.i].add(tmp.set(Math.sin(simTime * .7 + n.seed) * .3, Math.cos(simTime * .9 + n.seed) * .3, Math.sin(simTime * .5 + n.seed * 2) * .22));
        n.v.addScaledVector(forces[n.i], dt).multiplyScalar(Math.pow(.18, dt));
      } else {
        n.v.y -= 6.9 * dt;
        n.v.x *= Math.pow(.3, dt); n.v.z *= Math.pow(.3, dt);
      }
      n.p.addScaledVector(n.v, dt);
      if (!n.up && n.p.y < FLOOR + .13) { n.p.y = FLOOR + .13; n.v.y *= -.28; if (Math.abs(n.v.y) < .2) n.v.y = 0; }
    }
  }
  const settle = () => { for (let k = 0; k < 900; k++) step(1 / 120); };

  const measure = n => { n.size = [n.label.offsetWidth, n.label.offsetHeight]; };
  document.fonts?.ready.then(() => nodes.forEach(measure));

  // health comes from the shared fleet
  function sync() {
    fleet.state.clusters.forEach((c, i) => {
      const n = nodes[i];
      if (c.up && !n.up) n.v.set(0, 6.5, 0); // back on its feet
      n.up = c.up; n.draining = c.draining;
      n.label.classList.toggle('down', !c.up);
      n.label.innerHTML = `<b>${c.id}</b><span>${c.draining ? 'draining' : c.up ? '3/3 ready' : '0/3 ready, out of DNS'}</span>`;
      n.label.setAttribute('aria-label', `${c.id}, ${c.draining ? 'draining' : c.up ? 'healthy' : 'failed'}. ${c.up && !c.draining ? 'Fail' : 'Restore'} it.`);
      measure(n);
    });
    if (reduced) settle();
  }
  fleet.subscribe(sync);

  // drag to tug, click to fail or restore, drag far enough to pull it out
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(), hit = new THREE.Vector3(), offset = new THREE.Vector3();
  let downAt = null;
  const toNdc = e => { const r = canvas.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera); };
  const pick = e => { toNdc(e); const h = ray.intersectObjects(nodes.map(n => n.mesh))[0]; return h ? nodes.find(n => n.mesh === h.object) : null; };
  canvas.addEventListener('pointermove', e => {
    if (dragging) { toNdc(e); if (ray.ray.intersectPlane(plane, hit)) dragging.p.copy(hit).add(offset); return; }
    canvas.style.cursor = pick(e) ? 'grab' : 'default';
  });
  canvas.addEventListener('pointerdown', e => {
    const n = pick(e); if (!n) return;
    downAt = { x: e.clientX, y: e.clientY, n };
    if (!n.up || n.draining) return;
    dragging = n; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = 'grabbing';
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(tmp).negate(), n.p);
    ray.ray.intersectPlane(plane, hit); offset.subVectors(n.p, hit);
  });
  const release = e => {
    const n = downAt?.n;
    const moved = downAt ? Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) : 0;
    if (dragging && canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    dragging = null; downAt = null;
    if (!n) return;
    if (moved < 6) { fleet.toggle(n.id); return; }
    const others = nodes.filter(m => m.up && m !== n);
    const centroid = others.reduce((s, m) => s.add(m.p), new THREE.Vector3()).divideScalar(Math.max(others.length, 1));
    if (n.up && n.p.distanceTo(centroid) > 3.4) fleet.fail(n.id);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  // the camera eases from a front view into a three-quarter view as the section scrolls through
  let camTarget = .5, cam = .5;
  if (!reduced && window.Motion?.scroll) {
    window.Motion.scroll(p => { camTarget = p; }, { target: stage, offset: ['start end', 'end start'] });
  }

  let W = 0, H = 0;
  function layout() {
    const r = stage.getBoundingClientRect(); W = r.width; H = r.height;
    renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
    nodes.forEach(measure);
  }
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), proj = new THREE.Vector3(), camRight = new THREE.Vector3();
  const toScreen = v => { proj.copy(v).project(camera); return [((proj.x + 1) / 2) * W, ((1 - proj.y) / 2) * H]; };

  // Labels sit just outside their token on whichever side is clear of tokens, other labels and
  // threads (label-place.js picks it each frame from the projected tokens). The side then eases round
  // the token, so a label glides instead of jumping when the turning mesh blocks its old side.
  function placeLabels(dt) {
    // The band can mount before its labels have a layout box, and a zero-size label looks clear
    // on every side, so measure any label that still reads 0.
    nodes.forEach(n => { if (!n.size[0]) measure(n); });
    camRight.setFromMatrixColumn(camera.matrixWorld, 0);
    const bounds = { w: W, h: H };
    const shown = nodes.map(n => {
      const at = toScreen(n.p), [ex, ey] = toScreen(tmp2.copy(n.p).addScaledVector(camRight, TOKEN_R));
      return { at, radius: Math.hypot(ex - at[0], ey - at[1]), size: n.size, prev: n.dir };
    });
    const targets = layoutLabels({ nodes: shown, bounds });
    const k = reduced ? 1 : 1 - Math.exp(-dt * 6);
    nodes.forEach((n, i) => {
      n.dir = turnToward(n.dir, targets[i].dir, k);
      const { x, y } = placeLabel({ at: shown[i].at, dir: n.dir, radius: shown[i].radius, size: n.size, bounds });
      n.label.style.left = `${x}px`; n.label.style.top = `${y}px`;
    });
  }
  function draw(dt) {
    cam += (camTarget - cam) * (reduced ? 1 : 1 - Math.exp(-dt * 3));
    const az = -.5 + cam * 1.0, el = .3 - cam * .16, dist = W < 560 ? 12.6 : 10.8;
    camera.position.set(Math.sin(az) * Math.cos(el) * dist, Math.sin(el) * dist, Math.cos(az) * Math.cos(el) * dist);
    camera.lookAt(LOOK);
    camera.updateMatrixWorld();
    for (const n of nodes) {
      const target = n.up ? (n.draining ? .55 + Math.sin(simTime * 9) * .12 : 1) : 0;
      n.glaze += (target - n.glaze) * (1 - Math.exp(-dt * 3));
      n.mat.color.copy(CLAY).lerp(RED, n.glaze);
      n.mat.roughness = .36 + (1 - n.glaze) * .52; n.mat.clearcoat = n.glaze;
      n.mesh.position.copy(n.p);
      const rx = n.up ? Math.cos(simTime * .3 + n.seed) * .22 : -Math.PI / 2;
      const ry = n.up ? Math.sin(simTime * .4 + n.seed) * .4 + az * .6 : n.seed;
      n.mesh.rotation.x += (rx - n.mesh.rotation.x) * (1 - Math.exp(-dt * 4));
      n.mesh.rotation.y += (ry - n.mesh.rotation.y) * (1 - Math.exp(-dt * 4));
      const h = Math.max(n.p.y - FLOOR, 0);
      n.shadow.position.set(n.p.x, FLOOR + .005, n.p.z);
      n.shadow.scale.setScalar(.7 + h * .22);
      n.shadow.material.opacity = Math.max(.1, .7 - h * .15);
    }
    placeLabels(dt);
    for (const e of edges) {
      const A = nodes[e.a], B = nodes[e.b], alive = A.up && B.up;
      e.life += ((alive ? 1 : 0) - e.life) * (1 - Math.exp(-dt * (alive ? 2 : 6)));
      e.mesh.material.opacity = e.life; e.pulse.material.opacity = reduced ? 0 : e.life;
      e.mesh.visible = e.pulse.visible = e.life > .02;
      tmp.subVectors(B.p, A.p); const L = tmp.length();
      e.mesh.position.addVectors(A.p, B.p).multiplyScalar(.5);
      e.mesh.quaternion.copy(q.setFromUnitVectors(up, tmp.normalize()));
      e.mesh.scale.set(1, L, 1);
      if (!reduced) e.t = (e.t + dt * e.speed) % 1;   // a health check travelling along the thread
      e.pulse.position.lerpVectors(A.p, B.p, e.t);
    }
    renderer.render(scene, camera);
  }

  let visible = true, last = performance.now(), acc = 0;
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(stage);
  function frame(now) {
    const dt = Math.min((now - last) / 1000, .05); last = now;
    if (visible && !document.hidden) {
      if (!reduced || dragging) { acc += dt; while (acc > 1 / 120) { step(1 / 120); acc -= 1 / 120; } }
      draw(dt);
    }
    requestAnimationFrame(frame);
  }

  sync(); layout(); settle();
  new ResizeObserver(() => requestAnimationFrame(layout)).observe(stage);
  for (let k = 0; k < 40; k++) draw(1 / 30);
  requestAnimationFrame(frame);
}
