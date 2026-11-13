// Run with: node test/formats.test.mjs
import assert from 'node:assert/strict';
import Module from 'manifold-3d';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import { buildResult, buildColoredParts, toBuffers, toSTL } from '../src/geometry.js';
import { parseSTL, parseOBJ, parse3MF, parseModelFile, soupToManifold, writeOBJ, write3MF, writeGLB } from '../src/formats.js';

const M = await Module();
M.setup();
const noRings = () => [];
const obj = (o) => ({ mode: 'solid', pos: [0, 0, 0], rot: [0, 0, 0], size: [10, 10, 10], color: '#4f8ef7', name: 'x', ...o });
const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ${b}, got ${a}`);
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };

const sphere = buildResult(M, [obj({ type: 'sphere', size: [20, 20, 20], pos: [5, 6, 10] })], noRings);
const cup = buildResult(M, [obj({ type: 'cylinder', size: [30, 30, 30], pos: [0, 0, 15] }), obj({ type: 'cylinder', mode: 'hole', size: [24, 24, 40], pos: [0, 0, 20] })], noRings);
const volume = sphere.volume();
const cupVolume = cup.volume();

test('STL round trip keeps the shape (binary)', () => {
  const { positions } = parseSTL(toSTL(sphere));
  const back = soupToManifold(M, positions);
  near(back.volume(), volume, volume * 1e-4);
  const b = back.boundingBox();
  near(b.min[0], -5, 1e-3); near(b.max[2], 20, 1e-3);
});

test('ASCII STL is understood', () => {
  const txt = `solid t
  facet normal 0 0 1
   outer loop
    vertex 0 0 0
    vertex 1 0 0
    vertex 0 1 0
   endloop
  endfacet
 endsolid t`;
  const { positions } = parseSTL(new TextEncoder().encode(txt));
  assert.equal(positions.length, 9);
});

test('OBJ round trip (and quads / negative indices)', () => {
  const { positions } = parseOBJ(writeOBJ(toBuffers(cup), 'cup'));
  near(soupToManifold(M, positions).volume(), cupVolume, cupVolume * 1e-4);
  const cube = `v 0 0 0\nv 10 0 0\nv 10 10 0\nv 0 10 0\nv 0 0 10\nv 10 0 10\nv 10 10 10\nv 0 10 10\n` +
    `f 4 3 2 1\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n`;
  near(soupToManifold(M, parseOBJ(cube).positions).volume(), 1000, 1e-3);
  const neg = `v 0 0 0\nv 10 0 0\nv 10 10 0\nv 0 10 0\nv 0 0 10\nv 10 0 10\nv 10 10 10\nv 0 10 10\n` +
    `f -5 -6 -7 -8\nf -4 -3 -2 -1\nf -8 -7 -3 -4\nf -7 -6 -2 -3\nf -6 -5 -1 -2\nf -5 -8 -4 -1\n`;
  assert.equal(parseOBJ(neg).positions.length, 6 * 2 * 9);
});

test('3MF round trip (zip + XML)', () => {
  const bytes = write3MF(toBuffers(cup), 'cup');
  const files = unzipSync(bytes);
  assert.deepEqual(Object.keys(files).sort(), ['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
  const { positions } = parse3MF(bytes);
  near(soupToManifold(M, positions).volume(), cupVolume, cupVolume * 1e-4);
});

test('3MF with components, a build transform and inch units', () => {
  const model = `<?xml version="1.0"?><model unit="inch" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>
   <object id="1"><mesh><vertices>
     <vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="1" y="1" z="0"/><vertex x="0" y="1" z="0"/>
     <vertex x="0" y="0" z="1"/><vertex x="1" y="0" z="1"/><vertex x="1" y="1" z="1"/><vertex x="0" y="1" z="1"/></vertices><triangles>
     <triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="3" v3="2"/><triangle v1="4" v2="5" v3="6"/><triangle v1="4" v2="6" v3="7"/>
     <triangle v1="0" v2="1" v3="5"/><triangle v1="0" v2="5" v3="4"/><triangle v1="1" v2="2" v3="6"/><triangle v1="1" v2="6" v3="5"/>
     <triangle v1="2" v2="3" v3="7"/><triangle v1="2" v2="7" v3="6"/><triangle v1="3" v2="0" v3="4"/><triangle v1="3" v2="4" v3="7"/></triangles></mesh></object>
   <object id="2"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 2 0 0"/></components></object></resources>
   <build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 3"/></build></model>`;
  const bytes = zipSync({ '3D/3dmodel.model': strToU8(model) });
  const m = soupToManifold(M, parse3MF(bytes).positions);
  near(m.volume(), 25.4 ** 3, 1e-2); // one cubic inch, in mm^3
  const b = m.boundingBox();
  near(b.min[0], 2 * 25.4, 1e-3); near(b.min[2], 3 * 25.4, 1e-3);
});

test('inside-out models are flipped back automatically', () => {
  const { positions } = parseSTL(toSTL(sphere));
  const flipped = new Float32Array(positions.length);
  for (let t = 0; t < positions.length; t += 9) {
    flipped.set(positions.slice(t, t + 3), t);
    flipped.set(positions.slice(t + 6, t + 9), t + 3);
    flipped.set(positions.slice(t + 3, t + 6), t + 6);
  }
  near(soupToManifold(M, flipped).volume(), volume, volume * 1e-4);
});

test('a model with a gap gives a friendly error', () => {
  const { positions } = parseSTL(toSTL(sphere));
  const holey = positions.slice(0, positions.length - 18); // drop 2 triangles
  assert.throws(() => soupToManifold(M, holey), /watertight/);
});

test('wrong file type and damaged files give clear errors', () => {
  assert.throws(() => parseModelFile('x.step', new Uint8Array(4)), /\.stl, \.obj and \.3mf/);
  assert.throws(() => parse3MF(new Uint8Array([1, 2, 3, 4])), /3MF/);
  assert.throws(() => parseSTL(new TextEncoder().encode('hello')), /damaged/);
});

test('GLB: valid container, Y-up metres, colours and one part per solid', () => {
  const parts = buildColoredParts(M, [
    obj({ type: 'box', size: [40, 20, 10], pos: [0, 0, 5], color: '#ff0000', name: 'Tag' }),
    obj({ type: 'cylinder', size: [10, 10, 30], pos: [0, 0, 5], mode: 'hole' }),
    obj({ type: 'sphere', size: [10, 10, 10], pos: [30, 0, 5], color: '#00ff00', name: 'Ball' }),
  ], noRings);
  assert.equal(parts.length, 2);
  const glb = writeGLB(parts.map((p) => ({ ...p, ...toBuffers(p.manifold) })), 'test');
  const dv = new DataView(glb.buffer);
  assert.equal(dv.getUint32(0, true), 0x46546c67);
  assert.equal(dv.getUint32(8, true), glb.length);
  assert.equal(glb.length % 4, 0);
  const jl = dv.getUint32(12, true);
  const json = JSON.parse(strFromU8(glb.slice(20, 20 + jl)));
  assert.equal(json.nodes.length, 2);
  assert.equal(json.materials.length, 2);
  const binLen = dv.getUint32(20 + jl, true);
  assert.equal(binLen, json.buffers[0].byteLength);
  const posAcc = json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
  // Tag: 40 x 20 x 10 mm -> x 0.04 m, y (height) 0.01 m, z (depth) 0.02 m
  near(posAcc.max[0] - posAcc.min[0], 0.04, 1e-6);
  near(posAcc.max[1] - posAcc.min[1], 0.01, 1e-6);
  near(posAcc.max[2] - posAcc.min[2], 0.02, 1e-6);
  near(posAcc.min[1], 0, 1e-6, 'bottom sits on the floor');
  assert.ok(json.materials[0].pbrMetallicRoughness.baseColorFactor[0] > 0.99);
  // the hole really cut the tag: tag has more triangles than a plain box (12)
  assert.ok(json.accessors[posAcc && json.meshes[0].primitives[0].attributes.POSITION].count > 36);
});

console.log(`\n${passed} tests passed`);
