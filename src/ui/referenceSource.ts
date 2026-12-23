// Opens the files that can lie behind the pieces: PDFs, and any image or SVG the browser can show.
import type { LinePath } from '../pattern/outlines';
import { blobToDataUrl } from '../project/referenceStore';

/** Sizes and positions are in points, 72 to the inch, from the top-left corner. */
export interface ReferencePage {
  width: number;
  height: number;
  /** Draw the page onto `canvas` at `zoom` pixels per point, starting from (x, y). */
  render(canvas: HTMLCanvasElement, x: number, y: number, zoom: number): { promise: Promise<void>; cancel(): void };
  /** The visible lines drawn on the page, as far as the file stores lines. */
  readLines?(): Promise<LinePath[]>;
}

export interface ReferenceSource {
  pageCount: number;
  openPage(page: number): Promise<ReferencePage>;
  close(): void;
}

/** Browsers size images at 96 pixels to the inch. */
const POINTS_PER_PIXEL = 72 / 96;

export async function openReference(file: Blob): Promise<ReferenceSource> {
  const head = await file.slice(0, 1024).text();
  if (head.includes('%PDF-')) {
    // Loaded on demand, because pdf.js is bigger than the rest of the app.
    const { openPdf } = await import('./pdfDocument');
    return openPdf(file);
  }
  return openImage(/<svg|<\?xml|<!DOCTYPE svg/i.test(head) ? new Blob([file], { type: 'image/svg+xml' }) : file);
}

async function openImage(file: Blob): Promise<ReferenceSource> {
  const image = new Image();
  // Not an object URL: that makes the canvas unreadable for some SVG files.
  image.src = await blobToDataUrl(file);
  await image.decode();
  const { naturalWidth, naturalHeight } = image;
  if (!naturalWidth || !naturalHeight) throw new Error('The image has no size');

  const page: ReferencePage = {
    width: naturalWidth * POINTS_PER_PIXEL,
    height: naturalHeight * POINTS_PER_PIXEL,
    render(canvas, x, y, zoom) {
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, -x * zoom, -y * zoom, page.width * zoom, page.height * zoom);
      return { promise: Promise.resolve(), cancel() {} };
    },
  };
  return { pageCount: 1, openPage: async () => page, close() {} };
}
