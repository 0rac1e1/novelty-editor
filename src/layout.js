// Novelty Editor - layout maths for Align, Distribute and Copies. Pure functions, no DOM.
// A "box" is { min:[x,y,z], max:[x,y,z] } in millimetres.
const AX = { x: 0, y: 1, z: 2 };

/** How far each box must move so they line up. mode: 'min' | 'center' | 'max'. Returns one delta per box. */
export function alignDeltas(boxes, axis, mode) {
  const i = AX[axis];
  if (!boxes.length) return [];
  const lo = Math.min(...boxes.map((b) => b.min[i]));
  const hi = Math.max(...boxes.map((b) => b.max[i]));
  const target = mode === 'min' ? lo : mode === 'max' ? hi : (lo + hi) / 2;
  return boxes.map((b) => {
    const from = mode === 'min' ? b.min[i] : mode === 'max' ? b.max[i] : (b.min[i] + b.max[i]) / 2;
    return target - from;
  });
}

/** Spread boxes so the gaps between neighbours are equal. The two outermost boxes stay where they are. */
export function distributeDeltas(boxes, axis) {
  const i = AX[axis];
  const n = boxes.length;
  const out = new Array(n).fill(0);
  if (n < 3) return out;
  const order = boxes.map((b, idx) => idx).sort((a, b) => boxes[a].min[i] + boxes[a].max[i] - (boxes[b].min[i] + boxes[b].max[i]));
  const first = boxes[order[0]];
  const last = boxes[order[n - 1]];
  const span = last.max[i] - first.min[i];
  const total = order.reduce((s, idx) => s + (boxes[idx].max[i] - boxes[idx].min[i]), 0);
  const gap = (span - total) / (n - 1);
  let cursor = first.min[i];
  for (const idx of order) {
    const b = boxes[idx];
    out[idx] = cursor - b.min[i];
    cursor += b.max[i] - b.min[i] + gap;
  }
  return out;
}

/**
 * Offsets for copies laid out in a grid. `size` is the [x, y] footprint of the thing being copied and
 * `gap` the free space between neighbours in mm. Returns [[dx, dy], ...] for every copy EXCEPT the original.
 */
export function gridOffsets({ countX, countY, gap, size }) {
  const nx = Math.max(1, Math.min(50, Math.round(countX)));
  const ny = Math.max(1, Math.min(50, Math.round(countY)));
  const stepX = size[0] + gap;
  const stepY = size[1] + gap;
  const out = [];
  for (let iy = 0; iy < ny; iy++)
    for (let ix = 0; ix < nx; ix++) if (ix || iy) out.push([ix * stepX, iy * stepY]);
  return out;
}

/** The mm size of the whole block of copies, for fit-on-bed checks. */
export function gridExtent({ countX, countY, gap, size }) {
  const nx = Math.max(1, Math.round(countX));
  const ny = Math.max(1, Math.round(countY));
  return [nx * size[0] + (nx - 1) * gap, ny * size[1] + (ny - 1) * gap];
}

/**
 * Offsets (and turn angles) for copies around a circle. The original stays where it is at angle 0; the circle's
 * centre is `radius` to its left (-X). Returns n - 1 entries { dx, dy, angle } (angle in degrees).
 */
export function circleOffsets({ count, radius }) {
  const n = Math.min(72, Math.max(2, Math.round(count)));
  const out = [];
  for (let k = 1; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    out.push({ dx: radius * Math.cos(a) - radius, dy: radius * Math.sin(a), angle: (k * 360) / n });
  }
  return out;
}
