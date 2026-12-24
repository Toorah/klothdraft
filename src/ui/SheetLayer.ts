// Draws the reference behind the pattern pieces: the visible part at screen resolution, and the
// whole page at a fixed resolution to fill in while the view moves.
import type { SheetReference } from '../types';
import { findOutlines, type Outline } from '../pattern/outlines';
import { getReferenceFile } from '../project/referenceStore';
import { openReference, openSheet, type ReferencePage, type ReferenceSource } from './referenceSource';

const OVERVIEW_PIXELS = 2000;
const DETAIL_DELAY_MS = 150;
/** Points. Line ends closer than this belong together. */
const LINE_GAP = 1;

/** Part of the page as an image; the rectangle is in points from the top-left corner of the page. */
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

/** Turn black lines on white paper into light lines on black, keeping the hue of coloured lines. Twice gives the original. */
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

/** Changes when the reference shows something else, not when it is moved or resized. */
export function sheetKey(ref: SheetReference): string {
  return `${ref.fileId}#${ref.joined ? JSON.stringify(ref.joined) : ref.page}`;
}

export class SheetLayer {
  private light = false;
  private wanted = '';
  private source: ReferenceSource | null = null;
  private sourceFileId = '';
  private page: ReferencePage | null = null;
  private overview: Tile | null = null;
  private detail: Tile | null = null;
  private detailKey = '';
  private detailTimer: number | undefined;
  private detailTask: ReturnType<ReferencePage['render']> | null = null;

  constructor(
    private readonly redraw: () => void,
    private readonly onError: (error: unknown) => void,
  ) {}

  /** On a light background the paper is kept as it is; on a dark one it is inverted. */
  setLight(light: boolean): void {
    if (light === this.light) return;
    this.light = light;
    if (this.overview) invert(this.overview);
    if (this.detail) invert(this.detail);
  }

  /** Load the page `ref` points at, unless it is already loaded or loading. */
  show(ref: SheetReference | null): void {
    const wanted = ref ? sheetKey(ref) : '';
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
    ctx.globalCompositeOperation = this.light ? 'multiply' : 'screen';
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

  /** Whether the page is loaded and stores its lines as lines rather than as a picture. */
  get hasLines(): boolean {
    return this.page?.readLines !== undefined;
  }

  /** Closed outlines on the page, in points from its top-left corner. */
  async readOutlines(): Promise<Outline[]> {
    return findOutlines((await this.page?.readLines?.()) ?? [], LINE_GAP);
  }

  destroy(): void {
    this.show(null);
    this.source?.close();
    this.source = null;
  }

  private async load(ref: SheetReference, wanted: string): Promise<void> {
    if (this.sourceFileId !== ref.fileId) {
      const file = await getReferenceFile(ref.fileId);
      if (!file) throw new Error('The file is no longer stored on this device');
      const source = await openReference(file);
      if (this.wanted !== wanted) {
        source.close();
        return;
      }
      this.source?.close();
      this.source = source;
      this.sourceFileId = ref.fileId;
    }
    const page = await openSheet(this.source!, ref);
    const { width, height } = page;
    const { tile, task } = this.render(page, 0, 0, width, height, OVERVIEW_PIXELS / Math.max(width, height));
    await task.promise;
    if (this.wanted !== wanted) return;
    this.page = page;
    if (!this.light) invert(tile);
    this.overview = tile;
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
          if (!this.light) invert(tile);
          this.detail = tile;
          this.redraw();
        },
        () => {
          // Cancelled because the view moved on; the previous image stays until the next one is ready.
        },
      );
    }, DETAIL_DELAY_MS);
  }

  private render(page: ReferencePage, x: number, y: number, w: number, h: number, zoom: number) {
    const image = document.createElement('canvas');
    image.width = Math.max(1, Math.ceil(w * zoom));
    image.height = Math.max(1, Math.ceil(h * zoom));
    const task = page.render(image, x, y, zoom);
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

function invert(tile: Tile): void {
  const ctx = tile.image.getContext('2d')!;
  const pixels = ctx.getImageData(0, 0, tile.image.width, tile.image.height);
  paperToOverlay(pixels.data);
  ctx.putImageData(pixels, 0, 0);
}
