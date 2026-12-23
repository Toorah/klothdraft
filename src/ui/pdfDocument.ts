// Opens PDF files with pdf.js. Loaded on demand, because pdf.js is bigger than the rest of the app.
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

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

export async function openPdf(file: Blob): Promise<PDFDocumentProxy> {
  return getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    BinaryDataFactory: BundledDataFactory,
    useWorkerFetch: false,
  }).promise;
}
