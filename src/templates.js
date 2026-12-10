// Starter designs for beginners. Sizes are in millimetres; everything sits on the plate (z = 0).

export const TEMPLATES = [
  {
    id: 'keychain',
    title: 'Name keychain',
    blurb: 'Plate + raised text + a hole for the ring',
    name: 'Keychain',
    objects: [
      { name: 'Tag', type: 'roundbox', mode: 'solid', color: '#4f8ef7', size: [60, 26, 4], radius: 8, pos: [0, 0, 2] },
      {
        name: 'Name', type: 'text', mode: 'solid', color: '#ffca28', text: 'NAME', font: 'sans', fontSize: 13,
        size: [1, 1, 2], pos: [5, 0, 5],
      },
      { name: 'Ring hole', type: 'cylinder', mode: 'hole', color: '#9aa7b5', size: [6, 6, 12], pos: [-22, 0, 2] },
    ],
  },
  {
    id: 'cup',
    title: 'Pencil cup',
    blurb: 'A tube with a hole cut out of the middle',
    name: 'Pencil cup',
    objects: [
      { name: 'Cup body', type: 'cylinder', mode: 'solid', color: '#66bb6a', size: [70, 70, 80], pos: [0, 0, 40] },
      { name: 'Inside (hole)', type: 'cylinder', mode: 'hole', color: '#9aa7b5', size: [64, 64, 90], pos: [0, 0, 48] },
    ],
  },
  {
    id: 'phonestand',
    title: 'Phone stand',
    blurb: 'A tilted back rest and a lip to hold your phone',
    name: 'Phone stand',
    objects: [
      { name: 'Base', type: 'roundbox', mode: 'solid', color: '#4f8ef7', size: [80, 70, 6], radius: 6, pos: [0, 0, 3] },
      { name: 'Back rest', type: 'box', mode: 'solid', color: '#4f8ef7', size: [80, 6, 75], pos: [0, 16, 38], rot: [-18, 0, 0] },
      { name: 'Front lip', type: 'box', mode: 'solid', color: '#4f8ef7', size: [80, 6, 14], pos: [0, -24, 7] },
      { name: 'Cable slot', type: 'box', mode: 'hole', color: '#9aa7b5', size: [16, 12, 12], pos: [0, -24, 12] },
    ],
  },
  {
    id: 'plantpot',
    title: 'Plant pot',
    blurb: 'A hollow pot with a drain hole, plus a saucer',
    name: 'Plant pot',
    objects: [
      {
        name: 'Pot', type: 'cylinder', mode: 'solid', color: '#66bb6a', size: [80, 80, 75], pos: [-50, 0, 37.5],
        hollow: 2.4, openTop: true, drain: true,
      },
      { name: 'Saucer', type: 'cylinder', mode: 'solid', color: '#66bb6a', size: [94, 94, 10], pos: [56, 0, 5], hollow: 2, openTop: true },
    ],
  },
  {
    id: 'namesign',
    title: 'Desk name sign',
    blurb: 'A standing sign with raised letters',
    name: 'Name sign',
    objects: [
      { name: 'Foot', type: 'box', mode: 'solid', color: '#ab47bc', size: [130, 30, 5], pos: [0, 0, 2.5] },
      { name: 'Sign', type: 'roundbox', mode: 'solid', color: '#ab47bc', size: [120, 45, 4], radius: 6, pos: [0, 0, 27], rot: [90, 0, 0] },
      {
        name: 'Name', type: 'text', mode: 'solid', color: '#ffca28', text: 'NAME', font: 'sans', fontSize: 18,
        size: [1, 1, 2], pos: [0, -3, 27], rot: [90, 0, 0],
      },
    ],
  },
  {
    id: 'drawerlabel',
    title: 'Drawer label',
    blurb: 'A thin tag with raised text and two pin holes',
    name: 'Drawer label',
    objects: [
      { name: 'Label', type: 'roundbox', mode: 'solid', color: '#ffffff', size: [60, 22, 2.5], radius: 3, pos: [0, 0, 1.25] },
      {
        name: 'Text', type: 'text', mode: 'solid', color: '#212121', text: 'SCREWS', font: 'sans', fontSize: 8,
        size: [1, 1, 1], pos: [0, 0, 3],
      },
      { name: 'Pin hole 1', type: 'cylinder', mode: 'hole', color: '#9aa7b5', size: [3, 3, 10], pos: [-25, 0, 1] },
      { name: 'Pin hole 2', type: 'cylinder', mode: 'hole', color: '#9aa7b5', size: [3, 3, 10], pos: [25, 0, 1] },
    ],
  },
];

export const SHAPE_DEFAULTS = {
  box: { name: 'Box', size: [20, 20, 20] },
  cylinder: { name: 'Cylinder', size: [20, 20, 20] },
  sphere: { name: 'Ball', size: [20, 20, 20] },
  cone: { name: 'Cone', size: [20, 20, 20] },
  roundbox: { name: 'Rounded box', size: [40, 25, 6], radius: 6 },
  pyramid: { name: 'Pyramid', size: [20, 20, 20] },
  wedge: { name: 'Wedge', size: [30, 20, 15] },
  hexagon: { name: 'Hexagon', size: [20, 17.32, 10] },
  ring: { name: 'Ring', size: [30, 30, 6], wall: 4 },
  star: { name: 'Star', size: [30, 30, 5], points: 5 },
  text: { name: 'Text', size: [1, 1, 3], text: 'Hello', font: 'sans', fontSize: 12 },
  heart: { name: 'Heart', size: [30, 27, 5] },
  arrow: { name: 'Arrow', size: [40, 20, 5] },
  gear: { name: 'Gear', size: [40, 40, 6], points: 16 },
  donut: { name: 'Donut', size: [40, 40, 10] },
  capsule: { name: 'Capsule', size: [40, 16, 16] },
  plus: { name: 'Plus', size: [30, 30, 6] },
  roundstar: { name: 'Soft star', size: [30, 30, 5], points: 5 },
  outline: { name: 'Drawing', size: [30, 30, 10] },
  cutter: { name: 'Cookie cutter', size: [60, 60, 15] },
};
