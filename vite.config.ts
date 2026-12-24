// Changed from upstream Atelier 3D: writes the licences of everything bundled to licenses.txt; build number.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const PDFJS = 'node_modules/pdfjs-dist';
const LICENSES: [title: string, file: string][] = [
  ['This app, Atelier 3D (https://github.com/AtelierForAll/Atelier3d) and the NeDO solver weights (https://github.com/zhojyu/nedo)', 'LICENSE'],
  ['PDF.js (https://github.com/mozilla/pdf.js)', `${PDFJS}/LICENSE`],
  ['PDF.js: JBIG2 decoder', `${PDFJS}/wasm/LICENSE_JBIG2`],
  ['PDF.js: JBIG2 decoder, wrapper', `${PDFJS}/wasm/LICENSE_PDFJS_JBIG2`],
  ['PDF.js: OpenJPEG', `${PDFJS}/wasm/LICENSE_OPENJPEG`],
  ['PDF.js: OpenJPEG, wrapper', `${PDFJS}/wasm/LICENSE_PDFJS_OPENJPEG`],
  ['PDF.js: qcms', `${PDFJS}/wasm/LICENSE_QCMS`],
  ['PDF.js: qcms, wrapper', `${PDFJS}/wasm/LICENSE_PDFJS_QCMS`],
  ['PDF.js: character maps', `${PDFJS}/cmaps/LICENSE`],
  ['PDF.js: Foxit fonts', `${PDFJS}/standard_fonts/LICENSE_FOXIT`],
  ['PDF.js: Liberation Sans', `${PDFJS}/standard_fonts/LICENSE_LIBERATION`],
  ['jsQR (https://github.com/cozmo/jsQR)', 'node_modules/jsqr/LICENSE'],
  ['uqr (https://github.com/unjs/uqr)', 'node_modules/uqr/LICENSE'],
  ['Archivo', 'node_modules/@fontsource-variable/archivo/LICENSE'],
  ['Hanken Grotesk', 'node_modules/@fontsource-variable/hanken-grotesk/LICENSE'],
  ['IBM Plex Sans', 'node_modules/@fontsource-variable/ibm-plex-sans/LICENSE'],
];

const licenses: Plugin = {
  name: 'licenses',
  apply: 'build',
  generateBundle() {
    const source = LICENSES.map(([title, file]) => `==== ${title} ====\n\n${readFileSync(file, 'utf8').trim()}\n`).join('\n\n');
    this.emitFile({ type: 'asset', fileName: 'licenses.txt', source });
  },
};

// Shown in the app under Help. deploy.yml sets the number; other builds are test builds.
const build = {
  number: process.env.BUILD_NUMBER || null,
  commit: execSync("git describe --always --dirty --exclude '*'", { encoding: 'utf8' }).trim(),
  date: new Date().toISOString(),
};

// A relative base keeps every asset URL valid both on localhost and when the
// build is served from a GitHub Pages project sub-path (e.g. /atelier-3d/).
export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(build) },
  plugins: [licenses],
});
