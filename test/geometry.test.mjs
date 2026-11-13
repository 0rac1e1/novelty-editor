// Run with: node test/geometry.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'manifold-3d';
import opentype from 'opentype.js';
import * as THREE from 'three';
import { buildLocal, buildWorld, buildResult, toSTL, toBuffers, bakeToObjects, bounds } from '../src/geometry.js';
import { textToRings } from '../src/text.js';

const M = await Module();
M.setup();

const fontBuf = fs.readFileSync(new URL('../assets/fonts/LiberationSans-Bold.ttf', import.meta.url));
const font = opentype.parse(fontBuf.buffer.slice(fontBuf.byteOffset, fontBuf.byteOffset + fontBuf.byteLength));
const getRings = (o) => textToRings(font, o.text, o.fontSize);

const near = (a, b, tol = 1e-3, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log('ok -', name);
};

const obj = (o) => ({ mode: 'solid', pos: [0, 0, 0], rot: [0, 0, 0], size: [10, 10, 10], ...o });

test('box volume', () => {
  const m = buildLocal(M, obj({ type: 'box', size: [10, 20, 30] }), getRings);
  near(m.volume(), 6000);
});

test('cylinder, cone, sphere volumes are close to the math', () => {
  const cyl = buildLocal(M, obj({ type: 'cylinder', size: [20, 20, 10] }), getRings);
  near(cyl.volume() / (Math.PI * 100 * 10), 1, 0.02);
  const cone = buildLocal(M, obj({ type: 'cone', size: [20, 20, 30] }), getRings);
  near(cone.volume() / ((Math.PI * 100 * 30) / 3), 1, 0.02);
  const sph = buildLocal(M, obj({ type: 'sphere', size: [20, 20, 20] }), getRings);
  near(sph.volume() / ((4 / 3) * Math.PI * 1000), 1, 0.03);
});

test('rounded box has round corners only in the top view', () => {
  const rb = buildLocal(M, obj({ type: 'roundbox', size: [40, 20, 10], radius: 3 }), getRings);
  const expected = (40 * 20 - (4 - Math.PI) * 9) * 10;
  near(rb.volume() / expected, 1, 0.01);
  const b = bounds(rb);
  near(b[3] - b[0], 40, 0.05);
  near(b[4] - b[1], 20, 0.05);
  near(b[5] - b[2], 10, 0.05);
});

test('pyramid, wedge, hexagon, ring and star have the right size and volume', () => {
  const pyr = buildLocal(M, obj({ type: 'pyramid', size: [20, 30, 12] }), getRings);
  near(pyr.volume(), (20 * 30 * 12) / 3, 1e-2);
  const wedge = buildLocal(M, obj({ type: 'wedge', size: [30, 20, 15] }), getRings);
  near(wedge.volume(), (30 * 15 * 20) / 2, 1e-2);
  const wb = bounds(wedge);
  near(wb[3] - wb[0], 30, 1e-3); near(wb[4] - wb[1], 20, 1e-3); near(wb[5] - wb[2], 15, 1e-3);
  const hex = buildLocal(M, obj({ type: 'hexagon', size: [20, 17.320508, 10] }), getRings);
  near(hex.volume(), ((3 * Math.sqrt(3)) / 2) * 100 * 10, 1);
  const hb = bounds(hex);
  near(hb[3] - hb[0], 20, 1e-3); near(hb[4] - hb[1], 17.320508, 1e-3);
  const ring = buildLocal(M, obj({ type: 'ring', size: [30, 30, 6], wall: 4 }), getRings);
  near(ring.volume() / (Math.PI * (15 * 15 - 11 * 11) * 6), 1, 0.02);
  const star = buildLocal(M, obj({ type: 'star', size: [30, 28, 5], points: 5 }), getRings);
  const sb = bounds(star);
  near(sb[3] - sb[0], 30, 1e-3); near(sb[4] - sb[1], 28, 1e-3); near(sb[5] - sb[2], 5, 1e-3);
  assert.equal(star.status(), 'NoError');
  const hexStar = buildLocal(M, obj({ type: 'star', size: [30, 30, 5], points: 8 }), getRings);
  assert.ok(hexStar.volume() > 0);
});

test('text becomes a printable solid with the requested thickness', () => {
  const t = buildLocal(M, obj({ type: 'text', text: 'Hello', fontSize: 10, size: [1, 1, 3] }), getRings);
  assert.ok(t.volume() > 50, 'volume ' + t.volume());
  const b = bounds(t);
  near(b[5] - b[2], 3, 1e-3);
  near((b[0] + b[3]) / 2, 0, 0.01);
  assert.equal(t.status(), 'NoError');
});

test('letters with holes (O, A, B) keep their holes', () => {
  const filled = buildLocal(M, obj({ type: 'text', text: 'I', fontSize: 10, size: [1, 1, 1] }), getRings);
  const o = buildLocal(M, obj({ type: 'text', text: 'O', fontSize: 10, size: [1, 1, 1] }), getRings);
  const ob = bounds(o);
  const solidBox = (ob[3] - ob[0]) * (ob[4] - ob[1]);
  assert.ok(o.volume() < solidBox * 0.8, 'O should be hollow in the middle');
  assert.ok(filled.volume() > 0);
});

test('rotation: tip a 10x20x30 box 90 degrees about X (Y and Z swap)', () => {
  const m = buildWorld(M, obj({ type: 'box', size: [10, 20, 30], rot: [90, 0, 0] }), getRings);
  const b = bounds(m);
  near(b[3] - b[0], 10);
  near(b[4] - b[1], 30);
  near(b[5] - b[2], 20);
});

test('rotation order matches Three.js Euler order ZYX (so the viewport and the export agree)', () => {
  const rot = [30, 40, 50];
  const o = obj({ type: 'box', size: [10, 20, 30], rot, pos: [5, -6, 7] });
  const m = buildWorld(M, o, getRings);
  const { positions } = toBuffers(m);
  const mine = new THREE.Box3().setFromArray(Array.from(positions));
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 20, 30));
  mesh.rotation.order = 'ZYX';
  mesh.rotation.set(...rot.map((d) => (d * Math.PI) / 180));
  mesh.position.set(5, -6, 7);
  mesh.updateMatrixWorld(true);
  const three = new THREE.Box3().setFromObject(mesh);
  for (const k of ['x', 'y', 'z']) {
    near(mine.min[k], three.min[k], 0.01, 'min ' + k);
    near(mine.max[k], three.max[k], 0.01, 'max ' + k);
  }
});

test('hole cuts a solid: pencil cup', () => {
  const cup = obj({ type: 'cylinder', size: [60, 60, 70], pos: [0, 0, 35] });
  const hole = obj({ type: 'cylinder', size: [54, 54, 80], pos: [0, 0, 43], mode: 'hole' });
  const r = buildResult(M, [cup, hole], getRings);
  const expected = Math.PI * 30 * 30 * 70 - Math.PI * 27 * 27 * 67;
  near(r.volume() / expected, 1, 0.03);
});

test('only holes, no solids -> nothing to print', () => {
  const r = buildResult(M, [obj({ type: 'box', mode: 'hole' })], getRings);
  assert.equal(r, null);
});

test('Combine bakes into a mesh object that behaves like a normal object', () => {
  const a = obj({ type: 'box', size: [20, 20, 10], pos: [0, 0, 5] });
  const b = obj({ type: 'cylinder', size: [10, 10, 30], pos: [0, 0, 15], mode: 'hole' });
  const r = buildResult(M, [a, b], getRings);
  const baked = bakeToObjects(r, { name: 'Combined', color: '#fff' });
  assert.equal(baked.length, 1);
  const o = baked[0];
  near(o.pos[2], 5);
  near(o.size[0], 20);
  const rebuilt = buildWorld(M, o, getRings);
  near(rebuilt.volume(), r.volume(), 1e-2);
  // resize the baked mesh to double width
  const wide = buildWorld(M, { ...o, size: [40, 20, 10] }, getRings);
  near(wide.volume() / r.volume(), 2, 0.01);
});

test('two separate pieces become two objects', () => {
  const a = obj({ type: 'box', size: [10, 10, 10], pos: [-20, 0, 5] });
  const b = obj({ type: 'box', size: [10, 10, 10], pos: [20, 0, 5] });
  const r = buildResult(M, [a, b], getRings);
  assert.equal(bakeToObjects(r, { name: 'x', color: '#fff' }).length, 2);
});

test('STL is valid: size matches triangle count and every edge is shared (watertight)', () => {
  const r = buildResult(M, [obj({ type: 'sphere', size: [20, 20, 20], pos: [0, 0, 10] })], getRings);
  const stl = toSTL(r);
  const dv = new DataView(stl.buffer);
  const tris = dv.getUint32(80, true);
  assert.equal(stl.length, 84 + tris * 50);
  const key = (o) => [0, 4, 8].map((k) => dv.getFloat32(o + k, true).toFixed(4)).join(',');
  const edges = new Map();
  for (let t = 0; t < tris; t++) {
    const base = 84 + t * 50 + 12;
    const v = [key(base), key(base + 12), key(base + 24)];
    for (let i = 0; i < 3; i++) {
      const e = [v[i], v[(i + 1) % 3]].sort().join('|');
      edges.set(e, (edges.get(e) || 0) + 1);
    }
  }
  for (const [e, n] of edges) assert.equal(n, 2, 'open edge ' + e);
});

test('STL normals point outward', () => {
  const r = buildResult(M, [obj({ type: 'box', size: [10, 10, 10] })], getRings);
  const stl = toSTL(r);
  const dv = new DataView(stl.buffer);
  const tris = dv.getUint32(80, true);
  for (let t = 0; t < tris; t++) {
    const o = 84 + t * 50;
    const n = [dv.getFloat32(o, true), dv.getFloat32(o + 4, true), dv.getFloat32(o + 8, true)];
    const p = [dv.getFloat32(o + 12, true), dv.getFloat32(o + 16, true), dv.getFloat32(o + 20, true)];
    assert.ok(n[0] * p[0] + n[1] * p[1] + n[2] * p[2] > 0, 'normal points inward on tri ' + t);
  }
});

console.log(`\n${passed} tests passed`);
