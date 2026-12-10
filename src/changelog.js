// What's new. Add a new entry at the TOP for every release (newest first).
// The newest entry's version must match package.json (npm test checks this).
export const CHANGELOG = [
  {
    version: '1.2.0',
    date: '2026-12-10',
    title: 'Novelty Editor 1.2: draw your own shapes, cookie cutters and more',
    items: [
      { title: 'Your printer bed', text: 'Pick "Custom size" in the bed list and type your printer\'s width, depth and height. Print check now warns if a model is too tall.' },
      { title: 'Draw your own shape', text: 'Press Draw, click corners on the plate, then click the first dot to finish. Edit points lets you drag the corners later.' },
      { title: 'Cookie cutters', text: 'Turn a drawing or a picture into a cookie cutter with a thin blade and a wide rim.' },
      { title: 'Hollow out and cut in half', text: 'Make shapes hollow (with an open top for pots and cups), and cut big models in two with pins that line the parts up.' },
      { title: 'Brim and fit', text: 'Add a brim so tall parts stick to the plate, and make holes or pegs a little bigger or smaller so parts slot together.' },
      { title: 'Groups, circle copies and guide lines', text: 'Group shapes so they move together, make copies around a circle, and see guide lines when edges or centres line up.' },
      { title: 'New shapes and examples', text: 'Heart, arrow, gear, donut, capsule, plus and soft star, and new examples: phone stand, plant pot, desk name sign and drawer label.' },
      { title: 'Colours in 3MF', text: '3MF files now keep each colour as its own part, ready for multicolour printers.' },
      { title: 'New icon', text: 'Novelty Editor has a new app icon.' },
    ],
  },
  {
    version: '1.1.1',
    date: '2026-12-02',
    title: 'Novelty Editor now has a Mac version',
    items: [
      { title: 'Mac installer', text: 'There is now a download for Mac as well as Windows. Nothing changes in how the editor works.' },
    ],
  },
  {
    version: '1.1.0',
    date: '2026-11-16',
    title: 'Novelty Editor 1.1: printing help and easier editing',
    items: [
      { title: 'Print check', text: 'One click checks for thin walls, overhangs, tiny stray pieces and parts floating or off the bed. It also guesses the plastic weight and print time, and can mark problem spots right on your model.' },
      { title: 'Lay flat', text: 'Turns a shape onto its flattest side so it prints without supports.' },
      { title: 'Chamfer and fillet', text: 'Bevel or round the edges of boxes, cylinders and hexagons. Pick the size and which edges.' },
      { title: 'Image to relief', text: 'Turn a logo, drawing or silhouette (PNG, JPG, SVG) into a raised shape for tags and signs.' },
      { title: 'Line up, space out and copy', text: 'Align shapes, space them evenly, and make copies in a row or grid. Flip (mirror) any shape.' },
      { title: 'Lock, hide and a shapes list', text: 'Lock a shape so it cannot be moved by accident, or hide it. The new Your shapes list makes it easy to pick one.' },
      { title: 'Measure', text: 'Click two points on your model to see the distance between them.' },
    ],
  },
  {
    version: '1.0.0',
    date: '2026-11-12',
    title: 'Novelty Editor 1.0',
    items: [
      { title: 'Dark mode', text: 'Switch between light, dark, or match your computer in Settings (the gear button).' },
      { title: 'Automatic updates', text: 'Novelty Editor can keep itself up to date. You will see a short "What\'s new" like this one after each update.' },
      { title: 'Import and export more file types', text: 'Bring in STL, OBJ and 3MF files. Export 3MF, STL, OBJ or GLB.' },
      { title: 'Edit several shapes together', text: 'Select a group with Shift+click, then move, resize or rotate them as one.' },
      { title: '11 building blocks and live holes', text: 'Boxes, cylinders, text, stars and more. Turn any shape into a Hole to carve away what it overlaps.' },
    ],
  },
];

// Compare "1.2.10" style versions. Returns <0, 0 or >0.
export function compareVersions(a, b) {
  const pa = String(a).split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// Entries to show after an update: newer than `last`, up to and including `current`.
export function entriesSince(last, current, log = CHANGELOG) {
  return log.filter((e) => compareVersions(e.version, last) > 0 && compareVersions(e.version, current) <= 0);
}
