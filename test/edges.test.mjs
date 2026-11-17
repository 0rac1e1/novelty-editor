// Run with: node test/edges.test.mjs  (chamfer, fillet, bakeOne)
import assert from 'node:assert/strict';
import Module from 'manifold-3d';
import { buildLocal, buildWorld, bakeOne, bounds, toBuffers } from '../src/geometry.js';

const M = await Module();
M.setup();
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };
const obj = (o) => ({ mode: 'solid', pos: [0, 0, 0], rot: [0, 0, 0], size: [20, 20, 10], ...o });
const vol = (o) => { const m = buildLocal(M, obj(o), () => []); const v = m.volume(); m.delete(); return v; };

test('chamfer on the top edges of a square block matches the maths', () => {
  // frustum on top: height c, from 20x20 down to 16x16 => volume c/3 (A1 + A2 + sqrt(A1 A2))
  const expected = 20 * 20 * 8 + (2 / 3) * (400 + 256 + 320);
  near(vol({ type: 'box', edgeStyle: 'chamfer', edgeSize: 2, edgeWhich: 'top' }), expected, 0.05);
});

test('every edge chamfered removes exactly the corner strips', () => {
  const v = vol({ type: 'box', size: [20, 20, 20], edgeStyle: 'chamfer', edgeSize: 2, edgeWhich: 'all' });
  // 12 edges x (c^2/2 x length) minus the triple-overlap corners; just check it is between sharp and a bound
  assert.ok(v < 8000 && v > 8000 - 12 * 2 * 2 * 20 / 2 - 1, `volume ${v}`);
});

test('fillet removes less than a chamfer of the same size, and both remove something', () => {
  const sharp = vol({ type: 'box' });
  const ch = vol({ type: 'box', edgeStyle: 'chamfer', edgeSize: 3, edgeWhich: 'topbottom' });
  const fi = vol({ type: 'box', edgeStyle: 'fillet', edgeSize: 3, edgeWhich: 'topbottom' });
  assert.ok(sharp > fi && fi > ch, `${sharp} ${fi} ${ch}`);
});

test('bounding box stays the same with edge treatment', () => {
  for (const which of ['all', 'top', 'bottom', 'topbottom', 'vertical'])
    for (const style of ['chamfer', 'fillet']) {
      const m = buildLocal(M, obj({ type: 'box', edgeStyle: style, edgeSize: 2, edgeWhich: which }), () => []);
      const b = bounds(m);
      [-10, -10, -5, 10, 10, 5].forEach((e, i) => near(b[i], e, 0.01, `${style} ${which} bound ${i}`));
      assert.ok(m.genus() === 0 && !m.isEmpty());
      m.delete();
    }
});

test('cylinder and hexagon get rounded top edges', () => {
  for (const type of ['cylinder', 'hexagon']) {
    const sharp = vol({ type });
    const f = vol({ type, edgeStyle: 'fillet', edgeSize: 2, edgeWhich: 'top' });
    assert.ok(f < sharp && f > sharp * 0.9, `${type} ${f} vs ${sharp}`);
  }
});

test('huge edge sizes are clamped instead of breaking the shape', () => {
  const v = vol({ type: 'box', edgeStyle: 'fillet', edgeSize: 500, edgeWhich: 'all' });
  assert.ok(v > 0 && Number.isFinite(v));
});

test('edge treatment is ignored on shapes that do not support it', () => {
  near(vol({ type: 'sphere', edgeStyle: 'chamfer', edgeSize: 2 }), vol({ type: 'sphere' }), 1e-6);
});

test('bakeOne keeps a mirrored multi-piece shape as one object', () => {
  const o = obj({ type: 'wedge', pos: [30, 5, 5] });
  const w = buildWorld(M, o, () => []);
  const mirrored = w.translate([-30, 0, 0]).mirror([1, 0, 0]).translate([30, 0, 0]);
  const baked = bakeOne(mirrored, { name: 'x' });
  assert.equal(baked.type, 'mesh');
  near(baked.pos[0], 30, 0.01);
  near(w.volume(), mirrored.volume(), 1e-6);
  const back = buildLocal(M, baked, () => []);
  near(back.volume(), w.volume(), 0.01);
});

console.log(`${passed} edge tests passed`);
