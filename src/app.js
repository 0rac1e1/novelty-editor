// Novelty Editor - the app: 3D view, tools, side panels, undo, save / export.
import { CHANGELOG, entriesSince, compareVersions } from './changelog.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import Module from 'manifold-3d';
import * as opentype from 'opentype.js';
import {
  buildLocal, buildWorld, buildResult, buildColoredParts, toBuffers, toSTL, bakeToObjects, bakeOne, buildColorPieces,
  EDGE_SHAPES, EDGE_WHICH_BOX, EDGE_WHICH_ROUND, maxEdgeSize, HOLLOW_SHAPES, maxHollow, cutInHalf, makeBrim,
} from './geometry.js';
import { alignDeltas, distributeDeltas, gridOffsets, gridExtent, circleOffsets } from './layout.js';
import { MATERIALS, meshStats, estimatePrint, formatDuration, findOverhangs, findThinWalls, bestFlatSide } from './analysis.js';
import { toGray, MAX_SIDE, reliefRings } from './relief.js';
import { parseModelFile, soupToManifold, writeOBJ, write3MF, write3MFParts, writeGLB } from './formats.js';
import { textToRings, FONTS } from './text.js';
import { TEMPLATES, SHAPE_DEFAULTS } from './templates.js';

const $ = (id) => document.getElementById(id);
const COLORS = ['#4f8ef7', '#ef5350', '#66bb6a', '#ffca28', '#ab47bc', '#ff7043', '#26c6da', '#9e9e9e'];
const HOLE_COLOR = '#8fa1b8';
const PLATES = [
  { size: 180, h: 0, label: '180 × 180 mm' },
  { size: 220, h: 250, label: '220 × 220 mm (Ender 3)' },
  { size: 256, h: 256, label: '256 × 256 mm (Bambu Lab)' },
  { size: 300, h: 0, label: '300 × 300 mm' },
];
// The printer bed is [width (X), depth (Y), height (Z)] in mm. Height 0 means "not set".
function normPlate(v) {
  if (Number.isFinite(v)) v = [v, v, 0];
  if (!Array.isArray(v)) return null;
  const n = (x, lo, hi, d) => (Number.isFinite(Number(x)) ? Math.min(hi, Math.max(lo, Number(x))) : d);
  const w = n(v[0], 20, 2000, NaN);
  const d = n(v[1], 20, 2000, NaN);
  if (!Number.isFinite(w) || !Number.isFinite(d)) return null;
  const h = Number(v[2]) > 0 ? n(v[2], 5, 2000, 0) : 0;
  return [Math.round(w * 10) / 10, Math.round(d * 10) / 10, Math.round(h * 10) / 10];
}
const hx = () => state.plate[0] / 2;
const hy = () => state.plate[1] / 2;
const offBed = (b, pad = 0.01) => b.min[0] < -hx() - pad || b.max[0] > hx() + pad || b.min[1] < -hy() - pad || b.max[1] > hy() + pad;
const tooTall = (top) => state.plate[2] > 0 && top > state.plate[2] + 0.01;
const SNAPS = [
  { v: 0, label: 'Off' },
  { v: 0.5, label: '0.5 mm' },
  { v: 1, label: '1 mm' },
  { v: 2, label: '2 mm' },
  { v: 5, label: '5 mm' },
  { v: 10, label: '10 mm' },
];
const SHAPE_ORDER = ['box', 'roundbox', 'cylinder', 'cone', 'sphere', 'capsule', 'pyramid', 'wedge', 'hexagon', 'ring', 'donut', 'star', 'roundstar', 'heart', 'plus', 'arrow', 'gear', 'text'];
const EXTRA_TYPES = ['mesh', 'relief', 'outline', 'cutter'];
const SHAPE_LABELS = {
  box: 'Box', roundbox: 'Rounded box', cylinder: 'Cylinder', cone: 'Cone', sphere: 'Ball', text: 'Text',
  pyramid: 'Pyramid', wedge: 'Wedge', hexagon: 'Hexagon', ring: 'Ring', star: 'Star',
  heart: 'Heart', arrow: 'Arrow', gear: 'Gear', donut: 'Donut', capsule: 'Capsule', plus: 'Plus', roundstar: 'Soft star',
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
  roundstar: '<path d="M20 5c2 0 3 8 5 9s9 0 10 2-6 6-6 9 3 9 1 10-7-4-10-4-8 5-10 4 1-7 1-10-7-7-6-9 8-1 10-2 3-9 5-9z"/>',
  heart: '<path d="M20 34C8 25 4 19 4 13a8 8 0 0 1 16-2 8 8 0 0 1 16 2c0 6-4 12-16 21z"/>',
  arrow: '<path d="M4 16h19V8l13 12-13 12v-8H4z"/>',
  gear: '<path d="M18 4h4l1 5 4 2 4-3 3 3-3 4 2 4 5 1v4l-5 1-2 4 3 4-3 3-4-3-4 2-1 5h-4l-1-5-4-2-4 3-3-3 3-4-2-4-5-1v-4l5-1 2-4-3-4 3-3 4 3 4-2z"/><circle cx="20" cy="20" r="5"/>',
  donut: '<ellipse cx="20" cy="21" rx="15" ry="10"/><ellipse cx="20" cy="19" rx="6" ry="3"/>',
  capsule: '<rect x="4" y="13" width="32" height="14" rx="7"/>',
  plus: '<path d="M15 5h10v10h10v10H25v10H15V25H5V15h10z"/>',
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
  plate: [220, 220, 250],
  snap: 1,
  mode: 'move',
  lockRatio: false,
};
const selection = new Set();
// Big imported / combined meshes live here, outside the undo history, so undo stays fast.
const meshStore = new Map(); // meshKey -> { v: Float32Array, t: Uint32Array }
let overlay = null; // red/orange problem marks from the print check
let measurePts = [];
let measureObj = null;
let measureDown = null;
const imageStore = new Map(); // imgKey -> { w, h, gray } pictures used by "Image to relief"
const dropMesh = (k, v) => (k === 'mesh' || k === 'img' ? undefined : v);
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
const activeObjects = () => state.objects.filter((o) => !o.hidden);
const usesImage = (o) => o.type === 'relief' || (o.type === 'cutter' && o.cutFrom === 'relief');
const nextGroupId = () => Math.max(0, ...state.objects.map((o) => o.group || 0)) + 1;
/** All visible shapes in the same group as `id` (or just `id`). */
function groupOf(id) {
  const o = byId(id);
  if (!o || !o.group) return [id];
  return state.objects.filter((x) => x.group === o.group && !x.hidden && !x.locked).map((x) => x.id).concat(o.locked || o.hidden ? [id] : []);
}
// the selected shapes that can be changed (not locked, not hidden)
const movable = () => selected().filter((o) => !o.locked && !o.hidden && views.get(o.id));
const gizmoTarget = () => {
  const m = movable();
  return m.length === 1 ? m[0] : null;
};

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
const settings = { theme: 'system', autoUpdate: true, lastSeenVersion: null, material: 'pla', infill: 15, minWall: 0.8, overhang: 45, fitGap: 0.2, brimWidth: 5, snapGuides: true };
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
  const [pw, pd] = state.plate;
  plateGroup = new THREE.Group();
  const slab = new THREE.Mesh(
    new THREE.PlaneGeometry(pw, pd),
    new THREE.MeshStandardMaterial({ color: sceneTheme().slab, roughness: 1, metalness: 0 })
  );
  slab.position.z = -0.05;
  plateGroup.add(slab);
  // grid lines every 10 mm, measured out from the centre
  const minor = [];
  const major = [];
  const ax = pw / 2;
  const ay = pd / 2;
  for (let x = 0; x <= ax + 1e-6; x += 10)
    for (const sx of x ? [x, -x] : [0]) (x ? minor : major).push(new THREE.Vector3(sx, -ay, 0), new THREE.Vector3(sx, ay, 0));
  for (let y = 0; y <= ay + 1e-6; y += 10)
    for (const sy of y ? [y, -y] : [0]) (y ? minor : major).push(new THREE.Vector3(-ax, sy, 0), new THREE.Vector3(ax, sy, 0));
  const lines = (pts, color) => {
    const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 }));
    plateGroup.add(l);
  };
  lines(minor, sceneTheme().grid);
  lines(major, sceneTheme().gridCenter);
  const border = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-ax, -ay, 0.02), new THREE.Vector3(ax, -ay, 0.02),
      new THREE.Vector3(ax, ay, 0.02), new THREE.Vector3(-ax, ay, 0.02),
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
  return [o.type, o.size.join(','), o.radius, o.wall, o.points, o.text, o.font, o.fontSize, o.meshKey, o.edgeStyle, o.edgeSize, o.edgeWhich, o.imgKey, o.threshold, o.invert, o.hollow, o.openTop, o.drain, o.cutFrom, o.cutWall, o.rimWidth, o.rimHeight, o.pts && JSON.stringify(o.pts)].join('|');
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
  if (o.hidden) v.mesh.visible = false;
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
  for (const [id, v] of views) {
    if (v.cut) {
      scene.remove(v.cut);
      v.cut.geometry.dispose();
      v.cut = null;
    }
    const o = byId(id);
    v.mesh.visible = !(o && o.hidden);
  }
  const holes = activeObjects().filter((o) => o.mode === 'hole');
  const solids = activeObjects().filter((o) => o.mode !== 'hole');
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
  clearOverlay();
  renderObjectList();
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
    if (usesImage(o)) {
      o.img = imageStore.get(o.imgKey);
      return !!o.img;
    }
    if (o.type !== 'mesh') return true;
    o.mesh = meshStore.get(o.meshKey);
    return !!o.mesh;
  });
  state.nextId = d.nextId;
  state.nextMesh = d.nextMesh || 1;
  state.counters = d.counters || {};
  const np = normPlate(d.plate);
  if (np && np.join() !== state.plate.join()) {
    state.plate = np;
    buildPlate();
  }
  showPlateChoice();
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
  for (const [cx, cy] of cands) {
    if (Math.abs(cx) + w / 2 > hx() || Math.abs(cy) + h / 2 > hy()) continue;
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
  if (o.locked) out.locked = true;
  if (o.hidden) out.hidden = true;
  if (EDGE_SHAPES.includes(type) && (o.edgeStyle === 'chamfer' || o.edgeStyle === 'fillet')) {
    out.edgeStyle = o.edgeStyle;
    out.edgeSize = Number.isFinite(o.edgeSize) ? Math.max(0.05, o.edgeSize) : 2;
    const ok = type === 'box' ? EDGE_WHICH_BOX : EDGE_WHICH_ROUND;
    out.edgeWhich = ok.includes(o.edgeWhich) ? o.edgeWhich : type === 'box' ? 'all' : 'topbottom';
  }
  if (o.group > 0) out.group = Math.round(o.group);
  if (HOLLOW_SHAPES.includes(type) && o.hollow > 0) {
    out.hollow = Math.min(50, Math.max(0.2, Number(o.hollow)));
    if (o.openTop) out.openTop = true;
    if (o.drain) out.drain = true;
  }
  if (type === 'outline' || (type === 'cutter' && o.cutFrom !== 'relief')) {
    const pts = Array.isArray(o.pts) ? o.pts.filter((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1])).slice(0, 2000) : [];
    out.pts = pts.length >= 3 ? pts.map(([x, y]) => [round3(x * 1000) / 1000, round3(y * 1000) / 1000]) : [[-0.5, -0.5], [0.5, -0.5], [0, 0.5]];
  }
  if (type === 'cutter') {
    out.cutFrom = o.cutFrom === 'relief' ? 'relief' : 'outline';
    out.cutWall = Number.isFinite(o.cutWall) ? Math.min(5, Math.max(0.4, o.cutWall)) : 1;
    out.rimWidth = Number.isFinite(o.rimWidth) ? Math.min(20, Math.max(0, o.rimWidth)) : 4;
    out.rimHeight = Number.isFinite(o.rimHeight) ? Math.min(20, Math.max(0.4, o.rimHeight)) : 2;
  }
  if (type === 'relief' || (type === 'cutter' && out.cutFrom === 'relief')) {
    out.img = o.img;
    out.imgKey = o.imgKey;
    out.threshold = Number.isFinite(o.threshold) ? Math.min(254, Math.max(1, Math.round(o.threshold))) : 128;
    out.invert = !!o.invert;
    out.lockAspect = o.lockAspect !== false;
  }
  if (type === 'roundbox') out.radius = Number.isFinite(o.radius) ? Math.max(0.1, o.radius) : 4;
  if (type === 'ring') out.wall = Number.isFinite(o.wall) ? Math.max(0.1, o.wall) : 3;
  if (type === 'star' || type === 'roundstar') out.points = Number.isFinite(o.points) ? Math.min(12, Math.max(3, Math.round(o.points))) : 5;
  if (type === 'gear') out.points = Number.isFinite(o.points) ? Math.min(60, Math.max(6, Math.round(o.points))) : 16;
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

function notEditable() {
  if (selection.size) toast('Those shapes are locked or hidden. Unlock or show them first.');
}

function deleteSelected() {
  if (!selection.size) return;
  const doomed = [...selection].filter((id) => !byId(id).locked);
  if (!doomed.length) return notEditable();
  for (const id of doomed) {
    removeView(id);
    state.objects = state.objects.filter((o) => o.id !== id);
    selection.delete(id);
  }
  onSelectionChanged();
  scheduleCuts();
  commit();
}

let regroupMap = new Map();
function regroup(g) {
  if (!regroupMap.has(g)) regroupMap.set(g, nextGroupId() + regroupMap.size);
  return regroupMap.get(g);
}
function duplicateSelected() {
  regroupMap = new Map();
  const list = selected().filter((o) => !o.hidden);
  if (!list.length) return notEditable();
  const copies = [];
  for (const o of list) {
    const c = { ...o, size: o.size.slice(), pos: [o.pos[0] + 10, o.pos[1] + 10, o.pos[2]], rot: o.rot.slice(), name: o.name + ' copy' };
    delete c.locked;
    if (o.pts) c.pts = o.pts.map((q) => q.slice());
    if (o.group) c.group = regroup(o.group);
    copies.push(addObject(c, { place: false }));
  }
  selection.clear();
  copies.forEach((c) => selection.add(c.id));
  onSelectionChanged();
  scheduleCuts();
  commit();
}

function dropToPlate() {
  const list = movable();
  if (!list.length) return notEditable();
  let minZ = Infinity;
  for (const o of list) minZ = Math.min(minZ, worldBox(o).min.z);
  for (const o of list) {
    o.pos[2] = round3(o.pos[2] - minZ);
    syncView(o);
  }
  afterBulkMove();
}

function centerOnPlate() {
  const list = movable();
  if (!list.length) return notEditable();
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
  const list = movable();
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
  const list = movable();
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
    if (usesImage(o)) {
      o.size[i] = v;
      if (o.lockAspect !== false && i < 2 && o.img) {
        const r = o.img.h / o.img.w;
        if (i === 0) o.size[1] = Math.max(0.1, round3(v * r));
        else o.size[0] = Math.max(0.1, round3(v / r));
      }
    } else if (state.lockRatio && o.type !== 'text' && o.size[i] > 0) {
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
    o.points = o.type === 'gear' ? Math.min(60, Math.max(6, Math.round(v))) : Math.min(12, Math.max(3, Math.round(v)));
  } else if (a === 'hollow') {
    o.hollow = Math.min(50, Math.max(0.2, v));
  } else if (a === 'openTop' || a === 'drain') {
    if (v) o[a] = true;
    else delete o[a];
  } else if (a === 'cutWall') {
    o.cutWall = Math.min(5, Math.max(0.4, v));
  } else if (a === 'rimWidth') {
    o.rimWidth = Math.min(20, Math.max(0, v));
  } else if (a === 'rimHeight') {
    o.rimHeight = Math.min(20, Math.max(0.4, v));
  } else if (a === 'fontSize') {
    o.fontSize = Math.max(1, v);
  } else if (a === 'text') {
    o.text = String(v).slice(0, 60);
  } else if (a === 'font') {
    o.font = FONTS[v] ? v : 'sans';
  } else if (a === 'edgeSize') {
    o.edgeSize = Math.min(maxEdgeSize(o), Math.max(0.1, v));
  } else if (a === 'edgeWhich') {
    o.edgeWhich = v;
  } else if (a === 'threshold') {
    o.threshold = Math.min(254, Math.max(1, Math.round(v)));
  } else if (a === 'invert') {
    o.invert = !!v;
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
  const mv = movable();
  group = null;
  if (state.mode === 'measure' || state.mode === 'draw' || state.mode === 'points') {
    tc.detach();
  } else if (mv.length === 1) {
    tc.attach(views.get(mv[0].id).mesh);
    tc.setMode(MODE_TO_GIZMO[state.mode]);
  } else if (mv.length > 1) {
    refreshGroupPivot();
    tc.attach(pivot);
    tc.setMode(MODE_TO_GIZMO[state.mode]);
  } else {
    tc.detach();
  }
  renderObjectList();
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
  if (state.mode === 'draw' && mode !== 'draw') clearDraw();
  if (state.mode === 'points' && mode !== 'points') stopEditPoints();
  state.mode = mode;
  document.querySelectorAll('#mode-bar button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  clearMeasure();
  canvas.style.cursor = mode === 'measure' || mode === 'draw' ? 'crosshair' : '';
  onSelectionChanged();
  if (tc.object && MODE_TO_GIZMO[mode]) tc.setMode(MODE_TO_GIZMO[mode]);
  updateStatus();
  render();
}

tc.addEventListener('dragging-changed', (e) => {
  orbit.enabled = !e.value;
  if (!e.value) onGizmoEnd();
});
function refreshGroupPivot() {
  const list = movable();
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
  const o = gizmoTarget();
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
  const o = gizmoTarget();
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
  const meshes = [...views.entries()].filter(([id]) => !byId(id)?.hidden).map(([, v]) => v.mesh);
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
    if (state.mode === 'measure' || state.mode === 'draw') {
      measureDown = { x: e.clientX, y: e.clientY };
      return;
    }
    if (state.mode === 'points') {
      if (pointsDown(e)) {
        e.stopImmediatePropagation();
        return;
      }
      return;
    }
    downPoint = { x: e.clientX, y: e.clientY, id: pickId(e), additive: e.shiftKey || e.ctrlKey || e.metaKey };
    const id = downPoint.id;
    if (id == null) return;
    const additive = downPoint.additive;
    if (additive && byId(id).locked) {
      toast('That shape is locked. Click it on its own, then press Unlock.');
      downPoint.handled = true;
      return;
    }
    if (additive) {
      const ids = groupOf(id);
      if (selection.has(id)) ids.forEach((g) => selection.delete(g));
      else ids.forEach((g) => selection.add(g));
      onSelectionChanged();
      downPoint.handled = true;
      return;
    }
    if (!selection.has(id)) {
      selection.clear();
      for (const g of groupOf(id)) selection.add(g);
      onSelectionChanged();
    }
    if (state.mode === 'move' && !byId(id).locked) {
      const o = byId(id);
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -o.pos[2]);
      const p = new THREE.Vector3();
      if (raycaster.ray.intersectPlane(plane, p)) {
        drag = {
          plane, start: p.clone(), moved: false, sx: e.clientX, sy: e.clientY,
          origins: new Map(movable().map((s) => [s.id, s.pos.slice()])),
        };
        startGuides(drag);
        orbit.enabled = false;
        canvas.setPointerCapture(e.pointerId);
        e.stopImmediatePropagation(); // keep the gizmo and the camera out of this drag
      }
    }
  },
  true
);

canvas.addEventListener('pointermove', (e) => {
  if (state.mode === 'draw') return drawHover(e);
  if (ptDrag) return pointsMove(e);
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
  let dx = q(leadOrigin[0] + (p.x - drag.start.x)) - leadOrigin[0];
  let dy = q(leadOrigin[1] + (p.y - drag.start.y)) - leadOrigin[1];
  [dx, dy] = guideSnap(drag, p.x - drag.start.x, p.y - drag.start.y, dx, dy);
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
  if (measureDown) {
    if (Math.hypot(e.clientX - measureDown.x, e.clientY - measureDown.y) < 4) (state.mode === 'draw' ? drawClick : measureClick)(e);
    measureDown = null;
    return;
  }
  if (ptDrag) return pointsUp();
  if (drag) {
    const moved = drag.moved;
    drag = null;
    clearGuides();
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
  const s = Math.max(state.plate[0], state.plate[1]);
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
          <button data-act="copies" title="Make several copies in a row or grid">Make copies…</button>
          <button data-act="lock" title="Stop these shapes being moved or changed by accident">Lock</button>
          <button data-act="hide" title="Hide these from the view and from the export">Hide</button>
          <button data-act="flat" title="Turn the group so its flattest side sits on the plate">Lay flat</button>
          <button data-act="group" title="Keep these together, so one click picks them all (Ctrl+G)">Group</button>
          <button data-act="ungroup" title="Split the group back into separate shapes (Ctrl+Shift+G)">Ungroup</button>
          <button data-act="cut" title="Cut them in two, for models too big for your printer">Cut in half…</button>
          <button data-act="brim" title="Add a thin wider foot so it sticks to the plate">Add brim</button>
          <button class="danger" data-act="delete" style="grid-column:1/-1">Delete</button>
        </div>
        <p class="help-line">Combine turns the shapes into one piece (holes cut away what they overlap). Handy before you export, or to resize a finished part as one.</p>
      </div>${multiTools()}${mirrorHtml()}`;
    return;
  }
  const o = list[0];
  if (o.locked || o.hidden) {
    body.innerHTML = `
      <div class="name-input" style="border:0;font-weight:600">${esc(o.name)}</div>
      <div class="section">
        <p class="help-line" style="margin-top:0">${o.locked && o.hidden ? 'This shape is locked and hidden.' : o.locked ? 'This shape is <b>locked</b>, so it cannot be moved or changed by accident.' : 'This shape is <b>hidden</b>. It is not shown and it is left out when you export.'}</p>
        <div class="btn-row">
          ${o.locked ? '<button class="primary" data-act="unlock">Unlock</button>' : ''}
          ${o.hidden ? '<button class="primary" data-act="show">Show</button>' : ''}
        </div>
      </div>`;
    return;
  }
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
  } else if (o.type === 'cutter') {
    sizeHtml = `
      ${numField('Width (X)', 'size.0', o.size[0], { step: 1, min: 0.1 })}
      ${numField('Depth (Y)', 'size.1', o.size[1], { step: 1, min: 0.1 })}
      ${numField('Height (mm)', 'size.2', o.size[2], { step: 1, min: 0.1 })}
      ${numField('Blade thickness', 'cutWall', o.cutWall ?? 1, { step: 0.2, min: 0.4 })}
      ${numField('Rim width', 'rimWidth', o.rimWidth ?? 4, { step: 0.5, min: 0 })}
      ${numField('Rim height', 'rimHeight', o.rimHeight ?? 2, { step: 0.5, min: 0.4 })}
      ${o.cutFrom === 'relief' ? `<div class="field wide"><label>Dark / light cut-off</label><input type="range" data-k="threshold" min="1" max="254" value="${o.threshold ?? 128}"></div>` : ''}
      <p class="help-line">Print it with the wide rim flat on the plate. A blade of about 1 mm cuts well and stays strong.</p>`;
  } else if (o.type === 'relief') {
    sizeHtml = `
      ${numField('Width (X)', 'size.0', o.size[0], { step: 1, min: 0.1 })}
      ${numField('Depth (Y)', 'size.1', o.size[1], { step: 1, min: 0.1 })}
      ${numField('Thickness (mm)', 'size.2', o.size[2], { step: 0.5, min: 0.1 })}
      <div class="field wide"><label>Dark / light cut-off</label><input type="range" data-k="threshold" min="1" max="254" value="${o.threshold ?? 128}"></div>
      <label class="check"><input type="checkbox" data-k="invert" ${o.invert ? 'checked' : ''}> Raise the light parts instead</label>
      <p class="help-line">The dark parts of your picture become the raised shape. Slide the cut-off if bits are missing or extra.</p>`;
  } else {
    sizeHtml = `
      ${numField('Width (X)', 'size.0', o.size[0], { step: 1, min: 0.1 })}
      ${numField('Depth (Y)', 'size.1', o.size[1], { step: 1, min: 0.1 })}
      ${numField('Height (Z)', 'size.2', o.size[2], { step: 1, min: 0.1 })}
      <label class="check"><input type="checkbox" id="lock-ratio" ${state.lockRatio ? 'checked' : ''}> Keep proportions</label>
      ${o.type === 'roundbox' ? numField('Corner roundness', 'radius', o.radius ?? 4, { step: 1, min: 0.1 }) : ''}
      ${o.type === 'ring' ? numField('Wall thickness', 'wall', o.wall ?? 3, { step: 0.5, min: 0.1 }) : ''}
      ${o.type === 'star' || o.type === 'roundstar' ? numField('Points', 'points', o.points ?? 5, { step: 1, min: 3 }) : ''}
      ${o.type === 'gear' ? numField('Teeth', 'points', o.points ?? 16, { step: 1, min: 6 }) : ''}
      ${o.type === 'outline' ? '<div class="btn-row" style="margin-top:6px"><button data-act="editpts" title="Drag the dots to change the outline">Edit points</button><button data-act="cutter" title="Turn this outline into a cookie cutter">Make cookie cutter</button></div>' : ''}`;
  }
  if (o.type === 'relief') sizeHtml += '<div class="btn-row" style="margin-top:6px"><button data-act="cutter" title="Turn the outline of this picture into a cookie cutter">Make cookie cutter</button></div>';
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
    ${edgeHtml(o)}
    ${hollowHtml(o)}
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
        <button data-act="copies" title="Make several copies in a row or grid">Make copies…</button>
        <button data-act="flat" title="Turn it so its flattest side sits on the plate">Lay flat</button>
        <button data-act="cut" title="Cut it in two, for models too big for your printer">Cut in half…</button>
        <button data-act="brim" title="Add a thin wider foot so it sticks to the plate">Add brim</button>
        <button data-act="lock" title="Stop it being moved or changed by accident">Lock</button>
        <button data-act="hide" title="Hide it from the view and from the export">Hide</button>
        <button class="danger" data-act="delete">Delete</button>
      </div>
    </div>
    ${o.type === 'text' ? '' : fitHtml()}
    ${o.group ? '<div class="section"><p class="help-line" style="margin-top:0">This shape is part of a group. Clicking it in the view picks the whole group; pick it in <b>Your shapes</b> to change it on its own.</p><div class="btn-row"><button data-act="ungroup">Ungroup</button></div></div>' : ''}
    ${mirrorHtml()}`;
}

function hollowHtml(o) {
  if (!HOLLOW_SHAPES.includes(o.type) || o.mode === 'hole') return '';
  if (!o.hollow) return `<div class="section"><div class="title">Hollow</div>
    <div class="btn-row"><button data-act="hollow" title="Make it a shell to save plastic and time">Hollow it out</button></div></div>`;
  const tooThick = o.hollow > maxHollow(o);
  return `<div class="section"><div class="title">Hollow</div>
    ${numField('Wall (mm)', 'hollow', o.hollow, { step: 0.4, min: 0.2 })}
    <label class="check"><input type="checkbox" data-k="openTop" ${o.openTop ? 'checked' : ''}> Open top (like a cup or pot)</label>
    <label class="check"><input type="checkbox" data-k="drain" ${o.drain ? 'checked' : ''}> Small hole in the bottom</label>
    ${tooThick ? '<p class="help-line warn-line">Too small to hollow with walls this thick, so it stays solid. Use a thinner wall.</p>' : ''}
    ${o.hollow < 0.8 ? '<p class="help-line warn-line">Walls under 0.8 mm may not print well.</p>' : ''}
    <div class="btn-row"><button data-act="unhollow">Make solid again</button></div></div>`;
}

function fitHtml() {
  const g = settings.fitGap;
  return `<div class="section"><div class="title">Fit</div>
    <div class="btn-row"><button data-fit="1" title="Add ${g} mm on each side">${g} mm bigger</button><button data-fit="-1" title="Take ${g} mm off each side">${g} mm smaller</button></div>
    <p class="help-line">For parts that slot together: make holes a little bigger, or pegs a little smaller, so they fit after printing.</p></div>`;
}

function mirrorHtml() {
  return `<div class="section"><div class="title">Flip (mirror)</div>
    <div class="btn-row three">
      <button data-mirror="x" title="Flip left to right">Left/right</button>
      <button data-mirror="y" title="Flip front to back">Front/back</button>
      <button data-mirror="z" title="Flip upside down">Up/down</button>
    </div></div>`;
}

function edgeHtml(o) {
  if (!EDGE_SHAPES.includes(o.type)) return '';
  const st = o.edgeStyle || 'none';
  const opts =
    o.type === 'box'
      ? [['all', 'Every edge'], ['top', 'Top edges'], ['bottom', 'Bottom edges'], ['topbottom', 'Top and bottom'], ['vertical', 'Upright corners']]
      : [['top', 'Top edge'], ['bottom', 'Bottom edge'], ['topbottom', 'Top and bottom']];
  const cur = o.edgeWhich || opts[0][0];
  return `<div class="section"><div class="title">Edges</div>
    <div class="seg" style="grid-template-columns:1fr 1fr 1fr">
      <button data-edge="none" class="${st === 'none' ? 'active' : ''}">Sharp</button>
      <button data-edge="chamfer" class="${st === 'chamfer' ? 'active' : ''}" title="A flat bevel">Chamfer</button>
      <button data-edge="fillet" class="${st === 'fillet' ? 'active' : ''}" title="A smooth rounded edge">Fillet</button>
    </div>
    ${st === 'none' ? '' : `${numField('Size (mm)', 'edgeSize', o.edgeSize ?? 2, { step: 0.5, min: 0.1 })}
      <div class="field"><label>Where</label><select data-k="edgeWhich">${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`}
  </div>`;
}

function multiTools() {
  const ed = movable();
  if (ed.length < 2) return '';
  const row = (ax, a, b, c) => `<div class="mini">${ax.toUpperCase()} direction</div>
    <div class="btn-row three"><button data-align="${ax}:min">${a}</button><button data-align="${ax}:center">Middle</button><button data-align="${ax}:max">${c}</button></div>`;
  return `<div class="section"><div class="title">Line up</div>
    ${row('x', 'Left', 'Middle', 'Right')}${row('y', 'Front', 'Middle', 'Back')}${row('z', 'Bottom', 'Middle', 'Top')}
    <div class="mini">Space evenly (needs 3 or more)</div>
    <div class="btn-row"><button data-distribute="x">Left to right</button><button data-distribute="y">Front to back</button></div>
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
    if (el.type === 'checkbox') {
      el.checked = !!v;
      return;
    }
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
  if (el.type === 'checkbox') v = el.checked;
  else if (el.type === 'number') {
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
  else if (btn.dataset.act === 'lock') setFlag([...selection], 'locked', true);
  else if (btn.dataset.act === 'unlock') setFlag([...selection], 'locked', false);
  else if (btn.dataset.act === 'hide') setFlag([...selection], 'hidden', true);
  else if (btn.dataset.act === 'show') setFlag([...selection], 'hidden', false);
  else if (btn.dataset.act === 'copies') openCopies();
  else if (btn.dataset.act === 'flat') layFlat();
  else if (btn.dataset.mirror) mirrorSelected(btn.dataset.mirror);
  else if (btn.dataset.align) alignSelected(...btn.dataset.align.split(':'));
  else if (btn.dataset.distribute) distributeSelected(btn.dataset.distribute);
  else if (btn.dataset.edge && o) setEdge(o, btn.dataset.edge);
  else if (btn.dataset.act === 'group') groupSelected();
  else if (btn.dataset.act === 'ungroup') ungroupSelected();
  else if (btn.dataset.act === 'cut') openCut();
  else if (btn.dataset.act === 'brim') addBrim();
  else if (btn.dataset.act === 'hollow' && o) setHollow(o, true);
  else if (btn.dataset.act === 'unhollow' && o) setHollow(o, false);
  else if (btn.dataset.fit && o) fitGap(o, Number(btn.dataset.fit));
  else if (btn.dataset.act === 'cutter' && o) makeCutter(o);
  else if (btn.dataset.act === 'editpts' && o) startEditPoints(o);
});

// ---------------------------------------------------------------------------------------------
// 1.1.0: shapes list, lock & hide, align, copies, mirror, lay flat, measure, print check, relief
// ---------------------------------------------------------------------------------------------
function renderObjectList() {
  const el = $('object-list');
  if (!el) return;
  if (!state.objects.length) {
    el.innerHTML = '<p class="help-line" style="margin:0">Nothing here yet. Add a shape above.</p>';
    return;
  }
  const seen = new Set();
  el.innerHTML = state.objects
    .map(
      (o) => (o.group && !seen.has(o.group) && seen.add(o.group) ? `<div class="grp-row" data-group="${o.group}">&#x25BE; Group ${o.group}</div>` : '') +
        `<div class="obj-row ${o.group ? 'in-grp' : ''} ${selection.has(o.id) ? 'sel' : ''} ${o.hidden ? 'dim' : ''}" data-id="${o.id}">
        <button class="ico" data-tog="hidden" title="${o.hidden ? 'Show this shape' : 'Hide this shape'}" aria-label="${o.hidden ? 'Show' : 'Hide'} ${esc(o.name)}">${o.hidden ? '&#x25CB;' : '&#x25C9;'}</button>
        <button class="ico" data-tog="locked" title="${o.locked ? 'Unlock this shape' : 'Lock this shape'}" aria-label="${o.locked ? 'Unlock' : 'Lock'} ${esc(o.name)}">${o.locked ? '&#x1F512;' : '&#x1F513;'}</button>
        <span class="nm"><i style="background:${o.mode === 'hole' ? HOLE_COLOR : o.color}"></i>${esc(o.name)}${o.mode === 'hole' ? ' (hole)' : ''}</span>
      </div>`
    )
    .join('');
}

function setFlag(ids, key, on) {
  const objs = ids.map(byId).filter(Boolean);
  if (!objs.length) return;
  for (const o of objs) {
    if (on) o[key] = true;
    else delete o[key];
    if (key === 'hidden' && on) selection.delete(o.id);
  }
  updateCuts();
  onSelectionChanged();
  updateStatus();
  render();
  commit();
  const n = objs.length;
  const what = n > 1 ? `${n} shapes` : `"${objs[0].name}"`;
  toast(`${what} ${key === 'locked' ? (on ? 'locked' : 'unlocked') : on ? 'hidden' : 'shown'}.`);
}

function buildExtras() {
  $('object-list').addEventListener('click', (e) => {
    const gr = e.target.closest('.grp-row');
    if (gr) {
      selection.clear();
      state.objects.filter((x) => x.group === Number(gr.dataset.group) && !x.hidden).forEach((x) => selection.add(x.id));
      return onSelectionChanged();
    }
    const row = e.target.closest('.obj-row');
    if (!row) return;
    const id = Number(row.dataset.id);
    const o = byId(id);
    if (!o) return;
    const tog = e.target.closest('[data-tog]');
    if (tog) return setFlag([id], tog.dataset.tog, !o[tog.dataset.tog]);
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      if (selection.has(id)) selection.delete(id);
      else selection.add(id);
    } else {
      selection.clear();
      selection.add(id);
    }
    onSelectionChanged();
  });
  $('btn-check').onclick = openPrintCheck;
  $('check-done').onclick = () => ($('check-dialog').hidden = true);
  $('check-show').onclick = () => {
    $('check-dialog').hidden = true;
    showProblems();
  };
  $('check-dialog').addEventListener('click', (e) => {
    if (e.target === $('check-dialog')) $('check-dialog').hidden = true;
  });
  $('overlay-clear').onclick = clearOverlay;
  $('points-done').onclick = () => setToolMode('move');
  $('copies-cancel').onclick = () => ($('copies-dialog').hidden = true);
  $('copies-ok').onclick = makeCopies;
  document.querySelectorAll('[data-copies]').forEach((b) => (b.onclick = () => setCopiesMode(b.dataset.copies)));
  $('cut-cancel').onclick = closeCut;
  $('cut-ok').onclick = doCut;
  document.querySelectorAll('[data-cutaxis]').forEach((b) => (b.onclick = () => setCutAxis(b.dataset.cutaxis)));
  $('cut-at').oninput = () => {
    $('cut-num').value = $('cut-at').value;
    drawCutPlane();
  };
  $('cut-num').onchange = () => {
    $('cut-at').value = $('cut-num').value;
    drawCutPlane();
  };
  canvas.addEventListener('dblclick', (e) => {
    if (state.mode === 'draw') finishDraw();
    else if (state.mode === 'points') pointsDouble(e);
  });
  $('copies-dialog').addEventListener('click', (e) => {
    if (e.target === $('copies-dialog')) $('copies-dialog').hidden = true;
  });
}

// ----- chamfer & fillet
function setEdge(o, style) {
  if (style === 'none') {
    delete o.edgeStyle;
    delete o.edgeSize;
    delete o.edgeWhich;
  } else {
    o.edgeStyle = style;
    o.edgeSize = Math.min(maxEdgeSize(o), o.edgeSize ?? 2);
    o.edgeWhich = o.edgeWhich || (o.type === 'box' ? 'all' : 'topbottom');
  }
  touch(o);
  renderInspector();
  commit();
}

// ----- align, distribute
const boxOf = (o) => {
  const b = worldBox(o);
  return { min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] };
};
function shiftShapes(list, deltas, axis) {
  const i = { x: 0, y: 1, z: 2 }[axis];
  list.forEach((o, n) => {
    o.pos[i] = round3(o.pos[i] + deltas[n]);
    syncView(o);
  });
  afterBulkMove();
}
function alignSelected(axis, mode) {
  const list = movable();
  if (list.length < 2) return notEditable();
  shiftShapes(list, alignDeltas(list.map(boxOf), axis, mode), axis);
}
function distributeSelected(axis) {
  const list = movable();
  if (list.length < 3) return toast('Select at least 3 shapes to space them evenly.');
  shiftShapes(list, distributeDeltas(list.map(boxOf), axis), axis);
}

// ----- copies in a row or grid
function openCopies() {
  const list = movable();
  if (!list.length) return notEditable();
  $('copies-dialog').hidden = false;
  $('copies-across').focus();
}
function makeCopies() {
  if (copiesMode === 'circle') return makeCircleCopies();
  const list = movable();
  const nx = Math.min(20, Math.max(1, Math.round(parseFloat($('copies-across').value) || 1)));
  const ny = Math.min(20, Math.max(1, Math.round(parseFloat($('copies-back').value) || 1)));
  const gap = Math.max(0, parseFloat($('copies-gap').value) || 0);
  if (!list.length) return;
  if (nx * ny === 1) return toast('Pick more than 1 across or back to make copies.');
  if (nx * ny * list.length > 200) return toast('That would make too many shapes (over 200). Try fewer copies.');
  const box = new THREE.Box3();
  list.forEach((o) => box.union(worldBox(o)));
  const size = [box.max.x - box.min.x, box.max.y - box.min.y];
  const offsets = gridOffsets({ countX: nx, countY: ny, gap, size });
  const ext = gridExtent({ countX: nx, countY: ny, gap, size });
  $('copies-dialog').hidden = true;
  const all = new Set(list.map((o) => o.id));
  for (const [dx, dy] of offsets) {
    regroupMap = new Map();
    for (const o of list) {
      const c = { ...o, size: o.size.slice(), pos: [round3(o.pos[0] + dx), round3(o.pos[1] + dy), o.pos[2]], rot: o.rot.slice() };
      delete c.locked;
      if (o.pts) c.pts = o.pts.map((q) => q.slice());
      if (o.group) c.group = regroup(o.group);
      addObject(c, { place: false });
      all.add(c.id);
    }
  }
  selection.clear();
  all.forEach((id) => selection.add(id));
  onSelectionChanged();
  scheduleCuts();
  commit();
  const over = ext[0] > state.plate[0] || ext[1] > state.plate[1];
  toast(over ? 'Copies made, but they are bigger than your printer bed. Use fewer or a smaller gap.' : `Made ${offsets.length * list.length} cop${offsets.length * list.length === 1 ? 'y' : 'ies'}.`);
}

// ----- mirror
const SYMMETRIC = {
  x: ['box', 'roundbox', 'cylinder', 'cone', 'sphere', 'pyramid', 'hexagon', 'ring'],
  y: ['box', 'roundbox', 'cylinder', 'cone', 'sphere', 'pyramid', 'hexagon', 'ring'],
  z: ['box', 'roundbox', 'cylinder', 'sphere', 'hexagon', 'ring'],
};
function looksSameFlipped(o, axis) {
  if (o.rot.some((r) => Math.abs(r) > 0.001)) return false;
  if (!SYMMETRIC[axis].includes(o.type)) return false;
  if (axis === 'z' && o.edgeStyle && !['all', 'topbottom', 'vertical'].includes(o.edgeWhich)) return false;
  return true;
}
function mirrorSelected(axis) {
  const list = movable();
  if (!list.length) return notEditable();
  const i = { x: 0, y: 1, z: 2 }[axis];
  const gb = new THREE.Box3();
  list.forEach((o) => gb.union(worldBox(o)));
  const gc = (gb.min.getComponent(i) + gb.max.getComponent(i)) / 2;
  let baked = 0;
  for (const o of list) {
    if (!looksSameFlipped(o, axis)) {
      const w = buildWorld(M, o, getRings);
      const bb = w.boundingBox();
      const c = [0, 1, 2].map((k) => (bb.min[k] + bb.max[k]) / 2);
      const n = [axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0];
      const t1 = w.translate([-c[0], -c[1], -c[2]]);
      const t2 = t1.mirror(n);
      const t3 = t2.translate(c);
      const b = bakeOne(t3, { name: o.name, mode: o.mode, color: o.color });
      [w, t1, t2, t3].forEach((m) => m.delete());
      b.id = o.id;
      b.meshKey = state.nextMesh++;
      meshStore.set(b.meshKey, b.mesh);
      removeView(o.id);
      state.objects[state.objects.indexOf(o)] = b;
      syncView(b);
      baked++;
    }
  }
  const after = movable();
  if (list.length > 1) for (const o of after) o.pos[i] = round3(2 * gc - o.pos[i]);
  for (const o of after) syncView(o);
  if (!baked && list.length === 1) return toast('That shape looks the same flipped, so nothing changed.');
  onSelectionChanged();
  scheduleCuts();
  updateStatus();
  render();
  commit();
  if (baked) toast('Flipped. Shapes that were not symmetrical became a plain model, so their sizes are now fixed to the Resize handles.');
}

// ----- lay flat
function layFlat() {
  const list = movable();
  if (!list.length) return notEditable();
  const res = buildResult(M, list, getRings);
  if (!res || res.isEmpty()) {
    if (res) res.delete();
    return toast('Nothing solid to lay flat.');
  }
  const { positions, indices } = toBuffers(res);
  const hull = M.Manifold.hull([res]);
  const hb = toBuffers(hull);
  const bb = res.boundingBox();
  res.delete();
  hull.delete();
  const best = bestFlatSide(positions, indices, hb, { angle: settings.overhang });
  if (!best) return toast('Could not find a flat side that this shape can stand on.');
  const down = new THREE.Vector3(0, 0, -1);
  const nrm = new THREE.Vector3(...best.normal).normalize();
  if (nrm.distanceTo(down) < 0.001) return toast('It is already lying on its flattest side.');
  const q = new THREE.Quaternion().setFromUnitVectors(nrm, down);
  const c = new THREE.Vector3((bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2);
  for (const o of list) {
    const p = new THREE.Vector3(...o.pos).sub(c).applyQuaternion(q).add(c);
    const e = new THREE.Euler(rad(o.rot[0]), rad(o.rot[1]), rad(o.rot[2]), 'ZYX');
    const nq = new THREE.Quaternion().setFromEuler(e).premultiply(q);
    e.setFromQuaternion(nq, 'ZYX');
    o.rot = [deg(e.x), deg(e.y), deg(e.z)].map((v) => round3(Math.abs(v) < 1e-6 ? 0 : v));
    o.pos = [round3(p.x), round3(p.y), round3(p.z)];
    syncView(o);
  }
  const box = new THREE.Box3();
  list.forEach((o) => box.union(worldBox(o)));
  for (const o of list) {
    o.pos[2] = round3(o.pos[2] - box.min.z);
    syncView(o);
  }
  afterBulkMove();
  toast(best.stable ? 'Turned onto its flattest side.' : 'Turned onto its best side, but it may still be a little wobbly. Check it in your slicer.');
}

// ----- measure
function clearMeasure() {
  measurePts = [];
  if (measureObj) {
    scene.remove(measureObj);
    measureObj.traverse((c) => c.geometry && c.geometry.dispose());
    measureObj = null;
  }
  const l = $('measure-label');
  if (l) l.hidden = true;
}
function measureClick(e) {
  setRay(e);
  const meshes = [...views.entries()].filter(([id]) => !byId(id)?.hidden).map(([, v]) => v.mesh);
  const hit = raycaster.intersectObjects(meshes, false)[0];
  let p = null;
  if (hit) {
    p = hit.point.clone();
    const pos = hit.object.geometry.attributes.position;
    let bd = Infinity;
    for (const i of [hit.face.a, hit.face.b, hit.face.c]) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, i);
      hit.object.localToWorld(v);
      const d = v.distanceTo(hit.point);
      if (d < bd) {
        bd = d;
        if (d < 2.5) p = v;
      }
    }
  } else {
    const q = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), q) && Math.abs(q.x) <= hx() && Math.abs(q.y) <= hy()) p = q;
  }
  if (!p) return;
  if (measurePts.length >= 2) clearMeasure();
  measurePts.push(p);
  drawMeasure();
}
function drawMeasure() {
  if (measureObj) {
    scene.remove(measureObj);
    measureObj.traverse((c) => c.geometry && c.geometry.dispose());
  }
  measureObj = new THREE.Group();
  const col = 0xff3d00;
  const pts = new THREE.Points(
    new THREE.BufferGeometry().setFromPoints(measurePts),
    new THREE.PointsMaterial({ color: col, size: 9, sizeAttenuation: false, depthTest: false })
  );
  pts.renderOrder = 20;
  measureObj.add(pts);
  const l = $('measure-label');
  if (measurePts.length === 2) {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(measurePts), new THREE.LineBasicMaterial({ color: col, depthTest: false }));
    line.renderOrder = 20;
    measureObj.add(line);
    const [a, b] = measurePts;
    l.innerHTML = `<b>${a.distanceTo(b).toFixed(1)} mm</b> <span>across ${Math.abs(b.x - a.x).toFixed(1)} · back ${Math.abs(b.y - a.y).toFixed(1)} · up ${Math.abs(b.z - a.z).toFixed(1)}</span>`;
    l.hidden = false;
  } else {
    l.innerHTML = 'Now click the second point.';
    l.hidden = false;
  }
  scene.add(measureObj);
  render();
}

// ----- print check
let lastCheck = null;
function clearOverlay() {
  if (!overlay) return;
  scene.remove(overlay);
  overlay.traverse((c) => c.geometry && c.geometry.dispose());
  overlay = null;
  $('overlay-banner').hidden = true;
  render();
}
function showProblems() {
  if (!lastCheck) return;
  clearOverlay();
  overlay = new THREE.Group();
  const add = (tris, color) => {
    if (!tris.length) return;
    const v = new Float32Array(tris.length * 9);
    tris.forEach((t, n) => {
      for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) v[n * 9 + k * 3 + c] = lastCheck.pos[lastCheck.idx[t * 3 + k] * 3 + c];
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(v, 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    m.raycast = () => {};
    overlay.add(m);
  };
  add(lastCheck.thin, 0xe53935);
  add(lastCheck.over, 0xfb8c00);
  scene.add(overlay);
  const parts = [];
  if (lastCheck.thin.length) parts.push('<b style="color:#e53935">Red</b> = too thin');
  if (lastCheck.over.length) parts.push('<b style="color:#fb8c00">Orange</b> = hangs out, may need supports');
  $('overlay-text').innerHTML = parts.length ? parts.join(' · ') : 'No problem spots to show.';
  $('overlay-banner').hidden = false;
  render();
}
function openPrintCheck() {
  if (!M) return;
  const dlg = $('check-dialog');
  const body = $('check-body');
  $('check-show').hidden = true;
  dlg.hidden = false;
  const objs = activeObjects();
  if (!objs.some((o) => o.mode !== 'hole')) {
    body.innerHTML = '<p>Add at least one solid shape first, then run the check again.</p>';
    return;
  }
  body.innerHTML = '<p>Checking your design…</p>';
  setTimeout(() => {
    const res = buildResult(M, objs, getRings);
    if (!res || res.isEmpty()) {
      if (res) res.delete();
      body.innerHTML = '<p>The holes removed everything, so there is nothing to print.</p>';
      return;
    }
    const { positions, indices } = toBuffers(res);
    const parts = res.decompose();
    let floating = 0, outside = 0, below = 0, tiny = 0;
    for (const pt of parts) {
      const b = pt.boundingBox();
      if (b.min[2] > 0.05) floating++;
      else if (b.min[2] < -0.05) below++;
      if (offBed(b)) outside++;
      if (Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) < 3 || pt.volume() < 5) tiny++;
      pt.delete();
    }
    const bb = res.boundingBox();
    res.delete();
    const size = [0, 1, 2].map((k) => bb.max[k] - bb.min[k]);
    const st = meshStats(positions, indices);
    const est = estimatePrint({ volume: st.volume, area: st.area, height: size[2] }, { material: settings.material, infill: settings.infill / 100 });
    const thin = findThinWalls(positions, indices, { minWall: settings.minWall });
    const over = findOverhangs(positions, indices, { angle: settings.overhang });
    lastCheck = { pos: positions, idx: indices, thin: thin.triangles, over: over.triangles };
    const matName = (MATERIALS[settings.material] && MATERIALS[settings.material].label) || settings.material.toUpperCase();
    const items = [];
    const item = (ok, text) => items.push(`<li class="${ok ? 'ok' : 'warn'}"><span>${ok ? '&#x2713;' : '&#x26A0;'}</span><div>${text}</div></li>`);
    item(!floating, floating ? `${floating} piece${floating > 1 ? 's are' : ' is'} floating above the plate. Use <b>Drop to plate</b> on ${floating > 1 ? 'them' : 'it'}.` : 'Everything sits on the plate.');
    if (below) item(false, `${below} piece${below > 1 ? 's go' : ' goes'} below the plate. Use <b>Drop to plate</b>.`);
    item(!outside, outside ? `${outside} piece${outside > 1 ? 's stick' : ' sticks'} out past the printer bed.` : 'Everything fits on the printer bed.');
    if (tooTall(bb.max[2])) item(false, `It is ${bb.max[2].toFixed(0)} mm tall, but your printer can only print ${state.plate[2]} mm high. Make it shorter or lay it down.`);
    item(!tiny, tiny ? `${tiny} tiny piece${tiny > 1 ? 's' : ''} (under 3 mm). ${tiny > 1 ? 'They' : 'It'} may not print or may come off the plate. Did a shape get left behind?` : 'No tiny stray pieces.');
    item(!thin.triangles.length, thin.triangles.length ? `Some walls are thinner than ${settings.minWall} mm (about ${Math.round(thin.area)} mm² of surface). They may not print well. Make them thicker.` : `No walls thinner than ${settings.minWall} mm.`);
    item(!over.triangles.length, over.triangles.length ? `Some parts hang out over nothing (about ${Math.round(over.area)} mm²). Your slicer may need to add supports, or try <b>Lay flat</b>.` : 'No big overhangs. It should print without supports.');
    body.innerHTML = `
      <div class="est">
        <div><small>Size</small><b>${size.map((v) => v.toFixed(1)).join(' × ')} mm</b></div>
        <div><small>Plastic (${matName}, ${settings.infill}% fill)</small><b>about ${est.grams < 10 ? est.grams.toFixed(1) : Math.round(est.grams)} g</b></div>
        <div><small>Print time</small><b>about ${formatDuration(est.minutes)}</b></div>
      </div>
      <p class="help-line" style="margin:6px 0 12px">A rough guess to help you plan. Your slicer will give exact numbers. Change the plastic and fill in Settings.</p>
      <ul class="checks">${items.join('')}</ul>`;
    $('check-show').hidden = !(thin.triangles.length || over.triangles.length);
  }, 40);
}

// ----- image to relief
async function decodeImage(name, bytes) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const mime = { svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' }[ext] || 'image/jpeg';
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  try {
    const im = new Image();
    im.src = url;
    await im.decode();
    let nw = im.naturalWidth || 512;
    let nh = im.naturalHeight || 512;
    const target = ext === 'svg' || Math.max(nw, nh) < 200 ? 256 : MAX_SIDE;
    const sc = Math.min(target / Math.max(nw, nh), ext === 'svg' ? 4 : 2);
    const w = Math.max(8, Math.round(nw * sc));
    const h = Math.max(8, Math.round(nh * sc));
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; // see-through parts count as white (no plastic)
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(im, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    return toGray(px, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function importImage(name, bytes) {
  if (!M) return;
  try {
    toast(`Reading ${name}…`);
    const img = await decodeImage(name, bytes);
    const long = Math.min(60, Math.min(state.plate[0], state.plate[1]) * 0.8);
    const size = img.w >= img.h ? [long, round3((long * img.h) / img.w), 3] : [round3((long * img.w) / img.h), long, 3];
    const imgKey = state.nextMesh++;
    imageStore.set(imgKey, img);
    const label = name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Relief';
    const o = normalizeObject({
      type: 'relief', name: `Relief: ${label}`, mode: 'solid', color: COLORS[state.objects.length % COLORS.length],
      size, pos: [0, 0, size[2] / 2], rot: [0, 0, 0], img, imgKey, threshold: 128, invert: false, lockAspect: true,
    });
    const rings = reliefRings(img, { width: size[0], height: size[1], threshold: 128, invert: false });
    addObject(o);
    selection.clear();
    selection.add(o.id);
    onSelectionChanged();
    scheduleCuts();
    commit();
    toast(
      rings.length
        ? `Made a relief from "${label}". Dark parts are raised. Use the cut-off slider if it looks wrong.`
        : 'Nothing was found in that picture. Try a picture with dark shapes on a light background, or the "Raise the light parts" box.'
    );
  } catch (err) {
    window.alert('Sorry, that picture could not be read. Try a PNG or JPG image.');
  }
}

// ---------------------------------------------------------------------------------------------
// 1.2.0: groups, snap guides, circle copies, hollow, fit, brim, cut in half, drawing, cookie cutters
// ---------------------------------------------------------------------------------------------
function groupSelected() {
  const list = movable();
  if (list.length < 2) return toast('Pick 2 or more shapes to group them (hold Shift and click).');
  const g = nextGroupId();
  list.forEach((o) => (o.group = g));
  onSelectionChanged();
  commit();
  toast(`Grouped ${list.length} shapes. Clicking any of them now picks the whole group.`);
}
function ungroupSelected() {
  const list = selected().filter((o) => o.group);
  if (!list.length) return toast('Nothing to ungroup. Those shapes are not in a group.');
  const groups = new Set(list.map((o) => o.group));
  state.objects.forEach((o) => groups.has(o.group) && delete o.group);
  onSelectionChanged();
  commit();
  toast('Ungrouped. Each shape can be picked on its own again.');
}

// ----- snap guides while dragging: line up edges and centres with other shapes and the plate
let guideObj = null;
function startGuides(d) {
  if (!settings.snapGuides) return;
  const box = new THREE.Box3();
  for (const id of d.origins.keys()) box.union(worldBox(byId(id)));
  d.gBox = box;
  d.gOthers = activeObjects()
    .filter((o) => !d.origins.has(o.id) && views.get(o.id))
    .map((o) => worldBox(o));
  d.gOthers.push(new THREE.Box3(new THREE.Vector3(-hx(), -hy(), 0), new THREE.Vector3(hx(), hy(), 0)));
}
function guideSnap(d, rawDx, rawDy, dx, dy) {
  if (!d.gBox) return [dx, dy];
  const th = camera.position.distanceTo(orbit.target) * 0.012;
  const lines = [];
  const out = [dx, dy];
  ['x', 'y'].forEach((ax, i) => {
    const raw = i ? rawDy : rawDx;
    const mv = [d.gBox.min[ax], (d.gBox.min[ax] + d.gBox.max[ax]) / 2, d.gBox.max[ax]].map((v) => v + raw);
    let best = null;
    for (const b of d.gOthers) {
      const ov = [b.min[ax], (b.min[ax] + b.max[ax]) / 2, b.max[ax]];
      for (const m of mv)
        for (const v of ov) {
          const diff = v - m;
          if (Math.abs(diff) < th && (!best || Math.abs(diff) < Math.abs(best.diff))) best = { diff, v, b };
        }
    }
    if (best) {
      out[i] = raw + best.diff;
      lines.push({ ax, v: best.v, b: best.b });
    }
  });
  clearGuides();
  if (lines.length) {
    const pts = [];
    const moved = d.gBox.clone().translate(new THREE.Vector3(out[0], out[1], 0));
    for (const { ax, v, b } of lines) {
      const o = ax === 'x' ? 'y' : 'x';
      const lo = Math.min(moved.min[o], b.min[o]) - 6;
      const hi = Math.max(moved.max[o], b.max[o]) + 6;
      const z = 0.15;
      if (ax === 'x') pts.push(new THREE.Vector3(v, lo, z), new THREE.Vector3(v, hi, z));
      else pts.push(new THREE.Vector3(lo, v, z), new THREE.Vector3(hi, v, z));
    }
    guideObj = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0xff2d95, depthTest: false })
    );
    guideObj.renderOrder = 30;
    scene.add(guideObj);
  }
  return out;
}
function clearGuides() {
  if (!guideObj) return;
  scene.remove(guideObj);
  guideObj.geometry.dispose();
  guideObj = null;
  render();
}

// ----- copies around a circle
let copiesMode = 'grid';
function setCopiesMode(m) {
  copiesMode = m;
  document.querySelectorAll('[data-copies]').forEach((b) => b.classList.toggle('active', b.dataset.copies === m));
  $('copies-grid').hidden = m !== 'grid';
  $('copies-circle').hidden = m !== 'circle';
}
function makeCircleCopies() {
  const list = movable();
  if (!list.length) return;
  const n = Math.min(72, Math.max(2, Math.round(parseFloat($('circle-count').value) || 2)));
  const radius = Math.max(1, parseFloat($('circle-radius').value) || 30);
  const face = $('circle-face').checked;
  if (n * list.length > 200) return toast('That would make too many shapes (over 200). Try fewer copies.');
  const box = new THREE.Box3();
  list.forEach((o) => box.union(worldBox(o)));
  const c = box.getCenter(new THREE.Vector3());
  const cx = c.x - radius;
  const cy = c.y;
  $('copies-dialog').hidden = true;
  const all = new Set(list.map((o) => o.id));
  for (const { dx, dy, angle } of circleOffsets({ count: n, radius })) {
    regroupMap = new Map();
    const a = rad(angle);
    for (const o of list) {
      const copy = { ...o, size: o.size.slice(), rot: o.rot.slice() };
      delete copy.locked;
      if (o.pts) copy.pts = o.pts.map((q) => q.slice());
      if (o.group) copy.group = regroup(o.group);
      if (face) {
        const px = o.pos[0] - cx;
        const py = o.pos[1] - cy;
        copy.pos = [round3(cx + px * Math.cos(a) - py * Math.sin(a)), round3(cy + px * Math.sin(a) + py * Math.cos(a)), o.pos[2]];
        let z = o.rot[2] + angle;
        z = ((((z + 180) % 360) + 360) % 360) - 180;
        copy.rot[2] = round3(z);
      } else copy.pos = [round3(o.pos[0] + dx), round3(o.pos[1] + dy), o.pos[2]];
      addObject(copy, { place: false });
      all.add(copy.id);
    }
  }
  selection.clear();
  all.forEach((id) => selection.add(id));
  onSelectionChanged();
  scheduleCuts();
  commit();
  const b = new THREE.Box3();
  selected().forEach((o) => b.union(worldBox(o)));
  const over = offBed({ min: [b.min.x, b.min.y], max: [b.max.x, b.max.y] });
  toast(over ? 'Copies made, but some stick out past your printer bed. Try a smaller circle.' : `Made ${(n - 1) * list.length} copies around a circle.`);
}

// ----- hollow, fit gap, brim
function setHollow(o, on) {
  if (on) {
    const most = maxHollow(o);
    if (most < 0.8) return toast('This shape is too small to hollow out.');
    o.hollow = Math.min(2, round3(most));
    touch(o);
    renderInspector();
    commit();
    toast(`Hollowed out with ${o.hollow} mm walls. Tick "Open top" for a cup or pot.`);
  } else {
    delete o.hollow;
    delete o.openTop;
    delete o.drain;
    touch(o);
    renderInspector();
    commit();
  }
}
function fitGap(o, sign) {
  if (o.locked) return notEditable();
  const g = settings.fitGap;
  o.size[0] = Math.max(0.1, round3(o.size[0] + sign * 2 * g));
  o.size[1] = Math.max(0.1, round3(o.size[1] + sign * 2 * g));
  touch(o);
  commit();
  toast(`${sign > 0 ? 'Added' : 'Took off'} ${g} mm on each side. It is now ${o.size[0]} × ${o.size[1]} mm.`);
}
function storeMesh(b) {
  b.meshKey = state.nextMesh++;
  meshStore.set(b.meshKey, b.mesh);
  return b;
}
function addBrim() {
  const list = movable();
  if (!list.length) return notEditable();
  const res = buildResult(M, list, getRings);
  if (!res || res.isEmpty()) {
    if (res) res.delete();
    return toast('Nothing solid to add a brim to.');
  }
  const brim = makeBrim(M, res, { width: settings.brimWidth });
  res.delete();
  if (!brim) return toast('This does not touch the plate, so a brim would not help. Use Drop to plate first.');
  const b = storeMesh(bakeOne(brim, { name: 'Brim', mode: 'solid', color: list.find((o) => o.mode !== 'hole')?.color || COLORS[0] }));
  brim.delete();
  addObject(b, { place: false });
  scheduleCuts();
  updateStatus();
  render();
  commit();
  toast(`Added a ${settings.brimWidth} mm brim. It is a separate shape called "Brim", so you can delete it, or snap it off after printing.`);
}

// ----- cut in half
let cutState = null;
let cutPlane = null;
function openCut() {
  const list = movable();
  if (!list.length) return notEditable();
  const box = new THREE.Box3();
  list.forEach((o) => box.union(worldBox(o)));
  cutState = { ids: list.map((o) => o.id), box, axis: 'z' };
  $('cut-dialog').hidden = false;
  // start with the direction that is too big for the printer, if any; otherwise cut across the height
  const s = box.getSize(new THREE.Vector3());
  setCutAxis(s.x > state.plate[0] ? 'x' : s.y > state.plate[1] ? 'y' : 'z');
}
function setCutAxis(a) {
  if (!cutState) return;
  cutState.axis = a;
  document.querySelectorAll('[data-cutaxis]').forEach((b) => b.classList.toggle('active', b.dataset.cutaxis === a));
  const lo = cutState.box.min[a];
  const hi = cutState.box.max[a];
  for (const el of [$('cut-at'), $('cut-num')]) {
    el.min = round3(lo + 0.5);
    el.max = round3(hi - 0.5);
    el.step = 0.5;
    el.value = round3((lo + hi) / 2);
  }
  drawCutPlane();
}
function drawCutPlane() {
  if (cutPlane) {
    scene.remove(cutPlane);
    cutPlane.traverse((x) => x.geometry && x.geometry.dispose());
  }
  const b = cutState.box;
  const a = cutState.axis;
  const at = parseFloat($('cut-at').value);
  const s = b.getSize(new THREE.Vector3()).addScalar(16);
  const c = b.getCenter(new THREE.Vector3());
  let g;
  if (a === 'z') g = new THREE.PlaneGeometry(s.x, s.y);
  else if (a === 'x') g = new THREE.PlaneGeometry(s.z, s.y).rotateY(Math.PI / 2);
  else g = new THREE.PlaneGeometry(s.x, s.z).rotateX(Math.PI / 2);
  cutPlane = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xff3d00, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color: 0xff3d00, depthTest: false }));
  edge.renderOrder = 26;
  cutPlane.add(edge);
  cutPlane.position.copy(c);
  cutPlane.position[a] = at;
  cutPlane.renderOrder = 25;
  scene.add(cutPlane);
  render();
}
function closeCut() {
  $('cut-dialog').hidden = true;
  if (cutPlane) {
    scene.remove(cutPlane);
    cutPlane.geometry.dispose();
    cutPlane = null;
  }
  cutState = null;
  render();
}
function doCut() {
  if (!cutState) return;
  const list = cutState.ids.map(byId).filter(Boolean);
  const at = parseFloat($('cut-num').value);
  const res = buildResult(M, list, getRings);
  if (!res || res.isEmpty()) {
    if (res) res.delete();
    return toast('Nothing solid to cut.');
  }
  const wantPins = $('cut-pins').checked;
  const r = cutInHalf(M, res, cutState.axis, at, { pins: wantPins });
  res.delete();
  if (!r) return toast('That cut line misses the model. Move the slider so the orange plane goes through it.');
  const base = list.length === 1 ? list[0].name : 'Model';
  const color = list.find((o) => o.mode !== 'hole')?.color || COLORS[0];
  closeCut();
  for (const o of list) {
    removeView(o.id);
    state.objects = state.objects.filter((x) => x.id !== o.id);
  }
  selection.clear();
  r.halves.forEach((h, k) => {
    const b = storeMesh(bakeOne(h, { name: `${base} part ${k + 1}`, mode: 'solid', color }));
    h.delete();
    addObject(b);
    selection.add(b.id);
  });
  for (let k = 0; k < r.pins; k++)
    addObject(normalizeObject({ type: 'cylinder', name: `Pin ${k + 1}`, color, size: [r.pinD, r.pinD, r.pinLen], pos: [0, 0, r.pinLen / 2] }));
  onSelectionChanged();
  scheduleCuts();
  updateStatus();
  commit();
  toast(
    r.pins
      ? `Cut into 2 parts, laid cut side down. Also print the ${r.pins} pins and push them into the holes to line the parts up (a drop of glue helps).`
      : `Cut into 2 parts, laid cut side down so they print without supports.${wantPins ? ' The walls were too thin for pins, so none were added.' : ''}`
  );
}

// ----- draw an outline and extrude it
const drawPts = [];
let drawObj = null;
let drawCursor = null;
function platePoint(e, z = 0) {
  setRay(e);
  const p = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -z), p)) return null;
  const sn = state.snap || 0;
  if (sn) {
    p.x = Math.round(p.x / sn) * sn;
    p.y = Math.round(p.y / sn) * sn;
  }
  return p;
}
function toScreen(v) {
  const p = v.clone().project(camera);
  const r = canvas.getBoundingClientRect();
  return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
}
function drawClick(e) {
  const p = platePoint(e);
  if (!p) return;
  if (drawPts.length >= 3) {
    const [fx, fy] = toScreen(drawPts[0]);
    if (Math.hypot(fx - e.clientX, fy - e.clientY) < 12) return finishDraw();
  }
  const last = drawPts[drawPts.length - 1];
  if (last && last.distanceTo(p) < 0.2) return;
  drawPts.push(p);
  drawPreview();
}
function drawHover(e) {
  drawCursor = platePoint(e);
  if (drawPts.length) drawPreview();
}
function drawPreview() {
  if (drawObj) {
    scene.remove(drawObj);
    drawObj.traverse((c) => c.geometry && c.geometry.dispose());
    drawObj = null;
  }
  if (!drawPts.length) return render();
  drawObj = new THREE.Group();
  const lift = (v) => new THREE.Vector3(v.x, v.y, 0.2);
  const line = drawPts.map(lift);
  if (drawCursor && state.mode === 'draw') line.push(lift(drawCursor));
  const mat = { depthTest: false };
  if (line.length > 1) drawObj.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(line), new THREE.LineBasicMaterial({ color: 0xff3d00, ...mat })));
  drawObj.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(drawPts.map(lift)), new THREE.PointsMaterial({ color: 0xff3d00, size: 8, sizeAttenuation: false, ...mat })));
  drawObj.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints([lift(drawPts[0])]), new THREE.PointsMaterial({ color: 0x00c853, size: 13, sizeAttenuation: false, ...mat })));
  drawObj.traverse((c) => (c.renderOrder = 30));
  scene.add(drawObj);
  render();
}
function clearDraw() {
  drawPts.length = 0;
  drawCursor = null;
  drawPreview();
}
function finishDraw() {
  if (drawPts.length < 3) return toast('Click at least 3 corners on the plate first.');
  const xs = drawPts.map((p) => p.x);
  const ys = drawPts.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const w = maxX - minX;
  const d = maxY - minY;
  if (w < 1 || d < 1) return toast('That drawing is too thin. Spread the corners out a bit more.');
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const pts = drawPts.map((p) => [(p.x - cx) / w, (p.y - cy) / d]);
  state.counters.outline = (state.counters.outline || 0) + 1;
  const o = normalizeObject({
    type: 'outline', name: `Drawing ${state.counters.outline}`, mode: 'solid', color: COLORS[state.objects.length % COLORS.length],
    pts, size: [round3(w), round3(d), 10], pos: [round3(cx), round3(cy), 5], rot: [0, 0, 0],
  });
  setToolMode('move');
  addObject(o, { place: false });
  selection.clear();
  selection.add(o.id);
  onSelectionChanged();
  scheduleCuts();
  commit();
  toast('Made a shape from your drawing. Change its height on the right, or press Edit points to move the corners.');
}

// ----- edit the corners of a drawn outline
let editId = null;
let ptHandles = null;
let ptDrag = null;
function startEditPoints(o) {
  if (o.rot.some((r) => Math.abs(r) > 0.001)) return toast('Set its rotation back to 0 first, then edit the points.');
  if (o.locked) return notEditable();
  setToolMode('points');
  editId = o.id;
  $('points-banner').hidden = false;
  drawHandles();
}
function stopEditPoints() {
  editId = null;
  ptDrag = null;
  orbit.enabled = true;
  $('points-banner').hidden = true;
  if (ptHandles) {
    scene.remove(ptHandles);
    ptHandles.traverse((c) => c.geometry && c.geometry.dispose());
    ptHandles = null;
  }
  render();
}
function handleSpots(o) {
  const z = o.pos[2] + o.size[2] / 2 + 0.1;
  const main = o.pts.map(([x, y]) => new THREE.Vector3(o.pos[0] + x * o.size[0], o.pos[1] + y * o.size[1], z));
  const mids = main.map((p, i) => p.clone().add(main[(i + 1) % main.length]).multiplyScalar(0.5));
  return { main, mids, z };
}
function drawHandles() {
  const o = byId(editId);
  if (ptHandles) {
    scene.remove(ptHandles);
    ptHandles.traverse((c) => c.geometry && c.geometry.dispose());
  }
  if (!o || o.type !== 'outline') {
    ptHandles = null;
    if (state.mode === 'points') setToolMode('move');
    return;
  }
  const { main, mids } = handleSpots(o);
  ptHandles = new THREE.Group();
  ptHandles.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(mids), new THREE.PointsMaterial({ color: 0xffffff, size: 8, sizeAttenuation: false, depthTest: false })));
  ptHandles.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(main), new THREE.PointsMaterial({ color: 0xff3d00, size: 12, sizeAttenuation: false, depthTest: false })));
  ptHandles.traverse((c) => (c.renderOrder = 30));
  scene.add(ptHandles);
  render();
}
function nearest(list, e, maxPx) {
  let best = -1;
  let bd = maxPx;
  list.forEach((p, i) => {
    const [x, y] = toScreen(p);
    const d = Math.hypot(x - e.clientX, y - e.clientY);
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}
function pointsDown(e) {
  const o = byId(editId);
  if (!o) return false;
  const { main, mids } = handleSpots(o);
  let i = nearest(main, e, 11);
  if (i < 0) {
    const m = nearest(mids, e, 9);
    if (m < 0) return false;
    const a = o.pts[m];
    const b = o.pts[(m + 1) % o.pts.length];
    o.pts.splice(m + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    i = m + 1;
  }
  ptDrag = { i, moved: false };
  orbit.enabled = false;
  canvas.setPointerCapture(e.pointerId);
  drawHandles();
  return true;
}
function pointsMove(e) {
  const o = byId(editId);
  if (!o) return;
  const p = platePoint(e, o.pos[2] + o.size[2] / 2);
  if (!p) return;
  o.pts[ptDrag.i] = [(p.x - o.pos[0]) / o.size[0], (p.y - o.pos[1]) / o.size[1]];
  ptDrag.moved = true;
  touch(o);
  drawHandles();
}
function renormalize(o) {
  const w = o.pts.map(([x, y]) => [o.pos[0] + x * o.size[0], o.pos[1] + y * o.size[1]]);
  const xs = w.map((p) => p[0]);
  const ys = w.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const sx = Math.max(0.5, maxX - minX);
  const sy = Math.max(0.5, maxY - minY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  o.pts = w.map(([x, y]) => [round3((x - cx) / sx), round3((y - cy) / sy)]);
  o.size[0] = round3(sx);
  o.size[1] = round3(sy);
  o.pos[0] = round3(cx);
  o.pos[1] = round3(cy);
}
function pointsUp() {
  const o = byId(editId);
  ptDrag = null;
  orbit.enabled = true;
  if (!o) return;
  renormalize(o);
  touch(o);
  drawHandles();
  commit();
}
function pointsDouble(e) {
  const o = byId(editId);
  if (!o) return;
  const i = nearest(handleSpots(o).main, e, 11);
  if (i < 0) return;
  if (o.pts.length <= 3) return toast('A shape needs at least 3 corners.');
  o.pts.splice(i, 1);
  renormalize(o);
  touch(o);
  drawHandles();
  commit();
}

// ----- cookie cutter
function makeCutter(o) {
  if (o.type !== 'relief' && o.type !== 'outline') return;
  if (o.locked) return notEditable();
  o.cutFrom = o.type;
  o.type = 'cutter';
  o.size[2] = 15;
  o.cutWall = 1;
  o.rimWidth = 4;
  o.rimHeight = 2;
  o.pos[2] = 7.5;
  o.rot = [0, 0, 0];
  o.mode = 'solid';
  o.name = 'Cookie cutter';
  delete o.hollow;
  delete o.openTop;
  delete o.drain;
  touch(o);
  renderInspector();
  commit();
  toast('Made a cookie cutter: a thin blade with a wide rim at the bottom. Change the sizes on the right.');
}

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
  imageStore.clear();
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
  const solids = activeObjects().filter((o) => o.mode !== 'hole' && views.get(o.id));
  $('empty-hint').style.display = state.objects.length ? 'none' : '';

  let hint;
  if (state.mode === 'measure') hint = 'Measure: click one point on your model or the plate, then a second point. Esc stops measuring.';
  else if (state.mode === 'draw') hint = 'Draw: click on the plate to add corners. Click the first dot (or press Enter) to finish. Backspace undoes a dot, Esc stops.';
  else if (state.mode === 'points') hint = 'Edit points: drag a dot to move it, drag a small dot to add a corner, double-click a dot to remove it. Esc or Done when finished.';
  else if (!selection.size) hint = 'Click a shape to select it. Drag empty space to look around · scroll to zoom · right-drag to slide the view.';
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
  let pill;
  if (offBed({ min: [box.min.x, box.min.y], max: [box.max.x, box.max.y] })) {
    pill = '<span class="pill warn">⚠ Sticks out past the printer bed</span>';
  } else if (tooTall(box.max.z)) {
    pill = '<span class="pill warn">⚠ Taller than your printer can print</span>';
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
  const images = {};
  for (const o of state.objects)
    if (usesImage(o) && o.img && !images[o.imgKey]) images[o.imgKey] = { w: o.img.w, h: o.img.h, g: toB64(o.img.gray) };
  const data = JSON.stringify(
    {
      app: 'novelty-editor', version: 4, images, name: state.name, plate: state.plate, objects: state.objects, meshes,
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
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'svg']);
const IMAGE_FILTER = { name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'svg'] };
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
  } else if (IMAGE_EXT.has(ext)) {
    importImage(name, bytes);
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
    if (size[0] > state.plate[0] || size[1] > state.plate[1]) msg += ' That is bigger than your printer bed. Use Resize or the size boxes.';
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
    const imgs = new Map();
    for (const [k, im] of Object.entries(d.images || {}))
      if (im && im.w > 0 && im.h > 0) imgs.set(Number(k), { w: im.w, h: im.h, gray: fromB64(im.g, Uint8Array) });
    const allowed = new Set([...SHAPE_ORDER, ...EXTRA_TYPES]);
    const objects = [];
    let maxId = 0;
    for (const raw of d.objects) {
      if (!raw || !allowed.has(raw.type)) continue;
      if (raw.type === 'mesh' && !store.has(raw.meshKey)) continue;
      if (usesImage(raw) && !(imgs.get(raw.imgKey) && imgs.get(raw.imgKey).gray.length === imgs.get(raw.imgKey).w * imgs.get(raw.imgKey).h)) continue;
      const o = normalizeObject(raw);
      if (usesImage(o)) o.img = imgs.get(raw.imgKey);
      if (o.type === 'mesh') o.mesh = store.get(raw.meshKey);
      o.id = Number.isFinite(raw.id) ? raw.id : maxId + 1;
      maxId = Math.max(maxId, o.id);
      objects.push(o);
    }
    const plate = normPlate(d.plate) || state.plate;
    meshStore.clear();
    for (const [k, v] of store) meshStore.set(k, v);
    imageStore.clear();
    for (const [k, v] of imgs) imageStore.set(k, v);
    const maxKey = Math.max(0, ...store.keys(), ...imgs.keys());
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
  const objs = activeObjects();
  const hiddenCount = state.objects.length - objs.length;
  if (hiddenCount && !window.confirm(`${hiddenCount} hidden shape${hiddenCount > 1 ? 's' : ''} will be left out of the file.\n\nExport anyway?`)) return;
  let bytes;
  if (format === 'glb') {
    const parts = buildColoredParts(M, objs, getRings);
    if (!parts.length) {
      toast('Nothing to export yet. Add at least one solid shape first.');
      return;
    }
    bytes = writeGLB(parts.map((p) => ({ name: p.name, color: p.color, ...toBuffers(p.manifold) })), state.name);
    parts.forEach((p) => p.manifold.delete());
  } else {
    const res = buildResult(M, objs, getRings);
    if (!res || res.isEmpty()) {
      if (res) res.delete();
      toast('Nothing to export yet. Add at least one solid shape first.');
      return;
    }
    if (fmt.forPrinting) {
      // Check each separate piece the way a slicer would.
      const parts = res.decompose();
      let floating = 0;
      let outside = 0;
      for (const p of parts) {
        const b = p.boundingBox();
        if (b.min[2] > 0.05) floating++;
        if (offBed(b)) outside++;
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
    else if (format === '3mf') {
      // keep colours: one piece per colour (falls back to a single piece when everything is one colour)
      const pieces = buildColorPieces(M, objs, getRings);
      bytes =
        pieces.length > 1
          ? write3MFParts(pieces.map((p) => ({ name: p.name, color: p.color, ...toBuffers(p.manifold) })), state.name)
          : write3MFParts([{ name: state.name, color: pieces[0] ? pieces[0].color : '#808080', ...toBuffers(res) }], state.name);
      pieces.forEach((p) => p.manifold.delete());
    }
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
function showPlateChoice() {
  const [w, d, h] = state.plate;
  const preset = PLATES.find((p) => p.size === w && p.size === d);
  const custom = preset ? 'Custom size…' : `Custom: ${w} × ${d}${h ? ' × ' + h : ''} mm`;
  $('plate').innerHTML =
    PLATES.map((p) => `<option value="${p.size}">${p.label}</option>`).join('') + `<option value="custom">${custom}</option>`;
  $('plate').value = preset ? String(preset.size) : 'custom';
}
function openBedDialog() {
  const [w, d, h] = state.plate;
  $('bed-w').value = w;
  $('bed-d').value = d;
  $('bed-h').value = h || '';
  $('bed-dialog').hidden = false;
  $('bed-w').focus();
}
function setPlate(p) {
  state.plate = p;
  settings.bed = p;
  saveSettings();
  buildPlate();
  showPlateChoice();
  updateStatus();
  setCameraView('home');
  commit();
}

function buildTopBar() {
  const remembered = normPlate(settings.bed);
  if (remembered) {
    state.plate = remembered;
    buildPlate();
  }
  showPlateChoice();
  $('plate').addEventListener('change', () => {
    const v = $('plate').value;
    if (v === 'custom') return openBedDialog();
    const p = PLATES.find((x) => String(x.size) === v);
    setPlate([p.size, p.size, p.h]);
  });
  $('bed-cancel').onclick = () => {
    $('bed-dialog').hidden = true;
    showPlateChoice();
  };
  $('bed-ok').onclick = () => {
    const p = normPlate([$('bed-w').value, $('bed-d').value, $('bed-h').value || 0]);
    if (!p) return toast('Type a width and a depth (at least 20 mm).');
    $('bed-dialog').hidden = true;
    setPlate(p);
  };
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
  $('btn-relief').onclick = async () => {
    const f = await pickFile([IMAGE_FILTER]);
    if (f) handleFile(f.name, f.bytes);
  };
  buildExtras();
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
    else if (!$('copies-dialog').hidden) $('copies-dialog').hidden = true;
    else if (!$('bed-dialog').hidden) $('bed-cancel').click();
    else if (!$('check-dialog').hidden) $('check-dialog').hidden = true;
    else if (!$('settings-dialog').hidden) $('settings-dialog').hidden = true;
    else if (!$('export-dialog').hidden) $('export-dialog').hidden = true;
    else if (!$('welcome').hidden) closeWelcome();
    else if (!$('cut-dialog').hidden) closeCut();
    else if (state.mode === 'draw' && drawPts.length) clearDraw(true);
    else if (state.mode === 'measure' || state.mode === 'draw' || state.mode === 'points') setToolMode('move');
    else if (overlay) clearOverlay();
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
    state.objects.filter((o) => !o.hidden && !o.locked).forEach((o) => selection.add(o.id));
    onSelectionChanged();
    return;
  }
  if (mod && e.key.toLowerCase() === 'g') { e.preventDefault(); e.shiftKey ? ungroupSelected() : groupSelected(); return; }
  if (state.mode === 'draw') {
    if (e.key === 'Enter') { e.preventDefault(); finishDraw(); return; }
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); drawPts.pop(); drawPreview(); return; }
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
  if (e.key === '1') return setToolMode('move');
  if (e.key === '2') return setToolMode('scale');
  if (e.key === '3') return setToolMode('rotate');
  if (e.key === '4') return setToolMode('measure');
  if (e.key === '5') return setToolMode('draw');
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
  $('set-material').innerHTML = Object.entries(MATERIALS).map(([k, m]) => `<option value="${k}">${m.label || k.toUpperCase()}</option>`).join('');
  $('set-material').value = settings.material;
  $('set-infill').value = settings.infill;
  $('set-minwall').value = settings.minWall;
  $('set-material').onchange = (e) => { settings.material = e.target.value; saveSettings(); };
  $('set-fitgap').value = settings.fitGap;
  $('set-brim').value = settings.brimWidth;
  $('set-guides').checked = settings.snapGuides;
  const numSet = (id, key, lo, hi, d) => ($(id).onchange = (e) => {
    const v = Math.min(hi, Math.max(lo, parseFloat(e.target.value)));
    settings[key] = Number.isFinite(v) ? v : d;
    e.target.value = settings[key];
    saveSettings();
  });
  numSet('set-fitgap', 'fitGap', 0.05, 1, 0.2);
  numSet('set-brim', 'brimWidth', 1, 20, 5);
  $('set-guides').onchange = (e) => { settings.snapGuides = e.target.checked; saveSettings(); };
  $('set-infill').onchange = (e) => {
    const v = Math.min(100, Math.max(0, parseFloat(e.target.value)));
    settings.infill = Number.isFinite(v) ? v : 15;
    e.target.value = settings.infill;
    saveSettings();
  };
  $('set-minwall').onchange = (e) => {
    const v = Math.min(5, Math.max(0.2, parseFloat(e.target.value)));
    settings.minWall = Number.isFinite(v) ? v : 0.8;
    e.target.value = settings.minWall;
    saveSettings();
  };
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
  window.__ne = { scene, setPlate, groupSelected, ungroupSelected, finishDraw, drawPts, doCut, addBrim, fitGap, makeCutter, setHollow, startEditPoints, syncView, handleFile, loadProjectText, setToolMode, undo, redo, activeObjects, imageStore, settings, applyTheme, updateState: () => updateState, camera, state, selection, addShape, M, views, exportSTL, exportAs, importModelFile, meshStore, pivot, tc, refreshGroupPivot, applyGroupTransform, combineSelected, buildResult: () => buildResult(M, state.objects, getRings) };
}

start();
