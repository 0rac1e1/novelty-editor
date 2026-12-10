# Novelty Editor 1.0

A beginner-friendly 3D design app for 3D-printing hobbyists. Snap together simple shapes, cut with
"holes", add text, bring in existing models, and export for your slicer (Cura, PrusaSlicer, Bambu Studio...).

## Run it

You need [Node.js](https://nodejs.org) (version 20 or newer).

```
npm install
npm start
```

No Electron window? You can also run it in your browser: `npm run web`, then open http://localhost:5173

Run the automated tests: `npm test`

## How it works for a beginner

1. **Add** a shape from the left: box, rounded box, cylinder, cone, ball, pyramid, wedge, hexagon, ring, star or text.
2. **Move** by dragging. **Resize** / **Rotate** from the buttons at the top of the view, or type exact millimetres on the right.
   Select several shapes (Shift+click, or Ctrl/Cmd+A) and move, resize or rotate them together.
3. Switch a shape to **Hole** and it carves away whatever it overlaps (shown live). Cups, rings, keychain loops.
4. **Combine** merges the selected shapes into one piece.
5. **Import** an STL, OBJ or 3MF (button on the left, or drop a file on the window) to modify an existing model.
6. **Print check** (top bar) looks for thin walls, overhangs, tiny pieces and parts off the bed, and guesses plastic weight and print time (set the plastic and fill in Settings). **Lay flat** turns a shape onto its flattest side.
7. **Line up** shapes, space them evenly, make **copies** in a row or grid, **flip** them, **lock** or **hide** them, and **measure** between two points (`4`).
   **Chamfer / fillet** bevel or round box, cylinder and hexagon edges. **Image to relief** turns a PNG, JPG or SVG into a raised shape.
8. **Draw** (`5`) your own outline on the plate and pull it up into a shape; **Edit points** to drag the corners. Turn a drawing or a picture into a **cookie cutter**.
   **Hollow** shapes (open top for pots), **Cut in half** with alignment pins, add a **brim**, and use **Fit** to make slot-together parts 0.2 mm bigger or smaller.
   **Group** shapes (`Ctrl+G`), make copies **around a circle**, and drag with **guide lines** that snap to other shapes. Set a **custom printer bed** size in the bed list.
9. **Export** as 3MF (keeps colours, one part per colour) or STL for printing, OBJ for other 3D programs, or GLB (with colours) for websites and previews.
   Before a print export, the editor warns you if a part floats above the plate or sticks out past your printer bed.

Two examples are built in (name keychain, pencil cup). Everything is in millimetres, Z is up, and the plate centre is (0, 0).

### File formats
| | Open (import) | Save (export) |
| --- | --- | --- |
| STL | yes (binary and text) | yes |
| 3MF | yes (units, components, transforms) | yes |
| OBJ | yes | yes |
| GLB | no | yes (keeps colours, metres, Y-up) |
| `.novelty` | yes | yes (your editable design) |

Imported models must be "watertight" (no gaps in the surface). If one is not, the editor says so and suggests repairing it
in your slicer first. Inside-out models are flipped back automatically.

### Shortcuts
`1` `2` `3` `4` `5` Move / Resize / Rotate / Measure / Draw  ·  `Del` delete  ·  `Ctrl/Cmd+Z` undo  ·  `Ctrl/Cmd+Shift+Z` redo  ·
`Ctrl/Cmd+D` duplicate  ·  `Ctrl/Cmd+A` select all  ·  `Ctrl/Cmd+S` save  ·  `Ctrl/Cmd+O` open  ·  `Ctrl/Cmd+E` export  ·  `Ctrl/Cmd+,` settings  ·
arrow keys nudge (Shift = x10), `PageUp/PageDown` raise/lower  ·  `F` zoom to fit

## Make installers (Windows .exe, Mac .dmg)

Locally, on the kind of computer you want to build for: `npm run dist` (output goes to `dist/`).

Automatically on GitHub: push the project to a GitHub repository, set the version in `package.json`, then

```
git tag v1.0.0
git push --tags
```

The workflow in `.github/workflows/release.yml` builds the Windows installer and the Mac installer (one `.dmg` that works on both Apple chip and Intel Macs) and attaches them to a GitHub Release. The files are always called `Novelty-Editor-Setup.exe` and `Novelty-Editor-Mac.dmg`, so these links never change:

`https://github.com/<owner>/<repo>/releases/latest/download/Novelty-Editor-Setup.exe`

`https://github.com/<owner>/<repo>/releases/latest/download/Novelty-Editor-Mac.dmg`

Mac: open the `.dmg`, drag the app into Applications. The first time, right-click the app and choose **Open** (then **Open** again), because the app is not signed with a paid Apple account. Mac copies do not update themselves; download the new `.dmg` and replace the app.
Linux builds still work locally (`npm run dist` on Linux) but are not built on GitHub.
It refuses to build if the tag (`v1.0.0`) does not match the version in `package.json`.

## Settings, dark mode and updates

The gear button (or `Ctrl/Cmd+,`) opens Settings:

- **Appearance**: Light, Dark, or match the computer. Remembered between launches.
- **Updates**: "Keep Novelty Editor up to date automatically" (on by default), plus a "Check for updates" button.
  Updates come from this repository's GitHub Releases, so there is nothing else to host.
- **What's new**: after an update the app shows what changed. It reads `src/changelog.js`.

How updating behaves on each system:

| System | Behaviour |
| --- | --- |
| Windows (installer) | Downloads in the background, installs when the app restarts. Works without code signing. |
| Linux AppImage | Same as Windows. Other Linux packages show a "Download from GitHub" button. |
| Mac | Self-update needs a signed and notarised app. Until then the app tells you a new version exists and opens the GitHub download page. |

Updates only run in the installed app (not `npm start`).

## Releasing a new version

1. Change `"version"` in `package.json` (for example `1.0.1`).
2. Add an entry at the **top** of `CHANGELOG` in `src/changelog.js` with the same version. `npm test` fails if they differ.
3. Commit, then `git tag v1.0.1` and `git push --tags`.
4. GitHub builds the installers and publishes them. People's installed copies pick it up within about 6 hours (or on "Check for updates").

Note: the installers are not code-signed yet, so Windows (SmartScreen) and macOS (Gatekeeper) show an "unknown publisher"
warning the first time. Signing needs a paid certificate (Apple Developer account, Windows code-signing certificate).

## Project layout

| File | What it does |
| --- | --- |
| `main.js`, `preload.js` | Electron window, Save / Open dialogs |
| `index.html`, `style.css` | Page and look |
| `src/app.js` | 3D view, tools, panels, undo, save/import/export |
| `src/geometry.js` | Shapes, holes, chamfer/fillet, combine, STL export (uses the Manifold library) |
| `src/layout.js`, `src/analysis.js`, `src/relief.js` | Align/copies maths, print checks and estimates, picture tracing |
| `src/formats.js` | Readers and writers for STL, OBJ, 3MF, GLB |
| `src/text.js` | Turns text into printable outlines using a real font |
| `src/templates.js` | Shape defaults and the example designs |
| `vendor/three-addons/` | Copies of three.js camera/gizmo helpers (so installers include them) |
| `test/` | Automated checks of the geometry and file formats |

## Ideas for later
More shapes and examples, code signing for Mac, 3MF colours, support-free print orientation suggestions.

## Licences
Built on three.js (MIT), Manifold (Apache-2.0), opentype.js (MIT), fflate (MIT), Electron (MIT). Bundled fonts are
Liberation fonts (SIL Open Font License), see `assets/fonts/LICENSE-fonts.txt`. No Blender code is used.
