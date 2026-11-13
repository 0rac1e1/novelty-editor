// What's new. Add a new entry at the TOP for every release (newest first).
// The newest entry's version must match package.json (npm test checks this).
export const CHANGELOG = [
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
