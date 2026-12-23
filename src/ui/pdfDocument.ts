// Opens PDF files with pdf.js.
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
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
      };
    },
    close: () => void doc.loadingTask.destroy(),
  };
}
