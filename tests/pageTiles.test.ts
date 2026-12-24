import { describe, expect, it } from 'vitest';
import { findOutlines, lineSegment, type LinePath } from '../src/pattern/outlines';
import { boxForOverlap, estimateLayout, joinLines, layoutSize, type PageContent } from '../src/pattern/pageTiles';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { SheetReference, Vec2 } from '../src/types';

const polygon = (points: Vec2[]): LinePath => points.map((a, i) => lineSegment(a, points[(i + 1) % points.length]!));
const rect = (x: number, y: number, w: number, h: number): LinePath =>
  polygon([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]);
const moved = (path: LinePath, dx: number, dy: number): LinePath =>
  path.map(([a, b, c, d]) => {
    const m = (p: Vec2) => ({ x: p.x + dx, y: p.y + dy });
    return [m(a), m(b), m(c), m(d)];
  });

const WIDTH = 595;
const HEIGHT = 842;
const box = { x: 28, y: 30, width: 540, height: 780 };
/** A piece with slanted edges over all 3 × 2 pages, and a smaller one over two of them. */
const drawing = [
  polygon([{ x: 100, y: 90 }, { x: 1500, y: 200 }, { x: 1400, y: 1450 }, { x: 180, y: 1300 }]),
  polygon([{ x: 400, y: 300 }, { x: 700, y: 330 }, { x: 650, y: 600 }, { x: 420, y: 500 }]),
];

interface Options {
  label?: (row: number, col: number) => string;
  frame?: boolean;
  /** Pages before the tiles. */
  covers?: number;
}

function tiled({ label, frame = true, covers = 0 }: Options): PageContent[] {
  const cover: PageContent = { width: WIDTH, height: HEIGHT, lines: [rect(60, 60, 280, 280)], clips: [], texts: [{ text: '3/8', x: 70, y: 400 }] };
  const pages = Array.from({ length: covers }, () => cover);
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const lines = drawing.map((path) => moved(path, box.x - col * box.width, box.y - row * box.height));
      if (frame) lines.push(rect(box.x, box.y, box.width, box.height));
      const texts = label ? [{ text: label(row + 1, col + 1), x: 60, y: 80 }, { text: '1/4', x: 90 + 50 * col, y: 300 }] : [];
      pages.push({ width: WIDTH, height: HEIGHT, lines, clips: [], texts });
    }
  }
  return pages;
}

const places = (pages: PageContent[]) => {
  const { tiles, basis } = estimateLayout(pages);
  return [basis, ...tiles.map((t) => `${t.page}@${t.row},${t.col}`)];
};

describe('estimateLayout', () => {
  const grid = (first: number) => [0, 1, 2, 3, 4, 5].map((i) => `${first + i}@${Math.floor(i / 3)},${i % 3}`);

  it('reads the place from the page number, and leaves pages without one out', () => {
    for (const label of [(r: number, c: number) => `${r}/${c}`, (r: number, c: number) => `${'AB'[r - 1]}${c}`, (r: number, c: number) => `Page 2 (Row ${r}, Col ${c})`]) {
      expect(places(tiled({ label, covers: 2 }))).toEqual(['numbers', ...grid(3)]);
    }
  });

  it('sees from the lines when the column comes first', () => {
    expect(places(tiled({ label: (r, c) => `${c}/${r}` }))).toEqual(['numbers', ...grid(1)]);
  });

  it('puts unnumbered pages where their lines continue, and skips the cover', () => {
    expect(places(tiled({ covers: 1 }))).toEqual(['lines', ...grid(2)]);
  });

  it('falls back to the order of the file for scans', () => {
    const scans = tiled({}).map((page) => ({ ...page, lines: [] }));
    expect(estimateLayout(scans).basis).toBe('order');
    expect(estimateLayout(scans).tiles).toHaveLength(6);
  });

  it('cuts pages at the frame drawn on them, and keeps whole pages without one', () => {
    expect(estimateLayout(tiled({})).box).toEqual(box);
    const whole = estimateLayout(tiled({ frame: false, label: (r, c) => `${r}/${c}` }).map((p) => ({ ...p, lines: [] }))).box;
    expect(whole).toEqual({ x: 0, y: 0, width: WIDTH, height: HEIGHT });
  });
});

describe('joinLines', () => {
  it('gives back the outlines that run over several pages', () => {
    const pages = tiled({ label: (r, c) => `${r}/${c}` });
    const { box: cut, tiles } = estimateLayout(pages);
    const joined = joinLines(tiles.map((t) => pages[t.page - 1]!.lines), { box: cut, tiles });
    const found = findOutlines(joined, 1).sort((a, b) => b.area - a.area);
    const expected = findOutlines(drawing, 1).sort((a, b) => b.area - a.area);
    expect(found).toHaveLength(2);
    found.forEach((outline, i) => {
      expect(outline.area).toBeCloseTo(expected[i]!.area, 3);
      expect(outline.minX).toBeCloseTo(expected[i]!.minX, 6);
      expect(outline.maxY).toBeCloseTo(expected[i]!.maxY, 6);
    });
  });

  it('still closes outlines when the overlap is off by half a millimetre', () => {
    const pages = tiled({ label: (r, c) => `${r}/${c}` }).map((p) => ({ ...p, lines: p.lines.slice(0, 2) }));
    const tiles = estimateLayout(tiled({ label: (r, c) => `${r}/${c}` })).tiles;
    const off = { ...box, width: box.width + 1.4 };
    const joined = joinLines(tiles.map((t) => pages[t.page - 1]!.lines), { box: off, tiles });
    expect(findOutlines(joined, 1)).toHaveLength(2);
  });
});

describe('page layout', () => {
  it('keeps the cut in its place within the overlap', () => {
    const cut = { x: 10, y: 0, width: 560, height: 842 };
    expect(boxForOverlap(600, 842, 80, 20, cut)).toEqual({ x: 20, y: 10, width: 520, height: 822 });
    expect(layoutSize([{ page: 1, col: 2, row: 0 }, { page: 2, col: 0, row: 1 }])).toEqual({ columns: 3, rows: 2 });
  });

  it('is saved with the project, and a damaged one is dropped', () => {
    const reference: SheetReference = {
      fileId: 'a', name: 'a.pdf', page: 1, pageCount: 3, pageWidth: 38, pageHeight: 27, scale: 1, x: 0, y: 0, hidden: false,
      joined: { box, tiles: [{ page: 2, col: 0, row: 0 }, { page: 3, col: 1, row: 0 }] },
    };
    const save = (r: SheetReference) =>
      parseProjectJson(serializeProject({ name: 'P', panels: [], seams: [], fabrics: [], selectedPanelId: null, reference: r }))!.reference;
    expect(save(reference)).toEqual(reference);
    expect(save({ ...reference, joined: { box, tiles: [{ page: 9, col: 0, row: 0 }] } })).toBeUndefined();
  });
});
