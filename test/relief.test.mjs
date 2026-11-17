import assert from 'node:assert/strict';
import Module from 'manifold-3d';
import { toGray, traceImage, reliefRings, simplifyRing, area } from '../src/relief.js';
import { buildLocal, bounds } from '../src/geometry.js';

const M = await Module();
M.setup();
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok -', name); };
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);

// picture helpers: white background, black shapes
function picture(w, h, paint) {
  const gray = new Uint8Array(w * h).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (paint(x + 0.5, y + 0.5)) gray[y * w + x] = 0;
  return { w, h, gray };
}
const disc = (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) <= r;

test('transparent pixels count as white', () => {
  const rgba = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 255]);
  assert.deepEqual([...toGray(rgba, 2, 1).gray], [255, 0]);
});

test('a black disc becomes one smooth outline with about the right area', () => {
  const img = picture(100, 100, disc(50, 50, 30));
  const rings = traceImage(img, { smooth: 1 });
  assert.equal(rings.length, 1);
  near(Math.abs(area(rings[0])), Math.PI * 900, 90);
});

test('a ring (letter O) gives an outer outline and a hole', () => {
  const img = picture(100, 100, (x, y) => disc(50, 50, 40)(x, y) && !disc(50, 50, 20)(x, y));
  const rings = traceImage(img);
  assert.equal(rings.length, 2);
  const m = buildLocal(M, { type: 'relief', size: [100, 100, 5], img, threshold: 128 }, () => []);
  near(m.volume(), (Math.PI * (1600 - 400)) * 5, 400);
});

test('invert traces the light parts instead', () => {
  const img = picture(60, 60, (x) => x < 30); // left half black
  const dark = reliefRings(img, { width: 60, height: 60 });
  const light = reliefRings(img, { width: 60, height: 60, invert: true });
  const cx = (rs) => rs.flat().reduce((s, p) => s + p[0], 0) / rs.flat().length;
  assert.ok(cx(dark) < 0 && cx(light) > 0);
});

test('threshold decides what counts as dark', () => {
  const img = { w: 40, h: 40, gray: new Uint8Array(1600).fill(255) };
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) img.gray[y * 40 + x] = 150; // mid grey square
  assert.equal(traceImage(img, { threshold: 100 }).length, 0);
  assert.equal(traceImage(img, { threshold: 200 }).length, 1);
});

test('rings are fitted to the requested size in millimetres, centred', () => {
  const img = picture(80, 40, (x, y) => x > 10 && x < 70 && y > 5 && y < 35);
  const rings = reliefRings(img, { width: 40, height: 20 });
  const xs = rings.flat().map((p) => p[0]), ys = rings.flat().map((p) => p[1]);
  near(Math.min(...xs), -30 * 0.5, 0.6); near(Math.max(...xs), 30 * 0.5, 0.6);
  near(Math.min(...ys), -15 * 0.5, 0.6); near(Math.max(...ys), 15 * 0.5, 0.6);
});

test('the extruded shape has the right height and sits centred', () => {
  const img = picture(100, 100, disc(50, 50, 30));
  const m = buildLocal(M, { type: 'relief', size: [50, 50, 4], img }, () => []);
  const b = bounds(m);
  near(b[2], -2, 1e-6); near(b[5], 2, 1e-6);
  near(b[3] - b[0], 30, 1.2);
});

test('simplify keeps a circle recognisable but with far fewer points', () => {
  const ring = Array.from({ length: 400 }, (_, i) => [50 + 30 * Math.cos((i / 400) * 6.2832), 50 + 30 * Math.sin((i / 400) * 6.2832)]);
  const s = simplifyRing(ring, 0.35);
  assert.ok(s.length < 80 && s.length > 20, `points ${s.length}`);
  near(Math.abs(area(s)), Math.PI * 900, 40);
});

test('a blank picture gives nothing and does not crash', () => {
  assert.equal(reliefRings({ w: 20, h: 20, gray: new Uint8Array(400).fill(255) }, { width: 10, height: 10 }).length, 0);
});

test('speckle and very busy pictures stay under the point limit', () => {
  const img = picture(384, 384, (x, y) => (Math.floor(x / 3) + Math.floor(y / 3)) % 2 === 0);
  const rings = reliefRings(img, { width: 100, height: 100 });
  assert.ok(rings.reduce((s, r) => s + r.length, 0) <= 12000);
});

console.log(`${n} relief tests passed`);
