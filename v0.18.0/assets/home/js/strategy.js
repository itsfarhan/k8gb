// The strategy model every view renders from. Pure functions, no DOM, so it is testable in Node.
// `ups` is always an array of booleans in CLUSTERS order.

export const CLUSTERS = [
  { id: 'eu-west-1',  ip: '10.0.4.17', weight: 40 },
  { id: 'us-east-1',  ip: '10.1.8.27', weight: 30 },
  { id: 'ap-south-1', ip: '10.2.6.40', weight: 20 },
  { id: 'us-west-2',  ip: '10.3.2.91', weight: 10 },
];
export const MODES = ['roundRobin', 'weighted', 'failover', 'geoip'];
export const PRIMARY = 'eu-west-1';
export const TTL_SECONDS = 30;

// Where each region's callers go when their own region is out of the answer, nearest first.
const NEAREST = {
  'eu-west-1':  ['eu-west-1', 'us-east-1', 'ap-south-1', 'us-west-2'],
  'us-east-1':  ['us-east-1', 'us-west-2', 'eu-west-1', 'ap-south-1'],
  'ap-south-1': ['ap-south-1', 'eu-west-1', 'us-west-2', 'us-east-1'],
  'us-west-2':  ['us-west-2', 'us-east-1', 'ap-south-1', 'eu-west-1'],
};

const indexOf = id => CLUSTERS.findIndex(c => c.id === id);
const healthy = ups => ups.flatMap((up, i) => (up ? [i] : []));

// Failover order: the primary first, then the rest in fleet order.
function failoverTarget(ups) {
  const order = [indexOf(PRIMARY), ...CLUSTERS.map((_, i) => i).filter(i => i !== indexOf(PRIMARY))];
  return order.find(i => ups[i]);
}

// Integer percentages that always sum to 100 (largest remainder, ties go to fleet order).
function toPercent(values) {
  const sum = values.reduce((a, b) => a + b, 0);
  if (!sum) return values.map(() => 0);
  const exact = values.map(v => (v / sum) * 100);
  const out = exact.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const byRemainder = exact.map((v, i) => [v - Math.floor(v), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of byRemainder) { if (left-- <= 0) break; out[i] += 1; }
  return out;
}

// How hard each cluster pulls in the hero field. Failed clusters never pull.
export function fieldStrengths(mode, ups) {
  if (mode === 'failover') {
    const t = failoverTarget(ups);
    return ups.map((_, i) => (i === t ? 1.2 : 0));
  }
  if (mode === 'weighted') {
    const max = Math.max(...CLUSTERS.map(c => c.weight));
    return ups.map((up, i) => (up ? +(1.35 * Math.pow(CLUSTERS[i].weight / max, 1.2)).toFixed(3) : 0));
  }
  return ups.map(up => (up ? 1 : 0));
}

// Share of traffic per cluster as integer percent, or null when there is no global split (GeoIP).
export function shares(mode, ups) {
  if (mode === 'geoip') return null;
  if (mode === 'failover') {
    const t = failoverTarget(ups);
    return ups.map((_, i) => (i === t ? 100 : 0));
  }
  return toPercent(ups.map((up, i) => (up ? (mode === 'weighted' ? CLUSTERS[i].weight : 1) : 0)));
}

// The A records a resolver gets back, as cluster indexes in answer order.
// tick: TTL periods elapsed (round robin rotation). rand: 0..1 draw (weighted). caller: region id (GeoIP).
export function answer(mode, ups, { tick = 0, rand = 0, caller = 'eu-west-1' } = {}) {
  const live = healthy(ups);
  if (!live.length) return [];
  if (mode === 'failover') return [failoverTarget(ups)];
  if (mode === 'geoip') {
    const pick = (NEAREST[caller] || NEAREST['eu-west-1']).map(indexOf).find(i => ups[i]);
    return [pick];
  }
  if (mode === 'weighted') {
    const byWeight = [...live].sort((a, b) => CLUSTERS[b].weight - CLUSTERS[a].weight || a - b);
    const total = live.reduce((s, i) => s + CLUSTERS[i].weight, 0);
    let point = rand * total;
    const first = live.find(i => (point -= CLUSTERS[i].weight) < 0) ?? live[live.length - 1];
    return [first, ...byWeight.filter(i => i !== first)];
  }
  const start = tick % live.length;
  return [...live.slice(start), ...live.slice(0, start)];
}

// A rough guess at the caller's region from their time zone. k8gb itself uses EDNS client subnet.
export function regionForTimeZone(tz = '') {
  if (/^America\/(Los_Angeles|Vancouver|Tijuana|Denver|Phoenix|Boise|Anchorage|Edmonton|Whitehorse)$|^Pacific\/Honolulu$/.test(tz)) return 'us-west-2';
  if (/^America\//.test(tz)) return 'us-east-1';
  if (/^(Asia|Australia|Indian|Pacific)\//.test(tz)) return 'ap-south-1';
  return 'eu-west-1';
}

// The Gslb for a strategy, line by line. `live` marks the lines the strategy controls.
export function gslbYaml(mode) {
  const line = (text, live = false) => ({ text, live });
  const head = [
    'apiVersion: k8gb.io/v1beta1', 'kind: Gslb', 'metadata:', '  name: shop', 'spec:',
    '  resourceRef:', '    apiVersion: networking.k8s.io/v1', '    kind: Ingress', '    name: shop', '  strategy:',
  ].map(t => line(t));
  const strategy = {
    roundRobin: ['    type: roundRobin'],
    weighted: ['    type: roundRobin', '    weight:', ...CLUSTERS.map(c => `      ${c.id}: ${c.weight}`)],
    failover: ['    type: failover', `    primaryGeoTag: ${PRIMARY}`],
    geoip: ['    type: geoip'],
  }[mode];
  return [...head, ...strategy.map(t => line(t, true))];
}
