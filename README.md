# Klothdraft

Working name. A sewing pattern app based on [Atelier 3D](https://github.com/AtelierForAll/Atelier3d) by AtelierForAll; the introduction below is theirs.

![Atelier 3D — Open-Source 3D Garment Studio](docs/atelier3d-header.png)
 
> [!NOTE]
> This is a 2026 Christmas gift for my sister and fashion designer [Sage Nakamoto](https://sage.nakamoto.ca)

# Atelier 3D

A lightweight, free, open-source **3D garment design & cloth simulation studio** running 100% in the browser on **WebGPU** — powered by a minimal WebGPU port of the [Neural Deformable Optimizer (NeDO)](https://github.com/zhojyu/nedo).

Live app (GitHub Pages): **https://toorah.github.io/klothdraft/** *(requires WebGPU: Chrome 113+, Edge, or Safari 18+)*

## Ethos (Read this)

Let this be a small software revolution of many in monopolized industries; 90% of this application was built in ~3 hours with ~$5 worth of tokens (Neon 4 orchestrating Deepseek v4.1f workers and testers).

For 1 year of CLO3d you could build ~128 of these, for Browzwear 214. 

Software should be [free](https://www.gnu.org/philosophy/free-sw.en.html), open source, and easy to use.
- no predatory ads
- no bullshit menus and endless pages obfuscating the existence of the product
- no logins to add to your 1000 others

The next time your preparing to reluctantly shill out an arm and a leg for your company/field mandated SAAS, consider buying a Claude/ChatGPT/Gemini subscription for ~$30, and chances are you can get 80% of the functionality with 0% of the hassle and fleecing.

## Features (v0.1)

- **2D Sewing Pattern Drafting**: Interactive cm-scale drafting table with cubic Bézier curves, point types (corner, free, smooth, symmetric), live edge lengths, pan/zoom, Draw (`P`) & Seam (`S`) tools, Mirror, linked mirrored pieces (`L`), optional snapping (`N`), rotating and scaling one or several pieces, a curve tool (`C`), seam allowance, darts, notches and grainlines (each switched on in the **Marks** menu), and 1:1 cm **SVG Import / Export**.
- **Pattern Library**: **File > New project** shows the built-in presets (**Bodice + A-Line Dress**, **Classic Top**, **Pillow**) and the patterns added with **File > Save to library**, which stay in that browser. To add a preset, add it to `PRESETS` in `src/pattern/presets.ts` and run `scripts/preset_pictures.mjs` for its 3D picture.
- **Fabric Library**: 8 physically calibrated fashion fabrics (Silk Charmeuse, Cotton Poplin, Belgian Linen, Raw Indigo Denim, Cotton Jersey, Silk Organza, Wool Crepe, Scuba Neoprene) plus your own fabrics with name, colour, photo, weight, stretch, stiffness and shine, kept on the device and saved with the projects that use them.
- **Real-Time WebGPU NeDO Cloth Solver**: 8× register-blocked WGSL compute port of `LearnedOptimizer(width=96, depth=1)` (~113k params, 452 KB) with zero-atomic elasticity/stitch gradients and smooth studio normals.
- **Fit & Construction**: Full-body parametric Female & Male avatars with live **Bust / Waist / Hips / Height (cm)** sliders, and shoulder width, back length, arm length and inside leg, **Fit / Tension Heatmap** overlay, and **3D Grab & Pin** (`Grab 3D` / `Alt+Drag` / `Shift+Click`).
- **Save, Load & Lookbook Export**: `.atelier.json` project save/load, automatic browser autosave, turntable spin, and 1-click studio **PNG** snapshot.

## Workspace and controls

The pattern (2D) and the garment (3D) are side by side; the button in the corner of each shows it fullscreen (keys `1` and `2`). The side panel (`3`) has the tabs **Details** (the selection), **Fabrics** and **Mannequin**. Every action is in the menus with its key. A tablet must be held sideways.

**Simulate** (`Space`) sews the garment and pauses it, **Reset** (`Shift+A`) puts the pieces back around the body. It is off when a pattern opens. Working in the pattern pauses it, and changing a shape or seam resets the garment too. The points of a piece show, and can be edited, only while **Edit points** (`Shift+V`) is on.

| | Mouse | Pen | Fingers |
| --- | --- | --- | --- |
| 2D | Click and drag to draw and edit, wheel to zoom, middle-drag or Alt-drag to pan | Draws and edits | One moves the view, two move and zoom |
| 3D | Drag to turn, wheel to zoom, middle-drag to pan, Alt-drag to pull cloth | Moves pieces, pulls cloth, turns the view elsewhere | One turns the view, two move and zoom |

**Pen editing** in the top bar switches to **Finger editing**, which lets one finger edit like the pen. On a tablet, the bar under the 2D view shows the actions for the selected piece, point, edge or seam, so nothing needs a double-click, right-click or key.

**Edit > Preferences** chooses one of three designs, in light, dark or matching the device. All colours, fonts and sizes are in `src/theme.css`, except the seam colours in `src/pattern/seamColors.ts`.

**File > Import Reference** shows a PDF page, an SVG or an image behind the pieces. With the **Reference** tool (`R`), draw a line over a known length and enter that length to size the reference. The pieces keep their size. The file stays on the device and is included in saved project files.

**Make pieces**, in the same tool, turns closed outlines in a PDF into pieces: tap the outlines, then **Make pieces**. They lie on top of the reference and follow its lines to within 0.5 mm. It needs a PDF that stores lines, not a scan; set the size first. For SVG files, use **Import SVG as pieces**.

**Curve** (`C`) makes an edge follow a curve, such as one in the reference: choose the edge, then tap points along the curve. The edge becomes the single curve closest to those points; its ends, seam and marks stay. If it is more than 2 mm away from a point, the bar warns and offers to split the edge. **Fit curve** on a selected edge does the same.

**Sew** (`S`) joins two edges, of two pieces or of the same one, such as the two sides of a sleeve. **Place on body** then puts the sleeve around the left or right arm.

**Button** (`Y`) adds a button and its buttonhole with two taps, the button first; the piece with the buttonhole goes on top. On a linked mirrored piece a dashed ring marks where the two match. To make a seam a zipper, choose its edge with **Sew** and press **Zipper**; **Set opening** opens it partway. **Open** opens or closes the chosen closure, and **Fastened** in the **Garment** menu all of them. The cloth goes on from where it hangs, except that closing a button sews the garment again, so that the right piece ends up on top.

## Local Development

```bash
npm install
npm run dev
```

Run tests and production build:

```bash
npm test
npm run build
```

## Acknowledgements & License

- PDF pages are read with [PDF.js](https://github.com/mozilla/pdf.js) (Apache License 2.0), including its image decoders (BSD, MIT, Apache 2.0), character maps (BSD) and stand-in fonts: Foxit (BSD) and Liberation Sans (GPL 2 with font exceptions).
- Interface fonts: [Archivo](https://github.com/Omnibus-Type/Archivo), [Hanken Grotesk](https://github.com/marcologous/hanken-grotesk) and [IBM Plex Sans](https://github.com/IBM/plex) (SIL Open Font License 1.1).
- Pretrained neural optimizer weights (`public/weights.bin`) and analytical cloth energy formulation are adapted from [Neural Deformable Optimizer (NeDO)](https://github.com/zhojyu/nedo) by Jingyu Zhou, Chenyang Zhou, Junjie Cao, Miles Macklin, and Anka He Chen (Apache License 2.0).
- Realistic female & male full-body avatar meshes (`public/avatars/*.bin`) are baked from the [MakeHuman / MPFB2](https://github.com/makehumancommunity/mpfb2) base mesh and macrodetail targets (CC0 1.0 Public Domain).
- Based on [Atelier 3D](https://github.com/AtelierForAll/Atelier3d) by AtelierForAll. Licensed under the [Apache License 2.0](LICENSE).
- The build puts all these licence texts in `licenses.txt` next to the app.
