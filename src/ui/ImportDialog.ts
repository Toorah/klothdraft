// The dialog for a reference file: a preview, the size, and for files with several pages how these fit together.
import type { JoinedPages, PageBox, PageTile, SheetReference } from '../types';
import { boxForOverlap, estimateLayout, inReadingOrder, layoutSize, tidyTiles, type PageLayout } from '../pattern/pageTiles';
import { CM_PER_POINT, MAX_SCALE, MIN_SCALE } from '../pattern/reference';
import type { ReferencePage, ReferenceSource } from './referenceSource';

export type ImportChoice = Pick<SheetReference, 'page' | 'pageCount' | 'pageWidth' | 'pageHeight' | 'scale' | 'joined'>;

const UNITS = { mm: 0.1, cm: 1, in: 2.54 } as const;
type Unit = keyof typeof UNITS;

/** Longer files are books rather than tiled patterns. They are imported one page at a time. */
const MAX_PAGES = 100;
const THUMB_HEIGHT = 700;
/** Free space around the pages to drop a page into, in pages. */
const SPARE = 0.4;
/** Size of the pages while looking closer. */
const CLOSER = 4;
const DRAG_START = 5;

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export class ImportDialog {
  private readonly modal = get('import-modal');
  private readonly stage = get('import-stage');
  private readonly sheet = get('import-sheet');
  private readonly tray = get('import-tray');
  private readonly note = get('import-note');
  private readonly closer = get<HTMLButtonElement>('import-closer');
  private readonly apply = get<HTMLButtonElement>('btn-import-apply');
  private readonly single = get<HTMLButtonElement>('btn-import-single');
  private readonly columns = get<HTMLInputElement>('import-columns');
  private readonly across = get<HTMLInputElement>('import-across');
  private readonly down = get<HTMLInputElement>('import-down');
  private readonly percent = get<HTMLInputElement>('import-percent');
  private readonly width = get<HTMLInputElement>('import-width');
  private readonly height = get<HTMLInputElement>('import-height');
  private readonly unit = get<HTMLSelectElement>('import-unit');

  private source: ReferenceSource | null = null;
  private onApply: (choice: ImportChoice) => void = () => {};
  private pages: ReferencePage[] = [];
  private buttons: HTMLButtonElement[] = [];
  private images: HTMLCanvasElement[] = [];
  private tiles: PageTile[] = [];
  private box: PageBox = { x: 0, y: 0, width: 1, height: 1 };
  /** Where the file itself puts the cut lines. */
  private foundBox: PageBox = this.box;
  private scale = 1;
  /** Screen pixels per point, and the empty space around the pages. */
  private zoom = 1;
  private margin = { x: 0, y: 0 };

  constructor() {
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });
    for (const id of ['btn-import-close', 'btn-import-cancel']) get(id).addEventListener('click', () => this.close());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.source) this.close();
    });
    this.modal.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target instanceof HTMLInputElement && !this.apply.disabled) this.finish(this.joins);
    });
    this.apply.addEventListener('click', () => this.finish(this.joins));
    this.single.addEventListener('click', () => this.finish(false));
    this.closer.addEventListener('click', () => {
      const on = this.stage.classList.toggle('closer');
      this.closer.classList.toggle('active', on);
      this.closer.setAttribute('aria-pressed', String(on));
      this.draw();
    });
    this.columns.addEventListener('input', () => {
      const columns = Math.round(Number(this.columns.value));
      if (columns < 1) return;
      this.tiles = inReadingOrder(this.tiles.map((t) => t.page), Math.min(columns, this.tiles.length));
      this.draw();
    });
    for (const input of [this.across, this.down]) {
      input.addEventListener('input', () => {
        const { width, height } = this.pages[0]!;
        const points = (field: HTMLInputElement, size: number) =>
          Math.min(size / 2, Math.max(0, (this.read(field) * UNITS[this.unitName]) / CM_PER_POINT || 0));
        this.box = boxForOverlap(width, height, points(this.across, width), points(this.down, height), this.foundBox);
        this.draw();
      });
    }
    this.percent.addEventListener('input', () => this.setScale(this.read(this.percent) / 100));
    this.width.addEventListener('input', () => this.setScale((this.read(this.width) * UNITS[this.unitName]) / this.size().width));
    this.height.addEventListener('input', () => this.setScale((this.read(this.height) * UNITS[this.unitName]) / this.size().height));
    this.unit.addEventListener('change', () => this.showNumbers());
    new ResizeObserver(() => this.source && this.draw()).observe(this.stage);
  }

  /** Takes over `source` and closes it when done. `current` is the reference as it is now, if there is one already. */
  async open(source: ReferenceSource, current: SheetReference | null, onApply: (choice: ImportChoice) => void): Promise<void> {
    this.close();
    this.source = source;
    this.onApply = onApply;
    this.scale = current?.scale ?? 1;
    this.tiles = [];
    this.pages = [];
    this.buttons = [];
    this.images = [];
    this.sheet.replaceChildren();
    this.tray.replaceChildren();
    get('import-title').textContent = current ? 'Arrange pages' : 'Import reference';
    this.note.textContent = 'Reading the file…';
    this.apply.disabled = true;
    this.single.disabled = true;
    this.stage.classList.remove('closer');
    this.closer.classList.remove('active');
    this.closer.setAttribute('aria-pressed', 'false');
    this.modal.hidden = false;

    try {
      const count = source.pageCount > MAX_PAGES ? 1 : source.pageCount;
      const pages: ReferencePage[] = [];
      for (let n = 1; n <= count; n += 1) pages.push(await source.openPage(n));
      const layout = await this.layOut(pages, current);
      if (this.source !== source) return;
      this.pages = pages;
      this.tiles = layout.tiles;
      this.box = this.foundBox = layout.box;
      this.note.textContent = this.describe(layout);
      this.modal.querySelectorAll<HTMLElement>('.import-pages').forEach((el) => {
        el.hidden = count === 1;
      });
      this.buttons = pages.map((_, i) => this.makeTile(i + 1));
      this.apply.disabled = false;
      this.single.disabled = false;
      this.draw();
      this.apply.focus();
      for (const [i, page] of pages.entries()) {
        const canvas = document.createElement('canvas');
        const zoom = THUMB_HEIGHT / Math.max(page.width, page.height);
        canvas.width = Math.ceil(page.width * zoom);
        canvas.height = Math.ceil(page.height * zoom);
        await page.render(canvas, 0, 0, zoom).promise;
        if (this.source !== source) return;
        this.images[i] = canvas;
        this.paint(i);
      }
    } catch (error) {
      if (this.source !== source) return; // closed while it was still reading
      this.close();
      throw error;
    }
  }

  private async layOut(pages: ReferencePage[], current: SheetReference | null): Promise<PageLayout> {
    if (current?.joined) return { ...current.joined, basis: 'numbers' };
    const contents = [];
    for (const { width, height, readContent } of pages) {
      const empty = { width, height, lines: [], clips: [], texts: [] };
      contents.push(pages.length > 1 && readContent ? await readContent() : empty);
    }
    if (pages.length > 1) return estimateLayout(contents);
    const { width, height } = pages[0]!;
    return { tiles: [{ page: 1, col: 0, row: 0 }], box: { x: 0, y: 0, width, height }, basis: 'order' };
  }

  private describe({ tiles, basis }: PageLayout): string {
    const total = this.source!.pageCount;
    if (total === 1) return '';
    if (this.pages.length === 1) return `This file has ${total} pages, too many to join. It is imported one page at a time.`;
    const { columns, rows } = layoutSize(tiles);
    const grid = `${plural(rows, 'row')} and ${plural(columns, 'column')}`;
    if (basis === 'order') return 'The pages have no numbers or lines that show how they fit together, so they are in the order of the file. Drag them into place.';
    return `${tiles.length} of ${total} pages joined, in ${grid}. ${basis === 'lines' ? 'The lines on the pages show how they fit. ' : ''}Check the preview, and drag a page if it is in the wrong place.`;
  }

  private get joins(): boolean {
    return this.pages.length > 1;
  }

  private get unitName(): Unit {
    return this.unit.value as Unit;
  }

  private read(input: HTMLInputElement): number {
    return Number(input.value.trim().replace(',', '.'));
  }

  /** Cm, as stored in the file. */
  private size(): { width: number; height: number } {
    const { columns, rows } = layoutSize(this.tiles);
    return { width: columns * this.box.width * CM_PER_POINT, height: rows * this.box.height * CM_PER_POINT };
  }

  private setScale(scale: number): void {
    this.scale = scale;
    this.showNumbers();
  }

  private showNumbers(): void {
    const unit = UNITS[this.unitName];
    const show = (input: HTMLInputElement, value: number) => {
      if (input !== document.activeElement) input.value = Number.isFinite(value) ? String(Math.round(value * 100) / 100) : '';
    };
    const { width, height } = this.size();
    show(this.percent, this.scale * 100);
    show(this.width, (width * this.scale) / unit);
    show(this.height, (height * this.scale) / unit);
    show(this.columns, layoutSize(this.tiles).columns);
    show(this.across, ((this.pages[0]!.width - this.box.width) * CM_PER_POINT) / unit);
    show(this.down, ((this.pages[0]!.height - this.box.height) * CM_PER_POINT) / unit);
    this.apply.textContent = this.joins ? `Join ${plural(this.tiles.length, 'page')}` : 'Import';
    const sized = this.scale >= MIN_SCALE && this.scale <= MAX_SCALE;
    this.apply.disabled = !sized || this.tiles.length === 0;
    this.single.disabled = !sized;
  }

  private draw(): void {
    if (this.pages.length === 0) return;
    const { columns, rows } = layoutSize(this.tiles);
    const spare = this.joins ? SPARE : 0.05;
    const across = Math.max(1, columns) * this.box.width;
    const down = Math.max(1, rows) * this.box.height;
    const { clientWidth, clientHeight } = this.stage;
    this.zoom = Math.min(clientWidth / (across + 2 * spare * this.box.width), clientHeight / (down + 2 * spare * this.box.height));
    if (this.stage.classList.contains('closer')) this.zoom *= CLOSER;
    this.margin = {
      x: Math.max(8, (clientWidth - across * this.zoom) / 2),
      y: Math.max(8, (clientHeight - down * this.zoom) / 2),
    };
    this.sheet.style.width = `${across * this.zoom + 2 * this.margin.x}px`;
    this.sheet.style.height = `${down * this.zoom + 2 * this.margin.y}px`;

    this.buttons.forEach((button, i) => {
      const tile = this.tiles.find((t) => t.page === i + 1);
      const parent = tile ? this.sheet : this.tray;
      if (button.parentElement !== parent) parent.append(button);
      button.style.position = '';
      const zoom = tile ? this.zoom : 90 / this.box.height;
      const left = tile ? this.margin.x + tile.col * this.box.width * zoom : 0;
      const top = tile ? this.margin.y + tile.row * this.box.height * zoom : 0;
      button.style.left = `${left}px`;
      button.style.top = `${top}px`;
      button.style.width = `${this.box.width * zoom}px`;
      button.style.height = `${this.box.height * zoom}px`;
      const canvas = button.querySelector('canvas')!;
      const page = this.pages[i]!;
      canvas.style.left = `${-this.box.x * zoom}px`;
      canvas.style.top = `${-this.box.y * zoom}px`;
      canvas.style.width = `${page.width * zoom}px`;
      canvas.style.height = `${page.height * zoom}px`;
      this.paint(i);
      button.title = tile ? `Page ${i + 1} of the file` : `Page ${i + 1} of the file. Tap to add it.`;
      button.setAttribute('aria-label', tile ? `Page ${i + 1}, row ${tile.row + 1}, column ${tile.col + 1}` : `Page ${i + 1}, left out`);
    });
    get('import-tray-empty').hidden = this.tray.childElementCount > 0;
    this.showNumbers();
  }

  /** Show a page at the size it has now. Browsers drop thin lines when they shrink a canvas themselves. */
  private paint(i: number): void {
    const image = this.images[i];
    const canvas = this.buttons[i]!.querySelector('canvas')!;
    const width = Math.round(parseFloat(canvas.style.width) * devicePixelRatio);
    if (!image || canvas.width === width) return;
    canvas.width = width;
    canvas.height = Math.round(parseFloat(canvas.style.height) * devicePixelRatio);
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  }

  /** Put a page into a place, or leave it out if that is null. A page already there takes the place it came from. */
  private place(page: number, to: { col: number; row: number } | null): void {
    const from = this.tiles.find((t) => t.page === page);
    if (from && !to && this.tiles.length === 1) {
      this.draw();
      return;
    }
    const there = to && this.tiles.find((t) => t.col === to.col && t.row === to.row);
    const others = this.tiles.filter((t) => t !== from && t !== there);
    if (to) others.push({ page, ...to });
    if (from && there && there !== from) others.push({ ...from, page: there.page });
    this.tiles = tidyTiles(others);
    this.draw();
  }

  private makeTile(page: number): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'import-tile';
    button.append(document.createElement('canvas'));
    if (!this.joins) {
      button.tabIndex = -1;
      button.style.pointerEvents = 'none';
      return button;
    }

    let start: { x: number; y: number; left: number; top: number } | null = null;
    let moved = false;
    button.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || start) return;
      const { left, top } = button.getBoundingClientRect();
      start = { x: e.clientX, y: e.clientY, left, top };
      moved = false;
      button.setPointerCapture(e.pointerId);
    });
    button.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < DRAG_START) return;
      moved = true;
      button.style.position = 'fixed'; // so that the preview does not cut it off
      button.style.left = `${start.left + dx}px`;
      button.style.top = `${start.top + dy}px`;
    });
    button.addEventListener('pointerup', (e) => {
      if (!start) return;
      start = null;
      if (!moved) return;
      const stage = this.stage.getBoundingClientRect();
      const inside = e.clientX >= stage.left && e.clientX < stage.right && e.clientY >= stage.top && e.clientY < stage.bottom;
      this.place(page, inside ? this.placeAt(e.clientX, e.clientY) : null);
    });
    button.addEventListener('pointercancel', () => {
      start = null;
      this.draw();
    });
    button.addEventListener('click', () => {
      if (moved || this.tiles.some((t) => t.page === page)) return;
      this.place(page, this.nextFree());
    });
    button.addEventListener('keydown', (e) => {
      const tile = this.tiles.find((t) => t.page === page);
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!tile || (!step && e.key !== 'Delete' && e.key !== 'Backspace')) return;
      e.preventDefault();
      this.place(page, step ? { col: tile.col + step[0]!, row: tile.row + step[1]! } : null);
      button.focus();
    });
    return button;
  }

  private placeAt(clientX: number, clientY: number): { col: number; row: number } {
    const sheet = this.sheet.getBoundingClientRect();
    const { columns, rows } = layoutSize(this.tiles);
    const slot = (at: number, size: number, count: number) => Math.min(count, Math.max(-1, Math.floor(at / (size * this.zoom))));
    return {
      col: slot(clientX - sheet.left - this.margin.x, this.box.width, columns),
      row: slot(clientY - sheet.top - this.margin.y, this.box.height, rows),
    };
  }

  private nextFree(): { col: number; row: number } {
    const { columns, rows } = layoutSize(this.tiles);
    for (let i = 0; i < columns * rows; i += 1) {
      const place = { col: i % columns, row: Math.floor(i / columns) };
      if (!this.tiles.some((t) => t.col === place.col && t.row === place.row)) return place;
    }
    return { col: 0, row: rows };
  }

  private finish(join: boolean): void {
    const { source, scale, pages, onApply } = this;
    if (!source) return;
    const joined: JoinedPages | undefined = join ? { box: this.box, tiles: this.tiles } : undefined;
    const size = join ? this.size() : { width: pages[0]!.width * CM_PER_POINT, height: pages[0]!.height * CM_PER_POINT };
    const { pageCount } = source;
    this.close();
    onApply({ page: 1, pageCount, pageWidth: size.width, pageHeight: size.height, scale, joined });
  }

  private close(): void {
    this.modal.hidden = true;
    this.source?.close();
    this.source = null;
    this.pages = [];
  }
}
