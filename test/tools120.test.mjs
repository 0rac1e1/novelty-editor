// Run with: node test/tools120.test.mjs  (1.2.0 shapes, hollow, cut, brim, cookie cutter)
import assert from 'node:assert/strict';
import Module from 'manifold-3d';
import { buildLocal, buildWorld, cutInHalf, makeBrim, HOLLOW_SHAPES, buildColorPieces, toBuffers } from '../src/geometry.js';
import { write3MFParts } from '../src/formats.js';
import { unzipSync, strFromU8 } from 'fflate';

const M = await Module();
M.setup();
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };
const obj = (o) => ({ mode: 'solid', pos: [0, 0, 0], rot: [0, 0, 0], size: [30, 30, 10], ...o });
const info = (o) => {
  const m = buildLocal(M, obj(o), () => []);
  const b = m.boundingBox();
  const r = { vol: m.volume(), size: [0, 1, 2].map((i) => b.max[i] - b.min[i]), genus: m.genus(), parts: m.decompose().length, ok: m.status() === 'NoError' };
  m.delete();
  return r;
};

test('every new shape builds, fits its size box and is printable (closed)', () => {
  for (const type of ['heart', 'arrow', 'plus', 'gear', 'roundstar', 'donut', 'capsule']) {
    const r = info({ type, size: [30, 24, 10], points: 12 });
    assert.ok(r.ok && r.vol > 50, `${type} vol ${r.vol}`);
    assert.ok(r.size[0] <= 30.01 && r.size[1] <= 24.01 && r.size[2] <= 10.01, `${type} size ${r.size}`);
    assert.ok(r.size[0] > 20 && r.size[2] > 9.9, `${type} fills its box ${r.size}`);
  }
});

test('donut has a hole through the middle (genus 1)', () => {
  assert.equal(info({ type: 'donut', size: [40, 40, 10] }).genus, 1);
});

test('hollow box keeps the outside and has walls of the chosen thickness', () => {
  const r = info({ type: 'box', size: [20, 20, 20], hollow: 2 });
  near(r.vol, 8000 - 16 * 16 * 16, 0.5);
  near(r.size[0], 20, 1e-6);
});

test('open-top hollow cup: bottom wall only, nothing on top', () => {
  const r = info({ type: 'box', size: [20, 20, 20], hollow: 2, openTop: true });
  near(r.vol, 8000 - 16 * 16 * 18, 0.5);
});

test('drain hole removes a little more plastic', () => {
  const a = info({ type: 'cylinder', size: [40, 40, 40], hollow: 2, openTop: true });
  const b = info({ type: 'cylinder', size: [40, 40, 40], hollow: 2, openTop: true, drain: true });
  assert.ok(b.vol < a.vol && a.vol - b.vol < 100, `${a.vol} ${b.vol}`);
});

test('hollow is ignored on shapes that cannot be hollowed and when the wall is too thick', () => {
  assert.ok(!HOLLOW_SHAPES.includes('ring') && !HOLLOW_SHAPES.includes('text'));
  near(info({ type: 'box', size: [4, 4, 4], hollow: 5 }).vol, 64, 1e-6);
});

test('drawn outline extrudes to its size', () => {
  const pts = [[-0.5, -0.5], [0.5, -0.5], [0, 0.5]];
  const r = info({ type: 'outline', pts, size: [20, 10, 5] });
  near(r.vol, 0.5 * 20 * 10 * 5, 0.01);
});

test('cookie cutter from an outline: blade + rim, open through the middle', () => {
  const pts = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  const r = info({ type: 'cutter', pts, size: [40, 40, 15], cutWall: 1, rimWidth: 4, rimHeight: 2 });
  assert.equal(r.genus, 1);
  near(r.size[0], 40 + 2 * 5, 0.2);
  near(r.size[2], 15, 1e-6);
  // blade ~ perimeter*wall*height, rim ~ ring area*rimH: well under a solid block
  assert.ok(r.vol > 2000 && r.vol < 5000, `vol ${r.vol}`);
});

test('cut in half: two halves, volume kept (minus pin holes), each on the plate', () => {
  const box = buildWorld(M, obj({ type: 'box', size: [40, 30, 20], pos: [10, 0, 10] }), () => []);
  const res = cutInHalf(M, box, 'z', 8, { pins: false });
  const [a, b] = res.halves;
  near(a.volume() + b.volume(), 40 * 30 * 20, 0.5);
  near(a.boundingBox().min[2], 0, 1e-6);
  near(b.boundingBox().min[2], 0, 1e-6);
  near(a.boundingBox().max[2] + b.boundingBox().max[2], 20, 1e-6);
  [a, b].forEach((m) => m.delete());
  const res2 = cutInHalf(M, box, 'x', 10, { pins: true });
  assert.equal(res2.pins, 2);
  const lost = 40 * 30 * 20 - res2.halves.reduce((s, m) => s + m.volume(), 0);
  near(lost, 2 * Math.PI * 2.15 ** 2 * 10, 6);
  res2.halves.forEach((m) => m.delete());
  assert.equal(cutInHalf(M, box, 'z', 50), null);
  box.delete();
});

test('brim: a thin foot wider than the model', () => {
  const cyl = buildWorld(M, obj({ type: 'cylinder', size: [10, 10, 40], pos: [0, 0, 20] }), () => []);
  const brim = makeBrim(M, cyl, { width: 5, height: 0.6 });
  const b = brim.boundingBox();
  near(b.max[0] - b.min[0], 20, 0.2);
  near(b.max[2] - b.min[2], 0.6, 1e-6);
  near(b.min[2], 0, 1e-6);
  brim.delete();
  cyl.delete();
});

test('colour pieces do not overlap and keep total volume; 3MF stores each colour', () => {
  const objs = [
    obj({ type: 'box', size: [20, 20, 10], pos: [0, 0, 5], color: '#ff0000', name: 'Red' }),
    obj({ type: 'box', size: [20, 20, 10], pos: [10, 0, 5], color: '#0000ff', name: 'Blue' }),
    obj({ type: 'box', size: [5, 5, 5], pos: [-20, 0, 2.5], color: '#ff0000', name: 'Red 2' }),
  ];
  const pieces = buildColorPieces(M, objs, () => []);
  assert.equal(pieces.length, 2);
  const total = pieces.reduce((s, p) => s + p.manifold.volume(), 0);
  near(total, 30 * 20 * 10 + 125, 0.5);
  near(pieces[1].manifold.volume(), 20 * 20 * 10, 0.5); // blue was added last, so it wins the overlap
  const zip = unzipSync(write3MFParts(pieces.map((p) => ({ name: p.name, color: p.color, ...toBuffers(p.manifold) })), 'Test'));
  const xml = strFromU8(zip['3D/3dmodel.model']);
  assert.ok(xml.includes('displaycolor="#FF0000FF"') && xml.includes('displaycolor="#0000FFFF"'));
  assert.equal((xml.match(/<object /g) || []).length, 2);
  assert.equal((xml.match(/<item /g) || []).length, 2);
  pieces.forEach((p) => p.manifold.delete());
});

console.log(`\n${passed} passed`);
