import assert from 'node:assert/strict';
import Module from 'manifold-3d';
import { buildWorld, toBuffers } from '../src/geometry.js';
import { meshStats, estimatePrint, formatDuration, findOverhangs, findThinWalls, bestFlatSide } from '../src/analysis.js';

const M = await Module();
M.setup();
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok -', name); };
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
const world = (o) => buildWorld(M, { mode: 'solid', pos: [0, 0, 0], rot: [0, 0, 0], size: [10, 10, 10], ...o }, () => []);
const bufs = (o) => { const m = world(o); const b = toBuffers(m); m.delete(); return b; };

test('mesh stats of a box', () => {
  const b = bufs({ type: 'box', size: [10, 20, 30], pos: [5, 5, 15] });
  const s = meshStats(b.positions, b.indices);
  near(s.volume, 6000, 1e-3);
  near(s.area, 2 * (200 + 300 + 600), 1e-3);
  near(s.centroid[0], 5, 1e-3); near(s.centroid[2], 15, 1e-3);
});

test('estimate: more infill = heavier, bigger = longer, thin parts are all shell', () => {
  const box = { volume: 8000, area: 2400, height: 20 };
  const a = estimatePrint(box, { infill: 0.1 }), b = estimatePrint(box, { infill: 0.5 });
  assert.ok(b.grams > a.grams && b.minutes > a.minutes);
  const tall = estimatePrint({ ...box, height: 100 }, {});
  assert.ok(tall.minutes > a.minutes);
  const thin = estimatePrint({ volume: 100, area: 400, height: 1 }, { infill: 0.1 });
  near(thin.plasticMm3, 100, 1e-6); // everything is shell
  assert.ok(estimatePrint(box, { material: 'abs' }).grams < estimatePrint(box, { material: 'petg' }).grams);
  assert.equal(formatDuration(95), '1 h 35 min');
  assert.equal(formatDuration(2), '2 min');
  assert.equal(formatDuration(0.2), '1 min');
  assert.equal(formatDuration(12), '10 min');
  assert.equal(formatDuration(120), '2 h');
});

test('overhangs: a block on the plate is fine, a floating block is not', () => {
  const ok = bufs({ type: 'box', size: [20, 20, 10], pos: [0, 0, 5] });
  assert.equal(findOverhangs(ok.positions, ok.indices).triangles.length, 0);
  const float = bufs({ type: 'box', size: [20, 20, 10], pos: [0, 0, 25] });
  const r = findOverhangs(float.positions, float.indices);
  assert.ok(r.triangles.length >= 2); near(r.area, 400, 1e-6);
});

test('overhangs follow the angle: steep upside-down cone is flagged, a gentle one is not', () => {
  const flat = bufs({ type: 'cone', size: [20, 20, 5], rot: [180, 0, 0], pos: [0, 0, 10] }); // 63 degrees
  const steep = bufs({ type: 'cone', size: [20, 20, 30], rot: [180, 0, 0], pos: [0, 0, 20] }); // 18 degrees
  assert.ok(findOverhangs(flat.positions, flat.indices).area > 100);
  assert.equal(findOverhangs(steep.positions, steep.indices).triangles.length, 0);
  assert.ok(findOverhangs(steep.positions, steep.indices, { angle: 10 }).area > 100);
});

test('thin walls: a 0.5 mm plate is flagged, a 5 mm block is not', () => {
  const thin = bufs({ type: 'box', size: [20, 20, 0.5], pos: [0, 0, 0.25] });
  const r = findThinWalls(thin.positions, thin.indices, { minWall: 0.8 });
  near(r.area, 800, 1e-6); // both big faces
  const thick = bufs({ type: 'box', size: [20, 20, 5], pos: [0, 0, 2.5] });
  assert.equal(findThinWalls(thick.positions, thick.indices, { minWall: 0.8 }).triangles.length, 0);
});

test('thin walls: a tube with a thin wall is flagged, one with a thick wall is not', () => {
  const thin = bufs({ type: 'ring', size: [30, 30, 20], wall: 0.5, pos: [0, 0, 10] });
  const thick = bufs({ type: 'ring', size: [30, 30, 20], wall: 3, pos: [0, 0, 10] });
  assert.ok(findThinWalls(thin.positions, thin.indices).area > 500);
  assert.equal(findThinWalls(thick.positions, thick.indices).triangles.length, 0);
});

test('thin walls: a solid cylinder and a sphere are not flagged', () => {
  for (const type of ['cylinder', 'sphere']) {
    const b = bufs({ type, size: [20, 20, 20], pos: [0, 0, 10] });
    assert.equal(findThinWalls(b.positions, b.indices).triangles.length, 0, type);
  }
});

test('thin walls: a sharp wedge tip is flagged', () => {
  const b = bufs({ type: 'wedge', size: [40, 10, 0.6], pos: [0, 0, 0.3] });
  assert.ok(findThinWalls(b.positions, b.indices).triangles.length > 0);
});

// rotate a vector so that `from` points along `to` (Rodrigues)
function alignRotation(from, to) {
  const v = [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0]];
  const c = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
  if (c < -0.999999) return (p) => [p[0], -p[1], -p[2]];
  const k = 1 / (1 + c);
  const R = [
    [1 - (v[1] * v[1] + v[2] * v[2]) * k, -v[2] + v[0] * v[1] * k, v[1] + v[0] * v[2] * k],
    [v[2] + v[0] * v[1] * k, 1 - (v[0] * v[0] + v[2] * v[2]) * k, -v[0] + v[1] * v[2] * k],
    [-v[1] + v[0] * v[2] * k, v[0] + v[1] * v[2] * k, 1 - (v[0] * v[0] + v[1] * v[1]) * k],
  ];
  return (p) => R.map((r) => r[0] * p[0] + r[1] * p[1] + r[2] * p[2]);
}
function lay(o) {
  const m = world(o);
  const b = toBuffers(m);
  const h = m.hull();
  const hb = toBuffers(h);
  const best = bestFlatSide(b.positions, b.indices, hb);
  const rot = alignRotation(best.normal, [0, 0, -1]);
  const zs = [];
  for (let i = 0; i < b.positions.length; i += 3) zs.push(rot([b.positions[i], b.positions[i + 1], b.positions[i + 2]]));
  m.delete(); h.delete();
  return { best, pts: zs };
}

test('lay flat: a tilted block lies on its biggest face', () => {
  const { best, pts } = lay({ type: 'box', size: [20, 30, 10], rot: [30, 10, 0], pos: [0, 0, 20] });
  near(best.contactArea, 600, 0.5); assert.equal(best.stable, true); near(best.overhangArea, 0, 1e-6);
  const minZ = Math.min(...pts.map((p) => p[2]));
  assert.equal(pts.filter((p) => Math.abs(p[2] - minZ) < 0.01).length, 4);
});

test('lay flat: a tilted cone ends up standing on its base', () => {
  const { best, pts } = lay({ type: 'cone', size: [20, 20, 30], rot: [50, 0, 0], pos: [0, 0, 20] });
  near(best.overhangArea, 0, 1e-6); assert.equal(best.stable, true);
  const minZ = Math.min(...pts.map((p) => p[2])), maxZ = Math.max(...pts.map((p) => p[2]));
  near(maxZ - minZ, 30, 0.2);
});

test('lay flat: a tall thin pole picks a stable side, not a point', () => {
  const { best } = lay({ type: 'cylinder', size: [4, 4, 40], rot: [20, 0, 0], pos: [0, 0, 20] });
  assert.equal(best.stable, true);
});

console.log(`${n} analysis tests passed`);
