// Novelty Editor - 3D file formats.
// Readers: STL (binary + text), OBJ, 3MF  -> triangle soup in millimetres.
// Writers: 3MF, OBJ, GLB (colours kept).  STL writing lives in geometry.js.
// Pure JS (no DOM) so everything can be tested in Node.
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

/** STL, binary or text. bytes: Uint8Array. Returns Float32Array of x,y,z triples (3 per triangle corner). */
export function parseSTL(bytes) {
  if (bytes.byteLength >= 84) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = dv.getUint32(80, true);
    if (84 + count * 50 === bytes.byteLength) {
      const out = new Float32Array(count * 9);
      let off = 84;
      for (let t = 0; t < count; t++) {
        off += 12; // skip normal
        for (let k = 0; k < 9; k++) {
          out[t * 9 + k] = dv.getFloat32(off, true);
          off += 4;
        }
        off += 2;
      }
      return { positions: out, warnings: [] };
    }
  }
  const text = new TextDecoder().decode(bytes);
  const nums = [];
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  let m;
  while ((m = re.exec(text))) nums.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
  if (nums.length < 9 || nums.length % 9 !== 0) throw new Error('This STL file looks damaged or empty.');
  return { positions: Float32Array.from(nums), warnings: [] };
}

/** Wavefront OBJ (text). Polygons are split into triangles. */
export function parseOBJ(text) {
  const verts = [];
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('v ')) {
      const p = line.split(/\s+/);
      verts.push([parseFloat(p[1]), parseFloat(p[2]), parseFloat(p[3])]);
    } else if (line.startsWith('f ')) {
      const idx = line
        .split(/\s+/)
        .slice(1)
        .map((tok) => {
          const i = parseInt(tok.split('/')[0], 10);
          return i < 0 ? verts.length + i : i - 1;
        });
      for (let k = 1; k + 1 < idx.length; k++) {
        for (const i of [idx[0], idx[k], idx[k + 1]]) {
          const v = verts[i];
          if (!v || v.some((n) => !Number.isFinite(n))) throw new Error('This OBJ file has a face that points at a missing point.');
          out.push(v[0], v[1], v[2]);
        }
      }
    }
  }
  if (!out.length) throw new Error('This OBJ file has no shapes I can read.');
  return { positions: Float32Array.from(out), warnings: [] };
}

const UNIT_TO_MM = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

function attr(tag, name) {
  const m = new RegExp(`[\\s]${name}="([^"]*)"`).exec(tag);
  return m ? m[1] : null;
}
const T_ID = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
function parseTransform(s) {
  if (!s) return T_ID;
  const n = s.trim().split(/\s+/).map(Number);
  return n.length === 12 && n.every(Number.isFinite) ? n : T_ID;
}
function applyT(t, x, y, z) {
  return [
    x * t[0] + y * t[3] + z * t[6] + t[9],
    x * t[1] + y * t[4] + z * t[7] + t[10],
    x * t[2] + y * t[5] + z * t[8] + t[11],
  ];
}
/** a first, then b */
function composeT(a, b) {
  const out = new Array(12);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  const o = applyT(b, a[9], a[10], a[11]);
  out[9] = o[0];
  out[10] = o[1];
  out[11] = o[2];
  return out;
}

/** 3MF (zip with an XML model). Handles several objects, components and build transforms. */
export function parse3MF(bytes) {
  let files;
  try {
    files = unzipSync(bytes);
  } catch (e) {
    throw new Error('This 3MF file could not be opened (it does not look like a valid 3MF).');
  }
  const names = Object.keys(files).filter((n) => /\.model$/i.test(n));
  const mainName = names.find((n) => /^3D\/3dmodel\.model$/i.test(n)) || names[0];
  if (!mainName) throw new Error('This 3MF file has no 3D model inside.');
  const xml = strFromU8(files[mainName]);
  const warnings = [];

  const unitTag = /<model\b[^>]*>/.exec(xml);
  const unit = (unitTag && attr(unitTag[0], 'unit')) || 'millimeter';
  const scale = UNIT_TO_MM[unit] ?? 1;

  const objects = new Map();
  const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/g;
  let om;
  while ((om = objRe.exec(xml))) {
    const id = attr(' ' + om[1], 'id');
    const body = om[2];
    const obj = { verts: null, tris: null, comps: [] };
    const meshM = /<mesh\b[^>]*>([\s\S]*?)<\/mesh>/.exec(body);
    if (meshM) {
      const verts = [];
      const vre = /<vertex\b([^>]*?)\/?>/g;
      let vm;
      while ((vm = vre.exec(meshM[1]))) {
        const a = ' ' + vm[1];
        verts.push([parseFloat(attr(a, 'x')), parseFloat(attr(a, 'y')), parseFloat(attr(a, 'z'))]);
      }
      const tris = [];
      const tre = /<triangle\b([^>]*?)\/?>/g;
      let tm;
      while ((tm = tre.exec(meshM[1]))) {
        const a = ' ' + tm[1];
        tris.push([parseInt(attr(a, 'v1'), 10), parseInt(attr(a, 'v2'), 10), parseInt(attr(a, 'v3'), 10)]);
      }
      obj.verts = verts;
      obj.tris = tris;
    }
    const cre = /<component\b([^>]*?)\/?>/g;
    let cm;
    while ((cm = cre.exec(body))) {
      const a = ' ' + cm[1];
      if (attr(a, 'path')) {
        warnings.push('Part of this 3MF lives in a separate file inside it, which is not supported yet.');
        continue;
      }
      obj.comps.push({ id: attr(a, 'objectid'), t: parseTransform(attr(a, 'transform')) });
    }
    objects.set(id, obj);
  }

  const items = [];
  const itemRe = /<item\b([^>]*?)\/?>/g;
  let im;
  while ((im = itemRe.exec(xml))) {
    const a = ' ' + im[1];
    items.push({ id: attr(a, 'objectid'), t: parseTransform(attr(a, 'transform')) });
  }
  if (!items.length) for (const [id, o] of objects) if (o.verts) items.push({ id, t: T_ID });

  const out = [];
  const emit = (id, t, depth) => {
    const o = objects.get(id);
    if (!o || depth > 8) return;
    if (o.verts) {
      for (const tri of o.tris) {
        for (const vi of tri) {
          const v = o.verts[vi];
          if (!v) throw new Error('This 3MF file has a triangle that points at a missing point.');
          const p = applyT(t, v[0], v[1], v[2]);
          out.push(p[0] * scale, p[1] * scale, p[2] * scale);
        }
      }
    }
    for (const c of o.comps) emit(c.id, composeT(c.t, t), depth + 1);
  };
  for (const it of items) emit(it.id, it.t, 0);
  if (!out.length) throw new Error('This 3MF file has no shapes I can read.');
  return { positions: Float32Array.from(out), warnings };
}

/** Pick the right reader from a file name. bytes: Uint8Array. */
export function parseModelFile(name, bytes) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'stl') return parseSTL(bytes);
  if (ext === 'obj') return parseOBJ(new TextDecoder().decode(bytes));
  if (ext === '3mf') return parse3MF(bytes);
  throw new Error(`Novelty Editor can open .stl, .obj and .3mf files (this one is .${ext}).`);
}

/**
 * Triangle soup -> a printable Manifold. Joins matching corners, flips inside-out models,
 * and explains clearly when a model has gaps in its surface.
 */
export function soupToManifold(M, positions) {
  const { Manifold, Mesh } = M;
  const n = positions.length / 3;
  const key = new Map();
  const verts = [];
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const k = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    let v = key.get(k);
    if (v === undefined) {
      v = verts.length / 3;
      key.set(k, v);
      verts.push(x, y, z);
    }
    idx[i] = v;
  }
  const tris = [];
  for (let t = 0; t < n; t += 3) {
    const a = idx[t];
    const b = idx[t + 1];
    const c = idx[t + 2];
    if (a !== b && b !== c && a !== c) tris.push(a, b, c);
  }
  if (!tris.length) throw new Error('This model has no usable triangles.');
  const vp = Float32Array.from(verts);
  const attempt = (triVerts) => {
    try {
      const m = new Manifold(new Mesh({ numProp: 3, vertProperties: vp, triVerts }));
      if (m.status() !== 'NoError') {
        m.delete();
        return null;
      }
      return m;
    } catch (e) {
      return null;
    }
  };
  let m = attempt(Uint32Array.from(tris));
  if (m && m.volume() < 0) {
    m.delete();
    const flipped = new Uint32Array(tris.length);
    for (let t = 0; t < tris.length; t += 3) {
      flipped[t] = tris[t];
      flipped[t + 1] = tris[t + 2];
      flipped[t + 2] = tris[t + 1];
    }
    m = attempt(flipped);
  }
  if (!m || m.isEmpty()) {
    throw new Error(
      "This model has gaps or holes in its surface (it isn't \"watertight\"), so it can't be edited or cut here. " +
        'Try repairing it in your slicer or a repair tool first, then import it again.'
    );
  }
  return m;
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------
const fmt = (n) => {
  const r = Math.round(n * 1e5) / 1e5;
  return String(Object.is(r, -0) ? 0 : r);
};
const safe = (s) => String(s || 'model').replace(/[^\w\- .]+/g, '').trim() || 'model';
const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Wavefront OBJ text. buffers: { positions: Float32Array, indices: Uint32Array } in millimetres. */
export function writeOBJ(buffers, name) {
  const { positions, indices } = buffers;
  const lines = [`# Novelty Editor`, `# units: millimetres, Z up`, `o ${safe(name)}`];
  for (let i = 0; i < positions.length; i += 3) lines.push(`v ${fmt(positions[i])} ${fmt(positions[i + 1])} ${fmt(positions[i + 2])}`);
  for (let i = 0; i < indices.length; i += 3) lines.push(`f ${indices[i] + 1} ${indices[i + 1] + 1} ${indices[i + 2] + 1}`);
  return lines.join('\n') + '\n';
}

/** 3MF file (a zip). Returns Uint8Array. */
/**
 * 3MF with one object per colour, each with its colour stored (basematerials), so multicolour printers and
 * slicers (Bambu Studio, PrusaSlicer, Orca) know which part is which. parts: [{ name, color, positions, indices }]
 */
export function write3MFParts(parts, name) {
  const mats = parts.map((p) => `<base name="${xmlEsc(safe(p.name || 'Part'))}" displaycolor="${/^#[0-9a-f]{6}$/i.test(p.color) ? p.color.toUpperCase() : '#808080'}FF"/>`).join('');
  const objs = [];
  const items = [];
  parts.forEach((p, k) => {
    const { positions, indices } = p;
    const v = [];
    for (let i = 0; i < positions.length; i += 3) v.push(`<vertex x="${fmt(positions[i])}" y="${fmt(positions[i + 1])}" z="${fmt(positions[i + 2])}"/>`);
    const t = [];
    for (let i = 0; i < indices.length; i += 3) t.push(`<triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"/>`);
    const id = k + 2;
    objs.push(`<object id="${id}" type="model" name="${xmlEsc(safe(p.name || 'Part'))}" pid="1" pindex="${k}"><mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh></object>`);
    items.push(`<item objectid="${id}"/>`);
  });
  const model =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">` +
    `<metadata name="Title">${xmlEsc(safe(name))}</metadata>` +
    `<metadata name="Application">Novelty Editor</metadata>` +
    `<resources><basematerials id="1">${mats}</basematerials>${objs.join('')}</resources>` +
    `<build>${items.join('')}</build></model>`;
  return pack3MF(model);
}

function pack3MF(model) {
  const types =
    `<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
  return zipSync({
    '[Content_Types].xml': strToU8(types),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(model),
  });
}

export function write3MF(buffers, name) {
  const { positions, indices } = buffers;
  const v = [];
  for (let i = 0; i < positions.length; i += 3) v.push(`<vertex x="${fmt(positions[i])}" y="${fmt(positions[i + 1])}" z="${fmt(positions[i + 2])}"/>`);
  const t = [];
  for (let i = 0; i < indices.length; i += 3) t.push(`<triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"/>`);
  const model =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">` +
    `<metadata name="Title">${xmlEsc(safe(name))}</metadata>` +
    `<metadata name="Application">Novelty Editor</metadata>` +
    `<resources><object id="1" type="model"><mesh><vertices>${v.join('')}</vertices><triangles>${t.join('')}</triangles></mesh></object></resources>` +
    `<build><item objectid="1"/></build></model>`;
  const types =
    `<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`;
  return zipSync({
    '[Content_Types].xml': strToU8(types),
    '_rels/.rels': strToU8(rels),
    '3D/3dmodel.model': strToU8(model),
  });
}

/**
 * Normals that stay smooth on curves but sharp on edges. Returns un-indexed positions + normals.
 */
export function creasedNormals(positions, indices, angleDeg = 35) {
  const nTri = indices.length / 3;
  const raw = new Float32Array(nTri * 3);
  const unit = new Float32Array(nTri * 3);
  for (let t = 0; t < nTri; t++) {
    const a = indices[t * 3] * 3;
    const b = indices[t * 3 + 1] * 3;
    const c = indices[t * 3 + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    raw[t * 3] = nx;
    raw[t * 3 + 1] = ny;
    raw[t * 3 + 2] = nz;
    const l = Math.hypot(nx, ny, nz) || 1;
    unit[t * 3] = nx / l;
    unit[t * 3 + 1] = ny / l;
    unit[t * 3 + 2] = nz / l;
  }
  const nVert = positions.length / 3;
  const start = new Uint32Array(nVert + 1);
  for (let i = 0; i < indices.length; i++) start[indices[i] + 1]++;
  for (let i = 0; i < nVert; i++) start[i + 1] += start[i];
  const fill = start.slice(0, nVert);
  const incident = new Uint32Array(indices.length);
  for (let t = 0; t < nTri; t++) for (let k = 0; k < 3; k++) incident[fill[indices[t * 3 + k]]++] = t;
  const cos = Math.cos((angleDeg * Math.PI) / 180);
  const outP = new Float32Array(nTri * 9);
  const outN = new Float32Array(nTri * 9);
  for (let t = 0; t < nTri; t++) {
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k];
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let q = start[v]; q < start[v + 1]; q++) {
        const u = incident[q];
        const d = unit[t * 3] * unit[u * 3] + unit[t * 3 + 1] * unit[u * 3 + 1] + unit[t * 3 + 2] * unit[u * 3 + 2];
        if (d >= cos) {
          sx += raw[u * 3];
          sy += raw[u * 3 + 1];
          sz += raw[u * 3 + 2];
        }
      }
      const l = Math.hypot(sx, sy, sz) || 1;
      const o = t * 9 + k * 3;
      outP[o] = positions[v * 3];
      outP[o + 1] = positions[v * 3 + 1];
      outP[o + 2] = positions[v * 3 + 2];
      outN[o] = sx / l;
      outN[o + 1] = sy / l;
      outN[o + 2] = sz / l;
    }
  }
  return { positions: outP, normals: outN };
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
function hexToLinear(hex) {
  const n = parseInt((hex || '#9e9e9e').replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => srgbToLinear(v / 255));
}

/**
 * Binary glTF (.glb) for web viewers, AR and shop previews.
 * parts: [{ name, color:'#rrggbb', positions: Float32Array, indices: Uint32Array }] in millimetres, Z up.
 * Output is in metres, Y up, as glTF requires.
 */
export function writeGLB(parts, name) {
  const materials = [];
  const matIndex = new Map();
  const nodes = [];
  const meshes = [];
  const accessors = [];
  const views = [];
  const chunks = [];
  let byteLength = 0;
  const addView = (arr) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    views.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength, target: 34962 });
    chunks.push(bytes);
    byteLength += bytes.byteLength; // Float32 data is always a multiple of 4
    return views.length - 1;
  };
  for (const part of parts) {
    const { positions, normals } = creasedNormals(part.positions, part.indices);
    const p = new Float32Array(positions.length);
    const nrm = new Float32Array(normals.length);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i] * 0.001;
      const y = positions[i + 2] * 0.001; // Z up -> Y up
      const z = -positions[i + 1] * 0.001;
      p[i] = x;
      p[i + 1] = y;
      p[i + 2] = z;
      nrm[i] = normals[i];
      nrm[i + 1] = normals[i + 2];
      nrm[i + 2] = -normals[i + 1];
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p[i + k]);
        max[k] = Math.max(max[k], p[i + k]);
      }
    }
    const pv = addView(p);
    accessors.push({ bufferView: pv, componentType: 5126, count: p.length / 3, type: 'VEC3', min, max });
    const posAcc = accessors.length - 1;
    const nv = addView(nrm);
    accessors.push({ bufferView: nv, componentType: 5126, count: nrm.length / 3, type: 'VEC3' });
    const nrmAcc = accessors.length - 1;
    const color = (part.color || '#9e9e9e').toLowerCase();
    if (!matIndex.has(color)) {
      matIndex.set(color, materials.length);
      materials.push({
        name: color,
        pbrMetallicRoughness: { baseColorFactor: [...hexToLinear(color), 1], metallicFactor: 0, roughnessFactor: 0.6 },
      });
    }
    meshes.push({ name: part.name || 'part', primitives: [{ attributes: { POSITION: posAcc, NORMAL: nrmAcc }, material: matIndex.get(color), mode: 4 }] });
    nodes.push({ name: part.name || 'part', mesh: meshes.length - 1 });
  }
  const json = {
    asset: { version: '2.0', generator: 'Novelty Editor' },
    scene: 0,
    scenes: [{ name: safe(name), nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews: views,
    buffers: [{ byteLength }],
  };
  let jsonBytes = strToU8(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  if (jsonPad) {
    const padded = new Uint8Array(jsonBytes.length + jsonPad).fill(0x20);
    padded.set(jsonBytes);
    jsonBytes = padded;
  }
  const total = 12 + 8 + jsonBytes.length + 8 + byteLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  let off = 20 + jsonBytes.length;
  dv.setUint32(off, byteLength, true);
  dv.setUint32(off + 4, 0x004e4942, true);
  off += 8;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}
