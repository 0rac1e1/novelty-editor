// Novelty Editor - the app: 3D view, tools, side panels, undo, save / export.
import { CHANGELOG, entriesSince, compareVersions } from './changelog.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import Module from 'manifold-3d';
import * as opentype from 'opentype.js';
import { buildLocal, buildWorld, buildResult, buildColoredParts, toBuffers, toSTL, bakeToObjects } from './geometry.js';
import { parseModelFile, soupToManifold, writeOBJ, write3MF, writeGLB } from './formats.js';
import { textToRings, FONTS } from './text.js';
import { TEMPLATES, SHAPE_DEFAULTS } from './templates.js';

const $ = (id) => document.getElementById(id);
const COLORS = ['#4f8ef7', '#ef5350', '#66bb6a', '#ffca28', '#ab47bc', '#ff7043', '#26c6da', '#9e9e9e'];
const HOLE_COLOR = '#8fa1b8';
const PLATES = [
  { size: 180, label: '180 × 180 mm' },
  { size: 220, label: '220 × 220 mm (Ender 3)' },
  { size: 256, label: '256 × 256 mm (Bambu Lab)' },
  { size: 300, label: '300 × 300 mm' },
];
const SNAPS = [
  { v: 0, label: 'Off' },
  { v: 0.5, label: '0.5 mm' },
  { v: 1, label: '1 mm' },
  { v: 2, label: '2 mm' },
  { v: 5, label: '5 mm' },
  { v: 10, label: '10 mm' },
];
const SHAPE_ORDER = ['box', 'roundbox', 'cylinder', 'cone', 'sphere', 'pyramid', 'wedge', 'hexagon', 'ring', 'star', 'text'];
const SHAPE_LABELS = {
  box: 'Box', roundbox: 'Rounded box', cylinder: 'Cylinder', cone: 'Cone', sphere: 'Ball', text: 'Text',
  pyramid: 'Pyramid', wedge: 'Wedge', hexagon: 'Hexagon', ring: 'Ring', star: 'Star',
};
const ICONS = {
  box: '<path d="M20 5l14 7v16l-14 7-14-7V12z"/><path d="M6 12l14 7 14-7M20 19v16"/>',
  roundbox: '<rect x="5" y="11" width="30" height="18" rx="7"/>',
  cylinder: '<ellipse cx="20" cy="11" rx="12" ry="5"/><path d="M8 11v18c0 3 5.4 5 12 5s12-2 12-5V11"/>',
  cone: '<path d="M20 5L8 30c0 3 5.4 5 12 5s12-2 12-5z"/><path d="M8 30c0 3 5.4 5 12 5s12-2 12-5"/>',
  sphere: '<circle cx="20" cy="20" r="14"/><ellipse cx="20" cy="20" rx="14" ry="5"/>',
  text: '<path d="M9 10h22M20 10v22M15 32h10"/>',
  pyramid: '<path d="M20 5L5 31l15 5 15-5z"/><path d="M20 5v31"/>',
  wedge: '<path d="M6 32V24L34 12v20z"/><path d="M6 24l8 8"/>',
  hexagon: '<path d="M11 8h18l8 12-8 12H11L3 20z"/>',
  ring: '<circle cx="20" cy="20" r="14"/><circle cx="20" cy="20" r="6"/>',
  star: '<path d="M20 4l5 11 12 1-9 8 3 12-11-6-11 6 3-12-9-8 12-1z"/>',
};
const svg = (name) =>
  `<svg viewBox="0 0 40 40" style="fill:var(--icon-fill);stroke:var(--icon-stroke)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${ICONS[name]}</svg>`;

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const round3 = (n) => Math.round(n * 1000) / 1000;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------
const state = {
  name: 'My design',
  objects: [],
  nextId: 1,
  nextMesh: 1,
  counters: {},
  plate: 220,
  snap: 1,
  mode: 'move',
  lockRatio: false,
};
const selection = new Set();
// Big imported / combined meshes live here, outside the undo history, so undo stays fast.
const meshStore = new Map(); // meshKey -> { v: Float32Array, t: Uint32Array }
const dropMesh = (k, v) => (k === 'mesh' ? undefined : v);
function toB64(typed) {
  const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function fromB64(str, Type) {
  const bin = atob(str);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Type(bytes.buffer);
}
const views = new Map(); // object id -> { mesh, edges, key, cut, cutEdges }

let M = null; // Manifold library
const fonts = {}; // key -> opentype font
const ringCache = new Map();

const byId = (id) => state.objects.find((o) => o.id === id);
const selected = () => state.objects.filter((o) => selection.has(o.id));
const single = () => (selection.size === 1 ? byId([...selection][0]) : null);

function getRings(o) {
  const font = fonts[o.font] || fonts.sans;
  if (!font) return [];
  const key = `${o.font}|${o.fontSize}|${o.text}`;
  if (!ringCache.has(key)) {
    if (ringCache.size > 200) ringCache.clear();
    ringCache.set(key, textToRings(font, o.text, o.fontSize));
  }
  return ringCache.get(key);
}

// ---------------------------------------------------------------------------------------------
// Three.js scene
// ---------------------------------------------------------------------------------------------
// Settings (saved on this computer) and colour themes for the 3D view
const SETTINGS_KEY = 'ne-settings';
const settings = { theme: 'system', autoUpdate: true, lastSeenVersion: null };
try {
  Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
} catch (_) {
  /* first run or storage unavailable */
}
function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (_) {
    /* ignore */
  }
}
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => settings.theme === 'dark' || (settings.theme === 'system' && darkQuery.matches);
const THEMES = {
  light: { clear: 0xe9eef5, slab: 0xfafcff, gridCenter: 0x7d8ea8, grid: 0xb3bfd0, border: 0x3b4a63, axes: 0xef5350, hole: 0x5b6b80 },
  dark: { clear: 0x141922, slab: 0x232b3a, gridCenter: 0x6b7b96, grid: 0x39455a, border: 0x8fa3c4, axes: 0xff6b6b, hole: 0x8fa3c4 },
};
const sceneTheme = () => (isDark() ? THEMES.dark : THEMES.light);

const canvas = $('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setClearColor(sceneTheme().clear);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
camera.up.set(0, 0, 1); // Z is up, like a 3D printer
scene.add(new THREE.HemisphereLight(0xffffff, 0x8794a8, 1.15));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(90, -140, 220);
scene.add(sun);
const fill = new THREE.DirectionalLight(0xffffff, 0.5);
fill.position.set(-120, 100, 60);
scene.add(fill);

const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = false;
orbit.screenSpacePanning = true;
orbit.minDistance = 15;
orbit.maxDistance = 1500;
orbit.maxPolarAngle = Math.PI / 2 - 0.02; // never go under the plate
orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
orbit.addEventListener('change', render);

const tc = new TransformControls(camera, canvas);
tc.setSize(0.85);
scene.add(tc.getHelper());
tc.addEventListener('change', render);
// For several selected shapes the gizmo is attached to an invisible pivot, and the shapes follow it.
const pivot = new THREE.Object3D();
scene.add(pivot);
let group = null; // { center: Vector3, items: [{ id, pos, rot, size, fontSize }] }

let needsRender = true;
function render() {
  needsRender = true;
}
function loop() {
  if (needsRender) {
    needsRender = false;
    renderer.render(scene, camera);
  }
  requestAnimationFrame(loop);
}

function resize() {
  const vp = $('viewport');
  const w = vp.clientWidth;
  const h = vp.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
  render();
}
new ResizeObserver(resize).observe($('viewport'));

// Build plate
let plateGroup = null;
function buildPlate() {
  if (plateGroup) {
    scene.remove(plateGroup);
    plateGroup.traverse((c) => {
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    });
  }
  const s = state.plate;
  plateGroup = new THREE.Group();
  const slab = new THREE.Mesh(
    new THREE.PlaneGeometry(s, s),
    new THREE.MeshStandardMaterial({ color: sceneTheme().slab, roughness: 1, metalness: 0 })
  );
  slab.position.z = -0.05;
  plateGroup.add(slab);
  const grid = new THREE.GridHelper(s, Math.round(s / 10), sceneTheme().gridCenter, sceneTheme().grid);
  grid.rotation.x = Math.PI / 2;
  grid.position.z = 0.0;
  grid.material.transparent = true;
  grid.material.opacity = 0.9;
  plateGroup.add(grid);
  const h = s / 2;
  const border = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-h, -h, 0.02), new THREE.Vector3(h, -h, 0.02),
      new THREE.Vector3(h, h, 0.02), new THREE.Vector3(-h, h, 0.02),
    ]),
    new THREE.LineBasicMaterial({ color: sceneTheme().border })
  );
  plateGroup.add(border);
  // little axes marker at the plate centre
  const axes = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0.03), new THREE.Vector3(12, 0, 0.03),
      new THREE.Vector3(0, 0, 0.03), new THREE.Vector3(0, 12, 0.03),
    ]),
    new THREE.LineBasicMaterial({ color: sceneTheme().axes })
  );
  plateGroup.add(axes);
  scene.add(plateGroup);
  render();
}

// ---------------------------------------------------------------------------------------------
// Object views (what you see for each object)
// ---------------------------------------------------------------------------------------------
const EDGE_NORMAL = new THREE.LineBasicMaterial({ color: 0x18222f, transparent: true, opacity: 0.45 });
const EDGE_HOLE = new THREE.LineBasicMaterial({ color: 0x5b6b80, transparent: true, opacity: 0.8 });
const EDGE_SEL = new THREE.LineBasicMaterial({ color: 0x1f5fe0 });

function geomKey(o) {
  return [o.type, o.size.join(','), o.radius, o.wall, o.points, o.text, o.font, o.fontSize, o.meshKey].join('|');
}

function makeGeometry(buffers) {
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(buffers.positions, 3));
  g.setIndex(new THREE.BufferAttribute(buffers.indices, 1));
  const creased = toCreasedNormals(g, rad(35));
  g.dispose();
  return creased;
}

function localGeometry(o) {
  const m = buildLocal(M, o, getRings);
  const b = toBuffers(m);
  m.delete();
  return makeGeometry(b);
}

function styleMaterial(o, mat) {
  if (o.mode === 'hole') {
    mat.color.set(HOLE_COLOR);
    mat.transparent = true;
    mat.opacity = 0.4;
    mat.depthWrite = false;
  } else {
    mat.color.set(o.color);
    mat.transparent = false;
    mat.opacity = 1;
    mat.depthWrite = true;
  }
  mat.needsUpdate = true;
}

function setEdges(mesh, geometry, material) {
  if (mesh.userData.edges) {
    mesh.remove(mesh.userData.edges);
    mesh.userData.edges.geometry.dispose();
  }
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), material);
  e.raycast = () => {};
  mesh.add(e);
  mesh.userData.edges = e;
  return e;
}

function syncView(o) {
  let v = views.get(o.id);
  if (!v) {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.02 });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    mesh.rotation.order = 'ZYX'; // matches the order the exporter uses
    mesh.userData.id = o.id;
    scene.add(mesh);
    v = { mesh, key: null, cut: null };
    views.set(o.id, v);
  }
  const key = geomKey(o);
  if (v.key !== key) {
    v.mesh.geometry.dispose();
    v.mesh.geometry = localGeometry(o);
    v.key = key;
    setEdges(v.mesh, v.mesh.geometry, edgeMaterialFor(o));
  }
  v.mesh.position.set(o.pos[0], o.pos[1], o.pos[2]);
  v.mesh.rotation.set(rad(o.rot[0]), rad(o.rot[1]), rad(o.rot[2]));
  styleMaterial(o, v.mesh.material);
  applyObjectSelectionStyle(o);
}

function edgeMaterialFor(o) {
  return selection.has(o.id) ? EDGE_SEL : o.mode === 'hole' ? EDGE_HOLE : EDGE_NORMAL;
}

function applyObjectSelectionStyle(o) {
  const v = views.get(o.id);
  if (!v) return;
  const sel = selection.has(o.id);
  v.mesh.material.emissive.set(sel ? 0x1e4fb8 : 0x000000);
  v.mesh.material.emissiveIntensity = sel ? 0.3 : 0;
  const em = edgeMaterialFor(o);
  if (v.mesh.userData.edges) v.mesh.userData.edges.material = em;
  if (v.cut && v.cut.userData.edges) v.cut.userData.edges.material = em;
}

function removeView(id) {
  const v = views.get(id);
  if (!v) return;
  if (tc.object === v.mesh) tc.detach();
  scene.remove(v.mesh);
  v.mesh.geometry.dispose();
  v.mesh.material.dispose();
  if (v.cut) {
    scene.remove(v.cut);
    v.cut.geometry.dispose();
  }
  views.delete(id);
}

// Holes cut away whatever they overlap, live, so you can see the result while you design.
let cutScheduled = false;
function scheduleCuts() {
  if (cutScheduled) return;
  cutScheduled = true;
  requestAnimationFrame(() => {
    cutScheduled = false;
    updateCuts();
  });
}

function updateCuts() {
  if (!M) return;
  for (const v of views.values()) {
    if (v.cut) {
      scene.remove(v.cut);
      v.cut.geometry.dispose();
      v.cut = null;
    }
    v.mesh.visible = true;
  }
  const holes = state.objects.filter((o) => o.mode === 'hole');
  const solids = state.objects.filter((o) => o.mode !== 'hole');
  if (holes.length && solids.length) {
    const parts = holes.map((h) => buildWorld(M, h, getRings));
    const hm = parts.length === 1 ? parts[0] : M.Manifold.union(parts);
    if (parts.length > 1) parts.forEach((p) => p.delete());
    for (const o of solids) {
      const w = buildWorld(M, o, getRings);
      const c = w.subtract(hm);
      const wv = w.volume();
      if (Math.abs(c.volume() - wv) > 1e-4 * Math.max(1, wv)) {
        const v = views.get(o.id);
        v.mesh.visible = false;
        if (!c.isEmpty()) {
          const geo = makeGeometry(toBuffers(c));
          const cut = new THREE.Mesh(geo, v.mesh.material);
          cut.raycast = () => {};
          setEdges(cut, geo, edgeMaterialFor(o));
          scene.add(cut);
          v.cut = cut;
        }
      }
      w.delete();
      c.delete();
    }
    hm.delete();
  }
  render();
}

// ---------------------------------------------------------------------------------------------
// History (undo / redo)
// ---------------------------------------------------------------------------------------------
const history = { stack: [], idx: -1 };

function snapshot() {
  return JSON.stringify(
    {
      name: state.name, objects: state.objects, nextId: state.nextId, nextMesh: state.nextMesh,
      counters: state.counters, plate: state.plate,
    },
    dropMesh
  );
}

function commit() {
  const s = snapshot();
  if (history.stack[history.idx] === s) return;
  history.stack.length = history.idx + 1;
  history.stack.push(s);
  if (history.stack.length > 80) history.stack.shift();
  history.idx = history.stack.length - 1;
  updateUndoButtons();
}

function updateUndoButtons() {
  $('btn-undo').disabled = history.idx <= 0;
  $('btn-redo').disabled = history.idx >= history.stack.length - 1;
}

function undo() {
  if (history.idx <= 0) return;
  history.idx--;
  restore(history.stack[history.idx]);
}
function redo() {
  if (history.idx >= history.stack.length - 1) return;
  history.idx++;
  restore(history.stack[history.idx]);
}

function restore(json) {
  const d = JSON.parse(json);
  applyData(d, true);
  updateUndoButtons();
}

function applyData(d, keepSelection) {
  const keep = keepSelection ? new Set(selection) : new Set();
  for (const id of [...views.keys()]) removeView(id);
  selection.clear();
  state.name = d.name || 'My design';
  state.objects = d.objects.filter((o) => {
    if (o.type !== 'mesh') return true;
    o.mesh = meshStore.get(o.meshKey);
    return !!o.mesh;
  });
  state.nextId = d.nextId;
  state.nextMesh = d.nextMesh || 1;
  state.counters = d.counters || {};
  if (d.plate && d.plate !== state.plate) {
    state.plate = d.plate;
    buildPlate();
  }
  $('plate').value = String(state.plate);
  $('project-name').value = state.name;
  for (const o of state.objects) {
    syncView(o);
    if (keep.has(o.id)) selection.add(o.id);
  }
  onSelectionChanged();
  scheduleCuts();
}

// ---------------------------------------------------------------------------------------------
// Editing actions
// ---------------------------------------------------------------------------------------------
function touch(o) {
  syncView(o);
  scheduleCuts();
  updateStatus();
  syncInspectorValues();
  render();
}

function worldBox(o) {
  const v = views.get(o.id);
  v.mesh.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(v.mesh, true);
}

function findFreeSpot(o) {
  const own = worldBox(o);
  const w = own.max.x - own.min.x;
  const h = own.max.y - own.min.y;
  const others = state.objects.filter((p) => p !== o).map(worldBox);
  const step = Math.max(w, h) + 10;
  const cands = [[0, 0]];
  for (let ring = 1; ring <= 4; ring++)
    for (let ix = -ring; ix <= ring; ix++)
      for (let iy = -ring; iy <= ring; iy++)
        if (Math.max(Math.abs(ix), Math.abs(iy)) === ring) cands.push([ix * step, iy * step]);
  const half = state.plate / 2;
  for (const [cx, cy] of cands) {
    if (Math.abs(cx) + w / 2 > half || Math.abs(cy) + h / 2 > half) continue;
    const clash = others.some(
      (b) => cx - w / 2 < b.max.x + 2 && cx + w / 2 > b.min.x - 2 && cy - h / 2 < b.max.y + 2 && cy + h / 2 > b.min.y - 2
    );
    if (!clash) return [cx, cy];
  }
  return [0, 0];
}

function normalizeObject(o) {
  const num = (a, d) => (Array.isArray(a) && a.length === 3 && a.every(Number.isFinite) ? a.map(Number) : d);
  const type = o.type;
  const def = SHAPE_DEFAULTS[type] || { size: [20, 20, 20] };
  const out = {
    id: Number.isFinite(o.id) ? o.id : 0,
    name: String(o.name || def.name || 'Shape').slice(0, 60),
    type,
    mode: o.mode === 'hole' ? 'hole' : 'solid',
    color: /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : COLORS[0],
    pos: num(o.pos, [0, 0, 10]),
    rot: num(o.rot, [0, 0, 0]),
    size: num(o.size, def.size).map((v) => Math.max(0.1, v)),
  };
  if (type === 'roundbox') out.radius = Number.isFinite(o.radius) ? Math.max(0.1, o.radius) : 4;
  if (type === 'ring') out.wall = Number.isFinite(o.wall) ? Math.max(0.1, o.wall) : 3;
  if (type === 'star') out.points = Number.isFinite(o.points) ? Math.min(12, Math.max(3, Math.round(o.points))) : 5;
  if (type === 'text') {
    out.text = String(o.text ?? 'Text').slice(0, 60);
    out.font = FONTS[o.font] ? o.font : 'sans';
    out.fontSize = Number.isFinite(o.fontSize) ? Math.max(1, o.fontSize) : 12;
  }
  if (type === 'mesh') {
    out.mesh = o.mesh;
    out.baseSize = num(o.baseSize, out.size);
    out.meshKey = o.meshKey;
  }
  return out;
}

function addObject(o, { place = true } = {}) {
  o.id = state.nextId++;
  state.objects.push(o);
  syncView(o);
  if (place) {
    const [x, y] = findFreeSpot(o);
    o.pos[0] = x;
    o.pos[1] = y;
    syncView(o);
  }
  return o;
}

function addShape(type) {
  if (!M) return;
  const d = SHAPE_DEFAULTS[type];
  state.counters[type] = (state.counters[type] || 0) + 1;
  const base = {
    name: `${d.name} ${state.counters[type]}`,
    type,
    mode: 'solid',
    color: COLORS[state.objects.length % COLORS.length],
    size: d.size.slice(),
    pos: [0, 0, d.size[2] / 2],
    rot: [0, 0, 0],
  };
  for (const k of ['radius', 'wall', 'points']) if (d[k] !== undefined) base[k] = d[k];
  if (type === 'text') Object.assign(base, { text: d.text, font: d.font, fontSize: d.fontSize });
  const o = addObject(base);
  selection.clear();
  selection.add(o.id);
  onSelectionChanged();
  scheduleCuts();
  commit();
  toast(`Added "${o.name}". Drag it to move it, or use the panel on the right.`);
}

function deleteSelected() {
  if (!selection.size) return;
  for (const id of selection) {
    removeView(id);
    state.objects = state.objects.filter((o) => o.id !== id);
  }
  selection.clear();
  onSelectionChanged();
  scheduleCuts();
  commit();
}

function duplicateSelected() {
  const list = selected();
  if (!list.length) return;
  const copies = [];
  for (const o of list) {
    const c = { ...o, size: o.size.slice(), pos: [o.pos[0] + 10, o.pos[1] + 10, o.pos[2]], rot: o.rot.slice(), name: o.name + ' copy' };
    copies.push(addObject(c, { place: false }));
  }
  selection.clear();
  copies.forEach((c) => selection.add(c.id));
  onSelectionChanged();
  scheduleCuts();
  commit();
}

function dropToPlate() {
  const list = selected();
  if (!list.length) return;
  let minZ = Infinity;
  for (const o of list) minZ = Math.min(minZ, worldBox(o).min.z);
  for (const o of list) {
    o.pos[2] = round3(o.pos[2] - minZ);
    syncView(o);
  }
  afterBulkMove();
}

function centerOnPlate() {
  const list = selected();
  if (!list.length) return;
  const box = new THREE.Box3();
  list.forEach((o) => box.union(worldBox(o)));
  const c = box.getCenter(new THREE.Vector3());
  for (const o of list) {
    o.pos[0] = round3(o.pos[0] - c.x);
    o.pos[1] = round3(o.pos[1] - c.y);
    syncView(o);
  }
  afterBulkMove();
}

function afterBulkMove() {
  scheduleCuts();
  updateStatus();
  syncInspectorValues();
  render();
  commit();
}

function nudge(dx, dy, dz) {
  const list = selected();
  if (!list.length) return;
  for (const o of list) {
    o.pos = [round3(o.pos[0] + dx), round3(o.pos[1] + dy), round3(o.pos[2] + dz)];
    syncView(o);
  }
  scheduleCuts();
  updateStatus();
  syncInspectorValues();
  render();
}

function rotateWorld(o, axis, degrees) {
  const restsOnPlate = Math.abs(worldBox(o).min.z) < 0.01;
  const e = new THREE.Euler(rad(o.rot[0]), rad(o.rot[1]), rad(o.rot[2]), 'ZYX');
  const q = new THREE.Quaternion().setFromEuler(e);
  const axisVec = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
  q.premultiply(new THREE.Quaternion().setFromAxisAngle(axisVec, rad(degrees)));
  e.setFromQuaternion(q, 'ZYX');
  o.rot = [deg(e.x), deg(e.y), deg(e.z)].map((v) => round3(Math.abs(v) < 1e-6 ? 0 : v));
  syncView(o);
  if (restsOnPlate) {
    const z = worldBox(o).min.z;
    o.pos[2] = round3(o.pos[2] - z);
    syncView(o);
  }
  scheduleCuts();
  updateStatus();
  syncInspectorValues();
  render();
  commit();
}

function combineSelected() {
  const list = selected();
  if (list.length < 2) return;
  if (!list.some((o) => o.mode !== 'hole')) {
    toast('Select at least one solid shape to combine.');
    return;
  }
  const res = buildResult(M, list, getRings);
  if (!res || res.isEmpty()) {
    if (res) res.delete();
    toast('The holes removed everything. Nothing left to combine.');
    return;
  }
  const firstSolid = list.find((o) => o.mode !== 'hole');
  const pieces = bakeToObjects(res, { name: 'Combined shape', color: firstSolid.color });
  res.delete();
  for (const id of selection) {
    removeView(id);
    state.objects = state.objects.filter((o) => o.id !== id);
  }
  selection.clear();
  pieces.forEach((p, i) => {
    p.meshKey = state.nextMesh++;
    meshStore.set(p.meshKey, p.mesh);
    if (pieces.length > 1) p.name = `Combined shape ${i + 1}`;
    addObject(p, { place: false });
    selection.add(p.id);
  });
  onSelectionChanged();
  scheduleCuts();
  commit();
  toast('Combined into one piece. Use Undo if you want the parts back.');
}

function applyField(o, k, v) {
  const [a, b] = k.split('.');
  if (a === 'size') {
    const i = Number(b);
    v = Math.max(0.1, v);
    if (state.lockRatio && o.type !== 'text' && o.size[i] > 0) {
      const f = v / o.size[i];
      o.size = o.size.map((s) => Math.max(0.1, round3(s * f)));
    } else {
      o.size[i] = v;
    }
  } else if (a === 'pos' || a === 'rot') {
    o[a][Number(b)] = v;
  } else if (a === 'radius') {
    o.radius = Math.max(0.1, v);
  } else if (a === 'wall') {
    o.wall = Math.max(0.1, v);
  } else if (a === 'points') {
    o.points = Math.min(12, Math.max(3, Math.round(v)));
  } else if (a === 'fontSize') {
    o.fontSize = Math.max(1, v);
  } else if (a === 'text') {
    o.text = String(v).slice(0, 60);
  } else if (a === 'font') {
    o.font = FONTS[v] ? v : 'sans';
  } else if (a === 'name') {
    o.name = String(v).slice(0, 60);
    return; // no geometry change, no redraw needed
  }
  touch(o);
}

function setMode(o, mode) {
  o.mode = mode;
  touch(o);
  renderInspector();
  commit();
}

function setColor(o, color) {
  o.color = color;
  touch(o);
  renderInspector();
  commit();
}

// ---------------------------------------------------------------------------------------------
// Selection & gizmo
// ---------------------------------------------------------------------------------------------
const MODE_TO_GIZMO = { move: 'translate', scale: 'scale', rotate: 'rotate' };

function onSelectionChanged() {
  for (const o of state.objects) applyObjectSelectionStyle(o);
  const o = single();
  group = null;
  if (o && views.get(o.id)) {
    tc.attach(views.get(o.id).mesh);
    tc.setMode(MODE_TO_GIZMO[state.mode]);
  } else if (selection.size > 1) {
    refreshGroupPivot();
    tc.attach(pivot);
    tc.setMode(MODE_TO_GIZMO[state.mode]);
  } else {
    tc.detach();
  }
  applySnap();
  renderInspector();
  updateStatus();
  render();
}

function applySnap() {
  tc.setTranslationSnap(state.snap || null);
  tc.setRotationSnap(rad(15));
  tc.setScaleSnap(null);
}

function setToolMode(mode) {
  state.mode = mode;
  document.querySelectorAll('#mode-bar button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  if (tc.object) tc.setMode(MODE_TO_GIZMO[mode]);
  updateStatus();
  render();
}

tc.addEventListener('dragging-changed', (e) => {
  orbit.enabled = !e.value;
  if (!e.value) onGizmoEnd();
});
function refreshGroupPivot() {
  const list = selected().filter((o) => views.get(o.id));
  if (list.length < 2) {
    group = null;
    return;
  }
  const box = new THREE.Box3();
  list.forEach((o) => box.union(worldBox(o)));
  const c = box.getCenter(new THREE.Vector3());
  pivot.position.copy(c);
  pivot.quaternion.identity();
  pivot.scale.set(1, 1, 1);
  pivot.updateMatrixWorld(true);
  group = {
    center: c,
    items: list.map((o) => ({ id: o.id, pos: o.pos.slice(), rot: o.rot.slice(), size: o.size.slice(), fontSize: o.fontSize })),
  };
}

function applyGroupTransform() {
  const c = group.center;
  const q = pivot.quaternion;
  const s = pivot.scale;
  const sc = [Math.max(0.01, Math.abs(s.x)), Math.max(0.01, Math.abs(s.y)), Math.max(0.01, Math.abs(s.z))];
  for (const it of group.items) {
    const o = byId(it.id);
    if (!o) continue;
    const e0 = new THREE.Euler(rad(it.rot[0]), rad(it.rot[1]), rad(it.rot[2]), 'ZYX');
    const start = new THREE.Vector3(...it.pos);
    if (tc.mode === 'translate') {
      const d = pivot.position.clone().sub(c);
      o.pos = start.add(d).toArray().map(round3);
    } else if (tc.mode === 'rotate') {
      const np = c.clone().add(start.sub(c).applyQuaternion(q));
      o.pos = np.toArray().map(round3);
      const q1 = q.clone().multiply(new THREE.Quaternion().setFromEuler(e0));
      const e = new THREE.Euler().setFromQuaternion(q1, 'ZYX');
      o.rot = [deg(e.x), deg(e.y), deg(e.z)].map((v) => round3(Math.abs(v) < 1e-6 ? 0 : v));
    } else {
      const np = c.clone().add(start.sub(c).multiply(new THREE.Vector3(sc[0], sc[1], sc[2])));
      o.pos = np.toArray().map(round3);
      // match each of the shape's own axes to the nearest world axis (exact for turns of 90 degrees)
      const el = new THREE.Matrix4().makeRotationFromEuler(e0).elements;
      const f = [0, 1, 2].map((j) => {
        let best = 0;
        for (let i = 1; i < 3; i++) if (Math.abs(el[j * 4 + i]) > Math.abs(el[j * 4 + best])) best = i;
        return sc[best];
      });
      if (o.type === 'text') {
        o.fontSize = Math.max(1, round3(it.fontSize * ((f[0] + f[1]) / 2)));
        o.size[2] = Math.max(0.1, round3(it.size[2] * f[2]));
      } else {
        o.size = it.size.map((v, j) => Math.max(0.1, round3(v * f[j])));
      }
    }
    syncView(o);
  }
  scheduleCuts();
  updateStatus();
  render();
}

tc.addEventListener('objectChange', () => {
  if (group) {
    applyGroupTransform();
    return;
  }
  const o = single();
  if (!o) return;
  const mesh = views.get(o.id).mesh;
  if (tc.mode === 'translate') {
    o.pos = [round3(mesh.position.x), round3(mesh.position.y), round3(mesh.position.z)];
  } else if (tc.mode === 'rotate') {
    o.rot = [round3(deg(mesh.rotation.x)), round3(deg(mesh.rotation.y)), round3(deg(mesh.rotation.z))];
  }
  scheduleCuts();
  updateStatus();
  syncInspectorValues();
});

function onGizmoEnd() {
  if (group) {
    commit();
    refreshGroupPivot();
    render();
    return;
  }
  const o = single();
  if (!o) return;
  const mesh = views.get(o.id).mesh;
  if (tc.mode === 'scale') {
    const s = mesh.scale;
    if (o.type === 'text') {
      o.fontSize = Math.max(1, round3(o.fontSize * ((Math.abs(s.x) + Math.abs(s.y)) / 2)));
      o.size[2] = Math.max(0.1, round3(o.size[2] * Math.abs(s.z)));
    } else {
      o.size = o.size.map((v, i) => Math.max(0.1, round3(v * Math.abs([s.x, s.y, s.z][i]))));
    }
    mesh.scale.set(1, 1, 1);
    o.pos = [round3(mesh.position.x), round3(mesh.position.y), round3(mesh.position.z)];
    touch(o);
  }
  commit();
}

// Picking and dragging shapes directly with the mouse
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function setRay(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
}
function pickId(e) {
  setRay(e);
  const meshes = [...views.values()].map((v) => v.mesh);
  const hit = raycaster.intersectObjects(meshes, false)[0];
  return hit ? hit.object.userData.id : null;
}

let drag = null;
let downPoint = null;
canvas.addEventListener(
  'pointerdown',
  (e) => {
    if (e.button !== 0) return;
    // Let the gizmo handle its own coloured handles. The little centre handle of the Move gizmo sits on top
    // of the shape itself, so there we treat the press as "grab the shape" instead.
    if (tc.axis && !(state.mode === 'move' && tc.axis === 'XYZ')) return;
    downPoint = { x: e.clientX, y: e.clientY, id: pickId(e), additive: e.shiftKey || e.ctrlKey || e.metaKey };
    const id = downPoint.id;
    if (id == null) return;
    const additive = downPoint.additive;
    if (additive) {
      if (selection.has(id)) selection.delete(id);
      else selection.add(id);
      onSelectionChanged();
      downPoint.handled = true;
      return;
    }
    if (!selection.has(id)) {
      selection.clear();
      selection.add(id);
      onSelectionChanged();
    }
    if (state.mode === 'move') {
      const o = byId(id);
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -o.pos[2]);
      const p = new THREE.Vector3();
      if (raycaster.ray.intersectPlane(plane, p)) {
        drag = {
          plane, start: p.clone(), moved: false, sx: e.clientX, sy: e.clientY,
          origins: new Map(selected().map((s) => [s.id, s.pos.slice()])),
        };
        orbit.enabled = false;
        canvas.setPointerCapture(e.pointerId);
        e.stopImmediatePropagation(); // keep the gizmo and the camera out of this drag
      }
    }
  },
  true
);

canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
  setRay(e);
  const p = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(drag.plane, p)) return;
  drag.moved = true;
  const snap = state.snap || 0;
  const q = (v) => (snap ? Math.round(v / snap) * snap : v);
  const lead = byId([...drag.origins.keys()][0]);
  const leadOrigin = drag.origins.get(lead.id);
  // snap the dragged group by how far the first shape moved, so everything stays in formation
  const dx = q(leadOrigin[0] + (p.x - drag.start.x)) - leadOrigin[0];
  const dy = q(leadOrigin[1] + (p.y - drag.start.y)) - leadOrigin[1];
  for (const [id, origin] of drag.origins) {
    const o = byId(id);
    o.pos = [round3(origin[0] + dx), round3(origin[1] + dy), origin[2]];
    syncView(o);
  }
  scheduleCuts();
  updateStatus();
  syncInspectorValues();
  render();
});

function endPointer(e) {
  if (drag) {
    const moved = drag.moved;
    drag = null;
    orbit.enabled = true;
    if (moved) commit();
  }
  if (downPoint && downPoint.id == null && !downPoint.additive) {
    // a click (not a drag) on empty space deselects
    if (Math.hypot(e.clientX - downPoint.x, e.clientY - downPoint.y) < 4 && selection.size) {
      selection.clear();
      onSelectionChanged();
    }
  }
  downPoint = null;
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

// ---------------------------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------------------------
function setCameraView(name) {
  const s = state.plate;
  let dir;
  let target = new THREE.Vector3(0, 0, 10);
  let dist = s * 1.9;
  if (name === 'top') dir = new THREE.Vector3(0, -0.001, 1);
  else if (name === 'front') dir = new THREE.Vector3(0, -1, 0.12);
  else dir = new THREE.Vector3(0.55, -0.8, 0.62);
  if (name === 'top') dist = s * 1.5;
  camera.position.copy(target).addScaledVector(dir.normalize(), dist);
  orbit.target.copy(target);
  orbit.update();
  render();
}

function fitView() {
  const list = selection.size ? selected() : state.objects;
  if (!list.length) return setCameraView('home');
  const box = new THREE.Box3();
  list.forEach((o) => box.union(worldBox(o)));
  const c = box.getCenter(new THREE.Vector3());
  const r = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 8);
  const dist = Math.min(Math.max((r / Math.sin(rad(camera.fov / 2))) * 1.15, 40), 1200);
  const dir = camera.position.clone().sub(orbit.target).normalize();
  camera.position.copy(c).addScaledVector(dir, dist);
  orbit.target.copy(c);
  orbit.update();
  render();
}

// ---------------------------------------------------------------------------------------------
// Side panels
// ---------------------------------------------------------------------------------------------
function numField(label, key, value, { step = 1, min } = {}) {
  return `<div class="field"><label>${label}</label><input type="number" data-k="${key}" step="${step}" ${min !== undefined ? `min="${min}"` : ''} value="${round3(value)}"></div>`;
}

function renderInspector() {
  const body = $('inspector-body');
  const list = selected();
  if (!list.length) {
    body.innerHTML = `<div class="empty-inspector">
      <p><b>Nothing selected.</b></p>
      <p>Click a shape in the 3D view to change its size, colour or position.</p>
      <p><b>Tip:</b> turn a shape into a <i>Hole</i> to cut it out of other shapes.</p>
      <p>Select everything with <kbd>Ctrl</kbd>+<kbd>A</kbd>.</p></div>`;
    return;
  }
  if (list.length > 1) {
    const hasSolid = list.some((o) => o.mode !== 'hole');
    body.innerHTML = `
      <div class="section"><div class="title">${list.length} shapes selected</div>
        <p class="help-line" style="margin-top:0">Drag any of them to move the whole group.</p>
        <div class="btn-row">
          <button class="primary" data-act="combine" ${hasSolid ? '' : 'disabled'} title="Merge into one solid piece. Holes cut away the solids they overlap.">Combine</button>
          <button data-act="duplicate">Duplicate</button>
          <button data-act="drop">Drop to plate</button>
          <button data-act="center">Center on plate</button>
          <button class="danger" data-act="delete" style="grid-column:1/-1">Delete</button>
        </div>
        <p class="help-line">Combine turns the shapes into one piece (holes cut away what they overlap). Handy before you export, or to resize a finished part as one.</p>
      </div>`;
    return;
  }
  const o = list[0];
  const isHole = o.mode === 'hole';
  const swatches = COLORS.map(
    (c) => `<button class="swatch ${o.color.toLowerCase() === c ? 'active' : ''}" data-color="${c}" style="background:${c}" title="${c}" ${isHole ? 'disabled' : ''}></button>`
  ).join('');
  let sizeHtml = '';
  if (o.type === 'text') {
    sizeHtml = `
      <div class="field wide"><label>Text</label><input type="text" data-k="text" maxlength="60" value="${esc(o.text)}"></div>
      <div class="field"><label>Font</label><select data-k="font">${Object.entries(FONTS)
        .map(([k, f]) => `<option value="${k}" ${o.font === k ? 'selected' : ''}>${f.label}</option>`)
        .join('')}</select></div>
      ${numField('Letter size (mm)', 'fontSize', o.fontSize, { min: 1 })}
      ${numField('Thickness (mm)', 'size.2', o.size[2], { step: 0.5, min: 0.1 })}`;
  } else {
    sizeHtml = `
      ${numField('Width (X)', 'size.0', o.size[0], { step: 1, min: 0.1 })}
      ${numField('Depth (Y)', 'size.1', o.size[1], { step: 1, min: 0.1 })}
      ${numField('Height (Z)', 'size.2', o.size[2], { step: 1, min: 0.1 })}
      <label class="check"><input type="checkbox" id="lock-ratio" ${state.lockRatio ? 'checked' : ''}> Keep proportions</label>
      ${o.type === 'roundbox' ? numField('Corner roundness', 'radius', o.radius ?? 4, { step: 1, min: 0.1 }) : ''}
      ${o.type === 'ring' ? numField('Wall thickness', 'wall', o.wall ?? 3, { step: 0.5, min: 0.1 }) : ''}
      ${o.type === 'star' ? numField('Points', 'points', o.points ?? 5, { step: 1, min: 3 }) : ''}`;
  }
  body.innerHTML = `
    <input class="name-input" data-k="name" value="${esc(o.name)}" spellcheck="false" aria-label="Shape name">
    <div class="section">
      <div class="seg">
        <button data-mode-set="solid" class="${isHole ? '' : 'active'}" title="A normal piece of your model">Solid</button>
        <button data-mode-set="hole" class="hole ${isHole ? 'active' : ''}" title="Carves away every solid it overlaps">Hole</button>
      </div>
      <div class="help-line">${isHole ? 'This shape is invisible in the final print: it cuts away anything it overlaps.' : 'Switch to <b>Hole</b> to use this shape as a cutter.'}</div>
    </div>
    ${isHole ? '' : `<div class="section"><div class="title">Colour</div><div class="swatches">${swatches}</div></div>`}
    <div class="section"><div class="title">Size</div>${sizeHtml}</div>
    <div class="section">
      <div class="title">Turn it</div>
      <div class="btn-row three">
        <button data-rot="z" title="Spin 90° around the vertical axis">Spin 90°</button>
        <button data-rot="x" title="Tip forward 90°">Tip fwd</button>
        <button data-rot="y" title="Tip sideways 90°">Tip side</button>
      </div>
    </div>
    <details>
      <summary>Exact position &amp; rotation</summary>
      ${numField('Left / right (X)', 'pos.0', o.pos[0], { step: 1 })}
      ${numField('Front / back (Y)', 'pos.1', o.pos[1], { step: 1 })}
      ${numField('Up (Z, centre)', 'pos.2', o.pos[2], { step: 1 })}
      ${numField('Rotate X °', 'rot.0', o.rot[0], { step: 5 })}
      ${numField('Rotate Y °', 'rot.1', o.rot[1], { step: 5 })}
      ${numField('Rotate Z °', 'rot.2', o.rot[2], { step: 5 })}
    </details>
    <div class="section">
      <div class="btn-row">
        <button data-act="drop" title="Lower or raise it so its bottom sits exactly on the plate">Drop to plate</button>
        <button data-act="center" title="Move to the middle of the plate">Center on plate</button>
        <button data-act="duplicate">Duplicate</button>
        <button class="danger" data-act="delete">Delete</button>
      </div>
    </div>`;
}

function syncInspectorValues() {
  const o = single();
  if (!o) return;
  document.querySelectorAll('#inspector-body input[data-k], #inspector-body select[data-k]').forEach((el) => {
    if (el === document.activeElement) return;
    const k = el.dataset.k;
    const [a, b] = k.split('.');
    const v = b === undefined ? o[a] : o[a][Number(b)];
    if (v === undefined) return;
    el.value = typeof v === 'number' ? String(round3(v)) : v;
  });
}

$('inspector-body').addEventListener('input', (e) => {
  const el = e.target;
  const k = el.dataset && el.dataset.k;
  const o = single();
  if (!k || !o) return;
  let v = el.value;
  if (el.type === 'number') {
    v = parseFloat(v);
    if (!Number.isFinite(v)) return;
  }
  applyField(o, k, v);
});
$('inspector-body').addEventListener('change', (e) => {
  if (e.target.id === 'lock-ratio') {
    state.lockRatio = e.target.checked;
    return;
  }
  commit();
});
$('inspector-body').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  const o = single();
  if (btn.dataset.act === 'combine') combineSelected();
  else if (btn.dataset.act === 'duplicate') duplicateSelected();
  else if (btn.dataset.act === 'delete') deleteSelected();
  else if (btn.dataset.act === 'drop') dropToPlate();
  else if (btn.dataset.act === 'center') centerOnPlate();
  else if (btn.dataset.modeSet && o) setMode(o, btn.dataset.modeSet);
  else if (btn.dataset.color && o) setColor(o, btn.dataset.color);
  else if (btn.dataset.rot && o) rotateWorld(o, btn.dataset.rot, 90);
});

// Left panel
function buildLeftPanel() {
  $('shape-grid').innerHTML = SHAPE_ORDER.map(
    (t) => `<button class="shape-tile" data-shape="${t}" title="Add a ${SHAPE_LABELS[t].toLowerCase()}">${svg(t)}<span>${SHAPE_LABELS[t]}</span></button>`
  ).join('');
  $('shape-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-shape]');
    if (b) addShape(b.dataset.shape);
  });
  $('template-list').innerHTML = TEMPLATES.map(
    (t) => `<button class="template-btn" data-template="${t.id}">${esc(t.title)}<small>${esc(t.blurb)}</small></button>`
  ).join('');
  $('template-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-template]');
    if (b) loadTemplate(b.dataset.template);
  });
}

function loadTemplate(id) {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return;
  if (state.objects.length && !window.confirm('Replace your current design with this example? Unsaved changes will be lost.')) return;
  newDesign(false);
  state.name = t.name;
  $('project-name').value = t.name;
  for (const raw of t.objects) addObject(normalizeObject({ ...raw, id: 0 }), { place: false });
  selection.clear();
  onSelectionChanged();
  scheduleCuts();
  commit();
  requestAnimationFrame(fitView);
  toast(`Loaded "${t.title}". Click any part to change it.`);
}

function newDesign(askFirst = true) {
  if (askFirst && state.objects.length && !window.confirm('Start a new design? Unsaved changes will be lost.')) return;
  for (const id of [...views.keys()]) removeView(id);
  selection.clear();
  state.objects = [];
  state.nextId = 1;
  state.nextMesh = 1;
  state.counters = {};
  meshStore.clear();
  state.name = 'My design';
  $('project-name').value = state.name;
  onSelectionChanged();
  scheduleCuts();
  if (askFirst) {
    history.stack = [];
    history.idx = -1;
    commit();
  } else {
    history.stack = [];
    history.idx = -1;
  }
}

// ---------------------------------------------------------------------------------------------
// Status bar, hints, toast
// ---------------------------------------------------------------------------------------------
function updateStatus() {
  if (group && !tc.dragging) refreshGroupPivot();
  const solids = state.objects.filter((o) => o.mode !== 'hole' && views.get(o.id));
  $('empty-hint').style.display = state.objects.length ? 'none' : '';

  let hint;
  if (!selection.size) hint = 'Click a shape to select it. Drag empty space to look around · scroll to zoom · right-drag to slide the view.';
  else if (selection.size > 1) hint = 'Several shapes selected: drag to move them together. Combine merges them into one piece.';
  else if (state.mode === 'move') hint = 'Drag the shape to move it · arrow keys nudge it · Shift+click adds more shapes to the selection.';
  else if (state.mode === 'scale') hint = 'Drag the coloured handles to resize, or type exact sizes in the panel on the right.';
  else hint = 'Drag a ring to rotate it (snaps every 15°), or use the Turn buttons on the right.';
  $('hint').textContent = hint;

  const info = $('model-info');
  if (!solids.length) {
    info.innerHTML = state.objects.length ? '<span class="pill warn">Add at least one solid shape to print</span>' : '';
    return;
  }
  const box = new THREE.Box3();
  solids.forEach((o) => box.union(worldBox(o)));
  const sz = box.getSize(new THREE.Vector3());
  const half = state.plate / 2 + 0.01;
  let pill;
  if (box.min.x < -half || box.max.x > half || box.min.y < -half || box.max.y > half) {
    pill = '<span class="pill warn">⚠ Sticks out past the printer bed</span>';
  } else if (box.min.z < -0.05) {
    pill = '<span class="pill warn">⚠ Goes below the plate. Use "Drop to plate"</span>';
  } else if (box.min.z > 0.05) {
    pill = '<span class="pill warn">⚠ Floating above the plate. Use "Drop to plate"</span>';
  } else {
    pill = '<span class="pill ok">✓ Sits on the plate</span>';
  }
  info.innerHTML = `<span>Size: ${round3(sz.x).toFixed(1)} × ${round3(sz.y).toFixed(1)} × ${round3(sz.z).toFixed(1)} mm</span>${pill}`;
}

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3600);
}

// ---------------------------------------------------------------------------------------------
// Save, open, export
// ---------------------------------------------------------------------------------------------
const safeName = () => (state.name || 'design').replace(/[^\w\- ]+/g, '').trim() || 'design';

async function saveFile(defaultName, filters, data, mime) {
  if (window.native) {
    const p = await window.native.saveFile(defaultName, filters, data);
    return !!p;
  }
  const blob = new Blob([data], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = defaultName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}

async function saveProject() {
  const meshes = {};
  for (const o of state.objects) {
    const m = o.type === 'mesh' && meshStore.get(o.meshKey);
    if (m && !meshes[o.meshKey]) meshes[o.meshKey] = { v: toB64(m.v), t: toB64(m.t) };
  }
  const data = JSON.stringify(
    {
      app: 'novelty-editor', version: 2, name: state.name, plate: state.plate, objects: state.objects, meshes,
      nextId: state.nextId, nextMesh: state.nextMesh, counters: state.counters,
    },
    dropMesh
  );
  if (await saveFile(`${safeName()}.novelty`, [{ name: 'Novelty design', extensions: ['novelty'] }], data, 'application/json'))
    toast('Design saved.');
}

async function pickFile(filters) {
  if (window.native) {
    const r = await window.native.openFile(filters);
    return r ? { name: r.path.split(/[\\/]/).pop(), bytes: new Uint8Array(r.data) } : null;
  }
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = filters.flatMap((f) => f.extensions).map((e) => '.' + e).join(',');
    inp.onchange = async () => {
      const f = inp.files[0];
      resolve(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
    };
    inp.click();
  });
}
const PROJECT_FILTER = { name: 'Novelty design', extensions: ['novelty'] };
const MODEL_FILTER = { name: '3D models (STL, OBJ, 3MF)', extensions: ['stl', 'obj', '3mf'] };

async function openProject() {
  const f = await pickFile([PROJECT_FILTER, MODEL_FILTER]);
  if (f) handleFile(f.name, f.bytes);
}
async function importModel() {
  const f = await pickFile([MODEL_FILTER]);
  if (f) handleFile(f.name, f.bytes);
}

function handleFile(name, bytes) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'novelty' || ext === 'json') {
    if (state.objects.length && !window.confirm('Open this design and replace your current one? Unsaved changes will be lost.')) return;
    loadProjectText(new TextDecoder().decode(bytes));
  } else {
    importModelFile(name, bytes);
  }
}

async function importModelFile(name, bytes) {
  if (!M) return;
  try {
    toast(`Reading ${name}…`);
    await new Promise((r) => setTimeout(r, 30)); // let the message appear before the heavy work
    const { positions, warnings } = parseModelFile(name, bytes);
    const m = soupToManifold(M, positions);
    const label = name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Imported model';
    const pieces = bakeToObjects(m, { name: label, color: COLORS[state.objects.length % COLORS.length] });
    m.delete();
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const p of pieces)
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i], p.pos[i] - p.size[i] / 2);
        max[i] = Math.max(max[i], p.pos[i] + p.size[i] / 2);
      }
    const dx = -(min[0] + max[0]) / 2;
    const dy = -(min[1] + max[1]) / 2;
    const dz = -min[2]; // sit on the plate
    selection.clear();
    pieces.forEach((p, i) => {
      p.pos = [p.pos[0] + dx, p.pos[1] + dy, p.pos[2] + dz].map(round3);
      p.meshKey = state.nextMesh++;
      meshStore.set(p.meshKey, p.mesh);
      if (pieces.length > 1) p.name = `${label} ${i + 1}`;
      addObject(p, { place: false });
      selection.add(p.id);
    });
    onSelectionChanged();
    scheduleCuts();
    commit();
    fitView();
    const size = [0, 1, 2].map((i) => max[i] - min[i]);
    let msg = `Imported "${label}": ${size.map((v) => v.toFixed(1)).join(' × ')} mm.`;
    if (Math.max(size[0], size[1]) > state.plate) msg += ' That is bigger than your printer bed. Use Resize or the size boxes.';
    else if (Math.max(...size) < 5) msg += ' That is tiny. If it should be bigger, its file may use metres or inches.';
    if (warnings[0]) msg += ' ' + warnings[0];
    toast(msg);
  } catch (err) {
    window.alert(err.message || String(err));
  }
}

function loadProjectText(text) {
  try {
    const d = JSON.parse(text);
    if (d.app !== 'novelty-editor' || !Array.isArray(d.objects)) throw new Error('not a Novelty Editor file');
    const store = new Map();
    for (const [k, m] of Object.entries(d.meshes || {})) store.set(Number(k), { v: fromB64(m.v, Float32Array), t: fromB64(m.t, Uint32Array) });
    const allowed = new Set([...SHAPE_ORDER, 'mesh']);
    const objects = [];
    let maxId = 0;
    for (const raw of d.objects) {
      if (!raw || !allowed.has(raw.type)) continue;
      if (raw.type === 'mesh' && !store.has(raw.meshKey)) continue;
      const o = normalizeObject(raw);
      if (o.type === 'mesh') o.mesh = store.get(raw.meshKey);
      o.id = Number.isFinite(raw.id) ? raw.id : maxId + 1;
      maxId = Math.max(maxId, o.id);
      objects.push(o);
    }
    const plate = PLATES.some((p) => p.size === d.plate) ? d.plate : state.plate;
    meshStore.clear();
    for (const [k, v] of store) meshStore.set(k, v);
    const maxKey = Math.max(0, ...store.keys());
    applyData({ name: d.name, objects, nextId: Math.max(maxId + 1, d.nextId || 0), nextMesh: Math.max(maxKey + 1, d.nextMesh || 1), counters: d.counters, plate }, false);
    history.stack = [];
    history.idx = -1;
    commit();
    requestAnimationFrame(fitView);
    toast(`Opened "${state.name}".`);
  } catch (err) {
    window.alert('Sorry, that file could not be opened. It does not look like a Novelty Editor design.');
  }
}

const EXPORT_FORMATS = {
  '3mf': { ext: '3mf', label: '3MF', mime: 'model/3mf', forPrinting: true },
  stl: { ext: 'stl', label: 'STL', mime: 'model/stl', forPrinting: true },
  obj: { ext: 'obj', label: 'OBJ', mime: 'text/plain', forPrinting: false },
  glb: { ext: 'glb', label: 'GLB', mime: 'model/gltf-binary', forPrinting: false },
};

async function exportAs(format) {
  if (!M) return;
  const fmt = EXPORT_FORMATS[format];
  if (!fmt) return;
  let bytes;
  if (format === 'glb') {
    const parts = buildColoredParts(M, state.objects, getRings);
    if (!parts.length) {
      toast('Nothing to export yet. Add at least one solid shape first.');
      return;
    }
    bytes = writeGLB(parts.map((p) => ({ name: p.name, color: p.color, ...toBuffers(p.manifold) })), state.name);
    parts.forEach((p) => p.manifold.delete());
  } else {
    const res = buildResult(M, state.objects, getRings);
    if (!res || res.isEmpty()) {
      if (res) res.delete();
      toast('Nothing to export yet. Add at least one solid shape first.');
      return;
    }
    if (fmt.forPrinting) {
      // Check each separate piece the way a slicer would.
      const parts = res.decompose();
      const half = state.plate / 2 + 0.01;
      let floating = 0;
      let outside = 0;
      for (const p of parts) {
        const b = p.boundingBox();
        if (b.min[2] > 0.05) floating++;
        if (b.min[0] < -half || b.max[0] > half || b.min[1] < -half || b.max[1] > half) outside++;
        p.delete();
      }
      const problems = [];
      if (floating) problems.push(`${floating} piece${floating > 1 ? 's are' : ' is'} floating above the plate, so ${floating > 1 ? 'they' : 'it'} would print in mid-air`);
      if (outside) problems.push(`${outside} piece${outside > 1 ? 's stick' : ' sticks'} out past the printer bed`);
      if (problems.length && !window.confirm(`Heads up: ${problems.join(' and ')}.\n\nExport anyway?`)) {
        res.delete();
        return;
      }
    }
    if (format === 'stl') bytes = toSTL(res, state.name);
    else if (format === '3mf') bytes = write3MF(toBuffers(res), state.name);
    else bytes = writeOBJ(toBuffers(res), state.name);
    res.delete();
  }
  const ok = await saveFile(`${safeName()}.${fmt.ext}`, [{ name: `${fmt.label} model`, extensions: [fmt.ext] }], bytes, fmt.mime);
  if (ok) {
    toast(
      fmt.forPrinting
        ? `Exported. Open the .${fmt.ext} file in your slicer (Cura, PrusaSlicer, Bambu Studio...).`
        : `Exported .${fmt.ext} file.`
    );
  }
}
const exportSTL = () => exportAs('stl');

// ---------------------------------------------------------------------------------------------
// Wiring: buttons, keyboard, welcome
// ---------------------------------------------------------------------------------------------
function buildTopBar() {
  $('plate').innerHTML = PLATES.map((p) => `<option value="${p.size}">${p.label}</option>`).join('');
  $('plate').value = String(state.plate);
  $('plate').addEventListener('change', () => {
    state.plate = Number($('plate').value);
    buildPlate();
    updateStatus();
    setCameraView('home');
    commit();
  });
  $('snap').innerHTML = SNAPS.map((s) => `<option value="${s.v}">${s.label}</option>`).join('');
  $('snap').value = String(state.snap);
  $('snap').addEventListener('change', () => {
    state.snap = Number($('snap').value);
    applySnap();
  });
  $('project-name').addEventListener('input', () => {
    state.name = $('project-name').value;
  });
  $('project-name').addEventListener('change', commit);
  $('btn-new').onclick = () => newDesign(true);
  $('btn-open').onclick = openProject;
  $('btn-save').onclick = saveProject;
  $('btn-undo').onclick = undo;
  $('btn-redo').onclick = redo;
  $('btn-export').onclick = () => ($('export-dialog').hidden = false);
  $('export-dialog').addEventListener('click', (e) => {
    const card = e.target.closest('[data-format]');
    if (card) {
      $('export-dialog').hidden = true;
      exportAs(card.dataset.format);
    } else if (e.target === $('export-dialog') || e.target.id === 'export-cancel') {
      $('export-dialog').hidden = true;
    }
  });
  $('btn-import').onclick = importModel;
  $('btn-help').onclick = () => ($('welcome').hidden = false);
  $('btn-settings').onclick = openSettings;
  document.querySelectorAll('#mode-bar button').forEach((b) => (b.onclick = () => setToolMode(b.dataset.mode)));
  document.querySelectorAll('#view-bar button').forEach((b) => {
    b.onclick = () => (b.dataset.view === 'fit' ? fitView() : setCameraView(b.dataset.view));
  });
  $('welcome-blank').onclick = () => closeWelcome();
  $('welcome-key').onclick = () => {
    closeWelcome();
    loadTemplate('keychain');
  };
  $('welcome-cup').onclick = () => {
    closeWelcome();
    loadTemplate('cup');
  };
  $('welcome').addEventListener('click', (e) => {
    if (e.target === $('welcome')) closeWelcome();
  });
}

function closeWelcome() {
  $('welcome').hidden = true;
  try {
    localStorage.setItem('ne-welcomed', '1');
  } catch (_) {
    /* storage can be unavailable; that is fine */
  }
}

window.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'select' || tag === 'textarea';
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape') {
    if (!$('whatsnew-dialog').hidden) closeWhatsNew();
    else if (!$('settings-dialog').hidden) $('settings-dialog').hidden = true;
    else if (!$('export-dialog').hidden) $('export-dialog').hidden = true;
    else if (!$('welcome').hidden) closeWelcome();
    else if (selection.size) {
      selection.clear();
      onSelectionChanged();
    }
    return;
  }
  if (mod && e.key === ',') { e.preventDefault(); openSettings(); return; }
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(); return; }
  if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); openProject(); return; }
  if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); $('export-dialog').hidden = false; return; }
  if (typing) return;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); return; }
  if (mod && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    state.objects.forEach((o) => selection.add(o.id));
    onSelectionChanged();
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
  if (e.key === '1') return setToolMode('move');
  if (e.key === '2') return setToolMode('scale');
  if (e.key === '3') return setToolMode('rotate');
  if (e.key.toLowerCase() === 'f') return fitView();
  const step = (state.snap || 1) * (e.shiftKey ? 10 : 1);
  const arrows = { ArrowLeft: [-step, 0, 0], ArrowRight: [step, 0, 0], ArrowUp: [0, step, 0], ArrowDown: [0, -step, 0], PageUp: [0, 0, step], PageDown: [0, 0, -step] };
  if (arrows[e.key] && selection.size) {
    e.preventDefault();
    nudge(...arrows[e.key]);
  }
});
// Drop a file anywhere on the window to open or import it
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  const f = e.dataTransfer && e.dataTransfer.files[0];
  if (f) handleFile(f.name, new Uint8Array(await f.arrayBuffer()));
});

window.addEventListener('keyup', (e) => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key) && selection.size) commit();
});

// ---------------------------------------------------------------------------------------------
// Start up
// ---------------------------------------------------------------------------------------------
async function loadFonts() {
  await Promise.all(
    Object.entries(FONTS).map(async ([key, f]) => {
      try {
        const res = await fetch(`/assets/fonts/${f.file}`);
        fonts[key] = opentype.parse(await res.arrayBuffer());
      } catch (err) {
        console.warn('Could not load font', f.file, err);
      }
    })
  );
}

// ---------------------------------------------------------------------------------------------
// Dark mode, settings, updates and "What's new"
// ---------------------------------------------------------------------------------------------
let appVersion = null;

function applyTheme() {
  const dark = isDark();
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const t = sceneTheme();
  renderer.setClearColor(t.clear);
  EDGE_HOLE.color.setHex(t.hole);
  buildPlate();
  render();
}
darkQuery.addEventListener('change', () => {
  if (settings.theme === 'system') applyTheme();
});

const native = window.native && window.native.updates ? window.native : null;
let updateState = { status: native ? 'idle' : 'unsupported' };

function updateText(u) {
  switch (u.status) {
    case 'unsupported':
      return native ? "Updates only work in the installed app, not while testing." : 'Automatic updates work in the installed desktop app.';
    case 'checking': return 'Checking for updates…';
    case 'none': return "You're up to date.";
    case 'available': return `Version ${u.newVersion} is available.` + (u.manualOnly ? ' Download it from GitHub, then install it over this one.' : '');
    case 'downloading': return `Downloading version ${u.newVersion || ''}… ${u.percent || 0}%`;
    case 'ready': return `Version ${u.newVersion} is ready. Restart to finish updating.`;
    case 'error': return u.message || "Couldn't check for updates.";
    default: return settings.autoUpdate ? 'Novelty Editor checks for updates in the background.' : 'Automatic updates are off. You can still check by hand.';
  }
}
function updateAction(u) {
  if (u.status === 'ready') return { label: 'Restart now', run: () => native.updates.install() };
  if (u.status === 'available' && u.manualOnly) return { label: 'Download from GitHub', run: () => native.updates.openReleases() };
  if (u.status === 'available') return { label: 'Download and install', run: () => native.updates.download() };
  return null;
}
function renderUpdates() {
  const u = updateState;
  const st = $('update-status');
  st.textContent = updateText(u);
  st.classList.toggle('bad', u.status === 'error');
  const act = updateAction(u);
  const btn = $('btn-update-action');
  btn.hidden = !act;
  if (act) btn.textContent = act.label;
  $('btn-check-update').disabled = !native || ['checking', 'downloading', 'unsupported'].includes(u.status);
  $('update-bar').hidden = u.status !== 'downloading';
  $('update-bar').firstElementChild.style.width = (u.percent || 0) + '%';
  // small banner for things that need the person's attention
  const banner = $('update-banner');
  const show = (u.status === 'ready' || (u.status === 'available' && u.manualOnly)) && u.newVersion !== bannerDismissed;
  banner.hidden = !show;
  if (show) {
    $('update-banner-text').textContent = u.status === 'ready' ? `Version ${u.newVersion} is ready.` : `Version ${u.newVersion} is available.`;
    $('update-banner-action').textContent = act.label;
  }
}
let bannerDismissed = null;

function renderThemeButtons() {
  document.querySelectorAll('[data-theme-choice]').forEach((b) => b.classList.toggle('active', b.dataset.themeChoice === settings.theme));
}
function openSettings() {
  renderThemeButtons();
  $('auto-update').checked = !!settings.autoUpdate;
  $('auto-update').disabled = !native;
  $('settings-version').textContent = appVersion ? `Novelty Editor v${appVersion}` : 'Novelty Editor';
  renderUpdates();
  $('settings-dialog').hidden = false;
}
function buildSettings() {
  document.querySelectorAll('[data-theme-choice]').forEach((b) => {
    b.onclick = () => {
      settings.theme = b.dataset.themeChoice;
      saveSettings();
      renderThemeButtons();
      applyTheme();
    };
  });
  $('auto-update').onchange = (e) => {
    settings.autoUpdate = e.target.checked;
    saveSettings();
    if (native) native.updates.configure({ autoUpdate: settings.autoUpdate });
    renderUpdates();
  };
  $('btn-check-update').onclick = () => native && native.updates.check();
  $('btn-update-action').onclick = () => {
    const a = updateAction(updateState);
    if (a) a.run();
  };
  $('update-banner-action').onclick = () => {
    const a = updateAction(updateState);
    if (a) a.run();
  };
  $('update-banner-later').onclick = () => {
    bannerDismissed = updateState.newVersion;
    renderUpdates();
  };
  $('settings-done').onclick = () => ($('settings-dialog').hidden = true);
  $('btn-whatsnew').onclick = () => {
    $('settings-dialog').hidden = true;
    showWhatsNew(CHANGELOG.slice(0, 3));
  };
  $('whatsnew-done').onclick = closeWhatsNew;
  if (native) {
    native.updates.onStatus((u) => {
      updateState = u;
      renderUpdates();
    });
    native.updates.configure({ autoUpdate: settings.autoUpdate }).then((u) => {
      updateState = u;
      renderUpdates();
    });
  }
}

function showWhatsNew(entries) {
  if (!entries.length) return;
  $('whatsnew-title').textContent = entries.length === 1 ? `What's new in ${entries[0].version}` : "What's new";
  const body = $('whatsnew-body');
  body.textContent = '';
  for (const e of entries) {
    const h = document.createElement('h3');
    h.textContent = e.title || `Version ${e.version}`;
    const d = document.createElement('div');
    d.className = 'date';
    d.textContent = `Version ${e.version} · ${e.date}`;
    const ul = document.createElement('ul');
    for (const it of e.items) {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = it.title + '. ';
      li.append(b, it.text);
      ul.appendChild(li);
    }
    body.append(h, d, ul);
  }
  $('whatsnew-dialog').hidden = false;
}
function closeWhatsNew() {
  $('whatsnew-dialog').hidden = true;
}

// Returns true when a "What's new" window was shown (so the welcome window can stay away).
function checkWhatsNew() {
  if (!appVersion) return false;
  const last = settings.lastSeenVersion;
  settings.lastSeenVersion = appVersion;
  saveSettings();
  if (!last) return false; // brand new install: the welcome window is enough
  if (compareVersions(appVersion, last) <= 0) return false;
  const entries = entriesSince(last, appVersion);
  showWhatsNew(entries);
  return entries.length > 0;
}

async function showVersion() {
  try {
    const pkg = await (await fetch('/package.json')).json();
    appVersion = pkg.version;
    $('version').textContent = 'v' + pkg.version;
    $('about-version').textContent = `Novelty Editor v${pkg.version}`;
  } catch (_) {
    /* the version label is optional */
  }
}

async function start() {
  await showVersion();
  buildSettings();
  applyTheme();
  buildLeftPanel();
  buildTopBar();
  buildPlate();
  resize();
  setCameraView('home');
  renderInspector();
  updateStatus();
  updateUndoButtons();
  loop();
  $('empty-hint').querySelector('.big').textContent = 'Loading…';
  try {
    const [lib] = await Promise.all([Module(), loadFonts()]);
    M = lib;
    M.setup();
  } catch (err) {
    console.error(err);
    $('empty-hint').querySelector('.big').textContent = 'Could not start the 3D engine';
    return;
  }
  $('empty-hint').querySelector('.big').textContent = 'Your build plate is empty';
  commit();
  let welcomed = false;
  try {
    welcomed = localStorage.getItem('ne-welcomed') === '1';
  } catch (_) {
    /* ignore */
  }
  const sawWhatsNew = checkWhatsNew();
  if (!welcomed && !sawWhatsNew) $('welcome').hidden = false;
  // handy for debugging and automated tests
  window.__ne = { settings, applyTheme, updateState: () => updateState, camera, state, selection, addShape, M, views, exportSTL, exportAs, importModelFile, meshStore, pivot, tc, refreshGroupPivot, applyGroupTransform, combineSelected, buildResult: () => buildResult(M, state.objects, getRings) };
}

start();
