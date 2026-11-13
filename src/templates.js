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
};
