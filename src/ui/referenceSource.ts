// Opens the files that can lie behind the pieces: PDFs, and any image or SVG the browser can show.
import type { LinePath } from '../pattern/outlines';
import { joinLines, layoutSize, type PageContent } from '../pattern/pageTiles';
import { blobToDataUrl } from '../project/referenceStore';
import type { JoinedPages, SheetReference } from '../types';

/** Sizes and positions are in points, 72 to the inch, from the top-left corner. */
export interface ReferencePage {
  width: number;
  height: number;
  /** Draw the page onto `canvas` at `zoom` pixels per point, starting from (x, y). */
  render(canvas: HTMLCanvasElement, x: number, y: number, zoom: number): { promise: Promise<void>; cancel(): void };
  /** The visible lines drawn on the page, as far as the file stores lines. */
  readLines?(): Promise<LinePath[]>;
  /** Lines, clipping areas and texts, for working out how pages fit together. */
  readContent?(): Promise<PageContent>;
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

/** What a reference shows: one page, or several joined into one. */
export function openSheet(source: ReferenceSource, ref: Pick<SheetReference, 'page' | 'joined'>): Promise<ReferencePage> {
  return ref.joined ? openJoined(source, ref.joined) : source.openPage(ref.page);
}

async function openJoined(source: ReferenceSource, joined: JoinedPages): Promise<ReferencePage> {
  const { box, tiles } = joined;
  const pages = await Promise.all(tiles.map((tile) => source.openPage(tile.page)));
  const { columns, rows } = layoutSize(tiles);
  const width = columns * box.width;
  const height = rows * box.height;

  return {
    width,
    height,
    render(canvas, x, y, zoom) {
      let cancelled = false;
      let task: ReturnType<ReferencePage['render']> | null = null;
      const draw = async () => {
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        const part = document.createElement('canvas');
        for (const [i, { col, row }] of tiles.entries()) {
          // Whole pixels, so that no gap shows between pages.
          const edge = (n: number, size: number, from: number, end: number) =>
            Math.min(end, Math.max(0, Math.round((n * size - from) * zoom)));
          const left = edge(col, box.width, x, canvas.width);
          const right = edge(col + 1, box.width, x, canvas.width);
          const top = edge(row, box.height, y, canvas.height);
          const bottom = edge(row + 1, box.height, y, canvas.height);
          if (right <= left || bottom <= top) continue;
          part.width = right - left;
          part.height = bottom - top;
          const inPageX = box.x + x + left / zoom - col * box.width;
          const inPageY = box.y + y + top / zoom - row * box.height;
          task = pages[i]!.render(part, inPageX, inPageY, zoom);
          await task.promise;
          if (cancelled) throw new Error('Cancelled');
          ctx.drawImage(part, left, top);
        }
      };
      return {
        promise: draw(),
        cancel() {
          cancelled = true;
          task?.cancel();
        },
      };
    },
    readLines: pages.some((page) => page.readLines)
      ? async () => {
          const lines = await Promise.all(pages.map((page) => page.readLines?.() ?? []));
          return joinLines(lines, joined);
        }
      : undefined,
  };
}
