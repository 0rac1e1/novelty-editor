// Novelty Editor - geometry core.
// Pure functions on top of the Manifold library. No DOM, no Three.js, so it can be tested in Node.
// Coordinates: millimetres, Z is up (like a 3D printer). The build plate is the XY plane at z = 0.

import { reliefRings } from './relief.js';

export const SEGMENTS = 48;

/** Apply fn to manifold m, free m, return the result (keeps WASM memory tidy). */
function next(m, fn) {
  const r = fn(m);
  m.delete();
  return r;
}


// ---------------------------------------------------------------------------------------------
// Chamfer (angled) and fillet (rounded) edges
// ---------------------------------------------------------------------------------------------
export const EDGE_SHAPES = ['box', 'cylinder', 'hexagon'];
export const EDGE_WHICH_BOX = ['all', 'top', 'bottom', 'topbottom', 'vertical'];
export const EDGE_WHICH_ROUND = ['top', 'bottom', 'topbottom'];
export const FILLET_STEPS = 8;

/** Flat outline of the shape, as unit coordinates that get scaled by the size. */
function outline(type) {
  if (type === 'box') return [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  const n = type === 'hexagon' ? 6 : SEGMENTS;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([0.5 * Math.cos(a), 0.5 * Math.sin(a) * (type === 'hexagon' ? 1 / 0.8660254 : 1)]);
  }
  return pts;
}

/** How far in (inset) and how far down from the face (drop) each step of an edge treatment is. */
function edgeProfile(style, size) {
  if (style === 'chamfer') return [{ drop: 0, inset: size }, { drop: size, inset: 0 }];
  const out = [];
  for (let k = 0; k <= FILLET_STEPS; k++) {
    const th = (k / FILLET_STEPS) * (Math.PI / 2);
    out.push({ drop: size * (1 - Math.cos(th)), inset: size * (1 - Math.sin(th)) });
  }
  return out;
}

/** The most an edge treatment may be, so it never eats the whole shape. */
export function maxEdgeSize(o) {
  const [sx, sy, sz] = o.size;
  const which = o.edgeWhich || 'all';
  const flat = Math.min(sx, sy) / 2 - 0.01;
  if (o.type === 'box' && (which === 'all')) return Math.max(0.1, Math.min(flat, sz / 2 - 0.01));
  if (which === 'vertical') return Math.max(0.1, flat);
  const tall = which === 'topbottom' || which === 'all' ? sz / 2 - 0.01 : sz - 0.01;
  return Math.max(0.1, Math.min(flat, tall));
}

/** Build a box / cylinder / hexagon with chamfered or filleted edges. Returns null if no treatment applies. */
function buildEdged(M, o, sx, sy, sz) {
  const { Manifold } = M;
  const style = o.edgeStyle;
  if (style !== 'chamfer' && style !== 'fillet') return null;
  if (!EDGE_SHAPES.includes(o.type)) return null;
  let which = o.edgeWhich || 'all';
  if (o.type !== 'box' && !EDGE_WHICH_ROUND.includes(which)) which = 'topbottom';
  const c = Math.min(Math.max(0.05, o.edgeSize ?? 2), maxEdgeSize({ ...o, edgeWhich: which }));
  const [hx, hy, hz] = [sx / 2, sy / 2, sz / 2];

  if (o.type === 'box' && which === 'all') {
    if (style === 'fillet') {
      const balls = [];
      for (const ix of [-1, 1]) for (const iy of [-1, 1]) for (const iz of [-1, 1])
        balls.push(next(Manifold.sphere(c, 24), (m) => m.translate([ix * (hx - c), iy * (hy - c), iz * (hz - c)])));
      const h = Manifold.hull(balls);
      balls.forEach((b) => b.delete());
      return h;
    }
    const pts = [];
    // every face contributes four points: the face's own corners pulled in by c
    for (const s of [-1, 1])
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          pts.push([s * hx, a * (hy - c), b * (hz - c)]);
          pts.push([a * (hx - c), s * hy, b * (hz - c)]);
          pts.push([a * (hx - c), b * (hy - c), s * hz]);
        }
    return Manifold.hull(pts);
  }

  if (o.type === 'box' && which === 'vertical') {
    if (style === 'fillet') {
      const posts = [];
      for (const ix of [-1, 1]) for (const iy of [-1, 1])
        posts.push(next(Manifold.cylinder(sz, c, c, 32, true), (m) => m.translate([ix * (hx - c), iy * (hy - c), 0])));
      const h = Manifold.hull(posts);
      posts.forEach((p) => p.delete());
      return h;
    }
    const pts = [];
    for (const z of [-hz, hz])
      for (const a of [-1, 1])
        for (const b of [-1, 1]) {
          pts.push([a * hx, b * (hy - c), z]);
          pts.push([a * (hx - c), b * hy, z]);
        }
    return Manifold.hull(pts);
  }

  // top and/or bottom edges: stack slightly smaller copies of the outline and wrap them in a hull
  const base = outline(o.type).map(([x, y]) => [x * sx, y * sy]);
  const ring = (inset, z) => {
    const fx = Math.max(0.02, 1 - (2 * inset) / sx);
    const fy = Math.max(0.02, 1 - (2 * inset) / sy);
    return base.map(([x, y]) => [x * fx, y * fy, z]);
  };
  const prof = edgeProfile(style, c);
  const pts = [];
  const top = which === 'top' || which === 'topbottom' || which === 'all';
  const bottom = which === 'bottom' || which === 'topbottom' || which === 'all';
  if (top) for (const p of prof) pts.push(...ring(p.inset, hz - p.drop));
  else pts.push(...ring(0, hz));
  if (bottom) for (const p of prof) pts.push(...ring(p.inset, -hz + p.drop));
  else pts.push(...ring(0, -hz));
  return Manifold.hull(pts);
}

/**
 * Build the object's shape centred on the origin with its size applied (no rotation / position yet).
 * o: { type, size:[x,y,z], radius?, mesh?, baseSize?, text rings come from getRings(o) }
 */
export function buildLocal(M, o, getRings) {
  const { Manifold, CrossSection } = M;
  const [sx, sy, sz] = o.size.map((v) => Math.max(0.01, v));
  if (o.edgeStyle && o.edgeStyle !== 'none') {
    const edged = buildEdged(M, o, sx, sy, sz);
    if (edged) return edged;
  }
  switch (o.type) {
    case 'box':
      return Manifold.cube([sx, sy, sz], true);
    case 'cylinder':
      return next(Manifold.cylinder(1, 0.5, 0.5, SEGMENTS, true), (m) => m.scale([sx, sy, sz]));
    case 'cone':
      return next(Manifold.cylinder(1, 0.5, 0, SEGMENTS, true), (m) => m.scale([sx, sy, sz]));
    case 'sphere':
      return next(Manifold.sphere(0.5, SEGMENTS), (m) => m.scale([sx, sy, sz]));
    case 'roundbox': {
      // Rounded corners in the flat (top-down) view only: ideal for tags, signs and plates.
      const r = Math.min(Math.max(0.1, o.radius ?? 4), Math.min(sx, sy) / 2 - 0.01);
      const posts = [];
      for (const ix of [-1, 1])
        for (const iy of [-1, 1]) {
          posts.push(
            next(Manifold.cylinder(sz, r, r, 32, true), (m) =>
              m.translate([ix * (sx / 2 - r), iy * (sy / 2 - r), 0])
            )
          );
        }
      const h = Manifold.hull(posts);
      posts.forEach((p) => p.delete());
      return h;
    }
    case 'pyramid':
      // four-sided cone, turned 45 degrees so its base lines up with the X and Y axes
      return next(
        next(Manifold.cylinder(1, Math.SQRT1_2, 0, 4, true), (m) => m.rotate([0, 0, 45])),
        (m) => m.scale([sx, sy, sz])
      );
    case 'hexagon':
      // sx = across the corners, sy = across the flats (what a wrench or nut slot measures)
      return next(Manifold.cylinder(1, 0.5, 0.5, 6, true), (m) => m.scale([sx, sy / 0.8660254, sz]));
    case 'wedge': {
      // a ramp: tall on the +X side, flat on the -X side
      const prism = Manifold.extrude([[[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5]]], 1);
      const c = next(prism, (m) => m.translate([0, 0, -0.5]));
      const r = next(c, (m) => m.rotate([90, 0, 0]));
      return next(r, (m) => m.scale([sx, sy, sz]));
    }
    case 'ring': {
      const wall = Math.min(Math.max(0.1, o.wall ?? 3), Math.min(sx, sy) / 2 - 0.05);
      const outer = next(Manifold.cylinder(1, 0.5, 0.5, SEGMENTS, true), (m) => m.scale([sx, sy, sz]));
      const inner = next(Manifold.cylinder(1, 0.5, 0.5, SEGMENTS, true), (m) =>
        m.scale([Math.max(0.05, sx - 2 * wall), Math.max(0.05, sy - 2 * wall), sz * 2])
      );
      const r = outer.subtract(inner);
      outer.delete();
      inner.delete();
      return r;
    }
    case 'star': {
      const n = Math.min(12, Math.max(3, Math.round(o.points ?? 5)));
      const pts = [];
      for (let i = 0; i < n * 2; i++) {
        const rr = i % 2 === 0 ? 1 : 0.42;
        const a = Math.PI / 2 + (i * Math.PI) / n;
        pts.push([rr * Math.cos(a), rr * Math.sin(a)]);
      }
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      // fit the star exactly into the size box
      const fit = pts.map(([x, y]) => [((x - (minX + maxX) / 2) / (maxX - minX)) * sx, ((y - (minY + maxY) / 2) / (maxY - minY)) * sy]);
      return next(Manifold.extrude([fit], sz), (m) => m.translate([0, 0, -sz / 2]));
    }
    case 'text': {
      const groups = getRings(o); // [[ring, ring...] per glyph], rings are [[x,y]...], already centred
      const thickness = sz;
      const parts = [];
      for (const rings of groups) {
        const xs = CrossSection.ofPolygons(rings, 'EvenOdd');
        const solid = Manifold.extrude(xs, thickness);
        xs.delete();
        parts.push(next(solid, (m) => m.translate([0, 0, -thickness / 2])));
      }
      if (parts.length === 0) return Manifold.cube([0.5, 0.5, thickness], true);
      const u = Manifold.union(parts);
      parts.forEach((p) => p.delete());
      return u;
    }
    case 'relief': {
      // a picture turned into a raised shape: dark parts (or light parts with invert) are extruded
      const rings = o.img ? reliefRings(o.img, { width: sx, height: sy, threshold: o.threshold ?? 128, invert: !!o.invert }) : [];
      if (!rings.length) return Manifold.cube([0.5, 0.5, sz], true);
      const xs = CrossSection.ofPolygons(rings, 'EvenOdd');
      const solid = Manifold.extrude(xs, sz);
      xs.delete();
      return next(solid, (m) => m.translate([0, 0, -sz / 2]));
    }
    case 'mesh': {
      const { Mesh } = M;
      const mesh = new Mesh({
        numProp: 3,
        vertProperties: new Float32Array(o.mesh.v),
        triVerts: new Uint32Array(o.mesh.t),
      });
      const m = new Manifold(mesh);
      const b = o.baseSize || o.size;
      return next(m, (x) => x.scale([sx / b[0], sy / b[1], sz / b[2]]));
    }
    default:
      throw new Error('Unknown shape type: ' + o.type);
  }
}

/** Full transform: size -> rotate (X, then Y, then Z) -> move. Returns a new Manifold in world space. */
export function buildWorld(M, o, getRings) {
  let m = buildLocal(M, o, getRings);
  const [rx, ry, rz] = o.rot || [0, 0, 0];
  if (rx || ry || rz) m = next(m, (x) => x.rotate([rx, ry, rz]));
  const [px, py, pz] = o.pos || [0, 0, 0];
  if (px || py || pz) m = next(m, (x) => x.translate([px, py, pz]));
  return m;
}

function unionAll(M, list) {
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];
  const u = M.Manifold.union(list);
  list.forEach((m) => m.delete());
  return u;
}

/**
 * Final printable shape of a set of objects: (all solids joined) minus (all holes).
 * Returns a Manifold or null if there are no solids. Caller must .delete() it.
 */
export function buildResult(M, objects, getRings) {
  const solids = [];
  const holes = [];
  for (const o of objects) (o.mode === 'hole' ? holes : solids).push(buildWorld(M, o, getRings));
  const s = unionAll(M, solids);
  const h = unionAll(M, holes);
  if (!s) {
    if (h) h.delete();
    return null;
  }
  if (!h) return s;
  const r = s.subtract(h);
  s.delete();
  h.delete();
  return r;
}

/** Manifold -> plain typed arrays ready for Three.js or STL. */
export function toBuffers(manifold) {
  const mesh = manifold.getMesh();
  const stride = mesh.numProp;
  const n = mesh.vertProperties.length / stride;
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    positions[i * 3] = mesh.vertProperties[i * stride];
    positions[i * 3 + 1] = mesh.vertProperties[i * stride + 1];
    positions[i * 3 + 2] = mesh.vertProperties[i * stride + 2];
  }
  return { positions, indices: new Uint32Array(mesh.triVerts) };
}

/** Binary STL (millimetres) from a Manifold. */
export function toSTL(manifold, name = 'Novelty Editor') {
  const { positions, indices } = toBuffers(manifold);
  const triCount = indices.length / 3;
  const buf = new ArrayBuffer(84 + triCount * 50);
  const dv = new DataView(buf);
  const header = ('Novelty Editor - ' + name).slice(0, 79);
  for (let i = 0; i < header.length; i++) dv.setUint8(i, header.charCodeAt(i) & 0x7f);
  dv.setUint32(80, triCount, true);
  let off = 84;
  for (let t = 0; t < triCount; t++) {
    const a = indices[t * 3] * 3;
    const b = indices[t * 3 + 1] * 3;
    const c = indices[t * 3 + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    dv.setFloat32(off, nx, true);
    dv.setFloat32(off + 4, ny, true);
    dv.setFloat32(off + 8, nz, true);
    off += 12;
    for (const i of [a, b, c]) {
      dv.setFloat32(off, positions[i], true);
      dv.setFloat32(off + 4, positions[i + 1], true);
      dv.setFloat32(off + 8, positions[i + 2], true);
      off += 12;
    }
    dv.setUint16(off, 0, true);
    off += 2;
  }
  return new Uint8Array(buf);
}

/**
 * Turn the result of a Combine into plain "mesh" objects (one per separate piece), centred on their own
 * bounding box so rotating and resizing them feels natural.
 */
export function bakeToObjects(manifold, base) {
  const parts = manifold.decompose();
  const out = [];
  for (const part of parts) {
    const { positions, indices } = toBuffers(part);
    const bb = part.boundingBox();
    const c = [0, 1, 2].map((i) => (bb.min[i] + bb.max[i]) / 2);
    const size = [0, 1, 2].map((i) => Math.max(0.01, bb.max[i] - bb.min[i]));
    const v = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      v[i] = positions[i] - c[0];
      v[i + 1] = positions[i + 1] - c[1];
      v[i + 2] = positions[i + 2] - c[2];
    }
    out.push({
      ...base,
      type: 'mesh',
      mode: 'solid',
      pos: c,
      rot: [0, 0, 0],
      size: size.slice(),
      baseSize: size.slice(),
      mesh: { v, t: indices },
    });
    part.delete();
  }
  return out;
}

/** Like bakeToObjects, but keeps everything as ONE mesh object (used by Mirror). */
export function bakeOne(manifold, base) {
  const { positions, indices } = toBuffers(manifold);
  const bb = manifold.boundingBox();
  const c = [0, 1, 2].map((i) => (bb.min[i] + bb.max[i]) / 2);
  const size = [0, 1, 2].map((i) => Math.max(0.01, bb.max[i] - bb.min[i]));
  const v = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    v[i] = positions[i] - c[0];
    v[i + 1] = positions[i + 1] - c[1];
    v[i + 2] = positions[i + 2] - c[2];
  }
  return { ...base, type: 'mesh', pos: c, rot: [0, 0, 0], size: size.slice(), baseSize: size.slice(), mesh: { v, t: indices } };
}

/** Axis-aligned bounds [minX,minY,minZ,maxX,maxY,maxZ] of a Manifold. */
export function bounds(manifold) {
  const b = manifold.boundingBox();
  return [...b.min, ...b.max];
}

/**
 * Each solid on its own (so colours survive), already cut by every hole.
 * Returns [{ name, color, manifold }]. Caller must .delete() each manifold.
 */
export function buildColoredParts(M, objects, getRings) {
  const holes = objects.filter((o) => o.mode === 'hole').map((o) => buildWorld(M, o, getRings));
  const h = unionAll(M, holes);
  const parts = [];
  for (const o of objects) {
    if (o.mode === 'hole') continue;
    const w = buildWorld(M, o, getRings);
    let r = w;
    if (h) {
      r = w.subtract(h);
      w.delete();
    }
    if (r.isEmpty()) r.delete();
    else parts.push({ name: o.name, color: o.color, manifold: r });
  }
  if (h) h.delete();
  return parts;
}
