import assert from 'node:assert/strict';
import { circleOffsets, alignDeltas, distributeDeltas, gridOffsets, gridExtent } from '../src/layout.js';
const box = (x0, x1, y0 = 0, y1 = 10) => ({ min: [x0, y0, 0], max: [x1, y1, 10] });
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok -', name); };

test('align left, centre, right', () => {
  const b = [box(0, 10), box(20, 50), box(5, 15)];
  assert.deepEqual(alignDeltas(b, 'x', 'min'), [0, -20, -5]);
  assert.deepEqual(alignDeltas(b, 'x', 'max'), [40, 0, 35]);
  assert.deepEqual(alignDeltas(b, 'x', 'center'), [20, -10, 15]);
});
test('align on Z works too, and one box does not move', () => {
  assert.deepEqual(alignDeltas([box(0, 10)], 'x', 'center'), [0]);
  assert.deepEqual(alignDeltas([], 'x', 'min'), []);
});
test('distribute makes equal gaps and leaves the ends alone', () => {
  const b = [box(0, 10), box(12, 22), box(90, 100)]; // gaps 2 and 68
  const d = distributeDeltas(b, 'x');
  assert.equal(d[0], 0);
  assert.equal(d[2], 0);
  const placed = b.map((x, i) => [x.min[0] + d[i], x.max[0] + d[i]]);
  assert.equal(placed[1][0] - placed[0][1], placed[2][0] - placed[1][1]);
});
test('distribute copes with unsorted input and different sizes', () => {
  const b = [box(80, 100), box(0, 10), box(15, 45)];
  const d = distributeDeltas(b, 'x');
  const p = b.map((x, i) => [x.min[0] + d[i], x.max[0] + d[i]]).sort((a, c) => a[0] - c[0]);
  assert.ok(Math.abs(p[1][0] - p[0][1] - (p[2][0] - p[1][1])) < 1e-9);
  assert.equal(distributeDeltas([box(0, 1), box(5, 6)], 'x').join(), '0,0');
});
test('grid of copies leaves out the original and uses the gap', () => {
  const o = gridOffsets({ countX: 3, countY: 2, gap: 5, size: [20, 10] });
  assert.equal(o.length, 5);
  assert.deepEqual(o[0], [25, 0]);
  assert.deepEqual(o[2], [0, 15]);
  assert.deepEqual(gridOffsets({ countX: 1, countY: 1, gap: 5, size: [1, 1] }), []);
});
test('grid size is capped and the extent is right', () => {
  assert.equal(gridOffsets({ countX: 500, countY: 1, gap: 1, size: [1, 1] }).length, 49);
  assert.deepEqual(gridExtent({ countX: 3, countY: 2, gap: 5, size: [20, 10] }), [70, 25]);
});
test('circle copies: n-1 copies evenly around, all at the same distance from the centre', () => {
  const r = circleOffsets({ count: 6, radius: 30 });
  assert.equal(r.length, 5);
  for (const c of r) assert.ok(Math.abs(Math.hypot(c.dx + 30, c.dy) - 30) < 1e-9);
  assert.ok(Math.abs(r[2].dx - -60) < 1e-9 && Math.abs(r[2].angle - 180) < 1e-9);
});

console.log(`${n} layout tests passed`);
