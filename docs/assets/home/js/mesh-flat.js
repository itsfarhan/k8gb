// The mesh without WebGL: the same four clusters and six threads as a flat diagram, still clickable.
import { CLUSTERS } from './strategy.js';
import { layoutLabels } from './label-place.js';

const SPOTS = { 'eu-west-1': [430, 130], 'us-east-1': [170, 110], 'ap-south-1': [440, 370], 'us-west-2': [160, 360] };
const NS = 'http://www.w3.org/2000/svg';
const VIEW = [600, 520], TOKEN_R = 34;

function heptagon(cx, cy, r) {
  return Array.from({ length: 7 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 7;
    return `${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`;
  }).join(' ');
}

export function mountFlatMesh({ svg, labelsEl, fleet }) {
  const el = (tag, attrs) => { const n = document.createElementNS(NS, tag); Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v)); return n; };
  const lines = [];
  CLUSTERS.forEach((a, i) => CLUSTERS.forEach((b, j) => {
    if (j <= i) return;
    const [x1, y1] = SPOTS[a.id], [x2, y2] = SPOTS[b.id];
    const line = el('line', { x1, y1, x2, y2 });
    svg.append(line); lines.push({ i, j, line });
  }));
  const groups = CLUSTERS.map(c => {
    const [x, y] = SPOTS[c.id];
    const g = el('g', {});
    g.append(el('polygon', { points: heptagon(x, y, 34) }));
    svg.append(g);
    return g;
  });
  const labels = CLUSTERS.map(c => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'mlab';
    b.addEventListener('click', () => fleet.toggle(c.id));
    labelsEl.append(b);
    return b;
  });
  // Same rule as the 3D band (label-place.js): each label just outside its token, on a clear side.
  // The SVG scales with the default "meet", so map viewBox units to label-layer pixels the same way.
  function place() {
    const svgBox = svg.getBoundingClientRect(), layer = labelsEl.getBoundingClientRect();
    if (!layer.width) return;
    const s = Math.min(svgBox.width / VIEW[0], svgBox.height / VIEW[1]);
    const ox = svgBox.left - layer.left + (svgBox.width - VIEW[0] * s) / 2;
    const oy = svgBox.top - layer.top + (svgBox.height - VIEW[1] * s) / 2;
    const shown = CLUSTERS.map((c, i) => ({ at: [ox + SPOTS[c.id][0] * s, oy + SPOTS[c.id][1] * s], radius: TOKEN_R * s, size: [labels[i].offsetWidth, labels[i].offsetHeight] }));
    layoutLabels({ nodes: shown, bounds: { w: layer.width, h: layer.height } }).forEach(({ x, y }, i) => {
      labels[i].style.left = `${x}px`; labels[i].style.top = `${y}px`;
    });
  }
  function paint(state) {
    state.clusters.forEach((c, i) => {
      groups[i].classList.toggle('down', !c.up);
      labels[i].classList.toggle('down', !c.up);
      labels[i].innerHTML = `<b>${c.id}</b><span>${c.draining ? 'draining' : c.up ? '3/3 ready' : '0/3 ready, out of DNS'}</span>`;
      labels[i].setAttribute('aria-label', `${c.id}, ${c.up ? 'healthy' : 'failed'}. ${c.up ? 'Fail' : 'Restore'} it.`);
    });
    lines.forEach(({ i, j, line }) => line.classList.toggle('cut', !state.clusters[i].up || !state.clusters[j].up));
    place();
  }
  fleet.subscribe(paint);
  paint(fleet.state);
  new ResizeObserver(place).observe(labelsEl);
  document.fonts?.ready.then(place);
}
