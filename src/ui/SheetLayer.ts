// Draws the reference PDF behind the pattern pieces: the visible part at screen resolution, and the
// whole page at a fixed resolution to fill in while the view moves.
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import type { SheetReference } from '../types';
import { CM_PER_POINT } from '../pattern/reference';
import { getPdf } from '../project/pdfStore';

const OVERVIEW_PIXELS = 2000;
const DETAIL_DELAY_MS = 150;

/** Part of the page as an image; the rectangle is in PDF points from the top-left corner of the page. */
interface Tile {
  image: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface View {
  /** Screen position of the page's top-left corner, and screen size of one point, in CSS pixels. */
  x: number;
  y: number;
  scale: number;
  width: number;
  height: number;
  dpr: number;
}

/** Page size of the given page, in cm as stored in the file. */
export async function pageSize(doc: PDFDocumentProxy, page: number): Promise<{ pageWidth: number; pageHeight: number }> {
  const viewport = (await doc.getPage(page)).getViewport({ scale: 1 });
  return { pageWidth: viewport.width * CM_PER_POINT, pageHeight: viewport.height * CM_PER_POINT };
}

/** Turn black lines on white paper into light lines on nothing, keeping the hue of coloured lines. */
export function paperToOverlay(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const flip = 255 - Math.max(r, g, b) - Math.min(r, g, b);
    data[i] = r + flip;
    data[i + 1] = g + flip;
    data[i + 2] = b + flip;
  }
}

export class SheetLayer {
  private wanted = '';
  private doc: PDFDocumentProxy | null = null;
  private docFileId = '';
  private page: PDFPageProxy | null = null;
  private overview: Tile | null = null;
  private detail: Tile | null = null;
  private detailKey = '';
  private detailTimer: number | undefined;
  private detailTask: RenderTask | null = null;

  constructor(
    private readonly redraw: () => void,
    private readonly onError: (error: unknown) => void,
  ) {}

  /** Load the page `ref` points at, unless it is already loaded or loading. */
  show(ref: SheetReference | null): void {
    const wanted = ref ? `${ref.fileId}#${ref.page}` : '';
    if (wanted === this.wanted) return;
    this.wanted = wanted;
    this.page = null;
    this.overview = null;
    this.dropDetail();
    if (!ref) return;
    this.load(ref, wanted).catch((error) => {
      if (this.wanted === wanted) this.onError(error);
    });
  }

  draw(ctx: CanvasRenderingContext2D, view: View): void {
    this.requestDetail(view);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.imageSmoothingQuality = 'high';
    const paint = (tile: Tile) =>
      ctx.drawImage(
        tile.image,
        view.x + tile.x * view.scale,
        view.y + tile.y * view.scale,
        tile.w * view.scale,
        tile.h * view.scale,
      );
    const { overview, detail } = this;
    if (detail) paint(detail);
    if (overview) {
      if (detail) {
        // Only around the detail, or every line would be drawn twice.
        ctx.beginPath();
        ctx.rect(0, 0, view.width, view.height);
        ctx.rect(
          view.x + detail.x * view.scale,
          view.y + detail.y * view.scale,
          detail.w * view.scale,
          detail.h * view.scale,
        );
        ctx.clip('evenodd');
      }
      paint(overview);
    }
    ctx.restore();
  }

  destroy(): void {
    this.show(null);
    void this.doc?.loadingTask.destroy();
    this.doc = null;
  }

  private async load(ref: SheetReference, wanted: string): Promise<void> {
    if (this.docFileId !== ref.fileId) {
      const file = await getPdf(ref.fileId);
      if (!file) throw new Error('The PDF is no longer stored on this device');
      const { openPdf } = await import('./pdfDocument');
      const doc = await openPdf(file);
      if (this.wanted !== wanted) {
        void doc.loadingTask.destroy();
        return;
      }
      void this.doc?.loadingTask.destroy();
      this.doc = doc;
      this.docFileId = ref.fileId;
    }
    const page = await this.doc!.getPage(ref.page);
    const { width, height } = page.getViewport({ scale: 1 });
    const { tile, task } = this.render(page, 0, 0, width, height, OVERVIEW_PIXELS / Math.max(width, height));
    await task.promise;
    if (this.wanted !== wanted) return;
    this.page = page;
    this.overview = finish(tile);
    this.redraw();
  }

  private requestDetail(view: View): void {
    const { page, overview } = this;
    if (!page || !overview) return;
    const zoom = view.scale * view.dpr;
    const x = Math.max(0, -view.x / view.scale);
    const y = Math.max(0, -view.y / view.scale);
    const w = Math.min(overview.w, (view.width - view.x) / view.scale) - x;
    const h = Math.min(overview.h, (view.height - view.y) / view.scale) - y;
    const key = [x, y, w, h, zoom].map((n) => n.toFixed(3)).join();
    if (key === this.detailKey) return;
    this.detailKey = key;
    window.clearTimeout(this.detailTimer);
    this.detailTask?.cancel();
    this.detailTask = null;
    if (w <= 0 || h <= 0) {
      this.detail = null;
      return;
    }
    this.detailTimer = window.setTimeout(() => {
      const { tile, task } = this.render(page, x, y, w, h, zoom);
      this.detailTask = task;
      task.promise.then(
        () => {
          if (this.detailKey !== key) return;
          this.detail = finish(tile);
          this.redraw();
        },
        () => {
          // Cancelled because the view moved on; the previous image stays until the next one is ready.
        },
      );
    }, DETAIL_DELAY_MS);
  }

  private render(page: PDFPageProxy, x: number, y: number, w: number, h: number, zoom: number) {
    const image = document.createElement('canvas');
    image.width = Math.max(1, Math.ceil(w * zoom));
    image.height = Math.max(1, Math.ceil(h * zoom));
    const task = page.render({
      canvas: image,
      viewport: page.getViewport({ scale: zoom }),
      transform: [1, 0, 0, 1, -x * zoom, -y * zoom],
    });
    const tile: Tile = { image, x, y, w: image.width / zoom, h: image.height / zoom };
    return { tile, task };
  }

  private dropDetail(): void {
    window.clearTimeout(this.detailTimer);
    this.detailTask?.cancel();
    this.detailTask = null;
    this.detail = null;
    this.detailKey = '';
  }
}

function finish(tile: Tile): Tile {
  const ctx = tile.image.getContext('2d')!;
  const pixels = ctx.getImageData(0, 0, tile.image.width, tile.image.height);
  paperToOverlay(pixels.data);
  ctx.putImageData(pixels, 0, 0);
  return tile;
}
