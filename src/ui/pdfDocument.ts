// Opens PDF files with pdf.js.
import { getDocument, GlobalWorkerOptions, OPS, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { lineSegment, type LinePath } from '../pattern/outlines';
import type { Vec2 } from '../types';
import type { ReferenceSource } from './referenceSource';

GlobalWorkerOptions.workerSrc = workerUrl;

// Image decoders, and stand-ins for fonts that a PDF names but does not contain.
const urls = Object.entries(
  import.meta.glob<string>(
    [
      '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm',
      '/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
      '/node_modules/pdfjs-dist/cmaps/*.bcmap',
    ],
    { query: '?url', import: 'default', eager: true },
  ),
);
const urlByName = new Map(urls.map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]));

class BundledDataFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = urlByName.get(filename);
    const response = url ? await fetch(url) : null;
    if (!response?.ok) throw new Error(`Missing PDF support file ${filename}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

export async function openPdf(file: Blob): Promise<ReferenceSource> {
  const doc = await getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    BinaryDataFactory: BundledDataFactory,
    useWorkerFetch: false,
  }).promise;
  return {
    pageCount: doc.numPages,
    async openPage(number) {
      const page = await doc.getPage(number);
      const { width, height } = page.getViewport({ scale: 1 });
      return {
        width,
        height,
        render: (canvas, x, y, zoom) =>
          page.render({
            canvas,
            viewport: page.getViewport({ scale: zoom }),
            transform: [1, 0, 0, 1, -x * zoom, -y * zoom],
          }),
        readLines: async () => (await readPaths(doc, page)).lines,
        readContent: async () => {
          const [paths, { items }] = await Promise.all([readPaths(doc, page), page.getTextContent()]);
          const toPage = page.getViewport({ scale: 1 }).transform;
          const texts = items.flatMap((item) => {
            if (!('str' in item) || !item.str.trim()) return [];
            const m = multiply(toPage, item.transform);
            return [{ text: item.str, x: m[4]!, y: m[5]! }];
          });
          return { width, height, ...paths, texts };
        },
      };
    },
    close: () => void doc.loadingTask.destroy(),
  };
}

type Matrix = readonly number[];

/** The path steps of pdf.js, which it does not export. */
const enum Step {
  Move,
  Line,
  Curve,
  Quadratic,
  Close,
}

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0]! * n[0]! + m[2]! * n[1]!,
    m[1]! * n[0]! + m[3]! * n[1]!,
    m[0]! * n[2]! + m[2]! * n[3]!,
    m[1]! * n[2]! + m[3]! * n[3]!,
    m[0]! * n[4]! + m[2]! * n[5]! + m[4]!,
    m[1]! * n[4]! + m[3]! * n[5]! + m[5]!,
  ];
}

async function readPaths(doc: PDFDocumentProxy, page: PDFPageProxy): Promise<{ lines: LinePath[]; clips: LinePath[] }> {
  const [{ fnArray, argsArray }, layers] = await Promise.all([
    page.getOperatorList(),
    doc.getOptionalContentConfig(),
  ]);
  const lines: LinePath[] = [];
  const clips: LinePath[] = [];
  const saved: Matrix[] = [];
  const layerShown: boolean[] = [];
  let matrix: Matrix = page.getViewport({ scale: 1 }).transform;

  fnArray.forEach((fn, i) => {
    const args = argsArray[i];
    switch (fn) {
      case OPS.save:
        saved.push(matrix);
        break;
      case OPS.restore:
      case OPS.paintFormXObjectEnd:
        matrix = saved.pop() ?? matrix;
        break;
      case OPS.transform:
        matrix = multiply(matrix, args);
        break;
      case OPS.paintFormXObjectBegin:
        saved.push(matrix);
        if (args[0]) matrix = multiply(matrix, args[0]);
        break;
      case OPS.beginMarkedContent:
        layerShown.push(true);
        break;
      case OPS.beginMarkedContentProps:
        layerShown.push(args[0] !== 'OC' || layers.isVisible(args[1]));
        break;
      case OPS.endMarkedContent:
        layerShown.pop();
        break;
      case OPS.constructPath:
        // endPath draws nothing; it only sets a clipping area.
        if (args[1][0] && !layerShown.includes(false)) {
          (args[0] === OPS.endPath ? clips : lines).push(...toLinePaths(args[1][0], matrix));
        }
        break;
    }
  });
  return { lines, clips };
}

function toLinePaths(steps: ArrayLike<number>, m: Matrix): LinePath[] {
  const paths: LinePath[] = [];
  let path: LinePath = [];
  let start: Vec2 = { x: 0, y: 0 };
  let at = start;
  let i = 0;
  const next = (): Vec2 => {
    const [x, y] = [steps[i++]!, steps[i++]!];
    return { x: m[0]! * x + m[2]! * y + m[4]!, y: m[1]! * x + m[3]! * y + m[5]! };
  };
  const lineTo = (to: Vec2) => {
    if (to.x !== at.x || to.y !== at.y) path.push(lineSegment(at, to));
    at = to;
  };
  const finish = () => {
    if (path.length > 0) paths.push(path);
    path = [];
  };
  while (i < steps.length) {
    switch (steps[i++]) {
      case Step.Move:
        finish();
        start = at = next();
        break;
      case Step.Line:
        lineTo(next());
        break;
      case Step.Curve: {
        const [b, c, d] = [next(), next(), next()];
        path.push([at, b, c, d]);
        at = d;
        break;
      }
      case Step.Quadratic: {
        const [q, d] = [next(), next()];
        const towards = (from: Vec2): Vec2 => ({ x: from.x + ((q.x - from.x) * 2) / 3, y: from.y + ((q.y - from.y) * 2) / 3 });
        path.push([at, towards(at), towards(d), d]);
        at = d;
        break;
      }
      case Step.Close:
        lineTo(start);
        finish();
        break;
      default:
        throw new Error('Unknown path step in the PDF');
    }
  }
  finish();
  return paths;
}
