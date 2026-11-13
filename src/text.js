// Turns text into flat outlines (polygons) using a real font file, so it can be extruded and printed.
// Works in the browser and in Node (tests). Uses opentype.js.

export const FONTS = {
  sans: { label: 'Sans bold', file: 'LiberationSans-Bold.ttf' },
  regular: { label: 'Sans regular', file: 'LiberationSans-Regular.ttf' },
  serif: { label: 'Serif bold', file: 'LiberationSerif-Bold.ttf' },
  mono: { label: 'Typewriter bold', file: 'LiberationMono-Bold.ttf' },
};

const CURVE_STEPS = 8;

function flattenPath(commands) {
  const rings = [];
  let ring = null;
  let cx = 0;
  let cy = 0;
  const push = (x, y) => {
    ring.push([x, -y]); // opentype's y points down, we want y up
    cx = x;
    cy = y;
  };
  for (const c of commands) {
    if (c.type === 'M') {
      if (ring && ring.length > 2) rings.push(ring);
      ring = [];
      push(c.x, c.y);
    } else if (c.type === 'L') {
      push(c.x, c.y);
    } else if (c.type === 'Q') {
      const x0 = cx;
      const y0 = cy;
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS;
        const mt = 1 - t;
        push(mt * mt * x0 + 2 * mt * t * c.x1 + t * t * c.x, mt * mt * y0 + 2 * mt * t * c.y1 + t * t * c.y);
      }
    } else if (c.type === 'C') {
      const x0 = cx;
      const y0 = cy;
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS;
        const mt = 1 - t;
        push(
          mt ** 3 * x0 + 3 * mt * mt * t * c.x1 + 3 * mt * t * t * c.x2 + t ** 3 * c.x,
          mt ** 3 * y0 + 3 * mt * mt * t * c.y1 + 3 * mt * t * t * c.y2 + t ** 3 * c.y
        );
      }
    } else if (c.type === 'Z') {
      if (ring && ring.length > 2) rings.push(ring);
      ring = null;
    }
  }
  if (ring && ring.length > 2) rings.push(ring);
  // drop a repeated closing point
  return rings.map((r) => {
    const a = r[0];
    const b = r[r.length - 1];
    return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9 ? r.slice(0, -1) : r;
  });
}

/**
 * Returns one entry per glyph; each entry is a list of rings ([[x,y],...]) in millimetres,
 * with the whole text centred on (0,0). fontSize is the height of a capital-ish letter box in mm.
 */
export function textToRings(font, text, fontSize) {
  const clean = (text || '').replace(/\s+$/g, '').slice(0, 60) || ' ';
  const paths = font.getPaths(clean, 0, 0, fontSize);
  const groups = [];
  for (const p of paths) {
    const rings = flattenPath(p.commands);
    if (rings.length) groups.push(rings);
  }
  if (!groups.length) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const g of groups)
    for (const r of g)
      for (const [x, y] of r) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return groups.map((g) => g.map((r) => r.map(([x, y]) => [x - cx, y - cy])));
}
