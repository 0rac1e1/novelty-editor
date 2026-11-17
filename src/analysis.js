// Novelty Editor - print analysis: size/weight estimate, thin walls, overhangs and "lay flat".
// Pure functions on plain typed arrays (positions: x,y,z per vertex; indices: 3 per triangle). Millimetres, Z up.

export const MATERIALS = {
  pla: { label: 'PLA', density: 1.24 },
  petg: { label: 'PETG', density: 1.27 },
  abs: { label: 'ABS', density: 1.04 },
  tpu: { label: 'TPU', density: 1.21 },
};

function tri(pos, idx, t) {
  const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
  return [pos[a], pos[a + 1], pos[a + 2], pos[b], pos[b + 1], pos[b + 2], pos[c], pos[c + 1], pos[c + 2]];
}
/** Unit normal and area of triangle t. */
function normalArea(pos, idx, t) {
  const [ax, ay, az, bx, by, bz, cx, cy, cz] = tri(pos, idx, t);
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  return len < 1e-12 ? { n: [0, 0, 0], area: 0 } : { n: [nx / len, ny / len, nz / len], area: len / 2 };
}

/** Volume (mm³), surface area (mm²) and the centre of mass of a closed mesh. */
export function meshStats(pos, idx) {
  let vol = 0, area = 0, cx = 0, cy = 0, cz = 0;
  const T = idx.length / 3;
  for (let t = 0; t < T; t++) {
    const [ax, ay, az, bx, by, bz, qx, qy, qz] = tri(pos, idx, t);
    const v = (ax * (by * qz - bz * qy) - ay * (bx * qz - bz * qx) + az * (bx * qy - by * qx)) / 6;
    vol += v;
    cx += v * (ax + bx + qx) / 4;
    cy += v * (ay + by + qy) / 4;
    cz += v * (az + bz + qz) / 4;
    area += normalArea(pos, idx, t).area;
  }
  const s = Math.abs(vol) > 1e-9 ? 1 / vol : 0;
  return { volume: Math.abs(vol), area, centroid: [cx * s, cy * s, cz * s] };
}

/**
 * Rough plastic use and print time. This is an estimate, not a slicer: outer walls and top/bottom skins are
 * treated as ~1.2 mm of solid plastic over the surface, the inside is filled at `infill` (0..1).
 */
export function estimatePrint({ volume, area, height }, { material = 'pla', infill = 0.15, layer = 0.2 } = {}) {
  const density = (MATERIALS[material] || MATERIALS.pla).density;
  const shell = Math.min(volume, area * 1.2);
  const plastic = shell + (volume - shell) * infill; // mm³
  const grams = (plastic / 1000) * density;
  const seconds = plastic / 6 + Math.ceil(height / layer) * 4; // ~6 mm³/s of plastic, plus a few seconds per layer
  return { grams, minutes: seconds / 60, plasticMm3: plastic };
}

export function formatDuration(minutes) {
  const m = minutes < 10 ? Math.max(1, Math.round(minutes)) : Math.round(minutes / 5) * 5;
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${m} min`;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/** Faces that hang out over nothing and would need supports. angle = steepest overhang allowed, from vertical. */
export function findOverhangs(pos, idx, { angle = 45, bedTolerance = 0.05 } = {}) {
  const limit = -Math.sin((angle * Math.PI) / 180);
  const out = [];
  let area = 0;
  const T = idx.length / 3;
  for (let t = 0; t < T; t++) {
    const { n, area: a } = normalArea(pos, idx, t);
    if (a === 0 || n[2] >= limit) continue;
    const q = tri(pos, idx, t);
    if (q[2] <= bedTolerance && q[5] <= bedTolerance && q[8] <= bedTolerance) continue; // sits on the plate
    out.push(t);
    area += a;
  }
  return { triangles: Uint32Array.from(out), area };
}

/** Faces whose opposite side is closer than `minWall` mm: walls too thin to print reliably. */
export function findThinWalls(pos, idx, { minWall = 0.8 } = {}) {
  const T = idx.length / 3;
  if (!T) return { triangles: new Uint32Array(0), area: 0 };
  // bounding box and a simple grid of triangles so each face only checks its neighbours
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3)
    for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i + k]); mx[k] = Math.max(mx[k], pos[i + k]); }
  const ext = Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2], 1);
  const cell = Math.max(minWall * 2, 1.5, ext / 96);
  const dims = [0, 1, 2].map((k) => Math.max(1, Math.ceil((mx[k] - mn[k]) / cell) + 1));
  const key = (ix, iy, iz) => ix + dims[0] * (iy + dims[1] * iz);
  const cellOf = (v, k) => Math.min(dims[k] - 1, Math.max(0, Math.floor((v - mn[k]) / cell)));
  const grid = new Map();
  const info = new Array(T);
  for (let t = 0; t < T; t++) {
    const q = tri(pos, idx, t);
    const na = normalArea(pos, idx, t);
    info[t] = { q, n: na.n, area: na.area };
    const lo = [0, 1, 2].map((k) => Math.min(q[k], q[3 + k], q[6 + k]));
    const hi = [0, 1, 2].map((k) => Math.max(q[k], q[3 + k], q[6 + k]));
    for (let iz = cellOf(lo[2], 2); iz <= cellOf(hi[2], 2); iz++)
      for (let iy = cellOf(lo[1], 1); iy <= cellOf(hi[1], 1); iy++)
        for (let ix = cellOf(lo[0], 0); ix <= cellOf(hi[0], 0); ix++) {
          const kk = key(ix, iy, iz);
          let arr = grid.get(kk);
          if (!arr) grid.set(kk, (arr = []));
          arr.push(t);
        }
  }
  const out = [];
  let area = 0;
  const seen = new Set();
  for (let t = 0; t < T; t++) {
    const { q, n, area: a } = info[t];
    if (a === 0) continue;
    // ray from the middle of the face, going into the part
    const o = [(q[0] + q[3] + q[6]) / 3 - n[0] * 0.01, (q[1] + q[4] + q[7]) / 3 - n[1] * 0.01, (q[2] + q[5] + q[8]) / 3 - n[2] * 0.01];
    const d = [-n[0], -n[1], -n[2]];
    const end = [o[0] + d[0] * minWall, o[1] + d[1] * minWall, o[2] + d[2] * minWall];
    seen.clear();
    let thin = false;
    for (let iz = cellOf(Math.min(o[2], end[2]), 2); iz <= cellOf(Math.max(o[2], end[2]), 2) && !thin; iz++)
      for (let iy = cellOf(Math.min(o[1], end[1]), 1); iy <= cellOf(Math.max(o[1], end[1]), 1) && !thin; iy++)
        for (let ix = cellOf(Math.min(o[0], end[0]), 0); ix <= cellOf(Math.max(o[0], end[0]), 0) && !thin; ix++) {
          const arr = grid.get(key(ix, iy, iz));
          if (!arr) continue;
          for (const u of arr) {
            if (u === t || seen.has(u)) continue;
            seen.add(u);
            const w = info[u];
            if (w.n[0] * n[0] + w.n[1] * n[1] + w.n[2] * n[2] > -0.5) continue; // only faces looking back at us
            if (rayHitsTriangle(o, d, w.q, minWall)) { thin = true; break; }
          }
        }
    if (thin) { out.push(t); area += a; }
  }
  return { triangles: Uint32Array.from(out), area };
}

/** Möller-Trumbore ray / triangle test, only counting hits closer than tmax. */
function rayHitsTriangle(o, d, q, tmax) {
  const e1 = [q[3] - q[0], q[4] - q[1], q[5] - q[2]];
  const e2 = [q[6] - q[0], q[7] - q[1], q[8] - q[2]];
  const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
  const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
  if (Math.abs(det) < 1e-12) return false;
  const inv = 1 / det;
  const s = [o[0] - q[0], o[1] - q[1], o[2] - q[2]];
  const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) * inv;
  if (u < 0 || u > 1) return false;
  const r = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
  const v = (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) * inv;
  if (v < 0 || u + v > 1) return false;
  const t = (e2[0] * r[0] + e2[1] * r[1] + e2[2] * r[2]) * inv;
  return t > 0 && t < tmax;
}

/**
 * Which side should sit on the plate? Looks at every flat face of the shape's convex hull, keeps the ones the
 * part can really stand on, and picks the one with the least overhang. `hull` is the hull's { positions, indices }.
 * Returns { normal: [x,y,z] (pointing out of the face that should go DOWN), contactArea, overhangArea, stable } or null.
 */
export function bestFlatSide(pos, idx, hull, { angle = 45 } = {}) {
  const stats = meshStats(pos, idx);
  const com = stats.centroid;
  // group the hull's triangles by direction
  const groups = new Map();
  const HT = hull.indices.length / 3;
  for (let t = 0; t < HT; t++) {
    const { n, area } = normalArea(hull.positions, hull.indices, t);
    if (area < 1e-9) continue;
    const k = n.map((v) => Math.round(v * 60)).join(',');
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { n: [0, 0, 0], area: 0, tris: [] }));
    g.n = g.n.map((v, i) => v + n[i] * area);
    g.area += area;
    g.tris.push(t);
  }
  const cands = [...groups.values()]
    .map((g) => {
      const len = Math.hypot(...g.n) || 1;
      return { ...g, n: g.n.map((v) => v / len) };
    })
    .sort((a, b) => b.area - a.area)
    .slice(0, 40);
  if (!cands.length) return null;
  const limit = Math.sin((angle * Math.PI) / 180);
  const T = idx.length / 3;
  const tn = new Array(T);
  for (let t = 0; t < T; t++) tn[t] = normalArea(pos, idx, t);

  let best = null;
  for (const c of cands) {
    const n = c.n;
    const d = n[0] * hull.positions[hull.indices[c.tris[0] * 3] * 3] + n[1] * hull.positions[hull.indices[c.tris[0] * 3] * 3 + 1] + n[2] * hull.positions[hull.indices[c.tris[0] * 3] * 3 + 2];
    // does the centre of mass sit over this face?
    const dist = com[0] * n[0] + com[1] * n[1] + com[2] * n[2] - d;
    const p = [com[0] - n[0] * dist, com[1] - n[1] * dist, com[2] - n[2] * dist];
    let stable = false;
    for (const t of c.tris) if (pointInTriangle(p, tri(hull.positions, hull.indices, t))) { stable = true; break; }
    // overhang that would result
    let over = 0;
    for (let t = 0; t < T; t++) {
      const m = tn[t];
      if (m.area === 0) continue;
      if (m.n[0] * n[0] + m.n[1] * n[1] + m.n[2] * n[2] <= limit) continue; // not hanging down
      const q = tri(pos, idx, t);
      const onBed = [0, 3, 6].every((i) => q[i] * n[0] + q[i + 1] * n[1] + q[i + 2] * n[2] > d - 0.05);
      if (!onBed) over += m.area;
    }
    const score = over + (stable ? 0 : 1e7) - c.area * 0.01;
    if (!best || score < best.score) best = { score, normal: n, contactArea: c.area, overhangArea: over, stable };
  }
  return best && { normal: best.normal, contactArea: best.contactArea, overhangArea: best.overhangArea, stable: best.stable };
}

function pointInTriangle(p, q) {
  const a = [q[0], q[1], q[2]], b = [q[3], q[4], q[5]], c = [q[6], q[7], q[8]];
  const v0 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], v1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v2 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const d00 = dot(v0, v0), d01 = dot(v0, v1), d02 = dot(v0, v2), d11 = dot(v1, v1), d12 = dot(v1, v2);
  const den = d00 * d11 - d01 * d01;
  if (Math.abs(den) < 1e-12) return false;
  const u = (d11 * d02 - d01 * d12) / den, v = (d00 * d12 - d01 * d02) / den;
  const e = 1e-6;
  return u >= -e && v >= -e && u + v <= 1 + e;
}
