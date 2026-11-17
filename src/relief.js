// Novelty Editor - "Image to relief": turn a picture into outlines that can be extruded.
// Pure functions, no DOM. An image is { w, h, gray: Uint8Array } (0 = black, 255 = white), top row first.

export const MAX_SIDE = 384; // pictures are shrunk to this many pixels on the long side

/** Shrink an RGBA picture to a grey one. Transparent pixels count as white (background). */
export function toGray(rgba, w, h) {
  const gray = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = rgba[i * 4 + 3] / 255;
    const lum = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    gray[i] = Math.round(lum * a + 255 * (1 - a));
  }
  return { w, h, gray };
}

function blur(src, w, h, passes) {
  let a = Float32Array.from(src);
  let b = new Float32Array(a.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let s = 0, c = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            s += a[yy * w + xx]; c++;
          }
        b[y * w + x] = s / c;
      }
    [a, b] = [b, a];
  }
  return a;
}

/**
 * Trace the dark (or, with invert, the light) areas of the picture.
 * Returns closed rings in PIXEL coordinates [[x,y],...] (y down). Smooth edges: the outline follows where the
 * brightness crosses the threshold between pixels, so a small picture still gives round curves.
 */
export function traceImage(img, { threshold = 128, invert = false, smooth = 1, minArea = 6 } = {}) {
  const { w, h } = img;
  const src = blur(img.gray, w, h, smooth);
  // field value > 0 means "inside the shape". Pad by one pixel of "outside" so every outline closes.
  const W = w + 2, H = h + 2;
  const f = new Float32Array(W * H).fill(-1e3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = threshold - src[y * w + x]; // darker than threshold => positive
      f[(y + 1) * W + (x + 1)] = invert ? -v : v;
    }
  // marching squares: every cell that the outline crosses links two crossing points on its edges
  const pts = new Map(); // key -> [x, y]
  const links = new Map(); // key -> [keys]
  const hKey = (x, y) => `h${x},${y}`;
  const vKey = (x, y) => `v${x},${y}`;
  const hPoint = (x, y) => { const a = f[y * W + x], b = f[y * W + x + 1]; return [x + a / (a - b), y]; };
  const vPoint = (x, y) => { const a = f[y * W + x], b = f[(y + 1) * W + x]; return [x, y + a / (a - b)]; };
  const link = (k1, p1, k2, p2) => {
    pts.set(k1, p1); pts.set(k2, p2);
    (links.get(k1) || links.set(k1, []).get(k1)).push(k2);
    (links.get(k2) || links.set(k2, []).get(k2)).push(k1);
  };
  for (let y = 0; y < H - 1; y++)
    for (let x = 0; x < W - 1; x++) {
      const tl = f[y * W + x], tr = f[y * W + x + 1], br = f[(y + 1) * W + x + 1], bl = f[(y + 1) * W + x];
      const code = (tl > 0 ? 8 : 0) | (tr > 0 ? 4 : 0) | (br > 0 ? 2 : 0) | (bl > 0 ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const T = () => [hKey(x, y), hPoint(x, y)], B = () => [hKey(x, y + 1), hPoint(x, y + 1)];
      const L = () => [vKey(x, y), vPoint(x, y)], R = () => [vKey(x + 1, y), vPoint(x + 1, y)];
      const seg = (a, b) => { const [k1, p1] = a(), [k2, p2] = b(); link(k1, p1, k2, p2); };
      switch (code) {
        case 1: case 14: seg(L, B); break;
        case 2: case 13: seg(B, R); break;
        case 3: case 12: seg(L, R); break;
        case 4: case 11: seg(T, R); break;
        case 6: case 9: seg(T, B); break;
        case 7: case 8: seg(L, T); break;
        case 5: case 10: {
          const centre = (tl + tr + br + bl) / 4 > 0;
          if ((code === 5) === centre) { seg(L, T); seg(B, R); } else { seg(L, B); seg(T, R); }
          break;
        }
        default: break;
      }
    }
  // walk the links to get closed rings
  const used = new Set();
  const rings = [];
  for (const start of links.keys()) {
    if (used.has(start)) continue;
    const ring = [];
    let prev = null, cur = start;
    while (cur && !used.has(cur)) {
      used.add(cur);
      const p = pts.get(cur);
      ring.push([p[0] - 1, p[1] - 1]); // undo the padding
      const nb = links.get(cur);
      const nextKey = nb.find((k) => k !== prev && !used.has(k));
      prev = cur;
      cur = nextKey;
    }
    if (ring.length >= 3 && Math.abs(area(ring)) >= minArea) rings.push(ring);
  }
  return rings;
}

export function area(ring) {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

/** Douglas-Peucker for a closed ring: drops points that sit within `eps` of a straight line. */
export function simplifyRing(ring, eps) {
  if (ring.length < 8 || eps <= 0) return ring;
  // split at the two points that are farthest apart so the closed loop becomes two open lines
  let a = 0, b = 0, best = -1;
  for (let i = 0; i < ring.length; i += Math.max(1, Math.floor(ring.length / 64)))
    for (let j = i + 1; j < ring.length; j += Math.max(1, Math.floor(ring.length / 64))) {
      const d = (ring[i][0] - ring[j][0]) ** 2 + (ring[i][1] - ring[j][1]) ** 2;
      if (d > best) { best = d; a = i; b = j; }
    }
  const lo = Math.min(a, b), hi = Math.max(a, b);
  const first = ring.slice(lo, hi + 1);
  const second = ring.slice(hi).concat(ring.slice(0, lo + 1));
  const out = [...dp(first, eps).slice(0, -1), ...dp(second, eps).slice(0, -1)];
  return out.length >= 3 ? out : ring;
}
function dp(pts, eps) {
  if (pts.length < 3) return pts;
  const [x1, y1] = pts[0], [x2, y2] = pts[pts.length - 1];
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1e-9;
  let idx = -1, far = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / len;
    if (d > far) { far = d; idx = i; }
  }
  if (far <= eps) return [pts[0], pts[pts.length - 1]];
  const l = dp(pts.slice(0, idx + 1), eps);
  const r = dp(pts.slice(idx), eps);
  return [...l.slice(0, -1), ...r];
}

// Tracing a 384 px picture takes a moment, so remember the result for each picture and setting.
const cache = new WeakMap();
function pixelRings(img, { threshold, invert, smooth }) {
  const key = `${threshold}|${invert ? 1 : 0}|${smooth}`;
  let per = cache.get(img);
  if (!per) cache.set(img, (per = new Map()));
  if (!per.has(key)) {
    if (per.size > 20) per.clear();
    const rings = traceImage(img, { threshold, invert, smooth });
    // keep the file light: gently simplify, and tighten if it is still huge
    let eps = 0.35;
    let simple = rings.map((r) => simplifyRing(r, eps));
    for (let k = 0; k < 6 && simple.reduce((n, r) => n + r.length, 0) > 12000; k++) {
      eps *= 1.8;
      simple = rings.map((r) => simplifyRing(r, eps));
    }
    // a picture that is still enormous (a fine checkerboard, a photo): keep the biggest shapes only
    const LIMIT = 12000;
    if (simple.reduce((n, r) => n + r.length, 0) > LIMIT) {
      const byArea = simple.slice().sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
      let total = 0;
      simple = byArea.filter((r) => (total += r.length) <= LIMIT);
    }
    per.set(key, simple);
  }
  return per.get(key);
}

/**
 * Everything needed to extrude the picture: rings in millimetres, centred, y up, fitted to width x height.
 * Rings are [[x,y],...]; use fill rule EvenOdd so holes (the inside of an "O") come out right.
 */
export function reliefRings(img, { width, height, threshold = 128, invert = false, smooth = 1 }) {
  const sx = width / img.w, sy = height / img.h;
  return pixelRings(img, { threshold, invert, smooth }).map((r) => r.map(([x, y]) => [(x - img.w / 2) * sx, (img.h / 2 - y) * sy]));
}
